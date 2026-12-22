/**
 * The theme a page is drawn in before its stored theme is read (My-Prompt-Manager-q813). chrome.storage
 * answers after the first frames, so each page keeps a copy of the last theme read or set in
 * localStorage, which answers at once: the entry puts the class on <html> as the copy says before
 * createRoot (applyThemeCopy), and ThemeProvider's first commit draws in the copy's theme, its class set
 * before that commit is painted (a layout effect). Without a copy, both take the system's theme. The
 * copy colors the page alone: the stored theme, the one a control shows, stays null until it is read.
 */
import { act, render } from '@testing-library/react';
import { type FC, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { THEME_COPY_KEY } from '../../hooks/useTheme';
import { pauseRead, settle } from '../../test/utils/storageGates';
import { DEFAULT_SETTINGS, type Settings } from '../../types';
import { applyThemeCopy, ThemeProvider, useThemeContext } from '../ThemeContext';

type Drawn = 'light' | 'dark';

/** The system's theme, as prefers-color-scheme gives it */
const setSystem = (system: Drawn) => {
  Object.defineProperty(window, 'matchMedia', {
    value: vi.fn((query: string) => ({
      matches: system === 'dark',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    })),
    writable: true,
    configurable: true
  });
};

const isDark = () => document.documentElement.classList.contains('dark');

const storeTheme = (theme: Settings['theme']) => chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme } });

interface Seen {
  /** resolvedTheme and theme at each render of the provider's child, from the first */
  renders: { resolvedTheme: Drawn; theme: Settings['theme'] | null }[];
  /** The dark class once the provider's layout effects have run, before anything is painted */
  darkAtFirstLayout: boolean | null;
}

/** Notes each render's theme */
const Child: FC<{ seen: Seen }> = ({ seen }) => {
  const { resolvedTheme, theme } = useThemeContext();
  seen.renders.push({ resolvedTheme, theme });
  return null;
};

/** Notes the class once the provider's layout effects have run: it comes after the provider */
const AfterProvider: FC<{ seen: Seen }> = ({ seen }) => {
  useLayoutEffect(() => {
    seen.darkAtFirstLayout ??= isDark();
  }, [seen]);
  return null;
};

/**
 * ThemeProvider, a child noting each render, and a sibling after it whose layout effect runs once the
 * provider's have, in the commit, before the browser paints it: what the first frame is drawn with
 */
const renderProvider = () => {
  const seen: Seen = { renders: [], darkAtFirstLayout: null };
  const view = render(
    <>
      <ThemeProvider>
        <Child seen={seen} />
      </ThemeProvider>
      <AfterProvider seen={seen} />
    </>
  );
  return { seen, view };
};

describe('The theme before the stored one is read (My-Prompt-Manager-q813)', () => {
  beforeEach(() => {
    document.documentElement.className = '';
    localStorage.clear();
  });

  afterEach(() => {
    document.documentElement.className = '';
    localStorage.clear();
  });

  describe("the entry's class, before createRoot (applyThemeCopy)", () => {
    it.each([
      ['dark', 'light', true],
      ['light', 'dark', false],
      ['system', 'dark', true],
      ['system', 'light', false]
    ] as const)('a copy %s, the system %s: dark %s', (copy, system, dark) => {
      setSystem(system);
      document.documentElement.classList.toggle('dark', !dark);
      localStorage.setItem(THEME_COPY_KEY, copy);

      applyThemeCopy();

      expect(isDark()).toBe(dark);
    });

    it.each(['dark', 'light'] as const)("takes the system's theme, %s, without a copy", (system) => {
      setSystem(system);

      applyThemeCopy();

      expect(isDark()).toBe(system === 'dark');
    });

    it("takes the system's theme over a copy that is no theme", () => {
      setSystem('dark');
      localStorage.setItem(THEME_COPY_KEY, 'blue');

      applyThemeCopy();

      expect(isDark()).toBe(true);
    });

    it("takes the system's theme when localStorage refuses the read", () => {
      setSystem('dark');
      vi.mocked(localStorage.getItem).mockImplementationOnce(() => { throw new Error('refused'); });

      applyThemeCopy();

      expect(isDark()).toBe(true);
    });

    it('never reads the key an old release kept the theme under', () => {
      setSystem('light');
      localStorage.setItem('prompt-library-theme', 'dark');

      applyThemeCopy();

      expect(isDark()).toBe(false);
    });
  });

  describe("the provider's first commit, the stored theme's read held", () => {
    it.each([
      ['dark', 'light'],
      ['light', 'dark']
    ] as const)('draws in the copy, %s, on a %s system, its class set before the commit is painted', async (stored, system) => {
      setSystem(system);
      await storeTheme(stored);
      localStorage.setItem(THEME_COPY_KEY, stored);
      // The class the system's theme would give, as a page left by another theme would have it
      document.documentElement.classList.toggle('dark', system === 'dark');
      const themeRead = pauseRead('settings');

      const { seen } = renderProvider();
      await themeRead.reached;

      expect(seen.renders[0]).toEqual({ resolvedTheme: stored, theme: null });
      expect(seen.darkAtFirstLayout).toBe(stored === 'dark');
      // The copy colors the page alone: the stored theme is not read yet
      expect(seen.renders.every((shown) => shown.theme === null)).toBe(true);

      await act(async () => {
        themeRead.resume();
        await settle();
      });
      expect(seen.renders.at(-1)).toEqual({ resolvedTheme: stored, theme: stored });
      expect(isDark()).toBe(stored === 'dark');
    });

    it('draws a dark system under System dark before the first commit is painted, with no copy', async () => {
      setSystem('dark');
      await storeTheme('system');
      const themeRead = pauseRead('settings');

      const { seen } = renderProvider();
      await themeRead.reached;

      expect(seen.renders[0]).toEqual({ resolvedTheme: 'dark', theme: null });
      expect(seen.darkAtFirstLayout).toBe(true);
      themeRead.resume();
    });

    it("draws in the system's theme until the read lands, with no copy (the first opening after an install, or after the update that brings the copy)", async () => {
      setSystem('light');
      await storeTheme('dark');
      const themeRead = pauseRead('settings');

      const { seen } = renderProvider();
      await themeRead.reached;

      expect(seen.renders[0]).toEqual({ resolvedTheme: 'light', theme: null });
      expect(seen.darkAtFirstLayout).toBe(false);

      await act(async () => {
        themeRead.resume();
        await settle();
      });
      expect(seen.renders.at(-1)).toEqual({ resolvedTheme: 'dark', theme: 'dark' });
      expect(isDark()).toBe(true);
      // The next opening finds it
      expect(localStorage.getItem(THEME_COPY_KEY)).toBe('dark');
    });

    it('agrees with the class the entry put on <html> from the same copy: the first commit changes nothing', async () => {
      setSystem('light');
      await storeTheme('dark');
      localStorage.setItem(THEME_COPY_KEY, 'dark');
      applyThemeCopy();
      // Every class <html> goes through from here (oldValue keeps those between two callbacks)
      const states: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          states.push(record.oldValue ?? '');
        }
        states.push(document.documentElement.className);
      });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
      const themeRead = pauseRead('settings');

      renderProvider();
      await themeRead.reached;
      await act(async () => {
        themeRead.resume();
        await settle();
      });
      observer.disconnect();

      // theme-switching comes and goes; dark stays from the entry's class on
      expect(states).not.toEqual([]);
      expect(states.filter((state) => !state.split(' ').includes('dark'))).toEqual([]);
    });
  });
});
