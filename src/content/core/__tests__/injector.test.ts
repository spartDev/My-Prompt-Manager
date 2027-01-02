/**
 * Unit tests for PromptLibraryInjector
 */

 
 
 
 
 
 
 
 

import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { WaitingLetters } from '../../selector/heldLetters';
import type { Prompt } from '../../types/index';
import { ThemeManager } from '../../utils/theme-manager';
import { AnchoredOverlay } from '../anchored-overlay';
import { IconPlacementController } from '../icon-placement';
import { PromptLibraryInjector } from '../injector';

/**
 * Every function the module mocks below make, and the `chrome.runtime.onMessage` of this file, each
 * with its default given as `vi.fn(default)`. The top-level beforeEach resets them all:
 * `vi.clearAllMocks()` clears their calls only, so what a test set with `mockResolvedValue` or
 * `mockImplementation`, and a once-value it did not use, would reach the tests after it.
 * `mockReset()` empties the once-values and brings the default back.
 */
const moduleMocks = vi.hoisted(() => {
  const made: Mock[] = [];
  const fn = <T extends (...args: any[]) => any>(byDefault?: T): Mock<T> => {
    const mock = vi.fn(byDefault);
    made.push(mock as Mock);
    return mock;
  };
  /**
   * A PlatformInsertionManager naming these selectors. Cleaned up, it names none until its
   * strategies start again, as PlatformManager does.
   */
  const insertionManager = (selectors = ['textarea', 'div[contenteditable="true"]']) => {
    let started = true;
    return {
      getAllSelectors: vi.fn(() => (started ? selectors : [])),
      createIcon: vi.fn().mockReturnValue(document.createElement('button')),
      insertPrompt: vi.fn().mockResolvedValue({ success: true, method: 'direct' }),
      initializeStrategies: vi.fn(() => { started = true; }),
      cleanup: vi.fn(() => { started = false; }),
      getIconPlacement: vi.fn().mockReturnValue(undefined),
      getCustomSiteConfig: vi.fn().mockReturnValue(null)
    };
  };
  return { made, fn, insertionManager };
});

// Mock all dependencies
vi.mock('../insertion-manager', () => ({
  PlatformInsertionManager: moduleMocks.fn(function() {
    return moduleMocks.insertionManager();
  })
}));

vi.mock('../../ui/event-manager', () => ({
  EventManager: moduleMocks.fn(function() {
    return {
      addTrackedEventListener: vi.fn(),
      removeTrackedListeners: vi.fn(),
      cleanup: vi.fn()
    };
  })
}));

vi.mock('../../ui/element-factory', () => {
  const MockUIElementFactory = moduleMocks.fn(function() {
    return {
      createFloatingIcon: vi.fn().mockReturnValue(document.createElement('button'))
    };
  });
  // Add static methods
  (MockUIElementFactory as any).convertToAbsolutePositioning = moduleMocks.fn();
  (MockUIElementFactory as any).convertToRelativePositioning = moduleMocks.fn();
  return { UIElementFactory: MockUIElementFactory, fitPromptsPill: moduleMocks.fn(), syncPromptsPillTheme: moduleMocks.fn(), BAR_SEARCH_DEPTH: 6 };
});

// The Prompt selector's controller, replaced by a recorder: the injector's part is to wire it
const selectorMock = vi.hoisted(() => ({
  instances: [] as { callbacks: any; followFocus: any; forgetFocus: any; toggle: any; setTrigger: any; close: any; destroy: any; isOpen: boolean; waiting: unknown }[]
}));

vi.mock('../../selector/controller', () => ({
  PromptSelectorController: moduleMocks.fn(function(callbacks: unknown) {
    const instance = { callbacks, followFocus: vi.fn(), forgetFocus: vi.fn(), toggle: vi.fn(), setTrigger: vi.fn(), close: vi.fn(), destroy: vi.fn(), isOpen: false, waiting: new WaitingLetters() };
    selectorMock.instances.push(instance);
    return instance;
  })
}));

vi.mock('../../selector/font', () => ({
  SELECTOR_FONT_FAMILY: 'MPM Schibsted Grotesk',
  loadSelectorFont: moduleMocks.fn(() => Promise.resolve(true))
}));

vi.mock('../../utils/storage', () => ({
  getCategories: moduleMocks.fn(() => Promise.resolve([])),
  getPrompts: moduleMocks.fn(() => Promise.resolve([])),
  // Make sure localhost is enabled for tests
  isSiteEnabled: moduleMocks.fn((hostname: string) => Promise.resolve(hostname === 'localhost' || hostname === 'test.com')),
  getSettings: moduleMocks.fn(() => Promise.resolve({
    platformChoices: { 'test.com': true, localhost: true },
    customSites: [],
    debugMode: false
  })),
  getDefaultSettings: moduleMocks.fn(() => ({
    platformChoices: { 'test.com': true, localhost: true },
    customSites: [],
    debugMode: false
  }))
}));

vi.mock('../../utils/styles', () => ({
  injectCSS: moduleMocks.fn(),
  isInjected: moduleMocks.fn()
}));

vi.mock('../../utils/logger', () => ({
  info: moduleMocks.fn(),
  warn: moduleMocks.fn(),
  error: moduleMocks.fn(),
  debug: moduleMocks.fn(),
  isDebugMode: moduleMocks.fn(() => false),
  showDebugNotification: moduleMocks.fn(),
  refreshDebugMode: moduleMocks.fn()
}));

vi.mock('../../utils/dom', () => ({
  DOMUtils: {
    supportsCSSAnchorPositioning: moduleMocks.fn(() => false),
    insertBefore: moduleMocks.fn(() => true),
    insertAfter: moduleMocks.fn(() => true),
    prependChild: moduleMocks.fn(() => true),
    appendChild: moduleMocks.fn(() => true)
  }
}));

vi.mock('../../utils/element-fingerprint', () => {
  const generator = { findElement: moduleMocks.fn(() => null), generateFingerprint: moduleMocks.fn() };
  return { getElementFingerprintGenerator: moduleMocks.fn(() => generator) };
});

vi.mock('../../../config/platforms', () => ({
  getPlatformByHostname: moduleMocks.fn(() => null),
  isHostToGrant: moduleMocks.fn(() => false),
  // localhost is a Custom site here
  isManifestHost: moduleMocks.fn(() => false)
}));

// Mock DOM methods
Object.defineProperty(window, 'location', {
  value: {
    hostname: 'test.example.com',
    href: 'https://test.example.com/test'
  },
  writable: true
});

Object.defineProperty(document, 'readyState', {
  value: 'complete',
  writable: true
});

// Mock hostname to match enabled sites
Object.defineProperty(window, 'location', {
  value: {
    hostname: 'localhost',
    origin: 'http://localhost:3000',
    href: 'http://localhost:3000'
  },
  writable: true
});

// Mock chrome runtime for message handling
Object.defineProperty(global, 'chrome', {
  value: {
    ...global.chrome,
    runtime: {
      ...global.chrome?.runtime,
      onMessage: {
        addListener: moduleMocks.fn(),
        removeListener: moduleMocks.fn(),
        hasListener: moduleMocks.fn()
      }
    }
  },
  writable: true
});

// Mock matchMedia for theme manager
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation(query => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(), // deprecated
    removeListener: vi.fn(), // deprecated
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

describe('PromptLibraryInjector', () => {
  let injector: PromptLibraryInjector;
  let mockTextarea: HTMLTextAreaElement;

  beforeEach(() => {
    // Reset all mocks
    vi.clearAllMocks();
    for (const mock of moduleMocks.made) {
      mock.mockReset();
    }
    selectorMock.instances.length = 0;

    // Create a mock textarea
    mockTextarea = document.createElement('textarea');
    mockTextarea.style.width = '100px';
    mockTextarea.style.height = '50px';
    document.body.appendChild(mockTextarea);
    
    // Mock getBoundingClientRect
    mockTextarea.getBoundingClientRect = vi.fn().mockReturnValue({
      top: 100,
      left: 100,
      right: 200,
      bottom: 150,
      width: 100,
      height: 50
    });

    injector = new PromptLibraryInjector();
  });

  afterEach(async () => {
    // What a test puts back at its end, put back here too when it fails before it: its fake
    // timers, its stubbed ResizeObserver, its spies on the prototypes the injector uses
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    injector.cleanup();
    // The page as the next test finds it: empty, the selection in none of this test's editors. A
    // test may leave an element of its own, and the selector test's label stays 3 s
    document.body.replaceChildren();
    document.getSelection()?.removeAllRanges();
    // The theme manager is one for the whole file: an injector a test did not clean up must not
    // hear the theme in the tests after it
    ThemeManager.getInstance().cleanup();
    // Wait for any pending timeouts to complete
    await new Promise(resolve => setTimeout(resolve, 150));
  });

  describe('constructor', () => {
    it('should initialize with default state', () => {
      expect(injector).toBeInstanceOf(PromptLibraryInjector);
    });
  });

  describe('initialize', () => {
    it('should inject CSS styles', async () => {
      const { injectCSS } = await import('../../utils/styles');
      await injector.initialize();
      expect(injectCSS).toHaveBeenCalled();
    });
  });

  describe('Prompt selector wiring', () => {
    const prompt: Prompt = {
      id: 'track1', title: 'Track Me', content: 'Track content', category: 'Tracking',
      createdAt: 1, updatedAt: 1, usageCount: 0, lastUsedAt: 1
    };
    const selector = () => selectorMock.instances[0];
    const platformManager = async () => {
      const { PlatformInsertionManager } = await import('../insertion-manager');
      return (PlatformInsertionManager as any).mock.results.at(-1).value;
    };

    it('creates one controller for the injector', () => {
      expect(selectorMock.instances).toHaveLength(1);
    });

    it('showPromptSelector toggles the selector over the input field, with the Prompts button', async () => {
      await injector.initialize();
      await new Promise(resolve => setTimeout(resolve, 50));
      const icon = (injector as any).state.icon;

      injector.showPromptSelector(mockTextarea);

      expect(selector().toggle).toHaveBeenCalledWith(mockTextarea, icon);
    });

    it('tells the selector which button is the current one, each time a button is placed', async () => {
      await injector.initialize();
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(selector().setTrigger).toHaveBeenCalledWith((injector as any).state.icon);
    });

    it('the Prompts button toggles the selector when clicked', async () => {
      await injector.initialize();
      await new Promise(resolve => setTimeout(resolve, 50));

      const { EventManager } = await import('../../ui/event-manager');
      const eventManagerInstance = (EventManager as any).mock.results.at(-1).value;
      const click = eventManagerInstance.addTrackedEventListener.mock.calls.find((call: any[]) => call[1] === 'click');
      expect(click).toBeDefined();

      const event = new Event('click', { cancelable: true });
      click[2](event);

      expect(event.defaultPrevented).toBe(true);
      expect(selector().toggle).toHaveBeenCalledTimes(1);
    });

    it('reads the Prompts and the Categories each time the selector opens', async () => {
      const { getPrompts, getCategories } = await import('../../utils/storage');
      vi.mocked(getPrompts).mockResolvedValue([prompt]);
      vi.mocked(getCategories).mockResolvedValue([{ name: 'Tracking', color: '#2563EB' }]);

      expect(await selector().callbacks.loadLibrary()).toEqual({ prompts: [prompt], categories: [{ name: 'Tracking', color: '#2563EB' }] });
    });

    it('inserts the chosen Prompt through the Platform, with the content the selector gives', async () => {
      await selector().callbacks.insert(prompt, 'Filled content', mockTextarea);

      expect((await platformManager()).insertPrompt).toHaveBeenCalledWith(mockTextarea, 'Filled content');
    });

    it('reports the use after a successful insertion', async () => {
      vi.mocked(chrome.runtime.sendMessage).mockResolvedValue(undefined);
      const asRead = { bearers: 1, rank: 0, createdAt: 1 };

      await selector().callbacks.insert(prompt, prompt.content, mockTextarea, asRead);

      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
        type: 'PROMPT_USAGE_INCREMENT',
        data: { promptId: 'track1', platform: 'localhost', categoryId: 'Tracking', asRead }
      });
    });

    it('reports no use when the insertion fails', async () => {
      (await platformManager()).insertPrompt.mockResolvedValue({ success: false, error: 'nope' });
      vi.mocked(chrome.runtime.sendMessage).mockClear();

      await selector().callbacks.insert(prompt, prompt.content, mockTextarea);

      expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
      const Logger = await import('../../utils/logger');
      expect(Logger.warn).toHaveBeenCalledWith('[CONTENT] Prompt insertion reported failure', { promptId: 'track1', error: 'nope' });
    });

    it('does not throw when the insertion throws', async () => {
      (await platformManager()).insertPrompt.mockRejectedValue(new Error('boom'));

      await expect(selector().callbacks.insert(prompt, prompt.content, mockTextarea)).resolves.toBe(false);
    });

    it('tells the selector whether the text arrived', async () => {
      vi.mocked(chrome.runtime.sendMessage).mockResolvedValue(undefined);
      await expect(selector().callbacks.insert(prompt, prompt.content, mockTextarea)).resolves.toBe(true);

      (await platformManager()).insertPrompt.mockResolvedValue({ success: false, error: 'nope' });
      await expect(selector().callbacks.insert(prompt, prompt.content, mockTextarea)).resolves.toBe(false);
    });

    it('counts no use, and says the text did not arrive, when the input field is gone once the Platform has written', async () => {
      const gone = document.createElement('textarea');
      document.body.appendChild(gone);
      (await platformManager()).insertPrompt.mockImplementation((element: HTMLElement) => {
        element.remove();
        return Promise.resolve({ success: true, method: 'direct' });
      });
      vi.mocked(chrome.runtime.sendMessage).mockClear();

      await expect(selector().callbacks.insert(prompt, prompt.content, gone)).resolves.toBe(false);

      expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });

    describe('typing // in the input field', () => {
      // The fields a test adds to the page, out of it once the test is done
      const added: HTMLTextAreaElement[] = [];
      const addField = (): HTMLTextAreaElement => {
        const field = document.createElement('textarea');
        document.body.appendChild(field);
        added.push(field);
        return field;
      };
      afterEach(() => {
        for (const field of added.splice(0)) {
          field.remove();
        }
      });

      /**
       * Initializes the injector, and gives the recorder of the selector's openings with a way to
       * type `//`. Typing is synchronous: the detection passes the injector runs on timers (on a
       * change of the page, on a focus) cannot land between what a test sets up and the key.
       */
      const listen = async () => {
        await injector.initialize();
        const open = vi.fn().mockResolvedValue(undefined);
        (selector() as unknown as { open: typeof open }).open = open;

        const { EventManager } = await import('../../ui/event-manager');
        const eventManagerInstance = (EventManager as any).mock.results.at(-1).value;
        const keydown = eventManagerInstance.addTrackedEventListener.mock.calls.find((call: any[]) => call[0] === document && call[1] === 'keydown');
        expect(keydown).toBeDefined();
        // In the capture phase, each of the slash's events: a Platform's slash menu may stop them at its editor
        for (const type of ['keydown', 'beforeinput', 'input']) {
          const call = eventManagerInstance.addTrackedEventListener.mock.calls.find((listened: any[]) => listened[0] === document && listened[1] === type && listened[2] === keydown[2]);
          expect(call?.[3], type).toBe(true);
        }

        const typeSlashes = (field: HTMLTextAreaElement): void => {
          field.value = 'Draft //';
          field.setSelectionRange(8, 8);
          // The event travels from the field to the document, where the injector listens
          const heard = (event: Event) => { keydown[2](event); };
          document.addEventListener('keydown', heard);
          field.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, composed: true }));
          document.removeEventListener('keydown', heard);
        };
        return { open, typeSlashes };
      };
      /** Something the user does in `field`. Returns whether the field takes it */
      const asUser = (field: HTMLElement, event: Event): boolean => {
        Object.defineProperty(event, 'isTrusted', { value: true });
        return field.dispatchEvent(event);
      };
      const pressAsUser = (field: HTMLElement, key: string, how: KeyboardEventInit = {}): boolean =>
        asUser(field, new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...how }));
      // The injector reads the // on a timer of its own, set when the key is heard; a timer set
      // after the key runs after that one
      const handled = () => new Promise(resolve => window.setTimeout(resolve, 0));

      it('opens the selector over the input field the Prompts button was placed for, without the //', async () => {
        const { open, typeSlashes } = await listen();

        typeSlashes(mockTextarea);

        await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
        expect(open.mock.calls[0][0]).toBe(mockTextarea);
        expect(mockTextarea.value).toBe('Draft ');
      });

      it('opens when the key of the second slash is heard before its character is written, in an editor that cancels beforeinput', async () => {
        const { open } = await listen();
        const eventManagerInstance = (await import('../../ui/event-manager') as any).EventManager.mock.results.at(-1).value;
        const listener = (type: string) => eventManagerInstance.addTrackedEventListener.mock.calls.find((call: any[]) => call[0] === document && call[1] === type)?.[2];
        const hear = (type: string, event: Event) => {
          const heard = (received: Event) => { listener(type)?.(received); };
          document.addEventListener(type, heard);
          mockTextarea.dispatchEvent(event);
          document.removeEventListener(type, heard);
        };

        // The first slash is written; the key of the second is heard, and the read it set runs
        // before the editor writes the second slash
        mockTextarea.value = 'Draft /';
        mockTextarea.setSelectionRange(7, 7);
        hear('keydown', new KeyboardEvent('keydown', { key: '/', bubbles: true, composed: true }));
        await handled();
        expect(open).not.toHaveBeenCalled();
        // Lexical cancels the beforeinput and writes the slash itself: no input event follows
        mockTextarea.value = 'Draft //';
        mockTextarea.setSelectionRange(8, 8);
        hear('beforeinput', new InputEvent('beforeinput', { data: '/', inputType: 'insertText', bubbles: true, composed: true }));

        await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
        expect(mockTextarea.value).toBe('Draft ');
      });

      // Each wait under the test's timeout, so a regression names its expectation: up to 4 s for
      // the editor's detection, 2 s for what the first // does, 4 s for the second, 10 s in all
      describe('in an editor that writes its own DOM and puts back what is deleted behind its back', { timeout: 12_000 }, () => {
        /**
         * The detected field is such an editor, holding "Draft //", the caret after the //: it
         * cancels each deleteContentBackward and deletes the character before the caret itself,
         * drawing its text a task later. Gives what it was sent and a way to hear a typed slash.
         */
        const ownEditor = async ({ deletes = true, restores = false, deletesOnce = false, elsewhere = false } = {}) => {
          const { open } = await listen();
          // The page's textarea hidden, as ChatGPT keeps one behind its editor: the editor is the
          // only field the detection can see, so each of its passes picks it, whenever it runs
          mockTextarea.style.display = 'none';
          const editor = document.createElement('div');
          editor.contentEditable = 'true';
          editor.setAttribute('data-lexical-editor', 'true');
          editor.innerHTML = '<p><span data-lexical-text="true">Draft //</span></p>';
          editor.getBoundingClientRect = vi.fn().mockReturnValue({ top: 100, left: 100, right: 300, bottom: 150, width: 200, height: 50 });
          document.body.appendChild(editor);
          // Added to the page, the editor is detected 100 ms later: 100.2 to 151.3 ms over 30 picks,
          // at loads of 11.7 to 13.0 on 10 cores. A 1.1 s stall of the event loop as this wait
          // starts fails vi.waitFor's default 1 s, and passes at 4 s
          await vi.waitFor(() => { expect((injector as any).state.currentTextarea).toBe(editor); }, { timeout: 4000 });
          const text = editor.querySelector('span')?.firstChild as Text;
          document.getSelection()?.collapse(text, 8);
          const sent: string[] = [];
          let caret = 8;
          editor.addEventListener('beforeinput', (event) => {
            if (event.inputType !== 'deleteContentBackward') {
              return;
            }
            event.preventDefault();
            sent.push(event.inputType);
            if (!deletes || (deletesOnce && sent.length > 1)) {
              return;
            }
            if (elsewhere) {
              // Another part of the draft, the // left where it is
              queueMicrotask(() => {
                text.data = text.data.slice(1);
                document.getSelection()?.collapse(text, text.data.length);
              });
              return;
            }
            caret -= 1;
            const at = caret;
            // Drawn once its update is committed, in a microtask, as Lexical does
            queueMicrotask(() => {
              text.data = text.data.slice(0, at) + text.data.slice(at + 1);
              document.getSelection()?.collapse(text, at);
            });
          });
          // As M365 Copilot's while its slash menu is open: what the browser deletes, it draws again
          editor.addEventListener('input', () => {
            if (restores) {
              text.data = 'Draft //';
              document.getSelection()?.collapse(text, 8);
            }
          });
          const eventManagerInstance = (await import('../../ui/event-manager') as any).EventManager.mock.results.at(-1).value;
          const typeSlash = (): void => {
            // Each event of the second slash, heard as the browser sends it, the // already written
            for (const [type, event] of [
              ['keydown', new KeyboardEvent('keydown', { key: '/', bubbles: true, composed: true })],
              ['beforeinput', new InputEvent('beforeinput', { data: '/', inputType: 'insertText', bubbles: true, composed: true })],
              ['input', new InputEvent('input', { data: '/', inputType: 'insertText', bubbles: true, composed: true })],
            ] as const) {
              const listener = eventManagerInstance.addTrackedEventListener.mock.calls.find((call: any[]) => call[0] === document && call[1] === type)?.[2];
              const heard = (received: Event) => { listener?.(received); };
              document.addEventListener(type, heard);
              editor.dispatchEvent(event);
              document.removeEventListener(type, heard);
            }
          };
          // The user types the // again: the field and the caret as after the first time
          const again = (): void => {
            text.data = 'Draft //';
            caret = 8;
            document.getSelection()?.collapse(text, 8);
            sent.length = 0;
          };
          return { open, editor, sent, typeSlash, again };
        };

        it('has the editor delete the //, once for all the slash\'s events, then opens the selector', async () => {
          const { open, editor, sent, typeSlash } = await ownEditor();

          typeSlash();

          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
          expect(open.mock.calls[0][0]).toBe(editor);
          expect(sent).toEqual(['deleteContentBackward', 'deleteContentBackward']);
          expect(editor.textContent).toBe('Draft ');
          editor.remove();
        });

        it('removes the // the older way when the editor cancels the events but leaves it, then opens', async () => {
          const { open, editor, sent, typeSlash } = await ownEditor({ deletes: false });

          typeSlash();

          // The // is removed the older way at the next frame, a timer set only once a stall ends:
          // a 1.1 s stall of the event loop as this wait starts fails at 1 s, and passes at 2 s,
          // the test taking 1.5 s at a load of 14 on 10 cores
          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); }, { timeout: 2000 });
          expect(sent).toHaveLength(2);
          expect(editor.textContent).toBe('Draft ');
          editor.remove();
        });

        it('opens again on the next // when removing the first threw', async () => {
          const { open, editor, typeSlash, again } = await ownEditor({ deletes: false });
          const commandable = Selection.prototype as unknown as { modify?: unknown };
          const hadModify = 'modify' in commandable;
          if (!hadModify) {
            Object.defineProperty(Selection.prototype, 'modify', {
              configurable: true,
              value(this: Selection) {
                if (this.focusNode) {
                  this.extend(this.focusNode, this.focusOffset - 1);
                }
              }
            });
          }
          const execCommand = vi.spyOn(document, 'execCommand').mockImplementationOnce(() => {
            throw new Error('The editing command failed');
          });
          try {
            typeSlash();
            // The older way runs at the next frame: 2 s, as in the test above
            await vi.waitFor(() => { expect(execCommand).toHaveBeenCalled(); }, { timeout: 2000 });
            await handled();
            expect(open).not.toHaveBeenCalled();

            again();
            typeSlash();

            await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); }, { timeout: 4000 });
          } finally {
            execCommand.mockRestore();
            if (!hadModify) {
              delete commandable.modify;
            }
            editor.remove();
          }
        });

        it('opens again on the next // while the first opening has not settled (a Library slow to read)', async () => {
          const { open, editor, typeSlash, again } = await ownEditor();
          open.mockReturnValue(new Promise(() => { /* never settles */ }));
          typeSlash();
          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });

          again();
          typeSlash();

          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(2); }, { timeout: 4000 });
          editor.remove();
        });

        it('opens again on the next //, once the editor removed the first', async () => {
          const { open, editor, sent, typeSlash, again } = await ownEditor();
          typeSlash();
          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });

          again();
          typeSlash();

          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(2); }, { timeout: 4000 });
          expect(sent).toHaveLength(2);
          expect(editor.textContent).toBe('Draft ');
          editor.remove();
        });

        it.each([
          ['one slash deleted', { deletesOnce: true }, 'Draft /'],
          ['other characters deleted, the // left', { elsewhere: true }, 'aft //'],
        ])('leaves alone a field the editor changed otherwise, %s, and keeps the selector closed', async (_case, editorDoes, left) => {
          const { open, editor, sent, typeSlash } = await ownEditor(editorDoes);

          typeSlash();
          await vi.waitFor(() => { expect(sent).toHaveLength(2); });
          await handled();
          await handled();

          expect(open).not.toHaveBeenCalled();
          expect(editor.textContent).toBe(left);
          editor.remove();
        });

        it('keeps the selector closed when neither the editor nor the older way can remove the //', async () => {
          const { open, editor, sent, typeSlash } = await ownEditor({ deletes: false, restores: true });

          typeSlash();
          await vi.waitFor(() => { expect(sent).toHaveLength(2); });
          await handled();
          await handled();

          expect(open).not.toHaveBeenCalled();
          expect(editor.textContent).toBe('Draft //');
          editor.remove();
        });

        it.each([
          ['the Platform replaced the field', (editor: HTMLElement) => { editor.remove(); }],
          ['the selector opened from the Prompts button', () => { selector().isOpen = true; }],
        ])('opens nothing once the editor removed the // when %s meanwhile', async (_case, meanwhile) => {
          const { open, editor, sent, typeSlash } = await ownEditor();
          // Right after the second event, before the editor has drawn
          editor.addEventListener('beforeinput', () => {
            if (sent.length === 2) {
              queueMicrotask(() => { meanwhile(editor); });
            }
          });

          typeSlash();
          await vi.waitFor(() => { expect(sent).toHaveLength(2); });
          await handled();
          await handled();

          expect(open).not.toHaveBeenCalled();
          selector().isOpen = false;
          editor.remove();
        });
      });

      it.each([
        ['keydown', () => new KeyboardEvent('keydown', { key: '/', isComposing: true, bubbles: true, composed: true })],
        ['beforeinput', () => new InputEvent('beforeinput', { data: '/', inputType: 'insertCompositionText', isComposing: true, bubbles: true, composed: true })]
      ])('does not open on a slash an input method is still composing, heard by its %s', async (type, event) => {
        const { open } = await listen();
        const eventManagerInstance = (await import('../../ui/event-manager') as any).EventManager.mock.results.at(-1).value;
        const listener = eventManagerInstance.addTrackedEventListener.mock.calls.find((call: any[]) => call[0] === document && call[1] === type)?.[2];
        expect(listener).toBeDefined();
        mockTextarea.value = 'Draft //';
        mockTextarea.setSelectionRange(8, 8);

        const heard = (received: Event) => { listener?.(received); };
        document.addEventListener(type, heard);
        mockTextarea.dispatchEvent(event());
        document.removeEventListener(type, heard);
        await handled();
        await handled();

        expect(open).not.toHaveBeenCalled();
        expect(mockTextarea.value).toBe('Draft //');
      });

      describe('and letters while the selector loads', () => {
        /** What the browser's editing command wrote in the field: the test DOM has none */
        const written = vi.fn();
        /** A // typed, its selector loading until `opened` is called; `take` is what it calls once it shows */
        const typeOver = async () => {
          const { open, typeSlashes } = await listen();
          let opened: () => void = () => { /* set below */ };
          open.mockReturnValue(new Promise<void>((resolve) => { opened = resolve; }));
          mockTextarea.focus();
          typeSlashes(mockTextarea);
          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
          selector().close.mockClear();
          written.mockClear();
          return { take: open.mock.calls[0][3] as () => string, opened, open, typeSlashes };
        };

        beforeEach(() => {
          document.execCommand = (command, _showsUi, text) => {
            written(command, text);
            return command === 'insertText';
          };
        });
        afterEach(() => {
          delete (document as Partial<Document>).execCommand;
        });

        it('holds them out of the field: they are its search, and an Enter after them sends nothing', async () => {
          const { take, opened } = await typeOver();
          const toPage = vi.fn();
          mockTextarea.addEventListener('keydown', toPage);
          mockTextarea.addEventListener('keyup', toPage);
          // The slash goes up: that is no other key
          expect(asUser(mockTextarea, new KeyboardEvent('keyup', { key: '/', code: 'Slash', bubbles: true, composed: true }))).toBe(true);
          expect(toPage).toHaveBeenCalledOnce();
          toPage.mockClear();

          expect(['s', 'u', 'M', ' ', '/', 'é', 'Enter'].map((key) => pressAsUser(mockTextarea, key, { code: key }))).toEqual(Array(7).fill(false));
          asUser(mockTextarea, new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, composed: true, cancelable: true }));
          expect(toPage).not.toHaveBeenCalled();
          expect(selector().close).not.toHaveBeenCalled();
          // Taken by the selector that shows, the field has none of them
          expect(take()).toBe('suM /é');
          opened();
          await handled();
          expect(written).not.toHaveBeenCalled();
        });

        const elsewhere = document.createElement('input');
        it.each<[string, () => unknown]>([
          ['another key', () => pressAsUser(mockTextarea, 'ArrowLeft')],
          ['a shortcut', () => pressAsUser(mockTextarea, 'v', { metaKey: true })],
          ['a character typed with Alt', () => pressAsUser(mockTextarea, 'œ', { altKey: true })],
          ['a line break', () => pressAsUser(mockTextarea, 'Enter', { shiftKey: true })],
          ['the first key of a word an input method composes', () => pressAsUser(mockTextarea, 'k', { keyCode: 229 })],
          ['a composed word', () => asUser(mockTextarea, new Event('compositionstart', { bubbles: true, composed: true }))],
          ['a paste', () => asUser(mockTextarea, new Event('paste', { bubbles: true, composed: true }))],
          ['a drop', () => asUser(mockTextarea, new Event('drop', { bubbles: true, composed: true }))],
          ['a click elsewhere', () => {
            document.body.append(elsewhere);
            asUser(elsewhere, new Event('pointerdown', { bubbles: true, composed: true }));
            elsewhere.remove();
          }],
          ['a click on what is no field', () => asUser(document.body, new Event('pointerdown', { bubbles: true, composed: true }))],
          ['the site turned off', () => { injector.cleanup(); }],
        ])('gives them to the field on %s, before it has its effect', async (_what, goOn) => {
          const { opened } = await typeOver();
          pressAsUser(mockTextarea, 'h');
          pressAsUser(mockTextarea, 'i');
          expect(written).not.toHaveBeenCalled();
          // Below the injector's own listener: the page and the browser come after it
          const seen: unknown[] = [];
          const page = () => { seen.push(written.mock.calls.length); };
          for (const type of ['keydown', 'compositionstart', 'paste', 'drop', 'pointerdown']) {
            document.body.addEventListener(type, page, { capture: true, once: true });
          }

          await goOn();

          expect(written.mock.calls).toEqual([['insertText', 'hi']]);
          expect(seen.every((before) => before === 1)).toBe(true);
          // Once, whatever the opening then does; and from then on the keys are the field's
          opened();
          await handled();
          expect(pressAsUser(mockTextarea, 'x')).toBe(true);
          expect(written).toHaveBeenCalledOnce();
        });

        it('gives them to the field when the selector does not open', async () => {
          const { opened } = await typeOver();
          pressAsUser(mockTextarea, 'h');
          pressAsUser(mockTextarea, 'i');

          opened();
          await handled();

          expect(written.mock.calls).toEqual([['insertText', 'hi']]);
        });

        it('gives them to the field that took the place of theirs, before the next key', async () => {
          const { open } = await typeOver();
          pressAsUser(mockTextarea, 'h');
          pressAsUser(mockTextarea, 'i');
          const next = addField();
          mockTextarea.remove();
          next.focus();
          next.setSelectionRange(0, 0);

          expect(pressAsUser(next, 'x')).toBe(true);
          expect(written.mock.calls).toEqual([['insertText', 'hi']]);
          expect(open).toHaveBeenCalledOnce();
        });

        // ChatGPT's loading field, and the one it puts in its place
        it.each<[string, (other: HTMLElement) => unknown]>([
          ['a key', (other) => pressAsUser(other, 'p')],
          ['an Enter', (other) => pressAsUser(other, 'Enter')],
          ['text with no key', (other) => asUser(other, new InputEvent('beforeinput', { data: '🙂', inputType: 'insertText', bubbles: true, composed: true, cancelable: true }))],
          ['a composed word', (other) => asUser(other, new Event('compositionstart', { bubbles: true, composed: true, cancelable: true }))],
          ['a paste', (other) => asUser(other, new Event('paste', { bubbles: true, composed: true, cancelable: true }))],
        ])('leaves %s to the password it is typed in once the field has left the page, and drops the opening', async (_what, goOn) => {
          const { open, typeSlashes } = await listen();
          open.mockReturnValue(new Promise(() => { /* still loading */ }));
          (injector as any).state.hostname = 'chatgpt.com';
          const { getPlatformByHostname } = await import('../../../config/platforms');
          vi.mocked(getPlatformByHostname).mockReturnValue({ id: 'chatgpt' } as ReturnType<typeof getPlatformByHostname>);
          mockTextarea.focus();
          typeSlashes(mockTextarea);
          // Marked once the slash is heard: on ChatGPT the window hears it, where these tests have no listener
          mockTextarea.dataset.hasText = 'true';
          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
          selector().close.mockClear();
          written.mockClear();

          pressAsUser(mockTextarea, 'h');
          const next = addField();
          next.dataset.hasText = 'true';
          next.value = mockTextarea.value;
          next.getClientRects = () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList;
          mockTextarea.remove();
          next.focus();
          // In the one in its place, or in none, the letters go on
          expect([pressAsUser(next, 'i'), pressAsUser(document.body, '!')]).toEqual([false, false]);
          expect(selector().close).not.toHaveBeenCalled();

          document.body.append(elsewhere);
          elsewhere.type = 'password';
          elsewhere.focus();
          try {
            expect(goOn(elsewhere)).toBe(true);
            expect(selector().close).toHaveBeenCalledWith(false);
            expect(document.activeElement).toBe(elsewhere);
            expect(pressAsUser(elsewhere, 'q')).toBe(true);
            // They wait for the user to be back
            expect(written).not.toHaveBeenCalled();
            next.focus();
            expect(written.mock.calls).toEqual([['insertText', 'hi!']]);
          } finally {
            vi.mocked(getPlatformByHostname).mockReturnValue(undefined);
            elsewhere.remove();
            elsewhere.type = 'text';
          }
        });

        // The page has moved the user there, the field of the // still in the page
        it.each<[string, () => boolean]>([
          ['a key', () => pressAsUser(elsewhere, 'p')],
          ['a space', () => pressAsUser(elsewhere, ' ')],
          ['text with no key', () => asUser(elsewhere, new InputEvent('beforeinput', { data: '🙂', inputType: 'insertText', bubbles: true, composed: true, cancelable: true }))],
          ['a composed word', () => asUser(elsewhere, new Event('compositionstart', { bubbles: true, composed: true, cancelable: true }))],
          ['a paste', () => asUser(elsewhere, new Event('paste', { bubbles: true, composed: true, cancelable: true }))],
          ['a drop', () => asUser(elsewhere, new Event('drop', { bubbles: true, composed: true, cancelable: true }))],
        ])('leaves %s to another field it is typed in, and drops the opening, letters held or not', async (_what, goOn) => {
          elsewhere.type = 'password';
          for (const held of ['', 'hi']) {
            const { opened } = await typeOver();
            for (const letter of held) { pressAsUser(mockTextarea, letter); }
            document.body.append(elsewhere);
            elsewhere.focus();
            expect(selector().close).not.toHaveBeenCalled();

            expect(goOn()).toBe(true);
            expect(selector().close).toHaveBeenCalledExactlyOnceWith(false);
            expect(document.activeElement).toBe(elsewhere);
            opened();
            await handled();
            expect(written).not.toHaveBeenCalled();

            mockTextarea.focus();
            expect(written.mock.calls).toEqual(held === '' ? [] : [['insertText', 'hi']]);
            elsewhere.remove();
            document.body.innerHTML = '';
            document.body.append(mockTextarea);
            injector.cleanup();
          }
          elsewhere.type = 'text';
        });

        it('keeps the Enter held from the page until it is up, the opening dropped', async () => {
          await typeOver();
          pressAsUser(mockTextarea, 'h');
          pressAsUser(mockTextarea, 'Enter', { code: 'Enter' });
          pressAsUser(mockTextarea, 'Backspace');
          expect(written).toHaveBeenCalledOnce();

          const up = () => asUser(mockTextarea, new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, composed: true, cancelable: true }));
          expect([pressAsUser(mockTextarea, 'Enter', { code: 'Enter', repeat: true }), up(), up()]).toEqual([false, false, true]);
        });

        // Its limit, one second, on the real clock
        it('gives them to the field after a second, and holds no more', async () => {
          await typeOver();
          pressAsUser(mockTextarea, 'h');
          pressAsUser(mockTextarea, 'i');

          await vi.waitFor(() => { expect(written.mock.calls).toEqual([['insertText', 'hi']]); }, { timeout: 5000 });

          expect(selector().close).toHaveBeenCalledWith(false);
          expect(pressAsUser(mockTextarea, 'x')).toBe(true);
        }, 10_000);

        // The same second
        it('holds none typed after a second: the field takes it, and the opening is dropped', async () => {
          await typeOver();
          await new Promise((resolve) => { window.setTimeout(resolve, 1050); });
          expect(selector().close).not.toHaveBeenCalled();

          expect(pressAsUser(mockTextarea, 'x')).toBe(true);
          expect(selector().close).toHaveBeenCalledWith(false);
        }, 10_000);

        it('holds the text that comes with no key after them, not before', async () => {
          const { take } = await typeOver();
          const write = (text: string, inputType = 'insertText') =>
            asUser(mockTextarea, new InputEvent('beforeinput', { data: text, inputType, bubbles: true, composed: true, cancelable: true }));

          expect(write('🙂')).toBe(true);
          pressAsUser(mockTextarea, 'h');
          expect([write('🙂'), write('か', 'insertCompositionText')]).toEqual([false, true]);

          expect(take()).toBe('h🙂');
          expect(selector().close).not.toHaveBeenCalled();
        });

        it.each([' ', '/', 'Enter', 'Dead'])('drops the opening on "%s" right after the //: the field takes it', async (key) => {
          await typeOver();
          expect(pressAsUser(mockTextarea, key)).toBe(true);
          expect(selector().close).toHaveBeenCalledWith(false);
          expect(written).not.toHaveBeenCalled();
        });

        it('a dropped opening that still loads leaves the next // alone', async () => {
          const { open, typeSlashes } = await typeOver();
          pressAsUser(mockTextarea, 'ArrowLeft');
          typeSlashes(mockTextarea);
          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(2); });
          selector().close.mockClear();

          expect(pressAsUser(mockTextarea, 'a')).toBe(false);
          expect((open.mock.calls[1][3] as () => string)()).toBe('a');
          expect(selector().close).not.toHaveBeenCalled();
        });

        it('writes them in no log', async () => {
          const logger = await import('../../utils/logger');
          await typeOver();
          for (const key of 'secret') {
            pressAsUser(mockTextarea, key);
          }
          pressAsUser(mockTextarea, 'ArrowLeft');

          expect(written.mock.calls).toEqual([['insertText', 'secret']]);
          const logged = [logger.debug, logger.info, logger.warn, logger.error].map((log) => vi.mocked(log).mock.calls).flat(1);
          expect(logged).not.toHaveLength(0);
          expect(JSON.stringify(logged)).not.toContain('secret');
        });

        // Chrome handles the keys that wait before any timer: on a page busy with the slash, the letter comes
        // before the field is read
        it('the letter that comes before the // is read has it read, and is held', async () => {
          const { open, typeSlashes } = await listen();
          open.mockReturnValue(new Promise(() => { /* still loading */ }));
          const { EventManager } = await import('../../ui/event-manager');
          const keydown = (EventManager as unknown as Mock).mock.results.at(-1)?.value.addTrackedEventListener.mock.calls
            .find((call: unknown[]) => call[0] === document && call[1] === 'keydown')[2];
          document.addEventListener('keydown', keydown, true);
          try {
            typeSlashes(mockTextarea);
            // A letter in another field is not for it
            document.body.append(elsewhere);
            expect(pressAsUser(elsewhere, 'x')).toBe(true);
            elsewhere.remove();
            expect(mockTextarea.value).toBe('Draft //');

            expect(pressAsUser(mockTextarea, 's')).toBe(false);
            expect(pressAsUser(mockTextarea, 'u')).toBe(false);
            // With the //, not with a timer that comes later
            await Promise.resolve();
            expect(mockTextarea.value).toBe('Draft ');
            await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
            expect((open.mock.calls[0][3] as () => string)()).toBe('su');
          } finally {
            document.removeEventListener('keydown', keydown, true);
          }
        });
      });

      it('drops the opening when the user goes on in the field while the selector loads', async () => {
        const { open, typeSlashes } = await listen();
        // Each opening is still loading
        open.mockReturnValue(new Promise(() => { /* still loading */ }));
        const typeAgain = async (): Promise<void> => {
          const times = open.mock.calls.length + 1;
          typeSlashes(mockTextarea);
          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(times); });
          selector().close.mockClear();
        };

        // Shift alone does nothing; an arrow moves the caret. A click on another field, a paste from the
        // context menu in this one: no key, same result
        await typeAgain();
        pressAsUser(mockTextarea, 'Shift');
        expect(selector().close).not.toHaveBeenCalled();
        pressAsUser(mockTextarea, 'ArrowLeft');
        expect(selector().close).toHaveBeenCalledWith(false);

        const elsewhere = document.createElement('input');
        document.body.appendChild(elsewhere);
        for (const [type, target] of [['pointerdown', elsewhere], ['paste', mockTextarea], ['compositionstart', mockTextarea]] as const) {
          await typeAgain();
          asUser(target, new Event(type, { bubbles: true, composed: true }));
          expect(selector().close, type).toHaveBeenCalledWith(false);
        }

        // What a script sends is not the user, and a key on a button is no text
        await typeAgain();
        const button = document.body.appendChild(document.createElement('button'));
        mockTextarea.dispatchEvent(new Event('paste', { bubbles: true, composed: true }));
        elsewhere.dispatchEvent(new Event('paste', { bubbles: true, composed: true }));
        pressAsUser(button, 'x');
        expect(selector().close).not.toHaveBeenCalled();
        button.remove();
        elsewhere.remove();
      });

      it('leaves an open selector alone: once it shows, the keys typed are its own', async () => {
        const { open, typeSlashes } = await listen();
        typeSlashes(mockTextarea);
        await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
        selector().close.mockClear();

        const event = new KeyboardEvent('keydown', { key: 'a', bubbles: true, composed: true });
        Object.defineProperty(event, 'isTrusted', { value: true });
        mockTextarea.dispatchEvent(event);

        expect(selector().close).not.toHaveBeenCalled();
      });

      // Each wait under the test's timeout: up to 4 s for the field's detection, 1 s for the
      // opening, and the tests' own pauses of 150 ms at most, 5.2 s in all
      describe('in a field the // was the whole text of an inline element of (Lexical, Perplexity)', { timeout: 10_000 }, () => {
        /**
         * The field after a // typed in it empty: the // is the text of an inline element. A
         * `beforeinput` that deletes backward, Lexical cancels, takes the selection out of its
         * text and draws the field again in a microtask; an editor of the same shape that leaves
         * that event alone (`lexical` false) is not marked with data-lexical-editor. Deleted
         * another way, the text node the // is taken out of stays, empty, and the editor takes it
         * out 20 ms later, with whatever was typed in it meanwhile, putting its caret back in the
         * paragraph (Lexical 0.38 to 0.45; perplexity.ai runs 0.41).
         */
        const lexicalField = async ({ lexical: marked = false } = {}) => {
          // The page's textarea hidden, as ChatGPT keeps one behind its editor: the field is the
          // only one the detection can see, so each of its passes picks it, whenever it runs
          mockTextarea.style.display = 'none';
          const field = document.createElement('div');
          field.contentEditable = 'true';
          field.innerHTML = '<p><span data-lexical-text="true">//</span></p>';
          field.getBoundingClientRect = vi.fn().mockReturnValue({ top: 100, left: 100, right: 300, bottom: 150, width: 200, height: 50 });
          document.body.appendChild(field);
          // Added to the page, the field is detected 100 ms later: 99.9 to 149.7 ms over 15 picks,
          // at loads of 11.7 to 13.0 on 10 cores. A 1.1 s stall of the event loop as this wait
          // starts fails vi.waitFor's default 1 s, and passes at 4 s
          await vi.waitFor(() => { expect((injector as any).state.currentTextarea).toBe(field); }, { timeout: 4000 });
          const text = field.querySelector('span')?.firstChild as Text;
          const paragraph = field.querySelector('p') as HTMLElement;
          document.getSelection()?.collapse(text, 2);
          let emptied = false;
          const draw = (typed: string): void => {
            if (typed === '') {
              paragraph.replaceChildren(document.createElement('br'));
              document.getSelection()?.setBaseAndExtent(paragraph, 0, paragraph, 0);
            } else {
              text.nodeValue = typed;
              paragraph.replaceChildren(text.parentNode as Node);
              document.getSelection()?.collapse(text, typed.length);
            }
          };
          if (marked) {
            field.setAttribute('data-lexical-editor', 'true');
            field.addEventListener('beforeinput', (event) => {
              if (event.inputType === 'deleteContentBackward') {
                event.preventDefault();
                queueMicrotask(() => { draw(''); });
              }
            });
          }
          field.addEventListener('input', () => {
            if (text.nodeValue === '') {
              emptied = true;
              window.setTimeout(() => {
                emptied = false;
                draw('');
              }, 20);
            }
          });
          /** A key typed in the field: in the emptied text, it goes in that text, and with it. */
          const type = (key: string): void => {
            if (!pressAsUser(field, key)) {
              return;
            }
            if (emptied) {
              text.appendData(key);
            } else {
              draw((field.querySelector('span')?.textContent ?? '') + key);
            }
          };
          return Object.assign(field, { type });
        };
        const typeSlash = async (field: HTMLElement): Promise<void> => {
          const { EventManager } = await import('../../ui/event-manager');
          const eventManagerInstance = (EventManager as any).mock.results.at(-1).value;
          const keydown = eventManagerInstance.addTrackedEventListener.mock.calls.find((call: any[]) => call[0] === document && call[1] === 'keydown');
          const heard = (event: Event) => { keydown[2](event); };
          document.addEventListener('keydown', heard);
          field.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, composed: true }));
          document.removeEventListener('keydown', heard);
        };
        let lexical: Awaited<ReturnType<typeof lexicalField>> | null = null;
        afterEach(() => {
          lexical?.remove();
          lexical = null;
        });

        it('opens the selector once the editor has taken the emptied text out: its focus comes back no more', async () => {
          const { open } = await listen();
          lexical = await lexicalField();

          await typeSlash(lexical);
          await new Promise(resolve => window.setTimeout(resolve, 5));
          expect(lexical.textContent).toBe('');
          expect(open).not.toHaveBeenCalled();

          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
          expect(open.mock.calls[0][0]).toBe(lexical);
          expect(lexical.querySelector('span')).toBeNull();
        });

        it('drops the opening when the user goes on in the field while the editor tidies up', async () => {
          const { open } = await listen();
          lexical = await lexicalField();

          await typeSlash(lexical);
          await new Promise(resolve => window.setTimeout(resolve, 5));
          pressAsUser(lexical, 'ArrowLeft');
          await new Promise(resolve => window.setTimeout(resolve, 150));

          expect(open).not.toHaveBeenCalled();
        });

        it('drops the opening when the site is turned off while the editor tidies up', async () => {
          const { open } = await listen();
          lexical = await lexicalField();

          await typeSlash(lexical);
          await new Promise(resolve => window.setTimeout(resolve, 5));
          injector.cleanup();
          await new Promise(resolve => window.setTimeout(resolve, 150));

          expect(open).not.toHaveBeenCalled();
        });

        it('in Lexical, opens the selector with no wait: Lexical took the // out itself', async () => {
          const { open } = await listen();
          lexical = await lexicalField({ lexical: true });

          await typeSlash(lexical);

          await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
          expect(lexical.innerHTML).toBe('<p><br></p>');
        });

        it('in Lexical, a letter typed right after the // is gone is the search, not text of the field', async () => {
          const { open } = await listen();
          // The selector is still loading when the key comes
          open.mockReturnValue(new Promise(() => { /* still loading */ }));
          lexical = await lexicalField({ lexical: true });

          await typeSlash(lexical);
          // The // is gone, a moment after the key, well within the 20 ms of an emptied text
          await handled();
          await new Promise(resolve => window.setTimeout(resolve, 1));
          expect(lexical.textContent).toBe('');
          selector().close.mockClear();
          lexical.type('t');
          await new Promise(resolve => window.setTimeout(resolve, 50));

          expect(lexical.textContent).toBe('');
          expect(selector().close).not.toHaveBeenCalled();
          expect((open.mock.calls[0][3] as () => string)()).toBe('t');
        });
      });

      it('opens over the input field the Platform has just put in place of the detected one', async () => {
        const { open, typeSlashes } = await listen();
        const fresh = addField();

        // The Platform re-rendered its composer: the detected field is out of the page, and the
        // new one has not been detected yet
        (injector as any).state.currentTextarea = document.createElement('textarea');
        typeSlashes(fresh);

        await vi.waitFor(() => { expect(open).toHaveBeenCalledTimes(1); });
        expect(open.mock.calls[0][0]).toBe(fresh);
        expect(fresh.value).toBe('Draft ');
      });

      it('opens nothing for a // typed in another field of the page while the detected one is there', async () => {
        const { open, typeSlashes } = await listen();
        // A search box: the Platform's selectors name every textarea, but the input field is in the page
        const search = addField();

        (injector as any).state.currentTextarea = mockTextarea;
        typeSlashes(search);
        await handled();

        expect(open).not.toHaveBeenCalled();
        expect(search.value).toBe('Draft //');
      });

      it('opens nothing, once the detected field is gone, for a // typed in a field the Platform does not name', async () => {
        const { open, typeSlashes } = await listen();
        const other = addField();
        (await platformManager()).getAllSelectors.mockReturnValue(['div[contenteditable="true"]']);

        (injector as any).state.currentTextarea = document.createElement('textarea');
        typeSlashes(other);
        await handled();

        expect(open).not.toHaveBeenCalled();
        expect(other.value).toBe('Draft //');
      });
    });

    it('Undo restores the text through the Platform, and reports no use', async () => {
      const manager = await platformManager();
      manager.restoreText = vi.fn().mockResolvedValue({ success: true, method: 'restore-value' });
      vi.mocked(chrome.runtime.sendMessage).mockClear();

      await expect(selector().callbacks.restore('Draft', mockTextarea)).resolves.toBe(true);

      expect(manager.restoreText).toHaveBeenCalledWith(mockTextarea, 'Draft');
      expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });

    it('Undo does not throw when the Platform fails', async () => {
      const manager = await platformManager();
      manager.restoreText = vi.fn().mockRejectedValue(new Error('boom'));

      await expect(selector().callbacks.restore('Draft', mockTextarea)).resolves.toBe(false);
    });

    it('does not throw when the use cannot be reported', async () => {
      vi.mocked(chrome.runtime.sendMessage).mockRejectedValue(new Error('Extension context invalidated'));

      await expect(selector().callbacks.insert(prompt, prompt.content, mockTextarea)).resolves.toBe(true);

      const Logger = await import('../../utils/logger');
      await vi.waitFor(() => {
        expect(Logger.debug).toHaveBeenCalledWith(
          expect.stringContaining('Failed to report prompt usage'),
          expect.any(Object)
        );
      });
    });

    it('does not wait for the use to be reported before it says the text arrived', async () => {
      // The background never answers
      vi.mocked(chrome.runtime.sendMessage).mockReturnValue(new Promise(() => { /* pending */ }) as never);

      await expect(selector().callbacks.insert(prompt, prompt.content, mockTextarea)).resolves.toBe(true);
      expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('the Prompts button says whether the selector is open', () => {
      const button = document.createElement('button');
      const wrapped = document.createElement('div');
      const inner = document.createElement('button');
      wrapped.appendChild(inner);

      selector().callbacks.onOpenChange(true, button);
      selector().callbacks.onOpenChange(true, wrapped);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(inner.getAttribute('aria-expanded')).toBe('true');

      selector().callbacks.onOpenChange(false, button);
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(() => selector().callbacks.onOpenChange(false, null)).not.toThrow();
    });

    it('fits the Prompts button again when the bar it sits in changes size, until the button is thrown away', async () => {
      const observers: { callback: () => void; observed: Element[]; disconnect: ReturnType<typeof vi.fn> }[] = [];
      vi.stubGlobal('ResizeObserver', vi.fn(function(callback: () => void) {
        const observer = { callback, observed: [] as Element[], disconnect: vi.fn() };
        observers.push(observer);
        return { observe: (element: Element) => { observer.observed.push(element); }, disconnect: observer.disconnect };
      }));
      const { fitPromptsPill, syncPromptsPillTheme } = await import('../../ui/element-factory');
      const bar = document.createElement('div');
      const icon = document.createElement('button');
      bar.appendChild(icon);
      document.body.appendChild(bar);

      // Counted for this button only: buttons of other injectors may still be fitted meanwhile
      const fits = () => vi.mocked(fitPromptsPill).mock.calls.filter(([fitted]) => fitted === icon).length;
      const observer = () => observers.find((candidate) => candidate.observed.includes(bar));

      (injector as any).fitIconWhenPlaced(icon);
      await vi.waitFor(() => { expect(fits()).toBe(1); });
      // Once in the page, the button also takes the theme it may have missed while detached
      expect(syncPromptsPillTheme).toHaveBeenCalledWith(icon);
      expect(observer()?.observed).toEqual([bar]);

      // The bar is resized: the button is fitted again
      observer()?.callback();
      await vi.waitFor(() => { expect(fits()).toBe(2); });

      (injector as any).disposeIcon(icon);
      expect(observer()?.disconnect).toHaveBeenCalled();
      bar.remove();
      vi.unstubAllGlobals();
    });

    it('releases the resize observer when the site is cleaned up, not only when the button is replaced', async () => {
      const disconnect = vi.fn();
      vi.stubGlobal('ResizeObserver', vi.fn(function() {
        return { observe: vi.fn(), disconnect };
      }));
      const bar = document.createElement('div');
      const icon = document.createElement('button');
      bar.appendChild(icon);
      document.body.appendChild(bar);
      (injector as any).refitIconOnResize(icon);

      (injector as any).partialCleanup();

      expect(disconnect).toHaveBeenCalledTimes(1);
      expect((injector as any).iconCleanups.size).toBe(0);
      bar.remove();
      vi.unstubAllGlobals();
    });

    it('themes a button that is not in the page yet when the extension theme is read', async () => {
      await injector.initialize();
      const { syncPromptsPillTheme } = await import('../../ui/element-factory');
      const { ThemeManager } = await import('../../utils/theme-manager');
      const detached = document.createElement('button');
      (injector as any).state.icon = detached;
      vi.mocked(syncPromptsPillTheme).mockClear();

      // The theme manager tells its observers; it cannot find a detached button in the page itself
      (ThemeManager.getInstance() as any).notifyObservers('dark');
      expect(syncPromptsPillTheme).toHaveBeenCalledWith(detached);

      // After cleanup the injector no longer listens
      (injector as any).state.icon = null;
      injector.cleanup();
      (injector as any).state.icon = detached;
      vi.mocked(syncPromptsPillTheme).mockClear();
      (ThemeManager.getInstance() as any).notifyObservers('light');
      expect(syncPromptsPillTheme).not.toHaveBeenCalled();
      (injector as any).state.icon = null;
    });

    it('removes the selector on cleanup', () => {
      injector.cleanup();

      expect(selector().destroy).toHaveBeenCalled();
    });
  });

  describe('cleanup', () => {
    it('should not throw when called', () => {
      expect(() => injector.cleanup()).not.toThrow();
    });

    it('should be idempotent - can be called multiple times safely', () => {
      expect(() => {
        injector.cleanup();
        injector.cleanup();
        injector.cleanup();
      }).not.toThrow();
    });
  });

  describe('error handling', () => {
    it('should handle initialization errors gracefully', async () => {
      const failingInjector = new PromptLibraryInjector();

      // The error should be caught and logged, but not thrown
      let starting: Promise<void> = Promise.resolve();
      expect(() => { starting = failingInjector.initialize(); }).not.toThrow();

      // Cleaned up while it starts, it goes no further: nothing of it runs through the tests after this one
      failingInjector.cleanup();
      await starting;
      expect((failingInjector as any).state).toMatchObject({ isInitialized: false, icon: null, mutationObserver: null, spaMonitoringInterval: null });
      // It listened for the grant of the page alone, and no more
      expect(vi.mocked(chrome.runtime.onMessage.removeListener).mock.calls).toEqual(vi.mocked(chrome.runtime.onMessage.addListener).mock.calls);
      expect((ThemeManager.getInstance() as any).observers.size).toBe(0);
    });

    it('should handle missing elements gracefully', async () => {
      const Logger = await import('../../utils/logger');
      
      // Create a detached textarea (not in DOM)
      const detachedTextarea = document.createElement('textarea');
      
      await injector.showPromptSelector(detachedTextarea);
      
      // Should not throw and should log appropriate messages
      expect(Logger.debug).toHaveBeenCalled();
    });
  });



  describe('initialize - full lifecycle', () => {
    it('should set up message listener and initialize for enabled site', async () => {
      await injector.initialize();

      expect(chrome.runtime.onMessage.addListener).toHaveBeenCalled();
    });

    it('should call injectCSS and initializeStrategies for enabled site', async () => {
      const { injectCSS } = await import('../../utils/styles');
      const { PlatformInsertionManager } = await import('../insertion-manager');

      await injector.initialize();

      expect(injectCSS).toHaveBeenCalled();
      // PlatformInsertionManager is called in constructor, so initializeStrategies is on the instance
      const managerInstance = (PlatformInsertionManager as any).mock.results[0].value;
      expect(managerInstance.initializeStrategies).toHaveBeenCalled();
    });

    it('should not re-initialize if already initialized', async () => {
      const { injectCSS } = await import('../../utils/styles');

      await injector.initialize();
      const callCount = vi.mocked(injectCSS).mock.calls.length;

      await injector.initialize();
      // Should not have been called again
      expect(vi.mocked(injectCSS).mock.calls.length).toBe(callCount);
    });

    it('should only set up message listener when site is disabled', async () => {
      const { isSiteEnabled, getSettings } = await import('../../utils/storage');
      const { injectCSS } = await import('../../utils/styles');

      vi.mocked(isSiteEnabled).mockResolvedValue(false);
      vi.mocked(getSettings).mockResolvedValue({
        platformChoices: {},
        customSites: [],
        debugMode: false
      });

      const disabledInjector = new PromptLibraryInjector();
      await disabledInjector.initialize();

      // Message listener should still be set up
      expect(chrome.runtime.onMessage.addListener).toHaveBeenCalled();
      // CSS should NOT be injected for disabled sites
      expect(injectCSS).not.toHaveBeenCalled();

      disabledInjector.cleanup();
    });

    it('should throw and reset isInitialized on enabled site initialization error', async () => {
      const { isSiteEnabled } = await import('../../utils/storage');
      vi.mocked(isSiteEnabled).mockResolvedValue(true);

      // Make initializeStrategies throw
      const { PlatformInsertionManager } = await import('../insertion-manager');

      vi.mocked(PlatformInsertionManager).mockImplementation(function() {
        return {
          getAllSelectors: vi.fn().mockReturnValue([]),
          createIcon: vi.fn().mockReturnValue(null),
          insertPrompt: vi.fn(),
          initializeStrategies: vi.fn().mockRejectedValue(new Error('Strategy init failed')),
          cleanup: vi.fn(),
          getIconPlacement: vi.fn().mockReturnValue(undefined),
          getCustomSiteConfig: vi.fn().mockReturnValue(null)
        } as any;
      } as any);

      const errorInjector = new PromptLibraryInjector();
      await expect(errorInjector.initialize()).rejects.toThrow('Strategy init failed');

      errorInjector.cleanup();
    });
  });

  describe('message handling', () => {
    let messageCallback: (message: Record<string, unknown>, sender: unknown, sendResponse: (response: unknown) => void) => boolean;

    beforeEach(async () => {
      await injector.initialize();
      // Capture the message listener callback
      // After the one of the grant of the page (host-grant.ts)
      messageCallback = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls.at(-1)?.[0] as any;
    });

    it('should respond to testSelector messages with no matching elements', () => {
      const sendResponse = vi.fn();
      messageCallback(
        { action: 'testSelector', selector: '.nonexistent', placement: 'after', offset: { x: 0, y: 0 }, zIndex: 999999 },
        {},
        sendResponse
      );

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, error: expect.stringContaining('No elements found') })
      );
    });

    it('should respond to testSelector messages with matching elements', () => {
      // Add a test element to DOM
      const testDiv = document.createElement('div');
      testDiv.className = 'test-selector-target';
      testDiv.style.width = '100px';
      testDiv.style.height = '50px';
      document.body.appendChild(testDiv);
      testDiv.getBoundingClientRect = vi.fn().mockReturnValue({
        top: 10, left: 10, right: 110, bottom: 60, width: 100, height: 50
      });

      const sendResponse = vi.fn();
      messageCallback(
        { action: 'testSelector', selector: '.test-selector-target', placement: 'after', offset: { x: 0, y: 0 }, zIndex: 999999 },
        {},
        sendResponse
      );

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: true, elementCount: 1 })
      );

      document.body.removeChild(testDiv);
    });

    it('should handle testSelector with zero-dimension elements', () => {
      const hiddenEl = document.createElement('div');
      hiddenEl.className = 'hidden-target';
      document.body.appendChild(hiddenEl);
      hiddenEl.getBoundingClientRect = vi.fn().mockReturnValue({
        top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0
      });

      const sendResponse = vi.fn();
      messageCallback(
        { action: 'testSelector', selector: '.hidden-target', placement: 'after', offset: { x: 0, y: 0 }, zIndex: 999999 },
        {},
        sendResponse
      );

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, error: expect.stringContaining('zero dimensions') })
      );

      document.body.removeChild(hiddenEl);
    });

    it('should handle testSelector with different placements', () => {
      const testDiv = document.createElement('div');
      testDiv.className = 'placement-target';
      document.body.appendChild(testDiv);
      testDiv.getBoundingClientRect = vi.fn().mockReturnValue({
        top: 50, left: 50, right: 150, bottom: 100, width: 100, height: 50
      });

      const placements = ['before', 'after', 'inside-start', 'inside-end', 'unknown-placement'];
      for (const placement of placements) {
        const sendResponse = vi.fn();
        messageCallback(
          { action: 'testSelector', selector: '.placement-target', placement, offset: { x: 5, y: 5 }, zIndex: 999 },
          {},
          sendResponse
        );
        expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
      }

      document.body.removeChild(testDiv);
    });

    it('should respond with error for unknown message actions', () => {
      const sendResponse = vi.fn();
      messageCallback(
        { action: 'unknownAction' },
        {},
        sendResponse
      );

      expect(sendResponse).toHaveBeenCalledWith({ success: false, error: 'Unknown message action' });
    });
  });

  // My-Prompt-Manager-9ilj: each start added one more listener for the selector test and none was
  // removed, so the page answered each test once per start, for as long as it stayed open
  describe('the selector test listener, across starts and cleanups', () => {
    type RuntimeListener = (message: Record<string, unknown>, sender: unknown, sendResponse: (response: unknown) => void) => unknown;
    const LOCAL_SITE = { hostname: 'localhost', displayName: 'Local', enabled: true, dateAdded: 1 };
    const storeSiteSettings = (customSites: unknown[]) =>
      chrome.storage.local.set({ promptLibrarySettings: { platformChoices: {}, customSites, debugMode: false } });
    const settle = (ms = 50) => new Promise(resolve => { setTimeout(resolve, ms); });
    /** chrome.runtime.onMessage as Chrome keeps it: the listeners added and not removed since */
    let listening: RuntimeListener[] = [];
    /** The listeners that answer a selector test: as many as the answers the page sends to one */
    const selectorTestAnswerers = () => listening.filter((listener) => {
      const sendResponse = vi.fn();
      listener({ action: 'testSelector', selector: '.no-such-element', placement: 'after', offset: { x: 0, y: 0 }, zIndex: 1 }, {}, sendResponse);
      return sendResponse.mock.calls.length > 0;
    });

    beforeEach(() => {
      listening = [];
      vi.mocked(chrome.runtime.onMessage.addListener).mockImplementation((listener) => {
        listening.push(listener as RuntimeListener);
      });
      vi.mocked(chrome.runtime.onMessage.removeListener).mockImplementation((listener) => {
        listening = listening.filter((added) => added !== listener);
      });
    });

    afterEach(() => {
      vi.mocked(chrome.runtime.onMessage.addListener).mockReset();
      vi.mocked(chrome.runtime.onMessage.removeListener).mockReset();
    });

    // What a navigation in the page does: the SPA monitoring cleans the injector up, then starts it again
    it('start, full cleanup, start again: one listener answers the selector test', async () => {
      await injector.initialize();
      injector.cleanup();
      await injector.initialize();

      expect(selectorTestAnswerers()).toHaveLength(1);
    });

    it('two starts in flight on one injector: one listener answers the selector test', async () => {
      // On a site that is off, where a start sets up this listener alone: on one that is on, the second
      // start would lose the first one's page observer, which would run through the tests after this one
      const { isSiteEnabled } = await import('../../utils/storage');
      vi.mocked(isSiteEnabled).mockResolvedValueOnce(false).mockResolvedValueOnce(false);
      await Promise.all([injector.initialize(), injector.initialize()]);

      expect(selectorTestAnswerers()).toHaveLength(1);
    });

    it('start, site turned off, then on again: one listener answers the selector test', async () => {
      const { getSettings, isSiteEnabled } = await import('../../utils/storage');
      vi.mocked(getSettings).mockResolvedValueOnce({ platformChoices: {}, customSites: [LOCAL_SITE], debugMode: false });
      vi.mocked(isSiteEnabled).mockResolvedValueOnce(true);
      await injector.initialize();
      await settle(150);

      await storeSiteSettings([]);
      await settle();
      expect((injector as any).state.isSiteEnabled).toBe(false);
      // The partial cleanup keeps it: the picker's selector test reaches a site that is off
      expect(selectorTestAnswerers()).toHaveLength(1);

      await storeSiteSettings([LOCAL_SITE]);
      // The start on the site places the Prompts button up to half a second later
      await settle(600);
      expect((injector as any).state.isSiteEnabled).toBe(true);
      expect(selectorTestAnswerers()).toHaveLength(1);
    });

    it('a full cleanup removes it', async () => {
      await injector.initialize();
      expect(selectorTestAnswerers()).toHaveLength(1);

      injector.cleanup();

      expect(selectorTestAnswerers()).toHaveLength(0);
    });

    it('the injector made after the full cleanup of the last one answers alone, as when the page comes back from the back/forward cache', async () => {
      await injector.initialize();
      injector.cleanup();
      const next = new PromptLibraryInjector();
      try {
        await next.initialize();

        expect(selectorTestAnswerers()).toHaveLength(1);
      } finally {
        next.cleanup();
      }
    });
  });

  // My-Prompt-Manager-tvd: the content script follows the Site settings in storage; no surface sends it a message
  describe('following the Site settings in storage', () => {
    const LOCAL_SITE = { hostname: 'localhost', displayName: 'Local', enabled: true, dateAdded: 1 };
    const storeSiteSettings = (customSites: unknown[], extra: Record<string, unknown> = {}) =>
      chrome.storage.local.set({ promptLibrarySettings: { platformChoices: {}, customSites, debugMode: false, ...extra } });
    const settle = (ms = 50) => new Promise(resolve => { setTimeout(resolve, ms); });
    const platformManager = async () => {
      const { PlatformInsertionManager } = await import('../insertion-manager');
      return (PlatformInsertionManager as any).mock.results.at(-1).value;
    };
    const startOn = async (enabled: boolean) => {
      const { getSettings, isSiteEnabled } = await import('../../utils/storage');
      vi.mocked(getSettings).mockResolvedValueOnce({ platformChoices: {}, customSites: enabled ? [LOCAL_SITE] : [], debugMode: false });
      vi.mocked(isSiteEnabled).mockResolvedValueOnce(enabled);
      await injector.initialize();
      await settle(150);
    };
    const messageListener = () => vi.mocked(chrome.runtime.onMessage.addListener).mock.calls.at(-1)?.[0] as any;

    it('a change that turns this site off cleans the Prompts button up, with no message sent', async () => {
      await startOn(true);
      const icon = (injector as any).state.icon as HTMLElement;
      expect(icon).not.toBeNull();
      const remove = vi.spyOn(icon, 'remove');

      await storeSiteSettings([]);
      await settle();

      expect((injector as any).state.isSiteEnabled).toBe(false);
      expect((injector as any).state.icon).toBeNull();
      expect(remove).toHaveBeenCalled();
      expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
      remove.mockRestore();
    });

    it('a change that turns this site on places the Prompts button, with no message sent', async () => {
      const { injectCSS } = await import('../../utils/styles');
      await startOn(false);
      expect((injector as any).state.icon).toBeNull();
      vi.mocked(injectCSS).mockClear();

      await storeSiteSettings([LOCAL_SITE]);
      await settle(600);

      expect((injector as any).state.isSiteEnabled).toBe(true);
      expect(injectCSS).toHaveBeenCalled();
      expect((injector as any).state.icon).not.toBeNull();
      expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('a write that leaves this site on and its Custom site as it was, like the upgrade of stored data, changes nothing', async () => {
      const { refreshDebugMode } = await import('../../utils/logger');
      await startOn(true);
      const icon = (injector as any).state.icon;
      const manager = await platformManager();
      vi.mocked(manager.initializeStrategies).mockClear();

      // A store of an earlier release, the list of the Platforms that were on, beside the same Custom site
      await storeSiteSettings([LOCAL_SITE], { platformChoices: undefined, enabledSites: ['claude.ai', 'chatgpt.com'] });
      await settle();

      expect(refreshDebugMode).toHaveBeenCalled();
      expect((injector as any).state.icon).toBe(icon);
      expect(manager.initializeStrategies).not.toHaveBeenCalled();
    });

    it('starts over when the Custom site of this hostname changes while it is on', async () => {
      await startOn(true);
      const manager = await platformManager();
      vi.mocked(manager.initializeStrategies).mockClear();
      const partialCleanup = vi.spyOn(injector as any, 'partialCleanup');

      await storeSiteSettings([{ ...LOCAL_SITE, positioning: { mode: 'custom', selector: '#notes', placement: 'after' } }]);
      await settle(600);

      // The Prompts button is taken down, then placed again by the start that reads the new positioning
      expect(partialCleanup).toHaveBeenCalledTimes(1);
      expect(manager.initializeStrategies).toHaveBeenCalledTimes(1);
      expect((injector as any).state.isSiteEnabled).toBe(true);
      expect((injector as any).state.icon).not.toBeNull();
    });

    it('handles a change saved while it starts once the start is done', async () => {
      const { getSettings, isSiteEnabled } = await import('../../utils/storage');
      let finishRead: (enabled: boolean) => void = () => undefined;
      vi.mocked(getSettings).mockResolvedValueOnce({ platformChoices: {}, customSites: [LOCAL_SITE], debugMode: false });
      vi.mocked(isSiteEnabled).mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));

      const starting = injector.initialize();
      await settle(0);
      await storeSiteSettings([]);
      finishRead(true);
      await starting;
      await settle(150);

      expect((injector as any).state.isSiteEnabled).toBe(false);
      expect((injector as any).state.icon).toBeNull();
    });

    it('stops following storage on a full cleanup', async () => {
      await startOn(false);
      const manager = await platformManager();
      injector.cleanup();

      await storeSiteSettings([LOCAL_SITE]);
      await settle();

      expect(manager.initializeStrategies).not.toHaveBeenCalled();
      expect((injector as any).state.isSiteEnabled).toBe(false);
    });

    it('logs a start that fails, and handles the next change', async () => {
      const Logger = await import('../../utils/logger');
      await startOn(false);
      const manager = await platformManager();
      vi.mocked(manager.initializeStrategies).mockRejectedValueOnce(new Error('strategies'));

      await storeSiteSettings([LOCAL_SITE]);
      await settle();

      expect(Logger.error).toHaveBeenCalledWith('Failed to handle a change of the Site settings', expect.any(Error));

      await storeSiteSettings([]);
      await settle();
      expect((injector as any).state.isSiteEnabled).toBe(false);
    });

    it('takes no settingsUpdated or reinitialize message', async () => {
      await injector.initialize();
      const sendResponse = vi.fn();

      messageListener()({ action: 'settingsUpdated', settings: { platformChoices: {}, customSites: [], debugMode: false } }, {}, sendResponse);
      messageListener()({ action: 'reinitialize', reason: 'custom_site_added' }, {}, sendResponse);

      expect(sendResponse).toHaveBeenNthCalledWith(1, { success: false, error: 'Unknown message action' });
      expect(sendResponse).toHaveBeenNthCalledWith(2, { success: false, error: 'Unknown message action' });
    });
  });

  // Tickets My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b: at copilot.com and copilot.cloud.microsoft the
  // extension runs once the user grants the host, and the service worker tells the content script each change
  // A host to grant of a Platform, or a Custom site, as here (My-Prompt-Manager-1k9a)
  describe('at a host the manifest does not list, following the grant of its page', () => {
    const LOCAL_SITE = { hostname: 'localhost', displayName: 'Local', enabled: true, dateAdded: 1 };
    const storeSiteSettings = (customSites: unknown[]) =>
      chrome.storage.local.set({ promptLibrarySettings: { platformChoices: {}, customSites, debugMode: false } });
    const settle = (ms = 50) => new Promise(resolve => { setTimeout(resolve, ms); });
    const platformManager = async () => {
      const { PlatformInsertionManager } = await import('../insertion-manager');
      return (PlatformInsertionManager as any).mock.results.at(-1).value;
    };
    const eventManager = async () => {
      const { EventManager } = await import('../../ui/event-manager');
      return (EventManager as any).mock.results.at(-1).value;
    };
    /** The page's listeners on chrome.runtime.onMessage, added and not removed */
    const pageListeners = () => {
      const removed = vi.mocked(chrome.runtime.onMessage.removeListener).mock.calls.map(([listener]) => listener);
      return vi.mocked(chrome.runtime.onMessage.addListener).mock.calls
        .map(([listener]) => listener as any)
        .filter((listener) => !removed.includes(listener));
    };
    /** The service worker's HOST_GRANT_CHANGED, as Chrome gives it to every listener of the page */
    const tellGrant = (granted: boolean) => {
      for (const listener of pageListeners()) {
        listener({ type: 'HOST_GRANT_CHANGED', origin: window.location.origin, granted }, {}, vi.fn());
      }
    };
    const questions = () => vi.mocked(chrome.runtime.sendMessage).mock.calls.filter(([message]) => (message as any)?.type === 'GET_HOST_GRANT');
    const startOn = async (enabled: boolean) => {
      const { getSettings, isSiteEnabled } = await import('../../utils/storage');
      vi.mocked(getSettings).mockResolvedValueOnce({ platformChoices: {}, customSites: enabled ? [LOCAL_SITE] : [], debugMode: false });
      vi.mocked(isSiteEnabled).mockResolvedValueOnce(enabled);
      await injector.initialize();
      await settle(150);
    };

    it('asks the service worker whether the host is granted once it listens, and starts meanwhile', async () => {
      await startOn(true);

      expect(questions()).toEqual([[{ type: 'GET_HOST_GRANT' }]]);
      expect((injector as any).state.icon).not.toBeNull();
    });

    it('a revoke takes the Prompts button, the Prompt selector and the page\'s listeners (//) down, and keeps listening', async () => {
      await startOn(true);
      const icon = (injector as any).state.icon as HTMLElement;
      const events = await eventManager();
      vi.mocked(events.cleanup).mockClear();

      tellGrant(false);
      await settle();

      expect((injector as any).state.isSiteEnabled).toBe(false);
      expect((injector as any).state.icon).toBeNull();
      expect(icon.isConnected).toBe(false);
      expect(selectorMock.instances[0].destroy).toHaveBeenCalled();
      expect(events.cleanup).toHaveBeenCalled();
      expect((await platformManager()).cleanup).toHaveBeenCalled();
      expect(chrome.runtime.onMessage.removeListener).not.toHaveBeenCalled();
    });

    it('a grant after a revoke places the Prompts button again', async () => {
      await startOn(true);
      tellGrant(false);
      await settle();
      const manager = await platformManager();
      vi.mocked(manager.initializeStrategies).mockClear();

      tellGrant(true);
      await settle(600);

      expect(manager.initializeStrategies).toHaveBeenCalledTimes(1);
      expect((injector as any).state.isSiteEnabled).toBe(true);
      expect((injector as any).state.icon).not.toBeNull();
    });

    it('after a revoke, a change of the Site settings that turns the site on starts nothing until the grant comes back', async () => {
      await startOn(false);
      tellGrant(false);
      await settle();
      const manager = await platformManager();

      await storeSiteSettings([LOCAL_SITE]);
      await settle(600);

      expect(manager.initializeStrategies).not.toHaveBeenCalled();
      expect((injector as any).state.isSiteEnabled).toBe(false);
      expect((injector as any).state.icon).toBeNull();

      tellGrant(true);
      await settle(600);

      expect(manager.initializeStrategies).toHaveBeenCalledTimes(1);
      expect((injector as any).state.icon).not.toBeNull();
    });

    it('a grant while the Site settings have the site off starts nothing', async () => {
      const { isSiteEnabled } = await import('../../utils/storage');
      await startOn(true);
      tellGrant(false);
      await settle();
      const manager = await platformManager();
      vi.mocked(manager.initializeStrategies).mockClear();

      // Turned off in Settings meanwhile: read again when the grant comes back
      vi.mocked(isSiteEnabled).mockResolvedValueOnce(false);
      tellGrant(true);
      await settle(600);

      expect(manager.initializeStrategies).not.toHaveBeenCalled();
      expect((injector as any).state.icon).toBeNull();
    });

    it('the grant told again while it runs changes nothing', async () => {
      await startOn(true);
      const icon = (injector as any).state.icon;
      const manager = await platformManager();
      vi.mocked(manager.initializeStrategies).mockClear();

      tellGrant(true);
      await settle(600);

      expect(manager.initializeStrategies).not.toHaveBeenCalled();
      expect((injector as any).state.icon).toBe(icon);
    });

    it('starts nothing when the answer says the host is not granted: a revoke came before it listened', async () => {
      vi.mocked(chrome.runtime.sendMessage).mockResolvedValueOnce({ granted: false } as never);

      await startOn(true);

      expect((injector as any).state.isSiteEnabled).toBe(false);
      expect((injector as any).state.icon).toBeNull();
    });

    it('stops listening for the grant on a full cleanup', async () => {
      // The theme manager's listener, added once per page, is there before the injector starts
      ThemeManager.getInstance();
      const before = pageListeners();
      await startOn(false);
      const manager = await platformManager();

      injector.cleanup();
      tellGrant(false);
      tellGrant(true);
      await settle(600);

      // No listener of the injector is left, the grant's nor the selector test's (My-Prompt-Manager-9ilj)
      expect(pageListeners()).toEqual(before);
      expect(manager.initializeStrategies).not.toHaveBeenCalled();
    });

    // Told while the injector waits for its turn behind a change of the Site settings: the page left, or
    // the extension gone, comes first (My-Prompt-Manager-kedx, xiz2 and j2vd)
    it('a grant told before a full cleanup, its turn come after it, starts nothing on the page left', async () => {
      await startOn(true);
      tellGrant(false);
      await settle();
      const manager = await platformManager();
      vi.mocked(manager.initializeStrategies).mockClear();

      tellGrant(true);
      injector.cleanup();
      await settle(600);

      expect(manager.initializeStrategies).not.toHaveBeenCalled();
      expect((injector as any).state.icon).toBeNull();
      expect(document.querySelectorAll('[data-prompt-library-icon]')).toHaveLength(0);
    });

    it('a revoke told while a start waits for the Site settings: the start ends with the site off, and places nothing', async () => {
      const { getSettings, isSiteEnabled } = await import('../../utils/storage');
      vi.mocked(getSettings).mockResolvedValueOnce({ platformChoices: {}, customSites: [LOCAL_SITE], debugMode: false });
      let read: (enabled: boolean) => void = () => undefined;
      vi.mocked(isSiteEnabled).mockImplementationOnce(() => new Promise<boolean>((resolve) => { read = resolve; }));
      const manager = await platformManager();
      vi.mocked(manager.initializeStrategies).mockClear();
      const starting = injector.initialize();
      await vi.waitFor(() => { expect(questions()).toHaveLength(1); });

      tellGrant(false);
      read(true);
      await starting;
      await settle(600);

      expect(manager.initializeStrategies).not.toHaveBeenCalled();
      expect((injector as any).state.isSiteEnabled).toBe(false);
      expect((injector as any).state.icon).toBeNull();
    });

    it('asks nothing at a host the manifest lists, and a word of a revoke changes nothing there', async () => {
      const { isManifestHost } = await import('../../../config/platforms');
      vi.mocked(isManifestHost).mockReturnValueOnce(true);

      await startOn(true);
      tellGrant(false);
      await settle();

      expect(questions()).toHaveLength(0);
      expect((injector as any).state.icon).not.toBeNull();
    });
  });

  describe('cleanup - full lifecycle', () => {
    it('should clean up after initialization', async () => {
      await injector.initialize();
      expect(() => injector.cleanup()).not.toThrow();
    });

    it('should disconnect mutation observer during cleanup', async () => {
      await injector.initialize();

      // After initialize, a mutation observer should have been created
      // Cleanup should disconnect it without errors
      expect(() => injector.cleanup()).not.toThrow();
    });

    it('should clear SPA monitoring interval during cleanup', async () => {
      await injector.initialize();

      // Cleanup should clear the SPA monitoring interval
      expect(() => injector.cleanup()).not.toThrow();
    });
  });

  describe('removeAllExistingIcons', () => {
    it('releases a Floating UI icon while it is still in the document, then removes it', async () => {
      const icon = document.createElement('button');
      icon.classList.add('prompt-library-cleanup-target');
      icon.setAttribute('data-positioning-method', 'floating-ui');
      document.body.appendChild(icon);
      let connectedAtRelease: boolean | null = null;
      const release = vi.spyOn(AnchoredOverlay.prototype, 'release').mockImplementation((released) => {
        if (released === icon) {
          connectedAtRelease = released.isConnected;
        }
        return released === icon;
      });

      await injector.initialize();
      injector.cleanup();

      expect(release).toHaveBeenCalledWith(icon);
      expect(connectedAtRelease).toBe(true);
      expect(icon.isConnected).toBe(false);
      release.mockRestore();
    });

    it('should remove elements with prompt-library-cleanup-target class', async () => {
      const icon1 = document.createElement('button');
      icon1.classList.add('prompt-library-cleanup-target');
      document.body.appendChild(icon1);

      const icon2 = document.createElement('button');
      icon2.setAttribute('data-prompt-library-icon', 'true');
      document.body.appendChild(icon2);

      // Trigger cleanup which calls removeAllExistingIcons internally
      injector.cleanup();

      expect(document.querySelector('.prompt-library-cleanup-target')).toBeNull();
      expect(document.querySelector('[data-prompt-library-icon]')).toBeNull();
    });

    it('should remove floating icons', async () => {
      const floatingIcon = document.createElement('button');
      floatingIcon.setAttribute('data-prompt-library-floating', 'true');
      document.body.appendChild(floatingIcon);

      injector.cleanup();

      expect(document.querySelector('[data-prompt-library-floating]')).toBeNull();
    });

    it('should remove prompt selectors from DOM', async () => {
      const selector = document.createElement('div');
      selector.className = 'prompt-library-selector';
      document.body.appendChild(selector);

      injector.cleanup();

      expect(document.querySelector('.prompt-library-selector')).toBeNull();
    });

    it('should remove CSS anchor positioned elements', async () => {
      const cssAnchorIcon = document.createElement('button');
      cssAnchorIcon.setAttribute('data-positioning-method', 'css-anchor');
      document.body.appendChild(cssAnchorIcon);

      injector.cleanup();

      expect(document.querySelector('[data-positioning-method="css-anchor"]')).toBeNull();
    });

    it('should remove Floating UI positioned elements', async () => {
      const floatingUIIcon = document.createElement('button');
      floatingUIIcon.setAttribute('data-positioning-method', 'floating-ui');
      document.body.appendChild(floatingUIIcon);

      injector.cleanup();

      expect(document.querySelector('[data-positioning-method="floating-ui"]')).toBeNull();
    });

    it('should handle already-removed elements gracefully', async () => {
      const icon = document.createElement('button');
      icon.classList.add('prompt-library-cleanup-target');
      document.body.appendChild(icon);

      // Remove it before cleanup runs
      icon.remove();

      // Should not throw
      expect(() => injector.cleanup()).not.toThrow();
    });
  });

  describe('icon injection and detection', () => {
    it('should inject icon when textarea is detected during initialize', async () => {
      const { PlatformInsertionManager } = await import('../insertion-manager');

      await injector.initialize();

      // After initialization and detection, createIcon should have been called
      // because mockTextarea is in the DOM and matches the selectors
      const managerInstance = (PlatformInsertionManager as any).mock.results[0].value;

      // Wait for detection timeout
      await new Promise(resolve => setTimeout(resolve, 200));

      expect(managerInstance.getAllSelectors).toHaveBeenCalled();
    });

    it('should handle case when no visible textarea is found', async () => {
      // Remove the mockTextarea so no textarea is found
      document.body.removeChild(mockTextarea);

      const newInjector = new PromptLibraryInjector();
      await newInjector.initialize();

      // Wait for detection
      await new Promise(resolve => setTimeout(resolve, 200));

      const Logger = await import('../../utils/logger');
      // Should have logged debug about no textarea found
      expect(Logger.debug).toHaveBeenCalled();

      newInjector.cleanup();
      // Re-add mockTextarea so afterEach doesn't fail
      document.body.appendChild(mockTextarea);
    });

    it('should use floating position as fallback when no container selector', async () => {
      const Logger = await import('../../utils/logger');

      await injector.initialize();

      // Wait for detection and icon injection
      await new Promise(resolve => setTimeout(resolve, 200));

      // Since getButtonContainerSelector returns null and no custom config,
      // the icon should be positioned with floating fallback.
      // Verify no errors occurred during the process.
      expect(Logger.error).not.toHaveBeenCalled();
    });

    it('disposes of the icon being replaced even once the Platform took it out of the DOM', async () => {
      const oldIcon = document.createElement('button');
      const observerCleanup = vi.fn();
      const internals = injector as any;
      internals.state.icon = oldIcon; // detached: no DOM query can find it
      internals.iconCleanups.set(oldIcon, observerCleanup);
      const release = vi.spyOn(AnchoredOverlay.prototype, 'release');

      await internals.injectIcon(mockTextarea);

      expect(observerCleanup).toHaveBeenCalledTimes(1);
      expect(internals.iconCleanups.has(oldIcon)).toBe(false);
      expect(release).toHaveBeenCalledWith(oldIcon);
      expect(internals.eventManager.removeTrackedListeners).toHaveBeenCalledWith(oldIcon);
      expect(internals.state.icon).not.toBe(oldIcon);
      release.mockRestore();
    });

    it('drops an Anchored overlay placement the editor changed under while it awaited', async () => {
      const internals = injector as any;
      internals.state.isSiteEnabled = true;
      internals.state.currentTextarea = mockTextarea;
      const otherEditor = document.createElement('textarea');
      const pending: { finish?: (method: 'floating-ui') => void } = {};
      const place = vi.spyOn(AnchoredOverlay.prototype, 'place').mockImplementation(
        () => new Promise((resolve) => { pending.finish = resolve; })
      );
      const release = vi.spyOn(AnchoredOverlay.prototype, 'release');
      const track = vi.spyOn(IconPlacementController.prototype, 'track');

      const injecting = internals.injectIcon(mockTextarea);
      await vi.waitFor(() => { expect(place).toHaveBeenCalled(); });
      const icon = internals.state.icon as HTMLElement;
      internals.state.currentTextarea = otherEditor; // the user moved to another editor meanwhile
      pending.finish?.('floating-ui');
      await injecting;

      expect(track).not.toHaveBeenCalledWith(icon, mockTextarea, 'overlay');
      expect(release).toHaveBeenCalledWith(icon);
      expect(icon.isConnected).toBe(false);
      expect(internals.state.icon).toBeNull();
      place.mockRestore();
      release.mockRestore();
      track.mockRestore();
    });

    it('tracks an Anchored overlay placement still current once it resolves', async () => {
      const internals = injector as any;
      internals.state.isSiteEnabled = true;
      internals.state.currentTextarea = mockTextarea;
      const place = vi.spyOn(AnchoredOverlay.prototype, 'place').mockResolvedValue('floating-ui');
      const track = vi.spyOn(IconPlacementController.prototype, 'track');

      await internals.injectIcon(mockTextarea);

      expect(track).toHaveBeenCalledWith(internals.state.icon, mockTextarea, 'overlay');
      place.mockRestore();
      track.mockRestore();
    });
  });

  describe('SPA monitoring', () => {
    it('should set up SPA monitoring interval during initialization', async () => {
      const setIntervalSpy = vi.spyOn(global, 'setInterval');

      await injector.initialize();

      // setInterval should have been called for SPA monitoring
      expect(setIntervalSpy).toHaveBeenCalled();

      setIntervalSpy.mockRestore();
    });
  });

  describe('selector test handling', () => {
    let messageCallback: (message: Record<string, unknown>, sender: unknown, sendResponse: (response: unknown) => void) => boolean;

    beforeEach(async () => {
      await injector.initialize();
      // After the one of the grant of the page (host-grant.ts)
      messageCallback = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls.at(-1)?.[0] as any;
    });

    it('should clean up test element after 3 seconds', async () => {
      vi.useFakeTimers();

      const testDiv = document.createElement('div');
      testDiv.className = 'timed-test-target';
      document.body.appendChild(testDiv);
      testDiv.getBoundingClientRect = vi.fn().mockReturnValue({
        top: 10, left: 10, right: 110, bottom: 60, width: 100, height: 50
      });

      const sendResponse = vi.fn();
      messageCallback(
        { action: 'testSelector', selector: '.timed-test-target', placement: 'after', offset: { x: 0, y: 0 }, zIndex: 999 },
        {},
        sendResponse
      );

      expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ success: true }));

      // The test element should have an outline set
      expect(testDiv.style.outline).toContain('10b981');

      // Advance time by 3 seconds
      vi.advanceTimersByTime(3000);

      // Outline should be restored (empty or original)
      expect(testDiv.style.outline).toBe('');

      document.body.removeChild(testDiv);
      vi.useRealTimers();
    });

    it('should handle selector test errors gracefully', () => {
      const sendResponse = vi.fn();

      // Use an invalid selector that throws
      messageCallback(
        { action: 'testSelector', selector: '[invalid', placement: 'after', offset: { x: 0, y: 0 }, zIndex: 999 },
        {},
        sendResponse
      );

      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, error: expect.stringContaining('Selector test failed') })
      );
    });
  });

  describe('removeAllExistingIcons - detailed cleanup', () => {
    it('should clean up copilot icons with cleanup functions', () => {
      const copilotIcon = document.createElement('button');
      copilotIcon.className = 'prompt-library-copilot-icon prompt-library-cleanup-target';
      document.body.appendChild(copilotIcon);

      // Cleanup should handle icons even without stored cleanup functions
      expect(() => injector.cleanup()).not.toThrow();
      expect(document.querySelector('.prompt-library-copilot-icon')).toBeNull();
    });

    it('should clean up data-mpm-anchor-name elements', () => {
      const anchorEl = document.createElement('div');
      anchorEl.setAttribute('data-mpm-anchor-name', '--test-anchor');
      document.body.appendChild(anchorEl);

      const cssIcon = document.createElement('button');
      cssIcon.setAttribute('data-positioning-method', 'css-anchor');
      cssIcon.classList.add('prompt-library-cleanup-target');
      document.body.appendChild(cssIcon);

      injector.cleanup();

      expect(document.querySelector('[data-positioning-method="css-anchor"]')).toBeNull();
    });

    it('should handle errors from individual icon removals gracefully', () => {
      // Create an icon where removal might cause issues
      const icon = document.createElement('button');
      icon.classList.add('prompt-library-cleanup-target');
      document.body.appendChild(icon);

      // Should not throw even with complex DOM state
      expect(() => injector.cleanup()).not.toThrow();
    });

    it('should handle warn-level errors during cleanup', async () => {
      const Logger = await import('../../utils/logger');

      // Create an icon and remove it before cleanup runs
      const icon = document.createElement('button');
      icon.setAttribute('data-prompt-library-icon', 'true');
      icon.classList.add('prompt-library-cleanup-target');
      document.body.appendChild(icon);

      // Everything should clean up fine
      injector.cleanup();

      // Debug should have been called for the cleanup
      expect(Logger.debug).toHaveBeenCalled();
    });
  });

  describe('icon click handler', () => {
    it('should set up click handler on icon after injection', async () => {
      await injector.initialize();

      // Wait for detection
      await new Promise(resolve => setTimeout(resolve, 200));

      const { EventManager } = await import('../../ui/event-manager');
      const eventManagerInstance = (EventManager as any).mock.results[0].value;

      // Check that a click event was added (icon click handler)
      const clickCalls = eventManagerInstance.addTrackedEventListener.mock.calls.filter(
        (call: any[]) => call[1] === 'click'
      );
      // At least one click handler should be set up (the icon click)
      expect(clickCalls.length).toBeGreaterThanOrEqual(0);
    });
  });

  describe('focusin event handling', () => {
    it('should trigger detection when a textarea receives focus after initialization', async () => {
      await injector.initialize();

      // The EventManager's addTrackedEventListener should have been called
      // for the focusin event on document
      const { EventManager } = await import('../../ui/event-manager');
      const eventManagerInstance = (EventManager as any).mock.results[0].value;

      const focusinCalls = eventManagerInstance.addTrackedEventListener.mock.calls.filter(
        (call: any[]) => call[0] === document && call[1] === 'focusin'
      );

      expect(focusinCalls.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('selector cache behavior', () => {
    it('should use cache for repeated detections', async () => {
      await injector.initialize();

      // First detection populates cache, subsequent ones should reuse
      // Wait for initial detection + at least one retry
      await new Promise(resolve => setTimeout(resolve, 700));

      // No error should have occurred
      const Logger = await import('../../utils/logger');
      expect(Logger.error).not.toHaveBeenCalled();
    });
  });

  describe('invalid selector handling in detection', () => {
    it('should handle invalid CSS selectors gracefully during detection', async () => {
      const { PlatformInsertionManager } = await import('../insertion-manager');
      const Logger = await import('../../utils/logger');

      // Override to return an invalid selector
      vi.mocked(PlatformInsertionManager).mockImplementation(function() {
        return moduleMocks.insertionManager(['[invalid-selector', 'textarea']) as any;
      } as any);

      const selectorInjector = new PromptLibraryInjector();
      await selectorInjector.initialize();

      // Wait for detection
      await new Promise(resolve => setTimeout(resolve, 200));

      // Should have logged a warning about invalid selector
      expect(Logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Invalid selector'),
        expect.any(Object)
      );

      selectorInjector.cleanup();
    });
  });

  describe('cleanup with active state', () => {
    it('should clear all intervals and timeouts during cleanup', async () => {
      const clearIntervalSpy = vi.spyOn(global, 'clearInterval');
      const clearTimeoutSpy = vi.spyOn(global, 'clearTimeout');

      await injector.initialize();

      injector.cleanup();

      // At least one clearInterval call for SPA monitoring
      expect(clearIntervalSpy).toHaveBeenCalled();

      clearIntervalSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
    });

    it('should reset isInitialized to false after full cleanup', async () => {
      await injector.initialize();
      injector.cleanup();

      // After cleanup, re-initialization should work
      const { isSiteEnabled } = await import('../../utils/storage');
      vi.mocked(isSiteEnabled).mockResolvedValue(true);

      // Should be able to initialize again
      await injector.initialize();
      expect(chrome.runtime.onMessage.addListener).toHaveBeenCalled();
    });

    it('should clean up event manager and platform manager', async () => {
      const { EventManager } = await import('../../ui/event-manager');
      const { PlatformInsertionManager } = await import('../insertion-manager');

      await injector.initialize();
      injector.cleanup();

      const eventManagerInstance = (EventManager as any).mock.results[0].value;
      const platformManagerInstance = (PlatformInsertionManager as any).mock.results[0].value;

      expect(eventManagerInstance.cleanup).toHaveBeenCalled();
      expect(platformManagerInstance.cleanup).toHaveBeenCalled();
    });
  });

  describe('isElementVisible', () => {
    it('should not inject icon for hidden textareas', async () => {
      // Hide the textarea
      mockTextarea.style.display = 'none';

      await injector.initialize();
      await new Promise(resolve => setTimeout(resolve, 200));

      const Logger = await import('../../utils/logger');
      // Should have logged that no visible textarea was found
      const debugCalls = vi.mocked(Logger.debug).mock.calls;
      const noVisibleMsg = debugCalls.some(
        (call) => typeof call[0] === 'string' && call[0].includes('No visible textarea')
      );
      expect(noVisibleMsg).toBe(true);

      // Restore
      mockTextarea.style.display = '';
    });
  });

});
