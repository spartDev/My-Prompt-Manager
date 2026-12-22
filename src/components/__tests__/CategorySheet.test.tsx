import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RETRY_FAILURE_HOLD_MS } from '../../constants/ui';
import { alertsReadOut } from '../../test/utils/alertsReadOut';
import { CATEGORY_COLOR_FORCED_COLORS, NO_CATEGORY_COLOR_FORCED_COLORS } from '../../theme/forcedColors';
import type { Category } from '../../types';
import CategoryManager from '../CategoryManager';
import CategorySheet from '../CategorySheet';

type Props = React.ComponentProps<typeof CategorySheet>;

const sheetProps = (overrides: Partial<Props> = {}): Props => ({
  mode: 'create',
  open: true,
  name: 'Research',
  color: '#2563EB',
  onNameChange: vi.fn(),
  onColorChange: vi.fn(),
  onSubmit: vi.fn(() => Promise.resolve()),
  onClose: vi.fn(),
  ...overrides
});

// A create or save still held when its test ends: React entangles every later transition with a
// pending action, so a test that fails before it lets one go would hold the next tests' too
const unsettled = new Set<() => void>();

/** A create or save that ends when the test chooses */
const heldSubmit = () => {
  let settle: () => void = () => undefined;
  const onSubmit = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; unsettled.add(resolve); }));
  return { onSubmit, resolve: () => { settle(); } };
};

afterEach(() => {
  unsettled.forEach((settle) => { settle(); });
  unsettled.clear();
});

// The sheet is inert once it closes: its buttons are still read there
const button = (name: string): HTMLElement => screen.getByRole('button', { name, hidden: true });

/**
 * The Loading State of docs/DESIGN_GUIDELINES.md, for a button that keeps the keyboard while it is
 * busy: aria-disabled and never disabled, at full strength (no opacity), the busy cursor, and no
 * hover or press change
 */
const expectWaiting = (element: HTMLElement): void => {
  expect(element).toHaveAttribute('aria-disabled', 'true');
  expect(element).not.toHaveAttribute('disabled');
  expect(element.className).not.toMatch(/(^|\s)opacity-/);
  expect(element).toHaveClass('cursor-wait');
  expect(element.className).not.toMatch(/(^|\s)(hover|active):/);
};

/** The pressed one also shows the spinner, which takes its label's color and is not read out */
const expectBusy = (element: HTMLElement): void => {
  expectWaiting(element);
  const spinner = element.querySelector('.animate-spin');
  expect(spinner).not.toBeNull();
  expect(spinner).toHaveAttribute('aria-hidden', 'true');
};

const expectIdle = (element: HTMLElement): void => {
  expect(element).not.toHaveAttribute('aria-disabled');
  expect(element.querySelector('.animate-spin')).toBeNull();
  expect(element).not.toHaveClass('cursor-wait');
};

const backdrop = (): HTMLElement => screen.getByTestId('category-sheet-backdrop');

/**
 * My-Prompt-Manager-shn5: while a write or its hold runs, Cancel and Close do nothing, and say so:
 * they wait with the busy button, with no spinner, and the backdrop takes the busy cursor
 */
const expectDismissalsWaiting = (): void => {
  for (const name of ['Cancel', 'Close']) {
    expectWaiting(button(name));
    expect(button(name).querySelector('.animate-spin')).toBeNull();
  }
  expect(backdrop()).toHaveClass('cursor-wait');
};

const expectDismissalsIdle = (): void => {
  expectIdle(button('Cancel'));
  expectIdle(button('Close'));
  expect(backdrop()).not.toHaveClass('cursor-wait');
};

describe('CategorySheet colors', () => {
  const preview = (): HTMLElement => screen.getByTestId('category-sheet-preview');

  it('shows the color of the draft: its swatch chosen, the preview in it', () => {
    render(<CategorySheet {...sheetProps({ mode: 'edit', color: '#0F766E' })} />);

    expect(screen.getAllByRole('button', { pressed: true })).toEqual([button('Teal')]);
    expect(preview().style.backgroundColor).toBe('#0F766E');
    expect(preview()).toHaveClass(...CATEGORY_COLOR_FORCED_COLORS.split(' '));
  });

  // My-Prompt-Manager-pvb5: a Category with no color is grey, as the Prompt selector draws it
  it('shows a draft with no color grey: no preset chosen, the preview in the tertiary, its initial in the card\'s color', () => {
    render(<CategorySheet {...sheetProps({ mode: 'edit', color: undefined })} />);

    expect(screen.queryAllByRole('button', { pressed: true })).toEqual([]);
    expect(preview()).toHaveTextContent('R');
    expect(preview().style.backgroundColor).toBe('var(--text-color-tertiary)');
    expect(preview().style.color).toBe('var(--background-color-card)');
    // In forced colors the grey, a token, is forced: Canvas in a CanvasText edge, the initial in CanvasText
    expect(preview()).not.toHaveClass('forced-color-adjust-none');
    expect(preview()).toHaveClass(...NO_CATEGORY_COLOR_FORCED_COLORS.split(' '));
  });
});

// My-Prompt-Manager-f4r4: Delete and Create/Save keep the keyboard while their write runs, and follow
// the Loading State of docs/DESIGN_GUIDELINES.md, as Import and the starter Categories do (tg6l)
describe('CategorySheet while its write runs', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('shows the spinner and "Creating..." on Create from its press until the Category is created, the keyboard kept on it, a press meanwhile doing nothing', async () => {
    const create = heldSubmit();
    render(<CategorySheet {...sheetProps({ onSubmit: create.onSubmit })} />);

    const primary = button('Create');
    act(() => { primary.focus(); });
    act(() => { primary.click(); });

    expect(primary).toHaveAccessibleName('Creating...');
    expectBusy(primary);
    expect(primary).toHaveFocus();
    // Busy, not unavailable: it keeps its full colors and its shadow
    expect(primary).toHaveClass('bg-accent', 'text-on-accent', 'shadow-sm');
    act(() => { primary.click(); });
    expect(create.onSubmit).toHaveBeenCalledTimes(1);

    await act(async () => { create.resolve(); await Promise.resolve(); });
    expect(button('Create')).toBe(primary);
    expectIdle(primary);
  });

  it('makes Cancel and Close wait while Create runs, aria-disabled at full strength, the keyboard kept on them, a press doing nothing, and gives the backdrop the busy cursor', async () => {
    const create = heldSubmit();
    const onClose = vi.fn();
    render(<CategorySheet {...sheetProps({ onSubmit: create.onSubmit, onClose })} />);
    expectDismissalsIdle();

    act(() => { button('Create').click(); });

    expectDismissalsWaiting();
    for (const name of ['Cancel', 'Close']) {
      const dismissal = button(name);
      act(() => { dismissal.focus(); });
      act(() => { dismissal.click(); });
      expect(dismissal, name).toHaveFocus();
    }
    act(() => { backdrop().click(); });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { create.resolve(); await Promise.resolve(); });
    expectDismissalsIdle();
    act(() => { button('Cancel').click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the spinner and "Saving..." on Save, and Delete waits with it, aria-disabled at full strength with no spinner', async () => {
    const save = heldSubmit();
    const onDelete = vi.fn();
    render(<CategorySheet {...sheetProps({ mode: 'edit', onSubmit: save.onSubmit, onDelete })} />);

    const primary = button('Save');
    act(() => { primary.focus(); });
    act(() => { primary.click(); });

    expect(primary).toHaveAccessibleName('Saving...');
    expectBusy(primary);
    expect(primary).toHaveFocus();
    const remove = button('Delete');
    expectWaiting(remove);
    expect(remove.querySelector('.animate-spin')).toBeNull();
    act(() => { remove.click(); });
    expect(onDelete).not.toHaveBeenCalled();

    await act(async () => { save.resolve(); await Promise.resolve(); });
    expectIdle(button('Save'));
    expectIdle(button('Delete'));
  });

  it('shows the spinner and "Deleting..." on Delete while the deletion runs, the keyboard kept on it, and Save waits with it in its full colors', () => {
    const props = sheetProps({ mode: 'edit', onDelete: vi.fn() });
    const { rerender } = render(<CategorySheet {...props} />);

    const remove = button('Delete');
    act(() => { remove.focus(); });
    act(() => { remove.click(); });
    expect(props.onDelete).toHaveBeenCalledTimes(1);
    // CategoryManager runs the deletion and says so
    rerender(<CategorySheet {...props} deleting />);

    expect(remove).toHaveAccessibleName('Deleting...');
    expectBusy(remove);
    expect(remove).toHaveFocus();
    const save = button('Save');
    expectWaiting(save);
    expect(save).toHaveClass('bg-accent', 'text-on-accent');
    expect(save.querySelector('.animate-spin')).toBeNull();
    expectDismissalsWaiting();
    act(() => { remove.click(); });
    act(() => { save.click(); });
    act(() => { button('Cancel').click(); });
    act(() => { button('Close').click(); });
    act(() => { backdrop().click(); });
    expect(props.onDelete).toHaveBeenCalledTimes(1);
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it(`holds a refusal that comes at once until ${String(RETRY_FAILURE_HOLD_MS)} ms after the press of Create, then shows it with the idle Create`, async () => {
    vi.useFakeTimers();
    const onSubmit = vi.fn(() => Promise.reject(new Error('Category with name "Research" already exists')));
    render(<CategorySheet {...sheetProps({ onSubmit })} />);

    const primary = button('Create');
    act(() => { primary.focus(); });
    act(() => { primary.click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });

    // Busy over the refusal, which waits for the idle button
    expect(primary).toHaveAccessibleName('Creating...');
    expectBusy(primary);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Category name' })).toHaveAttribute('readonly');
    expectDismissalsWaiting();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(primary).toHaveAccessibleName('Create');
    expectIdle(primary);
    expectDismissalsIdle();
    expect(screen.getByRole('alert')).toHaveTextContent('Category with name "Research" already exists');
    expect(primary).toHaveFocus();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  // My-Prompt-Manager-tsvu: a screen reader reads an alert out as it enters the page, not the same one left in
  // place, so each refusal puts a new one there (Text Input with Error, docs/DESIGN_GUIDELINES.md)
  it('puts a new alert in the page at each refusal of the same name, the name described by it once, the keyboard still on Create', async () => {
    vi.useFakeTimers();
    const reason = 'Category with name "Research" already exists';
    render(<CategorySheet {...sheetProps({ onSubmit: vi.fn(() => Promise.reject(new Error(reason))) })} />);
    const primary = button('Create');
    act(() => { primary.focus(); });

    const seen: HTMLElement[] = [];
    for (let press = 0; press < 3; press += 1) {
      act(() => { primary.click(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS); });
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(reason);
      expect(seen).not.toContain(alert);
      seen.push(alert);
      expect(screen.getByRole('textbox', { name: 'Category name' })).toHaveAccessibleDescription(reason);
      expect(primary).toHaveAccessibleName('Create');
      expect(primary).toHaveFocus();
    }
  });

  // My-Prompt-Manager-tsvu: a key held is one refusal, not one per repeat. The key is held past the end of the
  // first refusal's busy state, when its repeats would press Create again
  it.each([
    { from: 'Create', control: () => button('Create') },
    { from: 'the name', control: () => screen.getByRole('textbox', { name: 'Category name' }) }
  ])('refuses the name once while Enter is held on $from; let go and pressed again, it is a new refusal, a new alert', async ({ control }) => {
    const reason = 'Category with name "Research" already exists';
    const onSubmit = vi.fn(() => Promise.reject(new Error(reason)));
    render(<CategorySheet {...sheetProps({ onSubmit })} />);
    const readOut = alertsReadOut();
    act(() => { control().focus(); });

    await userEvent.setup({ delay: 50 }).keyboard(`{Enter>${String((3 * RETRY_FAILURE_HOLD_MS) / 50)}/}`);
    await waitFor(() => { expect(button('Create')).toHaveAccessibleName('Create'); }, { timeout: 3000 });
    expect(readOut()).toEqual([reason]);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    await userEvent.keyboard('{Enter}');
    await waitFor(() => { expect(readOut()).toEqual([reason, reason]); }, { timeout: 3000 });
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(control()).toHaveFocus();
  });

  it('ends the busy state of a create that works at once: a success is not held', async () => {
    vi.useFakeTimers();
    render(<CategorySheet {...sheetProps()} />);

    const primary = button('Create');
    act(() => { primary.click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(primary).toHaveAccessibleName('Create');
    expectIdle(primary);
  });

  it(`holds a deletion that fails at once until ${String(RETRY_FAILURE_HOLD_MS)} ms after it started, the sheet frozen meanwhile`, async () => {
    vi.useFakeTimers();
    const props = sheetProps({ mode: 'edit', onDelete: vi.fn() });
    const { rerender } = render(<CategorySheet {...props} />);

    const remove = button('Delete');
    act(() => { remove.focus(); });
    act(() => { remove.click(); });
    rerender(<CategorySheet {...props} deleting />);
    // It failed: CategoryManager leaves the sheet open (its failure Notification is App's, shown at once)
    rerender(<CategorySheet {...props} deleting={false} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });

    expect(remove).toHaveAccessibleName('Deleting...');
    expectBusy(remove);
    expectWaiting(button('Save'));
    expect(screen.getByRole('textbox', { name: 'Category name' })).toHaveAttribute('readonly');
    expectDismissalsWaiting();
    act(() => { remove.click(); });
    act(() => { button('Cancel').click(); });
    expect(props.onDelete).toHaveBeenCalledTimes(1);
    expect(props.onClose).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(remove).toHaveAccessibleName('Delete');
    expectIdle(remove);
    expectIdle(button('Save'));
    expectDismissalsIdle();
    expect(remove).toHaveFocus();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['in the commit where it ends', [{ deleting: false, open: false }]],
    ['a commit before it ends', [{ deleting: true, open: false }, { deleting: false, open: false }]]
  ])('ends the busy state of a deletion that works, the sheet closed %s: a success is not held', async (_label, ends) => {
    vi.useFakeTimers();
    const props = sheetProps({ mode: 'edit', onDelete: vi.fn() });
    const { rerender } = render(<CategorySheet {...props} />);

    act(() => { button('Delete').click(); });
    rerender(<CategorySheet {...props} deleting />);
    // Its end, and the promises it settles, with no time passing
    await act(async () => {
      for (const end of ends) {
        rerender(<CategorySheet {...props} {...end} />);
      }
      await vi.advanceTimersByTimeAsync(0);
    });

    expectIdle(button('Delete'));
    expect(button('Delete')).toHaveAccessibleName('Delete');
    expect(vi.getTimerCount()).toBe(0);
  });
});

// The sheet reads a deletion's outcome from CategoryManager: the sheet left open when it failed,
// closed when it worked
describe('CategorySheet while CategoryManager deletes its Category', () => {
  const categories: Category[] = [
    { id: 'uncat', name: 'Uncategorized' },
    { id: 'ideas', name: 'Ideas', color: '#2563EB' },
    { id: 'email', name: 'Email', color: '#DB2777' }
  ];
  const renderManager = (onDeleteCategory: (category: Category) => Promise<void>) => render(
    <CategoryManager
      categories={categories}
      prompts={[]}
      onCreateCategory={vi.fn()}
      onUpdateCategory={vi.fn()}
      onDeleteCategory={onDeleteCategory}
    />
  );

  afterEach(() => { vi.useRealTimers(); });

  it(`holds Delete busy until ${String(RETRY_FAILURE_HOLD_MS)} ms after the press when the deletion fails at once, the sheet staying open`, async () => {
    vi.useFakeTimers();
    const onDeleteCategory = vi.fn(() => Promise.reject(new Error('Write refused')));
    renderManager(onDeleteCategory);
    act(() => { screen.getByRole('button', { name: 'Edit category Ideas' }).click(); });

    const remove = button('Delete');
    act(() => { remove.focus(); });
    act(() => { remove.click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });
    expect(remove).toHaveAccessibleName('Deleting...');
    expectBusy(remove);

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(remove).toHaveAccessibleName('Delete');
    expectIdle(remove);
    expect(remove).toHaveFocus();
    expect(screen.getByRole('dialog', { name: 'Edit category' })).toHaveClass('animate-category-sheet-in');
    expect(onDeleteCategory).toHaveBeenCalledTimes(1);
  });

  // The contract of `deleting`: a deletion that worked ends with the sheet closed in the same task. A
  // sheet closed a task later would see the deletion end with the sheet open, take it for a failure and
  // hold "Deleting..." through its exit. Each act lets only the promises run, never a timer, so a close
  // put off to a later task is not batched with the deletion's end
  it('closes the sheet in the same task as a deletion that worked ends, and ends the busy state of Delete at once', async () => {
    vi.useFakeTimers();
    let settle: () => void = () => undefined;
    const onDeleteCategory = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    renderManager(onDeleteCategory);
    act(() => { screen.getByRole('button', { name: 'Edit category Ideas' }).click(); });
    const sheet = screen.getByRole('dialog', { name: 'Edit category' });

    const remove = button('Delete');
    act(() => { remove.click(); });
    expect(remove).toHaveAccessibleName('Deleting...');

    await act(async () => { settle(); await Promise.resolve(); });
    expect(sheet).toHaveClass('animate-category-sheet-out');

    // No time has passed: Delete is idle as the sheet leaves, not held
    await act(async () => { await Promise.resolve(); });
    expect(remove).toHaveAccessibleName('Delete');
    expectIdle(remove);
  });
});

