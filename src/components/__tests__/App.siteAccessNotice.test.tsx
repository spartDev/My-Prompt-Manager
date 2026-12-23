/**
 * My-Prompt-Manager-qsy6: Chrome refuses a click on the toolbar icon on the http page of a Custom site that
 * is on, granted over https alone. The service worker, which refuses it, leaves word for the side panel the
 * click opens, which says how to give access. As drawn, and from a real click:
 * tests/e2e/content/toolbar-click-site-settings.spec.ts.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { TOAST_SETTINGS_KEY } from '../../hooks/useToast';
import { noteActionClick } from '../../services/siteAccessNotice';

type ChangeListener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void;

const WINDOW = 7;

/** The Library shown, and every read made as the app opens landed */
const openApp = async (context: 'popup' | 'sidepanel'): Promise<void> => {
  render(<App context={context} />);
  await screen.findByRole('tab', { name: 'Library' });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
};

const expectNotice = async (): Promise<void> => {
  const notice = await screen.findByRole('alert');
  expect(notice).toHaveTextContent('No access to this site over http');
  expect(notice).toHaveTextContent('Turn it off and on in Settings');
};

describe('App: a click on the toolbar icon refused on an http page', () => {
  beforeEach(() => {
    Object.assign(chrome.windows, { getCurrent: vi.fn().mockResolvedValue({ id: WINDOW }) });
  });

  it('the side panel the click opens says how to give access, once', async () => {
    await noteActionClick(WINDOW, true);

    await openApp('sidepanel');

    await expectNotice();
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  it('so does a side panel already open', async () => {
    const listeners: ChangeListener[] = [];
    vi.mocked(chrome.storage.onChanged.addListener).mockImplementation((listener) => { listeners.push(listener as ChangeListener); });
    await openApp('sidepanel');
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();

    await noteActionClick(WINDOW, true);
    act(() => {
      for (const listener of listeners) {
        listener({ [`siteAccessRefused:${String(WINDOW)}`]: { newValue: true } }, 'session');
      }
    });

    await expectNotice();
  });

  it('says nothing when no click was refused', async () => {
    await openApp('sidepanel');

    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });

  it('says nothing with Notifications off, even when their switch is the last thing read', async () => {
    await chrome.storage.local.set({ [TOAST_SETTINGS_KEY]: { enabled: false } });
    await noteActionClick(WINDOW, true);
    let readSwitch = (): void => undefined;
    const held = new Promise<void>((resolve) => { readSwitch = resolve; });
    const read = vi.mocked(chrome.storage.local.get).getMockImplementation() as (keys?: unknown) => Promise<Record<string, unknown>>;
    vi.mocked(chrome.storage.local.get).mockImplementation((async (keys?: unknown) => {
      if (keys === TOAST_SETTINGS_KEY) {
        await held;
      }
      return read(keys);
    }) as never);

    await openApp('sidepanel');
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();

    readSwitch();
    await waitFor(async () => { expect(await chrome.storage.session.get(null)).toEqual({}); });
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });

  it('the popup takes nothing: Chrome fires no click there', async () => {
    await noteActionClick(WINDOW, true);

    await openApp('popup');

    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(await chrome.storage.session.get(null)).not.toEqual({});
  });
});
