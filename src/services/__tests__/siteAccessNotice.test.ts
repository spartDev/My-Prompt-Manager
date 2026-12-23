import { beforeEach, describe, expect, it, vi } from 'vitest';

import { onSiteAccessNotice, takeSiteAccessNotice, tellSidePanelsOfRefusedClick } from '../siteAccessNotice';

const THIS_WINDOW = 7;

describe('siteAccessNotice: a click Chrome refused, said by the side panel of its window', () => {
  const sendMessage = vi.mocked(chrome.runtime.sendMessage) as unknown as ReturnType<typeof vi.fn>;

  beforeEach(() => {
    Object.assign(chrome.windows, { getCurrent: vi.fn().mockResolvedValue({ id: THIS_WINDOW }) });
  });

  it('the service worker tells the side panels no more than that a click was refused, and expects none to be open', async () => {
    sendMessage.mockRejectedValue(new Error('Could not establish connection. Receiving end does not exist.'));

    await expect(tellSidePanelsOfRefusedClick()).resolves.toBeUndefined();

    expect(sendMessage.mock.calls).toEqual([[{ type: 'ACTION_CLICK_REFUSED' }]]);
  });

  it.each([
    [{ refused: true }, true],
    [{ refused: false }, false],
    [undefined, false]
  ])('the side panel asks for its own window: answered %o, a click to say is %s', async (answer, expected) => {
    sendMessage.mockResolvedValue(answer);

    expect(await takeSiteAccessNotice()).toBe(expected);

    expect(sendMessage.mock.calls).toEqual([[{ type: 'TAKE_REFUSED_CLICK', data: { windowId: THIS_WINDOW } }]]);
  });

  it('calls back when a click is refused, for no other message, and no more once stopped', () => {
    const listener = vi.fn();
    const stop = onSiteAccessNotice(listener);
    const handler = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls.at(-1)?.[0] as (message: unknown) => unknown;

    // No answer promised: another listener of the page may give its own
    expect(handler({ type: 'ACTION_CLICK_REFUSED' })).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(1);

    handler({ type: 'ELEMENT_PICKER_RESULT' });
    handler(undefined);
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
    expect(chrome.runtime.onMessage.removeListener).toHaveBeenCalledWith(handler);
  });
});
