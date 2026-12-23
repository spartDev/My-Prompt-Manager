/**
 * My-Prompt-Manager-qsy6: Chrome refuses a click on the toolbar icon on the http page of a Custom site that
 * is on, granted over https alone. The side panel the click opens asks the service worker, one already open is
 * told by it, and it says how to give access. As drawn, and from a real click:
 * tests/e2e/content/toolbar-click-site-settings.spec.ts.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { TOAST_SETTINGS_KEY } from '../../hooks/useToast';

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
  /** The windows of the service worker whose refused click no side panel has said yet */
  let refused: Set<number>;

  beforeEach(() => {
    refused = new Set();
    const answers = vi.mocked(chrome.runtime.sendMessage).getMockImplementation() as ((message: unknown) => Promise<unknown>) | undefined;
    vi.mocked(chrome.runtime.sendMessage).mockImplementation((async (message: { type: string; data?: { windowId?: number } }) =>
      (message.type === 'TAKE_REFUSED_CLICK' ? { refused: refused.delete(message.data?.windowId as number) } : answers?.(message))) as never);
    Object.assign(chrome.windows, { getCurrent: vi.fn().mockResolvedValue({ id: WINDOW }) });
  });

  it('the side panel the click opens says how to give access, once', async () => {
    refused.add(WINDOW);

    await openApp('sidepanel');

    await expectNotice();
    expect(refused.size, 'taken').toBe(0);
  });

  it('so does a side panel already open', async () => {
    await openApp('sidepanel');
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();

    refused.add(WINDOW);
    act(() => {
      for (const [listener] of vi.mocked(chrome.runtime.onMessage.addListener).mock.calls) {
        listener({ type: 'ACTION_CLICK_REFUSED' }, {}, () => undefined);
      }
    });

    await expectNotice();
  });

  it('says nothing when no click of its window was refused', async () => {
    refused.add(WINDOW + 1);
    await openApp('sidepanel');

    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });

  it('says nothing with Notifications off, even when their switch is the last thing read', async () => {
    await chrome.storage.local.set({ [TOAST_SETTINGS_KEY]: { enabled: false } });
    refused.add(WINDOW);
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
    await waitFor(() => { expect(refused.size).toBe(0); });
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });

  it('the popup takes nothing: Chrome fires no click there', async () => {
    refused.add(WINDOW);

    await openApp('popup');

    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(refused.size).toBe(1);
  });
});
