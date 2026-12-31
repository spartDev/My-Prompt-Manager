/**
 * Whether a tab shows a page that stays, one the content script can be added to.
 *
 * `status` alone does not say it. Chrome gives a tab `loading` again whenever its page loads something
 * after its load event, a frame it adds for one, and says nothing as that starts or ends: no
 * chrome.tabs.onUpdated event. A page refused for it would never be tried again. A tab that leaves for
 * another page has the address it goes to in `pendingUrl` as well, until that page is there; the page
 * before it takes no script, and chrome.tabs.onUpdated tells of the next one. Chrome sets no
 * `pendingUrl` for a frame (both seen on Chromium 158). A tab discarded by Memory Saver is `unloaded`.
 */
export const showsAPageThatStays = ({ status, pendingUrl }: Pick<chrome.tabs.Tab, 'status' | 'pendingUrl'>): boolean =>
  status !== 'unloaded' && !(status === 'loading' && pendingUrl);
