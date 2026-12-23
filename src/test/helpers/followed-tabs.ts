import { act } from '@testing-library/react';
import { vi } from 'vitest';

type TabEvent = 'onActivated' | 'onUpdated';
type Listener = (...args: unknown[]) => void;

/** A tab as `chrome.tabs.query` gives it to an extension that holds the `tabs` permission */
export type FollowedTab = Partial<chrome.tabs.Tab> & { id: number };

/**
 * The tabs of the window a side panel is in, as Chrome gives and announces them: the active one answers
 * `chrome.tabs.query({ active: true, currentWindow: true })`, and `chrome.tabs.onActivated` and
 * `onUpdated` reach the listeners the code under test adds. Call it before the render; the next test's
 * mocks replace it (src/test/setup.ts), but for the two events, which `restore` puts back
 */
export const followedTabs = (first: FollowedTab | undefined) => {
  let active = first;
  const listeners: Record<TabEvent, Set<Listener>> = { onActivated: new Set(), onUpdated: new Set() };
  const before = { onActivated: chrome.tabs.onActivated, onUpdated: chrome.tabs.onUpdated };
  for (const event of ['onActivated', 'onUpdated'] as const) {
    Object.assign(chrome.tabs, {
      [event]: {
        addListener: (listener: Listener) => { listeners[event].add(listener); },
        removeListener: (listener: Listener) => { listeners[event].delete(listener); }
      }
    });
  }
  vi.mocked(chrome.tabs.query).mockImplementation((() => Promise.resolve(active ? [active] : [])) as never);

  const send = (event: TabEvent, ...args: unknown[]) => act(async () => {
    for (const listener of listeners[event]) {
      listener(...args);
    }
    await Promise.resolve();
  });

  return {
    /** The user switches to `tab` in the panel's window; or closes the active one, `tab` taking its place */
    switchTo: (tab: FollowedTab) => {
      active = tab;
      return send('onActivated', { tabId: tab.id, windowId: 1 });
    },
    /** `change` happens to the active tab: its address or its title */
    updateActive: (change: { url?: string; title?: string; status?: 'loading' | 'complete' }) => {
      active = { ...active, id: active?.id ?? 1, ...change };
      return send('onUpdated', active.id, change, { ...active, active: true });
    },
    /** An event of a tab that is not the panel's active one: `chrome.tabs.query` answers as before */
    sendOnly: send,
    /** How many listeners the code under test has on each event */
    listening: () => ({ onActivated: listeners.onActivated.size, onUpdated: listeners.onUpdated.size }),
    restore: () => { Object.assign(chrome.tabs, before); }
  };
};
