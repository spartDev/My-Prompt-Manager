/**
 * The Prompts button of a Custom site whose page takes away the element it stands by (My-Prompt-Manager-tkl7), in the
 * real injector: the same button is moved, and nothing goes on once the site is turned off or the content script
 * cleaned up. What a user sees is in tests/e2e/content/custom-site-lost-anchor.spec.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CustomSitePositioning } from '../../../types';
import { DOMUtils } from '../../utils/dom';
import { getElementFingerprintGenerator } from '../../utils/element-fingerprint';
import { ThemeManager } from '../../utils/theme-manager';
import { AnchoredOverlay } from '../anchored-overlay';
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

const TOOLBAR = '<div class="toolbar"><button type="button" aria-label="Attach"></button><button type="button" aria-label="Send"></button></div>';

const at = (selector: string): HTMLElement => document.querySelector(selector) as HTMLElement;
const icons = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[data-prompt-library-icon]'));
/** The element the Prompts button is anchored on */
const anchor = (): Element | null => document.querySelector('[data-mpm-anchor-name]');
const render = (html: string): void => { at('#slot').innerHTML = html; };

/** Without a pick, the site as the Element picker was not used on it */
const siteSettings = (enabled: boolean, positioning?: CustomSitePositioning) => ({
  promptLibrarySettings: {
    platformChoices: {},
    debugMode: false,
    customSites: [{
      hostname: 'notes.example',
      displayName: 'Notes',
      enabled,
      dateAdded: 1,
      positioning
    }]
  }
});

describe('the Prompts button of a Custom site whose page takes its element away', () => {
  let injector: PromptLibraryInjector;
  /** The parts of the page that are hidden */
  let hidden: string;
  /** The observers that observe now */
  let observing: Set<object>;

  const sendPicked = (): CustomSitePositioning => ({
    mode: 'custom', placement: 'after', selector: '[aria-label="Send"]',
    fingerprint: getElementFingerprintGenerator().generate(at('[aria-label="Send"]'))
  });
  const start = async (positioning?: CustomSitePositioning): Promise<void> => {
    await chrome.storage.local.set({ prompts: [], ...siteSettings(true, positioning) });
    injector = new PromptLibraryInjector();
    await injector.initialize();
    await vi.advanceTimersByTimeAsync(2000);
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://notes.example/');
    vi.spyOn(DOMUtils, 'supportsCSSAnchorPositioning').mockReturnValue(true);
    // happy-dom lays nothing out: each element shows
    const box = new DOMRect(100, 100, 400, 50);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(box);
    hidden = '#none';
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return (this.closest(hidden) ? [] : [box]) as unknown as DOMRectList;
    });
    observing = new Set();
    vi.stubGlobal('MutationObserver', class extends window.MutationObserver {
      override observe(target: Node, options?: MutationObserverInit): void { observing.add(this); super.observe(target, options); }
      override disconnect(): void { observing.delete(this); super.disconnect(); }
    });
    vi.stubGlobal('IntersectionObserver', class {
      observe(): void { observing.add(this); }
      disconnect(): void { observing.delete(this); }
    });
    document.body.innerHTML = `<form><textarea></textarea><div id="slot">${TOOLBAR}</div></form>`;
    await start(sendPicked());
    expect(anchor()).toBe(at('[aria-label="Send"]'));
  });

  afterEach(() => {
    injector.cleanup();
    ThemeManager.getInstance().cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('moves the same button by the element rendered again, before any timer', async () => {
    const [icon] = icons();

    render(TOOLBAR);
    await vi.advanceTimersByTimeAsync(0);

    expect(anchor()).toBe(at('[aria-label="Send"]'));
    expect(icons()).toEqual([icon]);
    expect(icon.getAttribute('data-mpm-placement')).toBe('custom');
  });

  it('moves it on the text field once the wait is over, and by the element again when it is back', async () => {
    const [icon] = icons();

    render('');
    await vi.advanceTimersByTimeAsync(IconPlacementController.SUPPORT_GRACE_MS);
    expect(anchor()).toBe(at('textarea'));
    expect(icon.getAttribute('data-prompt-library-floating')).toBe('true');

    // Long after, a page that changed nothing in between
    await vi.advanceTimersByTimeAsync(60_000);
    render(TOOLBAR);
    await vi.advanceTimersByTimeAsync(IconPlacementController.LATE_TOOLBAR_CHECK_MS);

    expect(document.querySelectorAll('[data-mpm-anchor-name]')).toHaveLength(1);
    expect(anchor()).toBe(at('[aria-label="Send"]'));
    expect(icons()).toEqual([icon]);
    expect(icon.hasAttribute('data-prompt-library-floating')).toBe(false);
  });

  it.each([['out of sight', 0], ['on the text field', IconPlacementController.SUPPORT_GRACE_MS]])('leaves no timer and no observer when it is cleaned up %s', async (_, wait) => {
    render('');
    await vi.advanceTimersByTimeAsync(wait);

    injector.cleanup();
    ThemeManager.getInstance().cleanup();

    expect(vi.getTimerCount()).toBe(0);
    expect(observing.size).toBe(0);
    render(TOOLBAR);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(icons()).toEqual([]);
  });

  it.each([['out of sight', 0], ['on the text field', IconPlacementController.SUPPORT_GRACE_MS]])('is gone when the site is turned off while it is %s, and does not come back with the element', async (_, wait) => {
    render('');
    await vi.advanceTimersByTimeAsync(wait);

    await chrome.storage.local.set(siteSettings(false));
    await vi.advanceTimersByTimeAsync(0);
    expect(icons()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);

    render(TOOLBAR);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(icons()).toEqual([]);
  });

  it('leaves the text field to its replacement: one button, on the new one', async () => {
    render('');
    at('form').innerHTML = '<textarea id="new"></textarea>';
    await vi.advanceTimersByTimeAsync(5000);

    expect(icons()).toHaveLength(1);
    expect(anchor()).toBe(at('#new'));
  });

  it.each([['at once', null], ['after 50 ms', 50]] as const)('ends the loop of a page that answers %s what the button writes in its toolbar', async (_, delay) => {
    let renders = 0;
    const answer = (): void => {
      // A page that cannot stop would freeze the test
      if (++renders < 200) {render(TOOLBAR);}
    };
    const page = new window.MutationObserver(() => { if (delay === null) {answer();} else {setTimeout(answer, delay);} });
    page.observe(at('#slot'), { subtree: true, attributes: true });
    const [icon] = icons();

    render(TOOLBAR);
    await vi.advanceTimersByTimeAsync(10_000);
    const rendered = renders;
    await vi.advanceTimersByTimeAsync(20_000);
    page.disconnect();

    expect(rendered).toBeGreaterThan(5);
    expect(rendered).toBeLessThan(60);
    expect(renders).toBe(rendered);
    // On the text field, where nothing is written in the toolbar
    expect(icons()).toEqual([icon]);
    expect(anchor()).toBe(at('textarea'));
    render(TOOLBAR);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(anchor()).toBe(at('textarea'));

    // Until a navigation inside the page, though its toolbar comes after the content script started over
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://notes.example/other');
    render('');
    await vi.advanceTimersByTimeAsync(10_000);
    render(TOOLBAR);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(anchor()).toBe(at('[aria-label="Send"]'));
  });

  it('is on the text field of a page that opens with the element hidden, and by the element once shown', async () => {
    injector.cleanup();
    hidden = '#slot';
    await start(sendPicked());
    expect(anchor()).toBe(at('textarea'));

    hidden = '#none';
    document.body.append(document.createElement('p'));
    await vi.advanceTimersByTimeAsync(IconPlacementController.LATE_TOOLBAR_CHECK_MS);
    expect(anchor()).toBe(at('[aria-label="Send"]'));
  });

  it('is out of sight for the wait only when the page shows neither the element nor the text field', async () => {
    const [icon] = icons();
    hidden = 'form';
    render('');
    await vi.advanceTimersByTimeAsync(0);
    expect(icon.style.top).toBe('-99999px');

    await vi.advanceTimersByTimeAsync(IconPlacementController.SUPPORT_GRACE_MS);
    expect(icon.style.top).toBe('');
    // Chrome puts it on the text field once that one shows
    expect(anchor()).toBe(at('textarea'));

    hidden = '#none';
    render(TOOLBAR);
    await vi.advanceTimersByTimeAsync(IconPlacementController.LATE_TOOLBAR_CHECK_MS);
    expect(anchor()).toBe(at('[aria-label="Send"]'));
  });

  it('goes by the element as the pointer leaves it, on a page that does nothing more', async () => {
    const [icon] = icons();
    render('');
    await vi.advanceTimersByTimeAsync(10_000);
    let on = true;
    const matches = icon.matches.bind(icon);
    icon.matches = (selector) => selector === ':hover' ? on : matches(selector);

    render(TOOLBAR);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(anchor()).toBe(at('textarea'));

    on = false;
    icon.dispatchEvent(new Event('pointerleave'));
    await vi.advanceTimersByTimeAsync(IconPlacementController.LATE_TOOLBAR_CHECK_MS);
    expect(anchor()).toBe(at('[aria-label="Send"]'));
  });

  it('goes by the element once the Prompt selector closes, on a page that does nothing more', async () => {
    const [icon] = icons();
    render('');
    await vi.advanceTimersByTimeAsync(10_000);
    const button = icon.matches('button') ? icon : icon.querySelector('button') as HTMLElement;
    button.click();
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(0);
    expect(button.getAttribute('aria-expanded')).toBe('true');

    render(TOOLBAR);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(anchor()).toBe(at('textarea'));

    button.click();
    await vi.advanceTimersByTimeAsync(2 * IconPlacementController.LATE_TOOLBAR_CHECK_MS);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(anchor()).toBe(at('[aria-label="Send"]'));
  });

  it('is not by the element picked before, when the page does not have the one picked now', async () => {
    await chrome.storage.local.set(siteSettings(true, { mode: 'custom', placement: 'after', selector: '[aria-label="Dictate"]' }));
    await vi.advanceTimersByTimeAsync(2000);
    document.body.append(document.createElement('p'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(anchor()).toBe(at('textarea'));
  });

  it('is by the element of the toolbar rendered in the same place, among others the page added since', async () => {
    const bar = at('.toolbar');
    bar.insertAdjacentHTML('beforebegin', TOOLBAR);
    bar.insertAdjacentHTML('afterend', TOOLBAR);
    await vi.advanceTimersByTimeAsync(10_000);

    bar.outerHTML = TOOLBAR;
    await vi.advanceTimersByTimeAsync(0);

    expect(anchor()).toBe(document.querySelectorAll('.toolbar')[1].lastElementChild);
  });

  it('is gone at once when the page renders its toolbar again after the extension went away', async () => {
    const page = chrome as unknown as { runtime: unknown; storage: unknown };
    const { runtime, storage } = page;
    Object.assign(page, { runtime: undefined, storage: undefined });
    try {
      render(TOOLBAR);
      // Before the look the content script takes each second
      await vi.advanceTimersByTimeAsync(0);
      expect(icons()).toEqual([]);
    } finally {
      Object.assign(page, { runtime, storage });
    }
  });

  describe('where Floating UI places it, on a Chrome without CSS Anchor Positioning', () => {
    const placement = (): string | null | undefined => icons().at(0)?.getAttribute('data-mpm-placement');

    beforeEach(async () => {
      injector.cleanup();
      vi.spyOn(DOMUtils, 'supportsCSSAnchorPositioning').mockReturnValue(false);
      await start(sendPicked());
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(0);
      expect([icons()[0].getAttribute('data-positioning-method'), placement()]).toEqual(['floating-ui', 'custom']);
    });

    it('is on the text field once the element is gone, and by it again', async () => {
      render('');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(placement()).toBe('overlay');
      render(TOOLBAR);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(placement()).toBe('custom');
    });

    it('is not placed when the site is turned off meanwhile', async () => {
      render(TOOLBAR);
      const off = chrome.storage.local.set(siteSettings(false));
      await off;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(icons()).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it('is on the page no more when it takes the text field away as well', async () => {
    at('form').innerHTML = '';
    await vi.advanceTimersByTimeAsync(5000);
    expect(icons()).toEqual([]);
  });

  it('tries once an element it cannot be placed by, and stays on the text field', async () => {
    const place = AnchoredOverlay.prototype.place;
    const tried = vi.spyOn(AnchoredOverlay.prototype, 'place').mockImplementation(function (this: AnchoredOverlay, icon, reference, options) {
      return reference.matches('textarea') ? place.call(this, icon, reference, options) : Promise.resolve(null);
    });

    render(TOOLBAR);
    for (let i = 0; i < 10; i++) {
      document.body.append(document.createElement('p'));
      await vi.advanceTimersByTimeAsync(2000);
    }

    expect(anchor()).toBe(at('textarea'));
    expect(tried.mock.calls.filter(([, reference]) => reference === at('[aria-label="Send"]'))).toHaveLength(1);
  });

  it('watches nothing of this on a site with no element picked', async () => {
    injector.cleanup();
    observing.clear();
    await start();
    expect(anchor()).toBe(at('textarea'));
    const before = [observing.size, vi.getTimerCount()];
    expect([...observing].some((observer) => observer instanceof IntersectionObserver)).toBe(false);

    hidden = 'form';
    render('');
    await vi.advanceTimersByTimeAsync(10_000);

    expect(anchor()).toBe(at('textarea'));
    expect([observing.size, vi.getTimerCount()]).toEqual(before);
  });
});
