/**
 * Settings opened before the stored theme is read (My-Prompt-Manager-67dy). The theme is read by its
 * ThemeProvider, apart from Settings' own reads, and nothing made Settings wait for it: Settings showed its
 * groups as soon as its own reads landed, the Theme control on System, the theme the hook starts from,
 * until the theme's read landed. As Chrome answers, the theme's read lands before Settings' last read,
 * even in the element picker's window, which opens on Settings and whose first read of Settings lands
 * before it; a theme that waits lands after all of Settings' reads: the move of a theme an old release
 * kept in localStorage waits for the settings lock and a write. Each test here holds the theme's read, or
 * that move's write, until Settings' own reads have landed. The Theme control shows the stored theme from
 * the first time it shows, never a theme the user did not choose: Settings keeps its loading state until
 * the theme is read. Nor the copy of the last theme read or set, which the page is drawn in meanwhile
 * (My-Prompt-Manager-q813).
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { ThemeProvider } from '../../contexts/ThemeContext';
import { THEME_COPY_KEY } from '../../hooks/useTheme';
import { getMockStorageManager } from '../../test/mocks';
import { pauseRead, pauseWrite, settle } from '../../test/utils/storageGates';
import { type Category, DEFAULT_SETTINGS, type Prompt, type Settings } from '../../types';
import SettingsView from '../SettingsView';

const THEME_LABELS = { light: 'Light', dark: 'Dark', system: 'System' } as const;

const CATEGORIES: Category[] = [{ id: 'default', name: 'Uncategorized', color: '#888888' }];
const PROMPTS: Prompt[] = [{ id: 'p1', title: 'Draft email', content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 }];

/**
 * Every choice the Theme control showed, in the order shown: the label of its checked radio at each
 * change of the document, from the first render on (a MutationObserver's callback runs after each commit)
 */
const recordThemeChoices = (): { seen: string[]; stop: () => void } => {
  const seen: string[] = [];
  const read = () => {
    const group = [...document.querySelectorAll('[role="radiogroup"]')].find((element) => {
      const label = element.getAttribute('aria-labelledby');
      return label !== null && document.getElementById(label)?.textContent === 'Theme';
    });
    if (!group) {
      return;
    }
    const checked = [...group.querySelectorAll('[role="radio"][aria-checked="true"]')].map((radio) => radio.textContent);
    const shown = checked.join(', ') || 'none';
    if (seen.at(-1) !== shown) {
      seen.push(shown);
    }
  };
  const observer = new MutationObserver(read);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-checked'] });
  return { seen, stop: () => { observer.disconnect(); } };
};

/** Stores the Library and the settings with `theme`, which may be a value that is no theme (a hand edit) */
const store = (theme: unknown) =>
  chrome.storage.local.set({
    prompts: PROMPTS,
    categories: CATEGORIES,
    settings: { ...DEFAULT_SETTINGS, theme },
    interfaceMode: 'popup'
  });

/** Stores the Library and the settings with `theme`; the theme read alone (`get(['settings'])`) is held */
const storeWithThemeReadHeld = async (theme: Settings['theme']) => {
  await store(theme);
  return pauseRead('settings');
};

const renderSettings = () =>
  render(
    <ThemeProvider>
      <SettingsView showToast={vi.fn()} toastSettings={{ enabled: true }} onToastSettingsChange={vi.fn()} onStorageRefused={vi.fn()} />
    </ThemeProvider>
  );

/**
 * Settings' own reads have landed, the theme's still held: the Library is the last of them (loadSettings),
 * then whatever they started has run
 */
const settingsReadsLanded = async () => {
  const categories = getMockStorageManager().getCategories;
  await waitFor(() => { expect(categories).toHaveBeenCalled(); });
  await Promise.allSettled(categories.mock.results.map((result) => result.value as Promise<unknown>));
  await settle();
};

describe('Settings opened before the stored theme is read (My-Prompt-Manager-67dy)', () => {
  let recording: ReturnType<typeof recordThemeChoices>;

  /** Before the theme is read: Settings in its loading state, and no Theme control shown yet */
  const expectHeld = () => {
    expect(recording.seen, 'what the Theme control showed before the stored theme was read').toEqual([]);
    expect(screen.getByText('Loading settings...')).toBeInTheDocument();
  };

  beforeEach(() => {
    document.documentElement.className = '';
    window.location.search = '';
    recording = recordThemeChoices();
  });

  afterEach(() => {
    recording.stop();
    document.documentElement.className = '';
    window.location.search = '';
  });

  it.each(['light', 'dark'] as const)('shows the stored theme, %s, from the first time its Theme control shows', async (theme) => {
    const themeRead = await storeWithThemeReadHeld(theme);
    renderSettings();
    await themeRead.reached;
    await settingsReadsLanded();

    expectHeld();
    themeRead.resume();

    expect(await screen.findByRole('radio', { name: THEME_LABELS[theme], checked: true })).toBeInTheDocument();
    expect(recording.seen, 'what the Theme control showed').toEqual([THEME_LABELS[theme]]);
  });

  it('shows the stored theme alone, never the copy the page is drawn in until it is read (My-Prompt-Manager-q813)', async () => {
    // The last theme read or set, Dark, the page's colors until the stored theme, Light, is read
    localStorage.setItem(THEME_COPY_KEY, 'dark');
    const themeRead = await storeWithThemeReadHeld('light');
    renderSettings();
    await themeRead.reached;
    await settingsReadsLanded();

    expectHeld();
    expect(document.documentElement.classList.contains('dark'), 'drawn in the copy meanwhile').toBe(true);
    themeRead.resume();

    expect(await screen.findByRole('radio', { name: 'Light', checked: true })).toBeInTheDocument();
    expect(recording.seen, 'what the Theme control showed').toEqual(['Light']);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('shows the stored theme in the element picker\'s window, which opens on Settings', async () => {
    window.location.search = '?picker=true';
    const themeRead = await storeWithThemeReadHeld('dark');
    render(<App />);
    await themeRead.reached;
    await settingsReadsLanded();

    expect(screen.getByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument();
    expectHeld();
    themeRead.resume();

    expect(await screen.findByRole('radio', { name: 'Dark', checked: true })).toBeInTheDocument();
    expect(recording.seen, 'what the Theme control showed').toEqual(['Dark']);
  });

  it('shows the stored theme in Settings opened from the Library before the theme is read', async () => {
    const user = userEvent.setup();
    const themeRead = await storeWithThemeReadHeld('dark');
    render(<App />);
    await themeRead.reached;

    await user.click(await screen.findByRole('tab', { name: 'Settings' }));
    await screen.findByRole('heading', { name: 'Settings', level: 1 });
    await settingsReadsLanded();

    expectHeld();
    themeRead.resume();

    expect(await screen.findByRole('radio', { name: 'Dark', checked: true })).toBeInTheDocument();
    expect(recording.seen, 'what the Theme control showed').toEqual(['Dark']);
  });

  it('shows the theme an old release kept in localStorage, whose move to storage waits, never System', async () => {
    localStorage.setItem('prompt-library-theme', 'dark');
    await store('system');
    // The move's write, held until Settings' own reads have landed, as one that waits for the settings lock
    const move = pauseWrite('settings');
    renderSettings();
    await move.reached;
    await settingsReadsLanded();

    expectHeld();
    await act(async () => {
      move.resume();
      await settle();
    });

    expect(await screen.findByRole('radio', { name: 'Dark', checked: true })).toBeInTheDocument();
    expect(recording.seen, 'what the Theme control showed').toEqual(['Dark']);
    expect(((await chrome.storage.local.get('settings')).settings as Settings).theme).toBe('dark');
  });

  it('ends on the theme another surface stored while the read was held, not on the older one that read brings', async () => {
    const themeRead = await storeWithThemeReadHeld('light');
    renderSettings();
    // The read has taken Light from storage and is held; the side panel then stores Dark
    await themeRead.reached;
    await act(async () => {
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: 'dark' } });
    });
    await settingsReadsLanded();
    expect(await screen.findByRole('radio', { name: 'Dark', checked: true })).toBeInTheDocument();

    await act(async () => {
      themeRead.resume();
      await settle();
    });

    expect(screen.getByRole('radio', { name: 'Dark', checked: true })).toBeInTheDocument();
    // Nor is the read's older Light the copy the next opening starts from (My-Prompt-Manager-q813)
    expect(localStorage.getItem(THEME_COPY_KEY)).toBe('dark');
    expect(recording.seen, 'what the Theme control showed').toEqual(['Dark']);
  });

  it.each([
    ['null', null],
    ['a word that names no theme', 'blue']
  ])('opens on System over a stored theme that is %s (a hand edit), rather than wait for good', async (_, theme) => {
    await store(theme);
    renderSettings();
    await settingsReadsLanded();

    expect(await screen.findByRole('radio', { name: 'System', checked: true })).toBeInTheDocument();
    expect(screen.queryByText('Loading settings...')).toBeNull();
    expect(recording.seen, 'what the Theme control showed').toEqual(['System']);
  });
});
