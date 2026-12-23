/**
 * Each page's entry, the popup's, the side panel's and Analytics', puts the theme's class on <html> as the
 * copy of the last theme says before it calls createRoot (applyThemeCopy, My-Prompt-Manager-q813): the
 * frames Chrome draws between the bundle's first statement and React's first commit are in that theme.
 * createRoot is mocked, and notes the class at the moment the entry calls it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { THEME_COPY_KEY } from '../hooks/useTheme';

const { darkAtCreateRoot, createRoot } = vi.hoisted(() => {
  const darkAtCreateRoot: boolean[] = [];
  const createRoot = vi.fn(() => {
    darkAtCreateRoot.push(document.documentElement.classList.contains('dark'));
    return { render: vi.fn(), unmount: vi.fn() };
  });
  return { darkAtCreateRoot, createRoot };
});

vi.mock('react-dom/client', () => ({ createRoot, default: { createRoot } }));
// Nothing is rendered: the pages' own modules need not load
vi.mock('../App', () => ({ default: () => null }));
vi.mock('../components/analytics', () => ({ AnalyticsDashboard: () => null }));

const ENTRIES = {
  popup: () => import('../popup'),
  sidepanel: () => import('../sidepanel'),
  analytics: () => import('../analytics')
} as const;

const setSystem = (system: 'light' | 'dark') => {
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

describe("Each entry puts the copy's theme on <html> before createRoot (My-Prompt-Manager-q813)", () => {
  beforeEach(() => {
    // Each import runs the entry afresh
    vi.resetModules();
    darkAtCreateRoot.length = 0;
    createRoot.mockClear();
    document.body.innerHTML = '<div id="root"></div>';
    document.documentElement.className = '';
    localStorage.clear();
  });

  it.each(Object.keys(ENTRIES) as (keyof typeof ENTRIES)[])('%s: a Dark copy on a light system, dark from the first', async (entry) => {
    setSystem('light');
    localStorage.setItem(THEME_COPY_KEY, 'dark');

    await ENTRIES[entry]();

    expect(createRoot).toHaveBeenCalledTimes(1);
    expect(createRoot).toHaveBeenCalledWith(document.getElementById('root'));
    expect(darkAtCreateRoot).toEqual([true]);
  });

  it.each(Object.keys(ENTRIES) as (keyof typeof ENTRIES)[])('%s: a Light copy on a dark system, light from the first', async (entry) => {
    setSystem('dark');
    localStorage.setItem(THEME_COPY_KEY, 'light');
    // As a page the system's theme was put on would have it
    document.documentElement.classList.add('dark');

    await ENTRIES[entry]();

    expect(darkAtCreateRoot).toEqual([false]);
  });
});
