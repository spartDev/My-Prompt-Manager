/**
 * A read of the Library that fails while the Prompt editor is open (My-Prompt-Manager-s4jk): the Undo of a
 * deleted Category, pressed in the editor's room, whose read of the Categories or of the Prompts fails. Error
 * Loading Data took the editor's place, and Try again brought it back on the text from before: what was typed
 * was lost, and an edit saved meanwhile was written over by the next Save. The editor stays now, with what was
 * typed, and Error Loading Data shows in the commit that closes it, Try again with the keyboard.
 *
 * While it waits the editor's Library is the one read last: Save writes the title and the text as typed and, with
 * no Category picked, leaves the one storage holds. A new Prompt's editor, the Welcome's too, holds it the same way.
 *
 * StorageManager is the real one over the test storage, its reads made to fail where a test says so.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { StorageManager } from '../../services/storage';
import { getMockStorageManager } from '../../test/mocks';
import { type KeyboardAtCommits, keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { pauseWrite } from '../../test/utils/storageGates';
import { type Category, DEFAULT_CATEGORY, type Prompt, USAGE_STORAGE_KEY, type UsageEvent } from '../../types';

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
/** Draft email, the one Prompt used, is Analytics' first Most used row */
const USE: UsageEvent = { promptId: DRAFT_EMAIL.id, timestamp: Date.now(), platform: 'claude', categoryId: null };
const TYPED = `${DRAFT_EMAIL.content} more`;

const ERROR = { name: 'Error Loading Data' };
const READ_FAILURE = 'Storage unavailable';

/** Each read the Undo of a deleted Category makes once its restore is stored */
const READS = [
  { read: 'getCategories', of: 'the Categories' },
  { read: 'getPrompts', of: 'the Prompts' }
] as const;
type Read = (typeof READS)[number]['read'];

type User = ReturnType<typeof userEvent.setup>;

const storedPrompts = async (): Promise<Prompt[]> => (await chrome.storage.local.get('prompts')).prompts as Prompt[];
const storedDraftEmail = async (): Promise<Prompt | undefined> => (await storedPrompts()).find(({ id }) => id === DRAFT_EMAIL.id);

const failTheNextRead = (read: Read): void => {
  vi.mocked(getMockStorageManager()[read]).mockRejectedValueOnce(new Error(READ_FAILURE));
};

/** Every one of these reads fails, the App's and Analytics' own, until the function returned is called; a save's write is not one */
const failTheReads = (read: Read): (() => void) => {
  const reads = vi.mocked(getMockStorageManager()[read] as () => Promise<unknown>);
  const working = reads.getMockImplementation();
  reads.mockImplementation(() => Promise.reject(new Error(READ_FAILURE)));
  return () => { if (working) { reads.mockImplementation(working); } };
};

const editorSheet = (): HTMLElement => screen.getByTestId('editor-sheet');
const field = (name: 'Title' | 'Content'): HTMLElement => within(editorSheet()).getByLabelText(name);
const editorButton = (name: string): HTMLElement => within(editorSheet()).getByRole('button', { name });
const tryAgain = (): HTMLElement => screen.getByRole('button', { name: 'Try again' });

/** The App, Work deleted from its Category sheet, its Notification's Undo still up, then `section` */
const renderWithWorkDeleted = async (user: User, keyboard: KeyboardAtCommits, section: 'Library' | 'Analytics' = 'Library'): Promise<void> => {
  await chrome.storage.local.set({ prompts: [DRAFT_EMAIL, SUMMARIZE], categories: [uncategorized, work, writing], [USAGE_STORAGE_KEY]: [USE] });
  render(keyboard.wrap(<App />));
  await screen.findByRole('button', { name: 'Edit Draft email' });
  await user.click(screen.getByRole('tab', { name: 'Categories' }));
  await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
  await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
  expect(await screen.findByTestId('toast')).toHaveTextContent('Category deleted');
  await user.click(screen.getByRole('tab', { name: section }));
};

const editDraftEmail = async (user: User): Promise<void> => {
  await user.click(await screen.findByRole('button', { name: 'Edit Draft email' }));
  await screen.findByTestId('editor-sheet');
};

const pressUndoInTheEditor = (user: User): Promise<void> =>
  user.click(within(screen.getByTestId('editor-notification')).getByRole('button', { name: 'Undo' }));

/** Undo pressed in the editor's room, its restore stored and its `read` failed */
const undoWhoseReadFails = async (user: User, read: Read): Promise<void> => {
  const reads = vi.mocked(getMockStorageManager()[read]);
  const before = reads.mock.calls.length;
  failTheNextRead(read);
  await pressUndoInTheEditor(user);
  await waitFor(() => { expect(reads.mock.calls.length).toBeGreaterThan(before); });
  await waitFor(async () => { expect((await storedDraftEmail())?.category).toBe('Work'); });
  await leaveRoom();
};

/** Time for what should not come to show */
const leaveRoom = (ms = 50): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });

/**
 * The longest a wait for the editor to leave lasts. From "Saved" it holds two timers, MOTION.savedPause (620 ms)
 * until the editor closes, then MOTION.sheetOut (340 ms) until its sheet unmounts: 925 to 1,027 ms measured at
 * loads of 3 to 200 on 10 cores, so Testing Library's default of 1 s could give up 8 to 11 ms before the sheet
 * left (My-Prompt-Manager-sq2i). The waits that hold one of the two, Error Loading Data after Save (up to
 * 650 ms) and the sheet after Try again (up to 335 ms), gave up as it left too once the worker was stopped for
 * 1.2 s. 3 s still fails an editor that never leaves before Vitest's 5 s for the test.
 */
const EDITOR_LEAVES = { timeout: 3000 };
const waitForEditorToLeave = (): Promise<void> =>
  waitFor(() => { expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument(); }, EDITOR_LEAVES);

/** The editor has closed on Error Loading Data, Try again with the keyboard, never on the document on the way */
const expectErrorWithTheKeyboard = async (keyboard: KeyboardAtCommits): Promise<void> => {
  expect(await screen.findByRole('heading', ERROR, EDITOR_LEAVES)).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(READ_FAILURE);
  expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
  expect(tryAgain()).toHaveFocus();
  expect(keyboard.commits()).toBeGreaterThan(0);
  expect(keyboard.onDocument()).toEqual([]);
};

/** Try again, the reads working: the Library as stored, Draft email in Work, no editor over it */
const tryAgainShowsTheLibrary = async (user: User): Promise<void> => {
  await user.keyboard('{Enter}');
  const edit = await screen.findByRole('button', { name: 'Edit Draft email' });
  expect(edit.closest('[data-testid="prompt-card"]')).toHaveTextContent('Work');
  await waitFor(() => { expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus(); });
  // Pressed as fast as here, Try again can find the sheet still leaving
  await waitForEditorToLeave();
};

describe('App: a read that fails while the editor is open waits until it closes (My-Prompt-Manager-s4jk)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  describe.each(READS)('the Undo\'s read of $of', ({ read }) => {
    it('leaves the editor on what was typed, the keyboard where it was; Discard then shows Error Loading Data, nothing written, and Try again the Library as stored', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderWithWorkDeleted(user, keyboard);
      await editDraftEmail(user);
      await user.type(field('Content'), ' more');
      keyboard.start();

      await undoWhoseReadFails(user, read);

      expect(screen.queryByRole('heading', ERROR)).not.toBeInTheDocument();
      expect(field('Content')).toHaveValue(TYPED);
      expect(field('Content')).toHaveFocus();

      await user.click(editorButton('Cancel'));
      await user.click(await screen.findByRole('button', { name: 'Discard' }));

      await expectErrorWithTheKeyboard(keyboard);
      expect(await storedDraftEmail()).toEqual(DRAFT_EMAIL);
      await tryAgainShowsTheLibrary(user);
      expect(await storedDraftEmail()).toEqual(DRAFT_EMAIL);
    });

    it('then Save, no Category picked: the text is stored, in the Work the Undo gave back; the next edit starts from it', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderWithWorkDeleted(user, keyboard);
      await editDraftEmail(user);
      await user.type(field('Content'), ' more');
      await undoWhoseReadFails(user, read);
      keyboard.start();
      // The save kept Work, whose chip is not there or not chosen: it reads the Library again, one of its two reads in vain
      const readsWork = failTheReads(read);

      editorButton('Save').focus();
      await user.keyboard('{Enter}');

      await expectErrorWithTheKeyboard(keyboard);
      expect(screen.getByTestId('toast')).toHaveTextContent('Prompt saved');
      expect(await storedDraftEmail()).toMatchObject({ title: DRAFT_EMAIL.title, content: TYPED, category: 'Work' });
      readsWork();
      await tryAgainShowsTheLibrary(user);

      await editDraftEmail(user);
      expect(field('Content')).toHaveValue(TYPED);
      await user.type(field('Content'), ' again');
      await user.click(editorButton('Save'));
      await waitFor(async () => { expect((await storedDraftEmail())?.content).toBe(`${TYPED} again`); });
    });

    it('failing while the save\'s write runs: the editor says Saved, then closes on Error Loading Data, the edit stored', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderWithWorkDeleted(user, keyboard);
      await editDraftEmail(user);
      await user.type(field('Content'), ' more');
      const restore = pauseWrite('categories');
      await pressUndoInTheEditor(user);
      await act(async () => { await restore.reached; });
      keyboard.start();
      editorButton('Save').focus();
      await user.keyboard('{Enter}');
      failTheNextRead(read);
      // The restore's write is held already: the next one of the Prompts is the save's
      const save = pauseWrite('prompts');

      await act(async () => { restore.resume(); await save.reached; });
      await leaveRoom();
      expect(editorButton('Saving…')).toHaveFocus();
      const readsWork = failTheReads(read);
      await act(async () => { save.resume(); await Promise.resolve(); });

      expect(await within(editorSheet()).findByRole('button', { name: 'Saved' })).toBeInTheDocument();
      await expectErrorWithTheKeyboard(keyboard);
      expect(await storedDraftEmail()).toMatchObject({ content: TYPED, category: 'Work' });
      readsWork();
      await tryAgainShowsTheLibrary(user);
    });

    it('under a new Prompt: its title and text stay, and Save creates it', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await renderWithWorkDeleted(user, keyboard);
      await user.click(screen.getByRole('button', { name: 'Add new prompt' }));
      await user.type(field('Title'), 'Weekly report');
      await user.type(field('Content'), 'List what moved');
      await undoWhoseReadFails(user, read);

      expect(screen.queryByRole('heading', ERROR)).not.toBeInTheDocument();
      expect(field('Title')).toHaveValue('Weekly report');
      expect(field('Content')).toHaveValue('List what moved');

      keyboard.start();
      editorButton('Save').focus();
      await user.keyboard('{Enter}');

      await expectErrorWithTheKeyboard(keyboard);
      expect(screen.getByTestId('toast')).toHaveTextContent('Prompt created');
      expect((await storedPrompts()).map(({ title, content }) => ({ title, content }))).toEqual([
        { title: DRAFT_EMAIL.title, content: DRAFT_EMAIL.content },
        { title: SUMMARIZE.title, content: SUMMARIZE.content },
        { title: 'Weekly report', content: 'List what moved' }
      ]);
      await tryAgainShowsTheLibrary(user);
      expect(screen.getByRole('button', { name: 'Edit Weekly report' })).toBeInTheDocument();
    });
  });

  it.each([
    // The Prompts read, not the Categories: Draft email is in Work, which has no chip
    { ...READS[0], chips: [`${DEFAULT_CATEGORY}: false`, 'Writing: false'] },
    // The Categories read, not the Prompts: Draft email is still where the deletion had put it
    { ...READS[1], chips: [`${DEFAULT_CATEGORY}: true`, 'Work: false', 'Writing: false'] }
  ])('the Undo\'s read of $of: the Library the save reads again, which works, ends it: Work\'s chip is back and chosen as the editor says Saved, which closes on the Library, Edit with the keyboard', async ({ read, chips }) => {
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderWithWorkDeleted(user, keyboard);
    await editDraftEmail(user);
    await user.type(field('Content'), ' more');
    await undoWhoseReadFails(user, read);
    const chipsShown = () => within(within(editorSheet()).getByRole('radiogroup', { name: 'Category' })).getAllByRole('radio')
      .map(radio => `${radio.getAttribute('title') ?? ''}: ${radio.getAttribute('aria-checked') ?? ''}`);
    expect([...chipsShown()].sort()).toEqual(chips);
    keyboard.start();

    await user.click(editorButton('Save'));

    await within(editorSheet()).findByRole('button', { name: 'Saved' });
    expect(within(editorSheet()).getByRole('radio', { name: 'Work' })).toBeChecked();
    await waitForEditorToLeave();
    expect(screen.queryByRole('heading', ERROR)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Draft email' })).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
    expect(screen.getByTestId('toast')).toHaveTextContent('Prompt saved');
  });

  it('a Category picked in the editor, deleted in another window since: Save is refused, the text kept, nothing written, and Error Loading Data still waits', async () => {
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderWithWorkDeleted(user, keyboard);
    await editDraftEmail(user);
    await user.type(field('Content'), ' more');
    await user.click(within(editorSheet()).getByRole('radio', { name: 'Writing' }));
    await undoWhoseReadFails(user, 'getCategories');
    await act(async () => { await (Reflect.construct(StorageManager, []) as StorageManager).deleteCategory(writing.id); });

    await user.click(editorButton('Save'));

    expect(await within(editorSheet()).findByRole('alert')).toHaveTextContent('Category "Writing" does not exist');
    expect(field('Content')).toHaveValue(TYPED);
    expect(await storedDraftEmail()).toEqual(DRAFT_EMAIL);
    expect(screen.queryByRole('heading', ERROR)).not.toBeInTheDocument();
  });

  it('Delete prompt from that editor: the Prompt is deleted, Error Loading Data shows with the keyboard on Try again', async () => {
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderWithWorkDeleted(user, keyboard);
    await editDraftEmail(user);
    await undoWhoseReadFails(user, 'getCategories');
    keyboard.start();

    await user.click(editorButton('Delete prompt'));
    await user.click(await screen.findByRole('button', { name: /^delete$/i }));

    await expectErrorWithTheKeyboard(keyboard);
    await waitFor(() => { expect(screen.getByTestId('toast')).toHaveTextContent('Prompt deleted'); });
    expect((await storedPrompts()).map(({ title }) => title)).toEqual(['Summarize']);
  });

  it('opened from Analytics\' Most used: Try again brings Analytics back, its tab with the keyboard, which the first row does not take once Analytics is read', async () => {
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    await renderWithWorkDeleted(user, keyboard, 'Analytics');
    const draftRow = () => screen.findByRole('button', { name: /^Draft email, / });
    await user.click(await draftRow());
    await screen.findByTestId('editor-sheet');
    const readsWork = failTheReads('getCategories');
    await undoWhoseReadFails(user, 'getCategories');
    keyboard.start();
    await user.click(editorButton('Cancel'));
    await expectErrorWithTheKeyboard(keyboard);
    readsWork();

    await user.keyboard('{Enter}');

    await draftRow();
    await leaveRoom();
    expect(screen.getByRole('tab', { name: 'Analytics' })).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
  });
});
