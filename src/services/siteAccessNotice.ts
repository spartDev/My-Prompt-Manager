/**
 * A click on the toolbar icon that Chrome refused on the http page of a Custom site that is on: the site
 * was granted over https alone (My-Prompt-Manager-v3hk). The service worker, which refuses the click, shows
 * nothing itself: it leaves word for the side panel the click opens, or finds open, which says how to give
 * access. No address is kept, only that a click of that window was refused.
 */

/** Under a key of its own window: the side panel of another window does not take it */
const REFUSED_CLICK_PREFIX = 'siteAccessRefused:';
const refusedClickKey = (windowId: number): string => `${REFUSED_CLICK_PREFIX}${String(windowId)}`;

/**
 * What the last click of a window came to: refused so, or not. One not refused takes back what an earlier
 * click left and no side panel took, which would be said of another page.
 */
export async function noteActionClick(windowId: number, refused: boolean): Promise<void> {
  const key = refusedClickKey(windowId);
  await (refused ? chrome.storage.session.set({ [key]: true }) : chrome.storage.session.remove(key));
}

/** Whether a click of this window was refused so and not said yet; it is taken once */
export async function takeSiteAccessNotice(): Promise<boolean> {
  const session = (chrome.storage as Partial<typeof chrome.storage>).session;
  if (!session) {
    return false;
  }
  const { id } = await chrome.windows.getCurrent();
  if (id === undefined) {
    return false;
  }
  const key = refusedClickKey(id);
  if ((await session.get(key))[key] !== true) {
    return false;
  }
  await session.remove(key);
  return true;
}

/** Calls back when a click is refused so, in any window, while the side panel is open. Returns the unsubscribe */
export function onSiteAccessNotice(listener: () => void): () => void {
  const handler = (changes: Record<string, chrome.storage.StorageChange>, areaName: string): void => {
    if (areaName === 'session' && Object.entries(changes).some(([key, change]) => key.startsWith(REFUSED_CLICK_PREFIX) && change.newValue !== undefined)) {
      listener();
    }
  };
  chrome.storage.onChanged.addListener(handler);
  return () => { chrome.storage.onChanged.removeListener(handler); };
}
