/**
 * Where the keyboard goes as the Prompt editor closes (My-Prompt-Manager-dfai): Delete prompt, Cancel,
 * Discard, or Save once "Saved" has shown. The commit that closes the editor makes its sheet inert for
 * the 340 ms of its exit, which takes the keyboard off its controls, and the Section beneath reachable
 * again. The keyboard is handed on in that same commit:
 *
 * - to what opened the editor, still there: New, a card's Edit, a Most used row;
 * - once that has gone (its Prompt deleted, its card edited out of the active Library filter, the empty
 *   Library's main action once the first Prompt is written), or when no element had the keyboard as the
 *   editor opened (after the Welcome's Start empty), to the Section's landing: in the Library, the active
 *   Library filter's pill, or "Write your first prompt"; in Analytics, the first Most used row left, or
 *   the Analytics content.
 *
 * Each test reads the keyboard at every commit (keyboardAtCommits), from the press that closes the
 * editor until the sheet has left and the write has ended: none ends with it on the document, nor on a
 * control of the leaving sheet, which Chrome takes it off as the sheet turns inert. Before, the way back
 * ran in a passive effect once the sheet had left, and the keyboard was on the document up to 350 ms.
 */
import { act, render, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { useUsageStats } from '../../hooks/useUsageStats';
import { getMockStorageManager } from '../../test/mocks';
import { EDITOR_LEAVES } from '../../test/utils/editorLeaves';
import { type KeyboardAtCommits, keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import type { Category, Prompt, UsageEvent } from '../../types';
import type { UseUsageStatsReturn } from '../../types/hooks';
import { WELCOME_KEY } from '../../welcome/storage';
import { WHATS_NEW_KEY } from '../../whatsNew/storage';

vi.mock('../../hooks/useUsageStats', () => ({
  useUsageStats: vi.fn()
}));

const categories: Category[] = [
  { id: 'default', name: 'Uncategorized', color: '#888888' },
  { id: 'work', name: 'Work', color: '#ff00ff' }
];

const prompt = (id: string, title: string): Prompt => ({
  id,
  title,
  content: `Content of ${title}`,
  category: 'Work',
  createdAt: 1,
  updatedAt: 1
});

const draft = prompt('p1', 'Draft email');
const plan = prompt('p2', 'Plan the week');

const use = (promptId: string): UsageEvent => ({ promptId, timestamp: Date.now(), platform: 'claude', categoryId: null });

/** Analytics: Draft email used twice, Plan the week once, so Draft email is the first Most used row */
const usage = (): UseUsageStatsReturn => ({
  stats: { totalUses: 3, dailyUsage: [], timeOfDayDistribution: [] },
  history: [use(draft.id), use(draft.id), use(plan.id)],
  prompts: [draft, plan],
  categories: [],
  loading: false,
  error: null,
  refresh: vi.fn(),
  clearHistory: vi.fn()
});

/** The App over the test storage, holding Draft email and Plan the week unless told otherwise, under the probe */
const renderApp = async (prompts: Prompt[] = [draft, plan]): Promise<KeyboardAtCommits> => {
  await chrome.storage.local.set({ prompts, categories });
  const keyboard = keyboardAtCommits();
  render(keyboard.wrap(<App />));
  await screen.findByRole('button', { name: `Edit ${draft.title}` });
  return keyboard;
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

/** The element with the keyboard as the editor has closed, its sheet still leaving, inert */
const keyboardWhileTheSheetLeaves = (): Element | null => {
  expect(screen.getByTestId('editor-sheet')).toHaveAttribute('inert');
  return document.activeElement;
};

/**
 * Some commits read since start(), and none ended with the keyboard on the document, nor on a control of
 * the leaving sheet, inert: Chrome takes it off there at its next frame, and the sheet leaves over 21
 */
const expectNeverOnTheDocument = (keyboard: KeyboardAtCommits): void => {
  expect(keyboard.commits()).toBeGreaterThan(0);
  expect(keyboard.onDocument()).toEqual([]);
  expect(keyboard.onInert()).toEqual([]);
};

/** Enter held on the focused control that closes the editor: down, two repeats of the key, then let go */
const holdEnter = (user: ReturnType<typeof userEvent.setup>): Promise<void> => user.keyboard('{Enter>3/}');

/**
 * The repeats of the held Enter pressed nothing: the sheet is still the one leaving, inert (a repeat on
 * Edit, New or a Most used row would open the editor again, and it would no longer be), then it is gone,
 * and the landing has kept the keyboard
 */
const expectTheRepeatsPressedNothing = async (landing: HTMLElement): Promise<void> => {
  expect(screen.getByTestId('editor-sheet')).toHaveAttribute('inert');
  expect(landing).toHaveFocus();
  await waitForTheSheetToLeave();
  expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
  expect(landing).toHaveFocus();
};

describe('App: the keyboard as the Prompt editor closes (My-Prompt-Manager-dfai)', () => {
  beforeEach(() => {
    window.location.search = '';
    vi.mocked(useUsageStats).mockReturnValue(usage());
  });

  describe('in the Library', () => {
    it('Delete prompt, from the keyboard: the active Library filter\'s pill, All, takes it in the commit that closes the editor, and keeps it while the sheet leaves and the deletion is written', async () => {
      const user = userEvent.setup();
      const keyboard = await renderApp();
      screen.getByRole('button', { name: `Edit ${draft.title}` }).focus();
      await user.keyboard('{Enter}');
      (await screen.findByRole('button', { name: 'Delete prompt' })).focus();
      await user.keyboard('{Enter}');
      (await screen.findByRole('button', { name: /^delete$/i })).focus();
      keyboard.start();

      await user.keyboard('{Enter}');
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();
      await waitFor(() => { expect(screen.getByRole('button', { name: `Edit ${plan.title}` })).toBeInTheDocument(); });

      expectNeverOnTheDocument(keyboard);
      expect(screen.queryByRole('button', { name: `Edit ${draft.title}` })).not.toBeInTheDocument();
      expect(whileLeaving).toBe(libraryFilterPill('All'));
      expect(libraryFilterPill('All')).toHaveFocus();
    });

    it('Delete prompt, the last of the Library, its write held: All takes it in the commit that closes the editor, then "Write your first prompt" in the commit that shows the empty Library', async () => {
      let finishDelete: () => void = () => undefined;
      vi.mocked(getMockStorageManager().deletePrompt).mockImplementationOnce(() => new Promise<void>((resolve) => { finishDelete = resolve; }));
      const user = userEvent.setup();
      const keyboard = await renderApp([draft]);
      await user.click(screen.getByRole('button', { name: `Edit ${draft.title}` }));
      await user.click(await screen.findByRole('button', { name: 'Delete prompt' }));
      const confirm = await screen.findByRole('button', { name: /^delete$/i });
      keyboard.start();

      await user.click(confirm);
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();
      const whileWritten = document.activeElement;
      const all = libraryFilterPill('All');
      await act(async () => { finishDelete(); });
      const writeFirst = await screen.findByRole('button', { name: /write your first prompt/i });

      expectNeverOnTheDocument(keyboard);
      expect(whileLeaving).toBe(all);
      expect(whileWritten).toBe(all);
      expect(writeFirst).toHaveFocus();
    });

    it('Cancel: the card\'s Edit that opened the editor takes it back in the commit that closes the editor', async () => {
      const user = userEvent.setup();
      const keyboard = await renderApp();
      const edit = screen.getByRole('button', { name: `Edit ${draft.title}` });
      await user.click(edit);
      const cancel = await screen.findByRole('button', { name: 'Cancel' });
      keyboard.start();

      await user.click(cancel);
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();

      expectNeverOnTheDocument(keyboard);
      expect(whileLeaving).toBe(edit);
      expect(edit).toHaveFocus();
    });

    it('Discard, the changes given up: New, which opened the editor, takes it back in the commit that closes the editor', async () => {
      const user = userEvent.setup();
      const keyboard = await renderApp();
      const newPrompt = screen.getByRole('button', { name: 'Add new prompt' });
      await user.click(newPrompt);
      await user.type(await screen.findByLabelText('Content'), 'Half a thought');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      const discard = await screen.findByRole('button', { name: 'Discard' });
      keyboard.start();

      await user.click(discard);
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();

      expectNeverOnTheDocument(keyboard);
      expect(whileLeaving).toBe(newPrompt);
      expect(newPrompt).toHaveFocus();
    });

    it('Save of a new Prompt: New takes it back as the editor closes after "Saved"', async () => {
      const user = userEvent.setup();
      const keyboard = await renderApp();
      const newPrompt = screen.getByRole('button', { name: 'Add new prompt' });
      await user.click(newPrompt);
      await user.type(await screen.findByLabelText(/title/i), 'Greeting');
      await user.type(screen.getByLabelText('Content'), 'Hello testers');
      const save = screen.getByRole('button', { name: 'Save' });
      keyboard.start();

      await user.click(save);
      expect(await screen.findByTestId('toast', {}, EDITOR_LEAVES)).toHaveTextContent('Prompt created');
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();

      expectNeverOnTheDocument(keyboard);
      expect(screen.getByRole('button', { name: 'Edit Greeting' })).toBeInTheDocument();
      expect(whileLeaving).toBe(newPrompt);
      expect(newPrompt).toHaveFocus();
    });

    it('Save of the first Prompt, from "Write your first prompt": the empty Library gone with it, All takes it as the editor closes after "Saved"', async () => {
      const user = userEvent.setup();
      await chrome.storage.local.set({ prompts: [], categories });
      const keyboard = keyboardAtCommits();
      render(keyboard.wrap(<App />));
      await user.click(await screen.findByRole('button', { name: /write your first prompt/i }));
      await user.type(await screen.findByLabelText(/title/i), 'Greeting');
      await user.type(screen.getByLabelText('Content'), 'Hello testers');
      const save = screen.getByRole('button', { name: 'Save' });
      keyboard.start();

      await user.click(save);
      expect(await screen.findByTestId('toast', {}, EDITOR_LEAVES)).toHaveTextContent('Prompt created');
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();

      expectNeverOnTheDocument(keyboard);
      expect(whileLeaving).toBe(libraryFilterPill('All'));
      expect(libraryFilterPill('All')).toHaveFocus();
    });

    it('Save of an edit: the card\'s Edit takes it back as the editor closes after "Saved"', async () => {
      const user = userEvent.setup();
      const keyboard = await renderApp();
      const edit = screen.getByRole('button', { name: `Edit ${draft.title}` });
      await user.click(edit);
      await user.type(await screen.findByLabelText('Content'), ' and more');
      const save = screen.getByRole('button', { name: 'Save' });
      keyboard.start();

      await user.click(save);
      expect(await screen.findByTestId('toast', {}, EDITOR_LEAVES)).toHaveTextContent('Prompt saved');
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();

      expectNeverOnTheDocument(keyboard);
      expect(whileLeaving).toBe(edit);
      expect(edit).toHaveFocus();
    });

    it('Save of an edit that takes the Prompt out of the active Library filter: its card gone, Work\'s pill takes it as the editor closes after "Saved"', async () => {
      const user = userEvent.setup();
      const keyboard = await renderApp();
      await user.click(libraryFilterPill('Work'));
      await user.click(screen.getByRole('button', { name: `Edit ${draft.title}` }));
      await user.click(within(await screen.findByTestId('editor-sheet')).getByRole('radio', { name: 'Uncategorized' }));
      const save = screen.getByRole('button', { name: 'Save' });
      keyboard.start();

      await user.click(save);
      expect(await screen.findByTestId('toast', {}, EDITOR_LEAVES)).toHaveTextContent('Prompt saved');
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();

      expectNeverOnTheDocument(keyboard);
      expect(screen.queryByRole('button', { name: `Edit ${draft.title}` })).not.toBeInTheDocument();
      expect(whileLeaving).toBe(libraryFilterPill('Work'));
      expect(libraryFilterPill('Work')).toHaveFocus();
    });
  });

  // Start empty opens the editor 250 ms after the Welcome has left, the keyboard on no element meanwhile:
  // nothing opened the editor to take it back, so the empty Library's main action takes it
  it('after the Welcome\'s Start empty, Escape on the unchanged editor: "Write your first prompt" takes it in the commit that closes the editor', async () => {
    await chrome.storage.local.set({
      prompts: [],
      categories,
      [WELCOME_KEY]: { status: 'pending', step: 2, packs: [] },
      [WHATS_NEW_KEY]: { installedVersion: '2.0.0' }
    });
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<App />));
    const startEmpty = await screen.findByTestId('welcome-primary');
    expect(startEmpty).toHaveTextContent('Start empty');
    await user.click(startEmpty);
    const sheet = await screen.findByTestId('editor-sheet', {}, { timeout: 2000 });
    await waitFor(() => { expect(within(sheet).getByLabelText(/title/i)).toHaveFocus(); });
    keyboard.start();

    await user.keyboard('{Escape}');
    const whileLeaving = keyboardWhileTheSheetLeaves();
    await waitForTheSheetToLeave();

    expectNeverOnTheDocument(keyboard);
    const writeFirst = screen.getByRole('button', { name: /write your first prompt/i });
    expect(whileLeaving).toBe(writeFirst);
    expect(writeFirst).toHaveFocus();
  });

  describe('in Analytics', () => {
    const openFromMostUsed = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
      await user.click(screen.getByRole('tab', { name: 'Analytics' }));
      const row = await screen.findByRole('button', { name: 'Draft email, 2 uses. Open' });
      await user.click(row);
      await screen.findByRole('button', { name: 'Delete prompt' });
      return row;
    };

    it('Delete prompt: the first Most used row left takes it in the commit that closes the editor', async () => {
      const user = userEvent.setup();
      const keyboard = await renderApp();
      await openFromMostUsed(user);
      await user.click(screen.getByRole('button', { name: 'Delete prompt' }));
      const confirm = await screen.findByRole('button', { name: /^delete$/i });
      keyboard.start();

      await user.click(confirm);
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();
      await waitFor(() => { expect(screen.queryByRole('button', { name: 'Draft email, 2 uses. Open' })).not.toBeInTheDocument(); });

      expectNeverOnTheDocument(keyboard);
      const next = screen.getByRole('button', { name: 'Plan the week, 1 use. Open' });
      expect(whileLeaving).toBe(next);
      expect(next).toHaveFocus();
    });

    it('Delete prompt, the only Prompt Most used lists: the Analytics content takes it in the commit that closes the editor', async () => {
      vi.mocked(useUsageStats).mockReturnValue({ ...usage(), history: [use(draft.id), use(draft.id)] });
      const user = userEvent.setup();
      const keyboard = await renderApp();
      await openFromMostUsed(user);
      await user.click(screen.getByRole('button', { name: 'Delete prompt' }));
      const confirm = await screen.findByRole('button', { name: /^delete$/i });
      keyboard.start();

      await user.click(confirm);
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();
      await waitFor(() => { expect(screen.queryByRole('button', { name: 'Draft email, 2 uses. Open' })).not.toBeInTheDocument(); });

      expectNeverOnTheDocument(keyboard);
      const content = screen.getByRole('main', { name: 'Analytics' });
      expect(whileLeaving).toBe(content);
      expect(content).toHaveFocus();
    });

    it('Cancel: the Most used row that opened the editor takes it back in the commit that closes the editor', async () => {
      const user = userEvent.setup();
      const keyboard = await renderApp();
      const row = await openFromMostUsed(user);
      const cancel = screen.getByRole('button', { name: 'Cancel' });
      keyboard.start();

      await user.click(cancel);
      const whileLeaving = keyboardWhileTheSheetLeaves();
      await waitForTheSheetToLeave();

      expectNeverOnTheDocument(keyboard);
      expect(whileLeaving).toBe(row);
      expect(row).toHaveFocus();
    });
  });

  // The landing has the keyboard in the commit that closes the editor, before the key that closed it is
  // let go: the repeats of an Enter held there would press it, and Edit, New or a Most used row would open
  // the editor again. They press nothing until the key is let go (ignoreHeldEnter)
  describe('an Enter held on the control that closes the editor: its repeats press nothing', () => {
    const openWithEnter = async (user: ReturnType<typeof userEvent.setup>, opener: HTMLElement): Promise<void> => {
      act(() => { opener.focus(); });
      await user.keyboard('{Enter}');
      await screen.findByRole('button', { name: 'Cancel' });
    };

    const changeTheContent = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
      await user.type(screen.getByLabelText('Content'), ' and more');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      return screen.findByRole('button', { name: 'Discard' });
    };

    const deleteConfirmation = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
      await user.click(screen.getByRole('button', { name: 'Delete prompt' }));
      return screen.findByRole('button', { name: /^delete$/i });
    };

    describe('in the Library', () => {
      it('on Cancel: the card\'s Edit keeps the keyboard, and the editor stays closed', async () => {
        const user = userEvent.setup();
        await renderApp();
        const edit = screen.getByRole('button', { name: `Edit ${draft.title}` });
        await openWithEnter(user, edit);
        act(() => { screen.getByRole('button', { name: 'Cancel' }).focus(); });

        await holdEnter(user);

        await expectTheRepeatsPressedNothing(edit);
      });

      it('on Discard: New keeps the keyboard, and the editor stays closed', async () => {
        const user = userEvent.setup();
        await renderApp();
        const newPrompt = screen.getByRole('button', { name: 'Add new prompt' });
        await openWithEnter(user, newPrompt);
        const discard = await changeTheContent(user);
        act(() => { discard.focus(); });

        await holdEnter(user);

        await expectTheRepeatsPressedNothing(newPrompt);
      });

      // All pressed again leaves the Library as it is: this one passes without the guard too, and says
      // the guard keeps the landing and the deletion as they are
      it('on Delete\'s confirmation: All keeps the keyboard, and the Prompt is deleted', async () => {
        const user = userEvent.setup();
        await renderApp();
        await openWithEnter(user, screen.getByRole('button', { name: `Edit ${draft.title}` }));
        const confirm = await deleteConfirmation(user);
        act(() => { confirm.focus(); });

        await holdEnter(user);

        await expectTheRepeatsPressedNothing(libraryFilterPill('All'));
        await waitFor(() => { expect(screen.queryByRole('button', { name: `Edit ${draft.title}` })).not.toBeInTheDocument(); });
        expect(libraryFilterPill('All')).toHaveFocus();
      });
    });

    describe('in Analytics', () => {
      const mostUsedRow = async (user: ReturnType<typeof userEvent.setup>, name: string): Promise<HTMLElement> => {
        await user.click(screen.getByRole('tab', { name: 'Analytics' }));
        return screen.findByRole('button', { name });
      };

      it('on Cancel: the Most used row keeps the keyboard, and the editor stays closed', async () => {
        const user = userEvent.setup();
        await renderApp();
        const row = await mostUsedRow(user, 'Draft email, 2 uses. Open');
        await openWithEnter(user, row);
        act(() => { screen.getByRole('button', { name: 'Cancel' }).focus(); });

        await holdEnter(user);

        await expectTheRepeatsPressedNothing(row);
      });

      it('on Discard: the Most used row keeps the keyboard, and the editor stays closed', async () => {
        const user = userEvent.setup();
        await renderApp();
        const row = await mostUsedRow(user, 'Draft email, 2 uses. Open');
        await openWithEnter(user, row);
        const discard = await changeTheContent(user);
        act(() => { discard.focus(); });

        await holdEnter(user);

        await expectTheRepeatsPressedNothing(row);
      });

      it('on Delete\'s confirmation: the first Most used row left keeps the keyboard, and the editor stays closed', async () => {
        const user = userEvent.setup();
        await renderApp();
        await openWithEnter(user, await mostUsedRow(user, 'Draft email, 2 uses. Open'));
        const confirm = await deleteConfirmation(user);
        act(() => { confirm.focus(); });

        await holdEnter(user);

        await expectTheRepeatsPressedNothing(screen.getByRole('button', { name: 'Plan the week, 1 use. Open' }));
      });
    });
  });
});
