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
 * StorageManager is the real one over the test storage, full but for a few bytes (leaveRoom).
 */
import { render, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { StorageManager } from '../../services/storage';
import { leaveRoom, refuseGrowthOf } from '../../test/helpers/full-storage';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';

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
      expect((await storedPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'old', 'review']);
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
