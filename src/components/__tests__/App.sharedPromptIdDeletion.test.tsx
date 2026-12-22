/**
 * Deleting one of two Prompts stored under one id, from a list read while storage was too full for the read to
 * give the later one an id of its own (My-Prompt-Manager-ejjq, CodeRabbit 4948034938 on PR #863). Both cards
 * carry the shared id. Deleting another Prompt frees room, so the next deletion's own read gives the later one
 * its id: the id the card gave then names one Prompt of the two, which may not be the one chosen. The deletion
 * deleted the first, whichever card was chosen, and the other, kept, was hidden until the next read. It is now
 * refused, nothing deleted: App reads the Library again, each card under its own id, and says the Prompt
 * was not deleted and that the Library was updated; deleting again deletes the card chosen. When that read
 * fails too, Error Loading Data takes the Library's place, and the Notification claims no update.
 *
 * The same refusal for ids a read gave before the action (My-Prompt-Manager-2jk9), with the editor open over a
 * read that lands: the first card's editor follows its Prompt, the second's passes on what Edit noted of the id,
 * and opened from Analytics on such an id, the editor gives the keyboard to the Analytics content as it closes; the
 * read as a refused editor closes puts nothing back over a Save made while it ran (Copilot on PR #887).
 *
 * StorageManager is the real one over the test storage, full but for a few bytes (leaveRoom).
 */
import { act, render, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { StorageManager } from '../../services/storage';
import { leaveRoom, refuseGrowthOf } from '../../test/helpers/full-storage';
import { type Category, DEFAULT_CATEGORY, type Prompt, USAGE_STORAGE_KEY, type UsageEvent } from '../../types';

// As Chrome stored a restore of 'restored-' and a lone high half: U+FFFD in its place
const SHARED = 'restored-�';
const categories: Category[] = [{ id: 'default', name: DEFAULT_CATEGORY }, { id: 'work', name: 'Work', color: '#DB2777' }];

const prompt = (id: string, title: string, content: string): Prompt => ({
  id,
  title,
  content,
  category: 'Work',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
  usageCount: 0,
  lastUsedAt: 1_700_000_000_000
});

const weekly = prompt(SHARED, 'Weekly report', '  Summarize my week in five lines.\n');
const standup = prompt(SHARED, 'Standup notes', 'List what I did yesterday.');
const old = prompt('old', 'Old notes', 'O'.repeat(300));

const storedPrompts = async (): Promise<Prompt[]> => (await chrome.storage.local.get('prompts')).prompts as Prompt[];

/** Delete prompt in the editor of the card titled `title`, then Delete in its confirmation; resolves once the editor is gone */
const deleteFromItsEditor = async (user: ReturnType<typeof userEvent.setup>, title: string): Promise<void> => {
  await user.click(screen.getByRole('button', { name: `Edit ${title}` }));
  await user.click(await screen.findByRole('button', { name: 'Delete prompt' }));
  await user.click(await screen.findByRole('button', { name: /^delete$/i }));
  const sheet = screen.queryByTestId('editor-sheet');
  if (sheet !== null) {
    await waitForElementToBeRemoved(sheet, { timeout: 3000 });
  }
};

/** Resolves once the editor has closed itself, after a Save, and its sheet has left */
const editorGone = (): Promise<void> =>
  waitFor(() => { expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument(); }, { timeout: 3000 });

const notification = async (): Promise<{ message: string | null; sub: string | null }> => {
  const toast = await screen.findByTestId('toast');
  return {
    message: within(toast).getByTestId('toast-message').textContent,
    sub: within(toast).queryByTestId('toast-sub')?.textContent ?? null
  };
};

describe('App: deleting one of two Prompts stored under one id, after storage freed room (My-Prompt-Manager-ejjq)', () => {
  it.each([
    { card: 'the second', chosen: 'Standup notes', left: weekly },
    { card: 'the first', chosen: 'Weekly report', left: standup }
  ])('$card card: refused, nothing deleted, the list read again under ids of their own; deleted again, the card chosen goes', async ({ chosen, left }) => {
    window.location.search = '';
    await chrome.storage.local.set({ categories, prompts: [weekly, standup, old] });
    // The first read: storage refuses the new id, so both cards carry the shared one
    const giveRoom = refuseGrowthOf('prompts');
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('button', { name: 'Edit Standup notes' });
    expect((await storedPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'old']);
    // From here, storage holds a few bytes more than now: a deletion frees room for the writes after it
    giveRoom();
    await leaveRoom(10);

    await deleteFromItsEditor(user, 'Old notes');
    expect(await notification()).toEqual({ message: 'Prompt deleted', sub: 'Old notes' });
    await deleteFromItsEditor(user, chosen);

    expect(await screen.findByText('Prompt not deleted')).toBeInTheDocument();
    expect(await notification()).toEqual({ message: 'Prompt not deleted', sub: 'Library updated, try again' });
    // Not done, so not a confirmation: a warning, announced, its words saying neither that storage is full nor that something broke
    expect(screen.getByTestId('toast')).toHaveAttribute('data-type', 'warning');
    expect(screen.getByRole('alert')).toHaveTextContent('Prompt not deleted');
    // Nothing deleted: both stored, each under an id of its own, and both cards shown under those ids
    const stored = await storedPrompts();
    expect(stored.map(({ title, content }) => ({ title, content }))).toEqual([weekly, standup].map(({ title, content }) => ({ title, content })));
    expect(stored[0].id).toBe(SHARED);
    expect(stored[1].id).not.toBe(SHARED);
    expect(screen.getByRole('button', { name: 'Edit Weekly report' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Standup notes' })).toBeInTheDocument();

    await deleteFromItsEditor(user, chosen);

    expect(await screen.findByText('Prompt deleted')).toBeInTheDocument();
    expect(await notification()).toEqual({ message: 'Prompt deleted', sub: chosen });
    expect(screen.queryByRole('button', { name: `Edit ${chosen}` })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Edit ${left.title}` })).toBeInTheDocument();
    expect((await storedPrompts()).map(({ id, title, content }) => ({ id, title, content }))).toEqual([
      { id: left === weekly ? SHARED : stored[1].id, title: left.title, content: left.content }
    ]);
  });

  // Keyed by id, the two cards shared one key: once a Prompt listed before them was deleted, React kept a card
  // for the one it had dropped, and the Library showed Weekly report twice under "2 prompts" (review round 1 of
  // My-Prompt-Manager-ejjq, the e2e at its "2 cards" step)
  it('a Prompt listed before the two deleted while their new ids are refused: one card each, none twice', async () => {
    window.location.search = '';
    // Old notes the newest, so listed first
    await chrome.storage.local.set({ categories, prompts: [weekly, standup, { ...old, updatedAt: 1_700_000_900_000 }] });
    refuseGrowthOf('prompts');
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('button', { name: 'Edit Standup notes' });

    await deleteFromItsEditor(user, 'Old notes');

    expect(await notification()).toEqual({ message: 'Prompt deleted', sub: 'Old notes' });
    expect(screen.getAllByRole('button', { name: /^Edit / }).map(button => button.getAttribute('aria-label'))).toEqual([
      'Edit Weekly report',
      'Edit Standup notes'
    ]);
    expect(within(screen.getByRole('list', { name: '2 prompts found' })).getAllByRole('listitem')).toHaveLength(2);
  });

  // The ids given before the action, by the read of an earlier deletion in the same window: Old notes deleted
  // frees room, Code review deleted then, its read gives Standup notes its id, and the cards still carry the
  // shared one. Deleting Standup notes' card deleted Weekly report, with no Undo, under "Prompt deleted",
  // "Weekly report", and editing it wrote its title and text over Weekly report's (review round 1 of
  // My-Prompt-Manager-ejjq, probes P9 and P10, My-Prompt-Manager-2jk9)
  describe('the ids given by the read of an earlier deletion (My-Prompt-Manager-2jk9)', () => {
    const review = prompt('review', 'Code review', 'Review this diff.');

    /** The reviewer's state: the list read at the quota, then Old notes and Code review deleted, the second's read writing the new id */
    const splitByAnEarlierDeletion = async (prompts: Prompt[]): Promise<ReturnType<typeof userEvent.setup>> => {
      window.location.search = '';
      await chrome.storage.local.set({ categories: [...categories, { id: 'docs', name: 'Docs', color: '#0891B2' }], prompts });
      const giveRoom = refuseGrowthOf('prompts');
      const user = userEvent.setup();
      render(<App />);
      await screen.findByRole('button', { name: 'Edit Standup notes' });
      expect((await storedPrompts()).map(({ id }) => id)).toEqual(prompts.map(({ id }) => id));
      giveRoom();
      await leaveRoom(10);

      await deleteFromItsEditor(user, 'Old notes');
      expect(await notification()).toEqual({ message: 'Prompt deleted', sub: 'Old notes' });
      await deleteFromItsEditor(user, 'Code review');
      expect(await notification()).toEqual({ message: 'Prompt deleted', sub: 'Code review' });
      // Stored under ids of their own, shown under the shared one
      const ids = (await storedPrompts()).map(({ id }) => id);
      expect(ids[0]).toBe(SHARED);
      expect(ids[1]).not.toBe(SHARED);
      return user;
    };

    it.each([
      { card: 'the second', chosen: 'Standup notes', left: weekly },
      { card: 'the first', chosen: 'Weekly report', left: standup }
    ])('deleting $card card: refused, nothing deleted, the Library read again; deleted again, the card chosen goes', async ({ chosen, left }) => {
      const user = await splitByAnEarlierDeletion([weekly, standup, old, review]);

      await deleteFromItsEditor(user, chosen);

      expect(await screen.findByText('Prompt not deleted')).toBeInTheDocument();
      expect(await notification()).toEqual({ message: 'Prompt not deleted', sub: 'Library updated, try again' });
      expect(screen.getByTestId('toast')).toHaveAttribute('data-type', 'warning');
      const stored = await storedPrompts();
      expect(stored.map(({ title, content }) => ({ title, content }))).toEqual([weekly, standup].map(({ title, content }) => ({ title, content })));
      expect(screen.getByRole('button', { name: 'Edit Weekly report' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit Standup notes' })).toBeInTheDocument();

      await deleteFromItsEditor(user, chosen);

      expect(await notification()).toEqual({ message: 'Prompt deleted', sub: chosen });
      expect(screen.queryByRole('button', { name: `Edit ${chosen}` })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: `Edit ${left.title}` })).toBeInTheDocument();
      expect((await storedPrompts()).map(({ title, content }) => ({ title, content }))).toEqual([{ title: left.title, content: left.content }]);
    });

    it('editing the second card: refused in the editor, Weekly report Verbatim; edited again from its card, the Prompt chosen takes the edit', async () => {
      // Standup notes in another Category: the editor keeps it, where it followed the Prompt the shared id names
      const user = await splitByAnEarlierDeletion([weekly, { ...standup, category: 'Docs' }, old, review]);
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const editor = within(await screen.findByTestId('editor-sheet'));
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'Standup notes, edited');
      const reads = vi.mocked(StorageManager.getInstance().getPrompts);
      const readsBefore = reads.mock.calls.length;

      await user.click(editor.getByRole('button', { name: 'Save' }));

      expect(await editor.findByRole('alert')).toHaveTextContent('Prompt not saved: the Library was updated. Cancel, then edit it again.');
      await waitFor(() => { expect(editor.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'); });
      // Nothing written: Weekly report keeps its title and its text, Verbatim
      expect((await storedPrompts()).map(({ title, content, category }) => ({ title, content, category }))).toEqual([
        { title: weekly.title, content: weekly.content, category: 'Work' },
        { title: standup.title, content: standup.content, category: 'Docs' }
      ]);
      // The editor still holds what was typed, in the Category of the Prompt opened. The Library is not read under
      // it: read, Standup notes came back under an id of its own, which the editor took for a Lookalike, 100% like
      // itself; it is read as the editor closes
      expect(editor.getByLabelText('Title')).toHaveValue('Standup notes, edited');
      expect(editor.getByRole('radio', { name: 'Docs' })).toBeChecked();
      expect(reads.mock.calls.length).toBe(readsBefore);

      await user.click(editor.getByRole('button', { name: 'Cancel' }));
      await user.click(await screen.findByRole('button', { name: 'Discard' }));
      await waitForElementToBeRemoved(screen.queryByTestId('editor-sheet'), { timeout: 3000 });
      expect(reads.mock.calls.length).toBe(readsBefore + 1);
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const again = within(await screen.findByTestId('editor-sheet'));
      await user.clear(again.getByLabelText('Title'));
      await user.type(again.getByLabelText('Title'), 'Standup notes, edited');
      await user.click(again.getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('Prompt saved')).toBeInTheDocument();
      expect((await storedPrompts()).map(({ title, content }) => ({ title, content }))).toEqual([
        { title: weekly.title, content: weekly.content },
        { title: 'Standup notes, edited', content: standup.content }
      ]);
    });

    // The read as the refused editor closes started before a Save of another Prompt, made while it ran, and landed
    // after it: its Prompts, read before that Save, replaced the Library's, so the card showed the title the Save had
    // replaced, and the next edit, opened from it, wrote that title back over the Save (Copilot 4957046348 on PR #887).
    // Long, not stuck: it waits on the editor's own timers, three Saves each showing "Saved" (MOTION.savedPause, 620ms)
    // before the sheet leaves (MOTION.sheetOut, 340ms), and three more sheets leaving, about 4s of its 4.8s on a quiet
    // machine; it crossed the 5s default on Node 22 with coverage in CI
    it('the read as the refused editor closes, held while another Prompt is edited and saved: released, it puts nothing back over that Save', { timeout: 15_000 }, async () => {
      const memo = prompt('memo', 'Meeting memo', 'Take notes.');
      const user = await splitByAnEarlierDeletion([weekly, standup, old, review, memo]);
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const refused = within(await screen.findByTestId('editor-sheet'));
      await user.clear(refused.getByLabelText('Title'));
      await user.type(refused.getByLabelText('Title'), 'Standup');
      await user.click(refused.getByRole('button', { name: 'Save' }));
      expect(await refused.findByRole('alert')).toHaveTextContent('Prompt not saved: the Library was updated. Cancel, then edit it again.');
      await waitFor(() => { expect(refused.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'); });
      // The next read reads the Prompts at once, and lands only once released
      const storage = StorageManager.getInstance();
      const reads = vi.mocked(storage.getPrompts);
      let release = (): void => undefined;
      const released = new Promise<void>(resolve => { release = resolve; });
      let landing = false;
      reads.mockImplementationOnce(async () => {
        const read = await StorageManager.prototype.getPrompts.call(storage);
        await released;
        landing = true;
        return read;
      });
      const readsBefore = reads.mock.calls.length;

      await user.click(refused.getByRole('button', { name: 'Cancel' }));
      await user.click(await screen.findByRole('button', { name: 'Discard' }));
      await waitForElementToBeRemoved(screen.queryByTestId('editor-sheet'), { timeout: 3000 });
      expect(reads.mock.calls.length).toBe(readsBefore + 1);
      await user.click(screen.getByRole('button', { name: 'Edit Meeting memo' }));
      const editor = within(await screen.findByTestId('editor-sheet'));
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'Memo');
      await user.click(editor.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Prompt saved')).toBeInTheDocument();
      await editorGone();
      expect(landing).toBe(false);

      await act(async () => {
        release();
        await released;
        // Every step of the read's landing, and of a read started from it, taken
        await new Promise(resolve => { setTimeout(resolve, 0); });
      });
      expect(landing).toBe(true);

      // The card shows the Prompt as saved, and its editor opens on it
      expect(screen.queryByRole('button', { name: 'Edit Meeting memo' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Edit Memo' }));
      const again = within(await screen.findByTestId('editor-sheet'));
      expect(again.getByLabelText('Title')).toHaveValue('Memo');
      await user.clear(again.getByLabelText('Content'));
      await user.type(again.getByLabelText('Content'), 'Notes.');
      await user.click(again.getByRole('button', { name: 'Save' }));
      await editorGone();
      // The Library read since: Standup notes' card, under its own id, takes its edit
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const split = within(await screen.findByTestId('editor-sheet'));
      await user.clear(split.getByLabelText('Title'));
      await user.type(split.getByLabelText('Title'), 'Standup');
      await user.click(split.getByRole('button', { name: 'Save' }));
      await editorGone();

      expect((await storedPrompts()).map(({ title, content }) => ({ title, content }))).toEqual([
        { title: weekly.title, content: weekly.content },
        { title: 'Standup', content: standup.content },
        { title: 'Memo', content: 'Notes.' }
      ]);
    });

    // Most used keys a row by its Prompt's id, one row to an id, and shows the last Prompt that bears it: Standup
    // notes, while the cards carry the shared id. The read made as the refused editor closes gives Standup notes its
    // own id, and the row of the shared id, the same element, then shows Weekly report. The keyboard went back to
    // that row, so Enter opened Weekly report, a Prompt the user did not choose (Copilot 4956454321 on PR #887)
    it('editing it from Analytics\' Most used: refused; closed, the keyboard is on the Analytics content, where Enter opens no Prompt', async () => {
      const use = (): UsageEvent => ({ promptId: SHARED, timestamp: Date.now(), platform: 'claude', categoryId: null });
      await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: [use(), use()] });
      const user = await splitByAnEarlierDeletion([weekly, standup, old, review]);
      await user.click(screen.getByRole('tab', { name: 'Analytics' }));
      const row = await screen.findByRole('button', { name: 'Standup notes, 2 uses. Open' });
      act(() => { row.focus(); });
      await user.keyboard('{Enter}');
      const editor = within(await screen.findByTestId('editor-sheet'));
      expect(editor.getByLabelText('Title')).toHaveValue('Standup notes');
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'Standup');
      await user.click(editor.getByRole('button', { name: 'Save' }));
      expect(await editor.findByRole('alert')).toHaveTextContent('Prompt not saved: the Library was updated. Cancel, then edit it again.');
      await waitFor(() => { expect(editor.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'); });

      act(() => { editor.getByRole('button', { name: 'Cancel' }).focus(); });
      await user.keyboard('{Enter}');
      act(() => { screen.getByRole('button', { name: 'Discard' }).focus(); });
      await user.keyboard('{Enter}');
      await waitForElementToBeRemoved(screen.queryByTestId('editor-sheet'), { timeout: 3000 });
      // Read again as the editor closed: the row of the shared id shows Weekly report now
      await screen.findByRole('button', { name: 'Weekly report, 2 uses. Open' });
      expect(screen.queryByRole('button', { name: /^Standup notes, / })).not.toBeInTheDocument();

      expect(screen.getByRole('main', { name: 'Analytics' })).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
      // Nothing written
      expect((await storedPrompts()).map(({ title, content }) => ({ title, content }))).toEqual([
        { title: weekly.title, content: weekly.content },
        { title: standup.title, content: standup.content }
      ]);
    });
  });

  // Work deleted with storage full: it frees fewer bytes than the read's new id would take, so the cards carry the
  // shared id through the deletion, and the Undo of it puts the Library back as it was (My-Prompt-Manager-ejjq)
  describe('the Undo of a deleted Category, landing while the editor is open on one of the two (My-Prompt-Manager-2jk9)', () => {
    const review = prompt('review', 'Code review', 'Review this diff.');

    /** The chip the editor has chosen, by name */
    const chosenChip = (): string | null | undefined =>
      within(within(screen.getByTestId('editor-sheet')).getByRole('radiogroup', { name: 'Category' }))
        .getAllByRole('radio')
        .find(radio => radio.getAttribute('aria-checked') === 'true')
        ?.getAttribute('title');

    /**
     * The Library read with storage full, its three Prompts in Work, then, storage 10 bytes from the quota, Work
     * deleted from its Category sheet, which frees 4 bytes, where Standup notes' new id takes 24, and the editor
     * opened on the card titled `title`, in Uncategorized; from Analytics, on the Most used row of the shared id,
     * two Insertions of it seeded, which shows the last Prompt that bears it, Standup notes. Resolves to the user,
     * and what gives the room back
     */
    const deleteWorkThenEdit = async (title: string, from: 'library' | 'analytics' = 'library'): Promise<{ user: ReturnType<typeof userEvent.setup>; giveRoom: () => void }> => {
      window.location.search = '';
      const use = (): UsageEvent => ({ promptId: SHARED, timestamp: Date.now(), platform: 'claude', categoryId: null });
      await chrome.storage.local.set({ categories, prompts: [weekly, standup, review], ...(from === 'analytics' ? { [USAGE_STORAGE_KEY]: [use(), use()] } : {}) });
      // The first read: storage refuses the new id, so both cards carry the shared one
      const fullToTheByte = refuseGrowthOf('prompts');
      const user = userEvent.setup();
      render(<App />);
      await screen.findByRole('button', { name: 'Edit Standup notes' });
      fullToTheByte();
      const giveRoom = await leaveRoom(10);

      await user.click(screen.getByRole('tab', { name: 'Categories' }));
      await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
      await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
      expect(await notification()).toEqual({ message: 'Category deleted', sub: 'Work' });
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      await screen.findByRole('button', { name: 'Edit Standup notes' });
      // The deletion could not write the new id: both cards still carry the shared one, in Uncategorized
      expect((await storedPrompts()).map(({ id, category }) => ({ id, category }))).toEqual([
        { id: SHARED, category: DEFAULT_CATEGORY },
        { id: SHARED, category: DEFAULT_CATEGORY },
        { id: 'review', category: DEFAULT_CATEGORY }
      ]);

      if (from === 'analytics') {
        await user.click(screen.getByRole('tab', { name: 'Analytics' }));
        const row = await screen.findByRole('button', { name: `${title}, 2 uses. Open` });
        act(() => { row.focus(); });
        await user.keyboard('{Enter}');
      } else {
        await user.click(screen.getByRole('button', { name: `Edit ${title}` }));
      }
      expect(within(await screen.findByTestId('editor-sheet')).getByLabelText('Title')).toHaveValue(title);
      expect(chosenChip()).toBe(DEFAULT_CATEGORY);
      return { user, giveRoom };
    };

    /** Undo, in the room the editor makes for the Notification under its bar; resolves once its read has landed, every card in Work again */
    const undoFromTheEditor = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
      await user.click(within(screen.getByTestId('editor-notification')).getByRole('button', { name: 'Undo' }));
      await waitFor(() => {
        const cards = screen.getAllByTestId('prompt-card');
        expect(cards).toHaveLength(3);
        for (const card of cards) {
          expect(card).toHaveTextContent('Work');
        }
      });
    };

    // The editor followed no Prompt by an id another card bore too, so its chip stayed on Uncategorized, and a Save
    // that fits stored Weekly report back there, the Undo undone without a word (Copilot 4956454300 on PR #887). The
    // id names the first in every read and every writer writes the first: its editor follows it, as before
    // My-Prompt-Manager-2jk9
    it('on the first card, storage still refusing the new id: the chip follows it into Work, and Save keeps it there', async () => {
      const { user } = await deleteWorkThenEdit('Weekly report');

      await undoFromTheEditor(user);

      // The Undo's read still holds both under the shared id
      expect((await storedPrompts()).map(({ id, category }) => ({ id, category }))).toEqual([
        { id: SHARED, category: 'Work' },
        { id: SHARED, category: 'Work' },
        { id: 'review', category: 'Work' }
      ]);
      expect.soft(chosenChip(), 'the chip once the Undo has landed').toBe('Work');
      // A shorter title: a write that fits, Uncategorized's 9 more bytes than Work's included
      const editor = within(screen.getByTestId('editor-sheet'));
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'Weekly');
      await user.click(editor.getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('Prompt saved')).toBeInTheDocument();
      expect((await storedPrompts()).map(({ title, content, category }) => ({ title, content, category }))).toEqual([
        { title: 'Weekly', content: weekly.content, category: 'Work' },
        { title: standup.title, content: standup.content, category: 'Work' },
        { title: review.title, content: review.content, category: 'Work' }
      ]);
    });

    // The second card's editor follows nothing, and storage still refuses Standup notes' new id after the Undo: the id
    // names Weekly report in every read, and Save wrote the second card's title and text, in the Uncategorized its chip
    // still showed, over Weekly report, out of the Work the Undo brought back (Copilot 4957573483 on PR #887)
    it('on the second card, storage still refusing the new id: Save refused, Weekly report Verbatim, in Work', async () => {
      const { user } = await deleteWorkThenEdit('Standup notes');

      await undoFromTheEditor(user);

      expect((await storedPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'review']);
      const editor = within(screen.getByTestId('editor-sheet'));
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'Standup');
      await user.click(editor.getByRole('button', { name: 'Save' }));
      await waitFor(() => { expect(screen.queryByRole('alert') ?? screen.queryByText('Prompt saved')).not.toBeNull(); });

      expect((await storedPrompts()).map(({ title, content, category }) => ({ title, content, category }))).toEqual([
        { title: weekly.title, content: weekly.content, category: 'Work' },
        { title: standup.title, content: standup.content, category: 'Work' },
        { title: review.title, content: review.content, category: 'Work' }
      ]);
      expect(editor.getByRole('alert')).toHaveTextContent('Prompt not saved: the Library was updated. Cancel, then edit it again.');
    });

    // What Edit noted of the id is what Save and Delete pass on: a read that lands while the editor is open, here the
    // Undo's, which room now lets give Standup notes its own id, leaves the shared id naming Weekly report alone.
    // Noted again from that read, the id would pass for Standup notes' own, and the write would reach Weekly report
    // (review round 1 of My-Prompt-Manager-2jk9, My-Prompt-Manager-idcm)
    describe('the second card, a read giving it its own id while the editor is open: what Edit noted is what the write passes on', () => {
      const undoGivingStandupItsId = async (): Promise<ReturnType<typeof userEvent.setup>> => {
        const { user, giveRoom } = await deleteWorkThenEdit('Standup notes');
        giveRoom();

        await undoFromTheEditor(user);

        const stored = await storedPrompts();
        expect(stored.map(({ title }) => title)).toEqual([weekly.title, standup.title, review.title]);
        expect(stored[0].id).toBe(SHARED);
        expect(stored[1].id).not.toBe(SHARED);
        return user;
      };

      const unchanged = [
        { title: weekly.title, content: weekly.content, category: 'Work' },
        { title: standup.title, content: standup.content, category: 'Work' },
        { title: review.title, content: review.content, category: 'Work' }
      ];

      it('Save: refused, Weekly report Verbatim', async () => {
        const user = await undoGivingStandupItsId();
        const editor = within(screen.getByTestId('editor-sheet'));
        await user.clear(editor.getByLabelText('Title'));
        await user.type(editor.getByLabelText('Title'), 'Standup');

        await user.click(editor.getByRole('button', { name: 'Save' }));

        expect(await editor.findByRole('alert')).toHaveTextContent('Prompt not saved: the Library was updated. Cancel, then edit it again.');
        expect((await storedPrompts()).map(({ title, content, category }) => ({ title, content, category }))).toEqual(unchanged);
      });

      it('Delete prompt: refused, nothing deleted', async () => {
        const user = await undoGivingStandupItsId();
        await user.click(screen.getByRole('button', { name: 'Delete prompt' }));

        await user.click(await screen.findByRole('button', { name: /^delete$/i }));

        expect(await screen.findByText('Prompt not deleted')).toBeInTheDocument();
        expect((await storedPrompts()).map(({ title, content, category }) => ({ title, content, category }))).toEqual(unchanged);
      });

      // Opened from Analytics' Most used: its row of the shared id shows Standup notes, the last Prompt that bears it.
      // The Undo's read gives Standup notes its own id, and that row, the same element, shows Weekly report. Closed
      // with no Save refused, the editor gave the keyboard back to that row, so Enter opened Weekly report, a Prompt
      // the user did not choose (Copilot 4957046389 on PR #887)
      it('opened from Analytics\' Most used, then Cancel: the keyboard is on the Analytics content, where Enter opens no Prompt', async () => {
        const { user, giveRoom } = await deleteWorkThenEdit('Standup notes', 'analytics');
        giveRoom();

        await user.click(within(screen.getByTestId('editor-notification')).getByRole('button', { name: 'Undo' }));
        await waitFor(async () => {
          const stored = await storedPrompts();
          expect(stored.map(({ category }) => category)).toEqual(['Work', 'Work', 'Work']);
          expect(stored[1].id).not.toBe(SHARED);
        });
        act(() => { within(screen.getByTestId('editor-sheet')).getByRole('button', { name: 'Cancel' }).focus(); });
        await user.keyboard('{Enter}');
        await editorGone();
        // The row of the shared id, read again, shows Weekly report
        expect(await screen.findByRole('button', { name: 'Weekly report, 2 uses. Open' })).toBeInTheDocument();

        expect(screen.getByRole('main', { name: 'Analytics' })).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
        expect((await storedPrompts()).map(({ title, content, category }) => ({ title, content, category }))).toEqual(unchanged);
      });
    });
  });

  // The sub said "List updated" even when the read after the refusal failed and Error Loading Data took the
  // Library's place (review round 2 of My-Prompt-Manager-ejjq)
  it('the read after the refusal fails: Error Loading Data, and the Notification says only that the Prompt was not deleted', async () => {
    window.location.search = '';
    await chrome.storage.local.set({ categories, prompts: [weekly, standup, old] });
    const giveRoom = refuseGrowthOf('prompts');
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('button', { name: 'Edit Standup notes' });
    giveRoom();
    await leaveRoom(10);
    await deleteFromItsEditor(user, 'Old notes');
    expect(await notification()).toEqual({ message: 'Prompt deleted', sub: 'Old notes' });
    // From here, every read of the Library fails; the failure is logged
    vi.spyOn(StorageManager.getInstance(), 'getPrompts').mockRejectedValue(new Error('IO error: the Library could not be read'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await deleteFromItsEditor(user, 'Standup notes');

    expect(await screen.findByRole('heading', { name: 'Error Loading Data' })).toBeInTheDocument();
    expect(await notification()).toEqual({ message: 'Prompt not deleted', sub: null });
    expect(screen.getByTestId('toast')).toHaveAttribute('data-type', 'warning');
    expect(screen.getByTestId('toast')).not.toHaveTextContent(/updated/i);
    // Nothing deleted
    expect((await storedPrompts()).map(({ title }) => title)).toEqual(['Weekly report', 'Standup notes']);
  });
});
