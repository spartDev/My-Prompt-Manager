import { describe, expect, it, vi } from 'vitest';

import { holdPick } from '../holdPick';

/** Closes the port `holdPick` opened, with no word of the picker's: the page it picks in is gone */
const pageLeft = () => {
  const port = vi.mocked(chrome.tabs.connect).mock.results.at(-1)?.value as chrome.runtime.Port;
  for (const [listener] of vi.mocked(port.onDisconnect.addListener).mock.calls) { listener(port); }
};

describe('holdPick: the page it picks in is gone (My-Prompt-Manager-34hd)', () => {
  it('asks the service worker to forget the pick, and that one alone, for a page that shows no "Picking..." too ("Place the icon")', () => {
    holdPick(7, 'icon-pick');

    pageLeft();

    expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({ type: 'STOP_ELEMENT_PICKER', data: { pickId: 'icon-pick' } });
  });

  it('leaves no rejection unhandled when the service worker cannot be asked, and still tells its page', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(() => Promise.reject(new Error('Could not establish connection.')));
    const onPageLeft = vi.fn();
    holdPick(7, 'panel-pick', onPageLeft);

    pageLeft();
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledOnce(); });

    expect(onPageLeft).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
