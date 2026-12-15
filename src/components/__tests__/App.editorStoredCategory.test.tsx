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
 * StorageManager is the real one over the test storage.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import type { StorageManager } from '../../services/storage';
import { getMockStorageManager } from '../../test/mocks';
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

type User = ReturnType<typeof userEvent.setup>;

const storedPrompt = async ({ id }: Prompt): Promise<Prompt | undefined> =>
  ((await chrome.storage.local.get('prompts')).prompts as Prompt[]).find(stored => stored.id === id);

const storedCategoryOf = async (edited: Prompt): Promise<string | undefined> => (await storedPrompt(edited))?.category;

/** The App over the test storage, holding Draft email in Work and Summarize in Writing */
const renderApp = async (): Promise<void> => {
  await chrome.storage.local.set({ prompts: [DRAFT_EMAIL, SUMMARIZE], categories: [uncategorized, work, writing] });
  render(<App />);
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

/** A change typed into the text, then Save: resolves once the save is stored */
const typeAndSave = async (user: User): Promise<void> => {
  await user.type(within(editorSheet()).getByLabelText('Content'), ' more');
  await user.click(within(editorSheet()).getByRole('button', { name: 'Save' }));
  await waitFor(async () => { expect((await storedPrompt(DRAFT_EMAIL))?.content).toBe(`${DRAFT_EMAIL.content} more`); });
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
