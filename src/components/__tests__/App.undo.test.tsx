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
 * An Undo that merges the deleted Category into the Category holding its name (My-Prompt-Manager-yqhd):
 * the row of the Category restoreCategory resolves to, and the landing ends there.
 *
 * AC2: an Undo whose read of the Prompts fails shows Error Loading Data with the keyboard on Try again.
 *
 * Escape on Undo (My-Prompt-Manager-3k82) closes the Notification and brings nothing back: the keyboard
 * lands where a pressed Undo's does, in the commit that removes Undo, and waits for no row. An Escape held
 * there does not reach the landing. Two races of a pressed Undo (My-Prompt-Manager-b9y9): Undo pressed
 * while the editor saves, the save working or failing; Undo pressed while a starter Category is created,
 * the starter arriving before the Category that comes back.
 *
 * Escape in a dialog under the Notification (My-Prompt-Manager-lvsq): a Category sheet, busy or not, and
 * the editor's confirmations keep it, and the Notification keeps its Undo; the next Escape closes it. So do
 * the empty search field and a custom site's ⋯ menu (My-Prompt-Manager-rwsc).
 * Held in the editor or in a filled search field, which keep it too, its repeats reach nothing until it is
 * let go, and the Notification keeps its Undo (My-Prompt-Manager-yvip).
 *
 * StorageManager is the real one over the test storage. Each test reads the keyboard at every commit
 * from the press of Undo (keyboardAtCommits): none ends with it on the document.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { RETRY_FAILURE_HOLD_MS } from '../../constants/ui';
import { SITE_SETTINGS_KEY } from '../../services/siteSettings';
import type { StorageManager } from '../../services/storage';
import { getMockPromptManager, getMockStorageManager } from '../../test/mocks';
import { type KeyboardAtCommits, keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { MOTION } from '../../theme/motion';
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

/** A Category deleted from its sheet, in Categories, as stored; resolves to the Undo of the Notification that says so */
const deleteFromItsSheet = async (user: User, name: string): Promise<HTMLElement> => {
  await user.click(await screen.findByRole('button', { name: `Edit category ${name}` }));
  await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
  const notification = await screen.findByTestId('toast');
  expect(notification).toHaveTextContent('Category deleted');
  return within(notification).getByRole('button', { name: 'Undo' });
};

/** Work deleted from its Category sheet, as stored; resolves to the Undo of the Notification that says so */
const deleteWork = async (user: User): Promise<HTMLElement> => {
  await user.click(await screen.findByRole('tab', { name: 'Categories' }));
  return deleteFromItsSheet(user, 'Work');
};

/**
 * The Undo of the Notification once the editor is open: the Notification has moved into the room the
 * editor makes for it under its bar, off Cancel, the heading and Save (My-Prompt-Manager-apyz), a new
 * pill and a new Undo there
 */
const undoInTheEditor = (): HTMLElement => {
  const room = screen.getByTestId('editor-notification');
  expect(within(room).getByTestId('toast')).toHaveTextContent('Category deleted');
  return within(room).getByRole('button', { name: 'Undo' });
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

/**
 * Undo pressed from the keyboard: Enter on it, the keyboard read at every commit from there. Undo is the
 * one on screen and has the keyboard as the key goes down: an Undo the screen has replaced (a pill that
 * moved into the editor's room, My-Prompt-Manager-apyz) takes no focus, and the key would press nothing
 */
const pressUndo = async (user: User, undo: HTMLElement, keyboard: KeyboardAtCommits): Promise<void> => {
  act(() => { undo.focus(); });
  expect(undo).toBeInTheDocument();
  expect(undo).toHaveFocus();
  keyboard.start();
  await user.keyboard('{Enter}');
  expect(undo).not.toBeInTheDocument();
};

/**
 * Undo clicked, as above a Category sheet or the storage warning, which keep Tab inside: the press
 * gives Undo the keyboard, as in Chrome; read at every commit from there. Undo is the one on screen, and
 * the press gave it the keyboard before it left
 */
const clickUndo = async (user: User, undo: HTMLElement, keyboard: KeyboardAtCommits): Promise<void> => {
  expect(undo).toBeInTheDocument();
  let focused = false;
  undo.addEventListener('focus', () => { focused = true; }, { once: true });
  keyboard.start();
  await user.click(undo);
  expect(focused, 'the press gave Undo the keyboard').toBe(true);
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

/**
 * The page's timers on the test's clock, which moves only as the test says: a timer such as the Category
 * sheet's exit fires when the test lets it, whatever the load. setTimeout alone is faked, as an awaited act
 * settles the store's promises, which a fake queueMicrotask would hold (CategoryManager.test.tsx). Testing
 * Library's waits wait on setTimeout too: they find that clock through a `jest` that moves it, which a
 * wait's final drain moves by 0 and each of its polls by 1 ms instead of its 50, so a wait takes nothing
 * from a 280 ms exit, and a wait that fails still ends, after 1,000 polls. releaseTheClock, in a finally,
 * gives the machine's clock back
 */
const holdTheClock = (): void => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  Object.assign(globalThis, { jest: { advanceTimersByTime: (ms: number) => { vi.advanceTimersByTime(Math.min(ms, 1)); } } });
};
const releaseTheClock = (): void => {
  delete (globalThis as { jest?: unknown }).jest;
  vi.useRealTimers();
};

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

    // My-Prompt-Manager-xhtx, by the way left to it since My-Prompt-Manager-y1k1, where a Prompt deleted
    // from the editor takes its Category's pill away as the editor closes: the read of the Undo takes the
    // deleted Category's Prompts back out of the Default Category, whose pill, active, has the keyboard
    it('in the Library on Uncategorized, which holds only the Prompts of the deleted Category: Uncategorized\'s pill in the commit that removes Undo; the Prompts gone back, that pill leaves and All takes the keyboard in the commit that removes it', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      const undo = await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      const libraryFilter = (): HTMLElement => screen.getByRole('radiogroup', { name: 'Library filter' });
      const uncategorizedPill = (): HTMLElement | null => within(libraryFilter()).queryByRole('radio', { name: 'Uncategorized' });
      await waitFor(() => { expect(uncategorizedPill()).toBeInTheDocument(); });
      await user.click(uncategorizedPill() as HTMLElement);
      expect(uncategorizedPill()).toBeChecked();
      expect(screen.getByRole('button', { name: 'Edit Draft email' })).toBeInTheDocument();
      const restore = nextRestore();

      await pressUndo(user, undo, keyboard);

      expect(uncategorizedPill()).toHaveFocus();

      await restore.release();

      await waitFor(() => { expect(uncategorizedPill()).not.toBeInTheDocument(); });
      const all = within(libraryFilter()).getByRole('radio', { name: 'All' });
      expect(all).toBeChecked();
      expect(all).toHaveFocus();
      expect(within(libraryFilter()).getByRole('radio', { name: 'Work' })).toBeInTheDocument();
      expectNeverOnTheDocument(keyboard);
      expect(keyboard.onDisabled()).toEqual([]);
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
      await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      await user.click(await screen.findByRole('button', { name: 'Edit Summarize' }));
      const content = await screen.findByLabelText('Content');
      const undo = undoInTheEditor();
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
      await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      await user.click(await screen.findByRole('button', { name: 'Add new prompt' }));
      const title = await screen.findByLabelText('Title');
      const undo = undoInTheEditor();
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
      await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      await user.click(await screen.findByRole('button', { name: 'Edit Summarize' }));
      const content = await screen.findByLabelText('Content');
      const undo = undoInTheEditor();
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

    // My-Prompt-Manager-4qxy: the storage warning of a starter refused for a full storage, its way back the
    // starter; Work, back from the Undo, replaces the empty Categories and the starter with them. The warning
    // keeps the keyboard while it is open, and "Add category" takes it in the commit that removes the warning,
    // as the warning finds the starter gone. Whether or not the sheet Work was deleted from has left yet.
    // Still leaving: its exit runs on the test's clock from before the deletion, and the sheet stays in the
    // document, inert, until the test lets it go, after the warning has closed. On the machine's clock, a
    // worker held 280 ms would let it leave during the warning, Undo and the restore (My-Prompt-Manager-3ls6)
    const closeWithContinue = async (user: User, warning: HTMLElement): Promise<void> => {
      await user.click(within(warning).getByRole('button', { name: 'Continue' }));
    };
    const closeWithEscape = async (user: User): Promise<void> => { await user.keyboard('{Escape}'); };
    it.each([
      ['Continue', 'has left', closeWithContinue],
      ['Escape', 'has left', closeWithEscape],
      ['Continue', 'is still leaving', closeWithContinue]
    ] as const)('over the storage warning of a starter refused from the empty Categories: Continue keeps the keyboard as Work comes back behind; the warning closed (%s), "Add category" has it (the sheet Work was deleted from %s)', async (_closedBy, sheetLeft, close) => {
      const holdTheExit = sheetLeft === 'is still leaving';
      await seed({ prompts: [], categories: [uncategorized, work] });
      // user-event's own waits run on the test's clock, which it moves by their delay, 0
      const user = userEvent.setup(holdTheExit ? { advanceTimers: (ms) => { vi.advanceTimersByTime(ms); } } : {});
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      if (holdTheExit) {
        holdTheClock();
      }
      try {
        const undo = await deleteWork(user);
        // The sheet Work was deleted from, while it leaves; none once it has left
        const leavingSheet = holdTheExit ? screen.getByRole('dialog', { name: 'Edit category' }) : null;
        if (!holdTheExit) {
          await waitForSheetToLeave();
        }
        const quotaError: AppError = { type: 'STORAGE_QUOTA_EXCEEDED', message: 'Quota reached' };
        vi.mocked(getMockStorageManager().saveCategory).mockRejectedValueOnce(quotaError);
        const starter = screen.getByRole('button', { name: 'Create category Writing' });
        act(() => { starter.focus(); });
        await user.keyboard('{Enter}');
        const warning = await screen.findByRole('dialog', { name: 'Storage Limit Reached' });
        const continueButton = within(warning).getByRole('button', { name: 'Continue' });
        await waitFor(() => { expect(continueButton).toHaveFocus(); });
        const restore = nextRestore();

        await clickUndo(user, undo, keyboard);
        expect(continueButton).toHaveFocus();
        await restore.release();

        expect(await screen.findByRole('button', { name: 'Edit category Work' })).toBeInTheDocument();
        expect(starter).not.toBeInTheDocument();
        // The passive effects of that commit have run, 50 ms later
        await act(async () => {
          if (holdTheExit) {
            await vi.advanceTimersByTimeAsync(50);
          } else {
            await new Promise((done) => { setTimeout(done, 50); });
          }
        });
        expect(continueButton).toHaveFocus();

        await close(user, warning);

        await waitFor(() => { expect(warning).not.toBeInTheDocument(); });
        expect(screen.getByRole('button', { name: 'Add category' })).toHaveFocus();
        expectNeverOnTheDocument(keyboard);
        // Still leaving as the warning closed, then gone, the keyboard kept on "Add category"
        expect(screen.queryByRole('dialog', { name: 'Edit category' })).toBe(leavingSheet);
        if (holdTheExit) {
          act(() => { vi.advanceTimersByTime(MOTION.categorySheetOut); });
        }
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Add category' })).toHaveFocus();
      } finally {
        releaseTheClock();
      }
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

// My-Prompt-Manager-yqhd. Since My-Prompt-Manager-7aim the Undo can merge the deleted Category into the
// Category that held its name at the deletion, where only cleaning made the names meet, and resolve to that
// one: the deleted Category's row never comes back, so the keyboard waiting for it goes to the row of the
// Category restoreCategory resolves to, and the landing ends there
describe('App: the keyboard after an Undo that merges the deleted Category into the Category holding its name (My-Prompt-Manager-yqhd)', () => {
  // Drafts and a zero-width space, which a hand edit can leave, beside drafts: cleaned, the names meet
  const drafts: Category = { id: 'drafts', name: 'drafts', color: '#0F766E' };
  const draftsToClean: Category = { id: 'drafts-to-clean', name: 'Drafts\u{200B}', color: '#2563EB' };
  const MERGE_LIBRARY = {
    prompts: [prompt('p1', 'Outline', draftsToClean.name), prompt('p2', 'Summarize', 'Writing'), prompt('p3', 'Notes', 'drafts')],
    categories: [uncategorized, drafts, draftsToClean, writing]
  };

  /** What the mocked restoreCategory resolved to, the nth time it was called */
  const restoreResult = (call = 0): Promise<Category> =>
    vi.mocked(getMockStorageManager().restoreCategory).mock.results[call]?.value as Promise<Category>;

  /** The Prompts the Undo moves back, written, and read by the Library again */
  const storedCategoryOf = async (id: string): Promise<string | undefined> => {
    const { prompts } = await chrome.storage.local.get('prompts') as { prompts: Prompt[] };
    return prompts.find(stored => stored.id === id)?.category;
  };

  beforeEach(() => {
    window.location.search = '';
  });

  it('AC1: the list of Categories has the keyboard while the Prompts go back, then the row of drafts, the Category restoreCategory resolves to, in the commit that shows it', async () => {
    await seed(MERGE_LIBRARY);
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    await user.click(await screen.findByRole('tab', { name: 'Categories' }));
    const undo = await deleteFromItsSheet(user, draftsToClean.name);
    const restore = nextRestore();

    await pressUndo(user, undo, keyboard);

    expect(screen.getByRole('region', { name: 'Your Categories' })).toHaveFocus();

    await restore.release();

    await expect(restoreResult()).resolves.toEqual(drafts);
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Edit category drafts' })).toHaveFocus(); });
    expect(screen.queryByRole('button', { name: `Edit category ${draftsToClean.name}` })).not.toBeInTheDocument();
    expect(await storedCategoryOf('p1')).toBe('drafts');
    expectNeverOnTheDocument(keyboard);
  });

  it('AC2: beside a namesake the Undo leaves as it was (Work beside work), the Category comes back as it was, and its own row takes the keyboard, not its namesake\'s', async () => {
    const lowercaseWork: Category = { id: 'work-lowercase', name: 'work', color: '#0F766E' };
    await seed({ categories: [uncategorized, work, lowercaseWork, writing] });
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const undo = await deleteWork(user);
    const restore = nextRestore();

    await pressUndo(user, undo, keyboard);

    expect(screen.getByRole('region', { name: 'Your Categories' })).toHaveFocus();

    await restore.release();

    await expect(restoreResult()).resolves.toEqual(work);
    const row = await screen.findByRole('button', { name: 'Edit category Work' });
    await waitFor(() => { expect(row).toHaveFocus(); });
    expect(screen.getByRole('button', { name: 'Edit category work' })).not.toHaveFocus();
    expectNeverOnTheDocument(keyboard);
  });

  // A landing left waiting would keep the list as the place the keyboard waited, so the next Undo's
  // keyboard would find no list to wait on and stay on the document until its row came back
  it('AC4: the landing ends on the merge: the next Undo, of Writing, has the list of Categories then Writing\'s row take the keyboard, never on the document', async () => {
    await seed(MERGE_LIBRARY);
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    await user.click(await screen.findByRole('tab', { name: 'Categories' }));
    const merging = await deleteFromItsSheet(user, draftsToClean.name);
    act(() => { merging.focus(); });
    await user.keyboard('{Enter}');
    await act(async () => { await restoreResult(); });
    await waitFor(async () => { expect(await storedCategoryOf('p1')).toBe('drafts'); });
    // The read of the Prompts that follows the Undo, drawn
    await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });

    const undo = await deleteFromItsSheet(user, 'Writing');
    const restore = nextRestore();
    await pressUndo(user, undo, keyboard);

    expect(screen.getByRole('region', { name: 'Your Categories' })).toHaveFocus();

    await restore.release();

    const row = await screen.findByRole('button', { name: 'Edit category Writing' });
    await waitFor(() => { expect(row).toHaveFocus(); });
    expectNeverOnTheDocument(keyboard);
  });

  it('AC4: a landing that the Section\'s change ended while the Prompts go back stays ended: the merge does not start it again, and the Library tab keeps the keyboard', async () => {
    await seed(MERGE_LIBRARY);
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    await user.click(await screen.findByRole('tab', { name: 'Categories' }));
    const undo = await deleteFromItsSheet(user, draftsToClean.name);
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
    await expect(restoreResult()).resolves.toEqual(drafts);
    await waitFor(async () => { expect(await storedCategoryOf('p1')).toBe('drafts'); });
    // The read of the Prompts that follows the Undo, drawn
    await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
    expect(libraryTab).toHaveFocus();
    expectNeverOnTheDocument(keyboard);
  });

  // Uncategorized and a zero-width space holds its name, cleaned, with the Default Category: the Undo merges
  // into the Default Category (Admission reserves no name), whose row takes no keyboard (it is neither
  // renamed, recolored nor deleted), and the empty Categories show no row. The landing ends where the
  // keyboard waited. Chrome cannot focus the Default Category's row, a div with no tabIndex, where
  // happy-dom can: each test names the control that has the keyboard, and the e2e tests of
  // tests/e2e/library/category-undo-keyboard.spec.ts read it in Chrome
  describe('into the Default Category', () => {
    const defaultToClean: Category = { id: 'default-to-clean', name: `${DEFAULT_CATEGORY}\u{200B}`, color: '#2563EB' };
    const INTO_DEFAULT = {
      prompts: [prompt('p1', 'Outline', defaultToClean.name), prompt('p2', 'Draft email', 'Work')],
      categories: [uncategorized, defaultToClean, work]
    };

    it('beside Work: the list of Categories keeps the keyboard as the Prompts go into Uncategorized; the landing ends there, so the next Undo, of Work, waits on "Create a category", then Work\'s row', async () => {
      await seed(INTO_DEFAULT);
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      await user.click(await screen.findByRole('tab', { name: 'Categories' }));
      const merging = await deleteFromItsSheet(user, defaultToClean.name);
      const restore = nextRestore();
      await pressUndo(user, merging, keyboard);
      const list = screen.getByRole('region', { name: 'Your Categories' });
      expect(list).toHaveFocus();

      await restore.release();

      await expect(restoreResult()).resolves.toEqual(uncategorized);
      await waitFor(async () => { expect(await storedCategoryOf('p1')).toBe(DEFAULT_CATEGORY); });
      // The read of the Prompts that follows the Undo, drawn
      await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
      expect(list).toHaveFocus();

      const undo = await deleteFromItsSheet(user, 'Work');
      const next = nextRestore();
      await pressUndo(user, undo, keyboard);

      expect(screen.getByRole('button', { name: 'Create a category' })).toHaveFocus();

      await next.release();

      const row = await screen.findByRole('button', { name: 'Edit category Work' });
      await waitFor(() => { expect(row).toHaveFocus(); });
      expectNeverOnTheDocument(keyboard);
    });

    it('over Error Loading Data (the read after the deletion refused): Try again in the commit that removes Undo; the read the Undo starts takes the screen away, and the list of Categories has the keyboard as they show', async () => {
      await seed(INTO_DEFAULT);
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      await user.click(await screen.findByRole('tab', { name: 'Categories' }));
      await user.click(await screen.findByRole('button', { name: `Edit category ${defaultToClean.name}` }));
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

      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();

      await restore.release();

      await expect(restoreResult()).resolves.toEqual(uncategorized);
      await waitFor(() => { expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument(); });
      await waitFor(() => { expect(screen.getByRole('region', { name: 'Your Categories' })).toHaveFocus(); });
      expectNeverOnTheDocument(keyboard);
    });

    it('from the empty Categories: "Create a category" keeps the keyboard as the Prompts go into Uncategorized; the landing ends there, so a starter pressed then gives it to "Add category"', async () => {
      await seed({ prompts: [prompt('p1', 'Outline', defaultToClean.name)], categories: [uncategorized, defaultToClean] });
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderApp(keyboard);
      await user.click(await screen.findByRole('tab', { name: 'Categories' }));
      const undo = await deleteFromItsSheet(user, defaultToClean.name);
      const restore = nextRestore();
      await pressUndo(user, undo, keyboard);
      const create = screen.getByRole('button', { name: 'Create a category' });
      expect(create).toHaveFocus();

      await restore.release();

      await expect(restoreResult()).resolves.toEqual(uncategorized);
      await waitFor(async () => { expect(await storedCategoryOf('p1')).toBe(DEFAULT_CATEGORY); });
      // The read of the Prompts that follows the Undo, drawn
      await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
      expect(create).toHaveFocus();
      expectNeverOnTheDocument(keyboard);

      act(() => { screen.getByRole('button', { name: 'Create category Work' }).focus(); });
      await user.keyboard('{Enter}');

      expect(await screen.findByRole('button', { name: 'Edit category Work' })).toBeInTheDocument();
      // As waitForSheetToLeave: the starter's Category drawn as created, then the passive effect that gives
      // "Add category" the keyboard, within 3 s under load
      await waitFor(() => { expect(screen.getByRole('button', { name: 'Add category' })).toHaveFocus(); }, { timeout: 3000 });
    });
  });
});

/** Escape pressed while Undo has the keyboard, the keyboard read at every commit from there; as pressUndo, Undo the one on screen */
const escapeOnUndo = async (user: User, undo: HTMLElement, keyboard: KeyboardAtCommits): Promise<void> => {
  act(() => { undo.focus(); });
  expect(undo).toBeInTheDocument();
  expect(undo).toHaveFocus();
  keyboard.start();
  await user.keyboard('{Escape}');
  expect(undo).not.toBeInTheDocument();
};

// My-Prompt-Manager-3k82: Escape on Undo closes the Notification, Undo with it, and brings nothing back. The
// keyboard Undo had lands where a pressed Undo's lands, in the commit that removes Undo, and ends there: no
// row comes back to wait for
describe('App: the keyboard after Escape on Undo (My-Prompt-Manager-3k82)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  it('in Categories: the list of Categories, in the commit that removes Undo; Work stays deleted', async () => {
    await seed();
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const undo = await deleteWork(user);

    await escapeOnUndo(user, undo, keyboard);

    expect(screen.getByRole('region', { name: 'Your Categories' })).toHaveFocus();
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(getMockStorageManager().restoreCategory).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Edit category Work' })).not.toBeInTheDocument();
    expectNeverOnTheDocument(keyboard);
  });

  it('in Categories with no other Category of the user\'s: "Create a category"', async () => {
    await seed({ prompts: [], categories: [uncategorized, work] });
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const undo = await deleteWork(user);

    await escapeOnUndo(user, undo, keyboard);

    expect(screen.getByRole('button', { name: 'Create a category' })).toHaveFocus();
    expectNeverOnTheDocument(keyboard);
  });

  it('in the Library: its active Library filter\'s pill, All', async () => {
    await seed();
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const undo = await deleteWork(user);
    await user.click(screen.getByRole('tab', { name: 'Library' }));
    await waitFor(() => { expect(screen.queryByRole('radio', { name: 'Work' })).not.toBeInTheDocument(); });

    await escapeOnUndo(user, undo, keyboard);

    expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus();
    expectNeverOnTheDocument(keyboard);
  });

  it('in the Library with no Prompt: "Write your first prompt"', async () => {
    await seed({ prompts: [] });
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const undo = await deleteWork(user);
    await user.click(screen.getByRole('tab', { name: 'Library' }));
    const empty = await screen.findByTestId('library-empty');

    await escapeOnUndo(user, undo, keyboard);

    expect(within(empty).getByRole('button', { name: /write your first prompt/i })).toHaveFocus();
    expectNeverOnTheDocument(keyboard);
  });

  it.each(['Analytics', 'Settings'] as const)('in %s: the Section\'s tab', async (section) => {
    await seed();
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const undo = await deleteWork(user);
    await user.click(screen.getByRole('tab', { name: section }));

    await escapeOnUndo(user, undo, keyboard);

    const tab = screen.getByRole('tab', { name: section });
    expect(tab).toHaveFocus();
    expect(tab).toHaveAttribute('aria-selected', 'true');
    expectNeverOnTheDocument(keyboard);
  });

  it('on Error Loading Data (the read after the deletion refused): Try again', async () => {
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

    await escapeOnUndo(user, undo, keyboard);

    expect(screen.getByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
    expectNeverOnTheDocument(keyboard);
  });

  it('in the editor, a change typed: the editor\'s control that had the keyboard before Undo; an Escape held there asks nothing and closes nothing', async () => {
    await seed();
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    await deleteWork(user);
    await user.click(screen.getByRole('tab', { name: 'Library' }));
    await user.click(await screen.findByRole('button', { name: 'Edit Summarize' }));
    const content = await screen.findByLabelText('Content');
    await user.type(content, ' more');
    const undo = undoInTheEditor();
    act(() => { undo.focus(); });
    keyboard.start();
    // Any dialog that shows from here, even one a later repeat closes again
    let dialogShown = false;
    const noteDialogs = (records: MutationRecord[]): void => {
      if (records.some(record => [...record.addedNodes].some(node => node instanceof Element && (node.matches('[role="dialog"]') || node.querySelector('[role="dialog"]') !== null)))) {
        dialogShown = true;
      }
    };
    const watch = new MutationObserver(noteDialogs);
    watch.observe(document.body, { childList: true, subtree: true });

    // Escape down on Undo, then one repeat, then let go: a second repeat would press Escape on the
    // "Discard changes?" a first one opened, and close it again
    try {
      await user.keyboard('{Escape>2/}');
    } finally {
      noteDialogs(watch.takeRecords());
      watch.disconnect();
    }

    expect(undo).not.toBeInTheDocument();
    expect(dialogShown).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Discard changes?' })).not.toBeInTheDocument();
    expect(content).toHaveFocus();
    expect(screen.getByTestId('editor-sheet')).toBeInTheDocument();
    expect(content).toHaveValue('Content of Summarize more');
    expectNeverOnTheDocument(keyboard);

    // The next Escape is the editor's own
    await user.keyboard('{Escape}');

    expect(await screen.findByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
  });

  // A Category sheet busy saving ignores Escape and stays open (CategorySheet's dismiss), the Section behind
  // it inert. The keyboard reaches Undo above it with a press of the pointer let go off Undo, which gives
  // Undo the keyboard and presses nothing
  it('over a Category sheet busy saving, which Escape does not close: back into the sheet, on its control that had the keyboard', async () => {
    await seed();
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const undo = await deleteWork(user);
    await user.click(screen.getByRole('button', { name: 'Edit category Writing' }));
    const sheet = screen.getByRole('dialog', { name: 'Edit category' });
    const name = within(sheet).getByRole('textbox', { name: 'Category name' });
    await waitFor(() => { expect(name).toHaveFocus(); });
    await user.keyboard(' 2');
    // The save held: Enter in the name, "Saving..."
    const storageManager = getMockStorageManager();
    const updateCategory = (Object.getPrototypeOf(storageManager) as StorageManager).updateCategory;
    let release: () => void = () => undefined;
    vi.mocked(storageManager.updateCategory).mockImplementationOnce((id: string, updates: Partial<Omit<Category, 'id'>>) => new Promise<Category>((resolve, reject) => {
      release = () => { updateCategory.call(storageManager, id, updates).then(resolve, reject); };
    }));
    await user.keyboard('{Enter}');
    expect(await within(sheet).findByRole('button', { name: /saving/i })).toBeInTheDocument();
    expect(name).toHaveFocus();
    act(() => { undo.focus(); });
    keyboard.start();

    await user.keyboard('{Escape}');

    expect(undo).not.toBeInTheDocument();
    expect(sheet).toBeInTheDocument();
    expect(name).toHaveFocus();
    expectNeverOnTheDocument(keyboard);
    expect(keyboard.onInert()).toEqual([]);

    // The save ends: the sheet closes, and its own way back gives the keyboard to the row that opened it
    await act(async () => { release(); });
    await waitForSheetToLeave();
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Edit category Writing 2' })).toHaveFocus(); });
  });

  it('with the keyboard elsewhere (Writing\'s row): Escape closes the Notification and moves nothing', async () => {
    await seed();
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const undo = await deleteWork(user);
    const row = screen.getByRole('button', { name: 'Edit category Writing' });
    act(() => { row.focus(); });
    keyboard.start();

    await user.keyboard('{Escape}');

    expect(undo).not.toBeInTheDocument();
    expect(row).toHaveFocus();
    expectNeverOnTheDocument(keyboard);
  });
});

/**
 * The next Category created, as the store does it, held until the test lets it go: a starter's creation,
 * from the empty Categories
 */
const nextCreate = (): { release: () => Promise<void> } => {
  const storageManager = getMockStorageManager();
  const save = (Object.getPrototypeOf(storageManager) as StorageManager).saveCategory;
  let release: () => void = () => undefined;
  vi.mocked(storageManager.saveCategory).mockImplementationOnce((category: Omit<Category, 'id'>) => new Promise<Category>((resolve, reject) => {
    release = () => { save.call(storageManager, category).then(resolve, reject); };
  }));
  return { release: async () => { await act(async () => { release(); }); } };
};

// My-Prompt-Manager-b9y9: two races CodeRabbit found on PR #694, Undo pressed while something else runs
describe('App: Undo pressed while something else runs (My-Prompt-Manager-b9y9)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  // Part 1. On #694's code Save was disabled while the editor saved: Undo's landing, the control that had
  // the keyboard before Undo, could not take it. Since My-Prompt-Manager-9lfg Save is aria-disabled and the
  // fields read-only while saving, so it can
  describe('the editor saving', () => {
    for (const outcome of ['works', 'fails'] as const) {
      it(`the save ${outcome}: Save, which had the keyboard before Undo, has it again in the commit that removes Undo and keeps it, never on the document`, async () => {
        await seed();
        const user = userEvent.setup();
        const keyboard = keyboardAtCommits();
        await renderApp(keyboard);
        await deleteWork(user);

        // The editor on Summarize, a change, Enter on Save: the save held
        await user.click(screen.getByRole('tab', { name: 'Library' }));
        await user.click(await screen.findByRole('button', { name: 'Edit Summarize' }));
        await user.type(await screen.findByLabelText('Content'), ' more');
        const undo = undoInTheEditor();
        let settle: () => void = () => undefined;
        let refuse: () => void = () => undefined;
        vi.mocked(getMockPromptManager().updatePrompt).mockImplementationOnce(() => new Promise<Prompt>((resolve, reject) => {
          settle = () => { resolve({ ...prompt('p2', 'Summarize', 'Writing'), content: 'Content of Summarize more' }); };
          refuse = () => { reject(new Error('Storage unavailable')); };
        }));
        const save = screen.getByRole('button', { name: 'Save' });
        act(() => { save.focus(); });
        await user.keyboard('{Enter}');
        expect(await screen.findByRole('button', { name: 'Saving…' })).toBe(save);
        expect(save).toHaveFocus();
        const restore = nextRestore();

        // Undo pressed from the keyboard while the save runs
        await pressUndo(user, undo, keyboard);

        expect(save).toHaveFocus();

        await restore.release();
        await act(async () => { (outcome === 'works' ? settle : refuse)(); });

        if (outcome === 'fails') {
          // The failure shows once its hold has passed, Save idle again
          await act(async () => { await new Promise((done) => { setTimeout(done, RETRY_FAILURE_HOLD_MS + 50); }); });
          await waitFor(() => { expect(screen.getByRole('alert')).toHaveTextContent('Storage unavailable'); });
          expect(save).toHaveAccessibleName('Save');
        } else {
          await waitFor(() => { expect(save).toHaveAccessibleName('Saved'); });
        }
        expect(save).toHaveFocus();
        expectNeverOnTheDocument(keyboard);
      });
    }
  });

  // Part 2. Work, the user's only Category, deleted; the Writing starter tapped, its creation held; Undo
  // pressed. Writing arrives first: the empty Categories leave, and "Create a category", where the keyboard
  // waited, with them
  it('a starter Category created meanwhile, arriving first: the list of Categories takes the keyboard as it shows, "Add category" leaves it there, and Work\'s row takes it as Work comes back', async () => {
    await seed({ prompts: [prompt('p1', 'Draft email', 'Work')], categories: [uncategorized, work] });
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const undo = await deleteWork(user);
    const create = nextCreate();
    await user.click(screen.getByRole('button', { name: 'Create category Writing' }));
    expect(screen.getByRole('button', { name: 'Creating category Writing...' })).toBeInTheDocument();
    const restore = nextRestore();

    await pressUndo(user, undo, keyboard);

    expect(screen.getByRole('button', { name: 'Create a category' })).toHaveFocus();

    await create.release();

    expect(await screen.findByRole('button', { name: 'Edit category Writing' })).toBeInTheDocument();
    const list = screen.getByRole('region', { name: 'Your Categories' });
    expect(list).toHaveFocus();
    // The passive effects of that commit have run, the one that gives "Add category" the keyboard after
    // the first Category of the user is created among them
    await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
    expect(list).toHaveFocus();

    await restore.release();

    const row = await screen.findByRole('button', { name: 'Edit category Work' });
    await waitFor(() => { expect(row).toHaveFocus(); });
    await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
    expect(row).toHaveFocus();
    expectNeverOnTheDocument(keyboard);
  });

  // The user moved the keyboard off "Create a category", where it waited, to the Writing starter, and
  // pressed it: the keyboard is no longer the Undo's. Writing arrives first and takes the starter away, as
  // any first Category of the user's does, and "Add category" takes the keyboard; the list does not take
  // it back, nor Work's row as Work comes back
  it('the keyboard moved by the user to a starter, pressed, its Category arriving first: "Add category" takes it as for any first Category, and neither the list nor Work\'s row takes it back', async () => {
    await seed({ prompts: [prompt('p1', 'Draft email', 'Work')], categories: [uncategorized, work] });
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderApp(keyboard);
    const undo = await deleteWork(user);
    const restore = nextRestore();
    await pressUndo(user, undo, keyboard);
    expect(screen.getByRole('button', { name: 'Create a category' })).toHaveFocus();

    // Tab, past the Work starter, to the Writing starter, then Enter on it: its creation held
    const create = nextCreate();
    await user.tab();
    await user.tab();
    const starter = screen.getByRole('button', { name: 'Create category Writing' });
    expect(starter).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(starter).toHaveAccessibleName('Creating category Writing...');

    await create.release();

    expect(await screen.findByRole('button', { name: 'Edit category Writing' })).toBeInTheDocument();
    const add = screen.getByRole('button', { name: 'Add category' });
    // "Add category" takes it in a passive effect, the known case of the first Category of the user's
    await waitFor(() => { expect(add).toHaveFocus(); }, { timeout: 3000 });

    await restore.release();

    const row = await screen.findByRole('button', { name: 'Edit category Work' });
    await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
    expect(row).not.toHaveFocus();
    expect(add).toHaveFocus();
  });
});

// My-Prompt-Manager-apyz, review round 1: the Notification is in the editor's room under its bar, inside
// the editor, so Cmd/Ctrl+S pressed on Undo is the editor's: it saves as a press of Save does. Save takes
// the keyboard with the press, as from "This looks familiar" (My-Prompt-Manager-l5g8). Refused for a full
// storage, the save opens the storage warning, which the Notification shows above, out of the room: the
// Undo that had the keyboard is gone, and the warning, as it closes, gives the keyboard back to Save
describe('App: Cmd/Ctrl+S on Undo in the editor, the storage full (My-Prompt-Manager-apyz)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  it.each([
    ['Continue', async (user: User, warning: HTMLElement): Promise<void> => { await user.click(within(warning).getByRole('button', { name: 'Continue' })); }],
    ['Escape', async (user: User): Promise<void> => { await user.keyboard('{Escape}'); }]
  ] as const)('Save takes the keyboard with the press, and gets it back as the storage warning closes (%s), never the document', async (_closedBy, close) => {
    await seed();
    const user = userEvent.setup();
    await renderApp(keyboardAtCommits());
    await deleteWork(user);
    await user.click(screen.getByRole('tab', { name: 'Library' }));
    await user.click(await screen.findByRole('button', { name: 'Edit Summarize' }));
    await user.type(await screen.findByLabelText('Content'), ' more');
    const quotaError: AppError = { type: 'STORAGE_QUOTA_EXCEEDED', message: 'Quota reached' };
    vi.mocked(getMockPromptManager().updatePrompt).mockRejectedValueOnce(quotaError);
    // Tab from Save to Undo, right after it in the room under the bar
    const save = screen.getByRole('button', { name: 'Save' });
    act(() => { save.focus(); });
    await user.tab();
    const undo = undoInTheEditor();
    expect(undo).toHaveFocus();

    await user.keyboard('{Meta>}s{/Meta}');

    const warning = await screen.findByRole('dialog', { name: 'Storage Limit Reached' });
    await waitFor(() => { expect(within(warning).getByRole('button', { name: 'Continue' })).toHaveFocus(); });
    // The Notification shows above the warning, out of the room: that Undo is gone
    expect(undo).not.toBeInTheDocument();

    await close(user, warning);

    await waitFor(() => { expect(screen.queryByRole('dialog', { name: 'Storage Limit Reached' })).not.toBeInTheDocument(); });
    expect(save).toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    expect(save).toHaveFocus();
  });
});

// My-Prompt-Manager-lvsq: one Escape, one layer. The Notification of a deleted Category shows above a Category
// sheet and the confirmations, and closes on an Escape that reaches the window (ToastContainer): an Escape in
// the dialog closed the dialog and the Notification together, and the Undo of the deletion was lost. The dialog
// keeps an Escape from inside it (useModalFocus), so it closes alone, and the Notification keeps its Undo; the
// next Escape, with the keyboard outside every dialog, closes the Notification as anywhere
describe('App: Escape in a dialog under the Notification of a deleted Category (My-Prompt-Manager-lvsq)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  /** Work deleted, then Writing's Category sheet opened, the keyboard in its name; resolves to the Notification's Undo */
  const deleteWorkThenOpenWriting = async (user: User): Promise<{ undo: HTMLElement; name: HTMLElement }> => {
    const undo = await deleteWork(user);
    await user.click(screen.getByRole('button', { name: 'Edit category Writing' }));
    const name = within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('textbox', { name: 'Category name' });
    await waitFor(() => { expect(name).toHaveFocus(); });
    return { undo, name };
  };

  it('in Writing\'s Category sheet: Escape closes the sheet alone, its way back gives Writing\'s row the keyboard, and the Notification keeps its Undo, which brings Work back', async () => {
    await seed();
    const user = userEvent.setup();
    await renderApp(keyboardAtCommits());
    const { undo } = await deleteWorkThenOpenWriting(user);

    await user.keyboard('{Escape}');

    expect(undo).toBeInTheDocument();
    expect(screen.getByTestId('toast')).toHaveTextContent('Category deleted');
    await waitForSheetToLeave();
    expect(screen.getByRole('button', { name: 'Edit category Writing' })).toHaveFocus();
    expect(undo).toBeInTheDocument();

    await user.click(undo);

    expect(await screen.findByRole('button', { name: 'Edit category Work' })).toBeInTheDocument();
    expect(getMockStorageManager().restoreCategory).toHaveBeenCalledTimes(1);
  });

  it('then a second Escape, Writing\'s row with the keyboard, closes the Notification as anywhere and moves nothing; Work stays deleted', async () => {
    await seed();
    const user = userEvent.setup();
    await renderApp(keyboardAtCommits());
    const { undo } = await deleteWorkThenOpenWriting(user);
    await user.keyboard('{Escape}');
    await waitForSheetToLeave();
    const row = screen.getByRole('button', { name: 'Edit category Writing' });
    expect(row).toHaveFocus();
    expect(undo).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(row).toHaveFocus();
    expect(getMockStorageManager().restoreCategory).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Edit category Work' })).not.toBeInTheDocument();
  });

  // Held, the Escape repeats from Writing's row, outside every dialog once the sheet has closed: the sheet's
  // Escape holds them back until it is let go, as the editor's Undo does (My-Prompt-Manager-3k82)
  it('held in Writing\'s Category sheet, one repeat: the sheet closes, and neither the repeat nor the key\'s release closes the Notification', async () => {
    await seed();
    const user = userEvent.setup();
    await renderApp(keyboardAtCommits());
    const { undo } = await deleteWorkThenOpenWriting(user);

    await user.keyboard('{Escape>2/}');

    expect(undo).toBeInTheDocument();
    expect(screen.getByTestId('toast')).toHaveTextContent('Category deleted');
    await waitForSheetToLeave();
    expect(screen.getByRole('button', { name: 'Edit category Writing' })).toHaveFocus();
    expect(undo).toBeInTheDocument();
  });

  // As the new Category row of the editor keeps an Escape while it waits (My-Prompt-Manager-oaa2): the sheet is
  // the layer the Escape was pressed in, and it does nothing with it while its save runs
  it('in a Category sheet busy saving, which ignores Escape: the sheet stays, the keyboard in its name, and the Notification keeps its Undo', async () => {
    await seed();
    const user = userEvent.setup();
    await renderApp(keyboardAtCommits());
    const { undo, name } = await deleteWorkThenOpenWriting(user);
    const sheet = screen.getByRole('dialog', { name: 'Edit category' });
    await user.keyboard(' 2');
    const storageManager = getMockStorageManager();
    const updateCategory = (Object.getPrototypeOf(storageManager) as StorageManager).updateCategory;
    let release: () => void = () => undefined;
    vi.mocked(storageManager.updateCategory).mockImplementationOnce((id: string, updates: Partial<Omit<Category, 'id'>>) => new Promise<Category>((resolve, reject) => {
      release = () => { updateCategory.call(storageManager, id, updates).then(resolve, reject); };
    }));
    await user.keyboard('{Enter}');
    expect(await within(sheet).findByRole('button', { name: /saving/i })).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(sheet).toBeInTheDocument();
    expect(name).toHaveFocus();
    expect(undo).toBeInTheDocument();

    // The save ends: the sheet closes, and "Category saved" takes the Notification's place. Let go in a
    // synchronous act: an awaited one returned only once the Notification of the deletion, still showing,
    // had run out its 6 s, past the test's 5 s, while the sheet had closed within 300 ms
    act(() => { release(); });
    await waitForSheetToLeave();
    expect(screen.getByTestId('toast')).toHaveTextContent('Category saved');
  });

  // The confirmations of the editor, over the Notification in the room under its bar (My-Prompt-Manager-apyz)
  it.each([
    ['Discard changes?', 'Keep editing', async (user: User): Promise<void> => {
      await user.type(await screen.findByLabelText('Content'), ' more');
      // The editor's own Escape asks, and goes no further (PromptEditor): the Notification stays
      await user.keyboard('{Escape}');
    }],
    ['Delete Prompt', 'Cancel', async (user: User): Promise<void> => {
      await user.click(await screen.findByRole('button', { name: 'Delete prompt' }));
    }]
  ] as const)('in %s over the editor: Escape closes the confirmation alone, and the Notification keeps its Undo in the editor\'s room', async (title, safeChoice, ask) => {
    await seed();
    const user = userEvent.setup();
    await renderApp(keyboardAtCommits());
    await deleteWork(user);
    await user.click(screen.getByRole('tab', { name: 'Library' }));
    await user.click(await screen.findByRole('button', { name: 'Edit Summarize' }));
    await ask(user);
    const confirmation = await screen.findByRole('dialog', { name: title });
    await waitFor(() => { expect(within(confirmation).getByRole('button', { name: safeChoice })).toHaveFocus(); });
    const undo = undoInTheEditor();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog', { name: title })).not.toBeInTheDocument();
    expect(screen.getByTestId('editor-sheet')).toBeInTheDocument();
    expect(undo).toBeInTheDocument();
    expect(undoInTheEditor()).toBe(undo);
  });
});

describe('App: an Escape held in the editor or the search field under the Notification of a deleted Category (My-Prompt-Manager-yvip)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  /** Two auto-repeats of the Escape still down, from where the keyboard is, `check` after each */
  const autoRepeatEscape = (check: () => void): void => {
    for (let repeat = 0; repeat < 2; repeat += 1) {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', code: 'Escape', repeat: true });
      check();
    }
  };

  // The editor's own Escape closes it, nothing changed, and the Library gives Summarize's Edit the keyboard:
  // the repeats went from there to the window, where the Notification closes on Escape
  it('A3: held in the title of Summarize\'s editor, nothing changed: the editor closes, Summarize\'s Edit has the keyboard, and neither the repeats from there nor the key\'s release close the Notification; the next Escape does', async () => {
    await seed();
    const user = userEvent.setup();
    await renderApp(keyboardAtCommits());
    await deleteWork(user);
    await user.click(screen.getByRole('tab', { name: 'Library' }));
    await user.click(await screen.findByRole('button', { name: 'Edit Summarize' }));
    undoInTheEditor();
    const title = await screen.findByLabelText('Title');
    act(() => { title.focus(); });

    await user.keyboard('{Escape>}');
    await waitFor(() => { expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument(); }, { timeout: 3000 });
    const edit = screen.getByRole('button', { name: 'Edit Summarize' });
    await waitFor(() => { expect(edit).toHaveFocus(); });
    expect(screen.getByTestId('toast')).toHaveTextContent('Category deleted');
    autoRepeatEscape(() => {
      expect(screen.queryByTestId('toast')).toHaveTextContent('Category deleted');
      expect(edit).toHaveFocus();
    });
    await user.keyboard('{/Escape}');

    expect(within(screen.getByTestId('toast')).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    expect(edit).toHaveFocus();

    // Let go, the next Escape, the keyboard outside every layer that keeps it, closes the Notification
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(edit).toHaveFocus();
  });

  // The filled field's Escape clears it: the repeats found it empty, where Escape lets go of the keyboard, then
  // went on from the document to the window, where the Notification closes on Escape
  it('A5: held in the search field, "Draft" typed: the field clears and keeps the keyboard, and neither the repeats nor the key\'s release close the Notification', async () => {
    await seed();
    const user = userEvent.setup();
    await renderApp(keyboardAtCommits());
    await deleteWork(user);
    await user.click(screen.getByRole('tab', { name: 'Library' }));
    const search = await screen.findByRole('searchbox', { name: 'Search prompts' });
    await user.click(search);
    await user.keyboard('Draft');
    expect(search).toHaveValue('Draft');
    expect(screen.getByTestId('toast')).toHaveTextContent('Category deleted');

    await user.keyboard('{Escape>}');
    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
    autoRepeatEscape(() => {
      expect(search).toHaveFocus();
      expect(screen.queryByTestId('toast')).toHaveTextContent('Category deleted');
    });
    await user.keyboard('{/Escape}');

    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
    expect(within(screen.getByTestId('toast')).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });
});

// My-Prompt-Manager-rwsc: outside every dialog, the empty search field and an open menu are layers too. Each used
// its Escape and let it go on to the window, where the Notification closes on Escape: one press, two layers
describe("App: Escape in the empty search field or in a custom site's ⋯ menu under the Notification of a deleted Category (My-Prompt-Manager-rwsc)", () => {
  beforeEach(() => {
    window.location.search = '';
  });

  const expectTheNotificationWithItsUndo = (): void => {
    const notification = screen.getByTestId('toast');
    expect(notification).toHaveTextContent('Category deleted');
    expect(within(notification).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  };

  describe.each([
    ['pressed', '{Escape}'],
    ['held, two repeats then let go', '{Escape>3/}']
  ])('Escape %s', (_how, keys) => {
    it('in the empty search field: the field lets go of the keyboard, and the Notification keeps its Undo; the next Escape closes it', async () => {
      await seed();
      const user = userEvent.setup();
      await renderApp(keyboardAtCommits());
      await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      const search = await screen.findByRole('searchbox', { name: 'Search prompts' });
      await user.click(search);
      expect(search).toHaveValue('');
      expect(search).toHaveFocus();
      expectTheNotificationWithItsUndo();

      await user.keyboard(keys);

      expect(search).not.toHaveFocus();
      expectTheNotificationWithItsUndo();

      // The keyboard outside every layer that keeps it, the next Escape closes the Notification
      await user.keyboard('{Escape}');
      expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    });

    it("in a custom site's ⋯ menu: the menu closes alone, its button has the keyboard, and the Notification keeps its Undo; the next Escape closes it", async () => {
      await seed();
      await chrome.storage.local.set({
        [SITE_SETTINGS_KEY]: {
          enabledSites: ['chatgpt.com', 'wiki.example.com'],
          customSites: [{ hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1 }]
        }
      });
      const user = userEvent.setup();
      await renderApp(keyboardAtCommits());
      await deleteWork(user);
      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      const button = await screen.findByRole('button', { name: 'More actions for Wiki' });
      act(() => { button.focus(); });
      await user.keyboard('{Enter}');
      const menu = screen.getByRole('menu', { name: 'Wiki actions' });
      await waitFor(() => { expect(menu).toContainElement(document.activeElement as HTMLElement | null); });
      expectTheNotificationWithItsUndo();

      await user.keyboard(keys);

      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(button).toHaveFocus();
      expectTheNotificationWithItsUndo();

      // The menu closed, the next Escape, from its button, closes the Notification
      await user.keyboard('{Escape}');
      expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
      expect(button).toHaveFocus();
    });
  });
});
