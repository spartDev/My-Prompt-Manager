/**
 * Whether the extension this content script came from is gone: updated, reloaded, turned off or
 * removed. Chrome leaves the script running in the pages that were open, without its extension:
 * `chrome.runtime` and `chrome.storage` are undefined, and no change of the Site settings reaches it
 * any more. No event tells the script; that `chrome.runtime.id` is gone is the sign, and
 * reading it costs a property read (My-Prompt-Manager-j2vd).
 */
export const isOrphaned = (): boolean => chrome.runtime?.id === undefined;
