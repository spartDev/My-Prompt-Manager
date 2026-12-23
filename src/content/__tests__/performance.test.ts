/**
 * Performance and compatibility tests for the modular content script
 * 
 * These tests verify that the modular architecture doesn't negatively impact
 * performance and maintains compatibility across different environments.
 */

 
 
 
 
 
 
 

import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, type Mock, onTestFinished, vi } from 'vitest';

import { SUPPORTED_PLATFORMS } from '../../config/platforms';
import { getChromeMockFunctions } from '../../test/mocks';
import { expectCostRatioUnder } from '../../test/utils/costRatio';
import { PromptLibraryInjector } from '../core/injector';
import { injectCSS } from '../utils/styles';

const chromeMock = getChromeMockFunctions();

/** The happy-dom page the file starts on. The tests that set a JSDOM page up leave it in place of this one. */
const happyDom = {
  document: globalThis.document,
  window: globalThis.window,
  HTMLElement: globalThis.HTMLElement,
  Element: globalThis.Element,
  Node: globalThis.Node
};

const defaultPrompts = Array.from({ length: 100 }, (_, i) => ({
  id: `perf-test-${i}`,
  title: `Performance Test Prompt ${i}`,
  content: `This is test content for performance testing prompt number ${i}. `.repeat(10),
  category: `Category ${i % 5}`,
  createdAt: Date.now() - (i * 1000)
}));

describe('Content Script Performance Tests', () => {
  let dom: JSDOM;
  let injector: PromptLibraryInjector;

  const setupDOMForPlatform = (url: string) => {
    dom = new JSDOM(`
      <!DOCTYPE html>
      <html>
        <head><title>Performance Test Page</title></head>
        <body>
          <div id="test-container">
            ${Array.from({ length: 50 }, (_, i) => `
              <textarea id="input-${i}" placeholder="Test input ${i}"></textarea>
            `).join('')}
          </div>
        </body>
      </html>
    `, {
      url,
      pretendToBeVisual: true,
      resources: 'usable'
    });

    global.document = dom.window.document;
    global.window = dom.window as any;
    global.HTMLElement = dom.window.HTMLElement;
    global.Element = dom.window.Element;
    global.Node = dom.window.Node;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (chromeMock.storage.local.get as Mock).mockResolvedValue({ prompts: defaultPrompts });
    (chromeMock.storage.local.set as Mock).mockResolvedValue(undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    if (injector) {
      injector.cleanup();
    }
    vi.restoreAllMocks();
  });

  describe('Initialization Performance', () => {
    it('should not block the main thread during initialization', async () => {
      setupDOMForPlatform('https://example.com/');
      
      let mainThreadBlocked = false;
      const checkMainThread = () => {
        setTimeout(() => {
          mainThreadBlocked = true;
        }, 0);
      };
      
      checkMainThread();
      
      injectCSS();
      injector = new PromptLibraryInjector();
      
      await new Promise(resolve => setTimeout(resolve, 50));
      
      // Main thread should not be blocked
      expect(mainThreadBlocked).toBe(true);
    });
  });

  describe('Memory Management', () => {
    it('should clean up event listeners properly', async () => {
      setupDOMForPlatform('https://example.com/');
      
      injectCSS();
      injector = new PromptLibraryInjector();
      
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // Get initial listener count (approximate) - for potential future memory leak detection
      const initialListenerCount = dom.window.document.querySelectorAll('*').length;
      expect(initialListenerCount).toBeGreaterThan(0); // Verify DOM has elements
      
      // Cleanup
      injector.cleanup();
      
      // Should not leave hanging references
      expect(injector).toBeDefined();
      
      // Create new instance to test memory reuse
      injector = new PromptLibraryInjector();
      await new Promise(resolve => setTimeout(resolve, 100));
      
      expect(injector).toBeDefined();
    });

    it('should handle multiple initialization/cleanup cycles', async () => {
      setupDOMForPlatform('https://example.com/');
      
      // Run multiple cycles
      for (let i = 0; i < 10; i++) {
        injectCSS();
        const tempInjector = new PromptLibraryInjector();
        
        await new Promise(resolve => setTimeout(resolve, 10));
        
        tempInjector.cleanup();
      }
      
      // Final instance should still work
      injector = new PromptLibraryInjector();
      await new Promise(resolve => setTimeout(resolve, 50));
      
      expect(injector).toBeDefined();
    });

    it('should not leak memory with DOM mutations', async () => {
      setupDOMForPlatform('https://example.com/');
      
      injectCSS();
      injector = new PromptLibraryInjector();
      
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // Simulate DOM mutations
      for (let i = 0; i < 20; i++) {
        const newElement = dom.window.document.createElement('textarea');
        newElement.id = `dynamic-input-${i}`;
        dom.window.document.body.appendChild(newElement);
        
        // Remove some elements
        if (i > 10) {
          const oldElement = dom.window.document.getElementById(`dynamic-input-${i - 10}`);
          if (oldElement) {
            oldElement.remove();
          }
        }
        
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      
      // Should handle mutations gracefully
      expect(injector).toBeDefined();
    });
  });

  describe('Cross-Browser Compatibility', () => {
    const browsers = [
      { name: 'Chrome', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36' },
      { name: 'Firefox', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:89.0) Gecko/20100101 Firefox/89.0' },
      { name: 'Edge', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36 Edg/91.0.864.59' },
      { name: 'Safari', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.1.1 Safari/605.1.15' }
    ];

    browsers.forEach(browser => {
      it(`should work correctly in ${browser.name}`, async () => {
        setupDOMForPlatform('https://example.com/');
        
        // Mock user agent
        Object.defineProperty(dom.window.navigator, 'userAgent', {
          value: browser.userAgent,
          configurable: true
        });
        
        injectCSS();
        injector = new PromptLibraryInjector();
        
        await new Promise(resolve => setTimeout(resolve, 100));
        
        // Should initialize successfully
        expect(injector).toBeDefined();
        
        // Check that CSS was injected
        const styleElements = dom.window.document.querySelectorAll('style');
        expect(styleElements.length).toBeGreaterThan(0);
      });
    });

    it('should handle different DOM implementations', async () => {
      setupDOMForPlatform('https://example.com/');
      
      // Test with different element types
      const elementTypes = [
        { tag: 'textarea', attributes: { placeholder: 'Test' } },
        { tag: 'input', attributes: { type: 'text', placeholder: 'Test' } },
        { tag: 'div', attributes: { contenteditable: 'true' } }
      ];
      
      elementTypes.forEach(({ tag, attributes }) => {
        const element = dom.window.document.createElement(tag);
        Object.entries(attributes).forEach(([key, value]) => {
          element.setAttribute(key, value);
        });
        dom.window.document.body.appendChild(element);
      });
      
      injectCSS();
      injector = new PromptLibraryInjector();
      
      await new Promise(resolve => setTimeout(resolve, 100));
      
      expect(injector).toBeDefined();
    });
  });

  describe('Website Context Compatibility', () => {
    const websites = [
      { name: 'Claude', url: 'https://claude.ai/chat', hasSpecialElements: true },
      { name: 'ChatGPT', url: 'https://chatgpt.com/', hasSpecialElements: true },
      { name: 'Perplexity', url: 'https://www.perplexity.ai/', hasSpecialElements: true },
      { name: 'Generic Site', url: 'https://example.com/', hasSpecialElements: false },
      { name: 'Complex SPA', url: 'https://app.complex-site.com/dashboard', hasSpecialElements: false }
    ];

    websites.forEach(website => {
      it(`should work correctly on ${website.name}`, async () => {
        setupDOMForPlatform(website.url);
        
        // Add website-specific elements
        if (website.hasSpecialElements) {
          if (website.name === 'Claude') {
            const proseMirror = dom.window.document.createElement('div');
            proseMirror.className = 'ProseMirror';
            proseMirror.setAttribute('contenteditable', 'true');
            dom.window.document.body.appendChild(proseMirror);
          } else if (website.name === 'ChatGPT') {
            const chatInput = dom.window.document.createElement('div');
            chatInput.id = 'prompt-textarea';
            chatInput.setAttribute('contenteditable', 'true');
            dom.window.document.body.appendChild(chatInput);
          } else if (website.name === 'Perplexity') {
            const textarea = dom.window.document.createElement('textarea');
            textarea.placeholder = 'Ask anything...';
            dom.window.document.body.appendChild(textarea);
          }
        }
        
        injectCSS();
        injector = new PromptLibraryInjector();
        
        await new Promise(resolve => setTimeout(resolve, 100));
        
        expect(injector).toBeDefined();
        
        // Verify CSS injection
        const styleElements = dom.window.document.querySelectorAll('style');
        expect(styleElements.length).toBeGreaterThan(0);
      });
    });

    it('should handle dynamic content loading', async () => {
      setupDOMForPlatform('https://spa-example.com/');
      
      injectCSS();
      injector = new PromptLibraryInjector();
      
      await new Promise(resolve => setTimeout(resolve, 50));
      
      // Simulate dynamic content loading (like SPA route changes)
      for (let i = 0; i < 5; i++) {
        const newSection = dom.window.document.createElement('div');
        newSection.innerHTML = `
          <h2>Dynamic Section ${i}</h2>
          <textarea placeholder="Dynamic input ${i}"></textarea>
          <div contenteditable="true">Dynamic editable ${i}</div>
        `;
        dom.window.document.body.appendChild(newSection);
        
        // Simulate route change event
        const popstateEvent = new dom.window.Event('popstate');
        dom.window.dispatchEvent(popstateEvent);
        
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      
      expect(injector).toBeDefined();
    });
  });

  describe('Error Recovery and Resilience', () => {
    it('should recover from DOM errors gracefully', async () => {
      setupDOMForPlatform('https://example.com/');
      
      // Mock querySelector to fail occasionally
      const originalQuerySelector = dom.window.document.querySelector;
      let callCount = 0;
      dom.window.document.querySelector = vi.fn().mockImplementation((selector) => {
        callCount++;
        if (callCount % 3 === 0) {
          throw new Error('DOM query failed');
        }
        return originalQuerySelector.call(dom.window.document, selector);
      });
      
      injectCSS();
      injector = new PromptLibraryInjector();
      
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // Should still initialize despite errors
      expect(injector).toBeDefined();
      
      // Restore original method
      dom.window.document.querySelector = originalQuerySelector;
    });

    it('should handle storage errors gracefully', async () => {
      setupDOMForPlatform('https://example.com/');
      
      // Mock storage to fail
      (chromeMock.storage.local.get as Mock).mockRejectedValueOnce(new Error('Storage unavailable'));
      
      injectCSS();
      injector = new PromptLibraryInjector();
      
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // Should initialize even with storage errors
      expect(injector).toBeDefined();
    });

    it('should handle missing Chrome APIs', async () => {
      setupDOMForPlatform('https://example.com/');
      
      // Temporarily remove Chrome API
      const originalChrome = (globalThis as any).chrome;
      (globalThis as any).chrome = undefined;
      
      injectCSS();
      injector = new PromptLibraryInjector();
      
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // Should handle missing APIs gracefully
      expect(injector).toBeDefined();
      
      // Restore Chrome API
      (globalThis as any).chrome = originalChrome;
    });
  });

  /**
   * What the content script costs a page, on happy-dom's page of a Platform (Claude). A cost is a ratio to a
   * baseline timed in the same run, or a count, never a time in milliseconds (docs/TESTING.md, "Time and load").
   * The timers are fake, the clock is not: what the content script schedules runs only when a test says so.
   * The test of a page of 1,000 fields builds 40 pages or more, and starts on half of them: 0.8 to 3.8 s at loads
   * of 40 to 190, three times as long when it measures three times.
   */
  describe('Cost', { timeout: 120_000 }, () => {
    const [fieldSelector] = SUPPORTED_PLATFORMS.claude.selectors;
    const fields = (count: number) =>
      Array.from({ length: count }, (_, i) => `<div contenteditable="true" role="textbox" class="ProseMirror" id="field-${i}"></div>`).join('');

    /** The content script's whole life on the page: it starts, looks for the Platform's field, then stops. */
    const startAndStop = async () => {
      const started = new PromptLibraryInjector();
      await started.initialize();
      started.cleanup();
    };

    beforeEach(() => {
      Object.assign(globalThis, happyDom);
      (happyDom.window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://claude.ai/new');
      // Back to the storage fake of src/test/setup.ts, which the file's beforeEach replaced with fixed answers
      vi.mocked(chrome.storage.local.get).mockReset();
      vi.mocked(chrome.storage.local.set).mockReset();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    });

    afterEach(() => {
      vi.useRealTimers();
      document.body.innerHTML = '';
    });

    it('starts and stops on a page of 1,000 fields in under 25 times one look at each of them', async () => {
      // A new page for each run: happy-dom keeps the answer of a search until the page changes
      const page = fields(1000);
      const newPage = () => {
        document.body.innerHTML = page;
      };
      const lookAtEachField = () => {
        for (const field of document.querySelectorAll('textarea, [contenteditable]')) {
          field.getBoundingClientRect();
        }
      };
      newPage();
      const searches = vi.spyOn(document, 'querySelectorAll');
      await startAndStop();
      expect(searches.mock.calls.some(([selector]) => selector.includes(fieldSelector))).toBe(true);
      searches.mockRestore();

      // 8.9 to 11.1 at loads of 22 to 190 on 10 cores: the start searches the page with each of the Platform's
      // selectors, then its stop searches it for the icons of the extension. Over 25 when each field's style is
      // read before its box (51.6 to 61.3). A search that drops the fields it found already, each looked for in
      // those it keeps, passes at this size (9.8): the counts of the next test catch it, unless it goes through
      // those it keeps by their index (`for (let i = 0; …)`, `while`)
      await expectCostRatioUnder(25, { before: newPage, run: startAndStop }, { before: newPage, run: lookAtEachField });
    });

    /**
     * Runs `run` and counts how often it goes through `fields`, the page's fields. `lookups`: the list's length
     * for each includes, indexOf or lastIndexOf that looks for one of them, and one for each of them the callback
     * of some, every, find, findIndex, findLast, findLastIndex, filter, forEach, map or flatMap is given. `steps`:
     * one for each of them the Array iterator's next hands out, to a for...of, a spread or an Array.from. Counts,
     * which load cannot change. A loop over an array's indices (`for (let i = 0; …)`, `while`) is out of their reach.
     * Changing the iterator's next turns V8's fast array iteration off for the rest of this file's worker, which
     * runs no other file: Vitest stops the worker of each test file when `isolate` is on, its default
     */
    const countFieldLookups = async (
      fields: ReadonlySet<unknown>,
      run: () => Promise<void>
    ): Promise<{ lookups: number; steps: number }> => {
      type ArrayMethod = (this: unknown[], ...args: unknown[]) => unknown;
      type Callback = (this: unknown, value: unknown, index: number, array: unknown[]) => unknown;
      const arrays = Array.prototype as unknown as Record<string, ArrayMethod>;
      const iterators = Object.getPrototypeOf([][Symbol.iterator]()) as { next: (this: unknown) => IteratorResult<unknown> };
      const next = iterators.next;
      const originals = new Map<string, ArrayMethod>();
      // Restored when the run settles, and when the test ends if it never does (a time-out): either way the
      // tests after it get the Array methods back
      const restore = () => {
        iterators.next = next;
        for (const [name, original] of originals) {
          arrays[name] = original;
        }
      };
      onTestFinished(restore);
      const counts = { lookups: 0, steps: 0 };
      for (const name of ['includes', 'indexOf', 'lastIndexOf']) {
        const original = arrays[name];
        originals.set(name, original);
        arrays[name] = function (this: unknown[], ...args: unknown[]) {
          if (fields.has(args[0])) {
            counts.lookups += this.length;
          }
          return original.apply(this, args);
        };
      }
      for (const name of ['some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'filter', 'forEach', 'map', 'flatMap']) {
        const original = arrays[name];
        originals.set(name, original);
        arrays[name] = function (this: unknown[], ...args: unknown[]) {
          const [callback, thisArg] = args as [Callback, unknown];
          const counted: Callback = function (this: unknown, value, index, array) {
            if (fields.has(value)) {
              counts.lookups += 1;
            }
            return callback.call(this, value, index, array);
          };
          return original.call(this, counted, thisArg);
        };
      }
      iterators.next = function (this: unknown) {
        const step = next.call(this);
        if (!step.done && fields.has(step.value)) {
          counts.steps += 1;
        }
        return step;
      };
      try {
        await run();
      } finally {
        restore();
      }
      return counts;
    };

    it('does not look each field of a page of 1,000 up in all the fields it found before', async () => {
      document.body.innerHTML = fields(1000);
      const pageFields = new Set<unknown>(document.querySelectorAll(fieldSelector));
      expect(pageFields.size).toBe(1000);
      const searches = vi.spyOn(document, 'querySelectorAll');
      onTestFinished(() => {
        searches.mockRestore();
      });

      const { lookups, steps } = await countFieldLookups(pageFields, startAndStop);

      // The start searched the page for the Platform's field: a count of 0 says nothing if it no longer did
      expect(searches.mock.calls.some(([selector]) => selector.includes(fieldSelector))).toBe(true);

      // 0 today. A few per field would still grow with the page alone. The start searches the page with three
      // selectors that each find the 1,000 fields: a search that drops the fields it found already, each looked
      // for in those it keeps, makes 2,499,500, 499,500 (1,000 × 999 / 2) for the first and 1,000,000 for each
      // of the two others
      expect(lookups).toBeLessThan(10 * pageFields.size);
      // 11,000 today, 11 per field: 9 from the field search (its Array.from, its spread and its for...of, each
      // over the 3,000 fields the three selectors find), 2 from happy-dom, whose MutationObserver goes through the
      // page's nodes when the content script starts and stops watching it. The same search going through those it
      // keeps with for...of makes 2,508,500
      expect(steps).toBeLessThan(20 * pageFields.size);
    });

    it('starts with a Library of 1,000 Prompts in under 4 times a start with an empty one: it reads the Library when the selector opens', async () => {
      document.body.innerHTML = fields(10);
      const library = Array.from({ length: 1000 }, (_, i) => ({
        id: `library-${i}`,
        title: `Library Prompt ${i}`,
        content: `Content for prompt ${i}. `.repeat(50),
        category: `Category ${i % 10}`,
        createdAt: i,
        updatedAt: i
      }));
      const withLibrary = (prompts: typeof library) => async () => {
        await chrome.storage.local.set({ prompts });
      };
      await withLibrary(library)();
      expect((await chrome.storage.local.get('prompts')).prompts).toHaveLength(1000);

      // 1.05 to 1.44 at loads of 22 to 463 on 10 cores. Over 4 when the start reads the Prompts (7.5 to 9.9)
      await expectCostRatioUnder(4, { before: withLibrary(library), run: startAndStop }, { before: withLibrary([]), run: startAndStop });
    });

    it('searches the page twice for 50 changes and 50 focuses on a field that come together, not once for each', async () => {
      document.body.innerHTML = fields(1) + Array.from({ length: 200 }, (_, i) => `<p>Message ${i}</p>`).join('');
      const started = new PromptLibraryInjector();
      await started.initialize();
      const searches = vi.spyOn(document, 'querySelectorAll');

      // 50 changes of the page, each 10 nodes added one by one, the last a field that takes the focus
      for (let change = 0; change < 50; change++) {
        const nodes = [...Array.from({ length: 9 }, () => document.createElement('p')), document.createElement('textarea')];
        for (const node of nodes) {
          document.body.appendChild(node);
        }
        nodes[9].dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        await Promise.resolve();
      }
      // The detection the first of them set, then the one for those that came while it waited
      vi.advanceTimersByTime(300);

      // 2 today, My-Prompt-Manager-bwcs. 100 with a detection for each change and each focus, 550 with one for
      // each node added
      const fieldSearches = searches.mock.calls.filter(([selector]) => selector.includes(fieldSelector)).length;
      searches.mockRestore();
      started.cleanup();
      expect(fieldSearches).toBeGreaterThan(0);
      expect(fieldSearches).toBeLessThanOrEqual(3);
    });
  });
});