/**
 * The Prompts button of a site whose pick several elements of the page fit as well: by which of them it
 * stands (My-Prompt-Manager-891m), on a Custom site and on a built-in Platform.
 *
 * The real injector, PlatformManager, PlacementRepair and fingerprint generator, on the storage fake of
 * src/test/setup.ts, which holds the pick. The timers are fake.
 */

import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import type { ElementFingerprint } from '../../../types';
import { DOMUtils } from '../../utils/dom';
import { getElementFingerprintGenerator } from '../../utils/element-fingerprint';
import { ThemeManager } from '../../utils/theme-manager';
import { IconPlacementController } from '../icon-placement';
import { PromptLibraryInjector } from '../injector';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false),
  refreshDebugMode: vi.fn(),
  showDebugNotification: vi.fn()
}));

vi.mock('../../selector/font', () => ({
  SELECTOR_FONT_FAMILY: 'MPM Schibsted Grotesk',
  loadSelectorFont: vi.fn().mockResolvedValue(true)
}));

const PAGE_URL = 'https://notes.example/workspace';
const PLATFORM_URL = 'https://chatgpt.com/';

const openPage = (url: string): void => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
};

let injector: PromptLibraryInjector;

/** Puts `html` on the page: happy-dom lays nothing out, so each element shows but for one marked `hidden` */
const show = (html: string): void => {
  document.body.innerHTML = html;
  layOut();
};

const layOut = (): void => {
  for (const element of document.body.querySelectorAll<HTMLElement>('*')) {
    const [width, height] = element.closest('[hidden]') ? [0, 0] : [400, 50];
    element.getBoundingClientRect = () => ({ x: 0, y: 0, top: 100, left: 100, right: 100 + width, bottom: 100 + height, width, height, toJSON: () => ({}) });
  }
};

/** What a pick of the element keeps; up to 2.0.1 it kept the address of the page as well, which marks those picks */
const pickOf = (element: Element, by: '2.0.1' | 'now'): ElementFingerprint => {
  const fingerprint = getElementFingerprintGenerator().generate(element as HTMLElement);
  return by === 'now' ? fingerprint : { ...fingerprint, meta: { ...fingerprint.meta, url: PAGE_URL } };
};

/** Starts the content script on the page, chatgpt.com with that pick: its icon goes before the element picked */
const startOnPlatform = async (selector: string, fingerprint: ElementFingerprint): Promise<void> => {
  await chrome.storage.local.set({
    prompts: [],
    promptLibrarySettings: { platformChoices: { 'chatgpt.com': true }, debugMode: false, customSites: [] },
    iconPlacementRepairs: {
      'chatgpt.com': { status: 'override', override: { mode: 'custom', placement: 'before', selector, fingerprint } }
    }
  });
  injector = new PromptLibraryInjector();
  await injector.initialize();
};

/** Starts the content script on the page, a Custom site with that pick */
const start = async (selector: string, fingerprint: ElementFingerprint): Promise<void> => {
  await chrome.storage.local.set({
    prompts: [],
    promptLibrarySettings: {
      platformChoices: {},
      debugMode: false,
      customSites: [{
        hostname: 'notes.example',
        displayName: 'Notes',
        enabled: true,
        dateAdded: 1,
        positioning: { mode: 'custom', placement: 'after', selector, fingerprint }
      }]
    }
  });
  injector = new PromptLibraryInjector();
  await injector.initialize();
  await vi.advanceTimersByTimeAsync(2000);
};

/** The element the Prompts button is anchored on, null when it stands by the text field for want of the picked one */
const anchor = (): Element | null => {
  const anchors = document.querySelectorAll('[data-mpm-anchor-name]');
  expect(anchors.length).toBeLessThan(2);
  return anchors[0] ?? null;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  openPage(PAGE_URL);
  vi.spyOn(DOMUtils, 'supportsCSSAnchorPositioning').mockReturnValue(true);
});

afterEach(() => {
  injector.cleanup();
  ThemeManager.getInstance().cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('the Prompts button of a Custom site, by a pick several elements fit as well', () => {
  const NOTE = '<textarea placeholder="Write a note"></textarea>';

  it('stands by the button 2.0.1 stood by, on the page it was picked on, when another with its id comes before it', async () => {
    const action = (type: string) => `<div><button type="${type}" id="action"></button></div>`;
    show(NOTE + action('submit') + action('button') + action('button'));
    const picked = document.querySelectorAll('button')[1];

    await start('#action', pickOf(picked, '2.0.1'));

    expect(anchor()).toBe(picked);
  });

  it('stands by the second of two icon buttons under an id the page has made anew since the pick', async () => {
    const toolbar = (id: string) => `${NOTE}<div id="${id}">${'<button type="button" class="icon" data-testid="toolbar-button"></button>'.repeat(2)}</div>`;
    show(toolbar('ember123'));
    const pick = pickOf(document.querySelectorAll('button')[1], 'now');
    show(toolbar('ember456'));

    await start('#ember123 > button:nth-of-type(2)', pick);

    expect(anchor()).toBe(document.querySelectorAll('button')[1]);
  });

  // The page keeps the field of its narrow layout, hidden, before the one it shows, with the same id
  it('stands by the text field the page shows when a hidden one, before it, fits the pick as well', async () => {
    show(`<form hidden><textarea id="note" placeholder="Write a note"></textarea></form><form><textarea id="note" placeholder="Write a note"></textarea></form>`);
    const shown = document.querySelectorAll('textarea')[1];

    await start('#note', pickOf(shown, '2.0.1'));

    expect(anchor()).toBe(shown);
  });
});

describe('the Prompts button of a built-in Platform, by a pick several elements fit as well', () => {
  const COMPOSER = '<form><textarea placeholder="Message"></textarea></form>';
  const toolbar = (id: string) => `<div id="${id}">${'<button type="button" class="icon" data-testid="toolbar-button"></button>'.repeat(2)}</div>`;
  const PICKED = '#ember123 > button:nth-of-type(2)';

  /** The pick of the second button of `#ember123`, made on a page with another toolbar like that one before it */
  const pickMade = (): ElementFingerprint => {
    show(COMPOSER + toolbar('ember122') + toolbar('ember123'));
    return pickOf(document.querySelectorAll('button')[3], 'now');
  };
  const icon = (): HTMLElement => {
    const icons = document.querySelectorAll<HTMLElement>('[data-mpm-placement]');
    expect(icons).toHaveLength(1);
    return icons[0];
  };
  /** Where the Prompts button stands: how it was placed, and the id of the toolbar it is in, before its second button */
  const placed = () => {
    const before = icon().nextElementSibling;
    return [icon().getAttribute('data-mpm-placement'), before?.matches('[data-testid="toolbar-button"]:last-child') ? before.parentElement?.id : null];
  };
  const render = (html: string): void => {
    document.body.insertAdjacentHTML('beforeend', html);
    layOut();
  };

  beforeEach(() => {
    openPage(PLATFORM_URL);
  });

  it.each([300, 4000])('waits on the text field for the picked one, which renders %d ms after another like it', async (late) => {
    const pick = pickMade();
    show(COMPOSER + toolbar('ember122'));

    await startOnPlatform(PICKED, pick);
    await vi.advanceTimersByTimeAsync(late);
    expect(placed()).toEqual(['overlay', null]);
    render(toolbar('ember123'));
    await vi.advanceTimersByTimeAsync(20_000);

    expect(placed()).toEqual(['override', 'ember123']);
  });

  it('goes by the one at the place picked, under an id the page has made anew, once the page had the time to render', async () => {
    const pick = pickMade();
    show(COMPOSER + toolbar('ember456'));

    await startOnPlatform(PICKED, pick);
    await vi.advanceTimersByTimeAsync(IconPlacementController.TOOLBAR_GRACE_MS - 1000);
    expect(placed()).toEqual(['overlay', null]);
    await vi.advanceTimersByTimeAsync(2000);

    expect(placed()).toEqual(['override', 'ember456']);
    // And it stays there while the page goes on changing
    render('<p>A reply</p>');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(placed()).toEqual(['override', 'ember456']);
  });

  it('goes there too from a later anchor of the Platform, which takes the icon until then', async () => {
    const pick = pickMade();
    show(COMPOSER.replace('</form>', '<button type="submit" data-testid="send-button"></button></form>') + toolbar('ember456'));

    await startOnPlatform(PICKED, pick);
    await vi.advanceTimersByTimeAsync(IconPlacementController.TOOLBAR_GRACE_MS - 1000);
    expect(placed()).toEqual(['toolbar', null]);
    await vi.advanceTimersByTimeAsync(2000);

    expect(placed()).toEqual(['override', 'ember456']);
  });

  describe('once it stands by one like the picked one, which has not rendered', () => {
    let atRest: number;
    let search: MockInstance<Document['querySelector']>;
    /** Gives the extension back to the page, for the clean-up of the test */
    let comeBack = (): void => undefined;

    /** The times the page is searched for the picked one over 10 s, while the page changes every 100 ms */
    const searches = async (): Promise<number> => {
      search.mockClear();
      for (let change = 0; change < 100; change++) {
        document.body.insertAdjacentHTML('beforeend', '<p>A reply</p>');
        await vi.advanceTimersByTimeAsync(100);
      }
      return search.mock.calls.filter(([selector]) => selector === PICKED).length;
    };
    /** Past the 5 s the page is given, twice: one placement can wait before the next */
    const settle = () => vi.advanceTimersByTimeAsync(2 * IconPlacementController.TOOLBAR_GRACE_MS + 2000);

    beforeEach(async () => {
      const pick = pickMade();
      show(COMPOSER + toolbar('ember122'));
      await startOnPlatform(PICKED, pick);
      await settle();
      expect(placed()).toEqual(['override', 'ember122']);
      atRest = vi.getTimerCount();
      search = vi.spyOn(document, 'querySelector');
    });

    afterEach(() => {
      comeBack();
      comeBack = () => undefined;
    });

    it('goes by the picked one when it renders, and looks for it no more', async () => {
      render(toolbar('ember123'));
      await vi.advanceTimersByTimeAsync(2000);

      expect(placed()).toEqual(['override', 'ember123']);
      expect(await searches()).toBe(0);
      expect(placed()).toEqual(['override', 'ember123']);
    });

    it('goes to the first anchor of the Platform when that renders', async () => {
      document.querySelector('form')?.insertAdjacentHTML('beforeend', '<button type="button" aria-label="Dictate"></button>');
      await vi.advanceTimersByTimeAsync(2000);

      expect(icon().getAttribute('data-mpm-placement')).toBe('toolbar');
      expect(icon().nextElementSibling?.getAttribute('aria-label')).toBe('Dictate');
      expect(await searches()).toBe(0);
    });

    it('looks for the picked one once a second at most, by its selector alone, however much the page changes', async () => {
      const score = vi.spyOn(getElementFingerprintGenerator(), 'findElement');
      const looks = await searches();
      expect(score).not.toHaveBeenCalled();
      expect(looks).toBeGreaterThan(5);
      expect(looks).toBeLessThan(11);
    });

    it.each([
      ['the site is turned off', async () => {
        await chrome.storage.local.set({ promptLibrarySettings: { platformChoices: { 'chatgpt.com': false }, debugMode: false, customSites: [] } });
      }],
      ['the page is left', () => { injector.cleanup(); }],
      ['the extension is updated', () => {
        const { runtime, storage } = chrome;
        Object.assign(chrome, { runtime: undefined, storage: undefined });
        comeBack = () => { Object.assign(chrome, { runtime, storage }); };
      }]
    ])('looks for it no more once %s', async (_case, end) => {
      await end();
      await vi.advanceTimersByTimeAsync(2000);

      expect(document.querySelectorAll('[data-mpm-placement]')).toHaveLength(0);
      expect(await searches()).toBe(0);
    });

    it.each([
      ['its toolbar went, and it is back on the text field', 1, () => { document.querySelector('#ember122')?.remove(); }, ['overlay', null]],
      ['its toolbar was rendered again', 3, () => {
        document.querySelector('#ember122')?.remove();
        render(toolbar('ember122'));
      }, ['override', 'ember122']],
      ['the page went to another address, and the script started over', 3, (time: number) => { openPage(`${PLATFORM_URL}c/${time}`); }, ['override', 'ember122']]
    ])('goes on with one look a second, and one timer, when %s', async (_case, times, change, where) => {
      for (let time = 1; time <= times; time++) {
        change(time);
        await settle();
        expect(placed()).toEqual(where);
      }

      expect(vi.getTimerCount()).toBe(atRest);
      const looks = await searches();
      expect(looks).toBeGreaterThan(5);
      expect(looks).toBeLessThan(11);
    });

    describe('while the user is at it', () => {
      const selector = () => (injector as unknown as { selector: { isInUse: boolean; close(): void } }).selector;

      it.each([
        ['the Prompt selector is open', async () => {
          icon().click();
          await vi.waitFor(() => { expect(selector().isInUse).toBe(true); });
          expect(icon().contains(document.activeElement)).toBe(false);
        }, () => {
          selector().close();
        }],
        ['it has the focus', () => { icon().focus(); expect(icon().contains(document.activeElement)).toBe(true); }, () => { icon().blur(); }],
        // happy-dom has no pointer; in Chrome: tests/e2e/content/icon-placement-repair.spec.ts
        ['the pointer is over it', () => { vi.spyOn(icon(), 'matches').mockImplementation((query) => query === ':hover'); }, () => { vi.mocked(icon().matches).mockRestore(); }]
      ])('stays where it is, and goes by the picked one after that: %s', async (_case, come, leave) => {
        await come();
        const before = icon();
        render(toolbar('ember123'));
        search.mockClear();
        await vi.advanceTimersByTimeAsync(10_000);

        expect(icon()).toBe(before);
        expect(placed()).toEqual(['override', 'ember122']);
        expect(search.mock.calls.filter(([query]) => query === PICKED).length).toBeLessThan(11);

        // Nothing changes on the page any more
        leave();
        await vi.advanceTimersByTimeAsync(2000);
        expect(placed()).toEqual(['override', 'ember123']);
      });
    });
  });
});
