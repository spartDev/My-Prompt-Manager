import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { useUsageStats } from '../../hooks/useUsageStats';
import { onLibraryReviewRequested, takePendingLibraryReview } from '../../services/libraryReview';
import { getChromeMock, getMockStorageManager } from '../../test/mocks';
import { type KeyboardAtCommits, keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import type { Category, Prompt } from '../../types';
import type { UsageStats, UseUsageStatsReturn } from '../../types/hooks';

// Mock the useUsageStats hook
vi.mock('../../hooks/useUsageStats', () => ({
  useUsageStats: vi.fn()
}));

vi.mock('../../services/libraryReview', () => ({
  takePendingLibraryReview: vi.fn(),
  onLibraryReviewRequested: vi.fn()
}));

const mockUseUsageStats = vi.mocked(useUsageStats);
const mockTakePendingLibraryReview = vi.mocked(takePendingLibraryReview);
const mockOnLibraryReviewRequested = vi.mocked(onLibraryReviewRequested);

const createMockStats = (): UsageStats => ({
  totalUses: 42,
  dailyUsage: [],
  timeOfDayDistribution: []
});

const createMockReturn = (): UseUsageStatsReturn => ({
  stats: createMockStats(),
  history: [{ promptId: 'p1', timestamp: Date.now(), platform: 'claude', categoryId: null }],
  prompts: [],
  categories: [],
  loading: false,
  error: null,
  refresh: vi.fn(),
  clearHistory: vi.fn()
});

const defaultCategories: Category[] = [
  { id: 'default', name: 'Uncategorized', color: '#888888' },
  { id: 'work', name: 'Work', color: '#ff00ff' }
];

const renderApp = async () => {
  render(<App />);
  await screen.findByRole('heading', { name: /my prompt manager/i });
};

describe('App analytics integration', () => {
  beforeEach(() => {
    window.location.search = '';
    const storageMock = getMockStorageManager();
    storageMock.getCategories.mockResolvedValue([...defaultCategories]);
    storageMock.getPrompts.mockResolvedValue([]);
    // Mock usage stats with data so footer shows
    mockUseUsageStats.mockReturnValue(createMockReturn());
    mockTakePendingLibraryReview.mockReset().mockResolvedValue(null);
    mockOnLibraryReviewRequested.mockReset().mockReturnValue(() => undefined);
  });

  describe('A review asked from the full-page Analytics view', () => {
    const now = Date.now();
    const used = { id: 'p1', title: 'Used', content: 'One', category: 'Work', createdAt: now, updatedAt: now, usageCount: 2 };
    const idle = { id: 'p2', title: 'Never inserted', content: 'Two', category: 'Work', createdAt: now, updatedAt: now, usageCount: 0 };

    it('opens the side panel on the Library filter that waits', async () => {
      getMockStorageManager().getPrompts.mockResolvedValue([used, idle]);
      mockTakePendingLibraryReview.mockResolvedValueOnce({ kind: 'neverUsed' });
      render(<App context="sidepanel" />);

      expect(await screen.findByRole('button', { name: 'Edit Never inserted' })).toBeInTheDocument();
      await waitFor(() => { expect(screen.queryByRole('button', { name: 'Edit Used' })).not.toBeInTheDocument(); });
    });

    it('applies one asked while the side panel is open', async () => {
      getMockStorageManager().getPrompts.mockResolvedValue([used, idle]);
      render(<App context="sidepanel" />);
      expect(await screen.findByRole('button', { name: 'Edit Used' })).toBeInTheDocument();

      mockTakePendingLibraryReview.mockResolvedValueOnce({ kind: 'neverUsed' });
      const requested = mockOnLibraryReviewRequested.mock.calls.at(-1)?.[0];
      requested?.();

      await waitFor(() => { expect(screen.queryByRole('button', { name: 'Edit Used' })).not.toBeInTheDocument(); });
      expect(screen.getByRole('button', { name: 'Edit Never inserted' })).toBeInTheDocument();
    });

    it('is left to the side panel: the popup does not take it', async () => {
      await renderApp();

      expect(mockTakePendingLibraryReview).not.toHaveBeenCalled();
    });
  });

  describe('Most used', () => {
    it('gives the keyboard to the next row once the Prompt opened from a row is deleted', async () => {
      const user = userEvent.setup();
      const now = Date.now();
      const first = { id: 'p1', title: 'First prompt', content: 'One', category: 'Work', createdAt: now, updatedAt: now };
      const second = { id: 'p2', title: 'Second prompt', content: 'Two', category: 'Work', createdAt: now, updatedAt: now };
      getMockStorageManager().getPrompts.mockResolvedValue([first, second]);
      mockUseUsageStats.mockReturnValue({
        ...createMockReturn(),
        history: [
          { promptId: 'p1', timestamp: now, platform: 'claude', categoryId: null },
          { promptId: 'p1', timestamp: now, platform: 'claude', categoryId: null },
          { promptId: 'p2', timestamp: now, platform: 'claude', categoryId: null }
        ]
      });
      await renderApp();

      await user.click(screen.getByRole('tab', { name: 'Analytics' }));
      await user.click(await screen.findByRole('button', { name: 'First prompt, 2 uses. Open' }));
      await user.click(await screen.findByRole('button', { name: 'Delete prompt' }));
      await user.click(await screen.findByRole('button', { name: /^delete$/i }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Second prompt, 1 use. Open' })).toHaveFocus();
      });
    });
  });

  describe('Tidy up', () => {
    it('reads the Library again before Review, so it lists what Analytics counted', async () => {
      const user = userEvent.setup();
      const now = Date.now();
      const used = { id: 'p1', title: 'Used since', content: 'One', category: 'Work', createdAt: now, updatedAt: now, usageCount: 0 };
      const idle = { id: 'p2', title: 'Never inserted', content: 'Two', category: 'Work', createdAt: now, updatedAt: now, usageCount: 0 };
      const storageMock = getMockStorageManager();
      // The panel read both unused; a Platform has inserted the first one since
      storageMock.getPrompts.mockResolvedValueOnce([used, idle]).mockResolvedValue([{ ...used, usageCount: 1 }, idle]);
      mockUseUsageStats.mockReturnValue({
        ...createMockReturn(),
        history: [{ promptId: 'p1', timestamp: now, platform: 'claude', categoryId: null }],
        prompts: [{ ...used, usageCount: 1 }, idle]
      });
      await renderApp();

      await user.click(screen.getByRole('tab', { name: 'Analytics' }));
      await user.click(await screen.findByRole('button', { name: 'Review the 1 prompt never used' }));

      await waitFor(() => { expect(screen.queryByRole('button', { name: 'Edit Used since' })).not.toBeInTheDocument(); });
      expect(screen.getByRole('button', { name: 'Edit Never inserted' })).toBeInTheDocument();
    });
  });

  // My-Prompt-Manager-xhtx: Review leaves with Analytics, and the Library filter was disabled while the
  // read Review starts ran, so its pill could not take the keyboard: it was on the document until the
  // read ended, and stayed there over Error Loading Data when the read failed. The review filter's pill
  // now takes it in the commit that shows the Library, while the read runs
  describe('the keyboard after a review (My-Prompt-Manager-xhtx)', () => {
    const now = Date.now();
    const used: Prompt = { id: 'p1', title: 'Used', content: 'One', category: 'Work', createdAt: now, updatedAt: now, usageCount: 2 };
    const idle: Prompt = { id: 'p2', title: 'Never inserted', content: 'Two', category: 'Work', createdAt: now, updatedAt: now, usageCount: 0 };

    /** The next read of the Prompts, held until the test ends it */
    const heldRead = (): { succeed: (prompts: Prompt[]) => Promise<void>; fail: (message: string) => Promise<void> } => {
      let resolve: (prompts: Prompt[]) => void = () => undefined;
      let reject: (error: Error) => void = () => undefined;
      getMockStorageManager().getPrompts.mockImplementationOnce(() => new Promise<Prompt[]>((resolveRead, rejectRead) => { resolve = resolveRead; reject = rejectRead; }));
      return {
        succeed: async (prompts) => { await act(async () => { resolve(prompts); }); },
        fail: async (message) => { await act(async () => { reject(new Error(message)); }); }
      };
    };

    /** No commit since start() ended with the keyboard on the document */
    const expectNeverOnTheDocument = (keyboard: KeyboardAtCommits): void => {
      expect(keyboard.commits()).toBeGreaterThan(0);
      expect(keyboard.onDocument()).toEqual([]);
    };

    /** Analytics, the keyboard on Tidy up's Review of the Never used Prompts, as a keyboard user leaves it */
    const openOnReview = async (keyboard: KeyboardAtCommits): Promise<void> => {
      getMockStorageManager().getPrompts.mockResolvedValue([used, idle]);
      mockUseUsageStats.mockReturnValue({
        ...createMockReturn(),
        history: [{ promptId: 'p1', timestamp: now, platform: 'claude', categoryId: null }],
        prompts: [used, idle]
      });
      render(keyboard.wrap(<App />));
      await screen.findByRole('heading', { name: /my prompt manager/i });
      await userEvent.click(screen.getByRole('tab', { name: 'Analytics' }));
      const review = await screen.findByRole('button', { name: 'Review the 1 prompt never used' });
      act(() => { review.focus(); });
    };

    it('AC1: Enter on Review, its read held: the review filter\'s pill takes the keyboard in the commit that shows the Library, and keeps it, enabled, while the read runs; the read done, the Never used Prompts listed; never on the document at any commit', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await openOnReview(keyboard);
      const read = heldRead();
      keyboard.start();

      await user.keyboard('{Enter}');

      // The Library, its read under way: the Prompts read before, under the review filter, not the
      // loading state (My-Prompt-Manager-21d9)
      expect(screen.queryByText('Loading your prompts...')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit Never inserted' })).toBeInTheDocument();
      const pill = screen.getByRole('radio', { name: 'Never used' });
      expect(pill).toBeChecked();
      expect(pill).toBeEnabled();
      expect(pill).toHaveFocus();

      await read.succeed([{ ...used, usageCount: 3 }, idle]);

      expect(await screen.findByRole('button', { name: 'Edit Never inserted' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit Used' })).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Never used' })).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    it('AC2: Enter on Review, its read refused: Error Loading Data, Try again with the keyboard in the commit that shows it; never on the document at any commit', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await openOnReview(keyboard);
      const read = heldRead();
      keyboard.start();

      await user.keyboard('{Enter}');
      await read.fail('Storage unavailable');

      expect(await screen.findByRole('heading', { name: 'Error Loading Data' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    // Main lands here too, through the landing it keeps pending until the read ends. The pill now takes
    // the keyboard during the read, and leaves with the Library filter when the read finds no Prompt:
    // this guards that the keyboard still reaches the empty Library's main action
    it('Enter on Review, its read finding every Prompt deleted from another surface: "Write your first prompt" takes the keyboard in the commit that shows the empty Library, never on the document from the read\'s end', async () => {
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      await openOnReview(keyboard);
      const read = heldRead();
      await user.keyboard('{Enter}');
      keyboard.start();

      await read.succeed([]);

      const empty = await screen.findByTestId('library-empty');
      expect(within(empty).getByRole('button', { name: /write your first prompt/i })).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    it.each([
      { read: 'works', lands: 'the review filter\'s pill' },
      { read: 'is refused', lands: 'Try again, on Error Loading Data' }
    ] as const)('a review the side panel takes while a card\'s Copy has the keyboard, its read $read: the cards the review filter lists stay and the pill takes the keyboard while the read runs, then $lands has it; never on the document at any commit', async ({ read }) => {
      getMockStorageManager().getPrompts.mockResolvedValue([used, idle]);
      const keyboard = keyboardAtCommits();
      render(keyboard.wrap(<App context="sidepanel" />));
      const copy = (await screen.findAllByRole('button', { name: /^Copy content of / }))[0];
      act(() => { copy.focus(); });
      const held = heldRead();
      mockTakePendingLibraryReview.mockResolvedValueOnce({ kind: 'neverUsed' });
      const requested = mockOnLibraryReviewRequested.mock.calls.at(-1)?.[0];
      keyboard.start();

      await act(async () => { requested?.(); });

      // The read under way: the cards the review filter lists, from the Prompts read before, stay; not
      // the loading state (My-Prompt-Manager-21d9). The pill has the keyboard, the review's landing
      expect(screen.queryByText('Loading your prompts...')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit Never inserted' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Never used' })).toHaveFocus();

      if (read === 'works') {
        await held.succeed([used, idle]);
        expect(await screen.findByRole('button', { name: 'Edit Never inserted' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Never used' })).toHaveFocus();
      } else {
        await held.fail('Storage unavailable');
        expect(await screen.findByRole('heading', { name: 'Error Loading Data' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
      }
      expectNeverOnTheDocument(keyboard);
    });
  });

  describe('Analytics with no Insertion', () => {
    it('gives the keyboard to the active Library filter when "Go to the library" leaves with Analytics', async () => {
      const user = userEvent.setup();
      const now = Date.now();
      const idle = { id: 'p1', title: 'Never inserted', content: 'One', category: 'Work', createdAt: now, updatedAt: now, usageCount: 0 };
      getMockStorageManager().getPrompts.mockResolvedValue([idle]);
      mockUseUsageStats.mockReturnValue({ ...createMockReturn(), history: [], prompts: [idle] });
      await renderApp();

      await user.click(screen.getByRole('tab', { name: 'Analytics' }));
      await user.click(await screen.findByRole('button', { name: 'Go to the library' }));

      await waitFor(() => { expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus(); });
    });
  });

  describe('Analytics navigation', () => {
    it('navigates to analytics view when the Analytics tab is clicked', async () => {
      const user = userEvent.setup();
      await renderApp();

      await user.click(screen.getByRole('tab', { name: 'Analytics' }));

      // Should show analytics view with "Analytics" heading
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /analytics/i })).toBeInTheDocument();
      });
    });

    it('returns to library view when the Library tab is clicked from analytics', async () => {
      const user = userEvent.setup();
      await renderApp();

      // Navigate to analytics
      await user.click(screen.getByRole('tab', { name: 'Analytics' }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /analytics/i })).toBeInTheDocument();
      });

      expect(screen.queryByTestId('back-button')).not.toBeInTheDocument();
      await user.click(screen.getByRole('tab', { name: 'Library' }));

      // Should return to library view
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /my prompt manager/i })).toBeInTheDocument();
      });
    });

    it('renders AnalyticsTab component in analytics view', async () => {
      const user = userEvent.setup();
      await renderApp();

      await user.click(screen.getByRole('tab', { name: 'Analytics' }));

      // Should show analytics summary section
      await waitFor(() => {
        expect(screen.getByText(/^last 30 days$/i)).toBeInTheDocument();
      });
    });
  });

  describe('Analytics view with sidepanel context', () => {
    it('shows View Full Dashboard button in sidepanel context', async () => {
      const user = userEvent.setup();
      render(<App context="sidepanel" />);
      await screen.findByRole('heading', { name: /my prompt manager/i });

      // Navigate to analytics
      await user.click(screen.getByRole('tab', { name: 'Analytics' }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /analytics/i })).toBeInTheDocument();
      });

      // Should show the View Full Dashboard button in sidepanel context
      expect(screen.getByRole('button', { name: /view full.*dashboard/i })).toBeInTheDocument();
    });

    it('calls chrome.tabs.create when View Full Dashboard is clicked', async () => {
      const user = userEvent.setup();
      const chromeMock = getChromeMock();
      vi.mocked(chromeMock.tabs.create).mockClear();

      render(<App context="sidepanel" />);
      await screen.findByRole('heading', { name: /my prompt manager/i });

      // Navigate to analytics
      await user.click(screen.getByRole('tab', { name: 'Analytics' }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /analytics/i })).toBeInTheDocument();
      });

      // Click View Full Dashboard
      const expandButton = screen.getByRole('button', { name: /view full.*dashboard/i });
      await user.click(expandButton);

      // Should call chrome.tabs.create with analytics.html URL
      await waitFor(() => {
        expect(chromeMock.tabs.create).toHaveBeenCalledWith({
          url: expect.stringContaining('analytics.html')
        });
      });
    });
  });

  describe('Analytics view accessibility', () => {
    it('marks the Analytics tab as selected while in analytics view', async () => {
      const user = userEvent.setup();
      await renderApp();

      await user.click(screen.getByRole('tab', { name: 'Analytics' }));

      await waitFor(() => {
        expect(screen.getByRole('tab', { name: 'Analytics' })).toHaveAttribute('aria-selected', 'true');
      });
      expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'false');
    });
  });
});
