import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Profiler, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ALL_PROMPTS } from '../../services/libraryFilter';
import { buildCategory } from '../../test/builders/buildCategory';
import { keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { CATEGORY_COLOR_FORCED_COLORS, NO_CATEGORY_COLOR_FORCED_COLORS } from '../../theme/forcedColors';
import type { LibraryFilter } from '../../types';
import LibraryFilterBar from '../LibraryFilterBar';

const work = buildCategory({ id: 'cat-work', name: 'Work', color: '#3B82F6' });
const personal = buildCategory({ id: 'cat-personal', name: 'Personal', color: '#10B981' });

const renderBar = (activeFilter: LibraryFilter = ALL_PROMPTS, onChange = vi.fn()) =>
  render(<LibraryFilterBar categories={[work, personal]} activeFilter={activeFilter} onChange={onChange} />);

/** Gives the row a fixed size so it overflows: happy-dom does no layout */
const makeOverflowing = (row: HTMLElement, scrollWidth: number, clientWidth: number) => {
  Object.defineProperty(row, 'scrollWidth', { configurable: true, value: scrollWidth });
  Object.defineProperty(row, 'clientWidth', { configurable: true, value: clientWidth });
};

describe('LibraryFilterBar', () => {
  it('renders All, Pinned, Most Used, then the Categories in order, inside a labelled radiogroup', () => {
    renderBar();

    expect(screen.getByRole('radiogroup', { name: 'Library filter' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map(radio => radio.textContent))
      .toEqual(['All', 'Pinned', 'Most Used', 'Work', 'Personal']);
  });

  it('checks only the active filter and makes only it focusable', () => {
    renderBar({ kind: 'category', categoryId: personal.id });

    const active = screen.getByRole('radio', { name: 'Personal' });
    expect(active).toHaveAttribute('aria-checked', 'true');
    expect(active).toHaveAttribute('tabindex', '0');

    for (const name of ['All', 'Pinned', 'Most Used', 'Work']) {
      const radio = screen.getByRole('radio', { name });
      expect(radio).toHaveAttribute('aria-checked', 'false');
      expect(radio).toHaveAttribute('tabindex', '-1');
    }
  });

  it('calls onChange with the filter of the pill pressed', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderBar(ALL_PROMPTS, onChange);

    await user.click(screen.getByRole('radio', { name: 'Pinned' }));
    await user.click(screen.getByRole('radio', { name: 'Most Used' }));
    await user.click(screen.getByRole('radio', { name: 'Work' }));
    await user.click(screen.getByRole('radio', { name: 'All' }));

    expect(onChange.mock.calls.map(([filter]) => filter as LibraryFilter)).toEqual([
      { kind: 'pinned' },
      { kind: 'mostUsed' },
      { kind: 'category', categoryId: work.id },
      { kind: 'all' }
    ]);
  });

  it.each([
    ['ArrowRight', 'all', 'pinned'],
    ['ArrowRight', `category:${personal.id}`, 'all'],
    ['ArrowLeft', 'all', `category:${personal.id}`],
    ['ArrowLeft', 'mostUsed', 'pinned'],
    ['ArrowDown', 'all', 'pinned'],
    ['ArrowDown', `category:${personal.id}`, 'all'],
    ['ArrowUp', 'pinned', 'all'],
    ['ArrowUp', 'all', `category:${personal.id}`],
    ['Home', `category:${work.id}`, 'all'],
    ['End', 'pinned', `category:${personal.id}`]
  ] as const)('%s from %s selects %s and moves focus', async (key, fromKey, toKey) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const filterFor = (k: string): LibraryFilter =>
      k.startsWith('category:') ? { kind: 'category', categoryId: k.slice('category:'.length) } : { kind: k } as LibraryFilter;
    renderBar(filterFor(fromKey), onChange);

    screen.getByTestId(`library-filter-${fromKey}`).focus();
    await user.keyboard(`{${key}}`);

    expect(onChange).toHaveBeenCalledWith(filterFor(toKey));
    expect(screen.getByTestId(`library-filter-${toKey}`)).toHaveFocus();
  });

  it('shows each Category with its colour dot and its full name on hover', () => {
    renderBar();

    const pill = screen.getByRole('radio', { name: 'Work' });
    expect(pill).toHaveAttribute('title', 'Work');
    expect(within(pill).getByTestId('category-dot')).toHaveStyle({ backgroundColor: '#3B82F6' });
  });

  // My-Prompt-Manager-pvb5: grey, as the Prompt selector draws it, not Ocean Blue
  it('shows a Category with no color with a grey dot, the tertiary text token', () => {
    const plain = buildCategory({ id: 'cat-plain', name: 'Plain' });
    render(<LibraryFilterBar categories={[work, plain]} activeFilter={ALL_PROMPTS} onChange={vi.fn()} />);

    const dot = within(screen.getByRole('radio', { name: 'Plain' })).getByTestId('category-dot');
    expect(dot.style.backgroundColor).toBe('var(--text-color-tertiary)');
    const workDot = within(screen.getByRole('radio', { name: 'Work' })).getByTestId('category-dot');
    expect(workDot).toHaveStyle({ backgroundColor: '#3B82F6' });
    // In forced colors the grey, a token, is forced to an empty ring; a Category's own color is kept
    expect(dot).not.toHaveClass('forced-color-adjust-none');
    expect(dot).toHaveClass(...NO_CATEGORY_COLOR_FORCED_COLORS.split(' '));
    expect(workDot).toHaveClass(...CATEGORY_COLOR_FORCED_COLORS.split(' '));
  });

  it('scrolls the row sideways with a vertical mouse wheel when it overflows', () => {
    renderBar();
    const row = screen.getByRole('radiogroup', { name: 'Library filter' });
    makeOverflowing(row, 600, 300);

    const notPrevented = fireEvent.wheel(row, { deltaY: 120 });

    expect(notPrevented).toBe(false);
    expect(row.scrollLeft).toBe(120);
  });

  it('leaves the wheel alone when every pill fits', () => {
    renderBar();
    const row = screen.getByRole('radiogroup', { name: 'Library filter' });
    makeOverflowing(row, 300, 300);

    const notPrevented = fireEvent.wheel(row, { deltaY: 120 });

    expect(notPrevented).toBe(true);
    expect(row.scrollLeft).toBe(0);
  });

  it('shows an edge fade only on the sides where pills are hidden', () => {
    renderBar();
    const row = screen.getByRole('radiogroup', { name: 'Library filter' });
    makeOverflowing(row, 600, 300);

    fireEvent.scroll(row, { target: { scrollLeft: 0 } });
    expect(screen.queryByTestId('library-filter-fade-start')).not.toBeInTheDocument();
    expect(screen.getByTestId('library-filter-fade-end')).toBeInTheDocument();

    fireEvent.scroll(row, { target: { scrollLeft: 300 } });
    expect(screen.getByTestId('library-filter-fade-start')).toBeInTheDocument();
    expect(screen.queryByTestId('library-filter-fade-end')).not.toBeInTheDocument();
  });

  // Review round 1 of My-Prompt-Manager-xhtx: a pill can have the keyboard while the Library is read or
  // written, and a read that lands can empty its Category, which takes the pill away: since
  // My-Prompt-Manager-y1k1 a Prompt deleted from the editor takes its pill away as the editor closes, and
  // only the read of an Undo does, taking a deleted Category's Prompts back out of the Default Category
  // (App.undo.test.tsx)
  describe('the pill with the keyboard leaves', () => {
    it('its Category gone, the filter back on All: All takes the keyboard in the commit that removes the pill', () => {
      const keyboard = keyboardAtCommits();
      const { rerender } = render(keyboard.wrap(
        <LibraryFilterBar categories={[work, personal]} activeFilter={{ kind: 'category', categoryId: work.id }} onChange={vi.fn()} />
      ));
      const workPill = screen.getByRole('radio', { name: 'Work' });
      act(() => { workPill.focus(); });
      keyboard.start();

      rerender(keyboard.wrap(<LibraryFilterBar categories={[personal]} activeFilter={ALL_PROMPTS} onChange={vi.fn()} />));

      expect(workPill).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus();
      expect(keyboard.commits()).toBeGreaterThan(0);
      expect(keyboard.onDocument()).toEqual([]);
    });

    it('with the keyboard outside the row, a pill leaving moves nothing', () => {
      const elsewhere = document.createElement('button');
      document.body.append(elsewhere);
      try {
        const { rerender } = render(
          <LibraryFilterBar categories={[work, personal]} activeFilter={{ kind: 'category', categoryId: work.id }} onChange={vi.fn()} />
        );
        elsewhere.focus();

        rerender(<LibraryFilterBar categories={[personal]} activeFilter={ALL_PROMPTS} onChange={vi.fn()} />);

        expect(elsewhere).toHaveFocus();
      } finally {
        elsewhere.remove();
      }
    });

    it('with the keyboard on no element, a pill leaving leaves it there', () => {
      const { rerender } = render(
        <LibraryFilterBar categories={[work, personal]} activeFilter={{ kind: 'category', categoryId: work.id }} onChange={vi.fn()} />
      );

      rerender(<LibraryFilterBar categories={[personal]} activeFilter={ALL_PROMPTS} onChange={vi.fn()} />);

      expect(document.body).toHaveFocus();
    });
  });

  // My-Prompt-Manager-dfai: the editor's way back gives the active pill, All, the keyboard in the commit
  // that closes the editor, the last Prompt of the active Category deleted; a refused write brings that
  // Prompt back with its Notification, the Category's pill with it, active (My-Prompt-Manager-y1k1)
  describe('the keyboard on the active pill, the filter changing with no press', () => {
    /** The element with the keyboard at the end of each commit, read where keyboardAtCommits reads it */
    const focusAtCommits = (): { wrap: (tree: ReactNode) => ReactElement; read: Element[] } => {
      const read: Element[] = [];
      return {
        wrap: (tree) => <Profiler id="focus-at-commits" onRender={() => { if (document.activeElement) { read.push(document.activeElement); } }}>{tree}</Profiler>,
        read
      };
    };

    it('follows the active filter: on All, the Category back and active takes it in the commit that changes the filter', () => {
      const focus = focusAtCommits();
      const { rerender } = render(focus.wrap(<LibraryFilterBar categories={[personal]} activeFilter={ALL_PROMPTS} onChange={vi.fn()} />));
      act(() => { screen.getByRole('radio', { name: 'All' }).focus(); });
      focus.read.length = 0;

      rerender(focus.wrap(<LibraryFilterBar categories={[work, personal]} activeFilter={{ kind: 'category', categoryId: work.id }} onChange={vi.fn()} />));

      const workPill = screen.getByRole('radio', { name: 'Work' });
      expect(focus.read).toEqual([workPill]);
      expect(workPill).toHaveFocus();
      expect(workPill).toHaveAttribute('tabindex', '0');
    });

    it('with the keyboard on another pill than the active one, or outside the row, nothing moves', () => {
      const elsewhere = document.createElement('button');
      document.body.append(elsewhere);
      try {
        const { rerender } = render(<LibraryFilterBar categories={[work, personal]} activeFilter={ALL_PROMPTS} onChange={vi.fn()} />);
        const pinned = screen.getByRole('radio', { name: 'Pinned' });
        act(() => { pinned.focus(); });

        rerender(<LibraryFilterBar categories={[work, personal]} activeFilter={{ kind: 'category', categoryId: work.id }} onChange={vi.fn()} />);
        expect(pinned).toHaveFocus();

        act(() => { elsewhere.focus(); });
        rerender(<LibraryFilterBar categories={[work, personal]} activeFilter={{ kind: 'category', categoryId: personal.id }} onChange={vi.fn()} />);
        expect(elsewhere).toHaveFocus();
      } finally {
        elsewhere.remove();
      }
    });
  });

  describe('a filter reached from Analytics', () => {
    it('shows its pill after All while it is active, checked', () => {
      renderBar({ kind: 'neverUsed' });

      expect(screen.getAllByRole('radio').map(radio => radio.textContent))
        .toEqual(['All', 'Never used', 'Pinned', 'Most Used', 'Work', 'Personal']);
      expect(screen.getByRole('radio', { name: 'Never used' })).toHaveAttribute('aria-checked', 'true');
    });

    it('names the duplicates filter Possible duplicates', () => {
      renderBar({ kind: 'duplicates', groups: [['a', 'b']] });

      expect(screen.getByRole('radio', { name: 'Possible duplicates' })).toHaveAttribute('aria-checked', 'true');
    });

    it('has no pill while another filter is active', () => {
      renderBar();

      expect(screen.queryByRole('radio', { name: 'Never used' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Clear the/ })).not.toBeInTheDocument();
    });

    // Its x leaves with the review filter's pill: All takes the keyboard in the commit that removes it,
    // where a passive effect left it on the document for one commit (My-Prompt-Manager-xhtx)
    it('moves focus to All once its clear button has returned there, in the commit that removes the button', async () => {
      const keyboard = keyboardAtCommits();
      const { rerender } = render(keyboard.wrap(
        <LibraryFilterBar categories={[work, personal]} activeFilter={{ kind: 'neverUsed' }} onChange={vi.fn()} />
      ));

      await userEvent.click(screen.getByRole('button', { name: 'Clear the Never used filter' }));
      keyboard.start();
      rerender(keyboard.wrap(<LibraryFilterBar categories={[work, personal]} activeFilter={ALL_PROMPTS} onChange={vi.fn()} />));

      expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus();
      expect(keyboard.commits()).toBeGreaterThan(0);
      expect(keyboard.onDocument()).toEqual([]);
    });

    it('focuses its pill when asked to, once, and says so', () => {
      const onFocusActiveDone = vi.fn();
      render(
        <LibraryFilterBar
          categories={[work, personal]}
          activeFilter={{ kind: 'neverUsed' }}
          onChange={vi.fn()}
          focusActive
          onFocusActiveDone={onFocusActiveDone}
        />
      );

      expect(screen.getByRole('radio', { name: 'Never used' })).toHaveFocus();
      expect(onFocusActiveDone).toHaveBeenCalledTimes(1);
    });

    it('returns to All with its clear button', async () => {
      const onChange = vi.fn();
      renderBar({ kind: 'neverUsed' }, onChange);

      await userEvent.click(screen.getByRole('button', { name: 'Clear the Never used filter' }));

      expect(onChange).toHaveBeenCalledWith(ALL_PROMPTS);
    });
  });
});
