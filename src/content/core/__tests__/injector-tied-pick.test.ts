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

/** The elements the Prompts button is anchored on: one, or none when it stands by the text field for want of the picked one */
const anchors = (): Element[] => Array.from(document.querySelectorAll('[data-mpm-anchor-name]'));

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

    expect(anchors()).toEqual([picked]);
  });

  it('stands by the second of two icon buttons under an id the page has made anew since the pick', async () => {
    const toolbar = (id: string) => `${NOTE}<div id="${id}">${'<button type="button" class="icon" data-testid="toolbar-button"></button>'.repeat(2)}</div>`;
    show(toolbar('ember123'));
    const pick = pickOf(document.querySelectorAll('button')[1], 'now');
    show(toolbar('ember456'));

    await start('#ember123 > button:nth-of-type(2)', pick);

    expect(anchors()).toEqual([document.querySelectorAll('button')[1]]);
  });

  // The page keeps the field of its narrow layout, hidden, before the one it shows, with the same id
  it('stands by the text field the page shows when a hidden one, before it, fits the pick as well', async () => {
    show(`<form hidden><textarea id="note" placeholder="Write a note"></textarea></form><form><textarea id="note" placeholder="Write a note"></textarea></form>`);
    const shown = document.querySelectorAll('textarea')[1];

    await start('#note', pickOf(shown, '2.0.1'));

    expect(anchors()).toEqual([shown]);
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
  /** Where the Prompts button stands: how it was placed, and the button it goes before */
  const placed = () => {
    const icon = document.querySelector('[data-mpm-placement]');
    const before = icon?.nextElementSibling;
    return [icon?.getAttribute('data-mpm-placement'), before?.matches('[data-testid="toolbar-button"]') ? before : null];
  };
  const button = (place: number) => document.querySelectorAll('[data-testid="toolbar-button"]')[place];

  beforeEach(() => {
    openPage(PLATFORM_URL);
  });

  it.each([300, 4000])('waits on the text field for the picked one, which renders %d ms after another like it', async (late) => {
    const pick = pickMade();
    show(COMPOSER + toolbar('ember122'));

    await startOnPlatform(PICKED, pick);
    await vi.advanceTimersByTimeAsync(late);
    expect(placed()).toEqual(['overlay', null]);
    document.body.insertAdjacentHTML('beforeend', toolbar('ember123'));
    layOut();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(placed()).toEqual(['override', button(3)]);
  });

  it('goes by the one at the place picked, under an id the page has made anew, once the page had the time to render', async () => {
    const pick = pickMade();
    show(COMPOSER + toolbar('ember456'));

    await startOnPlatform(PICKED, pick);
    await vi.advanceTimersByTimeAsync(IconPlacementController.TOOLBAR_GRACE_MS - 1000);
    expect(placed()).toEqual(['overlay', null]);
    await vi.advanceTimersByTimeAsync(2000);

    expect(placed()).toEqual(['override', button(1)]);
    // And it stays there while the page goes on changing
    document.body.insertAdjacentHTML('beforeend', '<p>A reply</p>');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(placed()).toEqual(['override', button(1)]);
  });

  it('goes there too from a later anchor of the Platform, which takes the icon until then', async () => {
    const pick = pickMade();
    show(COMPOSER.replace('</form>', '<button type="submit" data-testid="send-button"></button></form>') + toolbar('ember456'));

    await startOnPlatform(PICKED, pick);
    await vi.advanceTimersByTimeAsync(IconPlacementController.TOOLBAR_GRACE_MS - 1000);
    expect(placed()).toEqual(['toolbar', null]);
    await vi.advanceTimersByTimeAsync(2000);

    expect(placed()).toEqual(['override', button(1)]);
  });
});
