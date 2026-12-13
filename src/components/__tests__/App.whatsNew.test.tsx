import { act, cleanup, fireEvent, render, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { SITE_SETTINGS_KEY } from '../../services/siteSettings';
import { getMockStorageManager } from '../../test/mocks';
import { MOTION } from '../../theme/motion';
import type { Category, Prompt } from '../../types';
import { PACKS } from '../../welcome/packs';
import { WELCOME_KEY } from '../../welcome/storage';
import { markReleaseSeen, WHATS_NEW_KEY } from '../../whatsNew/storage';

// The real storage module, watched: when the Release is marked seen
vi.mock('../../whatsNew/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../whatsNew/storage')>();
  return {
    ...actual,
    markReleaseSeen: vi.fn(actual.markReleaseSeen)
  };
});

const categories: Category[] = [{ id: 'default', name: 'Uncategorized', color: '#888888' }];
const prompts: Prompt[] = [
  { id: 'p1', title: 'Draft email', content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 }
];

const WHATS_NEW = /what.s new/i;

/**
 * An opening of the popup after the update from 1.9.0 to 2.0.0, whose Release notes ship: an
 * existing user, whose update marked the Welcome done
 */
const updateTo2_0 = async (): Promise<void> => {
  vi.mocked(chrome.runtime.getManifest).mockReturnValue({ version: '2.0.0' } as chrome.runtime.Manifest);
  await chrome.storage.local.set({
    [WHATS_NEW_KEY]: { installedVersion: '1.9.0', lastSeenVersion: '1.9.0' },
    [WELCOME_KEY]: { status: 'done' }
  });
};

/** Whether a call to chrome.storage.local.get asked for the What's new record */
const readsWhatsNew = ([keys]: unknown[]): boolean => (Array.isArray(keys) ? keys.includes(WHATS_NEW_KEY) : keys === WHATS_NEW_KEY);

/** Renders the popup and waits for What's new over the Library */
const openWithWhatsNew = async () => {
  render(<App />);
  const sheet = await screen.findByRole('dialog', { name: WHATS_NEW });
  await waitFor(() => { expect(screen.getByRole('button', { name: 'Got it' })).toHaveFocus(); });
  return sheet;
};

const storedLastSeen = async (): Promise<unknown> =>
  ((await chrome.storage.local.get(WHATS_NEW_KEY))[WHATS_NEW_KEY] as { lastSeenVersion?: string } | undefined)?.lastSeenVersion;

/**
 * Waits, on real timers, for the sheet to unmount, MOTION.whatsNewSheetOut (340 ms) after it closes: 328 to
 * 368 ms at loads of 213 to 228 on 10 cores. Testing Library's default of 1 s left 660 ms for the render that
 * follows, which the busiest loads of 2026-12-07 took up (My-Prompt-Manager-lb0v); 3 s still fails a sheet
 * that never leaves before Vitest's 5 s for the test.
 */
const waitForSheetToLeave = (sheet: HTMLElement): Promise<void> => waitForElementToBeRemoved(sheet, { timeout: 3000 });

/** The sheet leaves: it stays in the document, closed, for its exit, then unmounts */
const expectLeavingThenGone = (sheet: HTMLElement): void => {
  expect(sheet).toBeInTheDocument();
  expect(sheet).toHaveClass('animate-whats-new-sheet-out');
  act(() => { vi.advanceTimersByTime(MOTION.whatsNewSheetOut - 1); });
  expect(sheet).toBeInTheDocument();
  act(() => { vi.advanceTimersByTime(1); });
  expect(sheet).not.toBeInTheDocument();
};

describe("App: What's new", () => {
  beforeEach(async () => {
    window.location.search = '';
    const storageMock = getMockStorageManager();
    storageMock.getCategories.mockResolvedValue([...categories]);
    storageMock.getPrompts.mockResolvedValue([...prompts]);
    await updateTo2_0();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.location.search = '';
  });

  it('shows the sheet over the Library once the decision is known, and leaves the Library usable once closed', async () => {
    const user = userEvent.setup();
    render(<App />);
    // Not while the decision loads
    expect(screen.queryByRole('dialog', { name: WHATS_NEW })).not.toBeInTheDocument();

    const sheet = await screen.findByRole('dialog', { name: WHATS_NEW });
    expect(sheet).toHaveTextContent('New in 2.0.0');
    // The Library is beneath it
    expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: /my prompt manager/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Got it' }));
    await waitForSheetToLeave(sheet);

    await user.type(screen.getByRole('searchbox', { name: 'Search prompts' }), 'Draft');
    expect(screen.getByRole('searchbox', { name: 'Search prompts' })).toHaveValue('Draft');
    await user.click(screen.getByRole('button', { name: /add new prompt/i }));
    expect(await screen.findByTestId('editor-sheet')).toBeInTheDocument();
  });

  describe('marks the Release seen before the exit ends', () => {
    it.each([
      ['Got it', () => { fireEvent.click(screen.getByRole('button', { name: 'Got it' })); }],
      ['the backdrop', () => { fireEvent.click(screen.getByTestId('whats-new-backdrop')); }],
      ['Escape', () => { fireEvent.keyDown(document.body, { key: 'Escape' }); }],
      ['Enter', () => { fireEvent.keyDown(document.body, { key: 'Enter' }); }],
      ['a tile', () => { fireEvent.click(screen.getByRole('button', { name: /^Pinned prompts/ })); }],
      // Tile 3 of the 2.0.0 notes: Pinned prompts, which opens the Library
      ['a digit key', () => { fireEvent.keyDown(document.body, { key: '3' }); }]
    ])('on %s', async (_means, closeIt) => {
      const sheet = await openWithWhatsNew();
      vi.mocked(markReleaseSeen).mockClear();
      vi.useFakeTimers();

      closeIt();

      // The write has started, while the sheet is still on its way out
      expect(markReleaseSeen).toHaveBeenCalledTimes(1);
      expect(vi.mocked(markReleaseSeen).mock.calls[0]?.[0]).toBe('2.0.0');
      expectLeavingThenGone(sheet);

      vi.useRealTimers();
      await waitFor(async () => { expect(await storedLastSeen()).toBe('2.0.0'); });
    });
  });

  it('marks the Release seen once when two closing events land in the same task', async () => {
    await openWithWhatsNew();
    vi.mocked(markReleaseSeen).mockClear();

    act(() => {
      screen.getByTestId('whats-new-backdrop').click();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(markReleaseSeen).toHaveBeenCalledTimes(1);
  });

  it('gives the keyboard back to the page once closed, when the sheet opened before anything had it', async () => {
    const sheet = await openWithWhatsNew();

    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitForSheetToLeave(sheet);

    expect(document.activeElement).toBe(document.body);
  });

  describe('opens the destination of each Feature tile', () => {
    const openTile = async (title: RegExp): Promise<void> => {
      const sheet = await openWithWhatsNew();
      vi.mocked(markReleaseSeen).mockClear();
      fireEvent.click(screen.getByRole('button', { name: title }));
      expect(markReleaseSeen).toHaveBeenCalledTimes(1);
      await waitForSheetToLeave(sheet);
    };

    it('library: the Library', async () => {
      await openTile(/^Pinned prompts/);

      expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('heading', { name: /my prompt manager/i })).toBeInTheDocument();
      expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
    });

    it('library-search: the Library with the keyboard in its search field, as Cmd/Ctrl+K', async () => {
      await openTile(/^Search with ⌘K/);

      expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
      await waitFor(() => { expect(screen.getByRole('searchbox', { name: 'Search prompts' })).toHaveFocus(); });
    });

    // Three Feature tiles of 2.0.0 open the editor: each one is clicked
    it.each([
      [/^Fill-in variables/],
      [/^This looks familiar/],
      [/^New category while you write/]
    ])('prompt-editor-new: %s opens the editor on a new Prompt', async (title) => {
      await openTile(title);

      expect(screen.getByTestId('editor-sheet')).toBeInTheDocument();
      expect(screen.getByLabelText(/title/i)).toHaveValue('');
      expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
    });

    it('prompt-editor-new: an editor already open keeps its draft (Debug mode: Start empty opens it 250ms after the Library, under What\'s new)', async () => {
      await chrome.storage.local.set({ [SITE_SETTINGS_KEY]: { debugMode: true } });
      render(<App />);
      await screen.findByTestId('welcome');
      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
      for (const pack of PACKS.filter((candidate) => candidate.defaultSelected)) {
        fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${pack.name} `) }));
      }
      fireEvent.click(screen.getByRole('button', { name: 'Start empty' }));

      // Debug mode brings What's new after the Welcome; the editor rises beneath it 250ms later
      const sheet = await screen.findByRole('dialog', { name: WHATS_NEW });
      const editorSheet = await screen.findByTestId('editor-sheet');
      fireEvent.change(within(editorSheet).getByLabelText(/title/i), { target: { value: 'My draft' } });

      fireEvent.click(within(sheet).getByRole('button', { name: /^Fill-in variables/ }));
      await waitForSheetToLeave(sheet);

      // The same editor, its draft kept
      expect(screen.getByTestId('editor-sheet')).toBe(editorSheet);
      expect(within(editorSheet).getByLabelText(/title/i)).toHaveValue('My draft');
    });

    it.each([
      [/^Undo a Category deletion/, 'Categories'],
      [/^Tidy up/, 'Analytics'],
      [/^Fix the icon yourself/, 'Settings']
    ])('%s: the %s Section', async (title, section) => {
      await openTile(title);

      expect(await screen.findByRole('heading', { name: section, level: 1 })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: section })).toHaveAttribute('aria-selected', 'true');
    });
  });

  describe('keyboard, focus and screen readers, end to end (My-Prompt-Manager-d1g.8)', () => {
    /** Where each number key leads with the 2.0.0 Release notes: "Type // on a Platform" has no destination, so no number */
    it.each([
      ['1', 'the editor on a new Prompt, the keyboard in its title field', async () => {
        expect(await screen.findByTestId('editor-sheet')).toBeInTheDocument();
        await waitFor(() => { expect(screen.getByLabelText(/title/i)).toHaveFocus(); });
        expect(screen.getByLabelText(/title/i)).toHaveValue('');
      }],
      ['2', 'the Library, the keyboard in its search field', async () => {
        expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
        await waitFor(() => { expect(screen.getByRole('searchbox', { name: 'Search prompts' })).toHaveFocus(); });
      }],
      ['3', 'the Library (Pinned prompts)', () => {
        expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
      }],
      ['4', 'the editor on a new Prompt (This looks familiar)', async () => {
        expect(await screen.findByTestId('editor-sheet')).toBeInTheDocument();
        expect(screen.getByLabelText(/title/i)).toHaveValue('');
      }],
      ['5', 'the Analytics Section (Tidy up)', async () => {
        expect(await screen.findByRole('heading', { name: 'Analytics', level: 1 })).toBeInTheDocument();
      }],
      ['6', 'the editor on a new Prompt (New category while you write)', async () => {
        expect(await screen.findByTestId('editor-sheet')).toBeInTheDocument();
        expect(screen.getByLabelText(/title/i)).toHaveValue('');
      }],
      ['7', 'the Categories Section (Undo a Category deletion)', async () => {
        expect(await screen.findByRole('heading', { name: 'Categories', level: 1 })).toBeInTheDocument();
      }],
      ['8', 'the Settings Section (Fix the icon yourself)', async () => {
        expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument();
      }]
    ])('number keys open the Feature tiles in display order: %s opens %s', async (key, _destination, expectDestination) => {
      const user = userEvent.setup();
      const sheet = await openWithWhatsNew();
      vi.mocked(markReleaseSeen).mockClear();

      await user.keyboard(key);

      expect(markReleaseSeen).toHaveBeenCalledTimes(1);
      expect(vi.mocked(markReleaseSeen).mock.calls[0]?.[0]).toBe('2.0.0');
      await waitForSheetToLeave(sheet);
      await expectDestination();
    });

    it('number keys open the Feature tiles in display order: a number beyond the count (9) does nothing', async () => {
      const user = userEvent.setup();
      const sheet = await openWithWhatsNew();
      vi.mocked(markReleaseSeen).mockClear();

      await user.keyboard('9');

      expect(sheet).toBeInTheDocument();
      expect(sheet).toHaveClass('animate-whats-new-sheet-in');
      expect(markReleaseSeen).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Got it' })).toHaveFocus();
    });

    it('Enter on a focused Feature tile opens it, once, with the keyboard in the editor title field', async () => {
      const user = userEvent.setup();
      const sheet = await openWithWhatsNew();
      vi.mocked(markReleaseSeen).mockClear();
      // From Got it, Tab wraps to the scrolling body, then the first tile: the hero
      await user.tab();
      await user.tab();
      expect(screen.getByRole('button', { name: /^Fill-in variables/ })).toHaveFocus();

      await user.keyboard('{Enter}');

      expect(markReleaseSeen).toHaveBeenCalledTimes(1);
      await waitForSheetToLeave(sheet);
      expect(screen.getByTestId('editor-sheet')).toBeInTheDocument();
      await waitFor(() => { expect(screen.getByLabelText(/title/i)).toHaveFocus(); });
    });

    it('Enter on Got it closes, opens nothing, and gives the keyboard back to the page', async () => {
      const user = userEvent.setup();
      const sheet = await openWithWhatsNew();
      vi.mocked(markReleaseSeen).mockClear();
      const gotIt = screen.getByRole('button', { name: 'Got it' });
      const targets: EventTarget[] = [];
      document.addEventListener('keydown', (event) => { targets.push(event.target as EventTarget); }, { once: true });

      await user.keyboard('{Enter}');

      // The Enter landed on Got it itself
      expect(targets).toEqual([gotIt]);
      expect(markReleaseSeen).toHaveBeenCalledTimes(1);
      expect(vi.mocked(markReleaseSeen).mock.calls[0]?.[0]).toBe('2.0.0');
      await waitForSheetToLeave(sheet);
      expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(document.body);
    });

    it('keeps the keyboard inside while open: Tab and Shift+Tab cycle through the scrolling body, the 8 Feature tiles and Got it only', async () => {
      const user = userEvent.setup();
      const sheet = await openWithWhatsNew();
      const gotIt = screen.getByRole('button', { name: 'Got it' });
      const body = within(sheet).getByTestId('whats-new-body');
      const visited: (string | null)[] = [];

      for (let step = 0; step < 10; step++) {
        await user.tab();
        expect(sheet).toContainElement(document.activeElement as HTMLElement);
        visited.push(document.activeElement === body ? 'body' : (document.activeElement?.getAttribute('data-whats-new-tile-index') ?? null));
      }
      expect(visited).toEqual(['body', '1', '2', '3', '4', '5', '6', '7', '8', null]);
      expect(gotIt).toHaveFocus();

      await user.tab({ shift: true });
      expect(document.activeElement).toHaveAttribute('data-whats-new-tile-index', '8');
      await user.tab();
      expect(gotIt).toHaveFocus();
    });

    it('is heard as a modal dialog named "What\u2019s new", its tiles a list, each Feature tile named by its title and description', async () => {
      const sheet = await openWithWhatsNew();

      expect(sheet).toHaveAttribute('aria-modal', 'true');
      const list = within(sheet).getByRole('list');
      expect(within(list).getAllByRole('listitem')).toHaveLength(15);
      expect(within(sheet).getByRole('button', { name: /^Search with ⌘K / })).toHaveAttribute('aria-keyshortcuts', '2');
      const hero = within(sheet).getByRole('button', { name: /^Fill-in variables / });
      expect(hero).toHaveAccessibleDescription('Write a launch email for audience in a tone voice.');
      // Critical fixes: no button, no tab stop, read "Fixed: {title}"
      const fixes = sheet.querySelectorAll<HTMLElement>('[data-whats-new-tile="critical-fix"]');
      expect(fixes).toHaveLength(6);
      for (const tile of fixes) {
        expect(tile.tagName).toBe('DIV');
        expect(tile).not.toHaveAttribute('tabindex');
        expect(tile.textContent).toMatch(/^Fixed: /);
      }
    });
  });

  it('a Critical fix tile triggers nothing: the sheet stays open, nothing is marked seen, nothing opens', async () => {
    const user = userEvent.setup();
    const sheet = await openWithWhatsNew();
    vi.mocked(markReleaseSeen).mockClear();

    await user.click(within(sheet).getByText('Prompts arrive as written'));

    expect(sheet).toBeInTheDocument();
    expect(sheet).toHaveClass('animate-whats-new-sheet-in');
    expect(markReleaseSeen).not.toHaveBeenCalled();
    expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
    expect(await storedLastSeen()).toBe('1.9.0');
  });

  it('closed with Got it, is not shown at the next opening of the popup', async () => {
    const user = userEvent.setup();
    const sheet = await openWithWhatsNew();
    await user.click(screen.getByRole('button', { name: 'Got it' }));
    await waitForSheetToLeave(sheet);
    await waitFor(async () => { expect(await storedLastSeen()).toBe('2.0.0'); });
    cleanup();

    // The popup opens again over the same storage: the Library shows only once the launch decided
    render(<App />);
    await screen.findByRole('heading', { name: /my prompt manager/i });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });

    expect(screen.queryByRole('dialog', { name: WHATS_NEW })).not.toBeInTheDocument();
  });

  it('is not shown in picker mode, where the record is not even read', async () => {
    window.location.search = '?picker=true';
    render(<App />);

    await screen.findByRole('heading', { name: 'Settings', level: 1 });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });

    expect(vi.mocked(chrome.storage.local.get).mock.calls.filter(readsWhatsNew)).toEqual([]);
    expect(screen.queryByRole('dialog', { name: WHATS_NEW })).not.toBeInTheDocument();
  });

  it('is not shown when there are no Release notes to show (the Release already seen)', async () => {
    await chrome.storage.local.set({ [WHATS_NEW_KEY]: { installedVersion: '1.9.0', lastSeenVersion: '2.0.0' } });
    render(<App />);

    // The Library shows only once the launch decided
    await screen.findByRole('heading', { name: /my prompt manager/i });
    expect(vi.mocked(chrome.storage.local.get).mock.calls.filter(readsWhatsNew)).toHaveLength(1);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });

    expect(screen.queryByRole('dialog', { name: WHATS_NEW })).not.toBeInTheDocument();
    expect(markReleaseSeen).not.toHaveBeenCalled();
  });
});
