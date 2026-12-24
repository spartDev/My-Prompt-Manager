import { act, renderHook, waitFor } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StorageManager } from "../../services/storage";
import { testThemeToggle } from "../../test/helpers/theme-helpers";
import { pauseRead, settle } from "../../test/utils/storageGates";
import type { Settings } from "../../types";
import { DEFAULT_SETTINGS } from "../../types";
import type { GlobalWithMocks } from "../../types/test-helpers";
import { THEME_COPY_KEY, useTheme } from "../useTheme";

describe("useTheme", () => {
  let mockMatchMedia: {
    matches: boolean;
    media: string;
    addEventListener: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
    onchange: ((this: MediaQueryList, ev: MediaQueryListEvent) => void) | null;
    addListener: ReturnType<typeof vi.fn>;
    removeListener: ReturnType<typeof vi.fn>;
    dispatchEvent: ReturnType<typeof vi.fn>;
  };
  let originalMatchMedia: typeof window.matchMedia;

  beforeEach(async () => {
    // Save original window.matchMedia
    originalMatchMedia = window.matchMedia;
    // Reset localStorage
    localStorage.clear();

    // Reset document class
    document.documentElement.className = "";

    // Setup matchMedia mock
    mockMatchMedia = {
      matches: false,
      media: "(prefers-color-scheme: dark)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };

    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        ...mockMatchMedia,
        media: query,
      })),
    });

    // Reset chrome.tabs.query mock
    vi.mocked(chrome.tabs.query).mockImplementation(
      (
        _queryInfo: chrome.tabs.QueryInfo,
        callback?: (tabs: chrome.tabs.Tab[]) => void,
      ) => {
        const result: chrome.tabs.Tab[] = [];
        if (callback) {
          callback(result);
          return Promise.resolve(result);
        }
        return Promise.resolve(result);
      },
    );

    // Initialize storage with default data
    await chrome.storage.local.set({
      prompts: [],
      categories: [],
      settings: {
        ...DEFAULT_SETTINGS,
        theme: "system",
      },
    });
  });

  afterEach(() => {
    // 1. Restore window.matchMedia to original
    window.matchMedia = originalMatchMedia;

    // 2. Clean up localStorage
    localStorage.clear();

    // 3. Reset document class
    document.documentElement.className = "";

    // 4. Clear mock call history (but keep mock implementations from test setup)
    vi.clearAllMocks();
  });

  describe("Initialization", () => {
    it("should load theme from Chrome storage on mount", async () => {
      // Arrange - Seed storage with dark theme
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "dark",
        },
      });

      // Act
      const { result } = renderHook(() => useTheme());

      // Assert - No theme until the stored one is read (My-Prompt-Manager-67dy)
      expect(result.current.theme).toBeNull();

      // Wait for initialization
      await waitFor(() => {
        expect(result.current.theme).toBe("dark");
      });
    });

    it("gives no theme until the stored one is read, and draws the page in the system's meanwhile (My-Prompt-Manager-67dy)", async () => {
      mockMatchMedia.matches = true; // The system is dark
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "light" } });
      const themeRead = pauseRead("settings");

      const { result } = renderHook(() => useTheme());
      await themeRead.reached;
      await settle();

      // Never System, which the user did not choose: nothing, while the read is held
      expect(result.current.theme).toBeNull();
      expect(result.current.resolvedTheme).toBe("dark");
      expect(document.documentElement.classList.contains("dark")).toBe(true);

      themeRead.resume();

      await waitFor(() => { expect(result.current.theme).toBe("light"); });
      expect(result.current.resolvedTheme).toBe("light");
      expect(document.documentElement.classList.contains("dark")).toBe(false);
    });

    it("toggles from the theme the page is drawn in before the stored one is read", async () => {
      mockMatchMedia.matches = false; // The system is light
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "light" } });
      const themeRead = pauseRead("settings");

      const { result } = renderHook(() => useTheme());
      await themeRead.reached;
      expect(result.current.theme).toBeNull();

      await act(async () => {
        await result.current.toggleTheme();
      });

      // The opposite of the system's light, the page's theme until the read lands
      const data = await chrome.storage.local.get("settings");
      expect((data.settings as Settings).theme).toBe("dark");
      expect(result.current.theme).toBe("dark");

      // The read, which took Light from storage before the toggle, lands: the toggle stays
      await act(async () => {
        themeRead.resume();
        await settle();
      });
      expect(result.current.theme).toBe("dark");
      expect(result.current.resolvedTheme).toBe("dark");
    });

    it("should migrate from localStorage if Chrome storage is empty", async () => {
      // Arrange
      localStorage.setItem("prompt-library-theme", "light");
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      // Act
      const { result } = renderHook(() => useTheme());

      // Wait for migration
      await waitFor(() => {
        expect(result.current.theme).toBe("light");
      });

      // Assert - Verify through storage
      const data = await chrome.storage.local.get("settings");
      expect((data.settings as Settings).theme).toBe("light");
      expect(localStorage.getItem("prompt-library-theme")).toBeNull();
    });

    it("should only migrate valid theme values from localStorage", async () => {
      // Arrange
      localStorage.setItem("prompt-library-theme", "invalid-theme");
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      // Act
      const { result } = renderHook(() => useTheme());

      // Wait for initialization
      await waitFor(() => {
        expect(result.current.theme).toBe("system");
      });

      // Assert - Should not migrate invalid theme
      const data = await chrome.storage.local.get("settings");
      expect((data.settings as Settings).theme).toBe("system");
    });

    it("should not migrate if Chrome storage already has non-system theme", async () => {
      // Arrange
      localStorage.setItem("prompt-library-theme", "light");
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "dark",
        },
      });

      // Act
      const { result } = renderHook(() => useTheme());

      // Wait for initialization
      await waitFor(() => {
        expect(result.current.theme).toBe("dark");
      });

      // Assert - Should not migrate when Chrome storage has theme
      expect(localStorage.getItem("prompt-library-theme")).toBe("light");
    });

    it("should default to system theme if no saved preference", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      // Act
      const { result } = renderHook(() => useTheme());

      // Wait for initialization
      await waitFor(() => {
        expect(result.current.theme).toBe("system");
      });
    });
  });

  describe("Theme Changes", () => {
    it("should update theme and save to storage", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("system");
      });

      // Act
      await act(async () => {
        await result.current.setTheme("dark");
      });

      // Assert - Verify through storage
      const data = await chrome.storage.local.get("settings");
      expect((data.settings as Settings).theme).toBe("dark");
      expect(result.current.theme).toBe("dark");
    });

    it("should update document classList when theme changes to dark", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("light");
      });

      // Act
      await act(async () => {
        await result.current.setTheme("dark");
      });

      // Assert
      await waitFor(() => {
        expect(document.documentElement.classList.contains("dark")).toBe(true);
      });
    });

    it("should switch the theme with transitions disabled, then re-enable them", async () => {
      await chrome.storage.local.set({
        settings: { ...DEFAULT_SETTINGS, theme: "light" },
      });

      // Record every class state <html> goes through (oldValue keeps intermediate states)
      const classStates: string[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          classStates.push(record.oldValue ?? "");
        }
        classStates.push(document.documentElement.className);
      });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });

      const { result } = renderHook(() => useTheme());
      await waitFor(() => {
        expect(result.current.theme).toBe("light");
      });

      await act(async () => {
        await result.current.setTheme("dark");
      });
      await waitFor(() => {
        expect(document.documentElement.classList.contains("dark")).toBe(true);
      });
      await waitFor(() => {
        expect(document.documentElement.classList.contains("theme-switching")).toBe(false);
      });
      observer.disconnect();

      // "dark" landed while transitions were suppressed...
      expect(classStates.some(c => c.includes("dark") && c.includes("theme-switching"))).toBe(true);
      // ...and transitions are back once the theme is applied
      expect(document.documentElement.classList.contains("theme-switching")).toBe(false);
    });

    it("should remove dark class when theme changes to light", async () => {
      // Arrange
      document.documentElement.classList.add("dark");
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "dark",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("dark");
      });

      // Act
      await act(async () => {
        await result.current.setTheme("light");
      });

      // Assert
      await waitFor(() => {
        expect(document.documentElement.classList.contains("dark")).toBe(false);
      });
    });

    it("should broadcast theme change to other tabs", async () => {
      // Arrange
      const mockTabs = [
        { id: 1, url: "https://example.com" },
        { id: 2, url: "https://example.org" },
      ] as chrome.tabs.Tab[];

      vi.mocked(chrome.tabs.query).mockImplementation(
        (
          _queryInfo: chrome.tabs.QueryInfo,
          callback?: (tabs: chrome.tabs.Tab[]) => void,
        ) => {
          if (callback) {
            callback(mockTabs);
            return Promise.resolve(mockTabs);
          }
          return Promise.resolve(mockTabs);
        },
      );

      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("light");
      });

      // Act
      await act(async () => {
        await result.current.setTheme("dark");
      });

      // Assert
      await waitFor(() => {
        expect(chrome.tabs.query).toHaveBeenCalled();
        expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(1, {
          type: "themeChanged",
          theme: "dark",
        });
        expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(2, {
          type: "themeChanged",
          theme: "dark",
        });
      });
      // Every host of every Platform; not copilot.cloud.microsoft, where 2.0.0 runs no content script (ticket My-Prompt-Manager-totf)
      const queried = vi.mocked(chrome.tabs.query).mock.calls.map(([query]) => query.url).find(Array.isArray) as string[];
      expect(queried).toEqual(expect.arrayContaining([
        "https://claude.ai/*",
        "https://m365.cloud.microsoft/*",
      ]));
      expect(queried).not.toContain("https://copilot.cloud.microsoft/*");
    });

    it("should handle tabs without content script gracefully", async () => {
      // Arrange
      const mockTabs = [{ id: 1 }] as chrome.tabs.Tab[];

      vi.mocked(chrome.tabs.query).mockImplementation(
        (
          _queryInfo: chrome.tabs.QueryInfo,
          callback?: (tabs: chrome.tabs.Tab[]) => void,
        ) => {
          if (callback) {
            callback(mockTabs);
            return Promise.resolve(mockTabs);
          }
          return Promise.resolve(mockTabs);
        },
      );

      vi.mocked(chrome.tabs.sendMessage).mockRejectedValue(
        new Error("No content script"),
      );

      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("light");
      });

      // Act - Should not throw error
      await act(async () => {
        await result.current.setTheme("dark");
      });

      // Assert
      expect(result.current.theme).toBe("dark");
    });
  });

  describe("System Theme Detection", () => {
    it("should use light theme when system preference is light", async () => {
      // Arrange
      mockMatchMedia.matches = false; // Light mode
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      // Act
      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("system");
      });

      // Assert
      expect(result.current.resolvedTheme).toBe("light");
      expect(document.documentElement.classList.contains("dark")).toBe(false);
    });

    it("should use dark theme when system preference is dark", async () => {
      // Arrange
      mockMatchMedia.matches = true; // Dark mode
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      // Act
      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("system");
      });

      // Assert
      expect(result.current.resolvedTheme).toBe("dark");
      await waitFor(() => {
        expect(document.documentElement.classList.contains("dark")).toBe(true);
      });
    });

    it("should listen for system theme changes", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      // Act
      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("system");
      });

      // Assert - Media query listener should be registered
      expect(window.matchMedia).toHaveBeenCalledWith(
        "(prefers-color-scheme: dark)",
      );
      expect(mockMatchMedia.addEventListener).toHaveBeenCalledWith(
        "change",
        expect.any(Function),
      );
    });

    it("should re-evaluate system theme when media query fires change event", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("system");
      });

      const initialTheme = result.current.theme;

      // Act - Simulate media query change event
      const changeHandler = mockMatchMedia.addEventListener.mock.calls[0][1];

      await act(async () => {
        changeHandler();
      });

      // Assert - Theme should remain 'system' (handler triggers re-render to update resolvedTheme)
      expect(result.current.theme).toBe(initialTheme);
      expect(result.current.theme).toBe("system");
    });

    it("keeps an explicit theme when the system's changes", async () => {
      // Arrange
      mockMatchMedia.matches = false; // System is light
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "dark",
        },
      });

      // Act
      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("dark");
      });

      // Verify initial resolved theme is dark (regardless of system preference)
      expect(result.current.resolvedTheme).toBe("dark");

      // Act - Simulate system preference change
      mockMatchMedia.matches = true;
      vi.mocked(window.matchMedia).mockImplementation(
        (query: string): MediaQueryList =>
          ({
            ...mockMatchMedia,
            matches: true,
            media: query,
          }) as MediaQueryList,
      );

      const changeHandler = mockMatchMedia.addEventListener.mock.calls[0]?.[1];

      if (changeHandler) {
        await act(async () => {
          changeHandler();
        });
      }

      // Assert - Should still be dark (system change shouldn't affect explicit theme)
      expect(result.current.resolvedTheme).toBe("dark");
    });

    it("follows the system's theme under System when it changes while the page is open", async () => {
      mockMatchMedia.matches = false; // The system is light
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "system" } });

      const { result } = renderHook(() => useTheme());
      await waitFor(() => { expect(result.current.theme).toBe("system"); });
      expect(result.current.resolvedTheme).toBe("light");

      // The system turns dark: the media query reads dark from now on, and fires its change
      mockMatchMedia.matches = true;
      const changeHandler = mockMatchMedia.addEventListener.mock.calls.find(([type]) => type === "change")?.[1] as () => void;
      await act(async () => {
        changeHandler();
      });

      // Setting the theme to the System it already was changed no state: React did not render again
      expect(result.current.resolvedTheme).toBe("dark");
      await waitFor(() => { expect(document.documentElement.classList.contains("dark")).toBe(true); });
    });

    it.each([
      ["System", "system", "dark"],
      ["Light", "light", "light"],
      ["Dark", "dark", "dark"]
    ] as const)("reads the system's theme again once it listens: a change before that reaches no listener (%s stored)", async (_, stored, drawn) => {
      mockMatchMedia.matches = false; // The system is light at the first render
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: stored } });

      const { result } = renderHook(() => {
        const theme = useTheme();
        // After the first render and before the passive effect that listens, the system turns dark;
        // no change event reaches a listener that is not there yet
        useLayoutEffect(() => {
          mockMatchMedia.matches = true;
        }, []);
        return theme;
      });
      await waitFor(() => { expect(result.current.theme).toBe(stored); });

      // Under System the page follows the dark system; Light and Dark stay as chosen
      expect(result.current.resolvedTheme).toBe(drawn);
      expect(document.documentElement.classList.contains("dark")).toBe(drawn === "dark");
    });

    it("should cleanup media query listener on unmount", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      // Act
      const { unmount } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(mockMatchMedia.addEventListener).toHaveBeenCalled();
      });

      // Act - Unmount
      unmount();

      // Assert
      expect(mockMatchMedia.removeEventListener).toHaveBeenCalledWith(
        "change",
        expect.any(Function),
      );
    });
  });

  describe("Storage Listener", () => {
    it("should update theme when storage changes from another tab", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("light");
      });

      // Act - Simulate storage change from another tab
      await act(async () => {
        const globalWithMocks = globalThis as GlobalWithMocks;
        globalWithMocks.__triggerChromeStorageChange__?.(
          {
            settings: {
              newValue: { ...DEFAULT_SETTINGS, theme: "dark" },
              oldValue: { ...DEFAULT_SETTINGS, theme: "light" },
            },
          },
          "local",
        );
      });

      // Assert
      await waitFor(() => {
        expect(result.current.theme).toBe("dark");
      });
    });

    it("should not update if theme is the same", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "dark",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("dark");
      });

      const initialTheme = result.current.theme;

      // Act - Trigger storage change with same theme
      await act(async () => {
        const globalWithMocks = globalThis as GlobalWithMocks;
        globalWithMocks.__triggerChromeStorageChange__?.(
          {
            settings: {
              newValue: { ...DEFAULT_SETTINGS, theme: "dark" },
              oldValue: { ...DEFAULT_SETTINGS, theme: "dark" },
            },
          },
          "local",
        );
      });

      // Assert - Theme should remain unchanged
      expect(result.current.theme).toBe(initialTheme);
    });

    it("should ignore changes to non-settings keys", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("light");
      });

      // Act - Trigger storage change for different key
      await act(async () => {
        const globalWithMocks = globalThis as GlobalWithMocks;
        globalWithMocks.__triggerChromeStorageChange__?.(
          {
            prompts: {
              newValue: [],
              oldValue: [],
            },
          },
          "local",
        );
      });

      // Assert - Theme should remain unchanged
      expect(result.current.theme).toBe("light");
    });

    it("should cleanup storage listener on unmount", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
        },
      });

      // Act
      const { unmount } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(chrome.storage.onChanged.addListener).toHaveBeenCalled();
      });

      // Act - Unmount
      unmount();

      // Assert
      expect(chrome.storage.onChanged.removeListener).toHaveBeenCalled();
    });
  });

  describe("Toggle Theme", () => {
    it("should toggle from light to dark", async () => {
      await testThemeToggle("light", "dark");
    });

    it("should toggle from dark to light", async () => {
      await testThemeToggle("dark", "light");
    });

    it("should toggle from system to opposite of current system preference", async () => {
      // Arrange - System preference is light
      mockMatchMedia.matches = false;
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("system");
        expect(result.current.resolvedTheme).toBe("light");
      });

      // Act
      await act(async () => {
        await result.current.toggleTheme();
      });

      // Assert - Should switch to explicit dark
      expect(result.current.theme).toBe("dark");
    });

    it("should toggle from system dark to light", async () => {
      // Arrange - System preference is dark
      mockMatchMedia.matches = true;
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "system",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("system");
        expect(result.current.resolvedTheme).toBe("dark");
      });

      // Act
      await act(async () => {
        await result.current.toggleTheme();
      });

      // Assert - Should switch to explicit light
      expect(result.current.theme).toBe("light");
    });
  });

  describe("Error Handling", () => {
    it("should handle storage read errors gracefully", async () => {
      // Arrange
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => { /* keeps the expected error out of the output */ });
      const getSpy = vi.spyOn(chrome.storage.local, "get");
      getSpy.mockRejectedValueOnce(new Error("Storage read error"));

      // Act
      const { result } = renderHook(() => useTheme());

      // Assert - A read that fails gives System, so nothing waits on it forever
      await waitFor(() => {
        expect(result.current.theme).toBe("system");
      });
      expect(getSpy).toHaveBeenCalled();

      getSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });

    it("should handle storage write errors gracefully", async () => {
      // Arrange
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => { /* keeps the expected error out of the output */ });
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("light");
      });

      const setSpy = vi.spyOn(chrome.storage.local, "set");
      setSpy.mockRejectedValueOnce(new Error("Storage write error"));

      // Act - Should not throw error
      await act(async () => {
        await result.current.setTheme("dark");
      });

      // Assert - Operation should complete without crashing
      expect(setSpy).toHaveBeenCalled();

      setSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });

    it("gives System, as a read of them would, when stored settings change to hold no theme", async () => {
      // Arrange
      await chrome.storage.local.set({
        settings: {
          ...DEFAULT_SETTINGS,
          theme: "light",
        },
      });

      const { result } = renderHook(() => useTheme());

      await waitFor(() => {
        expect(result.current.theme).toBe("light");
      });

      // Act - Trigger storage change without theme property (exclude theme from newValue)
      await act(async () => {
        const globalWithMocks = globalThis as GlobalWithMocks;
        const { theme: _removed, ...settingsWithoutTheme } = DEFAULT_SETTINGS;
        globalWithMocks.__triggerChromeStorageChange__?.(
          {
            settings: {
              newValue: { ...settingsWithoutTheme, enableSync: true },
              oldValue: {
                ...DEFAULT_SETTINGS,
                theme: "light",
                enableSync: false,
              },
            },
          },
          "local",
        );
      });

      // Assert - The theme a read gives settings with no theme: no Theme control is left on Light
      await waitFor(() => { expect(result.current.theme).toBe("system"); });
    });
  });

  describe("Storage changes the theme follows (My-Prompt-Manager-q813)", () => {
    const change = async (newValue: unknown, oldValue: unknown) => {
      await act(async () => {
        (globalThis as GlobalWithMocks).__triggerChromeStorageChange__?.({ settings: { newValue, oldValue } }, "local");
      });
    };

    it("gives System when another surface stores a theme that is no theme, as a read gives it", async () => {
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "light" } });
      const { result } = renderHook(() => useTheme());
      await waitFor(() => { expect(result.current.theme).toBe("light"); });

      // A hand edit: was kept as it came, and left the Theme control with no choice checked
      await change({ ...DEFAULT_SETTINGS, theme: "blue" }, { ...DEFAULT_SETTINGS, theme: "light" });

      expect(result.current.theme).toBe("system");
    });

    it("gives System, the default, once Clear All Data has removed the settings, and the copy follows", async () => {
      mockMatchMedia.matches = false; // The system is light
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "dark" } });
      const { result } = renderHook(() => useTheme());
      await waitFor(() => { expect(result.current.theme).toBe("dark"); });

      await act(async () => {
        await StorageManager.getInstance().clearAllData();
        await settle();
      });

      // Was kept on Dark, which no read would give any more, and the copy with it
      expect((await chrome.storage.local.get("settings")).settings).toBeUndefined();
      expect(result.current.theme).toBe("system");
      expect(result.current.resolvedTheme).toBe("light");
      expect(localStorage.getItem(THEME_COPY_KEY)).toBe("system");
    });
  });

  describe("The copy of the theme, for the next opening (My-Prompt-Manager-q813)", () => {
    it("keeps the theme read, once it is read", async () => {
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "dark" } });
      const themeRead = pauseRead("settings");

      const { result } = renderHook(() => useTheme());
      await themeRead.reached;
      await settle();
      expect(localStorage.getItem(THEME_COPY_KEY)).toBeNull();

      await act(async () => {
        themeRead.resume();
        await settle();
      });
      expect(result.current.theme).toBe("dark");
      expect(localStorage.getItem(THEME_COPY_KEY)).toBe("dark");
    });

    it("keeps the theme set, and the one another surface stores", async () => {
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "light" } });
      const { result } = renderHook(() => useTheme());
      await waitFor(() => { expect(localStorage.getItem(THEME_COPY_KEY)).toBe("light"); });

      await act(async () => {
        await result.current.setTheme("dark");
      });
      expect(localStorage.getItem(THEME_COPY_KEY)).toBe("dark");

      await act(async () => {
        (globalThis as GlobalWithMocks).__triggerChromeStorageChange__?.(
          { settings: { newValue: { ...DEFAULT_SETTINGS, theme: "system" }, oldValue: { ...DEFAULT_SETTINGS, theme: "dark" } } },
          "local",
        );
      });
      expect(localStorage.getItem(THEME_COPY_KEY)).toBe("system");
    });

    it("is never shown as the theme: theme stays null until the stored one is read", async () => {
      mockMatchMedia.matches = false; // The system is light
      localStorage.setItem(THEME_COPY_KEY, "dark");
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "light" } });
      const themeRead = pauseRead("settings");

      const { result } = renderHook(() => useTheme());
      await themeRead.reached;
      await settle();

      // Drawn in the copy, not chosen: a control that shows the theme waits
      expect(result.current.theme).toBeNull();
      expect(result.current.resolvedTheme).toBe("dark");

      await act(async () => {
        themeRead.resume();
        await settle();
      });
      // The stored theme wins over a copy that is stale, and becomes the copy
      expect(result.current.theme).toBe("light");
      expect(result.current.resolvedTheme).toBe("light");
      expect(document.documentElement.classList.contains("dark")).toBe(false);
      expect(localStorage.getItem(THEME_COPY_KEY)).toBe("light");
    });

    it("toggles from the copy's theme, the one the page is drawn in, before the stored one is read", async () => {
      mockMatchMedia.matches = false; // The system is light
      localStorage.setItem(THEME_COPY_KEY, "dark");
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "dark" } });
      const themeRead = pauseRead("settings");

      const { result } = renderHook(() => useTheme());
      await themeRead.reached;
      await act(async () => {
        await result.current.toggleTheme();
      });

      expect(result.current.theme).toBe("light");
      await act(async () => {
        themeRead.resume();
        await settle();
      });
      expect(result.current.theme).toBe("light");
      // Nor is the read's older Dark the copy the next opening starts from: the toggle came after the read was asked
      expect(localStorage.getItem(THEME_COPY_KEY)).toBe("light");
    });

    it("leaves the move of a theme an old release kept in localStorage as it was, its key apart", async () => {
      localStorage.setItem("prompt-library-theme", "dark");
      localStorage.setItem(THEME_COPY_KEY, "light");
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "system" } });

      const { result } = renderHook(() => useTheme());
      await waitFor(() => { expect(result.current.theme).toBe("dark"); });

      expect(((await chrome.storage.local.get("settings")).settings as Settings).theme).toBe("dark");
      expect(localStorage.getItem("prompt-library-theme")).toBeNull();
      expect(localStorage.getItem(THEME_COPY_KEY)).toBe("dark");
    });

    it("moves a theme an old release kept in localStorage over a stored value that is no theme, as over System", async () => {
      localStorage.setItem("prompt-library-theme", "dark");
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: null } });

      const { result } = renderHook(() => useTheme());
      await waitFor(() => { expect(result.current.theme).toBe("dark"); });

      expect(((await chrome.storage.local.get("settings")).settings as Settings).theme).toBe("dark");
      expect(localStorage.getItem("prompt-library-theme")).toBeNull();
    });

    it("leaves the copy alone when the read lands after the page has gone: another surface's newer copy stays", async () => {
      localStorage.setItem(THEME_COPY_KEY, "dark");
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "dark" } });
      const themeRead = pauseRead("settings");

      const { result, unmount } = renderHook(() => useTheme());
      // The read has taken Dark and is held; the provider unmounts (an error the ErrorBoundary catches),
      // and its storage listener goes with it
      await themeRead.reached;
      unmount();
      // Another surface stores Light, and its copy with it
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "light" } });
      localStorage.setItem(THEME_COPY_KEY, "light");

      await act(async () => {
        themeRead.resume();
        await settle();
      });

      expect(localStorage.getItem(THEME_COPY_KEY), "the copy the next opening starts from").toBe("light");
      // Nor did the page that has gone take the read's theme
      expect(result.current.theme).toBeNull();
    });

    it("keeps the copy as it was when the read of the stored theme fails: System then is no theme stored", async () => {
      mockMatchMedia.matches = false; // The system is light
      localStorage.setItem(THEME_COPY_KEY, "dark");
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "dark" } });
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => { /* keeps the expected error out of the output */ });
      vi.mocked(StorageManager.getInstance().getSettings).mockRejectedValueOnce(new Error("Storage read error"));

      const { result } = renderHook(() => useTheme());
      await waitFor(() => { expect(result.current.theme).toBe("system"); });
      await act(async () => {
        await settle();
      });

      // Writing System there would open the next page light over the Dark stored, until its read landed
      expect(localStorage.getItem(THEME_COPY_KEY)).toBe("dark");
      consoleErrorSpy.mockRestore();
    });

    it("keeps working when localStorage refuses the copy", async () => {
      vi.mocked(localStorage.setItem).mockImplementation(() => { throw new Error("QuotaExceededError"); });
      await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, theme: "dark" } });

      const { result } = renderHook(() => useTheme());
      await waitFor(() => { expect(result.current.theme).toBe("dark"); });

      expect(result.current.resolvedTheme).toBe("dark");
      await waitFor(() => { expect(document.documentElement.classList.contains("dark")).toBe(true); });
    });
  });
});
