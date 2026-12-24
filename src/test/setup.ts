import '@testing-library/jest-dom';
import fc from 'fast-check';
import { afterEach, beforeEach, vi } from 'vitest';

const globalForSetup = globalThis as { chrome?: unknown };
/** An event whose listeners are never called: modules that register one at import load before the mock below exists */
const noEvent = () => ({ addListener: () => undefined, removeListener: () => undefined });
if (!globalForSetup.chrome) {
  globalForSetup.chrome = {
    tabs: {
      onUpdated: noEvent(),
      onActivated: noEvent(),
      onRemoved: noEvent(),
      onCreated: noEvent()
    },
    windows: {
      onRemoved: noEvent(),
      onCreated: noEvent(),
      onFocusChanged: noEvent()
    },
    runtime: {
      onMessage: noEvent(),
      onConnect: noEvent(),
      onInstalled: noEvent(),
      onStartup: noEvent()
    },
    permissions: {
      onAdded: noEvent(),
      onRemoved: noEvent()
    },
    action: {
      onClicked: noEvent()
    },
    scripting: {},
    storage: { onChanged: noEvent() }
  } as unknown;
}

import { forgetPermissionRequests } from '../hooks/usePermissionRequest';
import { PromptManager } from '../services/promptManager';
import { StorageManager } from '../services/storage';

import { PROPERTY_SEED } from './propertySeed';
import { FakeLockManager, installNavigatorLocks } from './utils/FakeLockManager';
import { InMemoryStorage } from './utils/InMemoryStorage';

// A property-based test runs from the fixed seed even when it gives no seed of its own, so no run of
// the suite tries inputs another run would not (docs/testing/property-tests.md)
fc.configureGlobal({ seed: PROPERTY_SEED });

type StorageChangeListener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void;

type MockFn = ReturnType<typeof vi.fn>;

const originalStorageGetInstance = StorageManager.getInstance.bind(StorageManager);
const originalPromptGetInstance = PromptManager.getInstance.bind(PromptManager);

type StorageManagerInstance = ReturnType<typeof originalStorageGetInstance>;
type StorageManagerMethodMocks = {
  [K in keyof StorageManagerInstance as StorageManagerInstance[K] extends (...args: unknown[]) => unknown ? K : never]: MockFn;
};

export type StorageManagerMock = StorageManagerInstance & StorageManagerMethodMocks;

type PromptManagerInstance = ReturnType<typeof originalPromptGetInstance>;
type PromptManagerMethodMocks = {
  [K in keyof PromptManagerInstance as PromptManagerInstance[K] extends (...args: unknown[]) => unknown ? K : never]: MockFn;
};

export type PromptManagerMock = PromptManagerInstance & PromptManagerMethodMocks;

type GlobalWithMocks = typeof globalThis & {
  chrome: typeof chrome;
  __STORAGE_MANAGER_MOCK__?: StorageManagerMock;
  __PROMPT_MANAGER_MOCK__?: PromptManagerMock;
  __CHROME_STORAGE_CHANGE_LISTENERS__?: StorageChangeListener[];
  __triggerChromeStorageChange__?: (changes: Record<string, chrome.storage.StorageChange>, areaName?: string) => void;
};

const storageChangeListeners: StorageChangeListener[] = [];

/**
 * Enhanced InMemoryStorage with deep cloning and change listener support
 *
 * This class extends InMemoryStorage to add:
 * - Deep cloning to prevent test pollution from object mutations: what is stored is a copy no caller holds, and
 *   get hands out copies of it. So a write copies its value once, and once more for the change listeners when
 *   there are any; the value it replaces or a removal drops leaves storage, and goes to the listeners uncopied.
 * - Changes done one after another, as Chrome does them: set, remove and clear read the values they replace and
 *   change the data before their first await. Of changes made together, each replaces the value of the one
 *   before, and each change event has an old value of its own.
 * - Storage change listener triggering (for chrome.storage.onChanged)
 * - Full compatibility with existing test infrastructure
 */
class TestStorage extends InMemoryStorage {
  private cloneDeep<T>(value: T): T {
    if (value === undefined || value === null) {
      return value;
    }

    if (typeof value === 'object' || Array.isArray(value)) {
      try {
        return structuredClone(value) as T;
      } catch {
        return JSON.parse(JSON.stringify(value)) as T;
      }
    }

    return value;
  }

  async get(keys: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>> {
    const result = await super.get(keys);
    // Deep clone all values to prevent test pollution
    const clonedResult: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(result)) {
      clonedResult[key] = this.cloneDeep(value);
    }
    return clonedResult;
  }

  async set(items: Record<string, unknown>): Promise<void> {
    const oldValues: Record<string, unknown> = {};
    const clonedItems: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(items)) {
      oldValues[key] = this.stored(key);
      clonedItems[key] = this.cloneDeep(value);
    }

    await super.set(clonedItems);

    // Trigger change listeners, each new value a copy of the one stored, which no listener may change
    const keys = Object.keys(clonedItems);
    if (keys.length > 0 && storageChangeListeners.length > 0) {
      const changes: Record<string, chrome.storage.StorageChange> = {};
      for (const key of keys) {
        changes[key] = { oldValue: oldValues[key], newValue: this.cloneDeep(clonedItems[key]) };
      }
      storageChangeListeners.forEach((listener) => {
        listener(changes, 'local');
      });
    }
  }

  async clear(): Promise<void> {
    const allKeys = this.keys();

    if (allKeys.length === 0) {
      return;
    }

    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const key of allKeys) {
      changes[key] = { oldValue: this.stored(key), newValue: undefined };
    }

    await super.clear();

    // Trigger change listeners
    storageChangeListeners.forEach((listener) => {
      listener(changes, 'local');
    });
  }

  async remove(keys: string | string[]): Promise<void> {
    const keysArray = Array.isArray(keys) ? keys : [keys];
    const changes: Record<string, chrome.storage.StorageChange> = {};

    for (const key of keysArray) {
      if (this.has(key)) {
        changes[key] = { oldValue: this.stored(key), newValue: undefined };
      }
    }

    await super.remove(keys);

    // Trigger change listeners if any keys were removed
    if (Object.keys(changes).length > 0) {
      storageChangeListeners.forEach((listener) => {
        listener(changes, 'local');
      });
    }
  }
}

let testStorage: TestStorage = new TestStorage();

type StorageKeys = string | string[] | Record<string, unknown> | null;
type ItemsCallback = (items: Record<string, unknown>) => void;
type DoneCallback = () => void;

/**
 * Answers the way chrome.storage does: when a callback is passed, it is called with the result
 * and nothing is returned; otherwise the result comes back as a promise. chrome.runtime.lastError
 * is left as the test set it.
 */
function answer<T>(result: Promise<T>, callback?: (value: T) => void): Promise<T> | undefined {
  if (!callback) {
    return result;
  }
  void result.then(callback);
  return undefined;
}

/** As in Chrome, the callbacks of set, remove and clear get no arguments. */
const withNoArguments = (callback?: DoneCallback): DoneCallback | undefined => callback && (() => callback());

const fakeLocalGet = (keys?: StorageKeys | ItemsCallback, callback?: ItemsCallback) =>
  typeof keys === 'function' ? answer(testStorage.get(null), keys) : answer(testStorage.get(keys ?? null), callback);
const fakeLocalSet = (items: Record<string, unknown>, callback?: DoneCallback) =>
  answer(testStorage.set(items), withNoArguments(callback));
const fakeLocalClear = (callback?: DoneCallback) =>
  answer(testStorage.clear(), withNoArguments(callback));
const fakeLocalRemove = (keys: string | string[], callback?: DoneCallback) =>
  answer(testStorage.remove(keys), withNoArguments(callback));

// Create vi.fn() wrappers around TestStorage methods for test spying/mocking
const storageLocalGet = vi.fn(fakeLocalGet);
const storageLocalSet = vi.fn(fakeLocalSet);
const storageLocalClear = vi.fn(fakeLocalClear);
const storageLocalGetBytesInUse = vi.fn((keys?: string | string[] | null) =>
  testStorage.getBytesInUse(keys)
);
const storageLocalRemove = vi.fn(fakeLocalRemove);

/** chrome.storage.session: in memory, emptied before each test, as a browser restart empties it */
let sessionStorageArea = new InMemoryStorage();
const fakeSessionGet = (keys?: StorageKeys) => sessionStorageArea.get(keys ?? null);
const fakeSessionSet = (items: Record<string, unknown>) => sessionStorageArea.set(items);
const fakeSessionRemove = (keys: string | string[]) => sessionStorageArea.remove(keys);
const fakeSessionClear = () => sessionStorageArea.clear();
const storageSessionGet = vi.fn(fakeSessionGet);
const storageSessionSet = vi.fn(fakeSessionSet);
const storageSessionRemove = vi.fn(fakeSessionRemove);
const storageSessionClear = vi.fn(fakeSessionClear);

const baseStorageManager = originalStorageGetInstance();
const basePromptManager = originalPromptGetInstance();

const storageManagerPrototype = Object.getPrototypeOf(baseStorageManager) as Record<string, unknown>;
const storageManagerMethodNames = Object.getOwnPropertyNames(storageManagerPrototype).filter(name => name !== 'constructor');

const promptManagerPrototype = Object.getPrototypeOf(basePromptManager) as Record<string, unknown>;
const promptManagerMethodNames = Object.getOwnPropertyNames(promptManagerPrototype).filter(name => name !== 'constructor');

let currentStorageMock: StorageManagerMock;
let currentPromptMock: PromptManagerMock;

/**
 * A StorageManager of its own, made as the class makes one (its constructor is private): its fields
 * are new. Its methods are vi.fn() wrapping the real ones. Its locks are taken in the test's own
 * `navigator.locks` (giveTestItsOwnLocks), so a write a test leaves pending never holds a key's lock
 * for the tests after it.
 */
const createStorageManagerMock = (): StorageManagerMock => {
  const storageMock = Reflect.construct(StorageManager, []) as StorageManagerMock;

  for (const name of storageManagerMethodNames) {
    const descriptor = Object.getOwnPropertyDescriptor(storageManagerPrototype, name);
    if (!descriptor || typeof descriptor.value !== 'function') {
      continue;
    }

    const originalFn = descriptor.value as (...args: unknown[]) => unknown;
    Object.defineProperty(storageMock, name, {
      value: vi.fn((...args: unknown[]) => originalFn.apply(storageMock, args)),
      writable: true,
      configurable: true
    });
  }

  return storageMock;
};

const createPromptManagerMock = (): PromptManagerMock => {
  const promptMock = Object.create(promptManagerPrototype) as PromptManagerMock;
  Object.assign<PromptManagerMock, PromptManagerInstance>(promptMock, basePromptManager);
  let manualStorageOverride: StorageManager | undefined;

  Object.defineProperty(promptMock, 'storageManager', {
    configurable: true,
    enumerable: false,
    get() {
      if (manualStorageOverride) {
        return manualStorageOverride;
      }
      return StorageManager.getInstance();
    },
    set(value: StorageManager) {
      manualStorageOverride = value;
    }
  });

  for (const name of promptManagerMethodNames) {
    const descriptor = Object.getOwnPropertyDescriptor(promptManagerPrototype, name);
    if (!descriptor || typeof descriptor.value !== 'function') {
      continue;
    }

    const originalFn = descriptor.value as (...args: unknown[]) => unknown;
    Object.defineProperty(promptMock, name, {
      value: vi.fn((...args: unknown[]) => originalFn.apply(promptMock, args)),
      writable: true,
      configurable: true
    });
  }

  return promptMock;
};

const mockChrome = {
  storage: {
    local: {
      get: storageLocalGet,
      set: storageLocalSet,
      clear: storageLocalClear,
      getBytesInUse: storageLocalGetBytesInUse,
      remove: storageLocalRemove,
      QUOTA_BYTES: 5242880
    },
    session: {
      get: storageSessionGet,
      set: storageSessionSet,
      remove: storageSessionRemove,
      clear: storageSessionClear
    },
    onChanged: {
      addListener: vi.fn((listener: StorageChangeListener) => {
        storageChangeListeners.push(listener);
      }),
      removeListener: vi.fn((listener: StorageChangeListener) => {
        const index = storageChangeListeners.indexOf(listener);
        if (index >= 0) {
          storageChangeListeners.splice(index, 1);
        }
      })
    }
  },
  // What a content script reads a shadow root by, closed ones too, which happy-dom tells to none
  dom: { openOrClosedShadowRoot: vi.fn((element: HTMLElement) => element.shadowRoot) },
  runtime: {
    // Undefined in a content script whose extension is gone (src/content/utils/orphan.ts)
    id: 'mpm-test-extension' as string | undefined,
    lastError: null as chrome.runtime.LastError | null,
    sendMessage: vi.fn().mockResolvedValue(undefined),
    onMessage: {
      addListener: vi.fn(),
      removeListener: vi.fn()
    },
    onConnect: {
      addListener: vi.fn()
    },
    onInstalled: {
      addListener: vi.fn()
    },
    onStartup: {
      addListener: vi.fn()
    },
    getManifest: vi.fn().mockReturnValue({
      content_scripts: [{ js: ['content.js'] }]
    }),
    getURL: vi.fn((path: string) => path)
  },
  permissions: {
    request: vi.fn().mockResolvedValue(false),
    contains: vi.fn().mockResolvedValue(false),
    remove: vi.fn().mockResolvedValue(undefined),
    // Chrome calls these listeners when a permission is granted or removed: a test calls the one it registered
    onAdded: {
      addListener: vi.fn(),
      removeListener: vi.fn()
    },
    onRemoved: {
      addListener: vi.fn(),
      removeListener: vi.fn()
    }
  },
  tabs: {
    query: vi.fn().mockImplementation((_queryInfo, callback?: (tabs: chrome.tabs.Tab[]) => void) => {
      const result: chrome.tabs.Tab[] = [];
      if (callback) {
        callback(result);
        return Promise.resolve(result);
      }
      return Promise.resolve(result);
    }),
    get: vi.fn().mockResolvedValue(undefined),
    // The tab this page is in: none, as in the action popup and the side panel
    getCurrent: vi.fn().mockResolvedValue(undefined),
    create: vi.fn().mockResolvedValue({ id: 1, url: 'analytics.html' }),
    sendMessage: vi.fn().mockResolvedValue(undefined),
    // The port by which a page holds its pick (src/utils/holdPick.ts)
    connect: vi.fn(() => ({ disconnect: vi.fn(), postMessage: vi.fn(), onMessage: { addListener: vi.fn() }, onDisconnect: { addListener: vi.fn() } })),
    onUpdated: {
      addListener: vi.fn(),
      removeListener: vi.fn()
    },
    onActivated: {
      addListener: vi.fn(),
      removeListener: vi.fn()
    },
    onRemoved: {
      addListener: vi.fn()
    },
    onReplaced: {
      addListener: vi.fn()
    }
  },
  scripting: {
    executeScript: vi.fn().mockResolvedValue([{ result: true }])
  },
  action: {
    onClicked: {
      addListener: vi.fn()
    },
    setPopup: vi.fn().mockResolvedValue(undefined),
    setTitle: vi.fn().mockResolvedValue(undefined),
    setIcon: vi.fn().mockResolvedValue(undefined)
  },
  windows: {
    create: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    onRemoved: {
      addListener: vi.fn(),
      removeListener: vi.fn()
    },
    onCreated: {
      addListener: vi.fn(),
      removeListener: vi.fn()
    },
    onFocusChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn()
    }
  }
};

Object.defineProperty(globalThis, 'chrome', {
  value: mockChrome,
  writable: true
});

const setupDomMocks = (): void => {
  const createMatchMedia = () => (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  });

  const assignMatchMedia = (target: Record<string, unknown>) => {
    Reflect.deleteProperty(target, 'matchMedia');
    Object.defineProperty(target, 'matchMedia', {
      value: createMatchMedia(),
      writable: true,
      configurable: true
    });
  };

  assignMatchMedia(globalThis as unknown as Record<string, unknown>);

  if (typeof window !== 'undefined') {
    assignMatchMedia(window as unknown as Record<string, unknown>);
    Object.defineProperty(window, 'isSecureContext', {
      value: true,
      writable: true,
      configurable: true
    });
  }

  if (typeof navigator !== 'undefined') {
    Reflect.deleteProperty(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn().mockResolvedValue(undefined)
      },
      writable: true,
      configurable: true
    });
  }

  if (typeof document !== 'undefined') {
    document.execCommand = vi.fn().mockReturnValue(false) as unknown as typeof document.execCommand;
  }

  // Mock localStorage if not available or missing methods
  const localStorageMock: Storage = {
    length: 0,
    clear: vi.fn(() => {
      const keys = Object.keys(localStorageMock);
      keys.forEach(key => {
        if (key !== 'clear' && key !== 'getItem' && key !== 'setItem' && key !== 'removeItem' && key !== 'key' && key !== 'length') {
          Reflect.deleteProperty(localStorageMock, key);
        }
      });
      (localStorageMock as any).length = 0;
    }),
    getItem: vi.fn((key: string) => {
      return (localStorageMock as any)[key] || null;
    }),
    setItem: vi.fn((key: string, value: string) => {
      (localStorageMock as any)[key] = value;
      (localStorageMock as any).length = Object.keys(localStorageMock).filter(k =>
        k !== 'clear' && k !== 'getItem' && k !== 'setItem' && k !== 'removeItem' && k !== 'key' && k !== 'length'
      ).length;
    }),
    removeItem: vi.fn((key: string) => {
      Reflect.deleteProperty(localStorageMock, key);
      (localStorageMock as any).length = Object.keys(localStorageMock).filter(k =>
        k !== 'clear' && k !== 'getItem' && k !== 'setItem' && k !== 'removeItem' && k !== 'key' && k !== 'length'
      ).length;
    }),
    key: vi.fn((index: number) => {
      const keys = Object.keys(localStorageMock).filter(k =>
        k !== 'clear' && k !== 'getItem' && k !== 'setItem' && k !== 'removeItem' && k !== 'key' && k !== 'length'
      );
      return keys[index] || null;
    })
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: localStorageMock,
    writable: true,
    configurable: true
  });

  Object.defineProperty(globalThis, 'fetch', {
    value: vi.fn().mockResolvedValue({ ok: true }) as typeof fetch,
    writable: true,
    configurable: true
  });
};

/**
 * Gives this test its own StorageManager and PromptManager, and spies on both getInstance() to
 * return them. vi.spyOn gives back the spy already in place, or spies again where the test before
 * put the real getInstance() back with vi.restoreAllMocks(): the rest of that test ran on the real
 * singletons, this one does not (My-Prompt-Manager-km3w).
 */
const applyManagerMocks = (): void => {
  currentStorageMock = createStorageManagerMock();
  currentPromptMock = createPromptManagerMock();

  const globalWithMocks = globalThis as GlobalWithMocks;
  globalWithMocks.__STORAGE_MANAGER_MOCK__ = currentStorageMock;
  globalWithMocks.__PROMPT_MANAGER_MOCK__ = currentPromptMock;

  const storageManagerSpy = vi.spyOn(StorageManager, 'getInstance');
  const promptManagerSpy = vi.spyOn(PromptManager, 'getInstance');

  storageManagerSpy.mockImplementation(() => {
    const globalMocks = globalThis as GlobalWithMocks;
    return (globalMocks.__STORAGE_MANAGER_MOCK__ ?? currentStorageMock) as StorageManager;
  });

  promptManagerSpy.mockImplementation(() => {
    const globalMocks = globalThis as GlobalWithMocks;
    return (globalMocks.__PROMPT_MANAGER_MOCK__ ?? currentPromptMock) as PromptManager;
  });
};

const resetChromeMocks = (): void => {
  storageChangeListeners.length = 0;

  // Reset storage by creating a new TestStorage instance
  testStorage = new TestStorage();

  // Reset vi.fn() wrappers to point to new testStorage instance
  storageLocalGet.mockReset().mockImplementation(fakeLocalGet);
  storageLocalSet.mockReset().mockImplementation(fakeLocalSet);
  storageLocalClear.mockReset().mockImplementation(fakeLocalClear);
  storageLocalGetBytesInUse.mockReset().mockImplementation((keys?: string | string[] | null) =>
    testStorage.getBytesInUse(keys)
  );
  storageLocalRemove.mockReset().mockImplementation(fakeLocalRemove);
  sessionStorageArea = new InMemoryStorage();
  mockChrome.storage.session = {
    get: storageSessionGet.mockReset().mockImplementation(fakeSessionGet),
    set: storageSessionSet.mockReset().mockImplementation(fakeSessionSet),
    remove: storageSessionRemove.mockReset().mockImplementation(fakeSessionRemove),
    clear: storageSessionClear.mockReset().mockImplementation(fakeSessionClear)
  };

  mockChrome.runtime.lastError = null;
  (mockChrome.runtime.sendMessage as any).mockResolvedValue(undefined);
  (mockChrome.runtime.getManifest as any).mockReturnValue({ content_scripts: [{ js: ['content.js'] }] });
  (mockChrome.runtime.getURL as any).mockImplementation((path: string) => path);
  (mockChrome.permissions.request as any).mockResolvedValue(false);
  (mockChrome.permissions.contains as any).mockResolvedValue(false);
  (mockChrome.permissions.remove as any).mockResolvedValue(undefined);
  (mockChrome.tabs.query as any).mockImplementation((_queryInfo: any, callback?: (tabs: chrome.tabs.Tab[]) => void) => {
    const result: chrome.tabs.Tab[] = [];
    if (callback) {
      callback(result);
      return Promise.resolve(result);
    }
    return Promise.resolve(result);
  });
  (mockChrome.tabs.get as any).mockResolvedValue({ id: 1, url: 'https://example.com', status: 'complete' } as unknown as chrome.tabs.Tab);
  (mockChrome.tabs.getCurrent as any).mockResolvedValue(undefined);
  (mockChrome.tabs.create as any).mockResolvedValue({ id: 1, url: 'analytics.html' });
  (mockChrome.tabs.sendMessage as any).mockResolvedValue(undefined);
  (mockChrome.scripting.executeScript as any).mockResolvedValue([{ result: true }]);
  // A request a test left unanswered (Chrome held, never answered) is not under way in the next test,
  // as each page of the extension starts with none (src/hooks/usePermissionRequest.ts)
  forgetPermissionRequests();
};

/**
 * Gives this test a `navigator.locks` of its own, as the browser gives the extension one. Every
 * cross-context lock is an AsyncMutex with a scope, which takes its locks there: those a module makes
 * once when it loads (Welcome, What's new, the usage history, the Site settings, the icon placement
 * repairs) and those of every StorageManager, the real one included. A write a test leaves pending
 * under one of them holds its lock in that test only, in every test environment
 * (My-Prompt-Manager-sab3). A test that installs its own `FakeLockManager` replaces this one; its
 * uninstall leaves what the environment has (none, or Node's own) until the next test gets a new one.
 */
const giveTestItsOwnLocks = (): void => {
  if (typeof navigator !== 'undefined') {
    installNavigatorLocks(new FakeLockManager());
  }
};

setupDomMocks();
applyManagerMocks();
resetChromeMocks();
giveTestItsOwnLocks();

const globalWithMocks = globalThis as GlobalWithMocks;
globalWithMocks.__CHROME_STORAGE_CHANGE_LISTENERS__ = storageChangeListeners;
globalWithMocks.__triggerChromeStorageChange__ = (changes: Record<string, chrome.storage.StorageChange>, areaName: string = 'local') => {
  storageChangeListeners.forEach(listener => {
    listener(changes, areaName);
  });
};

// The service worker (src/background/background.ts) is not loaded here: a file that needs it imports
// it, and a file that makes a ContentScriptInjector calls startInjectorsAMinuteAgo
// (src/test/utils/injectorStartTime.ts) on the class it imported (My-Prompt-Manager-18uz).
beforeEach(() => {
  vi.clearAllMocks();
  setupDomMocks();
  applyManagerMocks();
  resetChromeMocks();
  giveTestItsOwnLocks();
});

// Lets go of Enter, Space and Escape, on the window where the held-key guards of src/utils/keyboard.ts
// listen: a test that ends with one held, or a guard on or waiting, leaves none of it to the next, whose
// repeats of the key the guard would stop (My-Prompt-Manager-xjcn, src/test/__tests__/held-keys-across-tests.test.ts).
// The window of the test environment, kept as this file loads: some content tests put another in
// `globalThis.window`, a stand-in or a JSDOM window of their own
const environmentWindow = typeof window === 'undefined' ? undefined : window;
afterEach(() => {
  if (environmentWindow === undefined) {
    return;
  }
  for (const key of ['Enter', ' ', 'Escape']) {
    environmentWindow.dispatchEvent(new environmentWindow.KeyboardEvent('keyup', { key }));
  }
});

export type { StorageChangeListener };
