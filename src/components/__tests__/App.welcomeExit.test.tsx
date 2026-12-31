/**
 * Leaving the Welcome for a ready Library (My-Prompt-Manager-ojz.9), in App over the store of an
 * opening: the Packs selected added, the Welcome finished, the Library on All with a Notification
 * (scenario 2); or no Pack, the Library, then the editor on a new Prompt (scenario 3); a refused
 * add keeping the Welcome at its last step, its failure Notification staying with Try again
 * (My-Prompt-Manager-ojz.20) until a Pack is toggled, and its Try again refused again keeping the
 * keyboard (My-Prompt-Manager-5lf), which the primary button holds while the add runs, as after Escape
 * on Try again (My-Prompt-Manager-o9ro); never What's new right after the Welcome out of Debug
 * mode. StorageManager is the real one over the test storage, so the Prompts listed are the ones
 * stored.
 */
import { act, fireEvent, getConfig, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, Profiler, type ReactElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import App from '../../App';
import { type LaunchStateChange, writeLaunchState } from '../../launch/write';
import { SITE_SETTINGS_KEY } from '../../services/siteSettings';
import { getMockStorageManager } from '../../test/mocks';
import { waitForEditorToLeave } from '../../test/utils/editorLeaves';
import { keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { MOTION } from '../../theme/motion';
import type { Prompt } from '../../types';
import { PACKS } from '../../welcome/packs';
import { WELCOME_KEY, type WelcomeRecord } from '../../welcome/storage';
import { WHATS_NEW_KEY } from '../../whatsNew/storage';

// The real writer, watched: how many times the Welcome is recorded finished
vi.mock('../../launch/write', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../launch/write')>();
  return { ...actual, writeLaunchState: vi.fn(actual.writeLaunchState) };
});

const WHATS_NEW = /what.s new/i;
const LIBRARY_HEADING = /my prompt manager/i;

const DEFAULTS = PACKS.filter((pack) => pack.defaultSelected);
const DEFAULT_PROMPTS = DEFAULTS.flatMap((pack) => pack.prompts);
const ADDED = `${String(DEFAULT_PROMPTS.length)} prompts added`;
/** The Notification's second line after an exit with Packs: the next step, in the AI chat (My-Prompt-Manager-ojz.19) */
const IN_THE_CHAT = 'Open your AI chat and type //';

/** The store of an opening: the Library, the Welcome record, the What's new record, Debug mode */
const openingOver = async ({
  prompts = [],
  welcome,
  installedVersion = '2.0.0',
  lastSeenVersion,
  debugMode = false
}: {
  prompts?: Prompt[];
  welcome: WelcomeRecord;
  installedVersion?: string;
  lastSeenVersion?: string;
  debugMode?: boolean;
}): Promise<void> => {
  await chrome.storage.local.set({
    prompts,
    [WELCOME_KEY]: welcome,
    [WHATS_NEW_KEY]: { installedVersion, ...(lastSeenVersion === undefined ? {} : { lastSeenVersion }) },
    [SITE_SETTINGS_KEY]: { debugMode }
  });
};

const stored = async <T,>(key: string): Promise<T> => (await chrome.storage.local.get(key))[key] as T;

/** Lets a screen that should not come show up */
const settle = (ms = 20): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });

const primary = (): HTMLElement => screen.getByTestId('welcome-primary');

/** Renders the popup, in `wrap` when given, and waits for the Welcome at `step` (0 to 2) */
const openWelcome = async (step: number, wrap: (app: ReactElement) => ReactElement = (app) => app): Promise<void> => {
  render(wrap(<App />));
  expect(await screen.findByTestId('welcome')).toHaveAttribute('data-welcome-step', String(step));
};

/**
 * Watches the document for an element that brings one of `texts`, even one gone again before the
 * test looks: the Library's loading state, or its empty state, flashing on the way out of the Welcome
 */
const watchForFlash = (texts: readonly string[]): (() => string[]) => {
  const seen = new Set<string>();
  const note = (records: readonly MutationRecord[]): void => {
    for (const node of records.flatMap((record) => [...record.addedNodes])) {
      for (const text of texts.filter((candidate) => node.textContent?.includes(candidate))) {
        seen.add(text);
      }
    }
  };
  const observer = new MutationObserver(note);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    note(observer.takeRecords());
    observer.disconnect();
    return [...seen];
  };
};

/** The failure Notification of a refused add, the only alert over the Welcome */
const ALERT = '[role="alert"]';

/** The flag React reads to warn about an update outside `act`, which Testing Library's asyncWrapper turns off while it waits */
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const isActEnvironment = (): boolean | undefined => actEnvironment.IS_REACT_ACT_ENVIRONMENT;

/** Why a press meant to come before a commit's passive effects fails its test: it came after them */
const PASSIVE_EFFECTS_FIRST =
  'React ran the passive effects of the commit that put the element in the document before the press: this test no longer presses in the window it guards';

/**
 * A press of the user's in the window between a commit and its passive effects
 * (My-Prompt-Manager-lo4l, My-Prompt-Manager-5frc). `wrap` goes around App: a Profiler whose
 * onPostCommit React calls once it has run the passive effects of a commit under it (in its
 * development build, which the tests run; @types/react does not declare that prop). `press(run)`
 * calls `run` as soon as an element matching `selector` comes into the document: in the microtask
 * after the commit that put it there, once that commit's layout effects have run (happy-dom delivers
 * a MutationObserver's records with `queueMicrotask`). Each element is read apart: one that has gone
 * since React ran the passive effects of a commit that showed it does not count against the next, so
 * a test can press as a second Notification shows, a first one gone (My-Prompt-Manager-qu0d).
 *
 * That press comes before the commit's passive effects only when React 19.3.1 made the commit in a
 * task of its Scheduler: off the Sync lane (an update from a promise, such as the add settling, not
 * from a click or a key), outside `act`, and with no layout effect of the commit setting state. React
 * then yields to the browser and runs them in a later task, where a press of the user's can land
 * first. On the Sync lane it runs them before the commit returns; when a layout effect sets state,
 * before that update renders; inside `act`, before `act` returns. A test of that window would then
 * pass on the bug, so `press` presses nothing and rejects with PASSIVE_EFFECTS_FIRST. It rejects with
 * `run`'s own error when `run` throws, and when nothing matching `selector` comes within the time a
 * findBy waits (asyncUtilTimeout, on the real clock). The guard of the hook alone, which no tree
 * around it can move out of that window, is the Profiler test of
 * src/hooks/__tests__/useWelcomeExit.test.ts: it presses inside the commit.
 *
 * It waits as a findBy does, through Testing Library's asyncWrapper: React's updates from the add
 * settling are outside `act` by design, and that wrapper sets IS_REACT_ACT_ENVIRONMENT to false, so
 * React does not warn about them, until its promise settles. It resolves once `run` has returned and
 * the wrapper has let a task go by. A test that ends before the press (it failed before the element
 * came) ends the wait too: the observer goes and the promise rejects, and the test is finished only
 * once the press is settled, so the tests after it have nothing left to press.
 *
 * A wait pending at the same time (a waitFor, a findBy) goes through that wrapper too, and each wrapper
 * puts back the value it read when it began: a wait begun during the press reads the false the press
 * set, and a press begun during a wait reads the false the wait set. Whichever ends last can leave
 * IS_REACT_ACT_ENVIRONMENT off (My-Prompt-Manager-npvb). So `press` returns a thenable, not the
 * wrapper's promise: each await of it turns IS_REACT_ACT_ENVIRONMENT on, as Testing Library's beforeAll
 * sets it for the whole file, once the press has settled; and the test's end turns it on once more,
 * after the press, so the tests after it hear React's act warnings whatever the order of its awaits.
 * Await a wait that ends after the press before awaiting the press: awaited after it, the wait turns
 * IS_REACT_ACT_ENVIRONMENT off again, and React's act warnings stay off for the rest of that test.
 */
const beforePassiveEffects = (selector: string): { wrap: (app: ReactElement) => ReactElement; press: (run: () => void) => PromiseLike<void> } => {
  // The elements matching `selector` that were in the document once React had run a commit's passive effects
  const settled = new WeakSet<Element>();
  // A variable, not a literal in the call: ProfilerProps has no onPostCommit
  const profiler = {
    id: 'passive-effects',
    onRender: (): void => undefined,
    onPostCommit: (): void => {
      document.querySelectorAll(selector).forEach((element) => { settled.add(element); });
    }
  };
  const wrap = (app: ReactElement): ReactElement => createElement(Profiler, profiler, app);
  /** Presses as `run` once the element comes; `ending` is given the way to end the wait first */
  const pressWhenShown = (run: () => void, ending: (end: () => void) => void): Promise<void> =>
    new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        const element = document.querySelector(selector);
        if (element === null) {
          return;
        }
        stop();
        if (settled.has(element)) {
          reject(new Error(PASSIVE_EFFECTS_FIRST));
          return;
        }
        try {
          run();
          resolve();
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
      const { asyncUtilTimeout } = getConfig();
      const timeout = setTimeout(() => {
        stop();
        reject(new Error(`Nothing matching ${selector} came into the document within ${String(asyncUtilTimeout)}ms`));
      }, asyncUtilTimeout);
      const stop = (): void => {
        observer.disconnect();
        clearTimeout(timeout);
      };
      observer.observe(document.body, { childList: true, subtree: true });
      ending(() => {
        stop();
        reject(new Error(`The test ended before anything matching ${selector} came into the document`));
      });
    });
  const press = (run: () => void): PromiseLike<void> => {
    // On, as Testing Library's beforeAll sets it for the whole file: not the value read here, which a
    // wait pending at the press has turned off
    const putBack = (): void => { actEnvironment.IS_REACT_ACT_ENVIRONMENT = true; };
    let end = (): void => undefined;
    const pressed = getConfig().asyncWrapper(() => pressWhenShown(run, (ends) => { end = ends; })) as Promise<void>;
    // One callback, so the wait it settles is the one it awaits: the wrapper's `finally` has run once
    // `pressed` settles. A press already settled is left as it is
    onTestFinished(async () => {
      end();
      await pressed.then(() => undefined, () => undefined);
      putBack();
    });
    // Each await puts it back once the press has settled: after the waits the test awaited before it
    return { then: (onFulfilled, onRejected) => pressed.finally(putBack).then(onFulfilled, onRejected) };
  };
  return { wrap, press };
};

/**
 * Counts the Prompt cards added to the document, even ones gone again before the test looks: the
 * Library shown, for a moment, before both its Prompts and its Categories are read
 */
const watchForCards = (): (() => number) => {
  let added = 0;
  const note = (records: readonly MutationRecord[]): void => {
    for (const node of records.flatMap((record) => [...record.addedNodes])) {
      if (node instanceof Element && (node.matches('[data-testid="prompt-card"]') || node.querySelector('[data-testid="prompt-card"]'))) {
        added += 1;
      }
    }
  };
  const observer = new MutationObserver(note);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    note(observer.takeRecords());
    observer.disconnect();
    return added;
  };
};

/**
 * Makes each read of chrome.storage.local answer in a later task, as the real one does (it crosses
 * to the browser process): a render can then land between a read and its answer, so a Library
 * shown while it is read again would show its loading state
 */
const readsTakeATask = (): void => {
  const read = vi.mocked(chrome.storage.local.get).getMockImplementation() as unknown as (keys: unknown) => Promise<Record<string, unknown>>;
  vi.mocked(chrome.storage.local.get).mockImplementation(async (keys) => {
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    return read(keys);
  });
};

/** The titles of the Prompt cards the Library lists */
const cardTitles = (): string[] =>
  screen.getAllByTestId('prompt-card').map((card) => within(card).getByRole('heading').textContent ?? '');

const welcomeDoneWrites = (): LaunchStateChange[] =>
  vi.mocked(writeLaunchState).mock.calls.map(([change]) => change).filter((change) => change.kind === 'welcome-done');

describe('App: leaving the Welcome for a ready Library', () => {
  beforeEach(async () => {
    window.location.search = '';
    vi.mocked(chrome.runtime.getManifest).mockReturnValue({ version: '2.0.0' } as chrome.runtime.Manifest);
    const actual = await vi.importActual<typeof import('../../launch/write')>('../../launch/write');
    vi.mocked(writeLaunchState).mockReset().mockImplementation(actual.writeLaunchState);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('S2, AC1: with Packs, the Packs added, the Welcome finished, the Library and the Notification', () => {
    it('Skip, then Add 9 prompts: the Library lists the Packs\' Prompts on All, with "9 prompts added" and "Open your AI chat and type //" as its sub, and no loading or empty state on the way', async () => {
      await openingOver({ welcome: { status: 'pending', step: 0 } });
      await openWelcome(0);

      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
      expect(primary()).toHaveTextContent(`Add ${String(DEFAULT_PROMPTS.length)} prompts`);
      readsTakeATask();
      const flashes = watchForFlash(['Loading your prompts', 'Your library is empty']);
      fireEvent.click(primary());

      await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
      // The Library as it first shows: the cards already there
      expect(screen.getByRole('heading', { name: LIBRARY_HEADING })).toBeInTheDocument();
      expect(cardTitles().sort()).toEqual(DEFAULT_PROMPTS.map((prompt) => prompt.title).sort());
      expect(flashes()).toEqual([]);

      expect(screen.getByRole('radio', { name: /^All/ })).toHaveAttribute('aria-checked', 'true');
      const notification = screen.getByTestId('toast');
      expect(notification).toHaveAttribute('role', 'status');
      expect(notification).toHaveAttribute('data-type', 'success');
      expect(within(notification).getByText(ADDED)).toBeInTheDocument();
      // Read whole on the Library: its second line on a line of its own, never cut (My-Prompt-Manager-ojz.19)
      expect(within(notification).getByText(IN_THE_CHAT)).not.toHaveClass('truncate');
      expect(within(notification).getByTestId('toast-text')).toHaveClass('flex-col');
      expect(notification).toHaveClass('w-max', 'min-h-10');

      // Stored: the Prompts, each in its Pack's Category, and the Welcome finished
      const prompts = await stored<Prompt[]>('prompts');
      expect(prompts.map(({ content, category }) => ({ content, category }))).toEqual(
        DEFAULTS.flatMap((pack) => pack.prompts.map(({ content }) => ({ content, category: pack.name })))
      );
      await waitFor(async () => { expect(await stored(WELCOME_KEY)).toEqual({ status: 'done' }); });
      expect(screen.queryByRole('dialog', { name: WHATS_NEW })).not.toBeInTheDocument();
    });

    it('the Packs written before the Welcome is recorded finished', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      const order: string[] = [];
      const addPacks = vi.mocked(getMockStorageManager().addPacks);
      const add = addPacks.getMockImplementation();
      addPacks.mockImplementationOnce(async (packs) => {
        const result = await (add as typeof addPacks)(packs);
        order.push('Packs written');
        return result;
      });
      const actual = await vi.importActual<typeof import('../../launch/write')>('../../launch/write');
      vi.mocked(writeLaunchState).mockImplementation((change, options) => {
        order.push(change.kind);
        return actual.writeLaunchState(change, options);
      });

      fireEvent.click(primary());

      await screen.findByRole('heading', { name: LIBRARY_HEADING });
      expect(order).toEqual(['Packs written', 'welcome-done']);
    });

    it('a double click and an Enter on the primary button add the Packs once and finish the Welcome once', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      // The add takes a while: every press lands before it is done
      const addPacks = vi.mocked(getMockStorageManager().addPacks);
      const add = addPacks.getMockImplementation() as typeof addPacks;
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => { release = resolve; });
      addPacks.mockImplementation(async (packs) => {
        await held;
        return add(packs);
      });

      fireEvent.click(primary());
      fireEvent.click(primary());
      fireEvent.keyDown(document.body, { key: 'Enter' });
      expect(screen.getByTestId('welcome')).toBeInTheDocument();
      act(() => { release(); });

      await screen.findByRole('heading', { name: LIBRARY_HEADING });
      await settle();
      expect(addPacks).toHaveBeenCalledTimes(1);
      expect(await stored<Prompt[]>('prompts')).toHaveLength(DEFAULT_PROMPTS.length);
      expect(cardTitles()).toHaveLength(DEFAULT_PROMPTS.length);
      expect(welcomeDoneWrites()).toHaveLength(1);
      expect(screen.getAllByTestId('toast')).toHaveLength(1);
    });
  });

  describe('S3, AC2: Start empty, the Library, then the editor on a new Prompt 250ms later', () => {
    it('shows the empty Library at once, and the editor 250ms later, not before', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2, packs: [] } });
      await openWelcome(2);
      expect(primary()).toHaveTextContent('Start empty');
      vi.useFakeTimers();

      fireEvent.click(primary());

      expect(screen.queryByTestId('welcome')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: LIBRARY_HEADING })).toBeInTheDocument();
      expect(screen.getByText('Your library is empty')).toBeInTheDocument();
      expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();

      act(() => { vi.advanceTimersByTime(MOTION.welcomeEditorDelay - 1); });
      expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(1); });

      const editor = screen.getByTestId('editor-sheet');
      expect(within(editor).getByLabelText(/title/i)).toHaveValue('');
      expect(within(editor).queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
      vi.useRealTimers();
      await waitFor(async () => { expect(await stored(WELCOME_KEY)).toEqual({ status: 'done' }); });
      expect(getMockStorageManager().addPacks).not.toHaveBeenCalled();
    });

    it('the popup closed before the 250ms: no editor, and no error', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2, packs: [] } });
      const { unmount } = render(<App />);
      await screen.findByTestId('welcome');
      vi.useFakeTimers();
      const errors = vi.spyOn(console, 'error');

      fireEvent.click(primary());
      unmount();
      act(() => { vi.advanceTimersByTime(MOTION.welcomeEditorDelay * 4); });

      expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
      expect(errors).not.toHaveBeenCalled();
    });
  });

  // My-Prompt-Manager-ou48, AC4: Start empty at a first opening whose read of the Categories failed.
  // The Welcome hides the failure, so Start empty leaves it for Error Loading Data, and the editor it
  // opens 250ms later waits behind that screen. Try again leads where Start empty leads: the empty
  // Library with the editor on a new Prompt, the keyboard in its title field. No dead end
  describe('Start empty at a first opening whose Categories read failed (My-Prompt-Manager-ou48, AC4)', () => {
    it('Error Loading Data with Try again, the Welcome done; Try again: the empty Library, the editor on a new Prompt, the keyboard in its title field', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2, packs: [] } });
      getMockStorageManager().getCategories.mockRejectedValueOnce(new Error('Storage could not be read'));
      await openWelcome(2);
      expect(primary()).toHaveTextContent('Start empty');
      const user = userEvent.setup();
      primary().focus();

      await user.keyboard('{Enter}');

      expect(await screen.findByRole('heading', { name: 'Error Loading Data' })).toBeInTheDocument();
      expect(screen.getByText('Storage could not be read')).toBeInTheDocument();
      await waitFor(async () => { expect(await stored(WELCOME_KEY)).toEqual({ status: 'done' }); });
      // The editor's 250ms go by: it waits behind the screen, which stays
      await settle(MOTION.welcomeEditorDelay + 50);
      expect(screen.getByRole('heading', { name: 'Error Loading Data' })).toBeInTheDocument();
      expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument();
      // Start empty left with the Welcome: Try again has the keyboard it had (My-Prompt-Manager-648m)
      const tryAgain = screen.getByRole('button', { name: 'Try again' });
      expect(tryAgain).toHaveFocus();

      await user.keyboard('{Enter}');

      const editor = await screen.findByTestId('editor-sheet');
      expect(screen.queryByRole('heading', { name: 'Error Loading Data' })).not.toBeInTheDocument();
      expect(screen.getByText('Your library is empty')).toBeInTheDocument();
      const title = within(editor).getByLabelText(/title/i);
      expect(title).toHaveValue('');
      await waitFor(() => { expect(title).toHaveFocus(); });
      await settle();
      expect(title).toHaveFocus();
      expect(screen.queryByTestId('welcome')).not.toBeInTheDocument();
      expect(getMockStorageManager().addPacks).not.toHaveBeenCalled();
    });

    // The other order (My-Prompt-Manager-s4jk): the editor is on screen as the opening's read fails, so
    // Error Loading Data waits for it to close, and nothing typed is lost
    it('the read failing once the editor is open: the draft stays; Discard then shows Error Loading Data, Try again with the keyboard; Try again: the empty Library, no editor', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2, packs: [] } });
      let failTheRead: () => void = () => undefined;
      getMockStorageManager().getCategories.mockImplementationOnce(() => new Promise((_, reject) => {
        failTheRead = () => { reject(new Error('Storage could not be read')); };
      }));
      const keyboard = keyboardAtCommits();
      await openWelcome(2, keyboard.wrap);
      const user = userEvent.setup();
      primary().focus();
      await user.keyboard('{Enter}');
      const editor = await screen.findByTestId('editor-sheet');
      const title = within(editor).getByLabelText(/title/i);
      await user.type(title, 'Weekly report');
      keyboard.start();

      act(() => { failTheRead(); });
      await settle();

      expect(screen.queryByRole('heading', { name: 'Error Loading Data' })).not.toBeInTheDocument();
      expect(title).toHaveValue('Weekly report');
      expect(title).toHaveFocus();

      await user.click(within(editor).getByRole('button', { name: 'Cancel' }));
      await user.click(await screen.findByRole('button', { name: 'Discard' }));

      expect(await screen.findByRole('heading', { name: 'Error Loading Data' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(await screen.findByText('Your library is empty')).toBeInTheDocument();
      await waitForEditorToLeave();
      expect(screen.getByRole('button', { name: 'Write your first prompt' })).toHaveFocus();
      expect(keyboard.onDocument()).toEqual([]);
      expect(await stored('prompts')).toEqual([]);
    });
  });

  describe('AC3: the add refused, the Welcome stays at its last step, nothing recorded finished, and the user tries again or starts empty', () => {
    const refuseOnce = () => {
      vi.mocked(getMockStorageManager().addPacks).mockRejectedValueOnce(
        Object.assign(new Error('Storage quota exceeded'), { type: 'STORAGE_QUOTA_EXCEEDED' })
      );
    };

    it('shows a failure Notification over the Welcome at step 3, records nothing, and a second press adds the Packs', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      refuseOnce();

      fireEvent.click(primary());

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent("Couldn't add the prompts");
      expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      // The keyboard stays where it was: the failure takes no focus
      expect(alert).not.toContainElement(document.activeElement as HTMLElement | null);
      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      expect(primary()).toHaveTextContent(`Add ${String(DEFAULT_PROMPTS.length)} prompts`);
      expect(screen.queryByRole('heading', { name: LIBRARY_HEADING })).not.toBeInTheDocument();
      await settle();
      expect(await stored(WELCOME_KEY)).toEqual({ status: 'pending', step: 2 });
      expect(welcomeDoneWrites()).toEqual([]);
      expect(await stored('prompts')).toEqual([]);

      // Tried again
      fireEvent.click(primary());

      await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
      expect(cardTitles()).toHaveLength(DEFAULT_PROMPTS.length);
      expect(screen.getByTestId('toast')).toHaveTextContent(ADDED);
      await waitFor(async () => { expect(await stored(WELCOME_KEY)).toEqual({ status: 'done' }); });
    });

    it('the failure Notification stays until the user acts: still there 10s after it shows, with no input', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      refuseOnce();
      // Faked before the failure shows, so any time of its own would be on this clock; still running
      // with the real one, so the add and the reads it awaits settle
      vi.useFakeTimers({ shouldAdvanceTime: true });
      fireEvent.click(primary());
      await screen.findByRole('alert');

      // Past the 6s a failure had, and past 10s
      act(() => { vi.advanceTimersByTime(10_001); });

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent("Couldn't add the prompts");
      expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(screen.getByRole('alert')).toBeInTheDocument();
      vi.useRealTimers();
    });

    it('Try again in the failure Notification adds the same Packs: the Library with each of them once, the Notification of the add, the Welcome done', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      refuseOnce();
      fireEvent.click(primary());
      const alert = await screen.findByRole('alert');

      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));

      await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
      const addPacks = vi.mocked(getMockStorageManager().addPacks);
      expect(addPacks).toHaveBeenCalledTimes(2);
      expect(addPacks.mock.calls[1]?.[0]).toEqual(addPacks.mock.calls[0]?.[0]);
      expect(cardTitles().sort()).toEqual(DEFAULT_PROMPTS.map((prompt) => prompt.title).sort());
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByTestId('toast')).toHaveTextContent(ADDED);
      await waitFor(async () => { expect(await stored(WELCOME_KEY)).toEqual({ status: 'done' }); });
      expect(welcomeDoneWrites()).toHaveLength(1);
    });

    it('Try again refused too: the failure Notification again, the Welcome still at its last step, nothing recorded', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      refuseOnce();
      refuseOnce();
      fireEvent.click(primary());
      fireEvent.click(within(await screen.findByRole('alert')).getByRole('button', { name: 'Try again' }));

      await waitFor(() => { expect(getMockStorageManager().addPacks).toHaveBeenCalledTimes(2); });
      const again = await screen.findByRole('alert');
      expect(again).toHaveTextContent("Couldn't add the prompts");
      expect(within(again).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      await settle();
      expect(await stored(WELCOME_KEY)).toEqual({ status: 'pending', step: 2 });
      expect(welcomeDoneWrites()).toEqual([]);
    });

    it.each([
      ['Back', () => screen.getByRole('button', { name: 'Back' })],
      ['the first dot', () => screen.getByRole('button', { name: 'Step 1 of 3' })]
    ])('a step change (%s) hides the failure Notification: it belongs to the last step', async (_how, control) => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      refuseOnce();
      fireEvent.click(primary());
      await screen.findByRole('alert');

      fireEvent.click(control());

      expect(screen.getByTestId('welcome')).not.toHaveAttribute('data-welcome-step', '2');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    // My-Prompt-Manager-5frc: the Welcome's key listener acted with the handlers of the render before,
    // whose step change had no Notification to hide
    it("ArrowLeft as soon as the failure Notification is in the document, before React runs that commit's passive effects, moves back a step and hides it", async () => {
      const early = beforePassiveEffects(ALERT);
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2, early.wrap);
      refuseOnce();
      const pressed = early.press(() => { fireEvent.keyDown(document.body, { key: 'ArrowLeft' }); });

      fireEvent.click(primary());

      await pressed;
      // Every render and effect the key brought has run
      await settle();
      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '1');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText("Couldn't add the prompts")).not.toBeInTheDocument();
    });

    // My-Prompt-Manager-f39l: the step change hid the Notification of the render on screen, which had
    // none yet, and React then rendered the failure Notification over the step the Welcome moved to. The
    // step stays locked until that render (My-Prompt-Manager-0sip)
    it.each([
      ['Back', () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); }],
      ['ArrowLeft', () => { fireEvent.keyDown(document.body, { key: 'ArrowLeft' }); }]
    ])('%s after the add is refused, before React renders the failure Notification, does nothing: it shows on the last step, and the same press then moves back a step and hides it', async (_how, press) => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      refuseOnce();
      // A press queued as the exit logs the refusal, as the second press of My-Prompt-Manager-5frc
      // below is: it lands in the microtask after the refusal is handled, before React renders the
      // failure Notification, which it does in a later task of its Scheduler (the Default lane, outside act)
      let pressed = false;
      let alertAtPress: boolean | null = null;
      const errors = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
        if (pressed || args[1] !== 'Could not add the Packs at the end of the Welcome') {
          return;
        }
        pressed = true;
        queueMicrotask(() => {
          alertAtPress = document.querySelector(ALERT) !== null;
          press();
        });
      });
      onTestFinished(() => { errors.mockRestore(); });

      fireEvent.click(primary());

      await waitFor(() => { expect(alertAtPress, 'the press queued as the exit logs the refusal').not.toBeNull(); });
      expect(alertAtPress, 'the press landed after React rendered the failure Notification: this test no longer presses in the window it guards').toBe(false);
      // Every render and effect the refusal and the press brought has run
      await settle();
      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't add the prompts");

      press();
      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '1');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText("Couldn't add the prompts")).not.toBeInTheDocument();

      // Next: the last step again, with no Notification, and its primary button adds the Packs
      fireEvent.click(primary());
      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(primary());
      await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
      expect(screen.getByTestId('toast')).toHaveTextContent(ADDED);
      expect(getMockStorageManager().addPacks).toHaveBeenCalledTimes(2);
    });

    // My-Prompt-Manager-5lf: its Try again would add the refused selection, no longer the one on screen
    it('a Pack toggled hides the failure Notification, the keyboard stays on that Pack, and the primary button adds exactly the Packs on screen', async () => {
      const packToggle = (id: string): HTMLElement => {
        const pack = PACKS.find((candidate) => candidate.id === id);
        return screen.getByRole('button', { name: new RegExp(`^${pack?.name ?? id} `) });
      };
      const hiring = PACKS.find((pack) => pack.id === 'hiring');
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      refuseOnce();
      fireEvent.click(primary());
      await screen.findByRole('alert');

      packToggle('product').focus();
      fireEvent.click(packToggle('product'));

      expect(packToggle('product')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      expect(packToggle('product')).toHaveFocus();

      // Writing out and Hiring in: the screen offers Hiring alone, and the primary button adds it
      fireEvent.click(packToggle('writing'));
      fireEvent.click(packToggle('hiring'));
      expect(primary()).toHaveTextContent(`Add ${String(hiring?.prompts.length)} prompts`);
      fireEvent.click(primary());

      await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
      const addPacks = vi.mocked(getMockStorageManager().addPacks);
      expect(addPacks).toHaveBeenCalledTimes(2);
      expect(addPacks.mock.calls[1]?.[0].map((pack) => pack.id)).toEqual(['hiring']);
      expect(cardTitles().sort()).toEqual(hiring?.prompts.map((prompt) => prompt.title).sort());
    });

    // My-Prompt-Manager-5lf, R3 of review round 1: a toggle during the add would bring back a Try again about other Packs
    it('a Pack toggled while the Packs are being added does nothing, so the refusal\'s Try again adds the Packs on screen; once refused, a toggle works again', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      const addPacks = vi.mocked(getMockStorageManager().addPacks);
      let refuse = (): void => undefined;
      addPacks.mockImplementationOnce(() => new Promise((_resolve, reject) => {
        refuse = () => { reject(Object.assign(new Error('Storage quota exceeded'), { type: 'STORAGE_QUOTA_EXCEEDED' })); };
      }));
      const product = (): HTMLElement => screen.getByRole('button', { name: /^Product / });

      fireEvent.click(primary());
      fireEvent.click(product());

      expect(product()).toHaveAttribute('aria-pressed', 'true');
      expect(primary()).toHaveTextContent(`Add ${String(DEFAULT_PROMPTS.length)} prompts`);
      act(() => { refuse(); });
      const alert = await screen.findByRole('alert');
      expect(product()).toHaveAttribute('aria-pressed', 'true');

      // Its Try again adds what the screen shows: the Packs of the first add
      refuseOnce();
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
      await waitFor(() => { expect(addPacks).toHaveBeenCalledTimes(2); });
      expect(addPacks.mock.calls[1]?.[0]).toEqual(addPacks.mock.calls[0]?.[0]);
      await screen.findByRole('alert');

      // The add refused, the Packs answer again, and the toggle hides the failure
      fireEvent.click(product());
      expect(product()).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    // My-Prompt-Manager-0sip: the step changed during the add, and its refusal then showed the failure
    // Notification over the step the Welcome had moved to
    it.each([
      ['Back', () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); }],
      ['ArrowLeft', () => { fireEvent.keyDown(document.body, { key: 'ArrowLeft' }); }],
      ['the first dot', () => { fireEvent.click(screen.getByRole('button', { name: 'Step 1 of 3' })); }]
    ])('%s pressed while the Packs are being added does nothing: the refusal shows on the last step with its Try again; once refused, it changes the step and hides it', async (_how, press) => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      let refuse = (): void => undefined;
      vi.mocked(getMockStorageManager().addPacks).mockImplementationOnce(() => new Promise((_resolve, reject) => {
        refuse = () => { reject(Object.assign(new Error('Storage quota exceeded'), { type: 'STORAGE_QUOTA_EXCEEDED' })); };
      }));
      const waiting = [screen.getByRole('button', { name: 'Back' }), ...within(screen.getByRole('group', { name: 'Steps' })).getAllByRole('button')];
      expect(waiting).toHaveLength(4);

      fireEvent.click(primary());
      press();

      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      for (const control of waiting) {
        expect(control).toBeInTheDocument();
        expect(control).toHaveAttribute('aria-disabled', 'true');
        expect(control).not.toBeDisabled();
      }
      act(() => { refuse(); });
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent("Couldn't add the prompts");
      expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      for (const control of waiting) {
        expect(control).not.toHaveAttribute('aria-disabled');
      }
      await settle();
      expect(await stored(WELCOME_KEY)).toEqual({ status: 'pending', step: 2 });

      press();
      expect(screen.getByTestId('welcome')).not.toHaveAttribute('data-welcome-step', '2');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    // My-Prompt-Manager-5lf: the pressed Try again leaves with its Notification, which would drop the keyboard to the body
    it('Try again from the keyboard, refused again: the keyboard is on the Try again of the failure Notification now on screen', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      refuseOnce();
      refuseOnce();
      fireEvent.click(primary());
      const first = await screen.findByRole('alert');
      const firstTryAgain = within(first).getByRole('button', { name: 'Try again' });
      firstTryAgain.focus();

      fireEvent.click(firstTryAgain);

      await waitFor(() => { expect(getMockStorageManager().addPacks).toHaveBeenCalledTimes(2); });
      await waitFor(() => { expect(screen.getByRole('alert')).not.toBe(first); });
      const again = screen.getByRole('alert');
      expect(again).toHaveTextContent("Couldn't add the prompts");
      await waitFor(() => { expect(within(again).getByRole('button', { name: 'Try again' })).toHaveFocus(); });
      expect(document.activeElement).not.toBe(document.body);
      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
    });

    // My-Prompt-Manager-o9ro: Try again leaves with its Notification, pressed or closed by Escape. The
    // primary button, the same add with the same Packs, takes the keyboard before it leaves, so it is
    // never on the document; a Try again refused again then takes it back from there (5lf)
    describe('the keyboard as Try again leaves, pressed or closed by Escape (My-Prompt-Manager-o9ro)', () => {
      const quotaError = (): Error => Object.assign(new Error('Storage quota exceeded'), { type: 'STORAGE_QUOTA_EXCEEDED' });

      /**
       * The first add refused from the primary button: the failure Notification, its Try again with the
       * keyboard. The Notification hears Escape from the commit that shows it, so a key pressed as soon as
       * it is found reaches it (My-Prompt-Manager-qu0d)
       */
      const tryAgainWithTheKeyboard = async (): Promise<HTMLElement> => {
        refuseOnce();
        fireEvent.click(primary());
        const tryAgain = within(await screen.findByRole('alert')).getByRole('button', { name: 'Try again' });
        act(() => { tryAgain.focus(); });
        return tryAgain;
      };

      /** The next add waits until the test settles it: refused, or done as the real one does */
      const holdTheNextAdd = (): { refuse: () => void; release: () => void } => {
        const addPacks = vi.mocked(getMockStorageManager().addPacks);
        const add = addPacks.getMockImplementation() as typeof addPacks;
        let settle: (refused: boolean) => void = () => undefined;
        const decided = new Promise<boolean>((resolve) => { settle = resolve; });
        addPacks.mockImplementationOnce(async (packs) => {
          if (await decided) {
            throw quotaError();
          }
          return add(packs);
        });
        return { refuse: () => { settle(true); }, release: () => { settle(false); } };
      };

      it('Enter on Try again, refused again: the primary button has the keyboard while the add runs, then the new Try again, never the document at a commit', async () => {
        await openingOver({ welcome: { status: 'pending', step: 2 } });
        const keyboard = keyboardAtCommits();
        await openWelcome(2, keyboard.wrap);
        await tryAgainWithTheKeyboard();
        const next = holdTheNextAdd();
        const user = userEvent.setup();
        keyboard.start();

        await user.keyboard('{Enter}');

        // The Notification gone, the add running
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(getMockStorageManager().addPacks).toHaveBeenCalledTimes(2);
        expect(keyboard.commits()).toBeGreaterThan(0);
        expect(keyboard.onDocument()).toEqual([]);
        expect(primary()).toHaveFocus();
        act(() => { next.refuse(); });
        const again = await screen.findByRole('alert');
        await waitFor(() => { expect(within(again).getByRole('button', { name: 'Try again' })).toHaveFocus(); });
        expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
        expect(keyboard.onDocument()).toEqual([]);
      });

      it('Enter on Try again, the add done: the primary button has the keyboard while the add runs, then the first card\'s Copy as the cards show, never the document at a commit', async () => {
        await openingOver({ welcome: { status: 'pending', step: 2 } });
        const keyboard = keyboardAtCommits();
        await openWelcome(2, keyboard.wrap);
        await tryAgainWithTheKeyboard();
        const next = holdTheNextAdd();
        const user = userEvent.setup();
        keyboard.start();

        await user.keyboard('{Enter}');

        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(keyboard.commits()).toBeGreaterThan(0);
        expect(keyboard.onDocument()).toEqual([]);
        expect(primary()).toHaveFocus();
        act(() => { next.release(); });
        const cards = await screen.findAllByTestId('prompt-card');
        const title = within(cards[0]).getByRole('heading').textContent ?? '';
        await waitFor(() => { expect(within(cards[0]).getByRole('button', { name: `Copy content of ${title} to clipboard` })).toHaveFocus(); });
        expect(screen.queryByTestId('welcome')).not.toBeInTheDocument();
        expect(keyboard.onDocument()).toEqual([]);
      });

      it('Escape on Try again: the Notification closes and the primary button has the keyboard, never the document at a commit; Enter there adds the Packs', async () => {
        await openingOver({ welcome: { status: 'pending', step: 2 } });
        const keyboard = keyboardAtCommits();
        await openWelcome(2, keyboard.wrap);
        await tryAgainWithTheKeyboard();
        const user = userEvent.setup();
        keyboard.start();

        await user.keyboard('{Escape}');

        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(keyboard.commits()).toBeGreaterThan(0);
        expect(keyboard.onDocument()).toEqual([]);
        expect(primary()).toHaveFocus();
        expect(primary()).toHaveTextContent(`Add ${String(DEFAULT_PROMPTS.length)} prompts`);
        expect(getMockStorageManager().addPacks).toHaveBeenCalledTimes(1);

        await user.keyboard('{Enter}');

        await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
        expect(cardTitles()).toHaveLength(DEFAULT_PROMPTS.length);
        expect(keyboard.onDocument()).toEqual([]);
      });

      it('Escape with the keyboard off Try again closes the Notification and leaves the keyboard where it is', async () => {
        await openingOver({ welcome: { status: 'pending', step: 2 } });
        await openWelcome(2);
        await tryAgainWithTheKeyboard();
        const back = screen.getByRole('button', { name: 'Back' });
        act(() => { back.focus(); });

        fireEvent.keyDown(back, { key: 'Escape' });

        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(back).toHaveFocus();
      });

      // My-Prompt-Manager-qu0d: the Notification heard Escape from a passive effect, which React runs in a
      // later task than the commit that shows it: an Escape in between closed nothing
      it("Escape as soon as the failure Notification is in the document, before React runs that commit's passive effects, closes it and leaves the keyboard where it is", async () => {
        const early = beforePassiveEffects(ALERT);
        await openingOver({ welcome: { status: 'pending', step: 2 } });
        await openWelcome(2, early.wrap);
        refuseOnce();
        act(() => { primary().focus(); });
        const pressed = early.press(() => { fireEvent.keyDown(primary(), { key: 'Escape' }); });

        fireEvent.click(primary());

        await pressed;
        // Every render and effect the key brought has run
        await settle();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(primary()).toHaveFocus();
        expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      });

      // My-Prompt-Manager-qu0d: a Try again refused again takes the keyboard in the commit that shows its
      // Notification, so an Escape before that commit's passive effects closes it from Try again, as any
      // Escape on it does. Moved by a passive effect, the keyboard went to Try again only after that Escape
      // had closed the Notification, and left with it onto the document
      it("Escape as soon as Try again refused again shows its Notification, before React runs that commit's passive effects: the Notification closes and the primary button has the keyboard, never the document at a commit", async () => {
        const early = beforePassiveEffects(ALERT);
        await openingOver({ welcome: { status: 'pending', step: 2 } });
        const keyboard = keyboardAtCommits();
        await openWelcome(2, (app) => early.wrap(keyboard.wrap(app)));
        await tryAgainWithTheKeyboard();
        const next = holdTheNextAdd();
        const user = userEvent.setup();
        keyboard.start();
        await user.keyboard('{Enter}');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(primary()).toHaveFocus();
        const pressed = early.press(() => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });

        next.refuse();

        await pressed;
        // Every render and effect the key brought has run
        await settle();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(primary()).toHaveFocus();
        expect(keyboard.onDocument()).toEqual([]);
        expect(getMockStorageManager().addPacks).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      });

      // Each repeat would press the control the keyboard went to: the primary button while the add
      // runs, the new Try again once it is refused again, and add the Packs again and again
      it('an Enter held on Try again presses it once: its repeats press neither the primary button nor the next Try again', async () => {
        await openingOver({ welcome: { status: 'pending', step: 2 } });
        await openWelcome(2);
        await tryAgainWithTheKeyboard();
        // Refused every time: a repeat that presses anything adds again
        refuseOnce();
        refuseOnce();
        refuseOnce();
        refuseOnce();
        // Room between the repeats for the add to be refused and its Notification to show
        const user = userEvent.setup({ delay: 30 });

        await user.keyboard('{Enter>4/}');

        await settle(60);
        expect(getMockStorageManager().addPacks).toHaveBeenCalledTimes(2);
        const again = screen.getByRole('alert');
        expect(within(again).getByRole('button', { name: 'Try again' })).toHaveFocus();
        expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      });
    });

    // My-Prompt-Manager-0sip: the primary button keeps the keyboard through a refusal, so each repeat of the
    // key still down pressed it again, hid the failure Notification and added the Packs once more
    it('an Enter held on the primary button adds the Packs once: refused, its repeats leave the failure Notification on screen; let go, a fresh Enter adds again', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      // Refused every time: a repeat that presses the button adds again
      refuseOnce();
      refuseOnce();
      refuseOnce();
      refuseOnce();
      // Room between the repeats for the add to be refused and its Notification to show
      const user = userEvent.setup({ delay: 30 });
      act(() => { primary().focus(); });

      await user.keyboard('{Enter>4/}');

      await settle(60);
      expect(getMockStorageManager().addPacks).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't add the prompts");
      expect(primary()).toHaveFocus();

      await user.keyboard('{Enter}');

      await settle(60);
      expect(getMockStorageManager().addPacks).toHaveBeenCalledTimes(2);
    });

    it('Start empty stays on the step: the Packs unselected, the primary button, now Start empty, leaves for the Library, then the editor, the failure Notification gone with the Welcome', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      refuseOnce();
      fireEvent.click(primary());
      await screen.findByRole('alert');

      for (const pack of DEFAULTS) {
        fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${pack.name} `) }));
      }
      expect(primary()).toHaveTextContent('Start empty');
      fireEvent.click(primary());

      expect(screen.getByText('Your library is empty')).toBeInTheDocument();
      // Its Try again would do nothing over the Library and the editor: it goes as the exit starts
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      expect(await screen.findByTestId('editor-sheet')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(getMockStorageManager().addPacks).toHaveBeenCalledTimes(1);
    });

    it("a second press with the Packs hides the failure Notification while that add runs, then shows the add's", async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      refuseOnce();
      fireEvent.click(primary());
      await screen.findByRole('alert');
      // The add tried again takes a while
      const addPacks = vi.mocked(getMockStorageManager().addPacks);
      const add = addPacks.getMockImplementation() as typeof addPacks;
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => { release = resolve; });
      addPacks.mockImplementationOnce(async (packs) => {
        await held;
        return add(packs);
      });

      fireEvent.click(primary());

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByTestId('welcome')).toBeInTheDocument();
      act(() => { release(); });
      await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
      expect(screen.getByTestId('toast')).toHaveTextContent(ADDED);
    });

    // My-Prompt-Manager-lo4l: such a press reached the exit with the options of the render before, and hid nothing
    it("a second press with the Packs as soon as the failure Notification is in the document, before React runs that commit's passive effects, hides it while that add runs", async () => {
      const early = beforePassiveEffects(ALERT);
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2, early.wrap);
      const addPacks = vi.mocked(getMockStorageManager().addPacks);
      const add = addPacks.getMockImplementation() as typeof addPacks;
      refuseOnce();
      // The add tried again takes a while
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => { release = resolve; });
      addPacks.mockImplementationOnce(async (packs) => {
        await held;
        return add(packs);
      });
      const pressedAgain = early.press(() => { fireEvent.click(primary()); });

      fireEvent.click(primary());

      await pressedAgain;
      await waitFor(() => { expect(addPacks).toHaveBeenCalledTimes(2); });
      // Every render and effect the press brought has run: the failure Notification is gone, the add still held
      await settle();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByText("Couldn't add the prompts")).not.toBeInTheDocument();
      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      act(() => { release(); });
      await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
      expect(screen.getByTestId('toast')).toHaveTextContent(ADDED);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(addPacks).toHaveBeenCalledTimes(2);
    });

    // My-Prompt-Manager-5frc: such a press hid nothing, React having rendered no failure Notification
    // yet, and added again; React then rendered that Notification, which stayed over the add tried again
    it('a second press with the Packs after the add is refused, before React renders the failure Notification, does nothing: the Notification shows, and a press then hides it while that add runs', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      const addPacks = vi.mocked(getMockStorageManager().addPacks);
      const add = addPacks.getMockImplementation() as typeof addPacks;
      refuseOnce();
      // The add tried again takes a while
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => { release = resolve; });
      addPacks.mockImplementationOnce(async (packs) => {
        await held;
        return add(packs);
      });
      // A press queued as the exit logs the refusal (Logger.error writes it to console.error, its
      // message second), the first thing it does with it: the press lands in the microtask after the
      // refusal is handled, before React renders what it changed, which it does in a later task of
      // its Scheduler (the Default lane, outside act)
      let pressed = false;
      let alertAtPress: boolean | null = null;
      const errors = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
        if (pressed || args[1] !== 'Could not add the Packs at the end of the Welcome') {
          return;
        }
        pressed = true;
        queueMicrotask(() => {
          alertAtPress = document.querySelector(ALERT) !== null;
          fireEvent.click(primary());
        });
      });
      onTestFinished(() => { errors.mockRestore(); });

      fireEvent.click(primary());

      // The guard first: a press after the render would hide the failure Notification, and the wait
      // for it below would fail with nothing to say why
      await waitFor(() => { expect(alertAtPress, 'the press queued as the exit logs the refusal').not.toBeNull(); });
      expect(alertAtPress, 'the press landed after React rendered the failure Notification: this test no longer presses in the window it guards').toBe(false);
      const alert = await screen.findByRole('alert');
      await settle();
      // That press did nothing, as a press during the add does: no add tried again under the failure
      // Notification, which stays with its Try again
      expect(addPacks).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert')).toBe(alert);
      expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();

      fireEvent.click(primary());

      await waitFor(() => { expect(addPacks).toHaveBeenCalledTimes(2); });
      await settle();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      act(() => { release(); });
      await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
      expect(screen.getByTestId('toast')).toHaveTextContent(ADDED);
      expect(addPacks).toHaveBeenCalledTimes(2);
    });
  });

  describe('the Packs added, then the Library cannot be read again: Error Loading Data offers Try again (My-Prompt-Manager-ojz.22)', () => {
    const ERROR_TITLE = 'Error Loading Data';

    /** The add stores the Packs as it does for real; then the Library's next reads, named here, fail once each */
    const readsFailOnceAfterTheAdd = (reads: readonly ('getPrompts' | 'getCategories')[]) => {
      const storageManager = getMockStorageManager();
      const addPacks = vi.mocked(storageManager.addPacks);
      const add = addPacks.getMockImplementation() as typeof addPacks;
      addPacks.mockImplementationOnce(async (packs) => {
        const result = await add(packs);
        for (const read of reads) {
          vi.mocked(storageManager[read]).mockRejectedValueOnce(new Error('Storage could not be read'));
        }
        return result;
      });
      return addPacks;
    };

    it('AC1: shows Error Loading Data with Try again under "9 prompts added", never "Couldn\'t add the prompts"; Try again lists the 9 Prompts, the add not tried again and the Welcome still finished', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      const addPacks = readsFailOnceAfterTheAdd(['getPrompts']);

      fireEvent.click(primary());

      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      const tryAgain = screen.getByRole('button', { name: 'Try again' });
      expect(screen.getByTestId('toast')).toHaveTextContent(ADDED);
      expect(screen.queryByText("Couldn't add the prompts")).not.toBeInTheDocument();
      expect(screen.queryByTestId('welcome')).not.toBeInTheDocument();
      // The Packs are in, and the Welcome is finished: the failed read lost nothing
      expect(await stored<Prompt[]>('prompts')).toHaveLength(DEFAULT_PROMPTS.length);
      await waitFor(async () => { expect(await stored(WELCOME_KEY)).toEqual({ status: 'done' }); });

      fireEvent.click(tryAgain);

      await waitFor(() => { expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument(); });
      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(DEFAULT_PROMPTS.length);
      expect(cardTitles().sort()).toEqual(DEFAULT_PROMPTS.map((prompt) => prompt.title).sort());
      expect(screen.queryByText("Couldn't add the prompts")).not.toBeInTheDocument();
      expect(screen.queryByTestId('welcome')).not.toBeInTheDocument();
      expect(addPacks).toHaveBeenCalledTimes(1);
      expect(welcomeDoneWrites()).toHaveLength(1);
      expect(await stored(WELCOME_KEY)).toEqual({ status: 'done' });
    });

    it('Try again reads the Categories again too: with both reads failed, the Library filter offers the Packs\' Categories after it', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      readsFailOnceAfterTheAdd(['getPrompts', 'getCategories']);
      fireEvent.click(primary());
      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(DEFAULT_PROMPTS.length);
      for (const pack of DEFAULTS) {
        expect(await screen.findByRole('radio', { name: pack.name })).toBeInTheDocument();
      }
    });

    it('Try again whose read fails again: Error Loading Data again, with Try again', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      readsFailOnceAfterTheAdd(['getPrompts', 'getPrompts']);
      fireEvent.click(primary());
      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      const getPrompts = vi.mocked(getMockStorageManager().getPrompts);
      const readsBefore = getPrompts.mock.calls.length;

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

      await waitFor(() => { expect(getPrompts.mock.calls.length).toBeGreaterThan(readsBefore); });
      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      // The failure shows once the busy state's hold has passed (RETRY_FAILURE_HOLD_MS)
      expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(screen.queryAllByTestId('prompt-card')).toHaveLength(0);
    });

    // My-Prompt-Manager-648m, AC1: the primary button that had the keyboard leaves with the Welcome
    it('the exit from the keyboard, the Prompts read after the add refused: Try again takes the keyboard in the commit that shows Error Loading Data, never on the document from the press', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      const keyboard = keyboardAtCommits();
      await openWelcome(2, keyboard.wrap);
      readsFailOnceAfterTheAdd(['getPrompts']);
      const user = userEvent.setup();
      primary().focus();
      keyboard.start();

      await user.keyboard('{Enter}');

      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
      expect(keyboard.commits()).toBeGreaterThan(0);
      expect(keyboard.onDocument()).toEqual([]);
    });

    // My-Prompt-Manager-ou48, AC1: the exit of the Welcome asked the keyboard for the first Prompt's
    // Copy, and the Library has not shown since: Try again from the keyboard gives it there
    it('Try again from the keyboard, the Library read: the keyboard on the first Prompt\'s Copy, where the Welcome\'s exit puts it, never on the document on the way', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      const keyboard = keyboardAtCommits();
      await openWelcome(2, keyboard.wrap);
      readsFailOnceAfterTheAdd(['getPrompts']);
      const user = userEvent.setup();
      fireEvent.click(primary());
      const tryAgain = await screen.findByRole('button', { name: 'Try again' });
      act(() => { tryAgain.focus(); });
      keyboard.start();

      await user.keyboard('{Enter}');

      const cards = await screen.findAllByTestId('prompt-card');
      const title = within(cards[0]).getByRole('heading').textContent ?? '';
      await waitFor(() => { expect(within(cards[0]).getByRole('button', { name: `Copy content of ${title} to clipboard` })).toHaveFocus(); });
      // Every commit since the press ended with the keyboard on an element: the Copy takes it in the
      // commit that lists the cards (a layout effect), not after (My-Prompt-Manager-ou48)
      expect(keyboard.commits()).toBeGreaterThan(0);
      expect(keyboard.onDocument()).toEqual([]);
    });

    // CodeRabbit on PR #610 (src/App.tsx:568): the Copy the Welcome's exit asked for is still pending
    // at the press of Try again. Every Prompt deleted meanwhile from another surface, there is no Copy
    // to take the keyboard: the main action of the empty Library takes it
    it('Try again from the keyboard, every Prompt deleted meanwhile from another surface: the keyboard on "Write your first prompt", never on the document on the way', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      const keyboard = keyboardAtCommits();
      await openWelcome(2, keyboard.wrap);
      readsFailOnceAfterTheAdd(['getPrompts']);
      const user = userEvent.setup();
      fireEvent.click(primary());
      const tryAgain = await screen.findByRole('button', { name: 'Try again' });
      // What the other surface's Delete writes, Prompt after Prompt: this surface is not told
      const storageManager = getMockStorageManager();
      for (const { id } of await stored<Prompt[]>('prompts')) {
        await storageManager.deletePrompt(id);
      }
      expect(await stored<Prompt[]>('prompts')).toEqual([]);
      act(() => { tryAgain.focus(); });
      keyboard.start();

      await user.keyboard('{Enter}');

      const empty = await screen.findByTestId('library-empty');
      await waitFor(() => { expect(within(empty).getByRole('button', { name: /write your first prompt/i })).toHaveFocus(); });
      expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument();
      expect(keyboard.commits()).toBeGreaterThan(0);
      expect(keyboard.onDocument()).toEqual([]);
    });

    it('Try again from the keyboard, the read failing again: the keyboard stays on Try again', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      readsFailOnceAfterTheAdd(['getPrompts', 'getPrompts']);
      const user = userEvent.setup();
      fireEvent.click(primary());
      const tryAgain = await screen.findByRole('button', { name: 'Try again' });
      act(() => { tryAgain.focus(); });
      const getPrompts = vi.mocked(getMockStorageManager().getPrompts);
      const readsBefore = getPrompts.mock.calls.length;

      await user.keyboard('{Enter}');

      await waitFor(() => { expect(getPrompts.mock.calls.length).toBeGreaterThan(readsBefore); });
      await settle();
      expect(screen.getByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      // The failure shows once the busy state's hold has passed (RETRY_FAILURE_HOLD_MS)
      expect(await screen.findByRole('button', { name: 'Try again' })).toHaveFocus();
    });

    // CR26 of PR #607: the Categories are part of the Library's read
    it('only the Categories read fails after the add: Error Loading Data with Try again under "9 prompts added", never the Library without its Category filters; Try again lists the 9 Prompts and the Packs\' Categories', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      const addPacks = readsFailOnceAfterTheAdd(['getCategories']);
      const cardsShown = watchForCards();

      fireEvent.click(primary());

      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(screen.getByTestId('toast')).toHaveTextContent(ADDED);
      expect(screen.queryByText("Couldn't add the prompts")).not.toBeInTheDocument();
      expect(cardsShown()).toBe(0);

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(DEFAULT_PROMPTS.length);
      for (const pack of DEFAULTS) {
        expect(await screen.findByRole('radio', { name: pack.name })).toBeInTheDocument();
        expect(screen.getAllByTitle(`Category: ${pack.name}`)).toHaveLength(pack.prompts.length);
      }
      expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument();
      expect(addPacks).toHaveBeenCalledTimes(1);
      expect(welcomeDoneWrites()).toHaveLength(1);
    });

    it('Try again that reads the Prompts but not the Categories: Error Loading Data again, with Try again, never the Library without its Category filters; the next Try again lists the Packs\' Categories', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      // Both reads fail after the add; at the first Try again the Prompts are read and the Categories are not
      readsFailOnceAfterTheAdd(['getPrompts', 'getCategories', 'getCategories']);
      fireEvent.click(primary());
      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      const getCategories = vi.mocked(getMockStorageManager().getCategories);
      const readsBefore = getCategories.mock.calls.length;
      const cardsShown = watchForCards();

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

      await waitFor(() => { expect(getCategories.mock.calls.length).toBeGreaterThan(readsBefore); });
      expect(await screen.findByRole('heading', { name: ERROR_TITLE })).toBeInTheDocument();
      // The failure shows once the busy state's hold has passed (RETRY_FAILURE_HOLD_MS)
      expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(cardsShown()).toBe(0);

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findAllByTestId('prompt-card')).toHaveLength(DEFAULT_PROMPTS.length);
      for (const pack of DEFAULTS) {
        expect(await screen.findByRole('radio', { name: pack.name })).toBeInTheDocument();
        expect(screen.getAllByTitle(`Category: ${pack.name}`)).toHaveLength(pack.prompts.length);
      }
      expect(screen.queryByRole('heading', { name: ERROR_TITLE })).not.toBeInTheDocument();
    });
  });

  describe('AC4: no What\'s new right after the Welcome out of Debug mode, though its Release has notes not seen', () => {
    // A user who installed 1.9.0, left the Welcome pending, then got 2.0.0: What's new would show without the Welcome
    it.each([
      ['Add 9 prompts', undefined],
      ['Start empty', []]
    ])('%s: the Library, and no What\'s new in that opening', async (label, packs) => {
      await openingOver({
        welcome: { status: 'pending', step: 2, ...(packs === undefined ? {} : { packs }) },
        installedVersion: '1.9.0',
        lastSeenVersion: '1.9.0'
      });
      await openWelcome(2);
      expect(primary()).toHaveTextContent(label);

      fireEvent.click(primary());

      expect(await screen.findByRole('heading', { name: LIBRARY_HEADING })).toBeInTheDocument();
      // Past the editor's 250ms too
      await settle(MOTION.welcomeEditorDelay + 100);
      expect(screen.queryByRole('dialog', { name: WHATS_NEW })).not.toBeInTheDocument();
      // And the Release recorded seen, so no later opening brings it either
      await waitFor(async () => {
        expect(await stored(WHATS_NEW_KEY)).toEqual({ installedVersion: '1.9.0', lastSeenVersion: '2.0.0' });
      });
    });
  });

  // My-Prompt-Manager-ojz.17: as the Welcome hands over, the keyboard lands where the next step is
  describe('where the keyboard lands as the Welcome hands over', () => {
    /** The first card the Library lists: its Prompt's title and its Copy */
    const firstCard = (): { title: string; copy: HTMLElement } => {
      const card = screen.getAllByTestId('prompt-card')[0];
      const title = within(card).getByRole('heading').textContent ?? '';
      return { title, copy: within(card).getByRole('button', { name: `Copy content of ${title} to clipboard` }) };
    };

    it('S2: with Packs, the keyboard is on the first Prompt\'s Copy as the cards show, named after that Prompt, so Enter copies it', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      primary().focus();

      fireEvent.click(primary());

      await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
      // In the same commit as the cards: no frame shows them with the keyboard nowhere
      const { title, copy } = firstCard();
      expect(document.activeElement).toBe(copy);
      // The Notification says what was added; nothing else is announced
      expect(screen.getByTestId('toast')).toHaveTextContent(ADDED);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      // Enter on a button presses it
      fireEvent.click(copy);
      const content = DEFAULT_PROMPTS.find((prompt) => prompt.title === title)?.content;
      expect(content).toBeDefined();
      await waitFor(() => { expect(navigator.clipboard.writeText).toHaveBeenCalledWith(content); });
    });

    it('S2: leaves the keyboard where the user already put it while the Packs were added', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      const addPacks = vi.mocked(getMockStorageManager().addPacks);
      const add = addPacks.getMockImplementation() as typeof addPacks;
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => { release = resolve; });
      addPacks.mockImplementationOnce(async (packs) => {
        await held;
        return add(packs);
      });
      // Something outside the Welcome, which the exit does not take away
      const elsewhere = document.createElement('button');
      elsewhere.textContent = 'Elsewhere';
      document.body.append(elsewhere);

      try {
        fireEvent.click(primary());
        elsewhere.focus();
        act(() => { release(); });

        await waitFor(() => { expect(screen.queryByTestId('welcome')).not.toBeInTheDocument(); });
        expect(screen.getAllByTestId('prompt-card')).toHaveLength(DEFAULT_PROMPTS.length);
        await settle();
        expect(document.activeElement).toBe(elsewhere);
      } finally {
        elsewhere.remove();
      }
    });

    it('S2: moves the keyboard once: the Library shown again later, with the keyboard nowhere, leaves it there', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      await openWelcome(2);
      fireEvent.click(primary());
      await waitFor(() => { expect(document.activeElement).toBe(firstCard().copy); });

      // The keyboard on nothing, and kept there: fireEvent.click moves no focus, so the round trip
      // to Categories and back leaves it on body unless the Library takes it again
      act(() => { (document.activeElement as HTMLElement).blur(); });
      fireEvent.click(screen.getByRole('tab', { name: /categories/i }));
      fireEvent.click(await screen.findByRole('tab', { name: /library/i }));
      await screen.findAllByTestId('prompt-card');
      await settle();

      expect(document.activeElement).not.toBe(firstCard().copy);
      expect(document.activeElement).toBe(document.body);
    });

    it('S3: Start empty leaves the keyboard on the editor\'s title field, and nothing takes it to the Library', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2, packs: [] } });
      await openWelcome(2);
      primary().focus();

      fireEvent.click(primary());

      const editor = await screen.findByTestId('editor-sheet');
      const title = within(editor).getByLabelText(/title/i);
      await waitFor(() => { expect(document.activeElement).toBe(title); });
      await settle(MOTION.welcomeEditorDelay);
      expect(document.activeElement).toBe(title);
    });

    // My-Prompt-Manager-2vqm: a repeat in the title field submitted the form, "Content is required" on a new Prompt
    it('S3 with Enter held on Start empty: its repeats submit nothing in the editor it opens; a fresh Enter does', async () => {
      await openingOver({ welcome: { status: 'pending', step: 2, packs: [] } });
      await openWelcome(2);
      act(() => { primary().focus(); });
      // 20 keydowns, one every 50 ms: the title has the keyboard 250 ms after the first
      const user = userEvent.setup({ delay: 50 });

      await user.keyboard('{Enter>20/}');
      const title = within(await screen.findByTestId('editor-sheet')).getByLabelText(/title/i);
      expect(title).toHaveFocus();
      await settle(60);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      await user.keyboard('{Enter}');
      expect(await screen.findByRole('alert')).toHaveTextContent('Content is required');
    });

    it('Debug mode: What\'s new over the Library keeps the keyboard, and gives it back to the first Prompt\'s Copy as it closes', async () => {
      await openingOver({ welcome: { status: 'done' }, installedVersion: '1.9.0', lastSeenVersion: '1.9.0', debugMode: true });
      await openWelcome(0);
      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));

      fireEvent.click(primary());

      const whatsNew = await screen.findByRole('dialog', { name: WHATS_NEW });
      await waitFor(() => { expect(whatsNew).toContainElement(document.activeElement as HTMLElement); });
      const { copy } = firstCard();

      fireEvent.click(within(whatsNew).getByRole('button', { name: /got it/i }));

      await waitFor(() => { expect(document.activeElement).toBe(copy); });
    });
  });

  describe('Debug mode', () => {
    it('the Packs already in the Library from an earlier Debug finish: no duplicate, a Notification that the Library is ready, then What\'s new', async () => {
      const already = DEFAULTS.flatMap((pack) =>
        pack.prompts.map((prompt, index) => ({
          id: `${pack.id}-${String(index)}`,
          title: prompt.title,
          content: prompt.content,
          category: pack.name,
          createdAt: 1,
          updatedAt: 1
        }))
      );
      await openingOver({ prompts: already, welcome: { status: 'done' }, installedVersion: '1.9.0', lastSeenVersion: '1.9.0', debugMode: true });
      await openWelcome(0);

      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
      fireEvent.click(primary());

      expect(await screen.findByRole('dialog', { name: WHATS_NEW })).toBeInTheDocument();
      const notification = screen.getByTestId('toast');
      expect(notification).toHaveTextContent('Your library is ready');
      expect(notification).toHaveTextContent(IN_THE_CHAT);
      expect(await stored<Prompt[]>('prompts')).toHaveLength(already.length);
      // Nothing recorded in Debug mode
      expect(await stored(WELCOME_KEY)).toEqual({ status: 'done' });
      expect(await stored(WHATS_NEW_KEY)).toEqual({ installedVersion: '1.9.0', lastSeenVersion: '1.9.0' });
    });
  });

  // My-Prompt-Manager-h1dh, round 1 (Codex on PR #636): in the side panel the exit Notification is about
  // the Library the user has moved on from, and its 6 s would keep it in the editor long after. It leaves
  // as the editor opens there; any other Notification, and the popup's, stay, in the room the editor
  // makes under its bar, off Cancel, the heading and Save (My-Prompt-Manager-apyz)
  describe('the exit Notification as the editor opens', () => {
    /** From the Welcome's last step on `context`, the Packs added: the Library under "9 prompts added" */
    const exitTo = async (context: 'popup' | 'sidepanel'): Promise<void> => {
      await openingOver({ welcome: { status: 'pending', step: 2 } });
      render(<App context={context} />);
      expect(await screen.findByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      fireEvent.click(primary());
      expect(await screen.findByTestId('toast')).toHaveTextContent(ADDED);
    };

    const openNewPrompt = async (): Promise<void> => {
      fireEvent.click(screen.getByRole('button', { name: 'Add new prompt' }));
      expect(await screen.findByRole('heading', { name: 'New prompt' })).toBeInTheDocument();
    };

    it('in the side panel, New: the exit Notification leaves as the editor opens', async () => {
      await exitTo('sidepanel');

      await openNewPrompt();

      expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    });

    it('in the side panel, Edit on a card: the exit Notification leaves as the editor opens', async () => {
      await exitTo('sidepanel');

      const card = screen.getAllByTestId('prompt-card')[0];
      const title = within(card).getByRole('heading').textContent ?? '';
      fireEvent.click(within(card).getByRole('button', { name: `Edit ${title}` }));
      expect(await screen.findByRole('heading', { name: 'Edit prompt' })).toBeInTheDocument();

      expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    });

    it('in the popup, the exit Notification stays, in the editor\'s room under its bar', async () => {
      await exitTo('popup');

      await openNewPrompt();

      expect(within(screen.getByTestId('editor-notification')).getByTestId('toast')).toHaveTextContent(ADDED);
    });

    it('in the side panel, any other Notification stays as the editor opens, in its room under the bar', async () => {
      await exitTo('sidepanel');
      const card = screen.getAllByTestId('prompt-card')[0];
      const title = within(card).getByRole('heading').textContent ?? '';
      fireEvent.click(within(card).getByRole('button', { name: `Copy content of ${title} to clipboard` }));
      await waitFor(() => { expect(screen.getByTestId('toast')).toHaveTextContent('Prompt copied'); });

      await openNewPrompt();

      expect(within(screen.getByTestId('editor-notification')).getByTestId('toast')).toHaveTextContent('Prompt copied');
    });
  });
});

/** Shows an alert when its button is clicked */
const ShowsAlert = (): ReactElement => {
  const [shown, setShown] = useState(false);
  return (
    <>
      <button type="button" onClick={() => { setShown(true); }}>Show</button>
      <button type="button" onClick={() => { setShown(false); }}>Hide</button>
      {shown && <div role="alert">Shown</div>}
    </>
  );
};

// My-Prompt-Manager-6eto: a test of the window before a commit's passive effects fails on its own
// cause, never later on an assertion that cannot tell why
describe("beforePassiveEffects, which the tests of the window before a commit's passive effects lean on", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('presses nothing and rejects, naming the cause, when React ran the passive effects of the commit first: a commit from a click, inside act', async () => {
    const early = beforePassiveEffects(ALERT);
    render(early.wrap(<ShowsAlert />));
    const run = vi.fn();
    const pressed = early.press(run);

    fireEvent.click(screen.getByRole('button', { name: 'Show' }));

    await expect(pressed).rejects.toThrow(PASSIVE_EFFECTS_FIRST);
    expect(run).not.toHaveBeenCalled();
  });

  // My-Prompt-Manager-qu0d: each element is read apart, so the guard holds for one that follows another
  it('presses nothing and rejects when React ran the passive effects of the commit that put a second element in the document, the first one gone', async () => {
    const early = beforePassiveEffects(ALERT);
    render(early.wrap(<ShowsAlert />));
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    const run = vi.fn();
    const pressed = early.press(run);

    fireEvent.click(screen.getByRole('button', { name: 'Show' }));

    await expect(pressed).rejects.toThrow(PASSIVE_EFFECTS_FIRST);
    expect(run).not.toHaveBeenCalled();
  });

  it('rejects with the error the press throws', async () => {
    const early = beforePassiveEffects(ALERT);
    // No Welcome on screen: no primary button to click
    const pressed = early.press(() => { fireEvent.click(primary()); });
    const alert = document.createElement('div');
    alert.setAttribute('role', 'alert');
    onTestFinished(() => { alert.remove(); });

    document.body.append(alert);

    await expect(pressed).rejects.toThrow('Unable to find an element by: [data-testid="welcome-primary"]');
  });

  it('presses nothing and rejects when nothing matching comes within the time a findBy waits', async () => {
    vi.useFakeTimers();
    const early = beforePassiveEffects(ALERT);
    const run = vi.fn();
    const pressed = early.press(run);

    vi.advanceTimersByTime(getConfig().asyncUtilTimeout);

    await expect(pressed).rejects.toThrow(`Nothing matching ${ALERT} came into the document within ${String(getConfig().asyncUtilTimeout)}ms`);
    expect(run).not.toHaveBeenCalled();
  });

  // My-Prompt-Manager-npvb: a wait begun while a press is pending reads the false the press set, and
  // puts it back when it ends after the press: React's act environment stayed off for the rest of the
  // test and for the tests after it. A press begun while a wait is pending read the false that wait set
  describe('a wait that ends after the press', () => {
    const LATER = '[data-press-later]';

    /** Puts an element with `attribute` in the document, taken away when the test ends */
    const appendForTheTest = (attribute: string, value: string): void => {
      const element = document.createElement('div');
      element.setAttribute(attribute, value);
      onTestFinished(() => { element.remove(); });
      document.body.append(element);
    };

    it("begun while the press is pending, awaited before the press: React's act environment is back once the press is awaited", async () => {
      const early = beforePassiveEffects(ALERT);
      const run = vi.fn();
      const pressed = early.press(run);
      const waited = waitFor(() => { expect(document.querySelector(LATER)).not.toBeNull(); });

      appendForTheTest('role', 'alert');
      // The press settles: its wrapper lets a task go by, then puts React's act environment back. Waited
      // for, not timed: a timer of the test's, armed before the wrapper's, fires first when the process
      // stalls between the two, as under load (My-Prompt-Manager-kwfj). Vitest's waitFor: Testing
      // Library's would end by putting back the false the press set, as the wait above does
      await vi.waitFor(() => { expect(isActEnvironment()).toBe(true); });
      expect(run).toHaveBeenCalledTimes(1);
      appendForTheTest('data-press-later', '');
      await waited;
      // The wait put back the false it read while the press was pending
      expect(isActEnvironment()).toBe(false);

      await pressed;

      expect(isActEnvironment()).toBe(true);
    });

    it("begun before the press, awaited before the press: React's act environment is back once the press is awaited", async () => {
      const waited = waitFor(() => { expect(document.querySelector(LATER)).not.toBeNull(); });
      const early = beforePassiveEffects(ALERT);
      const run = vi.fn();
      const pressed = early.press(run);

      appendForTheTest('role', 'alert');
      // The press settles: its wrapper puts back the false the wait had set when the press began. The flag
      // is false before that too, so the test waits for the press to settle, not for a fixed time that a
      // stall would outlast (My-Prompt-Manager-kwfj): the wrapper arms its 0 ms timer in the microtasks
      // that run the press, and a 0 ms timer armed after it fires after it
      await vi.waitFor(() => { expect(run).toHaveBeenCalledTimes(1); });
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      expect(isActEnvironment()).toBe(false);
      appendForTheTest('data-press-later', '');
      await waited;
      expect(isActEnvironment()).toBe(true);

      await pressed;

      expect(isActEnvironment()).toBe(true);
    });

    it("begun while the press is pending, awaited after the press: the test ends with React's act environment off", async () => {
      const early = beforePassiveEffects(ALERT);
      const run = vi.fn();
      const pressed = early.press(run);
      const waited = waitFor(() => { expect(document.querySelector(LATER)).not.toBeNull(); });

      appendForTheTest('role', 'alert');
      await pressed;
      expect(run).toHaveBeenCalledTimes(1);
      expect(isActEnvironment()).toBe(true);
      appendForTheTest('data-press-later', '');
      await waited;

      // The wait put back the false it read while the press was pending; the test ends with it
      expect(isActEnvironment()).toBe(false);
    });

    // Vitest runs a file's tests in order (vitest.config.ts shuffles nothing): this one runs right
    // after the one above, so it sees the act environment that test left
    it("the test after it starts with React's act environment on", () => {
      expect(isActEnvironment()).toBe(true);
    });
  });
});
