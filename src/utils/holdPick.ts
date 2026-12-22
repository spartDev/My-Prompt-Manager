/**
 * Holds the pick this page asked for, on the tab it picks in: a port to the Element picker there, named by
 * the pick (`pickId` of START_ELEMENT_PICKER). Chrome closes it with the page, or with the extension, and
 * the picker then leaves the tab: nothing is left to take the element (My-Prompt-Manager-r8cr).
 *
 * The port goes from this page to the content script, not through the service worker, which Chrome stops
 * and starts as the pick goes on. The page has nothing to do as the port closes: the side panel closed can
 * send no message (its `pagehide` runs, but the message never arrives), and the picker closes it itself as
 * the pick ends.
 */
export function holdPick(tabId: number, pickId: string): void {
  const hold = chrome.tabs.connect(tabId, { name: pickId, frameId: 0 });
  // A tab whose page was left meanwhile answers with an error, which Chrome logs unless it is read
  hold.onDisconnect.addListener(() => { void chrome.runtime.lastError; });
}
