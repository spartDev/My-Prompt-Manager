/**
 * A Prompt deleted from the editor while its write runs (My-Prompt-Manager-y1k1). The deletion takes the
 * Prompt out of what the popup shows in the commit that closes the editor: its card, its Category's pill
 * when it was the last Prompt of its Category, its Most used row in Analytics. They stay gone at every
 * commit until the write ends; a write that fails brings them back with its failure Notification, never
 * before it.
 *
 * Before, the deletion was a useOptimistic update made in a synchronous transition, which ended in the
 * commit after it: the pill and the Most used row came back in that commit and went again once the write
 * had landed, a flicker as long as the write, and the keyboard on All followed the pill back.
 *
 * StorageManager is the real one over the test storage; the write is held, a real one (pauseWrite) when it
 * lands, a refused one when it fails. Each test reads every commit from the press of Delete in the editor's
 * confirmation, through a Profiler as keyboardAtCommits reads the keyboard: what of the deleted Prompt it
 * shows, and the keyboard, never on the document, nor on a control of the leaving sheet or a disabled one.
 */
import { act, render, screen, waitForElementToBeRemoved, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Profiler, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { useUsageStats } from '../../hooks/useUsageStats';
import { getMockStorageManager } from '../../test/mocks';
import { type KeyboardAtCommits, keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { pauseWrite } from '../../test/utils/storageGates';
import type { Category, Prompt, UsageEvent } from '../../types';
import type { UseUsageStatsReturn } from '../../types/hooks';

vi.mock('../../hooks/useUsageStats', () => ({
  useUsageStats: vi.fn()
}));

const categories: Category[] = [
  { id: 'default', name: 'Uncategorized', color: '#888888' },
  { id: 'work', name: 'Work', color: '#ff00ff' }
];

const prompt = (id: string, title: string, category: string): Prompt => ({
  id,
  title,
  content: `Content of ${title}`,
  category,
  createdAt: 1,
  updatedAt: 1
});

/** The Prompt deleted, the one Prompt of Work */
const draft = prompt('p1', 'Draft email', 'Work');
/** The Prompt that stays */
const plan = prompt('p2', 'Plan the week', 'Uncategorized');

const FAILURE = "Couldn't delete Prompt";
const DRAFT_ROW = 'Draft email, 2 uses. Open';
const PLAN_ROW = 'Plan the week, 1 use. Open';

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

/** What of the deleted Prompt a commit shows, and whether the Notification of a failed deletion shows */
interface Shown {
  card: boolean;
  pill: boolean;
  row: boolean;
  failure: boolean;
}

/**
 * What each commit shows from the one that closes the editor, read in the layout phase of the commit by a
 * Profiler's onRender, where keyboardAtCommits reads the keyboard: the deleted Prompt's card (its Edit),
 * Work's pill in the Library filter, its Most used row, and the failure Notification. A commit before,
 * the editor still open over the Section where they all still are, is not read
 */
const shownAtCommits = (): { wrap: (tree: ReactNode) => ReactElement; start: () => void; read: Shown[] } => {
  let watching = false;
  const read: Shown[] = [];
  const onRender = (): void => {
    if (!watching || document.querySelector('[data-testid="editor-sheet"]:not([inert])') !== null) { return; }
    read.push({
      card: document.querySelector(`[aria-label="Edit ${draft.title}"]`) !== null,
      pill: document.querySelector('[data-testid="library-filter-category:work"]') !== null,
      row: document.querySelector(`[aria-label="${DRAFT_ROW}"]`) !== null,
      failure: document.querySelector('[data-testid="toast-message"]')?.textContent === FAILURE
    });
  };
  return {
    wrap: (tree) => <Profiler id="shown-at-commits" onRender={onRender}>{tree}</Profiler>,
    start: () => { watching = true; },
    read
  };
};

/** The App over the test storage, holding Draft email and Plan the week, under both probes */
const renderApp = async (): Promise<{ keyboard: KeyboardAtCommits; shown: ReturnType<typeof shownAtCommits> }> => {
  await chrome.storage.local.set({ prompts: [draft, plan], categories });
  const keyboard = keyboardAtCommits();
  const shown = shownAtCommits();
  render(keyboard.wrap(shown.wrap(<App />)));
  await screen.findByRole('button', { name: `Edit ${draft.title}` });
  return { keyboard, shown };
};

const libraryFilterPill = (name: string): HTMLElement =>
  within(screen.getByRole('radiogroup', { name: 'Library filter' })).getByRole('radio', { name });

/** The write of the deletion refused once the test says so: held until then */
const holdARefusedDeletion = (): { refuse: () => void } => {
  const held = { refuse: (): void => undefined };
  vi.mocked(getMockStorageManager().deletePrompt).mockImplementationOnce(() => new Promise<void>((_, reject) => {
    held.refuse = () => { reject(new Error('Storage write failed')); };
  }));
  return held;
};

/** Delete prompt in the open editor, then Delete in its confirmation, with both probes started before the last press */
const deleteFromTheEditor = async (
  user: ReturnType<typeof userEvent.setup>,
  probes: { keyboard: KeyboardAtCommits; shown: ReturnType<typeof shownAtCommits> }
): Promise<void> => {
  await user.click(await screen.findByRole('button', { name: 'Delete prompt' }));
  const confirm = await screen.findByRole('button', { name: /^delete$/i });
  probes.keyboard.start();
  probes.shown.start();
  await user.click(confirm);
  const sheet = screen.queryByTestId('editor-sheet');
  if (sheet !== null) {
    await waitForElementToBeRemoved(sheet, { timeout: 3000 });
  }
};

const expectNeverOnTheDocument = (keyboard: KeyboardAtCommits): void => {
  expect(keyboard.commits()).toBeGreaterThan(0);
  expect(keyboard.onDocument()).toEqual([]);
  expect(keyboard.onInert()).toEqual([]);
  expect(keyboard.onDisabled()).toEqual([]);
};

/** The commits that showed any of the deleted Prompt */
const showingIt = (read: Shown[]): Shown[] => read.filter(commit => commit.card || commit.pill || commit.row);

describe('App: a Prompt deleted from the editor while its write runs (My-Prompt-Manager-y1k1)', () => {
  beforeEach(() => {
    window.location.search = '';
    vi.mocked(useUsageStats).mockReturnValue(usage());
  });

  describe('the write lands', () => {
    it.each([
      { filter: 'All' },
      { filter: 'Work' }
    ] as const)('in the Library on $filter, the last Prompt of Work: its card and Work\'s pill leave in the commit that closes the editor and never come back, All with the keyboard throughout', async ({ filter }) => {
      const user = userEvent.setup();
      const probes = await renderApp();
      await user.click(libraryFilterPill(filter));
      await user.click(screen.getByRole('button', { name: `Edit ${draft.title}` }));
      const write = pauseWrite('prompts');

      await deleteFromTheEditor(user, probes);
      await write.reached;

      // The write is held: the Library shows the Prompt left, not its loading state (My-Prompt-Manager-21d9),
      // Work's pill gone, All active with the keyboard
      expect(screen.queryByText('Loading your prompts...')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: `Edit ${plan.title}` })).toBeInTheDocument();
      expect(within(screen.getByRole('radiogroup', { name: 'Library filter' })).queryByRole('radio', { name: 'Work' })).not.toBeInTheDocument();
      expect(libraryFilterPill('All')).toBeChecked();
      expect(libraryFilterPill('All')).toHaveFocus();
      const whileHeld = probes.shown.read.length;
      expect(whileHeld).toBeGreaterThan(0);

      await act(async () => { write.resume(); });
      expect(await screen.findByTestId('toast')).toHaveTextContent('Prompt deleted');

      expect(probes.shown.read.length).toBeGreaterThan(whileHeld);
      expect(showingIt(probes.shown.read)).toEqual([]);
      expect(screen.getByRole('button', { name: `Edit ${plan.title}` })).toBeInTheDocument();
      expect(libraryFilterPill('All')).toBeChecked();
      expect(libraryFilterPill('All')).toHaveFocus();
      expectNeverOnTheDocument(probes.keyboard);
      const stored = (await chrome.storage.local.get('prompts')).prompts as Prompt[];
      expect(stored.map(({ id }) => id)).toEqual([plan.id]);
    });

    it('in Analytics, opened from Most used: its row leaves in the commit that closes the editor and never comes back, the next row with the keyboard throughout', async () => {
      const user = userEvent.setup();
      const probes = await renderApp();
      await user.click(screen.getByRole('tab', { name: 'Analytics' }));
      await user.click(await screen.findByRole('button', { name: DRAFT_ROW }));
      const write = pauseWrite('prompts');

      await deleteFromTheEditor(user, probes);
      await write.reached;

      const next = screen.getByRole('button', { name: PLAN_ROW });
      expect(screen.queryByRole('button', { name: DRAFT_ROW })).not.toBeInTheDocument();
      expect(next).toHaveFocus();
      const whileHeld = probes.shown.read.length;
      expect(whileHeld).toBeGreaterThan(0);

      await act(async () => { write.resume(); });
      expect(await screen.findByTestId('toast')).toHaveTextContent('Prompt deleted');

      expect(probes.shown.read.length).toBeGreaterThan(whileHeld);
      expect(showingIt(probes.shown.read)).toEqual([]);
      expect(next).toHaveFocus();
      expectNeverOnTheDocument(probes.keyboard);
    });
  });

  describe('the write fails', () => {
    it('in the Library on Work, the last Prompt of Work: gone while the write runs, its card and Work\'s pill come back with the failure Notification, never before it, and the keyboard All took follows Work\'s pill back', async () => {
      const user = userEvent.setup();
      const probes = await renderApp();
      await user.click(libraryFilterPill('Work'));
      await user.click(screen.getByRole('button', { name: `Edit ${draft.title}` }));
      const write = holdARefusedDeletion();

      await deleteFromTheEditor(user, probes);

      expect(within(screen.getByRole('radiogroup', { name: 'Library filter' })).queryByRole('radio', { name: 'Work' })).not.toBeInTheDocument();
      expect(libraryFilterPill('All')).toHaveFocus();
      expect(probes.shown.read.length).toBeGreaterThan(0);
      expect(showingIt(probes.shown.read)).toEqual([]);

      await act(async () => { write.refuse(); });
      expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE);

      // Back in the commit that shows the Notification, or after it: never without it
      await screen.findByRole('button', { name: `Edit ${draft.title}` });
      const back = showingIt(probes.shown.read);
      expect(back.length).toBeGreaterThan(0);
      expect(back.filter(commit => !commit.failure)).toEqual([]);
      const work = libraryFilterPill('Work');
      expect(work).toBeChecked();
      expect(work).toHaveFocus();
      expect(screen.getByRole('button', { name: `Edit ${draft.title}` })).toBeInTheDocument();
      expect(screen.queryByText(/error loading data/i)).not.toBeInTheDocument();
      expectNeverOnTheDocument(probes.keyboard);
    });

    it('in Analytics, opened from Most used: gone while the write runs, its row comes back with the failure Notification, never before it, the next row keeping the keyboard', async () => {
      const user = userEvent.setup();
      const probes = await renderApp();
      await user.click(screen.getByRole('tab', { name: 'Analytics' }));
      await user.click(await screen.findByRole('button', { name: DRAFT_ROW }));
      const write = holdARefusedDeletion();

      await deleteFromTheEditor(user, probes);

      const next = screen.getByRole('button', { name: PLAN_ROW });
      expect(next).toHaveFocus();
      expect(probes.shown.read.length).toBeGreaterThan(0);
      expect(showingIt(probes.shown.read)).toEqual([]);

      await act(async () => { write.refuse(); });
      expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE);

      await screen.findByRole('button', { name: DRAFT_ROW });
      const back = showingIt(probes.shown.read);
      expect(back.length).toBeGreaterThan(0);
      expect(back.filter(commit => !commit.failure)).toEqual([]);
      expect(next).toHaveFocus();
      expectNeverOnTheDocument(probes.keyboard);
    });
  });
});
