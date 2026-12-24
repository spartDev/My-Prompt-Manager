/**
 * The Prompts button of a Custom site whose page takes away the element it stands by (My-Prompt-Manager-tkl7), in the
 * real injector: the same button is moved, and nothing goes on once the site is turned off or the content script
 * cleaned up. What a user sees is in tests/e2e/content/custom-site-lost-anchor.spec.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const TOOLBAR = '<div class="toolbar"><button type="button" aria-label="Attach"></button><button type="button" aria-label="Send"></button></div>';

const at = (selector: string): HTMLElement => document.querySelector(selector) as HTMLElement;
const icons = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[data-prompt-library-icon]'));
/** The element the Prompts button is anchored on */
const anchor = (): Element | null => document.querySelector('[data-mpm-anchor-name]');
const render = (html: string): void => { at('#slot').innerHTML = html; };

const siteSettings = (enabled: boolean) => ({
  promptLibrarySettings: {
    platformChoices: {},
    debugMode: false,
    customSites: [{
      hostname: 'notes.example',
      displayName: 'Notes',
      enabled,
      dateAdded: 1,
      positioning: { mode: 'custom', placement: 'after', selector: '[aria-label="Send"]', fingerprint: getElementFingerprintGenerator().generate(document.createElement('button')) }
    }]
  }
});

describe('the Prompts button of a Custom site whose page takes its element away', () => {
  let injector: PromptLibraryInjector;
  /** The observers that observe now */
  let observing: Set<object>;

  beforeEach(async () => {
    vi.useFakeTimers();
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://notes.example/');
    vi.spyOn(DOMUtils, 'supportsCSSAnchorPositioning').mockReturnValue(true);
    // happy-dom lays nothing out: each element shows
    const box = new DOMRect(100, 100, 400, 50);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(box);
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([box] as unknown as DOMRectList);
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
    const settings = siteSettings(true);
    settings.promptLibrarySettings.customSites[0].positioning.fingerprint = getElementFingerprintGenerator().generate(at('[aria-label="Send"]'));
    await chrome.storage.local.set({ prompts: [], ...settings });
    injector = new PromptLibraryInjector();
    await injector.initialize();
    await vi.advanceTimersByTimeAsync(2000);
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
});
