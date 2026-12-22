/**
 * The Library's read failed or found malformed data (My-Prompt-Manager-ou48), in App over the store
 * of an opening: StorageManager is the real one over the test storage, its reads made to fail where
 * a test says so.
 *
 * - AC1: Try again on Error Loading Data, from the keyboard, never leaves the keyboard on the document.
 *   While the Library is read again the screen stays, its Try again with the keyboard; a read that
 *   fails again leaves it there. The Library back, the keyboard goes to its active Library filter (All,
 *   as at every opening), or with no Prompt to the main action of the empty Library; another Section
 *   back, to that Section's tab.
 * - AC2: Categories stored malformed (an entry that is not a Category, or a value that is not a list)
 *   show the Library with the Categories that are well formed, never Error Loading Data, never a
 *   TypeError at render.
 * - My-Prompt-Manager-95bk: over such entries, the Category sheet creates and renames a Category, never
 *   a raw TypeError shown as a name refusal, and the entries stay in storage as they are.
 * - My-Prompt-Manager-7v5k: a Try again's read that ends after a later press has read again changes
 *   nothing, the newer outcome standing; Error Loading Data back with no press empties the role=status.
 * - My-Prompt-Manager-648m: Error Loading Data brought by a Category deleted from the keyboard gives Try
 *   again the keyboard, in the commit that shows it; at a plain opening the keyboard stays on no element.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { buildDeletedCategory } from '../../test/builders';
import { getMockStorageManager } from '../../test/mocks';
import { type KeyboardAtCommits, keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';

const ERROR_TITLE = 'Error Loading Data';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const work: Category = { id: 'work', name: 'Work', color: '#DB2777' };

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

const LIBRARY: Prompt[] = [prompt('p1', 'Draft email', 'Work'), prompt('p2', 'Summarize', DEFAULT_CATEGORY)];

const seed = async ({ prompts = LIBRARY, categories = [uncategorized, work] as unknown }: { prompts?: Prompt[]; categories?: unknown } = {}): Promise<void> => {
  await chrome.storage.local.set({ prompts, categories });
};

/** A read of the Prompts that fails when the test says, so it can be looked at while it runs */
const heldRead = (): { fail: (message: string) => void } => {
  let reject: (error: Error) => void = () => undefined;
  getMockStorageManager().getPrompts.mockImplementationOnce(() => new Promise((_, rejectRead) => { reject = rejectRead; }));
  return { fail: (message) => { act(() => { reject(new Error(message)); }); } };
};

/** Error Loading Data's Try again, given the keyboard as a keyboard user gives it: Tab from the document */
const tabToTryAgain = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
  const tryAgain = await screen.findByRole('button', { name: 'Try again' });
  await user.tab();
  expect(tryAgain).toHaveFocus();
  return tryAgain;
};

/**
 * No commit since the press of Try again ended with the keyboard on the document: the control asked to
 * take it does so in the commit that shows it (a layout effect), not after (a passive effect)
 */
const expectNeverOnTheDocument = (keyboard: KeyboardAtCommits): void => {
  expect(keyboard.commits()).toBeGreaterThan(0);
  expect(keyboard.onDocument()).toEqual([]);
};

describe('App: Error Loading Data and malformed stored Categories (My-Prompt-Manager-ou48)', () => {
  beforeEach(() => {
    window.location.search = '';
  });

  describe('AC1: the keyboard after Try again', () => {
    it.each([
      { read: 'getPrompts' },
      { read: 'getCategories' }
    ] as const)('a read that fails again ($read): the screen and its Try again keep the keyboard while the Library is read, and after', async ({ read }) => {
      await seed();
      const storageManager = getMockStorageManager();
      storageManager[read].mockRejectedValueOnce(new Error('Storage unavailable'));
      let rejectAgain: (error: Error) => void = () => undefined;
      storageManager[read].mockImplementationOnce(() => new Promise((_, reject) => { rejectAgain = reject; }));
      const user = userEvent.setup();
      render(<App />);
      const tryAgain = await tabToTryAgain(user);

      await user.keyboard('{Enter}');

      // The Library is being read: the screen stays, and its Try again keeps the keyboard
      expect(screen.getByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      expect(document.activeElement).toBe(tryAgain);
      expect(screen.queryByText('Loading your prompts...')).not.toBeInTheDocument();

      act(() => { rejectAgain(new Error('Still unavailable')); });

      expect(await screen.findByText('Still unavailable')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
      expect(screen.queryAllByTestId('prompt-card')).toHaveLength(0);
    });

    it('the Library back, with Prompts: the keyboard is on its active Library filter, All, never on the document on the way', async () => {
      await seed();
      getMockStorageManager().getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      render(keyboard.wrap(<App />));
      await tabToTryAgain(user);
      keyboard.start();

      await user.keyboard('{Enter}');

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
      expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument();
      await waitFor(() => { expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus(); });
      expect(screen.getByRole('radio', { name: 'All' })).toBeChecked();
      expectNeverOnTheDocument(keyboard);
    });

    it('the Library back, with no Prompt: the keyboard is on the main action of the empty Library, never on the document on the way', async () => {
      await seed({ prompts: [] });
      getMockStorageManager().getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      render(keyboard.wrap(<App />));
      await tabToTryAgain(user);
      keyboard.start();

      await user.keyboard('{Enter}');

      const empty = await screen.findByTestId('library-empty');
      await waitFor(() => { expect(within(empty).getByRole('button', { name: /write your first prompt/i })).toHaveFocus(); });
      expectNeverOnTheDocument(keyboard);
    });

    it('a Try again that fails, then one that reads the Library: the keyboard on Try again, then on All', async () => {
      await seed();
      const failing = heldRead();
      const user = userEvent.setup();
      render(<App />);
      failing.fail('Storage unavailable');
      const tryAgain = await tabToTryAgain(user);
      const again = heldRead();

      await user.keyboard('{Enter}');
      again.fail('Still unavailable');

      expect(await screen.findByText('Still unavailable')).toBeInTheDocument();
      expect(tryAgain).toHaveFocus();

      await user.keyboard('{Enter}');

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
      await waitFor(() => { expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus(); });
    });

    it('another Section back (Categories, after a deletion whose Prompts could not be read again): the keyboard is on its tab, never on the document on the way', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      render(keyboard.wrap(<App />));
      await user.click(await screen.findByRole('tab', { name: 'Categories' }));
      await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
      // The deletion itself goes through; the read of the Prompts after it fails
      const storageManager = getMockStorageManager();
      vi.mocked(storageManager.deleteCategory).mockResolvedValueOnce(buildDeletedCategory(work));
      storageManager.getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
      await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
      const tryAgain = await screen.findByRole('button', { name: 'Try again' });
      act(() => { tryAgain.focus(); });
      keyboard.start();

      await user.keyboard('{Enter}');

      await waitFor(() => { expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument(); });
      await waitFor(() => { expect(screen.getByRole('tab', { name: 'Categories' })).toHaveFocus(); });
      expect(screen.getByRole('tab', { name: 'Categories' })).toHaveAttribute('aria-selected', 'true');
      expectNeverOnTheDocument(keyboard);
    });
  });

  // Code review of My-Prompt-Manager-dclj: in the side panel a floating Notification keeps clear of the
  // close button (src/sidepanel.css). Error Loading Data has none, so the Notification over it stays
  // centered, with its whole room, as in the popup
  it('the Notification over Error Loading Data, which has no close button, stays centered: it carries neither rule that keeps clear of it', async () => {
    await seed();
    const user = userEvent.setup();
    render(<App context="sidepanel" />);
    // On the Library, which has the close button, a Notification keeps clear of it
    await user.click((await screen.findAllByRole('button', { name: /^Copy content of / }))[0]);
    expect(await screen.findByTestId('toast')).toHaveClass('toast-clear-close', 'toast-room-clear-close');

    await user.click(screen.getByRole('tab', { name: 'Categories' }));
    await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
    // The deletion itself goes through; the read of the Prompts after it fails
    const storageManager = getMockStorageManager();
    vi.mocked(storageManager.deleteCategory).mockResolvedValueOnce(buildDeletedCategory(work));
    storageManager.getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
    await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));

    expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Close/ })).not.toBeInTheDocument();
    const notification = await screen.findByTestId('toast');
    expect(notification).toHaveTextContent(/Category deleted|Couldn't delete Category/);
    expect(notification).toHaveClass('fixed', 'left-1/2', 'max-w-[calc(100%-32px)]');
    expect(notification).not.toHaveClass('toast-clear-close');
    expect(notification).not.toHaveClass('toast-room-clear-close');
  });

  // My-Prompt-Manager-648m: Error Loading Data that the user's own action brings takes the place of a
  // screen whose control had the keyboard; that control leaves, and Try again takes the keyboard
  describe('the keyboard as Error Loading Data shows (My-Prompt-Manager-648m)', () => {
    it('AC1: a Category deleted from the keyboard, the read of the Prompts after it refused: Try again takes the keyboard in the commit that shows the screen, never on the document from the press of Delete', async () => {
      await seed();
      const user = userEvent.setup();
      const keyboard = keyboardAtCommits();
      render(keyboard.wrap(<App />));
      await user.click(await screen.findByRole('tab', { name: 'Categories' }));
      await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
      // The deletion itself goes through; the read of the Prompts after it fails
      const storageManager = getMockStorageManager();
      vi.mocked(storageManager.deleteCategory).mockResolvedValueOnce(buildDeletedCategory(work));
      storageManager.getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
      const del = within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' });
      act(() => { del.focus(); });
      keyboard.start();

      await user.keyboard('{Enter}');

      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
      expectNeverOnTheDocument(keyboard);
    });

    // A repeat of Enter as the first keydown Try again gets, here Tabbed to at a plain opening: what a held
    // Enter sends once Try again has taken the keyboard from a Category's Delete or from "Add 9 prompts"
    it('the repeats of a held Enter that reach Try again press nothing; a fresh Enter reads the Library again', async () => {
      await seed();
      getMockStorageManager().getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
      const user = userEvent.setup();
      render(<App />);
      const tryAgain = await tabToTryAgain(user);
      const getPrompts = getMockStorageManager().getPrompts;
      const reads = getPrompts.mock.calls.length;

      const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
      act(() => { tryAgain.dispatchEvent(repeat); });

      // The unit proof is defaultPrevented: happy-dom makes no click of an Enter keydown, so the count
      // below would hold without the guard. The real proof is the e2e held-Enter test of
      // tests/e2e/library/load-error-focus.spec.ts, in Chrome
      expect(repeat.defaultPrevented).toBe(true);
      expect(getPrompts.mock.calls.length).toBe(reads);
      expect(tryAgain).toHaveAccessibleName('Try again');

      await user.keyboard('{Enter}');

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
      expect(getPrompts.mock.calls.length).toBe(reads + 1);
    });

    it('AC2: a plain opening whose read fails: the keyboard stays on no element, as a normal opening leaves it, and the first Tab reaches Try again', async () => {
      await seed();
      getMockStorageManager().getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
      const user = userEvent.setup();
      render(<App />);

      const tryAgain = await screen.findByRole('button', { name: 'Try again' });
      // Whatever the commit's effects would do with the keyboard has run
      await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });

      expect(document.activeElement).toBe(document.body);
      await user.tab();
      expect(tryAgain).toHaveFocus();
    });
  });

  // My-Prompt-Manager-0izf: neither the screen's heading nor its message was in a live region, and the load
  // status empties as the screen shows, so a screen reader said nothing of a read that failed
  describe('Error Loading Data is read out as it takes the screen, once (My-Prompt-Manager-0izf)', () => {
    /** The live regions with something to say, by role: the alerts, and the role=status */
    const said = () => [...screen.queryAllByRole('alert'), ...screen.queryAllByRole('status')]
      .map(region => ({ role: region.getAttribute('role'), text: region.textContent }))
      .filter(({ text }) => text !== '');

    it.each(['getPrompts', 'getCategories'] as const)('AC1: at a plain opening whose read fails (%s): an alert holds the heading and the message, the load status says nothing, and Try again is not described by them', async (read) => {
      await seed();
      getMockStorageManager()[read].mockRejectedValueOnce(new Error('Storage unavailable'));
      render(<App />);

      const heading = await screen.findByRole('heading', { name: ERROR_TITLE });

      const alert = screen.getByRole('alert');
      expect(alert).toContainElement(heading);
      expect(alert).toHaveTextContent(`${ERROR_TITLE}Storage unavailable`);
      expect(said()).toEqual([{ role: 'alert', text: `${ERROR_TITLE}Storage unavailable` }]);
      // Neither its name nor its description repeats the message as it takes the keyboard
      const tryAgain = screen.getByRole('button', { name: 'Try again' });
      expect(alert).not.toContainElement(tryAgain);
      expect(tryAgain).toHaveAccessibleDescription('');
    });

    it('over a Section, a Category deleted from the keyboard and the read after it refused: the alert, and Try again with the keyboard', async () => {
      await seed();
      const user = userEvent.setup();
      render(<App />);
      await user.click(await screen.findByRole('tab', { name: 'Categories' }));
      await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
      const storageManager = getMockStorageManager();
      vi.mocked(storageManager.deleteCategory).mockResolvedValueOnce(buildDeletedCategory(work));
      storageManager.getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
      act(() => { within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }).focus(); });

      await user.keyboard('{Enter}');

      expect(await screen.findByRole('alert')).toHaveTextContent(`${ERROR_TITLE}Storage unavailable`);
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
    });

    it('once Try again is pressed, the load status alone says how it went: a read that fails again with another message is not read out twice; the screen back after the Library is a new alert', async () => {
      await seed();
      const getPrompts = getMockStorageManager().getPrompts;
      getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
      const user = userEvent.setup();
      render(<App />);
      await tabToTryAgain(user);
      const first = screen.getByRole('alert');

      for (const message of ['Still unavailable', 'Unavailable for good']) {
        const retry = heldRead();
        await user.keyboard('{Enter}');
        // Busy, over the message it tries past: nothing is said, again or anew
        expect(said()).toEqual([]);
        retry.fail(message);
        expect(await screen.findByText(message)).toBeInTheDocument();
        expect(said()).toEqual([{ role: 'status', text: "Still couldn't read your library" }]);
      }

      await user.keyboard('{Enter}');
      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
      expect(said()).toEqual([{ role: 'status', text: 'Your library is back' }]);

      await user.click(screen.getByRole('tab', { name: 'Settings' }));
      getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
      await user.click(screen.getByRole('tab', { name: 'Library' }));
      const again = await screen.findByRole('alert');
      expect(again).toHaveTextContent(`${ERROR_TITLE}Storage unavailable`);
      expect(again).not.toBe(first);
      expect(screen.getByTestId('load-status')).toBeEmptyDOMElement();
    });
  });

  describe('Try again shows that it reads, and says how it went (My-Prompt-Manager-p4y9)', () => {
    /** How long Try again waits for a read before it can be pressed again (RETRY_READ_BOUND_MS) */
    const BOUND_MS = 10_000;

    /** The read of the Prompts made by the press of Try again, held until the test settles it */
    const heldRetry = (): { succeed: () => void; fail: (message: string) => void } => {
      let resolve: (prompts: Prompt[]) => void = () => undefined;
      let reject: (error: Error) => void = () => undefined;
      getMockStorageManager().getPrompts.mockImplementationOnce(() => new Promise<Prompt[]>((resolveRead, rejectRead) => { resolve = resolveRead; reject = rejectRead; }));
      return {
        succeed: () => { act(() => { resolve(LIBRARY); }); },
        fail: (message) => { act(() => { reject(new Error(message)); }); }
      };
    };

    /** The live region that says how Try again went: in the document before the press, and after it */
    const loadStatus = (): HTMLElement => screen.getByTestId('load-status');

    /** Opens the popup on Error Loading Data, the opening's read of the Prompts refused, the keyboard on Try again */
    const openOnTheError = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
      await seed();
      getMockStorageManager().getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
      render(<App />);
      return tabToTryAgain(user);
    };

    it('AC1: while it reads, Try again shows the busy state of the Loading State and keeps the keyboard, aria-disabled and never disabled; a press meanwhile reads nothing more', async () => {
      const user = userEvent.setup();
      const tryAgain = await openOnTheError(user);
      const retry = heldRetry();

      await user.keyboard('{Enter}');

      // The same button, busy: its spinner and its label, the keyboard on it
      expect(tryAgain).toHaveAccessibleName('Trying again...');
      expect(tryAgain).toHaveAttribute('aria-disabled', 'true');
      expect(tryAgain).not.toBeDisabled();
      expect(tryAgain).toHaveFocus();
      expect(tryAgain.querySelector('[aria-hidden="true"].animate-spin')).not.toBeNull();
      const reads = getMockStorageManager().getPrompts.mock.calls.length;
      await user.keyboard('{Enter}');
      await user.click(tryAgain);
      expect(getMockStorageManager().getPrompts.mock.calls.length).toBe(reads);

      retry.succeed();

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
    });

    it('AC2: the Library back, the role=status says so, the same live region as before the press, silent while it read', async () => {
      const user = userEvent.setup();
      await openOnTheError(user);
      const status = loadStatus();
      expect(status).toHaveAttribute('role', 'status');
      expect(status).toBeEmptyDOMElement();
      const retry = heldRetry();

      await user.keyboard('{Enter}');
      expect(status).toBeEmptyDOMElement();
      retry.succeed();

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
      expect(loadStatus()).toBe(status);
      expect(status).toHaveTextContent('Your library is back');
    });

    // PR #610's e2e on 51d05623: the status first in #root, the side panel's editor motion measured it
    // (its sr-only box at -1px) for the app. The app is the root's first element, on either screen
    it('AC2: the live region comes after the screen, never first in the root, on the error screen and on the Library', async () => {
      const user = userEvent.setup();
      await openOnTheError(user);
      const status = loadStatus();
      const root = status.parentElement;
      expect(root?.firstElementChild).not.toBe(status);
      expect(root?.firstElementChild).toContainElement(screen.getByRole('heading', { name: ERROR_TITLE }));

      await user.keyboard('{Enter}');

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
      expect(loadStatus()).toBe(status);
      expect(status.parentElement).toBe(root);
      expect(root?.firstElementChild).not.toBe(status);
      expect(root?.firstElementChild).toContainElement(screen.getAllByTestId('prompt-card')[0]);
    });

    it('AC2: the read failing again, the role=status says so; Try again leaves its busy state, the keyboard on it', async () => {
      const user = userEvent.setup();
      const tryAgain = await openOnTheError(user);
      const status = loadStatus();
      const retry = heldRetry();

      await user.keyboard('{Enter}');
      retry.fail('Still unavailable');

      await waitFor(() => { expect(status).toHaveTextContent("Still couldn't read your library"); });
      expect(screen.getByText('Still unavailable')).toBeInTheDocument();
      expect(tryAgain).toHaveAccessibleName('Try again');
      expect(tryAgain).not.toHaveAttribute('aria-disabled');
      expect(tryAgain).toHaveFocus();
    });

    // Owner decision on PR #610: a failure is held so its busy state is seen, a success is not
    describe('the busy state held 300 ms after the press when the read fails again (RETRY_FAILURE_HOLD_MS)', () => {
      afterEach(() => { vi.useRealTimers(); });

      it('a read that fails again at once: "Trying again..." stays until 300 ms after the press, over the message it tries past, nothing said; a press meanwhile reads nothing; at 300 ms, Try again with the failure, the role=status saying so then, the keyboard on it', async () => {
        const user = userEvent.setup();
        const tryAgain = await openOnTheError(user);
        const status = loadStatus();
        const getPrompts = getMockStorageManager().getPrompts;
        getPrompts.mockRejectedValueOnce(new Error('Still unavailable'));
        vi.useFakeTimers();

        act(() => { tryAgain.click(); });
        // The reads end, the Prompts' refused, with no time gone by
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(screen.queryByText('Still unavailable')).not.toBeInTheDocument();

        await act(async () => { await vi.advanceTimersByTimeAsync(299); });
        expect(tryAgain).toHaveAccessibleName('Trying again...');
        expect(tryAgain).toHaveAttribute('aria-disabled', 'true');
        expect(tryAgain).toHaveFocus();
        expect(screen.getByText('Storage unavailable')).toBeInTheDocument();
        expect(screen.queryByText('Still unavailable')).not.toBeInTheDocument();
        expect(status).toBeEmptyDOMElement();
        const reads = getPrompts.mock.calls.length;
        act(() => { tryAgain.click(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(getPrompts.mock.calls.length).toBe(reads);

        await act(async () => { await vi.advanceTimersByTimeAsync(1); });
        expect(tryAgain).toHaveAccessibleName('Try again');
        expect(tryAgain).not.toHaveAttribute('aria-disabled');
        expect(tryAgain).toHaveFocus();
        expect(screen.getByText('Still unavailable')).toBeInTheDocument();
        expect(status).toHaveTextContent("Still couldn't read your library");
      });

      it('a read that works at once: the Library as soon as the reads end, not held', async () => {
        const user = userEvent.setup();
        const tryAgain = await openOnTheError(user);
        vi.useFakeTimers();

        act(() => { tryAgain.click(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });

        expect(screen.getAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
        expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument();
        expect(loadStatus()).toHaveTextContent('Your library is back');
      });

      it('unmounted during the hold of a failure, it leaves no timer behind', async () => {
        await seed();
        const getPrompts = getMockStorageManager().getPrompts;
        getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
        const user = userEvent.setup();
        const { unmount } = render(<App />);
        const tryAgain = await tabToTryAgain(user);
        getPrompts.mockRejectedValueOnce(new Error('Still unavailable'));
        vi.useFakeTimers();
        act(() => { tryAgain.click(); });
        await act(async () => { await vi.advanceTimersByTimeAsync(100); });
        expect(tryAgain).toHaveAccessibleName('Trying again...');

        unmount();

        expect(vi.getTimerCount()).toBe(0);
      });
    });

    it('AC3: a read that never settles: Try again stays busy for 10 s, then can be pressed again and the role=status says so; a read that works then brings the Library', async () => {
      const user = userEvent.setup();
      const tryAgain = await openOnTheError(user);
      const status = loadStatus();
      getMockStorageManager().getPrompts.mockImplementationOnce(() => new Promise<Prompt[]>(() => undefined));
      // Faked from here, still running with the real clock, so the reads and user-event's waits go on
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        await user.keyboard('{Enter}');
        expect(tryAgain).toHaveAttribute('aria-disabled', 'true');

        // 100ms short of the bound (the clock also moves with real time while the test runs): still busy
        act(() => { vi.advanceTimersByTime(BOUND_MS - 100); });
        expect(tryAgain).toHaveAttribute('aria-disabled', 'true');
        expect(status).toBeEmptyDOMElement();

        act(() => { vi.advanceTimersByTime(100); });
        expect(tryAgain).not.toHaveAttribute('aria-disabled');
        expect(tryAgain).toHaveAccessibleName('Try again');
        expect(tryAgain).toHaveFocus();
        expect(status).toHaveTextContent('Still reading your library. You can try again.');
        expect(screen.getByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }

      // Pressed again: a new read, which works
      await user.keyboard('{Enter}');

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
      expect(status).toHaveTextContent('Your library is back');
      await waitFor(() => { expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus(); });
    });

    // A Try again's read hung past the bound, a later Try again brought the Library back, then the hung
    // read failed: Error Loading Data came back over a working Library, the status still saying it was
    // back and the keyboard on the document. Only the newest read counts (usePrompts, useCategories)
    describe('a read that ends after a newer one has started (My-Prompt-Manager-7v5k)', () => {
      /** The read of the Prompts made by the next press of Try again, hung until the test ends it */
      const hungRead = (): { succeed: () => Promise<void>; fail: (message: string) => Promise<void> } => {
        let resolve: (prompts: Prompt[]) => void = () => undefined;
        let reject: (error: Error) => void = () => undefined;
        getMockStorageManager().getPrompts.mockImplementationOnce(() => new Promise<Prompt[]>((resolveRead, rejectRead) => { resolve = resolveRead; reject = rejectRead; }));
        /** Ends the read, then lets everything it set off run, a macrotask included */
        const end = async (settle: () => void): Promise<void> => {
          await act(async () => {
            settle();
            await new Promise((done) => { setTimeout(done, 0); });
          });
        };
        return {
          succeed: () => end(() => { resolve(LIBRARY); }),
          fail: (message) => end(() => { reject(new Error(message)); })
        };
      };

      /** Enter on Try again, its Prompts read hung: once the bound has passed, Try again can be pressed again */
      const pressPastTheBound = async (user: ReturnType<typeof userEvent.setup>, tryAgain: HTMLElement): Promise<void> => {
        // Faked from here, still running with the real clock, so the reads and user-event's waits go on
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          await user.keyboard('{Enter}');
          expect(tryAgain).toHaveAttribute('aria-disabled', 'true');
          act(() => { vi.advanceTimersByTime(BOUND_MS); });
          expect(tryAgain).not.toHaveAttribute('aria-disabled');
          expect(loadStatus()).toHaveTextContent('Still reading your library. You can try again.');
        } finally {
          vi.useRealTimers();
        }
      };

      it.each([
        { categories: 'read', press: 'the hung press reads the Categories' },
        { categories: 'refused', press: 'the hung press has its Categories read refused (the reviewer\'s case on PR #610)' }
      ] as const)('AC1: a Try again whose Prompts read hangs ($press), a later Try again that brings the Library, then the hung read failing: the Library stays, no Error Loading Data, the role=status still says it is back, the keyboard on All', async ({ categories }) => {
        const user = userEvent.setup();
        const tryAgain = await openOnTheError(user);
        const status = loadStatus();
        const hung = hungRead();
        if (categories === 'refused') {
          getMockStorageManager().getCategories.mockRejectedValueOnce(new Error('Categories unavailable'));
        }
        await pressPastTheBound(user, tryAgain);

        await user.keyboard('{Enter}');
        expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
        await waitFor(() => { expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus(); });
        expect(status).toHaveTextContent('Your library is back');

        await hung.fail('Storage unavailable, too late');

        expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument();
        expect(screen.queryByText('Storage unavailable, too late')).not.toBeInTheDocument();
        expect(screen.getAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
        expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus();
        expect(loadStatus()).toBe(status);
        expect(status).toHaveTextContent('Your library is back');
      });

      // The newer outcome stands, here a failure: Try again, pressed last, said the read failed again,
      // and that stays what the screen and the role=status say. Try again is the way on
      it('AC2: a Try again whose Prompts read hangs, a later Try again whose read fails, then the hung read working: the newer failure stands, Error Loading Data with its message, the role=status still saying the read failed again, the keyboard on Try again', async () => {
        const user = userEvent.setup();
        const tryAgain = await openOnTheError(user);
        const status = loadStatus();
        const hung = hungRead();
        await pressPastTheBound(user, tryAgain);

        getMockStorageManager().getPrompts.mockRejectedValueOnce(new Error('Still unavailable'));
        await user.keyboard('{Enter}');
        await waitFor(() => { expect(status).toHaveTextContent("Still couldn't read your library"); });
        expect(screen.getByText('Still unavailable')).toBeInTheDocument();

        await hung.succeed();

        expect(screen.getByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
        expect(screen.getByText('Still unavailable')).toBeInTheDocument();
        expect(screen.queryAllByTestId('prompt-card')).toHaveLength(0);
        expect(tryAgain).toHaveAccessibleName('Try again');
        expect(tryAgain).not.toHaveAttribute('aria-disabled');
        expect(tryAgain).toHaveFocus();
        expect(status).toHaveTextContent("Still couldn't read your library");

        // The way on: Try again reads again, and brings the Library
        await user.keyboard('{Enter}');
        expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
        expect(status).toHaveTextContent('Your library is back');
      });

      it('AC3: Error Loading Data back with no press of Try again (the Library back, then the Prompts read after a Category\'s deletion refused): the role=status no longer says the Library is back, it says nothing; Try again then says it again', async () => {
        const user = userEvent.setup();
        await openOnTheError(user);
        const status = loadStatus();
        await user.keyboard('{Enter}');
        expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
        expect(status).toHaveTextContent('Your library is back');

        await user.click(screen.getByRole('tab', { name: 'Categories' }));
        await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
        const storageManager = getMockStorageManager();
        vi.mocked(storageManager.deleteCategory).mockResolvedValueOnce(buildDeletedCategory(work));
        storageManager.getPrompts.mockRejectedValueOnce(new Error('Storage unavailable again'));
        await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));

        expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
        expect(screen.getByText('Storage unavailable again')).toBeInTheDocument();
        expect(loadStatus()).toBe(status);
        expect(status).toBeEmptyDOMElement();

        const tryAgain = screen.getByRole('button', { name: 'Try again' });
        act(() => { tryAgain.focus(); });
        await user.keyboard('{Enter}');
        await waitFor(() => { expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument(); });
        expect(status).toHaveTextContent('Your library is back');
      });
    });
  });

  describe('AC2: Categories stored malformed', () => {
    it.each<{ stored: string; categories: unknown }>([
      { stored: '[null, Uncategorized, Work]', categories: [null, uncategorized, work] },
      { stored: '[Uncategorized, null, Work]', categories: [uncategorized, null, work] },
      { stored: 'an object that is not a list', categories: { id: 'work', name: 'Work' } },
      { stored: '[Uncategorized, an entry without a string name, Work]', categories: [uncategorized, { id: 'nameless', name: 42 }, work] },
      { stored: '[an entry without a name, Uncategorized, Work]', categories: [{ id: 'nameless' }, uncategorized, work] }
    ])('$stored: the Library with its Prompts and the filters of the well-formed Categories, never Error Loading Data; Categories lists them', async ({ categories }) => {
      await seed({ categories });
      const wellFormed = Array.isArray(categories);
      const user = userEvent.setup();

      render(<App />);

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
      expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument();
      if (wellFormed) {
        expect(screen.getByRole('radio', { name: 'Work' })).toBeInTheDocument();
      }

      await user.click(screen.getByRole('tab', { name: 'Categories' }));

      expect(await screen.findByRole('heading', { name: 'Categories' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument();
      // The well-formed Categories, and no row for an entry that is not one
      const rows = screen.queryAllByRole('button', { name: /^Edit category / }).map((button) => button.getAttribute('aria-label'));
      expect(rows).toEqual(wellFormed ? ['Edit category Work'] : []);
    });
  });

  // My-Prompt-Manager-95bk: the Category writers skip the entries getCategories skips, so the sheet
  // creates and renames over them instead of showing the raw TypeError as a name refusal
  describe('the Category sheet over Categories stored malformed (My-Prompt-Manager-95bk)', () => {
    // What a raw TypeError reads like, as the sheet showed it before ("Cannot read properties of null
    // (reading 'name')", "c.name.toLowerCase is not a function")
    const RAW_TYPE_ERROR = /Cannot read properties|is not a function|TypeError/;
    const MALFORMED = [
      { stored: '[Uncategorized, null, Work]', malformed: null },
      { stored: '[Uncategorized, an entry whose name is a number, Work]', malformed: { id: 'numbered', name: 42 } },
      { stored: '[Uncategorized, an entry without a name, Work]', malformed: { id: 'nameless' } }
    ];

    const storedCategories = async (): Promise<unknown> => (await chrome.storage.local.get('categories')).categories;
    const categoryRows = (): Array<string | null> =>
      screen.queryAllByRole('button', { name: /^Edit category / }).map((button) => button.getAttribute('aria-label'));

    const openCategories = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
      render(<App />);
      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(LIBRARY.length);
      await user.click(screen.getByRole('tab', { name: 'Categories' }));
      expect(await screen.findByRole('button', { name: 'Edit category Work' })).toBeInTheDocument();
    };

    it.each(MALFORMED)('$stored: a Category created from the sheet is created and confirmed, never a raw TypeError; the entry stays as it is', async ({ malformed }) => {
      await seed({ categories: [uncategorized, malformed, work] });
      const user = userEvent.setup();
      await openCategories(user);

      await user.click(screen.getByRole('button', { name: 'Add category' }));
      const sheet = screen.getByRole('dialog', { name: 'New category' });
      await user.keyboard('Research{Enter}');

      const notification = await screen.findByTestId('toast');
      expect(notification).toHaveTextContent('Category created');
      expect(notification).toHaveTextContent('Research');
      await waitFor(() => { expect(sheet).not.toBeInTheDocument(); });
      expect(screen.queryByText(RAW_TYPE_ERROR)).not.toBeInTheDocument();
      expect(categoryRows()).toEqual(['Edit category Work', 'Edit category Research']);
      expect(await storedCategories()).toEqual([uncategorized, malformed, work, { id: expect.any(String), name: 'Research', color: expect.any(String) }]);
    });

    it.each(MALFORMED)('$stored: a Category renamed from the sheet is renamed in its place and confirmed, never a raw TypeError; the entry stays as it is', async ({ malformed }) => {
      await seed({ categories: [uncategorized, malformed, work] });
      const user = userEvent.setup();
      await openCategories(user);

      await user.click(screen.getByRole('button', { name: 'Edit category Work' }));
      const sheet = screen.getByRole('dialog', { name: 'Edit category' });
      const name = within(sheet).getByRole('textbox', { name: 'Category name' });
      await user.clear(name);
      await user.type(name, 'Office{Enter}');

      const notification = await screen.findByTestId('toast');
      expect(notification).toHaveTextContent('Category saved');
      expect(notification).toHaveTextContent('Office');
      await waitFor(() => { expect(sheet).not.toBeInTheDocument(); });
      expect(screen.queryByText(RAW_TYPE_ERROR)).not.toBeInTheDocument();
      expect(categoryRows()).toEqual(['Edit category Office']);
      expect(await storedCategories()).toEqual([uncategorized, malformed, { ...work, name: 'Office' }]);
    });
  });
});
