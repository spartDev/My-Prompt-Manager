import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { getAllSupportedHostnames } from '../config/platforms';
import { readSiteSettings } from '../services/siteSettings';
import { StorageManager } from '../services/storage';
import { Logger, toError } from '../utils';

export type Theme = 'light' | 'dark' | 'system';

/** The theme a page is drawn in: System resolved to the system's */
type DrawnTheme = 'light' | 'dark';

const isTheme = (value: unknown): value is Theme =>
  typeof value === 'string' && ['light', 'dark', 'system'].includes(value);

/**
 * The theme that settings as stored give, as a read of them gives it: System when no settings are stored
 * (a fresh install, or Clear All Data, which removes them) or when theirs is no theme (a hand edit)
 */
const storedThemeOf = (settings: unknown): Theme => {
  const theme: unknown = typeof settings === 'object' && settings !== null ? (settings as { theme?: unknown }).theme : undefined;
  return isTheme(theme) ? theme : 'system';
};

interface UseThemeReturn {
  /**
   * The theme stored, the one the user chose; null until it is read, which lands after the first
   * render. A control that shows it waits for it, so it never shows a theme the user did not choose
   * (My-Prompt-Manager-67dy), nor the copy the page is drawn in meanwhile. A read that fails gives
   * System; so does a stored value that is no theme, over which the move of a theme an old release
   * kept in localStorage runs too, as over System
   */
  theme: Theme | null;
  /**
   * The theme the page is drawn in: until the stored theme is read, the copy's (the last theme this
   * extension's pages read or set, My-Prompt-Manager-q813), or the system's when there is no copy
   */
  resolvedTheme: DrawnTheme;
  setTheme: (theme: Theme) => Promise<void>;
  toggleTheme: () => Promise<void>;
}

/**
 * Where development builds of 1.0.0 kept the theme, from 4d29ba81 to ed6e6d1a (July and August 2025), never a
 * tagged Release: v1.0.1 reads it from chrome.storage. Moved to storage, then removed, while the stored theme is System
 */
const THEME_STORAGE_KEY = 'prompt-library-theme';

/**
 * A copy of the last theme read from storage or set, in localStorage, which the popup, the side panel and
 * Analytics share (one origin) and which answers at once, where chrome.storage answers after the first
 * frames: each page is drawn in it from the bundle's first statement (My-Prompt-Manager-q813). Only the
 * page's colors follow it, never a control that shows the theme. A key of its own: the move above would
 * take a copy under the old key for a theme to move, and remove it
 */
export const THEME_COPY_KEY = 'prompt-library-theme-copy';

/**
 * The copy, or null when it is no theme or there is none: at the first opening after an install, and after the
 * update that brings the copy (localStorage outlives an update, so later ones find it)
 */
const readThemeCopy = (): Theme | null => {
  try {
    const copy = localStorage.getItem(THEME_COPY_KEY);
    return isTheme(copy) ? copy : null;
  } catch {
    return null;
  }
};

const writeThemeCopy = (theme: Theme): void => {
  try {
    localStorage.setItem(THEME_COPY_KEY, theme);
  } catch {
    // Storage refused: the next opening is drawn in the copy it finds, or the system's theme, until its read lands
  }
};

const systemTheme = (): DrawnTheme =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

const drawn = (theme: Theme, system: DrawnTheme): DrawnTheme => (theme === 'system' ? system : theme);

/**
 * Puts the dark class on <html> as the copy says, as the system's theme says without one. Each page calls
 * it before createRoot, in the same task as its bundle's first statement, so no frame drawn once the
 * bundle has run is in another theme than the one the provider's first commit draws (My-Prompt-Manager-q813).
 * A frame drawn before the bundle runs is the CSS's alone: light
 */
export const applyThemeCopy = (): void => {
  document.documentElement.classList.toggle('dark', drawn(readThemeCopy() ?? 'system', systemTheme()) === 'dark');
};

/**
 * Notifies content scripts about theme changes.
 * Fire-and-forget: errors are silently ignored for tabs without content scripts.
 */
async function notifyContentScriptsOfThemeChange(newTheme: Theme): Promise<void> {
  if (typeof chrome === 'undefined') { return; }

  // Every host of every Platform: the manifest's, and the hosts the user grants (a content script runs there once granted)
  const builtInUrls = getAllSupportedHostnames().map((hostname) => `https://${hostname}/*`);

  const { customSites } = await readSiteSettings();
  const customUrls = customSites
    .filter((site) => site.enabled)
    .map((site) => `https://${site.hostname}/*`);

  const allUrls = [...builtInUrls, ...customUrls];
  const tabs = await chrome.tabs.query({ url: allUrls });

  for (const tab of tabs) {
    if (tab.id) {
      void chrome.tabs.sendMessage(tab.id, {
        type: 'themeChanged',
        theme: newTheme
      }).catch(() => {
        // Ignore errors for tabs without content script
      });
    }
  }
}

export const useTheme = (): UseThemeReturn => {
  const [theme, setThemeState] = useState<Theme | null>(null);
  // Read once, before the first commit: the page is drawn in it until the stored theme is read
  const [copy] = useState(readThemeCopy);
  // Held in state, so an OS change while the page is open draws it again: setting the stored theme to
  // the System it already was would change no state, and React would not render again
  const [system, setSystem] = useState(systemTheme);
  // A theme set, or changed in storage, since the read was asked: newer than what the read brings
  const changedSinceRead = useRef(false);

  // Initialize theme from Chrome storage or migrate from localStorage. What the read brings is set only
  // while no theme is: a theme set since the read was asked (another surface's, or a toggle) is newer.
  // The copy keeps only a theme storage gave: the System a failed read stands in with is none, and
  // would open the next page in the system's theme over the one stored. A read that lands once the page
  // has gone (an error the ErrorBoundary caught unmounts the provider, and its storage listener with it)
  // is older than any theme another surface stored since, and changes neither
  useEffect(() => {
    let active = true;
    const showRead = (read: Theme, stored: boolean) => {
      if (!active) {
        return;
      }
      setThemeState((current) => current ?? read);
      if (stored && !changedSinceRead.current) {
        writeThemeCopy(read);
      }
    };
    const initializeTheme = async () => {
      try {
        const storageManager = StorageManager.getInstance();
        // A stored value that is no theme (null, or another word, from a hand edit) is System: null is
        // the theme not read yet, which Settings would wait for for good (My-Prompt-Manager-67dy)
        const stored = storedThemeOf(await storageManager.getSettings());

        // Check if we need to migrate from localStorage: over System, and over a stored value that is no theme
        if (stored === 'system') {
          const localStorageTheme = localStorage.getItem(THEME_STORAGE_KEY);
          if (localStorageTheme && isTheme(localStorageTheme)) {
            await storageManager.updateSettings({ theme: localStorageTheme });
            localStorage.removeItem(THEME_STORAGE_KEY); // Clean up old storage
            showRead(localStorageTheme, true);
            return;
          }
        }

        showRead(stored, true);
      } catch (error) {
        Logger.error('Failed to initialize theme', toError(error));
        showRead('system', false);
      }
    };

    void initializeTheme();
    return () => {
      active = false;
    };
  }, []);

  // The theme follows storage, whoever changes it: Settings here, another surface, Clear All Data
  useEffect(() => {
    // Safety check: chrome.storage.onChanged may not be available in all contexts
    // (e.g., when analytics.html opens in a new tab before extension context is ready)
    // Use runtime check to avoid crash when chrome API is partially available
    const storageApi = typeof chrome !== 'undefined' ? chrome.storage : undefined;
    const onChangedApi = storageApi ? storageApi.onChanged : undefined;
    if (!onChangedApi) {
      return;
    }

    const handleStorageChange = (changes: { [key: string]: chrome.storage.StorageChange }, areaName: string) => {
      if (areaName === 'local' && 'settings' in changes) {
        // The theme a read would give now: System once Clear All Data has removed the settings, or over a
        // value that is no theme, so no Theme control is left with no choice checked
        const changed = storedThemeOf(changes.settings.newValue);
        changedSinceRead.current = true;
        setThemeState(changed);
        writeThemeCopy(changed);
      }
    };

    onChangedApi.addListener(handleStorageChange);
    return () => {
      onChangedApi.removeListener(handleStorageChange);
    };
  }, []);

  const resolvedTheme = drawn(theme ?? copy ?? 'system', system);

  const setTheme = useCallback(async (newTheme: Theme) => {
    try {
      const storageManager = StorageManager.getInstance();
      await storageManager.updateSettings({ theme: newTheme });
      changedSinceRead.current = true;
      setThemeState(newTheme);
      writeThemeCopy(newTheme);

      // Notify content scripts about theme change (fire-and-forget)
      void notifyContentScriptsOfThemeChange(newTheme);
    } catch (error) {
      Logger.error('Failed to update theme', toError(error));
    }
  }, []);

  // To the theme opposite to the one the page is drawn in: the system's under System, and before the
  // read the copy's, or the system's without a copy
  const toggleTheme = useCallback(async () => {
    await setTheme(resolvedTheme === 'light' ? 'dark' : 'light');
  }, [resolvedTheme, setTheme]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      setSystem(systemTheme());
    };

    mediaQuery.addEventListener('change', handleChange);
    // Read again once listening: a change between the first render and now fired at no listener. Only
    // System draws in it, so an explicit Light or Dark stays as chosen
    handleChange();
    return () => { mediaQuery.removeEventListener('change', handleChange); };
  }, []);

  // A layout effect: the class is on <html> before the commit that draws in its theme is painted. As a
  // passive effect it came after that paint, so a dark system under System had a light frame at every
  // opening (My-Prompt-Manager-q813)
  useLayoutEffect(() => {
    const root = document.documentElement;

    // Switch without transitions: controls with transition-all would otherwise
    // animate light -> dark for 200ms on every open (see .theme-switching in popup.css)
    root.classList.add('theme-switching');
    root.classList.toggle('dark', resolvedTheme === 'dark');

    // Re-enable transitions only after a frame has rendered with the new theme
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        root.classList.remove('theme-switching');
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      root.classList.remove('theme-switching');
    };
  }, [resolvedTheme]);

  return {
    theme,
    resolvedTheme,
    setTheme,
    toggleTheme
  };
};
