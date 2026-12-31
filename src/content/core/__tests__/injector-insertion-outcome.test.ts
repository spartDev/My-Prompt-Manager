/**
 * An Insertion that fails counts no use (CONTEXT.md, Insertion), on a page that is no Platform
 * (My-Prompt-Manager-etsf).
 *
 * Unlike injector.test.ts, the injector here inserts through the real PlatformInsertionManager,
 * PlatformManager and DefaultStrategy, the one strategy of a host that is no Platform, such as a
 * Custom site: what DefaultStrategy reports is what decides whether the use is counted.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PromptIdAsRead } from '../../../types/index';
import { readInputText } from '../../selector/inputText';
import type { Prompt } from '../../types/index';
import { PromptLibraryInjector } from '../injector';

vi.mock('../../ui/event-manager', () => ({
  EventManager: vi.fn(function() {
    return { addTrackedEventListener: vi.fn(), removeTrackedListeners: vi.fn(), cleanup: vi.fn() };
  })
}));

vi.mock('../../ui/element-factory', () => {
  const MockUIElementFactory = vi.fn(function() {
    return { createFloatingIcon: vi.fn().mockReturnValue(document.createElement('button')) };
  });
  return { UIElementFactory: MockUIElementFactory, fitPromptsPill: vi.fn(), syncPromptsPillTheme: vi.fn(), BAR_SEARCH_DEPTH: 6 };
});

// The Prompt selector's controller, replaced by a recorder of the callbacks the injector gives it
const selectorMock = vi.hoisted(() => ({
  instances: [] as { callbacks: { insert: (prompt: Prompt, content: string, target: HTMLElement, asRead: PromptIdAsRead) => Promise<boolean> } }[]
}));

vi.mock('../../selector/controller', () => ({
  PromptSelectorController: vi.fn(function(callbacks: { insert: (prompt: Prompt, content: string, target: HTMLElement, asRead: PromptIdAsRead) => Promise<boolean> }) {
    const instance = { callbacks, followFocus: vi.fn(), forgetFocus: vi.fn(), toggle: vi.fn(), setTrigger: vi.fn(), close: vi.fn(), destroy: vi.fn(), isOpen: false };
    selectorMock.instances.push(instance);
    return instance;
  })
}));

vi.mock('../../selector/font', () => ({
  SELECTOR_FONT_FAMILY: 'MPM Schibsted Grotesk',
  loadSelectorFont: vi.fn().mockResolvedValue(true)
}));

vi.mock('../../utils/storage', () => ({
  getCategories: vi.fn().mockResolvedValue([]),
  getPrompts: vi.fn().mockResolvedValue([]),
  isSiteEnabled: vi.fn().mockResolvedValue(true),
  getSettings: vi.fn().mockResolvedValue({ platformChoices: {}, customSites: [], debugMode: false })
}));

vi.mock('../../utils/styles', () => ({
  injectCSS: vi.fn(),
  isInjected: vi.fn()
}));

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false),
  showDebugNotification: vi.fn(),
  refreshDebugMode: vi.fn()
}));

vi.mock('../../utils/dom', () => ({
  DOMUtils: {
    supportsCSSAnchorPositioning: vi.fn().mockReturnValue(false),
    insertBefore: vi.fn().mockReturnValue(true),
    insertAfter: vi.fn().mockReturnValue(true),
    prependChild: vi.fn().mockReturnValue(true),
    appendChild: vi.fn().mockReturnValue(true)
  }
}));

vi.mock('../../utils/element-fingerprint', () => ({
  getElementFingerprintGenerator: vi.fn().mockReturnValue({
    findElement: vi.fn().mockReturnValue(null),
    generateFingerprint: vi.fn()
  })
}));

// A host that is none of the built-in Platforms: DefaultStrategy is its only strategy
Object.defineProperty(window, 'location', {
  value: { hostname: 'notes.example', href: 'https://notes.example/' },
  writable: true
});

const prompt: Prompt = {
  id: 'review', title: 'Review a diff', content: 'Review this diff:\n  line one\n\nDone.', category: 'Writing',
  createdAt: 1, updatedAt: 1, usageCount: 0, lastUsedAt: 1
};

/** What the selector's read says of its id, which no other Prompt bears */
const asRead: PromptIdAsRead = { bearers: 1, rank: 0, createdAt: 1 };

/** The messages that reported a use of the Prompt to the background */
const usesReported = (): unknown[] =>
  vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as { type?: string })
    .filter((message) => message.type === 'PROMPT_USAGE_INCREMENT');

describe('PromptLibraryInjector on a page that is no Platform: the use follows what DefaultStrategy did', () => {
  let injector: PromptLibraryInjector;
  let field: HTMLElement;
  const insert = (target: HTMLElement): Promise<boolean> =>
    (selectorMock.instances.at(-1) as (typeof selectorMock.instances)[number]).callbacks.insert(prompt, prompt.content, target, asRead);

  beforeEach(async () => {
    selectorMock.instances.length = 0;
    injector = new PromptLibraryInjector();
    // Loads the strategies of the host, as on the page
    await injector.initialize();
    vi.mocked(chrome.runtime.sendMessage).mockClear();
  });

  afterEach(() => {
    injector.cleanup();
    field.remove();
  });

  it('counts no use, and says the text did not arrive, when the element holds no editable text', async () => {
    // What a custom site's [role="textbox"] can find: an element that takes no text
    field = document.createElement('div');
    field.setAttribute('role', 'textbox');
    field.textContent = 'held';
    document.body.appendChild(field);

    await expect(insert(field)).resolves.toBe(false);

    expect(usesReported()).toEqual([]);
    expect(field.textContent).toBe('held');
  });

  it('inserts the Prompt Verbatim into a contenteditable="plaintext-only" field, and counts one use', async () => {
    field = document.createElement('div');
    field.setAttribute('role', 'textbox');
    field.setAttribute('contenteditable', 'plaintext-only');
    document.body.appendChild(field);

    await expect(insert(field)).resolves.toBe(true);

    expect(readInputText(field)).toBe(prompt.content);
    expect(usesReported()).toEqual([
      { type: 'PROMPT_USAGE_INCREMENT', data: { promptId: 'review', platform: 'notes.example', categoryId: 'Writing', asRead } }
    ]);
  });
});
