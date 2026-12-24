/**
 * The Prompt selector over a field the page replaces, when it is given what finds the new one
 * (loadingField.ts): it moves there with the keyboard, which it keeps from the page three times.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  /** The page gives its new field the focus; true when the selector has it back before anything else runs */
  const takeFocus = async (): Promise<boolean> => {
    next.focus();
    // The test DOM names the search field alone in the event's path, as only a listener of its shadow root sees it
    const left = new FocusEvent('focusout', { bubbles: true, composed: true });
    search()?.dispatchEvent(left);
    await Promise.resolve();
    return document.activeElement === host();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    loadLibrary.mockResolvedValue(library);
    field = document.createElement('textarea');
    next = document.createElement('textarea');
    document.body.append(field);
    controller = new PromptSelectorController({ loadLibrary, insert, restore: vi.fn(), onOpenChange: vi.fn() }, window);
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

  it('Enter just after the exchange inserts in the new field', async () => {
    await controller.open(field, null, find);
    await opened();
    field.replaceWith(next);
    search()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true }));
    await vi.waitFor(() => { expect(insert).toHaveBeenCalledWith(expect.anything(), expect.any(String), next); });
  });

  it('closes when no field took the place, and leaves the focus to the page while the field is still there', async () => {
    await controller.open(field, null, find);
    await opened();
    // The page's own field, not replaced: the focus is not taken back, as without `find`
    field.focus();
    search()?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
    await Promise.resolve();
    expect(document.activeElement).toBe(field);
    field.remove();
    await closing();
    expect(insert).not.toHaveBeenCalled();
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
