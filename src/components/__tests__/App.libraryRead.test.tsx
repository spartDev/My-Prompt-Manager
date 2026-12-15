/**
 * The Library's cards while a read or a write of the Library runs (My-Prompt-Manager-21d9). The loading
 * state, "Loading your prompts...", shows only while the Library has no Prompt to show: a read or a write
 * of a Library that has Prompts runs behind its cards, which stay mounted, the same elements, until what
 * it brings shows in the commit it lands in.
 *
 * Before, every read and write showed the loading state in place of the cards and unmounted them: a card's
 * control that had the keyboard left with them, and the editor's opener noted on a card (its Edit,
 * My-Prompt-Manager-dfai) was a removed element by the time the editor closed, so the editor's way back
 * landed on the active Library filter's pill instead of that Edit: after a save that the Undo of a deleted
 * Category crosses, and after a Category created from the editor.
 *
 * StorageManager is the real one over the test storage. Each test reads the keyboard at every commit
 * (keyboardAtCommits): none ends with it on the document, nor on a control of the editor's leaving sheet.
 */
import { act, render, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import type { StorageManager } from '../../services/storage';
import { getMockStorageManager } from '../../test/mocks';
import { type KeyboardAtCommits, keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { pauseRead } from '../../test/utils/storageGates';
import { type Category, DEFAULT_CATEGORY, type DeletedCategory, type Prompt } from '../../types';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const work: Category = { id: 'work', name: 'Work', color: '#DB2777' };
const writing: Category = { id: 'writing', name: 'Writing', color: '#10B981' };

const prompt = (id: string, title: string, category: string): Prompt => ({
  id,
  title,
  content: `Content of ${title}`,
  category,
  createdAt: 1,
  updatedAt: 1,
  usageCount: 0,
  lastUsedAt: 1
});

const DRAFT_EMAIL = prompt('p1', 'Draft email', 'Work');
const SUMMARIZE = prompt('p2', 'Summarize', 'Writing');
const NOTES = prompt('p3', 'Notes', DEFAULT_CATEGORY);

type User = ReturnType<typeof userEvent.setup>;

/** The App over the test storage, holding Draft email in Work and Summarize in Writing (or `prompts`), under the probe */
const renderApp = async (keyboard: KeyboardAtCommits, prompts: Prompt[] = [DRAFT_EMAIL, SUMMARIZE]): Promise<void> => {
  await chrome.storage.local.set({ prompts, categories: [uncategorized, work, writing] });
  render(keyboard.wrap(<App />));
  await screen.findByRole('button', { name: `Edit ${SUMMARIZE.title}` });
};

/** Work deleted from its Category sheet, as stored, then the Library again, the Notification and its Undo still up */
const deleteWorkThenBackToTheLibrary = async (user: User): Promise<void> => {
  await user.click(screen.getByRole('tab', { name: 'Categories' }));
  await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
  await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
  const notification = await screen.findByTestId('toast');
  expect(notification).toHaveTextContent('Category deleted');
  await user.click(screen.getByRole('tab', { name: 'Library' }));
  await screen.findByRole('button', { name: `Edit ${SUMMARIZE.title}` });
  expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
};

/**
 * The next restore of a Category, as the store does it, held until the test lets it go; with
 * `failNextRead`, the read of the Prompts that follows it (the Undo's own) is refused
 */
const holdTheNextRestore = ({ failNextRead = false }: { failNextRead?: boolean } = {}): { release: () => Promise<void> } => {
  const storageManager = getMockStorageManager();
  const restore = (Object.getPrototypeOf(storageManager) as StorageManager).restoreCategory;
  let release: () => void = () => undefined;
  vi.mocked(storageManager.restoreCategory).mockImplementationOnce((deleted: DeletedCategory) => new Promise<Category>((resolve, reject) => {
    release = () => {
      restore.call(storageManager, deleted).then((restored) => {
        if (failNextRead) {
          storageManager.getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
        }
        resolve(restored);
      }, reject);
    };
  }));
  return { release: async () => { await act(async () => { release(); }); } };
};

/** Undo pressed from the keyboard: Enter on it, found where the Notification shows at the press */
const pressUndo = async (user: User): Promise<void> => {
  const undo = screen.getByRole('button', { name: 'Undo' });
  act(() => { undo.focus(); });
  await user.keyboard('{Enter}');
  expect(undo).not.toBeInTheDocument();
};

const libraryFilterPill = (name: string): HTMLElement =>
  within(screen.getByRole('radiogroup', { name: 'Library filter' })).getByRole('radio', { name });

/** The editor's sheet leaves: it stays in the document, inert, for its 340 ms exit, then unmounts */
const waitForTheSheetToLeave = async (): Promise<void> => {
  const sheet = screen.queryByTestId('editor-sheet');
  if (sheet !== null) {
    await waitForElementToBeRemoved(sheet, { timeout: 3000 });
  }
};

/** Some commits were read since start(), and none ended with the keyboard on the document or on an inert control */
const expectNeverOnTheDocument = (keyboard: KeyboardAtCommits): void => {
  expect(keyboard.commits()).toBeGreaterThan(0);
  expect(keyboard.onDocument()).toEqual([]);
  expect(keyboard.onInert()).toEqual([]);
};

describe('App: the Library\'s cards while a read or a write of the Library runs (My-Prompt-Manager-21d9)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  // The first load keeps its loading state: no card shows before the Categories it names are read, nor the
  // Library filter without their pills
  it.each([
    { held: 'categories', landed: 'Prompts' },
    { held: 'prompts', landed: 'Categories' }
  ] as const)('the opening, its read of the $held held once the $landed are read: the loading state, no card; the read let go, the cards with their Categories\' pills', async ({ held }) => {
    await chrome.storage.local.set({ prompts: [DRAFT_EMAIL, SUMMARIZE], categories: [uncategorized, work, writing] });
    const read = pauseRead(held);
    render(<App />);
    await read.reached;
    await act(async () => { await new Promise((settled) => { setTimeout(settled, 20); }); });

    expect(await screen.findByText('Loading your prompts...')).toBeInTheDocument();
    expect(screen.queryByTestId('prompt-card')).not.toBeInTheDocument();

    await act(async () => { read.resume(); });

    expect(await screen.findByRole('button', { name: `Edit ${DRAFT_EMAIL.title}` })).toBeInTheDocument();
    expect(libraryFilterPill('Work')).toBeInTheDocument();
    expect(libraryFilterPill('Writing')).toBeInTheDocument();
    expect(screen.queryByText('Loading your prompts...')).not.toBeInTheDocument();
  });

  it('AC1: Undo of a deleted Category in the Library, the keyboard moved on to a card\'s Copy while the Category comes back: the cards stay through the restore and the Undo\'s read, and the Copy keeps the keyboard; never on the document', async () => {
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    await deleteWorkThenBackToTheLibrary(user);
    const restore = holdTheNextRestore();
    const reads = getMockStorageManager().getPrompts.mock.calls.length;

    await pressUndo(user);

    // The Undo's landing in the Library, while the Category comes back: its active Library filter's pill
    expect(libraryFilterPill('All')).toHaveFocus();
    // The restore is held: the Library has Prompts, so the cards stay, not the loading state
    expect(screen.queryByText('Loading your prompts...')).not.toBeInTheDocument();
    const copy = screen.getByRole('button', { name: `Copy content of ${DRAFT_EMAIL.title} to clipboard` });
    act(() => { copy.focus(); });
    keyboard.start();

    await restore.release();

    // The Undo's read of the Prompts has run and landed: Work is back, the same Copy has the keyboard
    await waitFor(() => { expect(getMockStorageManager().getPrompts.mock.calls.length).toBeGreaterThan(reads); });
    expect(await screen.findByRole('radio', { name: 'Work' })).toBeInTheDocument();
    expect(copy.isConnected).toBe(true);
    expect(copy).toHaveFocus();
    expect(screen.queryByText('Loading your prompts...')).not.toBeInTheDocument();
    expectNeverOnTheDocument(keyboard);
  });

  describe('AC2: the editor\'s way back after a save that the Undo\'s read crosses', () => {
    it.each([
      { reads: 'land before the editor closes', held: false },
      { reads: 'are still running as the editor closes', held: true }
    ] as const)('Undo pressed while "Saved" shows, the Undo\'s restore and read $reads: the card\'s Edit, which opened the editor, takes the keyboard in the commit that closes it; never on the document', async ({ held }) => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      await deleteWorkThenBackToTheLibrary(user);
      const edit = screen.getByRole('button', { name: `Edit ${SUMMARIZE.title}` });
      await user.click(edit);
      expect(await screen.findByTestId('editor-sheet')).toBeInTheDocument();
      await user.type(screen.getByLabelText('Content'), ' more');
      const save = screen.getByRole('button', { name: 'Save' });
      await user.click(save);
      await waitFor(() => { expect(save).toHaveAccessibleName('Saved'); });
      const restore = held ? holdTheNextRestore() : null;
      const reads = getMockStorageManager().getPrompts.mock.calls.length;
      keyboard.start();

      // Within the "Saved" pause, before the editor closes itself
      await pressUndo(user);
      expect(screen.getByTestId('editor-sheet')).not.toHaveAttribute('inert');
      if (!held) {
        await waitFor(() => { expect(getMockStorageManager().getPrompts.mock.calls.length).toBeGreaterThan(reads); });
      }

      await waitFor(() => { expect(screen.getByTestId('editor-sheet')).toHaveAttribute('inert'); }, { timeout: 3000 });
      expect(edit).toHaveFocus();
      await waitForTheSheetToLeave();
      await restore?.release();

      await waitFor(() => { expect(getMockStorageManager().getPrompts.mock.calls.length).toBeGreaterThan(reads); });
      expect(await screen.findByRole('radio', { name: 'Work' })).toBeInTheDocument();
      expect(screen.getByTestId('toast')).toHaveTextContent('Prompt saved');
      expect(edit).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });
  });

  // The same opener, gone the same way on main: the Category created from the editor's new Category row
  // writes the Categories, and the Library beneath showed its loading state while it did
  it('the editor\'s way back after a Category created from the editor, then Save: the card\'s Edit, which opened the editor, takes the keyboard in the commit that closes it; never on the document', async () => {
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const edit = screen.getByRole('button', { name: `Edit ${SUMMARIZE.title}` });
    await user.click(edit);
    const sheet = await screen.findByTestId('editor-sheet');
    keyboard.start();

    await user.click(within(sheet).getByRole('button', { name: 'New category' }));
    await user.type(within(sheet).getByLabelText('New category name'), 'Research');
    await user.click(within(sheet).getByRole('button', { name: 'Add' }));
    await waitFor(() => { expect(within(sheet).getByRole('radio', { name: 'Research' })).toBeChecked(); });
    const save = within(sheet).getByRole('button', { name: 'Save' });
    await user.click(save);
    await waitFor(() => { expect(sheet).toHaveAttribute('inert'); }, { timeout: 3000 });

    expect(edit).toHaveFocus();
    await waitForTheSheetToLeave();
    expect(screen.getByTestId('toast')).toHaveTextContent('Prompt saved');
    expect(libraryFilterPill('Research')).toBeInTheDocument();
    expect(edit).toHaveFocus();
    expectNeverOnTheDocument(keyboard);
  });

  // The cards stay through a read, but what the read brings can take a card out of the active Library filter:
  // the Undo of a deleted Category moves its Prompts back out of Uncategorized, the Library on it. The card's
  // control with the keyboard leaves with it, and the active filter's pill takes the keyboard in the commit
  // that removes it, as the editor's way back gives it to a card edited out of the active filter
  // (My-Prompt-Manager-dfai). Before, nothing handed it on: the keyboard went to the document with the card
  describe('a read that takes the card whose control has the keyboard out of the active Library filter', () => {
    /** Work deleted, then the Library on Uncategorized: Draft email, moved there by the deletion, and Notes */
    const deleteWorkThenUncategorized = async (user: User): Promise<void> => {
      await deleteWorkThenBackToTheLibrary(user);
      await user.click(libraryFilterPill(DEFAULT_CATEGORY));
      await screen.findByRole('button', { name: `Edit ${DRAFT_EMAIL.title}` });
      expect(screen.getByRole('button', { name: `Edit ${NOTES.title}` })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: `Edit ${SUMMARIZE.title}` })).not.toBeInTheDocument();
    };

    /** The restore let go: Work is back with Draft email, which leaves Uncategorized and its card the list */
    const releaseUntilDraftEmailLeaves = async (restore: { release: () => Promise<void> }): Promise<void> => {
      await restore.release();
      expect(await screen.findByRole('radio', { name: 'Work' })).toBeInTheDocument();
      await waitFor(() => { expect(screen.queryByRole('button', { name: `Edit ${DRAFT_EMAIL.title}` })).not.toBeInTheDocument(); });
      expect(screen.getByRole('button', { name: `Edit ${NOTES.title}` })).toBeInTheDocument();
    };

    it('the Library on Uncategorized, Undo from the keyboard while its restore runs, the keyboard moved on to Draft email\'s Copy: the Undo\'s read takes Draft email back to Work, and Uncategorized\'s pill takes the keyboard in the commit that removes the Copy; never on the document', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard, [DRAFT_EMAIL, SUMMARIZE, NOTES]);
      await deleteWorkThenUncategorized(user);
      const restore = holdTheNextRestore();

      await pressUndo(user);

      // The Undo's landing in the Library: the active filter's pill; the cards stay while the Category comes back
      expect(libraryFilterPill(DEFAULT_CATEGORY)).toHaveFocus();
      const copy = screen.getByRole('button', { name: `Copy content of ${DRAFT_EMAIL.title} to clipboard` });
      act(() => { copy.focus(); });
      keyboard.start();

      await releaseUntilDraftEmailLeaves(restore);

      expect(libraryFilterPill(DEFAULT_CATEGORY)).toHaveFocus();
      expect(libraryFilterPill(DEFAULT_CATEGORY)).toBeChecked();
      expectNeverOnTheDocument(keyboard);
    });

    it('the Library on Uncategorized, the editor opened from Draft email\'s Edit with the keyboard, Undo pressed over it while its restore runs, then Escape on the unchanged editor: the way back gives the Edit the keyboard, and the Undo\'s read, which takes Draft email back to Work, gives it to Uncategorized\'s pill in the commit that removes the Edit; never on the document', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard, [DRAFT_EMAIL, SUMMARIZE, NOTES]);
      await deleteWorkThenUncategorized(user);
      const edit = screen.getByRole('button', { name: `Edit ${DRAFT_EMAIL.title}` });
      act(() => { edit.focus(); });
      await user.keyboard('{Enter}');
      const sheet = await screen.findByTestId('editor-sheet');
      const restore = holdTheNextRestore();
      keyboard.start();

      // Undo over the editor: the keyboard goes back into it
      await pressUndo(user);
      expect(sheet).toContainElement(document.activeElement as HTMLElement);

      // Escape on the unchanged editor: its way back, the card still listed while the restore runs
      await user.keyboard('{Escape}');
      await waitFor(() => { expect(sheet).toHaveAttribute('inert'); }, { timeout: 3000 });
      expect(edit).toHaveFocus();
      await waitForTheSheetToLeave();
      expect(edit).toHaveFocus();

      await releaseUntilDraftEmailLeaves(restore);

      expect(libraryFilterPill(DEFAULT_CATEGORY)).toHaveFocus();
      expect(libraryFilterPill(DEFAULT_CATEGORY)).toBeChecked();
      expectNeverOnTheDocument(keyboard);
    });
  });

  // A read that fails while a card's control has the keyboard: Error Loading Data takes the Library's place
  // with the card, and Try again takes the keyboard in the commit that shows it (My-Prompt-Manager-648m)
  it('a read of the Prompts that fails while a card\'s Copy has the keyboard (the Undo\'s, the Copy reached while the Category comes back): Try again takes it in the commit that shows Error Loading Data; never on the document', async () => {
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    await deleteWorkThenBackToTheLibrary(user);
    const restore = holdTheNextRestore({ failNextRead: true });
    await pressUndo(user);
    act(() => { screen.getByRole('button', { name: `Copy content of ${DRAFT_EMAIL.title} to clipboard` }).focus(); });
    keyboard.start();

    await restore.release();

    expect(await screen.findByRole('heading', { name: 'Error Loading Data' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
    expectNeverOnTheDocument(keyboard);
  });
});
