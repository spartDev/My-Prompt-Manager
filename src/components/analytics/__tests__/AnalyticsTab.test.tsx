/**
 * AnalyticsTab (Atelier 1C): the hero with its weekday bars, Top platform and Top category, Most
 * used, Tidy up, and Clear history. The computations themselves are tested in usageInsights.test.ts.
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useDuplicateGroups } from '../../../hooks/useDuplicateGroups';
import { useUsageStats } from '../../../hooks/useUsageStats';
import { buildPrompt } from '../../../test/builders/buildPrompt';
import { keyboardAtCommits } from '../../../test/utils/keyboardAtCommits';
import { FILL_EDGE_FORCED_COLORS } from '../../../theme/forcedColors';
import type { UsageEvent } from '../../../types';
import type { UsageStats, UseUsageStatsReturn } from '../../../types/hooks';
import AnalyticsTab from '../AnalyticsTab';

vi.mock('../../../hooks/useUsageStats', () => ({
  useUsageStats: vi.fn()
}));
vi.mock('../../../hooks/useDuplicateGroups', () => ({
  useDuplicateGroups: vi.fn()
}));

const mockUseUsageStats = vi.mocked(useUsageStats);
const mockUseDuplicateGroups = vi.mocked(useDuplicateGroups);

// 2026-11-03 is a Tuesday
const TUE = new Date(2026, 10, 3, 12).getTime();
const WED = new Date(2026, 10, 4, 12).getTime();

const review = buildPrompt({ id: 'p1', title: 'Code Review Helper', category: 'Development', usageCount: 3 });
const email = buildPrompt({ id: 'p2', title: 'Email Composer', category: 'Writing', usageCount: 2 });
const bug = buildPrompt({ id: 'p3', title: 'Bug Fixer', category: 'Development', usageCount: 1 });
const notes = buildPrompt({ id: 'p4', title: 'Meeting Notes', category: 'Writing', usageCount: 1 });
const unused = buildPrompt({ id: 'p5', title: 'Competitor Teardown', category: 'Research', usageCount: 0 });
const PROMPTS = [review, email, bug, notes, unused];

const event = (promptId: string, timestamp: number, platform = 'claude'): UsageEvent => ({ promptId, timestamp, platform, categoryId: null });

const HISTORY: UsageEvent[] = [
  event('p1', TUE), event('p1', TUE), event('p1', WED, 'chatgpt'),
  event('p2', TUE), event('p2', WED),
  event('p3', WED),
  event('p4', TUE)
];

const stats = { totalUses: HISTORY.length } as UsageStats;

const createMockReturn = (overrides: Partial<UseUsageStatsReturn> = {}): UseUsageStatsReturn => ({
  stats,
  history: HISTORY,
  prompts: PROMPTS,
  categories: [],
  loading: false,
  error: null,
  refresh: vi.fn(),
  clearHistory: vi.fn(),
  ...overrides
});

describe('AnalyticsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseUsageStats.mockReturnValue(createMockReturn());
    mockUseDuplicateGroups.mockReturnValue([]);
  });

  describe('Section header', () => {
    it('is titled Analytics with the period as its Eyebrow', () => {
      render(<AnalyticsTab />);

      expect(screen.getByRole('heading', { level: 1, name: 'Analytics' })).toBeInTheDocument();
      expect(screen.getByText('Last 30 days')).toBeInTheDocument();
    });

    it('offers the full Dashboard and the close button in the side panel only', () => {
      const onExpand = vi.fn();
      const { unmount } = render(<AnalyticsTab context="sidepanel" onExpandDashboard={onExpand} />);
      fireEvent.click(screen.getByRole('button', { name: 'Full Dashboard' }));
      expect(onExpand).toHaveBeenCalled();
      unmount();

      render(<AnalyticsTab context="popup" onExpandDashboard={onExpand} />);
      expect(screen.queryByRole('button', { name: 'Full Dashboard' })).not.toBeInTheDocument();
    });

    // My-Prompt-Manager-tgbm: it was named "View full analytics dashboard", which does not hold the words it
    // shows as one phrase, so a voice command saying them, "click Full Dashboard", could miss it (WCAG 2.5.3)
    it('names Full Dashboard by the words it shows', () => {
      render(<AnalyticsTab context="sidepanel" onExpandDashboard={vi.fn()} />);

      const fullDashboard = within(screen.getByRole('banner')).getByText('Full Dashboard', { selector: 'button' });
      expect(fullDashboard).toHaveAccessibleName('Full Dashboard');
    });
  });

  describe('Hero', () => {
    it('shows the Insertions of the period and names the busiest weekday', () => {
      render(<AnalyticsTab />);

      const hero = screen.getByTestId('stats-hero');
      expect(within(hero).getByText('Prompts used')).toBeInTheDocument();
      expect(within(hero).getByText('7')).toBeInTheDocument();
      expect(screen.getByTestId('stats-hero-subtitle')).toHaveTextContent('Tuesday is your busiest day.');
    });

    it('draws a bar per weekday, Monday to Sunday, with a text alternative', () => {
      render(<AnalyticsTab />);

      expect(screen.getAllByTestId('stats-bar').map(bar => bar.textContent?.replace(/\d+/g, ''))).toEqual(
        ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
      );
      expect(screen.getByRole('img', { name: /Monday 0, Tuesday 4, Wednesday 3, .*Tuesday is the busiest/ })).toBeInTheDocument();
    });

    it("shows a hovered bar's count in the line under the total", () => {
      render(<AnalyticsTab />);

      const wednesday = screen.getAllByTestId('stats-bar')[2];
      fireEvent.mouseEnter(wednesday);
      expect(screen.getByTestId('stats-hero-subtitle')).toHaveTextContent('3 on Wednesdays');

      fireEvent.mouseLeave(wednesday);
      expect(screen.getByTestId('stats-hero-subtitle')).toHaveTextContent('Tuesday is your busiest day.');
    });
  });

  describe('Top platform and Top category', () => {
    it('name the Platform and the Category used most, with their uses', () => {
      render(<AnalyticsTab />);

      const platform = screen.getByRole('heading', { name: 'Top platform' }).parentElement as HTMLElement;
      expect(within(platform).getByText('Claude')).toBeInTheDocument();
      expect(within(platform).getByText('6 uses')).toBeInTheDocument();

      const category = screen.getByRole('heading', { name: 'Top category' }).parentElement as HTMLElement;
      expect(within(category).getByText('Development')).toBeInTheDocument();
      expect(within(category).getByText('4 uses')).toBeInTheDocument();
    });
  });

  describe('Most used', () => {
    it('ranks the three Prompts used most in the period', () => {
      render(<AnalyticsTab />);

      const rows = screen.getAllByTestId('most-used-row');
      expect(rows.map(row => row.getAttribute('aria-label'))).toEqual([
        'Code Review Helper, 3 uses. Open',
        'Email Composer, 2 uses. Open',
        'Bug Fixer, 1 use. Open'
      ]);
    });

    it('opens the Prompt of a row in the editor', () => {
      const onEditPrompt = vi.fn();
      render(<AnalyticsTab onEditPrompt={onEditPrompt} />);

      fireEvent.click(screen.getAllByTestId('most-used-row')[1]);

      expect(onEditPrompt).toHaveBeenCalledWith(email);
    });

    it('gives the keyboard to the first row left when asked to, once', () => {
      const onFocusTaken = vi.fn();
      render(<AnalyticsTab prompts={PROMPTS.filter(p => p.id !== 'p1')} takeFocus="mostUsed" onFocusTaken={onFocusTaken} />);

      expect(screen.getAllByTestId('most-used-row')[0]).toHaveFocus();
      expect(screen.getAllByTestId('most-used-row')[0]).toHaveAccessibleName('Email Composer, 2 uses. Open');
      expect(onFocusTaken).toHaveBeenCalledTimes(1);
    });

    it('gives the keyboard to the Analytics content when no row is left', () => {
      render(<AnalyticsTab prompts={[unused]} takeFocus="mostUsed" onFocusTaken={vi.fn()} />);

      expect(screen.getByRole('main', { name: 'Analytics' })).toHaveFocus();
    });

    // The Library read as the editor closes can give the row that opened it to another Prompt, keeping the element
    // (Copilot 4956454321 on PR #887): asked for the content, the content takes it, never a row, once
    it('gives the keyboard to the Analytics content itself when asked to, rows or not, once', () => {
      const onFocusTaken = vi.fn();
      render(<AnalyticsTab takeFocus="content" onFocusTaken={onFocusTaken} />);

      expect(screen.getAllByTestId('most-used-row').length).toBeGreaterThan(0);
      expect(screen.getByRole('main', { name: 'Analytics' })).toHaveFocus();
      expect(onFocusTaken).toHaveBeenCalledTimes(1);
    });

    // Its edges are the Section's: its ring is drawn inside it, in the accent, at a keyboard focus only
    it('draws the ring of the content inside it, at a keyboard focus', () => {
      render(<AnalyticsTab />);

      const content = screen.getByRole('main', { name: 'Analytics' });
      expect(content).toHaveClass('focus-visible:outline-2', 'focus-visible:-outline-offset-2', 'focus-visible:outline-accent');
      expect(content).not.toHaveClass('outline-none');
    });

    it('offers View all when more Prompts were used than the rows shown', () => {
      const onExpand = vi.fn();
      render(<AnalyticsTab context="popup" onExpandDashboard={onExpand} />);

      fireEvent.click(screen.getByRole('button', { name: 'View all' }));

      expect(onExpand).toHaveBeenCalled();
    });

    it('has no View all when every Prompt used is shown', () => {
      mockUseUsageStats.mockReturnValue(createMockReturn({ history: HISTORY.filter(e => e.promptId !== 'p4') }));
      render(<AnalyticsTab onExpandDashboard={vi.fn()} />);

      expect(screen.queryByRole('button', { name: 'View all' })).not.toBeInTheDocument();
    });
  });

  describe('Tidy up', () => {
    it('counts the Never used Prompts and the Duplicate pairs', () => {
      mockUseDuplicateGroups.mockReturnValue([{ original: email, duplicates: [notes] }]);
      render(<AnalyticsTab />);

      expect(screen.getByTestId('tidy-up-never-used')).toHaveTextContent('1 prompt never used');
      expect(screen.getByTestId('tidy-up-duplicates')).toHaveTextContent('1 duplicate pair');
    });

    it('opens the Library on the Never used Prompts', () => {
      const onReviewPrompts = vi.fn();
      render(<AnalyticsTab onReviewPrompts={onReviewPrompts} />);

      fireEvent.click(screen.getByRole('button', { name: 'Review the 1 prompt never used' }));

      expect(onReviewPrompts).toHaveBeenCalledWith({ kind: 'neverUsed' });
    });

    it('opens the Library on the Prompts of the Duplicate pairs, each original first', () => {
      const onReviewPrompts = vi.fn();
      mockUseDuplicateGroups.mockReturnValue([{ original: email, duplicates: [notes, bug] }]);
      render(<AnalyticsTab onReviewPrompts={onReviewPrompts} />);

      fireEvent.click(screen.getByRole('button', { name: 'Review the 2 duplicate pairs' }));

      expect(onReviewPrompts).toHaveBeenCalledWith({ kind: 'duplicates', groups: [['p2', 'p4', 'p3']] });
    });

    it('hides a line with nothing to review, and the line for duplicates while they are looked for', () => {
      mockUseDuplicateGroups.mockReturnValue(null);
      render(<AnalyticsTab />);

      expect(screen.getByTestId('tidy-up-never-used')).toBeInTheDocument();
      expect(screen.queryByTestId('tidy-up-duplicates')).not.toBeInTheDocument();
    });

    it('is hidden when there is nothing to review', () => {
      mockUseUsageStats.mockReturnValue(createMockReturn({ prompts: PROMPTS.filter(p => p !== unused) }));
      render(<AnalyticsTab />);

      expect(screen.queryByTestId('tidy-up')).not.toBeInTheDocument();
    });

    it('uses the live Prompts the app passes, over the ones loaded with the history', () => {
      render(<AnalyticsTab prompts={[review, email, bug, notes]} />);

      expect(screen.queryByTestId('tidy-up')).not.toBeInTheDocument();
    });

    it('counts an Insertion stored since the app read its Prompts, so a used Prompt is not Never used', () => {
      mockUseUsageStats.mockReturnValue(createMockReturn({ prompts: [...PROMPTS.filter(p => p !== unused), { ...unused, usageCount: 1 }] }));
      render(<AnalyticsTab prompts={PROMPTS} />);

      expect(screen.queryByTestId('tidy-up')).not.toBeInTheDocument();
    });
  });

  describe('Without usage', () => {
    const noUsage = (overrides: Partial<UseUsageStatsReturn> = {}) =>
      createMockReturn({ history: [], stats: { totalUses: 0 } as UsageStats, ...overrides });

    it('keeps the shape of the page as ghosts: the hero at 0 over seven dashed bars, and two tiles with no data', () => {
      mockUseUsageStats.mockReturnValue(noUsage());
      render(<AnalyticsTab />);

      const empty = screen.getByTestId('stats-empty');
      expect(screen.getByRole('heading', { level: 1, name: 'Analytics' })).toBeInTheDocument();
      expect(within(empty).getByRole('heading', { level: 2, name: 'Prompts used' })).toBeInTheDocument();
      expect(screen.getByTestId('stats-total')).toHaveTextContent('0');
      expect(screen.getByTestId('stats-hero-subtitle')).toHaveTextContent('Your week will draw itself here.');
      expect(screen.getAllByTestId('stats-ghost-bar')).toHaveLength(7);
      expect(screen.queryByTestId('stats-bar')).not.toBeInTheDocument();
      for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
        expect(within(empty).getByText(day)).toBeInTheDocument();
      }
      expect(within(empty).getByRole('heading', { level: 2, name: 'Nothing to measure yet' })).toBeInTheDocument();
      expect(empty).toHaveTextContent('Insert a prompt into an AI chat and this page fills in');
      expect(within(empty).getByRole('heading', { name: 'Top platform' })).toBeInTheDocument();
      expect(within(empty).getByRole('heading', { name: 'Top category' })).toBeInTheDocument();
      expect(within(empty).getAllByText('No data yet')).toHaveLength(2);
    });

    it('hides Most used, Clear history and Full Dashboard, and still shows Tidy up', () => {
      mockUseUsageStats.mockReturnValue(noUsage());
      render(<AnalyticsTab context="sidepanel" onExpandDashboard={vi.fn()} />);

      expect(screen.queryByRole('heading', { name: 'Most used' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Clear history' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Full Dashboard' })).not.toBeInTheDocument();
      expect(screen.getByTestId('tidy-up')).toBeInTheDocument();
    });

    it('goes to the Library when it holds Prompts that were never inserted', async () => {
      const onGoToLibrary = vi.fn();
      const onAddNew = vi.fn();
      mockUseUsageStats.mockReturnValue(noUsage());
      render(<AnalyticsTab prompts={PROMPTS} onGoToLibrary={onGoToLibrary} onAddNew={onAddNew} />);

      expect(screen.queryByRole('button', { name: 'Write your first prompt' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Go to the library' }));

      expect(onGoToLibrary).toHaveBeenCalledTimes(1);
      expect(onAddNew).not.toHaveBeenCalled();
    });

    it('offers to write the first Prompt when the Library is empty too, with no Tidy up', async () => {
      const onGoToLibrary = vi.fn();
      const onAddNew = vi.fn();
      mockUseUsageStats.mockReturnValue(noUsage({ prompts: [] }));
      render(<AnalyticsTab prompts={[]} onGoToLibrary={onGoToLibrary} onAddNew={onAddNew} />);

      expect(screen.queryByRole('button', { name: 'Go to the library' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('tidy-up')).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Write your first prompt' }));

      expect(onAddNew).toHaveBeenCalledTimes(1);
      expect(onGoToLibrary).not.toHaveBeenCalled();
    });

    it('gives way to the real page as soon as an Insertion is counted', () => {
      mockUseUsageStats.mockReturnValue(noUsage());
      const { rerender } = render(<AnalyticsTab prompts={PROMPTS} />);
      expect(screen.getByTestId('stats-empty')).toBeInTheDocument();

      mockUseUsageStats.mockReturnValue(createMockReturn({ history: [event('p1', TUE)] }));
      rerender(<AnalyticsTab prompts={PROMPTS} />);

      expect(screen.queryByTestId('stats-empty')).not.toBeInTheDocument();
      expect(screen.getAllByTestId('stats-bar')).toHaveLength(7);
      expect(screen.getByRole('heading', { name: 'Most used' })).toBeInTheDocument();
    });
  });

  describe('Loading and errors', () => {
    it('shows a placeholder while loading', () => {
      mockUseUsageStats.mockReturnValue(createMockReturn({ loading: true, stats: null, history: [] }));
      render(<AnalyticsTab />);

      expect(screen.getByRole('status', { name: 'Loading analytics' })).toBeInTheDocument();
    });

    it('reports an error as an alert', () => {
      mockUseUsageStats.mockReturnValue(createMockReturn({
        error: { type: 'STORAGE_UNAVAILABLE', message: 'Storage failed' } as UseUsageStatsReturn['error']
      }));
      render(<AnalyticsTab />);

      expect(screen.getByRole('alert')).toHaveTextContent('Storage failed');
    });

    // My-Prompt-Manager-dmoc: the error state had no Section header, so the side panel lost its close
    // button there, the one every Section has at the top right
    it('keeps the Section header with an error: in the side panel its close button closes the side panel, and the Notification\'s room is under it', async () => {
      const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
      mockUseUsageStats.mockReturnValue(createMockReturn({
        error: { type: 'STORAGE_UNAVAILABLE', message: 'Storage failed' } as UseUsageStatsReturn['error']
      }));
      const { unmount } = render(<AnalyticsTab context="sidepanel" onExpandDashboard={vi.fn()} notification={<p>Prompt copied</p>} />);

      const header = screen.getByRole('banner');
      expect(within(header).getByRole('heading', { level: 1, name: 'Analytics' })).toBeInTheDocument();
      // Nothing to expand to with no data
      expect(screen.queryByRole('button', { name: 'Full Dashboard' })).not.toBeInTheDocument();
      await userEvent.click(within(header).getByRole('button', { name: 'Close side panel' }));
      expect(close).toHaveBeenCalledOnce();
      const room = screen.getByTestId('section-notification');
      expect(room).toHaveTextContent('Prompt copied');
      expect(header.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(room.compareDocumentPosition(screen.getByRole('alert')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      unmount();

      // The popup has no close button
      render(<AnalyticsTab context="popup" />);
      expect(within(screen.getByRole('banner')).getByRole('heading', { level: 1, name: 'Analytics' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Close side panel' })).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('Storage failed');
    });
  });

  describe('Clear History', () => {
    it('should show clear history button when there is data', () => {
      mockUseUsageStats.mockReturnValue(createMockReturn());

      render(<AnalyticsTab />);

      expect(screen.getByRole('button', { name: /clear history/i })).toBeInTheDocument();
    });

    it('should not show clear history button when there is no data', () => {
      mockUseUsageStats.mockReturnValue(createMockReturn({ history: [] }));

      render(<AnalyticsTab />);

      expect(screen.queryByRole('button', { name: /clear history/i })).not.toBeInTheDocument();
    });

    it('should show confirmation modal when clear history button is clicked', () => {
      mockUseUsageStats.mockReturnValue(createMockReturn());

      render(<AnalyticsTab />);

      fireEvent.click(screen.getByRole('button', { name: /clear history/i }));

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText('Clear Usage History?')).toBeInTheDocument();
    });

    it('should close confirmation modal when cancel is clicked', () => {
      mockUseUsageStats.mockReturnValue(createMockReturn());

      render(<AnalyticsTab />);

      fireEvent.click(screen.getByRole('button', { name: /clear history/i }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('should call clearHistory when confirm is clicked', async () => {
      const mockClearHistory = vi.fn().mockResolvedValue(undefined);
      mockUseUsageStats.mockReturnValue(createMockReturn({
        clearHistory: mockClearHistory
      }));

      render(<AnalyticsTab />);

      fireEvent.click(screen.getByRole('button', { name: /clear history/i }));
      const dialog = screen.getByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /^clear history$/i }));

      await vi.waitFor(() => {
        expect(mockClearHistory).toHaveBeenCalled();
      });
    });

    it('should close modal after successful clear', async () => {
      const mockClearHistory = vi.fn().mockResolvedValue(undefined);
      mockUseUsageStats.mockReturnValue(createMockReturn({
        clearHistory: mockClearHistory
      }));

      render(<AnalyticsTab />);

      fireEvent.click(screen.getByRole('button', { name: /clear history/i }));
      const dialog = screen.getByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /^clear history$/i }));

      await vi.waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });

    it('should show clearing state while clearing', async () => {
      let resolvePromise: (() => void) | undefined;
      const clearPromise = new Promise<void>(resolve => {
        resolvePromise = resolve;
      });
      const mockClearHistory = vi.fn().mockReturnValue(clearPromise);
      mockUseUsageStats.mockReturnValue(createMockReturn({
        clearHistory: mockClearHistory
      }));

      render(<AnalyticsTab />);

      fireEvent.click(screen.getByRole('button', { name: /clear history/i }));
      const dialog = screen.getByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /^clear history$/i }));

      expect(screen.getByText('Clearing...')).toBeInTheDocument();

      if (resolvePromise) {
        resolvePromise();
      }
      await vi.waitFor(() => {
        expect(screen.queryByText('Clearing...')).not.toBeInTheDocument();
      });
    });

    it('should close modal when clicking backdrop', () => {
      mockUseUsageStats.mockReturnValue(createMockReturn());

      render(<AnalyticsTab />);

      fireEvent.click(screen.getByRole('button', { name: /clear history/i }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('modal-backdrop'));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('moves focus into the dialog and keeps Tab and Shift+Tab inside it', async () => {
      mockUseUsageStats.mockReturnValue(createMockReturn());
      const user = userEvent.setup();

      render(<AnalyticsTab />);

      await user.click(screen.getByRole('button', { name: /clear history/i }));
      const dialog = screen.getByRole('dialog', { name: 'Clear Usage History?' });
      const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
      const confirm = within(dialog).getByRole('button', { name: 'Clear History' });

      expect(cancel).toHaveFocus();
      await user.tab();
      expect(confirm).toHaveFocus();
      await user.tab();
      expect(cancel).toHaveFocus();
      await user.tab({ shift: true });
      expect(confirm).toHaveFocus();
    });

    /** The dialog open, Enter on Clear History from the keyboard, the clear left pending */
    const clearFromTheKeyboard = async () => {
      const clear = vi.fn().mockReturnValue(new Promise<void>(() => { /* never settles: the clear stays pending */ }));
      mockUseUsageStats.mockReturnValue(createMockReturn({ clearHistory: clear }));
      const user = userEvent.setup();
      render(<AnalyticsTab />);
      await user.click(screen.getByRole('button', { name: /clear history/i }));
      const dialog = screen.getByRole('dialog', { name: 'Clear Usage History?' });
      await user.tab();
      await user.keyboard('{Enter}');
      return {
        clear,
        user,
        dialog,
        busy: within(dialog).getByRole('button', { name: 'Clearing...' }),
        cancel: within(dialog).getByRole('button', { name: 'Cancel' })
      };
    };

    it('keeps the keyboard on Clear History while the history is cleared: the spinner and "Clearing...", aria-disabled and never disabled, Cancel waiting with it, Tab and Shift+Tab between them (My-Prompt-Manager-bvm1)', async () => {
      const { user, busy, cancel } = await clearFromTheKeyboard();

      expect(busy).toHaveFocus();
      for (const button of [busy, cancel]) {
        expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(button).not.toBeDisabled();
        expect(button).toHaveClass('cursor-wait');
        expect(button.className).not.toMatch(/opacity|hover:/);
      }
      expect(busy.querySelector('.animate-spin')).not.toBeNull();
      expect(cancel.querySelector('.animate-spin')).toBeNull();
      expect(screen.getByTestId('modal-backdrop')).toHaveClass('cursor-wait');

      await user.tab({ shift: true });
      expect(cancel).toHaveFocus();
      await user.tab();
      expect(busy).toHaveFocus();
    });

    it('does nothing on a press of Clearing... or Cancel, Enter on either, or Escape while the history is cleared', async () => {
      const { clear, user, dialog, busy, cancel } = await clearFromTheKeyboard();

      await user.click(busy);
      await user.keyboard('{Enter}');
      await user.click(cancel);
      await user.keyboard('{Enter}');
      await user.keyboard('{Escape}');

      expect(clear).toHaveBeenCalledTimes(1);
      expect(dialog).toBeInTheDocument();
      expect(cancel).toHaveFocus();
    });

    it('stays open on a click of its backdrop while the history is cleared, as on Escape (My-Prompt-Manager-bvm1)', async () => {
      const { clear, dialog, busy } = await clearFromTheKeyboard();

      fireEvent.click(screen.getByTestId('modal-backdrop'));

      expect(dialog).toBeInTheDocument();
      expect(busy).toHaveFocus();
      expect(clear).toHaveBeenCalledTimes(1);
    });

    it('closes on Escape and returns focus to the Clear history button', async () => {
      mockUseUsageStats.mockReturnValue(createMockReturn());
      const user = userEvent.setup();

      render(<AnalyticsTab />);

      const opener = screen.getByRole('button', { name: /clear history/i });
      await user.click(opener);
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      await user.keyboard('{Escape}');

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(opener).toHaveFocus();
    });

    // My-Prompt-Manager-dwg7: the Clear history button that opened the dialog goes with the history, and the error
    // screen of a clear that fails has no control, so useModalFocus had nothing to give the keyboard back to
    describe('where the keyboard lands as the dialog closes (My-Prompt-Manager-dwg7)', () => {
      /** No Insertion left once the clear is done: the empty Analytics, with no Clear history */
      const cleared = (): UseUsageStatsReturn => createMockReturn({ history: [], stats: { totalUses: 0 } as UsageStats });
      /** The error useUsageStats keeps from a clear that fails: the tab shows it in place of its data */
      const failed = (): UseUsageStatsReturn => createMockReturn({
        error: { type: 'STORAGE_UNAVAILABLE', message: 'Storage failed' } as UseUsageStatsReturn['error']
      });

      /**
       * The dialog opened by Enter on Clear history, then Tab and Enter on Clear History, the clear left pending
       * until `end()` ends it as useUsageStats does: its state changed (`cleared` or `failed`), then its promise
       * settled, the dialog's close rendered with that state in one commit. The keyboard read at each commit from
       * the press of Clear History on
       */
      const clearUntilItEnds = async (outcome: 'done' | 'failed') => {
        let end = (): void => undefined;
        const clear = vi.fn(() => new Promise<void>((resolve, reject) => {
          end = () => {
            mockUseUsageStats.mockReturnValue(outcome === 'done' ? cleared() : failed());
            if (outcome === 'done') {
              resolve();
            } else {
              reject(new Error('Storage failed'));
            }
          };
        }));
        mockUseUsageStats.mockReturnValue(createMockReturn({ clearHistory: clear }));
        const keyboard = keyboardAtCommits();
        const user = userEvent.setup();
        const { rerender } = render(keyboard.wrap(<AnalyticsTab />));
        const opener = screen.getByRole('button', { name: 'Clear history' });
        opener.focus();
        await user.keyboard('{Enter}');
        const dialog = screen.getByRole('dialog', { name: 'Clear Usage History?' });
        await user.tab();
        keyboard.start();
        await user.keyboard('{Enter}');
        expect(within(dialog).getByRole('button', { name: 'Clearing...' })).toHaveFocus();
        return {
          clear,
          keyboard,
          user,
          dialog,
          end: () => act(async () => { end(); }),
          rerender: () => { rerender(keyboard.wrap(<AnalyticsTab />)); }
        };
      };

      it.each([
        ['from the dialog, on Clearing...', false],
        ['from no element, a click of the backdrop having taken it off Clearing...', true]
      ])('gives it to the Analytics content once the history is cleared, %s, never to the document', async (_from, clickTheBackdrop) => {
        const { keyboard, user, dialog, end } = await clearUntilItEnds('done');
        if (clickTheBackdrop) {
          await user.click(screen.getByTestId('modal-backdrop'));
          expect(dialog).toBeInTheDocument();
          expect(document.activeElement).toBe(document.body);
        }
        // From here on: a commit while the backdrop's click has left the keyboard on the document, before the
        // clear ends, is Chrome's doing, and comes or not with the timing
        const commitsBefore = keyboard.commits();
        const onDocumentBefore = keyboard.onDocument().length;

        await end();

        expect(dialog).not.toBeInTheDocument();
        expect(screen.getByTestId('stats-empty')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Clear history' })).not.toBeInTheDocument();
        expect(screen.getByRole('main', { name: 'Analytics' })).toHaveFocus();
        expect(keyboard.commits()).toBeGreaterThan(commitsBefore);
        expect(keyboard.onDocument().slice(onDocumentBefore)).toEqual([]);
        if (!clickTheBackdrop) {
          expect(keyboard.onDocument()).toEqual([]);
        }
      });

      it('closes the dialog on a clear that fails, at once, with no hold, and gives the keyboard to the Analytics content, which shows the error, never to the document', async () => {
        const { keyboard, dialog, end } = await clearUntilItEnds('failed');

        await end();

        expect(dialog).not.toBeInTheDocument();
        const content = screen.getByRole('main', { name: 'Analytics' });
        expect(within(content).getByRole('alert')).toHaveTextContent('Unable to load analyticsStorage failed');
        expect(content).toHaveFocus();
        expect(keyboard.commits()).toBeGreaterThan(0);
        expect(keyboard.onDocument()).toEqual([]);
      });

      it('stays closed once a read clears the error of a failed clear: the Analytics content, the same element, keeps the keyboard', async () => {
        const { keyboard, end, rerender } = await clearUntilItEnds('failed');
        await end();
        const withTheError = screen.queryByRole('main', { name: 'Analytics' });

        // An Insertion counted meanwhile: useUsageStats reads the history again, and the error goes
        mockUseUsageStats.mockReturnValue(createMockReturn());
        rerender();

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('stats-hero')).toBeInTheDocument();
        const content = screen.getByRole('main', { name: 'Analytics' });
        expect(content).toBe(withTheError);
        expect(content).toHaveFocus();
        expect(keyboard.onDocument()).toEqual([]);
      });

      it.each(['Cancel', 'Escape', 'a click of the backdrop'])('gives it back to Clear history on %s, as before: the content does not take it', async (way) => {
        mockUseUsageStats.mockReturnValue(createMockReturn());
        const user = userEvent.setup();
        render(<AnalyticsTab />);
        const opener = screen.getByRole('button', { name: 'Clear history' });
        opener.focus();
        await user.keyboard('{Enter}');
        const dialog = screen.getByRole('dialog', { name: 'Clear Usage History?' });
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
        const contentFocused = vi.fn();
        screen.getByRole('main', { name: 'Analytics' }).addEventListener('focus', contentFocused);

        if (way === 'Cancel') {
          await user.keyboard('{Enter}');
        } else if (way === 'Escape') {
          await user.keyboard('{Escape}');
        } else {
          await user.click(screen.getByTestId('modal-backdrop'));
        }

        expect(dialog).not.toBeInTheDocument();
        expect(opener).toHaveFocus();
        // Not even in passing, before Clear history has it
        expect(contentFocused).not.toHaveBeenCalled();
      });
    });

    // My-Prompt-Manager-dwg7, the owner's decision of 2026-12-17: the panel carries the visible border of the other
    // dialogs, ConfirmDialog's and StorageWarning's, beside the edge it keeps in forced colors (My-Prompt-Manager-bvm1)
    it('draws its panel with the border of the other dialogs, border-default, and keeps its forced-colors edge', () => {
      render(<AnalyticsTab />);
      fireEvent.click(screen.getByRole('button', { name: 'Clear history' }));

      const panel = screen.getByRole('dialog', { name: 'Clear Usage History?' });
      expect(panel).toHaveClass('border', 'border-default', ...FILL_EDGE_FORCED_COLORS.split(' '), 'forced-colors:focus:outline-solid');
    });
  });

  // My-Prompt-Manager-tysr: in a side panel left open past midnight, useUsageStats lets go of the uses that leave the
  // 30 days, with no press of the user's, and the controls that stood for them go
  describe('where the keyboard goes as the local day changes', () => {
    /** useUsageStats on the new day: the uses left in the period */
    const usesLeft = (history: UsageEvent[]) => {
      mockUseUsageStats.mockReturnValue(createMockReturn({ history, stats: { totalUses: history.length } as UsageStats }));
    };

    /** The Section with the keyboard on the control `find` gives, then its history on the new day */
    const newDay = (find: () => HTMLElement, history: UsageEvent[]) => {
      const keyboard = keyboardAtCommits();
      const tab = () => keyboard.wrap(<AnalyticsTab context="sidepanel" onExpandDashboard={vi.fn()} />);
      const { rerender } = render(tab());
      const control = find();
      control.focus();
      keyboard.start();
      usesLeft(history);
      rerender(tab());
      expect(keyboard.commits()).toBeGreaterThan(0);
      expect(keyboard.onDocument()).toEqual([]);
      return control;
    };

    it.each(['Clear history', 'View all', 'Full Dashboard', 'Code Review Helper, 3 uses. Open'])(
      'the content takes it from %s, gone with the last use of the period',
      name => {
        const control = newDay(() => screen.getByRole('button', { name }), []);

        expect(control).not.toBeInTheDocument();
        expect(screen.getByTestId('stats-empty')).toBeInTheDocument();
        expect(screen.getByRole('main', { name: 'Analytics' })).toHaveFocus();
      }
    );

    it('stays on a Most used row whose Prompt is still used in the period, whatever its new rank', () => {
      // Code Review Helper, first with 3 uses, keeps one, the least recent of the three left
      const control = newDay(
        () => screen.getByRole('button', { name: 'Code Review Helper, 3 uses. Open' }),
        [event('p2', TUE), event('p2', WED), event('p3', WED), event('p1', TUE)]
      );

      expect(screen.getAllByTestId('most-used-row').indexOf(control)).toBe(2);
      expect(control).toHaveFocus();
    });

    it('stays where it is when the Section does not have it: on no element, or on a control outside it, gone in that commit or not', () => {
      const tab = (outside: string[]) => (
        <>
          {outside.map(name => <button key={name} type="button">{name}</button>)}
          <AnalyticsTab />
        </>
      );
      const { rerender } = render(tab(['Undo', 'Library']));
      const content = screen.getByRole('main', { name: 'Analytics' });
      expect(document.activeElement).toBe(document.body);

      usesLeft([event('p2', WED)]);
      rerender(tab(['Undo', 'Library']));
      expect(document.activeElement).toBe(document.body);

      screen.getByRole('button', { name: 'Library' }).focus();
      usesLeft([]);
      rerender(tab(['Undo', 'Library']));
      expect(screen.getByRole('button', { name: 'Library' })).toHaveFocus();

      // Whatever removes a control outside the Section hands the keyboard on, not Analytics
      screen.getByRole('button', { name: 'Undo' }).focus();
      usesLeft([event('p2', WED)]);
      rerender(tab(['Library']));
      expect(content).toBeInTheDocument();
      expect(content).not.toHaveFocus();
    });

    describe('with the Clear history dialog open, closed without clearing', () => {
      /**
       * The dialog opened by Enter on Clear history, the last use of the period gone under it, then each history of
       * `since`, then the dialog closed by `way`. The keyboard read at each commit from the opening on
       */
      const closeOnANewDay = async (way: string, since: UsageEvent[][] = []) => {
        const keyboard = keyboardAtCommits();
        const user = userEvent.setup();
        const { rerender } = render(keyboard.wrap(<AnalyticsTab />));
        const opener = screen.getByRole('button', { name: 'Clear history' });
        opener.focus();
        await user.keyboard('{Enter}');
        const dialog = screen.getByRole('dialog', { name: 'Clear Usage History?' });
        keyboard.start();
        for (const history of [[], ...since]) {
          usesLeft(history);
          rerender(keyboard.wrap(<AnalyticsTab />));
        }
        expect(opener).not.toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();

        if (way === 'Cancel') {
          await user.keyboard('{Enter}');
        } else if (way === 'Escape') {
          await user.keyboard('{Escape}');
        } else {
          await user.click(screen.getByTestId('modal-backdrop'));
        }
        expect(dialog).not.toBeInTheDocument();
        return keyboard;
      };

      it.each(['Cancel', 'Escape', 'a click of the backdrop'])('the content takes it on %s, Clear history having gone', async way => {
        const keyboard = await closeOnANewDay(way);

        expect(screen.getByTestId('stats-empty')).toBeInTheDocument();
        expect(screen.getByRole('main', { name: 'Analytics' })).toHaveFocus();
        expect(keyboard.onDocument()).toEqual([]);
      });

      it('the content takes it too when a use counted since has brought another Clear history', async () => {
        const keyboard = await closeOnANewDay('Cancel', [[event('p2', WED)]]);

        expect(screen.getByRole('button', { name: 'Clear history' })).toBeInTheDocument();
        expect(screen.getByRole('main', { name: 'Analytics' })).toHaveFocus();
        expect(keyboard.onDocument()).toEqual([]);
      });
    });
  });
});
