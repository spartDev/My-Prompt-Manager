/**
 * The Prompts button of a Custom site whose pick several elements of the page fit as well: by which of them
 * it stands (My-Prompt-Manager-891m). placement-repair.test.ts holds the same picks on a built-in Platform.
 *
 * The real injector, PlatformManager and fingerprint generator, on the storage fake of src/test/setup.ts,
 * which holds the Custom site. The timers are fake.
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

const PAGE_URL = 'https://notes.example/workspace';

let injector: PromptLibraryInjector;

/** Puts `html` on the page: happy-dom lays nothing out, so each element shows but for one marked `hidden` */
const show = (html: string): void => {
  document.body.innerHTML = html;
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
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(PAGE_URL);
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
