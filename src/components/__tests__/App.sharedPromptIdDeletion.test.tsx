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
 * While storage still refuses their new ids, each card's Save, Delete and Pin reach its own Prompt, by its rank
 * among those under the id; the second's deleted both, under the first's title, and its Save and Pin wrote the first
 * (My-Prompt-Manager-idcm).
 *
 * StorageManager is the real one over the test storage, full but for a few bytes (leaveRoom).
 */
import { act, render, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import App from '../../App';
import { StorageManager } from '../../services/storage';
import { leaveRoom, refuseGrowthOf } from '../../test/helpers/full-storage';
import { EDITOR_LEAVES, waitForEditorToLeave } from '../../test/utils/editorLeaves';
import { pauseWrite } from '../../test/utils/storageGates';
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
// Created after Weekly report, as two Prompts are: what a card passes on of its id tells them apart by it. Never used
// before it was created, which a write would correct, in more bytes
const standup: Prompt = { ...prompt(SHARED, 'Standup notes', 'List what I did yesterday.'), createdAt: 1_700_000_010_000, lastUsedAt: 1_700_000_010_000 };
const old = prompt('old', 'Old notes', 'O'.repeat(300));

/** What the editor says of a Save refused as the Library was updated since its card was read */
const SAVE_REFUSED = 'Prompt not saved: the Library was updated. Copy your changes, then Cancel and edit it again.';

const storedPrompts = async (): Promise<Prompt[]> => (await chrome.storage.local.get('prompts')).prompts as Prompt[];

/**
 * Resolves once the Library read after a refused write has landed under the card titled `title`, which shows a
 * Prompt whose id another Prompt bears too: its card, keyed by the id and the rank, is another element then.
 * Until then, its Edit opens nothing (My-Prompt-Manager-idcm)
 */
const cardReadAgain = async (title: string, before: HTMLElement): Promise<void> => {
  await waitFor(() => { expect(screen.getByRole('button', { name: `Edit ${title}` })).not.toBe(before); });
};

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

/**
 * The longest a wait for the reason of a refused Save lasts. A save that fails at once holds its busy state
 * RETRY_FAILURE_HOLD_MS (300 ms) from the press, then the editor shows why (302 to 310 ms measured). On Testing
 * Library's default of 1 s, each of these waits failed once the worker was stopped for 1.2 s (My-Prompt-Manager-ed9v)
 */
const REFUSAL_SHOWS = { timeout: 3000 };

/** The Notification of a deletion, a Pin or a Save. A Save's shows as the editor closes, so all have that long to show */
const notification = async (): Promise<{ message: string | null; sub: string | null }> => {
  const toast = await screen.findByTestId('toast', {}, EDITOR_LEAVES);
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

    // Its limit: "Prompt saved" is waited for up to 3 s (EDITOR_LEAVES), 1.7 s into the test, three sheets having left.
    // Were it never to show, the test failed at 4.7 s on a quiet machine, close to the 5 s default, which names no wait
    it('editing the second card: refused in the editor, Weekly report Verbatim; edited again from its card, the Prompt chosen takes the edit', { timeout: 10_000 }, async () => {
      // Standup notes in another Category: the editor keeps it, where it followed the Prompt the shared id names
      const user = await splitByAnEarlierDeletion([weekly, { ...standup, category: 'Docs' }, old, review]);
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const editor = within(await screen.findByTestId('editor-sheet'));
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'Standup notes, edited');
      const reads = vi.mocked(StorageManager.getInstance().getPrompts);
      const readsBefore = reads.mock.calls.length;

      await user.click(editor.getByRole('button', { name: 'Save' }));

      expect(await editor.findByRole('alert', {}, REFUSAL_SHOWS)).toHaveTextContent(SAVE_REFUSED);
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

      const staleCard = screen.getByRole('button', { name: 'Edit Standup notes' });
      await user.click(editor.getByRole('button', { name: 'Cancel' }));
      await user.click(await screen.findByRole('button', { name: 'Discard' }));
      await waitForElementToBeRemoved(screen.queryByTestId('editor-sheet'), { timeout: 3000 });
      expect(reads.mock.calls.length).toBe(readsBefore + 1);
      await cardReadAgain('Standup notes', staleCard);
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const again = within(await screen.findByTestId('editor-sheet'));
      await user.clear(again.getByLabelText('Title'));
      await user.type(again.getByLabelText('Title'), 'Standup notes, edited');
      await user.click(again.getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('Prompt saved', {}, EDITOR_LEAVES)).toBeInTheDocument();
      expect((await storedPrompts()).map(({ title, content }) => ({ title, content }))).toEqual([
        { title: weekly.title, content: weekly.content },
        { title: 'Standup notes, edited', content: standup.content }
      ]);
    });

    // The read as the refused editor closes still running, the second card pressed again: the editor opened on the card
    // as the read before had it, and that read, landing under it, gave Standup notes the id of its own the editor did
    // not know, so "This looks familiar" pointed at Standup notes itself, 100% like it (Copilot on PR #887). That card
    // opens nothing until the read has landed; then its editor opens on the Prompt as stored (My-Prompt-Manager-idcm).
    // Its limit, as above: 2.3 s into the test, "Prompt saved" that never shows ran into the 5 s default
    it('the second card pressed again before the read as the refused editor closed has landed: nothing opens; once it has, its editor, with no Lookalike of itself', { timeout: 10_000 }, async () => {
      const user = await splitByAnEarlierDeletion([weekly, standup, old, review]);
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const refused = within(await screen.findByTestId('editor-sheet'));
      await user.clear(refused.getByLabelText('Title'));
      await user.type(refused.getByLabelText('Title'), 'Standup');
      await user.click(refused.getByRole('button', { name: 'Save' }));
      expect(await refused.findByRole('alert', {}, REFUSAL_SHOWS)).toHaveTextContent(SAVE_REFUSED);
      await waitFor(() => { expect(refused.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled'); });
      // The read as the editor closes reads the Prompts at once, and lands only once released
      const storage = StorageManager.getInstance();
      let release = (): void => undefined;
      const released = new Promise<void>(resolve => { release = resolve; });
      vi.mocked(storage.getPrompts).mockImplementationOnce(async () => {
        const read = await StorageManager.prototype.getPrompts.call(storage);
        await released;
        return read;
      });
      await user.click(refused.getByRole('button', { name: 'Cancel' }));
      await user.click(await screen.findByRole('button', { name: 'Discard' }));
      await waitForElementToBeRemoved(screen.queryByTestId('editor-sheet'), { timeout: 3000 });

      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));

      expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();

      await act(async () => {
        release();
        await released;
        await new Promise(resolve => { setTimeout(resolve, 0); });
      });
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const again = within(await screen.findByTestId('editor-sheet'));
      expect(again.getByLabelText('Title')).toHaveValue('Standup notes');
      // Past the pause before the editor looks for a Lookalike
      await act(async () => { await new Promise(resolve => { setTimeout(resolve, 600); }); });
      expect(screen.queryByRole('region', { name: 'This looks familiar' })).not.toBeInTheDocument();
      await user.type(again.getByLabelText('Content'), ' Today too.');
      await user.click(again.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Prompt saved', {}, EDITOR_LEAVES)).toBeInTheDocument();
      expect((await storedPrompts()).map(({ title, content }) => ({ title, content }))).toEqual([
        { title: weekly.title, content: weekly.content },
        { title: standup.title, content: `${standup.content} Today too.` }
      ]);
    });

    // A Pin pressed on the second card, the id it carries given since to Weekly report alone: it pinned Weekly report
    // (My-Prompt-Manager-idcm). Refused, the Library read again, and pressed again, it pins Standup notes
    it('pinning the second card: refused, nothing pinned, the Library read again; pinned again, Standup notes alone', async () => {
      const user = await splitByAnEarlierDeletion([weekly, standup, old, review]);
      const staleCard = screen.getByRole('button', { name: 'Edit Standup notes' });

      await user.click(screen.getByRole('button', { name: 'Pin Standup notes' }));

      expect(await notification()).toEqual({ message: 'Prompt not pinned', sub: 'Library updated, try again' });
      expect(screen.getByTestId('toast')).toHaveAttribute('data-type', 'warning');
      expect((await storedPrompts()).map(({ pinned }) => pinned)).toEqual([undefined, undefined]);
      await cardReadAgain('Standup notes', staleCard);

      await user.click(screen.getByRole('button', { name: 'Pin Standup notes' }));

      await waitFor(() => { expect(screen.getByRole('button', { name: 'Unpin Standup notes' })).toHaveAttribute('aria-pressed', 'true'); });
      expect(screen.getByRole('button', { name: 'Pin Weekly report' })).toHaveAttribute('aria-pressed', 'false');
      expect((await storedPrompts()).map(({ title, pinned }) => ({ title, pinned }))).toEqual([
        { title: weekly.title, pinned: undefined },
        { title: standup.title, pinned: true }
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
      expect(await refused.findByRole('alert', {}, REFUSAL_SHOWS)).toHaveTextContent(SAVE_REFUSED);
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
      expect(await screen.findByText('Prompt saved', {}, EDITOR_LEAVES)).toBeInTheDocument();
      await waitForEditorToLeave();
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
      await waitForEditorToLeave();
      // The Library read since: Standup notes' card, under its own id, takes its edit
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const split = within(await screen.findByTestId('editor-sheet'));
      await user.clear(split.getByLabelText('Title'));
      await user.type(split.getByLabelText('Title'), 'Standup');
      await user.click(split.getByRole('button', { name: 'Save' }));
      await waitForEditorToLeave();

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
      expect(await editor.findByRole('alert', {}, REFUSAL_SHOWS)).toHaveTextContent(SAVE_REFUSED);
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

  // Storage still too full for any read to give Standup notes its own id: both cards carry the shared one, which names
  // Weekly report to a writer that has nothing else. Delete prompt in the second card's editor deleted both, with no
  // Undo, under "Prompt deleted", "Weekly report"; its Save was refused at each press, as if the Library had changed;
  // its Pin pinned Weekly report; and a write was shown on both cards, Weekly report twice until the next read
  // (My-Prompt-Manager-idcm). Each card's write reaches its own Prompt, by its rank among those under the id
  describe('while storage still refuses their new ids: each card writes its own Prompt (My-Prompt-Manager-idcm)', () => {
    /**
     * The Library read with storage full, then storage 20 bytes from the quota, too few for Standup notes' new id, 24
     * bytes more: both cards carry the shared one, and every writer's read keeps it. Room for a Pin, 14 bytes at most
     */
    const atTheQuota = async (usage: UsageEvent[] = [], prompts: Prompt[] = [weekly, standup, old]): Promise<ReturnType<typeof userEvent.setup>> => {
      window.location.search = '';
      await chrome.storage.local.set({ categories, prompts, ...(usage.length > 0 ? { [USAGE_STORAGE_KEY]: usage } : {}) });
      const fullToTheByte = refuseGrowthOf('prompts');
      const user = userEvent.setup();
      render(<App />);
      await screen.findByRole('button', { name: 'Edit Old notes' });
      fullToTheByte();
      await leaveRoom(20);
      expect((await storedPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'old']);
      return user;
    };

    /** The titles the Library's cards show, in any order */
    const cardTitles = (): string[] =>
      screen.getAllByRole('button', { name: /^Edit / }).map(button => (button.getAttribute('aria-label') ?? '').replace(/^Edit /, '')).sort();

    it('editing the second card: saved on Standup notes alone, Weekly report Verbatim, each on its own card', async () => {
      const user = await atTheQuota();
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const editor = within(await screen.findByTestId('editor-sheet'));
      // Shorter: the write fits
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'Standup');

      await user.click(editor.getByRole('button', { name: 'Save' }));

      expect(await notification()).toEqual({ message: 'Prompt saved', sub: 'Standup' });
      await waitForEditorToLeave();
      expect((await storedPrompts()).map(({ id, title, content }) => ({ id, title, content }))).toEqual([
        { id: SHARED, title: weekly.title, content: weekly.content },
        { id: SHARED, title: 'Standup', content: standup.content },
        { id: 'old', title: old.title, content: old.content }
      ]);
      expect(cardTitles()).toEqual(['Old notes', 'Standup', 'Weekly report']);
    });

    it('editing the first card: saved on Weekly report alone, and the Library shows each Prompt once, not the one saved on both cards', async () => {
      const user = await atTheQuota();
      await user.click(screen.getByRole('button', { name: 'Edit Weekly report' }));
      const editor = within(await screen.findByTestId('editor-sheet'));
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'Weekly');

      await user.click(editor.getByRole('button', { name: 'Save' }));

      expect(await notification()).toEqual({ message: 'Prompt saved', sub: 'Weekly' });
      await waitForEditorToLeave();
      expect(cardTitles()).toEqual(['Old notes', 'Standup notes', 'Weekly']);
      expect((await storedPrompts()).map(({ title, content }) => ({ title, content }))).toEqual([
        { title: 'Weekly', content: weekly.content },
        { title: standup.title, content: standup.content },
        { title: old.title, content: old.content }
      ]);
    });

    it.each([
      { card: 'the second', chosen: standup, left: weekly },
      { card: 'the first', chosen: weekly, left: standup }
    ])('deleting $card card from its editor: that Prompt alone deleted, the Notification naming it; the other stays, Verbatim', async ({ chosen, left }) => {
      const user = await atTheQuota();

      await deleteFromItsEditor(user, chosen.title);

      expect(await notification()).toEqual({ message: 'Prompt deleted', sub: chosen.title });
      expect(screen.getByTestId('toast')).toHaveAttribute('data-type', 'success');
      expect(cardTitles()).toEqual([left.title, 'Old notes'].sort());
      expect((await storedPrompts()).map(({ id, title, content }) => ({ id, title, content }))).toEqual([
        { id: SHARED, title: left.title, content: left.content },
        { id: 'old', title: old.title, content: old.content }
      ]);
    });

    it('pinning the second card: Standup notes alone pinned, Weekly report not, each on its own card', async () => {
      const user = await atTheQuota();

      await user.click(screen.getByRole('button', { name: 'Pin Standup notes' }));

      await waitFor(() => { expect(screen.getByRole('button', { name: 'Unpin Standup notes' })).toHaveAttribute('aria-pressed', 'true'); });
      expect(screen.getByRole('button', { name: 'Pin Weekly report' })).toHaveAttribute('aria-pressed', 'false');
      expect(cardTitles()).toEqual(['Old notes', 'Standup notes', 'Weekly report']);
      expect((await storedPrompts()).map(({ title, pinned }) => ({ title, pinned }))).toEqual([
        { title: weekly.title, pinned: undefined },
        { title: standup.title, pinned: true },
        { title: old.title, pinned: undefined }
      ]);
      expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    });

    // Opened from the Library on an id another card bears too, the editor gives the keyboard back to the card's Edit as
    // it closes, the card being its own (listKeys): the Analytics content takes it only in Analytics, where the Most
    // used row of the id can show another Prompt by then (closeEditor, probe P6b of the review of My-Prompt-Manager-2jk9)
    it('Cancel in the second card\'s editor, opened from the Library: the keyboard back on its Edit', async () => {
      const user = await atTheQuota();
      await user.click(screen.getByRole('button', { name: 'Edit Standup notes' }));
      const editor = within(await screen.findByTestId('editor-sheet'));

      await user.click(editor.getByRole('button', { name: 'Cancel' }));

      await waitForEditorToLeave();
      await waitFor(() => { expect(screen.getByRole('button', { name: 'Edit Standup notes' })).toHaveFocus(); });
    });

    // Opened from Analytics' Most used on the row of the shared id, which shows the last Prompt that bears it, Standup
    // notes: Delete prompt deletes Standup notes alone, and that row, the same element, shows Weekly report. Given to
    // the first Most used row left, as when the Prompt opened has gone, the keyboard was on that row, and Enter opened
    // Weekly report, a Prompt the user did not choose: the Analytics content takes it, as for Cancel (closeEditor)
    it('Delete prompt in the editor opened from Analytics\' Most used: Standup notes alone deleted, the keyboard on the Analytics content, where Enter opens no Prompt', async () => {
      const use = (): UsageEvent => ({ promptId: SHARED, timestamp: Date.now(), platform: 'claude', categoryId: null });
      const user = await atTheQuota([use(), use()]);
      await user.click(screen.getByRole('tab', { name: 'Analytics' }));
      const row = await screen.findByRole('button', { name: 'Standup notes, 2 uses. Open' });
      act(() => { row.focus(); });
      await user.keyboard('{Enter}');
      const editor = within(await screen.findByTestId('editor-sheet'));
      expect(editor.getByLabelText('Title')).toHaveValue('Standup notes');

      await user.click(editor.getByRole('button', { name: 'Delete prompt' }));
      await user.click(await screen.findByRole('button', { name: /^delete$/i }));
      await waitForEditorToLeave();

      expect(await notification()).toEqual({ message: 'Prompt deleted', sub: 'Standup notes' });
      // The row of the shared id shows Weekly report now
      expect(await screen.findByRole('button', { name: 'Weekly report, 2 uses. Open' })).toBeInTheDocument();
      await waitFor(() => { expect(screen.getByRole('main', { name: 'Analytics' })).toHaveFocus(); });
      await user.keyboard('{Enter}');
      expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
      expect((await storedPrompts()).map(({ title }) => title)).toEqual(['Weekly report', 'Old notes']);
    });

    // Two restores of one Backup left copies of one Prompt under the id, apart in their pin or use alone. The row of
    // the shared id shows the second, with the uses counted since App read the Library: a copy of the Library's Prompt,
    // which matched the first as well, so its Save wrote the first and its Delete deleted it
    // (My-Prompt-Manager-4vkx, Codex 5018032860 and Copilot 5018194458 on PR #920)
    describe('opened from Analytics\' Most used on the second of two copies of one Prompt, used since App read the Library', () => {
      const openTheSecondCopy = async (): Promise<ReturnType<typeof userEvent.setup>> => {
        const use = (): UsageEvent => ({ promptId: SHARED, timestamp: Date.now(), platform: 'claude', categoryId: null });
        const user = await atTheQuota([use(), use()], [weekly, { ...weekly, pinned: true }, old]);
        await StorageManager.prototype.incrementUsageCount.call(
          StorageManager.getInstance(), SHARED, { bearers: 2, rank: 1, createdAt: weekly.createdAt }
        );
        await user.click(screen.getByRole('tab', { name: 'Analytics' }));
        await user.click(await screen.findByRole('button', { name: 'Weekly report, 2 uses. Open' }));
        return user;
      };

      it('Save writes the second, the first as stored', async () => {
        const user = await openTheSecondCopy();
        const editor = within(await screen.findByTestId('editor-sheet'));
        await user.clear(editor.getByLabelText('Title'));
        await user.type(editor.getByLabelText('Title'), 'Weekly');

        await user.click(editor.getByRole('button', { name: 'Save' }));

        expect(await notification()).toEqual({ message: 'Prompt saved', sub: 'Weekly' });
        const [first, second] = await storedPrompts();
        expect(first).toEqual(weekly);
        expect(second).toMatchObject({ id: SHARED, title: 'Weekly', content: weekly.content, pinned: true, usageCount: 1 });
      });

      it('Delete prompt deletes the second, the first as stored', async () => {
        const user = await openTheSecondCopy();
        const editor = within(await screen.findByTestId('editor-sheet'));

        await user.click(editor.getByRole('button', { name: 'Delete prompt' }));
        await user.click(await screen.findByRole('button', { name: /^delete$/i }));

        expect(await notification()).toEqual({ message: 'Prompt deleted', sub: 'Weekly report' });
        expect(await storedPrompts()).toEqual([weekly, old]);
      });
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
      // The deletion stamps each Prompt it moves with the time (moveCategoryPrompts), which Chrome writes a byte shorter
      // for each 0 it ends in: 3 Prompts, a time ending in 0000, and it freed 12 bytes more, room for Standup notes'
      // new id, so the cards no longer carried the shared one, 1 run in 22 (My-Prompt-Manager-idcm). A time that ends
      // in no 0 keeps the room this test sets
      const clock = Date.now.bind(Date);
      const now = vi.spyOn(Date, 'now').mockImplementation(() => {
        const time = clock();
        return time % 10 === 0 ? time + 1 : time;
      });
      onTestFinished(() => { now.mockRestore(); });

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

      expect(await screen.findByText('Prompt saved', {}, EDITOR_LEAVES)).toBeInTheDocument();
      expect((await storedPrompts()).map(({ title, content, category }) => ({ title, content, category }))).toEqual([
        { title: 'Weekly', content: weekly.content, category: 'Work' },
        { title: standup.title, content: standup.content, category: 'Work' },
        { title: review.title, content: review.content, category: 'Work' }
      ]);
    });

    // Storage still refuses Standup notes' new id after the Undo: the id names Weekly report in every read, and Save
    // wrote the second card's title and text, in the Uncategorized its chip still showed, over Weekly report, out of the
    // Work the Undo brought back (Copilot 4957573483 on PR #887). My-Prompt-Manager-2jk9 refused that Save, at each
    // press, and its words were false: the Library had not changed, storage was full. The editor now follows the Prompt
    // of the card's rank, and Save writes it (My-Prompt-Manager-idcm)
    it('on the second card, storage still refusing the new id: the chip follows Standup notes into Work, and Save writes it alone, Weekly report Verbatim', async () => {
      const { user } = await deleteWorkThenEdit('Standup notes');

      await undoFromTheEditor(user);

      expect((await storedPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'review']);
      expect.soft(chosenChip(), 'the chip once the Undo has landed').toBe('Work');
      // A shorter title: a write that fits
      const editor = within(screen.getByTestId('editor-sheet'));
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'Standup');
      await user.click(editor.getByRole('button', { name: 'Save' }));

      expect(await screen.findByText('Prompt saved', {}, EDITOR_LEAVES)).toBeInTheDocument();
      expect((await storedPrompts()).map(({ title, content, category }) => ({ title, content, category }))).toEqual([
        { title: weekly.title, content: weekly.content, category: 'Work' },
        { title: 'Standup', content: standup.content, category: 'Work' },
        { title: review.title, content: review.content, category: 'Work' }
      ]);
      expect(screen.getByRole('button', { name: 'Edit Weekly report' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit Standup' })).toBeInTheDocument();
    });

    // Save, no Category picked, leaves it out of the write: the restore's own, landing after the press, put both in
    // Work, and the second's Save, which reaches Standup notes by its rank, keeps it there (My-Prompt-Manager-s4jk)
    it('on the second card, Save pressed while the Undo\'s write is held: Standup notes alone takes the edit, in Work, Weekly report Verbatim', async () => {
      const { user } = await deleteWorkThenEdit('Standup notes');
      const editor = within(screen.getByTestId('editor-sheet'));
      // A shorter title: a write that fits
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'Standup');
      const write = pauseWrite('categories');
      await user.click(within(screen.getByTestId('editor-notification')).getByRole('button', { name: 'Undo' }));
      await act(async () => { await write.reached; });

      await user.click(editor.getByRole('button', { name: 'Save' }));
      await act(async () => { write.resume(); await Promise.resolve(); });

      await editor.findByRole('button', { name: 'Saved' });
      expect.soft(chosenChip(), 'the chip as the editor says Saved').toBe('Work');
      expect((await storedPrompts()).map(({ id, title, content, category }) => ({ id, title, content, category }))).toEqual([
        { id: SHARED, title: weekly.title, content: weekly.content, category: 'Work' },
        { id: SHARED, title: 'Standup', content: standup.content, category: 'Work' },
        { id: 'review', title: review.title, content: review.content, category: 'Work' }
      ]);
    });

    // The save reads the Prompts again too, its Category not being the one shown: with the room its shorter text frees,
    // that read gives Standup notes an id of its own, which the editor, opened on the shared one, does not follow
    it('on the second card, the same with a text short enough to free the room for its new id: the save\'s read gives it, and the chip still says Work as the editor says Saved', async () => {
      const { user } = await deleteWorkThenEdit('Standup notes');
      const editor = within(screen.getByTestId('editor-sheet'));
      await user.clear(editor.getByLabelText('Title'));
      await user.type(editor.getByLabelText('Title'), 'S');
      await user.clear(editor.getByLabelText('Content'));
      await user.type(editor.getByLabelText('Content'), 'x');
      const write = pauseWrite('categories');
      await user.click(within(screen.getByTestId('editor-notification')).getByRole('button', { name: 'Undo' }));
      await act(async () => { await write.reached; });

      await user.click(editor.getByRole('button', { name: 'Save' }));
      await act(async () => { write.resume(); await Promise.resolve(); });

      await editor.findByRole('button', { name: 'Saved' });
      const stored = await storedPrompts();
      expect(stored.map(({ title, content, category }) => ({ title, content, category }))).toEqual([
        { title: weekly.title, content: weekly.content, category: 'Work' },
        { title: 'S', content: 'x', category: 'Work' },
        { title: review.title, content: review.content, category: 'Work' }
      ]);
      expect(stored[0].id).toBe(SHARED);
      expect(stored[1].id).not.toBe(SHARED);
      expect(chosenChip(), 'the chip as the editor says Saved').toBe('Work');
      expect(editor.queryByRole('region', { name: /This looks familiar/ })).not.toBeInTheDocument();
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

        expect(await editor.findByRole('alert', {}, REFUSAL_SHOWS)).toHaveTextContent(SAVE_REFUSED);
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
        await waitForEditorToLeave();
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
