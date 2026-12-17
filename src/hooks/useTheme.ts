import { useCallback, useEffect, useState } from 'react';

import { getAllSupportedHostnames } from '../config/platforms';
import { readSiteSettings } from '../services/siteSettings';
import { StorageManager } from '../services/storage';
import { Logger, toError } from '../utils';

export type Theme = 'light' | 'dark' | 'system';

const isTheme = (value: unknown): value is Theme =>
  typeof value === 'string' && ['light', 'dark', 'system'].includes(value);

interface UseThemeReturn {
  /**
   * The theme stored, the one the user chose; null until it is read, which lands after the first
   * render. A control that shows it waits for it, so it never shows a theme the user did not choose
   * (My-Prompt-Manager-67dy). A read that fails, or a stored value that is no theme, gives System
   */
  theme: Theme | null;
  /** The theme the page is drawn in: the system's until the stored theme is read */
  resolvedTheme: 'light' | 'dark';
  setTheme: (theme: Theme) => Promise<void>;
  toggleTheme: () => Promise<void>;
}

const THEME_STORAGE_KEY = 'prompt-library-theme';

/**
 * Notifies content scripts about theme changes.
 * Fire-and-forget: errors are silently ignored for tabs without content scripts.
 */
async function notifyContentScriptsOfThemeChange(newTheme: Theme): Promise<void> {
  if (typeof chrome === 'undefined') { return; }

  // Every host of every Platform, as manifest.json content_scripts.matches lists them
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

  // Initialize theme from Chrome storage or migrate from localStorage. What the read brings is set only
  // while no theme is: a theme set since the read was asked (another surface's, or a toggle) is newer
  useEffect(() => {
    const showRead = (read: Theme) => {
      setThemeState((current) => current ?? read);
    };
    const initializeTheme = async () => {
      try {
        const storageManager = StorageManager.getInstance();
        const settings = await storageManager.getSettings();
        // A stored value that is no theme (null, or another word, from a hand edit) is System: null is
        // the theme not read yet, which Settings would wait for for good (My-Prompt-Manager-67dy)
        const stored: Theme = isTheme(settings.theme) ? settings.theme : 'system';

        // Check if we need to migrate from localStorage
        if (stored === 'system') {
          const localStorageTheme = localStorage.getItem(THEME_STORAGE_KEY);
          if (localStorageTheme && isTheme(localStorageTheme)) {
            await storageManager.updateSettings({ theme: localStorageTheme });
            localStorage.removeItem(THEME_STORAGE_KEY); // Clean up old storage
            showRead(localStorageTheme);
            return;
          }
        }

        showRead(stored);
      } catch (error) {
        Logger.error('Failed to initialize theme', toError(error));
        showRead('system');
      }
    };

    void initializeTheme();
  }, []);

  // Listen for storage changes to update theme when changed from settings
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
        const newSettings = changes.settings.newValue as { theme?: Theme } | undefined;
        if (newSettings?.theme && newSettings.theme !== theme) {
          setThemeState(newSettings.theme);
        }
      }
    };

    onChangedApi.addListener(handleStorageChange);
    return () => {
      onChangedApi.removeListener(handleStorageChange);
    };
  }, [theme]);

  const getSystemTheme = useCallback((): 'light' | 'dark' => {
    if (typeof window === 'undefined') {return 'light';}
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }, []);

  const resolvedTheme = theme === null || theme === 'system' ? getSystemTheme() : theme;

  const setTheme = useCallback(async (newTheme: Theme) => {
    try {
      const storageManager = StorageManager.getInstance();
      await storageManager.updateSettings({ theme: newTheme });
      setThemeState(newTheme);

      // Notify content scripts about theme change (fire-and-forget)
      void notifyContentScriptsOfThemeChange(newTheme);
    } catch (error) {
      Logger.error('Failed to update theme', toError(error));
    }
  }, []);

  // To the theme opposite to the one the page is drawn in: the system's under System, and before the read
  const toggleTheme = useCallback(async () => {
    await setTheme(resolvedTheme === 'light' ? 'dark' : 'light');
  }, [resolvedTheme, setTheme]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    
    const handleChange = () => {
      if (theme === 'system') {
        // Force re-render when system preference changes
        setThemeState('system');
      }
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => { mediaQuery.removeEventListener('change', handleChange); };
  }, [theme]);

  useEffect(() => {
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