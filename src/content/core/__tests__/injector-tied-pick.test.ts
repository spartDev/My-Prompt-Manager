/**
 * The Prompts button of a site whose pick several elements of the page fit as well: by which of them it
 * stands (My-Prompt-Manager-891m), on a Custom site and on a built-in Platform.
 *
 * The real injector, PlatformManager, PlacementRepair and fingerprint generator, on the storage fake of
 * src/test/setup.ts, which holds the pick. The timers are fake.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ElementFingerprint } from '../../../types';
import { DOMUtils } from '../../utils/dom';
import { getElementFingerprintGenerator } from '../../utils/element-fingerprint';
import { ThemeManager } from '../../utils/theme-manager';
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

/**
 * Three comments, each with a toolbar of the same id, the second folded. The user picked the first button of the
 * third. The second button of the first, which 2.0.1 took, fits the pick as well, and the selector of the pick,
 * which does not match that one, matches the folded button before the one picked
 */
const COMMENTS = [['true', 'false'], ['false', 'true'], ['false', 'true']].map((pressed, index) =>
  `<section${index === 1 ? ' hidden' : ''}><div id="toolbar">${pressed.map((value) => `<span><button type="button" aria-label="More" aria-pressed="${value}"></button></span>`).join('')}</div></section>`).join('');
const COMMENTS_SELECTOR = '#toolbar > span:nth-of-type(1) > button';
const pickedComment = (): HTMLElement => document.querySelectorAll<HTMLElement>('section:nth-of-type(3) button')[0];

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

/** The element the Prompts button is anchored on: the text field for want of the picked one, null once the page took it away */
const anchor = (): Element | null => {
  const anchors = document.querySelectorAll('[data-mpm-anchor-name]');
  expect(anchors.length).toBeLessThan(2);
  return anchors[0] ?? null;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  openPage(PAGE_URL);
  vi.spyOn(DOMUtils, 'supportsCSSAnchorPositioning').mockReturnValue(true);
  // happy-dom gives each element a box; in Chrome, one in a hidden element has none
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return (this.closest('[hidden]') ? [] : [this.getBoundingClientRect()]) as unknown as DOMRectList;
  });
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

  it('stands by the button the page shows, not by the one it hides before it with the same id', async () => {
    show(NOTE + COMMENTS);
    const picked = pickedComment();

    await start(COMMENTS_SELECTOR, pickOf(picked, '2.0.1'));

    expect(anchor()).toBe(picked);
  });

  describe('for the second of two icon buttons under an id the page has made anew since the pick', () => {
    const toolbar = (id: string) => `<div id="${id}">${'<button type="button" class="icon" data-testid="toolbar-button"></button>'.repeat(2)}</div>`;

    beforeEach(async () => {
      show(NOTE + toolbar('ember123'));
      const pick = pickOf(document.querySelectorAll('button')[1], 'now');
      show(NOTE + toolbar('ember456'));

      await start('#ember123 > button:nth-of-type(2)', pick);
      expect(anchor()).toBe(document.querySelectorAll('button')[1]);
    });

    it.each([1500, 8000])('stands by it, and goes to the text field at no time the toolbar is rendered again, every %d ms', async (every) => {
      const placed = document.querySelector('[data-mpm-placement]');
      for (let time = 250; time <= 40_000; time += 250) {
        if (time % every === 0) {
          document.querySelector('#ember456')?.remove();
          document.body.insertAdjacentHTML('beforeend', toolbar('ember456'));
          layOut();
        }
        await vi.advanceTimersByTimeAsync(250);
        expect(anchor()).toBe(document.querySelectorAll('#ember456 > button')[1]);
      }

      // Placed once
      expect(document.querySelector('[data-mpm-placement]')).toBe(placed);
    });
  });

  // CodeRabbit on PR #950: the button went into the hidden toolbar, or to the bottom left of the page
  it('is on the text field while the page hides the toolbar whose id it has made anew, and by the one picked once it shows', async () => {
    const toolbar = (id: string, hidden = '') => `<div id="${id}"${hidden}>${'<button type="button" class="icon" data-testid="toolbar-button"></button>'.repeat(2)}</div>`;
    show(NOTE + toolbar('ember123'));
    const pick = pickOf(document.querySelectorAll('button')[1], 'now');
    show(NOTE + toolbar('ember456', ' hidden'));

    await start('#ember123 > button:nth-of-type(2)', pick);
    expect(anchor()?.tagName).toBe('TEXTAREA');

    document.querySelector('#ember456')?.removeAttribute('hidden');
    document.body.append(document.createElement('p'));
    layOut();
    await vi.advanceTimersByTimeAsync(2000);
    expect(anchor()).toBe(document.querySelectorAll('#ember456 > button')[1]);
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

  // In Chrome too: tests/e2e/content/icon-placement-repair.spec.ts
  it('stands before the button the page shows, not in the toolbar it hides before it with the same id', async () => {
    show(COMPOSER + COMMENTS);
    const picked = pickedComment();

    await startOnPlatform(COMMENTS_SELECTOR, pickOf(picked, '2.0.1'));
    await vi.advanceTimersByTimeAsync(2000);

    expect(icon().getAttribute('data-mpm-placement')).toBe('override');
    expect(icon().nextElementSibling).toBe(picked);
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

  // The button went to the toolbar that stood for the picked one, back to its place each time the page rendered
  // that toolbar again, and to it once more 5 s later
  describe.each([
    ['the text field', '', ['overlay', null]],
    ['the send button, a later anchor of the Platform', '<button type="submit" data-testid="send-button"></button>', ['toolbar', null]]
  ])('under ids the page has made anew, with %s for the button to stand by', (_place, send, home) => {
    it.each([
      ['never', Infinity],
      ['every 1.5 s', 1500],
      ['every 8 s', 8000]
    ])('stays there when the toolbar is rendered again %s', async (_often, every) => {
      const pick = pickMade();
      show(COMPOSER.replace('</form>', `${send}</form>`) + toolbar('ember456'));

      await startOnPlatform(PICKED, pick);
      const places = new Set<string>();
      for (let time = 250; time <= 40_000; time += 250) {
        await vi.advanceTimersByTimeAsync(250);
        places.add(JSON.stringify(placed()));
        if (time % every === 0) {
          document.querySelector('#ember456')?.remove();
          render(toolbar('ember456'));
        }
      }

      expect([...places]).toEqual([JSON.stringify(home)]);
    });
  });
});
