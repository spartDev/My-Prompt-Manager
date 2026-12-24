/**
 * The editor on a Prompt whose deleted Category the Undo brings back (My-Prompt-Manager-nvfi). Work
 * deleted, Draft email moves to Uncategorized and the Notification offers Undo. The editor opened on Draft
 * email shows it in Uncategorized; when the Undo's restore and its read of the Prompts land while the
 * editor is open, in either order (Edit then Undo from the editor's room, or Undo then Edit while the
 * restore runs, the cards staying through it since My-Prompt-Manager-21d9), the editor's Category chip
 * follows Draft email into Work, so Save, the Category untouched, keeps it there. Before, the chip stayed
 * on Uncategorized and Save stored Draft email back there: the Undo undone for it without a word.
 *
 * A chip the user picked in the editor is theirs: the restore does not move it, and Save writes it.
 *
 * A Save pressed after Undo, before the restore's read lands, came too soon for the chip to follow, and
 * stored Draft email back in Uncategorized over the Work just restored. With no Category picked, Save leaves
 * the Category out of its write, so the one storage holds is kept, whatever put it there: that Undo, or
 * another window's rename, deletion or merge of the Category (My-Prompt-Manager-s4jk).
 *
 * StorageManager is the real one over the test storage.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { StorageManager } from '../../services/storage';
import { getMockStorageManager } from '../../test/mocks';
import { type KeyboardAtCommits, keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { pauseRead, pauseWrite } from '../../test/utils/storageGates';
import { type Category, DEFAULT_CATEGORY, type DeletedCategory, type Prompt, USAGE_STORAGE_KEY, type UsageEvent } from '../../types';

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

type User = ReturnType<typeof userEvent.setup>;

const storedPrompt = async ({ id }: Prompt): Promise<Prompt | undefined> =>
  ((await chrome.storage.local.get('prompts')).prompts as Prompt[]).find(stored => stored.id === id);

const storedCategoryOf = async (edited: Prompt): Promise<string | undefined> => (await storedPrompt(edited))?.category;

/**
 * The App over the test storage, holding Draft email in Work, Summarize in Writing and `others`; `keyboard` watches it,
 * when given
 */
const renderApp = async (keyboard?: KeyboardAtCommits, others: readonly Prompt[] = []): Promise<void> => {
  await chrome.storage.local.set({ prompts: [DRAFT_EMAIL, SUMMARIZE, ...others], categories: [uncategorized, work, writing] });
  render(keyboard ? keyboard.wrap(<App />) : <App />);
  await screen.findByRole('button', { name: `Edit ${SUMMARIZE.title}` });
};

/** Work deleted from its Category sheet, as stored, then the Library again, Draft email in Uncategorized and the Notification's Undo still up */
const deleteWorkThenBackToTheLibrary = async (user: User): Promise<void> => {
  await user.click(screen.getByRole('tab', { name: 'Categories' }));
  await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
  await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
  expect(await screen.findByTestId('toast')).toHaveTextContent('Category deleted');
  await user.click(screen.getByRole('tab', { name: 'Library' }));
  await screen.findByRole('button', { name: `Edit ${DRAFT_EMAIL.title}` });
  expect(await storedCategoryOf(DRAFT_EMAIL)).toBe(DEFAULT_CATEGORY);
};

/** The next restore of a Category, as the store does it, held until the test lets it go */
const holdTheNextRestore = (): { release: () => Promise<void> } => {
  const storageManager = getMockStorageManager();
  const restore = (Object.getPrototypeOf(storageManager) as StorageManager).restoreCategory;
  let release: () => void = () => undefined;
  vi.mocked(storageManager.restoreCategory).mockImplementationOnce((deleted: DeletedCategory) => new Promise<Category>((resolve, reject) => {
    release = () => { restore.call(storageManager, deleted).then(resolve, reject); };
  }));
  return { release: async () => { await act(async () => { release(); }); } };
};

const editorSheet = (): HTMLElement => screen.getByTestId('editor-sheet');

/** The editor's "Edited" line, as it reads for a Prompt last edited at `time` */
const editedLine = (time: number): string => `Edited ${new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' })}`;

/** A chip of the editor's Category radio group */
const chip = (name: string): HTMLElement =>
  within(within(editorSheet()).getByRole('radiogroup', { name: 'Category' })).getByRole('radio', { name });

/** The chip the editor has chosen, by name */
const chosenChip = (): string | undefined =>
  within(within(editorSheet()).getByRole('radiogroup', { name: 'Category' }))
    .getAllByRole('radio')
    .find(radio => radio.getAttribute('aria-checked') === 'true')
    ?.getAttribute('title') ?? undefined;

/** Draft email's card, behind the editor, in Work again: the Undo's restore and its read of the Prompts have landed */
const waitForTheUndoToLand = async (): Promise<void> => {
  await waitFor(async () => { expect(await storedCategoryOf(DRAFT_EMAIL)).toBe('Work'); });
  await waitFor(() => {
    const card = screen.getAllByTestId('prompt-card').find(element => element.getAttribute('aria-labelledby') === `prompt-title-${DRAFT_EMAIL.id}`);
    expect(card).toHaveTextContent('Work');
  });
};

/** Edit on Draft email's card, as the cards show it: the editor opens on it */
const editDraftEmail = async (user: User): Promise<void> => {
  await user.click(screen.getByRole('button', { name: `Edit ${DRAFT_EMAIL.title}` }));
  await screen.findByTestId('editor-sheet');
  expect(chosenChip()).toBe(DEFAULT_CATEGORY);
};

/** " more" typed at the end of the editor's text */
const typeAChange = (user: User): Promise<void> => user.type(within(editorSheet()).getByLabelText('Content'), ' more');

const pressSave = (user: User): Promise<void> => user.click(within(editorSheet()).getByRole('button', { name: 'Save' }));

/** A change typed into the text, then Save: resolves once the save is stored */
const typeAndSave = async (user: User): Promise<void> => {
  await typeAChange(user);
  await pressSave(user);
  await waitFor(async () => { expect((await storedPrompt(DRAFT_EMAIL))?.content).toBe(`${DRAFT_EMAIL.content} more`); });
};

/** The chip chosen as the editor says "Saved", before it closes */
const chipOnceSaved = async (): Promise<string | undefined> => {
  await within(editorSheet()).findByRole('button', { name: 'Saved' });
  return chosenChip();
};

/**
 * The two orders of AC3, each run up to the editor open on Draft email and the Undo's restore landed. `pick`,
 * the user's own doing in the editor before the restore lands (AC2)
 */
const ORDERS = [
  {
    name: 'Edit, then Undo from the editor\'s room',
    run: async (user: User, pick: () => Promise<void>): Promise<void> => {
      await editDraftEmail(user);
      await pick();
      await user.click(within(screen.getByTestId('editor-notification')).getByRole('button', { name: 'Undo' }));
      await waitForTheUndoToLand();
    }
  },
  {
    name: 'Undo, then Edit while the restore runs',
    run: async (user: User, pick: () => Promise<void>): Promise<void> => {
      const restore = holdTheNextRestore();
      await user.click(screen.getByRole('button', { name: 'Undo' }));
      // The restore held: Draft email's card still shows it in Uncategorized, its Edit pressable (My-Prompt-Manager-21d9)
      await editDraftEmail(user);
      expect(within(within(editorSheet()).getByRole('radiogroup', { name: 'Category' })).queryByRole('radio', { name: 'Work' })).not.toBeInTheDocument();
      await pick();
      await restore.release();
      await waitForTheUndoToLand();
    }
  }
] as const;

describe('App: the editor on a Prompt whose deleted Category the Undo brings back (My-Prompt-Manager-nvfi)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  for (const order of ORDERS) {
    describe(order.name, () => {
      it('AC1: the chip follows Draft email into Work as the restore lands, and Save, the Category untouched, keeps it in Work', async () => {
        const user = userEvent.setup();
        await renderApp();
        await deleteWorkThenBackToTheLibrary(user);

        await order.run(user, () => Promise.resolve());

        // Soft, so a chip left behind still shows where Save puts the Prompt
        expect.soft(chosenChip(), 'the chip chosen once the restore has landed').toBe('Work');
        // The restore gives Draft email back its time from before the deletion, which the editor shows too
        expect.soft(within(editorSheet()).getByText(/^Edited /).textContent, 'the "Edited" line once the restore has landed').toBe(editedLine(DRAFT_EMAIL.updatedAt));
        await typeAndSave(user);
        expect(await storedCategoryOf(DRAFT_EMAIL)).toBe('Work');
      });

      it('AC2: Writing, picked in the editor, stays picked as the restore lands, and Save writes it', async () => {
        const user = userEvent.setup();
        await renderApp();
        await deleteWorkThenBackToTheLibrary(user);

        await order.run(user, async () => { await user.click(chip('Writing')); });

        expect(chosenChip()).toBe('Writing');
        await typeAndSave(user);
        expect(await storedCategoryOf(DRAFT_EMAIL)).toBe('Writing');
      });

      it('AC2: Uncategorized, picked again after Writing, stays picked as the restore lands, and Save writes it', async () => {
        const user = userEvent.setup();
        await renderApp();
        await deleteWorkThenBackToTheLibrary(user);

        await order.run(user, async () => {
          await user.click(chip('Writing'));
          await user.click(chip(DEFAULT_CATEGORY));
        });

        expect(chosenChip()).toBe(DEFAULT_CATEGORY);
        await typeAndSave(user);
        expect(await storedCategoryOf(DRAFT_EMAIL)).toBe(DEFAULT_CATEGORY);
      });
    });
  }
});

/** Undo, in the room the editor makes for the Notification under its bar */
const pressUndoInTheEditor = (user: User): Promise<void> =>
  user.click(within(screen.getByTestId('editor-notification')).getByRole('button', { name: 'Undo' }));

/**
 * The two moments of a Save pressed after Undo, before the restore's read lands: each runs Undo from the editor's
 * room, `save`, then lets the Undo go on
 */
const MOMENTS = [
  {
    name: 'the restore\'s write held, Save pressed, then the write let go',
    run: async (user: User, save: () => Promise<void>): Promise<void> => {
      const write = pauseWrite('categories');
      await pressUndoInTheEditor(user);
      await act(async () => { await write.reached; });
      expect(await storedCategoryOf(DRAFT_EMAIL)).toBe(DEFAULT_CATEGORY);

      await save();
      await act(async () => { write.resume(); await Promise.resolve(); });
    }
  },
  {
    name: 'the restore\'s write landed, its read of the Prompts held, then Save',
    run: async (user: User, save: () => Promise<void>, onSaved: () => Promise<void>): Promise<void> => {
      const write = pauseWrite('categories');
      await pressUndoInTheEditor(user);
      await act(async () => { await write.reached; });
      // The restore has read the Prompts it moves back: the next read of them is the Undo's own
      const read = pauseRead('prompts');
      await act(async () => { write.resume(); await read.reached; });
      expect(await storedCategoryOf(DRAFT_EMAIL)).toBe('Work');

      await save();
      await onSaved();
      await act(async () => { read.resume(); await Promise.resolve(); });
    }
  }
] as const;

describe('App: a Save pressed after Undo, before the restore\'s read lands (My-Prompt-Manager-s4jk)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  for (const moment of MOMENTS) {
    describe(moment.name, () => {
      it('AC1: with no Category picked, Draft email stays in the Work the Undo gave it back, its text saved as typed, and the chip says Work as the editor says Saved', async () => {
        const user = userEvent.setup();
        await renderApp();
        await deleteWorkThenBackToTheLibrary(user);
        await editDraftEmail(user);
        await typeAChange(user);

        let saved: string | undefined;
        const readSaved = async (): Promise<void> => { saved ??= await chipOnceSaved(); };
        await moment.run(user, async () => {
          // Where the user pressed Save, the chip had not followed yet
          expect(chosenChip()).toBe(DEFAULT_CATEGORY);
          await pressSave(user);
        }, readSaved);
        await readSaved();

        // Soft, so a chip left behind still shows where Save put the Prompt
        expect.soft(saved, 'the chip chosen as the editor says Saved').toBe('Work');
        expect(await storedPrompt(DRAFT_EMAIL)).toMatchObject({ title: DRAFT_EMAIL.title, content: `${DRAFT_EMAIL.content} more`, category: 'Work' });
        await waitForTheUndoToLand();
      });

      it.each([
        { picked: 'Writing, picked,', picks: ['Writing'], written: 'Writing' },
        { picked: 'Uncategorized, picked again after Writing,', picks: ['Writing', DEFAULT_CATEGORY], written: DEFAULT_CATEGORY }
      ])('AC2: $picked is written, and the chip still says it as the editor says Saved', async ({ picks, written }) => {
        const user = userEvent.setup();
        await renderApp();
        await deleteWorkThenBackToTheLibrary(user);
        await editDraftEmail(user);
        await typeAChange(user);
        for (const name of picks) {
          await user.click(chip(name));
        }

        let saved: string | undefined;
        const readSaved = async (): Promise<void> => { saved ??= await chipOnceSaved(); };
        await moment.run(user, () => pressSave(user), readSaved);
        await readSaved();

        expect(saved).toBe(written);
        expect(await storedPrompt(DRAFT_EMAIL)).toMatchObject({ content: `${DRAFT_EMAIL.content} more`, category: written });
      });
    });
  }
});

describe('App: Save in an editor whose Prompt\'s Category another window changed (My-Prompt-Manager-s4jk)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  /** The other surface: a StorageManager of its own over the same storage, whose writes this App reads only at its next read */
  const otherWindow = (): StorageManager => Reflect.construct(StorageManager, []) as StorageManager;

  /** The editor open on Draft email, in Work, a change typed */
  const openInWork = async (user: User, keyboard?: KeyboardAtCommits): Promise<void> => {
    await renderApp(keyboard);
    await user.click(screen.getByRole('button', { name: `Edit ${DRAFT_EMAIL.title}` }));
    await screen.findByTestId('editor-sheet');
    expect(chosenChip()).toBe('Work');
    await typeAChange(user);
  };

  it.each([
    {
      change: 'renamed Projects',
      write: async () => { await otherWindow().updateCategory(work.id, { name: 'Projects' }); },
      kept: 'Projects'
    },
    {
      change: 'deleted',
      write: async () => { await otherWindow().deleteCategory(work.id); },
      kept: DEFAULT_CATEGORY
    },
    {
      // As the upgrade pass, or the Undo of a deletion, leaves two Categories it merges
      change: 'merged into Writing',
      write: () => chrome.storage.local.set({ categories: [uncategorized, writing], prompts: [{ ...DRAFT_EMAIL, category: 'Writing' }, SUMMARIZE] }),
      kept: 'Writing'
    }
  ])('Work $change there, no Category picked here: the text is saved, Draft email stays in $kept, and the chip says so as the editor says Saved', async ({ write, kept }) => {
    const user = userEvent.setup();
    await openInWork(user);
    await act(write);

    await pressSave(user);

    expect(await chipOnceSaved()).toBe(kept);
    expect(await storedPrompt(DRAFT_EMAIL)).toMatchObject({ content: `${DRAFT_EMAIL.content} more`, category: kept });
    // Work, which the Library no longer has, is not offered either
    expect(within(within(editorSheet()).getByRole('radiogroup', { name: 'Category' })).queryByRole('radio', { name: 'Work' })).not.toBeInTheDocument();
  });

  // The save read the Categories again and not the Prompts: the other Prompts of Work, still under the name it no
  // longer has, left its Library filter and showed no Category (review round 2 of My-Prompt-Manager-s4jk)
  describe('the other Prompts of that Category, the Library filter on it', () => {
    const AGENDA = prompt('p3', 'Agenda', 'Work');
    const MINUTES = prompt('p4', 'Minutes', 'Work');

    const cardOf = (title: string): HTMLElement | null =>
      screen.queryByRole('button', { name: `Edit ${title}` })?.closest<HTMLElement>('[data-testid="prompt-card"]') ?? null;
    const libraryFilter = (name: string): HTMLElement =>
      within(screen.getByRole('radiogroup', { name: 'Library filter' })).getByRole('radio', { name });

    /** Draft email edited from the Library on Work, Work changed there by `write`, then saved with no Category picked: the editor closed */
    const saveFromTheLibraryOnWork = async (user: User, keyboard: KeyboardAtCommits, write: () => Promise<void>): Promise<void> => {
      await renderApp(keyboard, [AGENDA, MINUTES]);
      await user.click(libraryFilter('Work'));
      expect(screen.getAllByTestId('prompt-card')).toHaveLength(3);
      await user.click(screen.getByRole('button', { name: `Edit ${DRAFT_EMAIL.title}` }));
      await screen.findByTestId('editor-sheet');
      await typeAChange(user);
      await act(write);
      keyboard.start();
      await pressSave(user);
      expect(await screen.findByTestId('toast')).toHaveTextContent('Prompt saved');
      await waitFor(() => { expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument(); });
    };

    const promptsOfItsSheet = async (user: User, category: string): Promise<HTMLElement> => {
      await user.click(screen.getByRole('tab', { name: 'Categories' }));
      await user.click(await screen.findByRole('button', { name: `Edit category ${category}` }));
      return screen.getByRole('dialog', { name: 'Edit category' });
    };

    it('Work renamed Projects there: the filter, on Projects, lists the three, and its sheet says 3 prompts', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();

      await saveFromTheLibraryOnWork(user, keyboard, async () => { await otherWindow().updateCategory(work.id, { name: 'Projects' }); });

      expect(libraryFilter('Projects')).toBeChecked();
      for (const title of [DRAFT_EMAIL.title, AGENDA.title, MINUTES.title]) {
        expect.soft(cardOf(title), title).toHaveTextContent('Projects');
      }
      expect.soft(screen.getAllByTestId('prompt-card')).toHaveLength(3);
      expect.soft(screen.getByText('3 of 4 prompts')).toBeInTheDocument();
      expect(keyboard.onDocument()).toEqual([]);
      expect(await promptsOfItsSheet(user, 'Projects')).toHaveTextContent('Used by 3 prompts');
    });

    it('Work deleted there: the filter goes back to All, and the three show Uncategorized', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();

      await saveFromTheLibraryOnWork(user, keyboard, async () => { await otherWindow().deleteCategory(work.id); });

      expect(libraryFilter('All')).toBeChecked();
      for (const title of [DRAFT_EMAIL.title, AGENDA.title, MINUTES.title]) {
        expect.soft(cardOf(title), title).toHaveTextContent(DEFAULT_CATEGORY);
      }
      expect(screen.getAllByTestId('prompt-card')).toHaveLength(4);
      expect(libraryFilter(DEFAULT_CATEGORY)).toBeInTheDocument();
      expect(keyboard.onDocument()).toEqual([]);
    });

    it.each([
      { change: 'renamed Projects', write: () => otherWindow().updateCategory(work.id, { name: 'Projects' }) },
      { change: 'deleted', write: () => otherWindow().deleteCategory(work.id) }
    ])('Work $change there, the editor opened from Analytics\' Most used: its row has the keyboard once the editor has closed', async ({ write }) => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      const use = (): UsageEvent => ({ promptId: DRAFT_EMAIL.id, timestamp: Date.now(), platform: 'claude', categoryId: null });
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: [use(), use()] });
      await renderApp(keyboard, [AGENDA, MINUTES]);
      await user.click(screen.getByRole('tab', { name: 'Analytics' }));
      const row = (): Promise<HTMLElement> => screen.findByRole('button', { name: `${DRAFT_EMAIL.title}, 2 uses. Open` });
      (await row()).focus();
      await user.keyboard('{Enter}');
      await screen.findByTestId('editor-sheet');
      await typeAChange(user);
      await act(async () => { await write(); });
      keyboard.start();

      await pressSave(user);

      await waitFor(() => { expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument(); }, { timeout: 3000 });
      expect(await row()).toHaveFocus();
      expect(keyboard.onDocument()).toEqual([]);
    });
  });

  it.each([
    {
      change: 'deleted there, its chip gone',
      write: async () => { await otherWindow().deleteCategory(work.id); },
      landing: DEFAULT_CATEGORY
    },
    {
      change: 'renamed Projects there, its chip renamed',
      write: async () => { await otherWindow().updateCategory(work.id, { name: 'Projects' }); },
      landing: 'Projects'
    }
  ])('the keyboard on Work\'s chip, not picked, as Cmd+S saves, Work $change: the chip chosen has it as the editor says Saved, never the document', async ({ write, landing }) => {
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await openInWork(user, keyboard);
    await act(write);
    act(() => { chip('Work').focus(); });
    keyboard.start();

    await user.keyboard('{Meta>}s{/Meta}');

    expect(await chipOnceSaved()).toBe(landing);
    expect(chip(landing)).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  it.each([
    { reads: ['getCategories'], failing: 'the Categories alone' },
    { reads: ['getPrompts'], failing: 'the Prompts alone' },
    { reads: ['getCategories', 'getPrompts'], failing: 'both' }
  ] as const)('Work renamed there, then the save\'s read of the Library failing for $failing: the editor says Saved, then closes with "Prompt saved" over Error Loading Data, and Try again shows the Library as saved, not the editor on the text from before', async ({ reads }) => {
    const user = userEvent.setup();
    await openInWork(user);
    await act(async () => { await otherWindow().updateCategory(work.id, { name: 'Projects' }); });
    for (const read of reads) {
      vi.mocked(getMockStorageManager()[read]).mockRejectedValueOnce(new Error('Storage unavailable'));
    }

    await pressSave(user);

    expect(await within(editorSheet()).findByRole('button', { name: 'Saved' })).toBeInTheDocument();
    expect(await screen.findByText('Error Loading Data')).toBeInTheDocument();
    expect(await screen.findByTestId('toast')).toHaveTextContent('Prompt saved');
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => { expect(screen.getByRole('button', { name: `Edit ${DRAFT_EMAIL.title}` }).closest('[data-testid="prompt-card"]')).toHaveTextContent('Projects'); });
    await waitFor(() => { expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument(); });
    expect(await storedPrompt(DRAFT_EMAIL)).toMatchObject({ content: `${DRAFT_EMAIL.content} more`, category: 'Projects' });
  });

  it('Writing picked here, then deleted there: Save is refused, nothing is written, and the editor keeps what was typed', async () => {
    const user = userEvent.setup();
    await openInWork(user);
    await user.click(chip('Writing'));
    await act(async () => { await otherWindow().deleteCategory(writing.id); });

    await pressSave(user);

    expect(await within(editorSheet()).findByRole('alert')).toHaveTextContent('Category "Writing" does not exist');
    expect(await storedPrompt(DRAFT_EMAIL)).toMatchObject({ content: DRAFT_EMAIL.content, category: 'Work' });
    expect(within(editorSheet()).getByLabelText('Content')).toHaveValue(`${DRAFT_EMAIL.content} more`);
  });
});
