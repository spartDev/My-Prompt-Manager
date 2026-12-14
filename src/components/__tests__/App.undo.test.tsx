/**
 * Where the keyboard goes when Undo, in the Notification of a deleted Category, is pressed
 * (My-Prompt-Manager-zqfe). Undo leaves with its Notification at once, while the Category comes back,
 * so whatever had it hands the keyboard on in the commit that removes Undo, to the landing of the
 * screen on display:
 *
 * - Categories: the list of Categories ("Create a category" in the empty Categories) while the Category
 *   comes back, then its row, in the commit that shows it, if the keyboard is still where Undo left it;
 * - the Library: its active Library filter's pill, or with no Prompt "Write your first prompt";
 * - Analytics and Settings: the Section's tab;
 * - Error Loading Data: Try again, then the Section's own landing when the read the Undo starts takes the
 *   screen away;
 * - the editor, open over the Library: the control of the editor that had the keyboard before Undo, or
 *   the editor's first field when that control has gone;
 * - a Category sheet or the storage warning, which the Notification shows above and which keep Tab
 *   inside, Undo clicked: back into it, on its control that had the keyboard, else the one it opens on.
 *
 * A Section changed during the wait ends it. An Enter held on Undo presses nothing more.
 *
 * AC2: an Undo whose read of the Prompts fails shows Error Loading Data with the keyboard on Try again.
 *
 * StorageManager is the real one over the test storage. Each test reads the keyboard at every commit
 * from the press of Undo (keyboardAtCommits): none ends with it on the document.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import type { StorageManager } from '../../services/storage';
import { getMockStorageManager } from '../../test/mocks';
import { type KeyboardAtCommits, keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { type AppError, type Category, DEFAULT_CATEGORY, type DeletedCategory, type Prompt } from '../../types';

const ERROR_TITLE = 'Error Loading Data';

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

const LIBRARY: Prompt[] = [prompt('p1', 'Draft email', 'Work'), prompt('p2', 'Summarize', 'Writing')];

const seed = async ({ prompts = LIBRARY, categories = [uncategorized, work, writing] }: { prompts?: Prompt[]; categories?: Category[] } = {}): Promise<void> => {
  await chrome.storage.local.set({ prompts, categories });
};

type User = ReturnType<typeof userEvent.setup>;

/** Work deleted from its Category sheet, as stored; resolves to the Undo of the Notification that says so */
const deleteWork = async (user: User): Promise<HTMLElement> => {
  await user.click(await screen.findByRole('tab', { name: 'Categories' }));
  await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
  await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
  const notification = await screen.findByTestId('toast');
  expect(notification).toHaveTextContent('Category deleted');
  return within(notification).getByRole('button', { name: 'Undo' });
};

/**
 * The next restore of a Category, as the store does it, held until the test lets it go; with
 * `failNextRead`, the read of the Prompts that follows it (the Undo's own) is refused
 */
const nextRestore = ({ failNextRead = false }: { failNextRead?: boolean } = {}): { release: () => Promise<void> } => {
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

/** Undo pressed from the keyboard: Enter on it, the keyboard read at every commit from there */
const pressUndo = async (user: User, undo: HTMLElement, keyboard: KeyboardAtCommits): Promise<void> => {
  act(() => { undo.focus(); });
  keyboard.start();
  await user.keyboard('{Enter}');
  expect(undo).not.toBeInTheDocument();
};

/**
 * Undo clicked, as above a Category sheet or the storage warning, which keep Tab inside: the press
 * gives Undo the keyboard, as in Chrome; read at every commit from there
 */
const clickUndo = async (user: User, undo: HTMLElement, keyboard: KeyboardAtCommits): Promise<void> => {
  keyboard.start();
  await user.click(undo);
  expect(undo).not.toBeInTheDocument();
};

/** No commit since the press of Undo ended with the keyboard on the document */
const expectNeverOnTheDocument = (keyboard: KeyboardAtCommits): void => {
  expect(keyboard.commits()).toBeGreaterThan(0);
  expect(keyboard.onDocument()).toEqual([]);
};

/**
 * Waits for the Category sheet that Escape closed to leave: it unmounts MOTION.categorySheetOut (280 ms) after
 * it closes, 274 to 283 ms into this wait at loads of 38 to 41 on 10 cores. A worker stopped for a second
 * across the exit wakes with the exit's timer and Testing Library's default 1 s both due: Node runs them
 * together, and the wait gives up before React draws the exit (My-Prompt-Manager-v8md). 3 s, as
 * waitForSheetToLeave in App.whatsNew.test.tsx, still fails a sheet that never leaves before Vitest's 5 s
 */
const waitForSheetToLeave = (): Promise<void> =>
  waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); }, { timeout: 3000 });

const renderApp = async (keyboard: KeyboardAtCommits): Promise<void> => {
  render(keyboard.wrap(<App />));
  await screen.findByRole('heading', { name: /my prompt manager/i });
};

describe('App: the keyboard after Undo of a deleted Category (My-Prompt-Manager-zqfe)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  describe('AC1: Undo hands the keyboard on in the commit that removes it', () => {
    it('in Categories: the list of Categories has it while the Category comes back, then the Category\'s row, in the commit that shows it', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      const restore = nextRestore();

      await pressUndo(user, undo, keyboard);

      expect(screen.getByRole('region', { name: 'Your Categories' })).toHaveFocus();
      expect(screen.queryByRole('button', { name: 'Edit category Work' })).not.toBeInTheDocument();

      await restore.release();

      const row = await screen.findByRole('button', { name: 'Edit category Work' });
      await waitFor(() => { expect(row).toHaveFocus(); });
      expectNeverOnTheDocument(keyboard);
    });

    it('in Categories with no other Category of the user\'s: "Create a category" has it while the Category comes back, then the Category\'s row; "Add category" does not take it after', async () => {
      await seed({ prompts: [], categories: [uncategorized, work] });
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      const restore = nextRestore();

      await pressUndo(user, undo, keyboard);

      expect(screen.getByRole('button', { name: /create a category/i })).toHaveFocus();

      await restore.release();

      const row = await screen.findByRole('button', { name: 'Edit category Work' });
      await waitFor(() => { expect(row).toHaveFocus(); });
      // The passive effects of that commit have run, the one that gives "Add category" the keyboard after
      // the first Category of the user is created among them
      await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
      expect(row).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    it('in Categories, the keyboard moved on while the Category comes back: the Category\'s row leaves it there', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      const restore = nextRestore();
      await pressUndo(user, undo, keyboard);
      const add = screen.getByRole('button', { name: 'Add category' });
      act(() => { add.focus(); });

      await restore.release();

      expect(await screen.findByRole('button', { name: 'Edit category Work' })).toBeInTheDocument();
      await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
      expect(add).toHaveFocus();
    });

    it('in Categories, the restore refused: the list of Categories keeps the keyboard, and the Notification says why', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      vi.mocked(getMockStorageManager().restoreCategory).mockRejectedValueOnce(new Error('Storage unavailable'));

      await pressUndo(user, undo, keyboard);

      expect(await screen.findByTestId('toast')).toHaveTextContent("Couldn't restore Category");
      expect(screen.getByRole('region', { name: 'Your Categories' })).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    it('in the Library: its active Library filter\'s pill, All, in the commit that removes Undo, and it keeps it as the Category comes back', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      await waitFor(() => { expect(screen.queryByRole('radio', { name: 'Work' })).not.toBeInTheDocument(); });
      const restore = nextRestore();

      await pressUndo(user, undo, keyboard);

      const all = screen.getByRole('radio', { name: 'All' });
      expect(all).toHaveFocus();

      await restore.release();

      expect(await screen.findByRole('radio', { name: 'Work' })).toBeInTheDocument();
      expect(all).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    it('in the Library with no Prompt: the Library filter while the Category comes back, then "Write your first prompt" as the empty Library shows again', async () => {
      await seed({ prompts: [] });
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      expect(await screen.findByTestId('library-empty')).toBeInTheDocument();
      const restore = nextRestore();

      await pressUndo(user, undo, keyboard);
      await restore.release();

      const empty = await screen.findByTestId('library-empty');
      await waitFor(() => { expect(within(empty).getByRole('button', { name: /write your first prompt/i })).toHaveFocus(); });
      expectNeverOnTheDocument(keyboard);
    });

    it.each(['Analytics', 'Settings'] as const)('in %s, where the Category does not show: the Section\'s tab', async (section) => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: section }));
      const restore = nextRestore();

      await pressUndo(user, undo, keyboard);

      const tab = screen.getByRole('tab', { name: section });
      expect(tab).toHaveFocus();
      expect(tab).toHaveAttribute('aria-selected', 'true');

      await restore.release();

      await waitFor(() => { expect(getMockStorageManager().getPrompts).toHaveBeenCalled(); });
      expect(tab).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    it('on Error Loading Data (the read after the deletion refused): Try again in the commit that removes Undo; the read the Undo starts takes the screen away, and the Category\'s row has it as Categories show', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      await user.click(await screen.findByRole('tab', { name: 'Categories' }));
      await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
      // The deletion stored, its Prompts written; the read of the Prompts after it refused
      const storageManager = getMockStorageManager();
      const deleteCategory = (Object.getPrototypeOf(storageManager) as StorageManager).deleteCategory;
      vi.mocked(storageManager.deleteCategory).mockImplementationOnce(async (id: string) => {
        const deleted = await deleteCategory.call(storageManager, id);
        storageManager.getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
        return deleted;
      });
      await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      const undo = within(await screen.findByTestId('toast')).getByRole('button', { name: 'Undo' });
      const restore = nextRestore();

      await pressUndo(user, undo, keyboard);

      expect(screen.getByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();

      await restore.release();

      await waitFor(() => { expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument(); });
      await waitFor(() => { expect(screen.getByRole('button', { name: 'Edit category Work' })).toHaveFocus(); });
      expectNeverOnTheDocument(keyboard);
    });

    it('in the editor, open over the Library: the editor\'s control that had the keyboard before Undo, in the commit that removes Undo', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      await user.click(await screen.findByRole('button', { name: 'Edit Summarize' }));
      const content = await screen.findByLabelText('Content');
      act(() => { content.focus(); });
      const restore = nextRestore();

      await pressUndo(user, undo, keyboard);

      expect(content).toHaveFocus();

      await restore.release();

      await waitFor(() => { expect(getMockStorageManager().getPrompts).toHaveBeenCalled(); });
      expect(content).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    it('in the editor, the control that had the keyboard gone meanwhile (the title, the editor switched to a Share code): the editor\'s first field', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      await user.click(await screen.findByRole('button', { name: 'Add new prompt' }));
      const title = await screen.findByLabelText('Title');
      act(() => { title.focus(); });
      act(() => { undo.focus(); });
      // From the pointer, which leaves the keyboard on Undo: the title field leaves with the switch
      act(() => { screen.getByRole('button', { name: 'Paste a Share code' }).click(); });
      expect(title).not.toBeInTheDocument();
      const restore = nextRestore();

      await pressUndo(user, undo, keyboard);

      expect(screen.getByLabelText('Share code')).toHaveFocus();
      await restore.release();
      expectNeverOnTheDocument(keyboard);
    });

    it('in the editor, Enter held on Undo: the Content takes the keyboard back, and the key\'s repeats add no line break to it', async () => {
      await seed();
      const user = userEvent.setup();
      await renderApp(keyboardAtCommits());
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      await user.click(await screen.findByRole('button', { name: 'Edit Summarize' }));
      const content = await screen.findByLabelText('Content');
      act(() => { content.focus(); });
      const before = (content as HTMLTextAreaElement).value;
      act(() => { undo.focus(); });

      // Enter down on Undo, then two repeats, then let go
      await user.keyboard('{Enter>3}');

      expect(undo).not.toBeInTheDocument();
      expect(content).toHaveFocus();
      expect(content).toHaveValue(before);
    });

    it('in Categories, the Section changed from the tab bar while the Category comes back: the wait ends, and the Library tab keeps the keyboard', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      const restore = nextRestore();
      await pressUndo(user, undo, keyboard);
      expect(screen.getByRole('region', { name: 'Your Categories' })).toHaveFocus();
      act(() => { screen.getByRole('tab', { name: 'Categories' }).focus(); });

      // The arrow keys select the tab they move to
      await user.keyboard('{ArrowLeft}');

      const libraryTab = screen.getByRole('tab', { name: 'Library' });
      expect(libraryTab).toHaveAttribute('aria-selected', 'true');
      expect(libraryTab).toHaveFocus();
      await restore.release();
      await waitFor(() => { expect(getMockStorageManager().getPrompts).toHaveBeenCalled(); });
      expect(within(screen.getByRole('radiogroup', { name: 'Library filter' })).getByRole('radio', { name: 'Work' })).toBeInTheDocument();
      expect(libraryTab).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });
  });

  // A Category sheet (z-40) and the storage warning show below the Notification (z-50), and keep Tab
  // inside, so Undo is reached there with the pointer
  describe('AC1: Undo clicked over a Category sheet or the storage warning gives the keyboard back into it', () => {
    it('over Writing\'s Category sheet: the sheet\'s control that had the keyboard before Undo, as Undo leaves; the Category comes back behind it, and Escape gives the keyboard to Writing\'s row', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('button', { name: 'Edit category Writing' }));
      const sheet = screen.getByRole('dialog', { name: 'Edit category' });
      const name = within(sheet).getByRole('textbox', { name: 'Category name' });
      await waitFor(() => { expect(name).toHaveFocus(); });
      // Tab, from the name to the first color
      await user.keyboard('{Tab}');
      const held = document.activeElement as HTMLElement;
      expect(sheet).toContainElement(held);
      expect(held).not.toBe(name);
      const restore = nextRestore();

      await clickUndo(user, undo, keyboard);

      expect(held).toHaveFocus();
      await restore.release();
      expect(await screen.findByRole('button', { name: 'Edit category Work', hidden: true })).toBeInTheDocument();
      expect(held).toHaveFocus();
      expectNeverOnTheDocument(keyboard);

      await user.keyboard('{Escape}');

      await waitForSheetToLeave();
      expect(screen.getByRole('button', { name: 'Edit category Writing' })).toHaveFocus();
    });

    it('over the New category sheet, "Ide" typed: the name has the keyboard again as Undo leaves, and typing goes on there', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('button', { name: 'Add category' }));
      const name = within(screen.getByRole('dialog', { name: 'New category' })).getByRole('textbox', { name: 'Category name' });
      await waitFor(() => { expect(name).toHaveFocus(); });
      await user.keyboard('Ide');
      const restore = nextRestore();

      await clickUndo(user, undo, keyboard);

      expect(name).toHaveFocus();
      await restore.release();
      expect(await screen.findByRole('button', { name: 'Edit category Work', hidden: true })).toBeInTheDocument();
      await user.keyboard('a');
      expect(name).toHaveValue('Idea');
      expectNeverOnTheDocument(keyboard);
    });

    it('over the New category sheet opened from the empty Categories: the name has the keyboard again; the Category back behind, the sheet closed, "Add category" has it', async () => {
      await seed({ prompts: [], categories: [uncategorized, work] });
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('button', { name: 'Create a category' }));
      const name = within(screen.getByRole('dialog', { name: 'New category' })).getByRole('textbox', { name: 'Category name' });
      await waitFor(() => { expect(name).toHaveFocus(); });
      const restore = nextRestore();

      await clickUndo(user, undo, keyboard);

      expect(name).toHaveFocus();
      await restore.release();
      expect(await screen.findByRole('button', { name: 'Edit category Work', hidden: true })).toBeInTheDocument();
      expect(name).toHaveFocus();
      expectNeverOnTheDocument(keyboard);

      await user.keyboard('{Escape}');

      await waitForSheetToLeave();
      await waitFor(() => { expect(screen.getByRole('button', { name: 'Add category' })).toHaveFocus(); });
    });

    it('over the storage warning of a Category refused for a full storage: its Continue, which had the keyboard, not the list behind it', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      const quotaError: AppError = { type: 'STORAGE_QUOTA_EXCEEDED', message: 'Quota reached' };
      vi.mocked(getMockStorageManager().saveCategory).mockRejectedValueOnce(quotaError);
      await user.click(screen.getByRole('button', { name: 'Add category' }));
      await user.keyboard('Research');
      await user.click(screen.getByRole('button', { name: 'Create' }));
      const warning = await screen.findByRole('dialog', { name: 'Storage Limit Reached' });
      const continueButton = within(warning).getByRole('button', { name: 'Continue' });
      await waitFor(() => { expect(continueButton).toHaveFocus(); });
      expect(undo).toBeInTheDocument();
      // Create's action drawn to its end before the next user-event call ("Time and load" in docs/TESTING.md).
      // Measured in v8md's second review: 4.0 to 8.2 ms at loads of 16 to 20 on 10 cores, "Creating..." already
      // gone when the wait began; 52.5 to 58.8 ms with the render of that end held (10 yields of 3 ms). React
      // draws it in slices, and a process stopped for a second inside one wakes with the default 1 s due, run
      // before React's next slice. 3 s, as waitForSheetToLeave
      await waitFor(() => { expect(screen.queryByRole('button', { name: 'Creating...' })).not.toBeInTheDocument(); }, { timeout: 3000 });
      const restore = nextRestore();

      await clickUndo(user, undo, keyboard);

      expect(continueButton).toHaveFocus();
      await restore.release();
      await waitFor(() => { expect(getMockStorageManager().getPrompts).toHaveBeenCalled(); });
      expect(continueButton).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });
  });

  describe('AC2: an Undo whose read of the Prompts fails leaves the keyboard on Try again', () => {
    it.each(['Categories', 'Library'] as const)('from %s: Error Loading Data, Try again with the keyboard in the commit that shows it', async (section) => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: section }));
      const restore = nextRestore({ failNextRead: true });

      await pressUndo(user, undo, keyboard);
      await restore.release();

      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    it('from Categories, then Try again pressed and the read working: Try again\'s own landing, the Categories tab, and the Category\'s row never has the keyboard on the way', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      const restore = nextRestore({ failNextRead: true });
      await pressUndo(user, undo, keyboard);
      await restore.release();
      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
      const focused: EventTarget[] = [];
      const note = (event: FocusEvent): void => { if (event.target) { focused.push(event.target); } };
      document.addEventListener('focusin', note);

      try {
        await user.keyboard('{Enter}');

        const row = await screen.findByRole('button', { name: 'Edit category Work' });
        await waitFor(() => { expect(screen.getByRole('tab', { name: 'Categories' })).toHaveFocus(); });
        expect(focused).not.toContain(row);
      } finally {
        document.removeEventListener('focusin', note);
      }
      expectNeverOnTheDocument(keyboard);
    });

    it('clicked over Writing\'s Category sheet: Error Loading Data takes the sheet\'s place, Try again with the keyboard in the commit that shows it', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('button', { name: 'Edit category Writing' }));
      const name = within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('textbox', { name: 'Category name' });
      await waitFor(() => { expect(name).toHaveFocus(); });
      const restore = nextRestore({ failNextRead: true });

      await clickUndo(user, undo, keyboard);
      await restore.release();

      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    it('pressed on Error Loading Data, its read refused again: Try again keeps the keyboard', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      await user.click(await screen.findByRole('tab', { name: 'Categories' }));
      await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
      const storageManager = getMockStorageManager();
      const deleteCategory = (Object.getPrototypeOf(storageManager) as StorageManager).deleteCategory;
      vi.mocked(storageManager.deleteCategory).mockImplementationOnce(async (id: string) => {
        const deleted = await deleteCategory.call(storageManager, id);
        storageManager.getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
        return deleted;
      });
      await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      const undo = within(await screen.findByTestId('toast')).getByRole('button', { name: 'Undo' });
      const restore = nextRestore({ failNextRead: true });

      await pressUndo(user, undo, keyboard);
      await restore.release();

      await waitFor(() => { expect(getMockStorageManager().restoreCategory).toHaveBeenCalled(); });
      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      await waitFor(() => { expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus(); });
      expectNeverOnTheDocument(keyboard);
    });
  });
});
