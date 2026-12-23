import { toError } from './error';
import * as Logger from './logger';

/**
 * Holds the pick this page asked for, on the tab it picks in: a port to the Element picker there, named by
 * the pick (`pickId` of START_ELEMENT_PICKER). Chrome closes it with the page, or with the extension, and
 * the picker then leaves the tab: nothing is left to take the element (My-Prompt-Manager-r8cr).
 *
 * The port goes from this page to the content script, not through the service worker, which Chrome stops
 * and starts as the pick goes on. The side panel closed can send no message (its `pagehide` runs, but the
 * message never arrives).
 *
 * It tells this page too that the page it picks in is gone, left or reloaded: that page's own message is
 * lost while the service worker is stopped. The picker closes the port itself as the pick ends, with a word
 * first, since the element picked, or the cancel, then comes from the service worker. Closed with none, the
 * pick has ended with its page: `onPageLeft` is called, and the service worker forgets the pick
 * (My-Prompt-Manager-34hd).
 */
export function holdPick(tabId: number, pickId: string, onPageLeft?: () => void): void {
  const hold = chrome.tabs.connect(tabId, { name: pickId, frameId: 0 });
  let toldByServiceWorker = false;
  hold.onMessage.addListener(() => { toldByServiceWorker = true; });
  hold.onDisconnect.addListener(() => {
    // A tab whose page was left meanwhile answers with an error, which Chrome logs unless it is read
    void chrome.runtime.lastError;
    if (toldByServiceWorker) {
      return;
    }
    onPageLeft?.();
    chrome.runtime.sendMessage({ type: 'STOP_ELEMENT_PICKER', data: { pickId } }).catch((error: unknown) => {
      Logger.warn('Could not forget the pick of a page left', { component: 'holdPick', error: toError(error).message });
    });
  });
}
