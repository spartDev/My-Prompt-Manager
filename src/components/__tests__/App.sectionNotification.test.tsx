/**
 * My-Prompt-Manager-dmoc: over a Section, a floating Notification lay over Full Dashboard, in the band of
 * the Analytics tab's header in the side panel, and, under 360px, where it is laid out whole and grows a
 * line at a time, over the controls below a Section's header (Settings' radios and sort select scrolled
 * under it, the Library's search field). Those Sections make room for it under their header, as the
 * editor does under its bar; every other Section keeps the floating pill over its header's text. Where it
 * lands as drawn, and that no control is under it, is proven in
 * tests/e2e/sidepanel/section-notification.spec.ts.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { useUsageStats } from '../../hooks/useUsageStats';
import { getMockPromptManager, getMockStorageManager } from '../../test/mocks';
import type { AppError, Category, Prompt } from '../../types';
import type { UseUsageStatsReturn } from '../../types/hooks';

vi.mock('../../hooks/useUsageStats', () => ({
  useUsageStats: vi.fn()
}));

// The side panel asks for a Library review the full-page Analytics left: none here
vi.mock('../../services/libraryReview', () => ({
  takePendingLibraryReview: vi.fn().mockResolvedValue(null),
  onLibraryReviewRequested: vi.fn().mockReturnValue(() => undefined)
}));

const CATEGORIES: Category[] = [
  { id: 'default', name: 'Uncategorized', color: '#888888' },
  { id: 'work', name: 'Work', color: '#2563EB' }
];

const PROMPT: Prompt = {
  id: 'prompt-1',
  title: 'Draft email',
  content: 'Hello world',
  category: 'Work',
  createdAt: Date.now(),
  updatedAt: Date.now()
};

/** Insertions in the period, so the Analytics tab has data, and its Full Dashboard in the side panel */
const withUsage = (): UseUsageStatsReturn => ({
  stats: { totalUses: 3, dailyUsage: [], timeOfDayDistribution: [] },
  history: [{ promptId: PROMPT.id, timestamp: Date.now(), platform: 'claude', categoryId: null }],
  prompts: [PROMPT],
  categories: CATEGORIES,
  loading: false,
  error: null,
  refresh: vi.fn(),
  clearHistory: vi.fn()
});

const NARROW = '(width < 360px)';
const originalMatchMedia = window.matchMedia;

/** The side panel under 360px wide, or not */
const sidePanelNarrow = (narrow: boolean): void => {
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === NARROW ? narrow : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  })) as unknown as typeof window.matchMedia;
};

/** A side panel whose width the test changes: under 360px or not, its listeners told as Chrome tells them */
const resizableSidePanel = (narrow: boolean): ((next: boolean) => void) => {
  let matches = narrow;
  const listeners = new Set<() => void>();
  window.matchMedia = vi.fn((query: string) => ({
    get matches() { return query === NARROW ? matches : false; },
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: (_type: string, listener: () => void) => { if (query === NARROW) { listeners.add(listener); } },
    removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); },
    dispatchEvent: vi.fn()
  })) as unknown as typeof window.matchMedia;
  return (next) => {
    matches = next;
    act(() => { for (const listener of listeners) { listener(); } });
  };
};

const renderApp = async (context: 'popup' | 'sidepanel'): Promise<void> => {
  render(<App context={context} />);
  await screen.findByRole('button', { name: `Copy content of ${PROMPT.title} to clipboard` });
};

/** "Prompt copied", from the Library's card */
const copy = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.click(screen.getByRole('button', { name: `Copy content of ${PROMPT.title} to clipboard` }));
  expect(await screen.findByTestId('toast')).toHaveTextContent('Prompt copied');
};

const selectSection = async (user: ReturnType<typeof userEvent.setup>, name: 'Library' | 'Categories' | 'Analytics' | 'Settings'): Promise<void> => {
  await user.click(screen.getByRole('tab', { name }));
  await waitFor(() => { expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true'); });
};

/** The one Notification on screen, in the room the Section makes under its header */
const expectInTheSectionsRoom = (): HTMLElement => {
  const pills = screen.getAllByTestId('toast');
  expect(pills).toHaveLength(1);
  const [pill] = pills;
  const room = screen.getByTestId('section-notification');
  expect(room).toContainElement(pill);
  expect(screen.getByTestId('section')).toContainElement(room);
  // In the flow, as wide as its text, never floating over the header
  expect(pill).toHaveClass('relative', 'w-max', 'max-w-full');
  expect(pill).not.toHaveClass('fixed');
  // Under the Section's title, before its content
  const title = within(screen.getByTestId('section')).getByRole('heading', { level: 1 });
  expect(title.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  return pill;
};

/** Where a pill was put in the document: floating, or in a Section's room */
interface PillInserted {
  text: string;
  floating: boolean;
  inRoom: boolean;
  /** The room it was put in is the one under the Section's header (SectionHeader's, ViewHeader's) */
  underHeader: boolean;
}

const ROOM = '[data-testid="section-notification"]';

/**
 * Notes every pill put in the document from now on, and where it was put, until the returned function
 * is called. A Notification put in twice, floating then in the room, is two pills to a screen reader:
 * each one is its own live region (ToastContainer)
 */
const watchThePills = (): (() => PillInserted[]) => {
  const inserted: PillInserted[] = [];
  const note = (records: MutationRecord[]): void => {
    for (const record of records) {
      const parent = record.target instanceof Element ? record.target : null;
      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement)) {continue;}
        const pills = node.matches('[data-testid="toast"]') ? [node] : [...node.querySelectorAll<HTMLElement>('[data-testid="toast"]')];
        for (const pill of pills) {
          const room = pill.closest(ROOM) ?? parent?.closest(ROOM) ?? null;
          inserted.push({
            text: pill.textContent,
            floating: pill.classList.contains('fixed'),
            inRoom: room !== null,
            // As it was put in: a room under the header follows it, or sits inside it (the Library's)
            underHeader: room !== null && (room.previousElementSibling?.matches('header') === true || room.closest('header') !== null)
          });
        }
      }
    }
  };
  const observer = new MutationObserver(note);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    note(observer.takeRecords());
    observer.disconnect();
    return inserted;
  };
};

/** The one Notification on screen, floating at the top, in no Section's room */
const expectFloating = (): HTMLElement => {
  const pills = screen.getAllByTestId('toast');
  expect(pills).toHaveLength(1);
  const [pill] = pills;
  expect(pill).toHaveClass('fixed', 'top-3', 'z-50');
  expect(screen.getByTestId('section')).not.toContainElement(pill);
  return pill;
};

describe('App: the Notification over a Section (My-Prompt-Manager-dmoc)', () => {
  beforeEach(() => {
    window.location.search = '';
    const storageMock = getMockStorageManager();
    storageMock.getCategories.mockResolvedValue([...CATEGORIES]);
    storageMock.getPrompts.mockResolvedValue([PROMPT]);
    vi.mocked(useUsageStats).mockReturnValue(withUsage());
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true
    });
    sidePanelNarrow(false);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  describe('in a side panel 360px wide or more', () => {
    it('shows it in the room the Analytics tab makes under its header, Full Dashboard above it, and floating again over Settings', async () => {
      const user = userEvent.setup();
      await renderApp('sidepanel');
      await copy(user);
      expectFloating();

      await selectSection(user, 'Analytics');
      const pill = expectInTheSectionsRoom();
      expect(pill).toHaveTextContent('Prompt copied');
      const fullDashboard = screen.getByRole('button', { name: 'Full Dashboard' });
      expect(within(screen.getByRole('banner')).getByRole('button', { name: 'Full Dashboard' })).toBe(fullDashboard);
      expect(fullDashboard.compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      // Settings' header holds the close button alone, clear of a floating pill
      await selectSection(user, 'Settings');
      expectFloating();
      expect(screen.queryByTestId('section-notification')).not.toBeInTheDocument();
    });

    it('keeps the floating pill over the Library and Categories, which make no room', async () => {
      const user = userEvent.setup();
      await renderApp('sidepanel');
      await copy(user);
      expectFloating();
      expect(screen.queryByTestId('section-notification')).not.toBeInTheDocument();

      await selectSection(user, 'Categories');
      expectFloating();
      expect(screen.queryByTestId('section-notification')).not.toBeInTheDocument();
    });
  });

  describe('in the popup', () => {
    it('floats over the Analytics tab, whose header has no Full Dashboard nor close button there', async () => {
      const user = userEvent.setup();
      await renderApp('popup');
      await copy(user);

      await selectSection(user, 'Analytics');
      expectFloating();
      expect(screen.queryByTestId('section-notification')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Full Dashboard' })).not.toBeInTheDocument();
    });
  });

  describe('in a side panel under 360px', () => {
    beforeEach(() => {
      sidePanelNarrow(true);
    });

    it('shows it in the room each Section makes under its header: the Library\'s above its search field', async () => {
      const user = userEvent.setup();
      await renderApp('sidepanel');
      await copy(user);

      const pill = expectInTheSectionsRoom();
      // Laid out whole, as everywhere under 360px
      expect(pill).toHaveClass('min-h-10', 'rounded-[20px]', 'toast-whole-pixels');
      const room = screen.getByTestId('section-notification');
      expect(room.compareDocumentPosition(screen.getByRole('searchbox', { name: 'Search prompts' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      for (const section of ['Categories', 'Analytics', 'Settings'] as const) {
        await selectSection(user, section);
        expect(expectInTheSectionsRoom()).toHaveTextContent('Prompt copied');
      }
    });

    // Settings shows its loading state as it arrives, while it reads the settings. That state had a room of
    // its own at the top, another element than the one under the header: the pill went into it, then
    // into the room under the header 63px lower once the settings were read, its entrance played twice
    // and its live region put in twice. The loading state has the Section header now, so it is one room
    it('puts the Notification in the room under Settings\' header once as Settings arrives, from its loading state on', async () => {
      const user = userEvent.setup();
      await renderApp('sidepanel');
      await copy(user);

      const pills = watchThePills();
      await selectSection(user, 'Settings');
      await screen.findByRole('radio', { name: 'Popup' });

      expect(expectInTheSectionsRoom()).toHaveTextContent('Prompt copied');
      expect(pills()).toEqual([{ text: expect.stringContaining('Prompt copied') as string, floating: false, inRoom: true, underHeader: true }]);
    });

    it('floats above a Category sheet, which puts Categories out of reach, and comes back to the room once it closes', async () => {
      const user = userEvent.setup();
      await renderApp('sidepanel');
      await copy(user);
      await selectSection(user, 'Categories');
      expectInTheSectionsRoom();

      await user.click(screen.getByRole('button', { name: 'Edit category Work' }));
      const sheet = await screen.findByRole('dialog', { name: 'Edit category' });
      // Floating at z-50, over the sheet's z-40: above it, reached there with the pointer
      await waitFor(() => { expectFloating(); });
      expect(sheet.closest('.z-40')).not.toBeNull();

      // Cancel, not Escape, which closes the Notification too
      await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => { expectInTheSectionsRoom(); });
    });

    it('floats above the storage warning, and takes the editor\'s room while the editor is open', async () => {
      const user = userEvent.setup();
      const quotaError: AppError = { type: 'STORAGE_QUOTA_EXCEEDED', message: 'Quota reached' };
      vi.mocked(getMockPromptManager().createPrompt).mockRejectedValue(quotaError);
      await renderApp('sidepanel');
      await copy(user);
      expectInTheSectionsRoom();

      await user.click(screen.getByRole('button', { name: 'Add new prompt' }));
      const inTheEditor = within(screen.getByTestId('editor-notification')).getByTestId('toast');
      expect(inTheEditor).toHaveTextContent('Prompt copied');
      expect(screen.getAllByTestId('toast')).toHaveLength(1);
      // The Library's room waits empty beneath the editor, keeping what it took
      expect(screen.getByTestId('section-notification')).toBeEmptyDOMElement();

      await user.type(screen.getByLabelText('Content'), 'Some content');
      await user.click(within(screen.getByTestId('editor-sheet')).getByRole('button', { name: 'Save' }));
      const warning = await screen.findByRole('dialog', { name: 'Storage Limit Reached' });
      const above = expectFloating();
      expect(warning.compareDocumentPosition(above) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('shows the Notification a save shows as the editor closes in the Section\'s room at once', async () => {
      const user = userEvent.setup();
      vi.mocked(getMockPromptManager().createPrompt).mockResolvedValue({ ...PROMPT, id: 'prompt-2', title: 'Weekly notes' });
      await renderApp('sidepanel');

      await user.click(screen.getByRole('button', { name: 'Add new prompt' }));
      await user.type(screen.getByLabelText('Title'), 'Weekly notes');
      await user.type(screen.getByLabelText('Content'), 'Some content');
      await user.click(within(screen.getByTestId('editor-sheet')).getByRole('button', { name: 'Save' }));

      // As the editor leaves, its sheet still on screen going down, the Notification is in the Library's room
      const pill = await within(screen.getByTestId('section-notification')).findByTestId('toast', {}, { timeout: 3000 });
      expect(pill).toHaveTextContent('Prompt created');
      expect(screen.getAllByTestId('toast')).toHaveLength(1);
    });
  });
});

describe('App: a Category sheet\'s Notification under 360px (My-Prompt-Manager-dmoc)', () => {
  const uncategorized: Category = { id: 'default', name: 'Uncategorized', color: '#888888' };
  const work: Category = { id: 'work', name: 'Work', color: '#2563EB' };

  beforeEach(async () => {
    window.location.search = '';
    vi.mocked(useUsageStats).mockReturnValue(withUsage());
    sidePanelNarrow(true);
    // As stored: the sheet's create, save and delete write and read back through the store
    await chrome.storage.local.set({ prompts: [PROMPT], categories: [uncategorized, work] });
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  const openCategories = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
    render(<App context="sidepanel" />);
    await screen.findByRole('button', { name: `Copy content of ${PROMPT.title} to clipboard` });
    await selectSection(user, 'Categories');
    await screen.findByRole('button', { name: 'Edit category Work' });
  };

  /** The sheet's action done, its Notification shown and the sheet gone: each pill put in the document on the way */
  const pillsOf = async (act: () => Promise<void>, message: string): Promise<PillInserted[]> => {
    const pills = watchThePills();
    await act();
    const notification = await screen.findByTestId('toast');
    expect(notification).toHaveTextContent(message);
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); });
    expectInTheSectionsRoom();
    return pills();
  };

  // The sheet closes in the update that shows its Notification. App heard of it one commit later, from
  // the effect that tells it the sheet is open: in between, the pill was put in floating, above the
  // sheet it thought still open, then again in the room, 1 to 3 ms apart
  it.each([
    {
      message: 'Category created',
      act: async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(screen.getByRole('button', { name: 'Add category' }));
        await screen.findByRole('dialog', { name: 'New category' });
        await user.keyboard('Research{Enter}');
      }
    },
    {
      message: 'Category saved',
      act: async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(screen.getByRole('button', { name: 'Edit category Work' }));
        const name = within(await screen.findByRole('dialog', { name: 'Edit category' })).getByRole('textbox', { name: 'Category name' });
        await user.clear(name);
        await user.type(name, 'Office{Enter}');
      }
    },
    {
      message: 'Category deleted',
      act: async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(screen.getByRole('button', { name: 'Edit category Work' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
      }
    }
  ])('$message is put in the document once, in the room, from its first commit', async ({ message, act }) => {
    const user = userEvent.setup();
    await openCategories(user);

    const pills = await pillsOf(() => act(user), message);

    expect(pills).toEqual([{ text: expect.stringContaining(message) as string, floating: false, inRoom: true, underHeader: true }]);
  });

  // My-Prompt-Manager-og9g: the room follows the side panel's width, so a resize across 360px moves the
  // Notification between the room and the top of the screen, a new pill. The keyboard on its Undo fell to
  // the document with the old pill, and the Category's Undo has no other way back to it
  it.each([
    { from: 'under 360px', to: 'from 360px', narrow: true },
    { from: 'from 360px', to: 'under 360px', narrow: false }
  ])('resized from $from to $to with the keyboard on the Undo of "Category deleted": the Undo in its new place keeps it', async ({ narrow }) => {
    const resize = resizableSidePanel(narrow);
    const user = userEvent.setup();
    await openCategories(user);
    await user.click(screen.getByRole('button', { name: 'Edit category Work' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); });
    const undo = screen.getByRole('button', { name: 'Undo' });
    act(() => { undo.focus(); });

    resize(!narrow);

    const moved = screen.getByRole('button', { name: 'Undo' });
    expect(moved).not.toBe(undo);
    if (narrow) {
      expect(expectFloating()).toContainElement(moved);
    } else {
      expect(expectInTheSectionsRoom()).toContainElement(moved);
    }
    expect(moved).toHaveFocus();
  });

  // Review og9g r1: Error Loading Data takes the place of a Section while the keyboard is on the Undo in
  // its room, and the Notification moves to the pill floating over it. Its new Undo takes the keyboard back
  // in the commit that moves it, before App's own layout effect, which gives Try again the keyboard only
  // when it is on no element: the keyboard stays on Undo, and Try again does not take it (App.tsx, as
  // Error Loading Data shows). Here the read of the Library as Settings is left by its tab, which leaves
  // the cards in place while it runs, refused once the keyboard is on Undo
  it('the keyboard on the Undo in the room as Error Loading Data takes the screen: Undo, in the pill floating over it, keeps it; Try again does not take it', async () => {
    const user = userEvent.setup();
    await openCategories(user);
    await user.click(screen.getByRole('button', { name: 'Edit category Work' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); });
    await selectSection(user, 'Settings');
    let refuse: (error: Error) => void = () => undefined;
    getMockStorageManager().getPrompts.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
    await selectSection(user, 'Library');
    expect(expectInTheSectionsRoom()).toHaveTextContent('Category deleted');
    const undo = screen.getByRole('button', { name: 'Undo' });
    act(() => { undo.focus(); });

    act(() => { refuse(new Error('Storage unavailable')); });

    expect(await screen.findByRole('heading', { name: 'Error Loading Data' })).toBeInTheDocument();
    const pills = screen.getAllByTestId('toast');
    expect(pills).toHaveLength(1);
    expect(screen.queryByTestId('section-notification')).not.toBeInTheDocument();
    const moved = within(pills[0]).getByRole('button', { name: 'Undo' });
    expect(moved).not.toBe(undo);
    expect(moved).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Try again' })).not.toHaveFocus();
  });
});
