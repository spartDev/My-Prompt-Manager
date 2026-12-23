/**
 * A click on the toolbar icon that Chrome refused on the http page of a Custom site that is on: the site
 * was granted over https alone (My-Prompt-Manager-v3hk). The service worker, which refuses the click, shows
 * nothing itself: the side panel the click opens, or finds open, says how to give access. The service worker
 * holds in memory the windows it happened in until then, and nothing is stored. No address is sent, only
 * that a click of that window was refused.
 */

const REFUSED_CLICK_MESSAGE = 'ACTION_CLICK_REFUSED';

/** From the service worker: a click was refused so. Each side panel open then asks whether it was in its window */
export async function tellSidePanelsOfRefusedClick(): Promise<void> {
  // Rejects while no page of the extension is open: the side panel the click opens asks once it is drawn
  await chrome.runtime.sendMessage({ type: REFUSED_CLICK_MESSAGE }).catch(() => undefined);
}

/** Whether a click of this window was refused so and not said yet; the service worker gives it once */
export async function takeSiteAccessNotice(): Promise<boolean> {
  const { id } = await chrome.windows.getCurrent();
  const answer = (await chrome.runtime.sendMessage({ type: 'TAKE_REFUSED_CLICK', data: { windowId: id } })) as { refused?: boolean } | undefined;
  return answer?.refused === true;
}

/** Calls back when a click is refused so, in any window, while the side panel is open. Returns the unsubscribe */
export function onSiteAccessNotice(listener: () => void): () => void {
  const handler = (message: unknown): void => {
    if ((message as { type?: unknown } | null)?.type === REFUSED_CLICK_MESSAGE) {
      listener();
    }
  };
  chrome.runtime.onMessage.addListener(handler);
  return () => { chrome.runtime.onMessage.removeListener(handler); };
}
