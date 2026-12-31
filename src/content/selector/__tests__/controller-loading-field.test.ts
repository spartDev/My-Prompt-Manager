/**
 * The Prompt selector over a field the page replaces, when it is given what finds the new one
 * (loadingField.ts): it moves there with the keyboard, which it keeps from the page three times.
 */

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { PromptSelectorController, SELECTOR_HOST_ID } from '../controller';

import { library } from './selector.fixtures';

vi.mock('../../utils/logger', () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), isDebugMode: vi.fn().mockReturnValue(false) }));
vi.mock('../font', () => ({ SELECTOR_FONT_FAMILY: 'MPM Schibsted Grotesk', loadSelectorFont: vi.fn().mockResolvedValue(true) }));
vi.mock('../../utils/theme-manager', () => ({
  ThemeManager: { getInstance: () => ({ getCurrentTheme: () => 'light', addObserver: vi.fn(), removeObserver: vi.fn() }) }
}));

describe('PromptSelectorController, over a field the page replaces', () => {
  let field: HTMLTextAreaElement;
  let next: HTMLTextAreaElement;
  let controller: PromptSelectorController;
  const insert = vi.fn().mockResolvedValue(true);
  const loadLibrary = vi.fn();
  const find = vi.fn(() => next.isConnected ? { field: next, point: { start: 0, end: 0 } } : null);

  const host = (): HTMLElement | null => document.getElementById(SELECTOR_HOST_ID);
  const dialog = (): HTMLElement | null => host()?.shadowRoot?.querySelector<HTMLElement>('[role="dialog"]') ?? null;
  const search = (): HTMLElement | null => host()?.shadowRoot?.querySelector<HTMLElement>('.mpm-search') ?? null;
  const opened = () => vi.waitFor(() => { expect(document.activeElement).toBe(host()); });
  const closing = () => vi.waitFor(() => { expect(dialog()?.getAttribute('data-closing') ?? 'true').toBe('true'); });
  /** Past the task in which the page can still react to the opening */
  const openingOver = () => new Promise((resolve) => { setTimeout(resolve, 10); });
  /** The page gives its new field the focus; true when the selector has it back before anything else runs */
  const takeFocus = async (): Promise<boolean> => {
    next.focus();
    await Promise.resolve();
    return document.activeElement === host();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    loadLibrary.mockResolvedValue(library);
    field = document.createElement('textarea');
    next = document.createElement('textarea');
    document.body.append(field);
    controller = new PromptSelectorController({ loadLibrary, insert, restore: vi.fn(), onOpenChange: vi.fn() }, () => window);
  });
  afterEach(() => {
    controller.destroy();
    document.body.innerHTML = '';
  });

  it.each(['while the Library loads', 'once it is open'])('%s: it is over the new field, and takes the focus back three times, then closes', async (when) => {
    if (when === 'once it is open') {
      await controller.open(field, null, find);
      await opened();
      field.replaceWith(next);
    } else {
      loadLibrary.mockImplementation(() => { field.replaceWith(next); return Promise.resolve(library); });
      await controller.open(field, null, find);
      await opened();
    }
    expect([await takeFocus(), await takeFocus(), await takeFocus()]).toEqual([true, true, true]);
    expect(dialog()?.getAttribute('data-closing')).toBe('false');

    expect(await takeFocus()).toBe(false);
    await closing();
    expect(document.activeElement).toBe(next);
    expect(insert).not.toHaveBeenCalled();
  });

  it('replaced as the selector enters the page: it is over the new field, with the focus the page took for it', async () => {
    new MutationObserver((_records, observer) => {
      observer.disconnect();
      field.replaceWith(next);
      next.focus();
    }).observe(document.body, { childList: true });
    // Opened by a //: a field that is not in the place of the first would keep the focus
    await controller.open(field, null, find, () => '');
    await vi.waitFor(() => { expect(next.isConnected).toBe(true); });
    await opened();
    expect(dialog()?.getAttribute('data-closing')).toBe('false');

    search()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true }));
    await vi.waitFor(() => { expect(insert).toHaveBeenCalledWith(expect.anything(), expect.any(String), next, { bearers: 1, rank: 0, createdAt: 1 }); });
  });

  it('takes the focus it did not have as the field was replaced: gone to nothing, or moved with no event while the page is not in front', async () => {
    await controller.open(field, null, find);
    await opened();
    (document.activeElement as HTMLElement).blur();
    search()?.blur();
    expect(document.activeElement).toBe(document.body);
    field.replaceWith(next);
    expect(await takeFocus()).toBe(true);

    const silence = (event: Event): void => { event.stopImmediatePropagation(); };
    window.addEventListener('focusin', silence, true);
    onTestFinished(() => { window.removeEventListener('focusin', silence, true); });
    expect(await takeFocus()).toBe(false);
    await opened();
    expect(dialog()?.getAttribute('data-closing')).toBe('false');
  });

  it('closes when it never had the focus and the new field has it', async () => {
    // The page is not in front as the selector opens: no event tells it which of its controls has the focus
    const silence = (event: Event): void => { event.stopImmediatePropagation(); };
    window.addEventListener('focusin', silence, true);
    onTestFinished(() => { window.removeEventListener('focusin', silence, true); });
    await controller.open(field, null, find);
    await opened();
    field.replaceWith(next);
    next.focus();
    await closing();
    expect(document.activeElement).toBe(next);
  });

  it('Enter just after the exchange inserts in the new field', async () => {
    await controller.open(field, null, find);
    await opened();
    field.replaceWith(next);
    search()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true }));
    await vi.waitFor(() => { expect(insert).toHaveBeenCalledWith(expect.anything(), expect.any(String), next, { bearers: 1, rank: 0, createdAt: 1 }); });
  });

  it('closes when no field took the place, and leaves the focus to the page while the field is still there', async () => {
    await controller.open(field, null, find);
    await opened();
    await openingOver();
    // The page's own field, not replaced: the focus is not taken back, as without `find`
    field.focus();
    await Promise.resolve();
    expect(document.activeElement).toBe(field);
    field.remove();
    await closing();
    expect(insert).not.toHaveBeenCalled();
  });

  it('once open, listens to the focus of the page only when it can follow the field', async () => {
    const [added, removed] = [vi.spyOn(document, 'addEventListener'), vi.spyOn(document, 'removeEventListener')];
    onTestFinished(() => { added.mockRestore(); removed.mockRestore(); });
    const focusListeners = (): unknown[] => {
      const gone = removed.mock.calls.filter(([type]) => type === 'focusin').map(([, listener]) => listener);
      return added.mock.calls.filter(([type, listener]) => type === 'focusin' && !gone.includes(listener));
    };
    await controller.open(field, null);
    await opened();
    await openingOver();
    expect(focusListeners()).toHaveLength(0);
    controller.close();
    await vi.waitFor(() => { expect(dialog()).toBeNull(); });
    await controller.open(field, null, find);
    await opened();
    await openingOver();
    expect(focusListeners()).toHaveLength(1);
  });

  it('hears the press outside where it is told to: one the page stops at its window still closes it', async () => {
    const stop = (event: Event): void => { event.stopPropagation(); };
    window.addEventListener('pointerdown', stop, true);
    await controller.open(field, null, find);
    await opened();
    field.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    window.removeEventListener('pointerdown', stop, true);
    await closing();
  });
});
