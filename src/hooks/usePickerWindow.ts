import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { getPlatformByHostname } from '../config/platforms';
import type { CustomSite, ElementFingerprint } from '../types';
import { Logger, toError } from '../utils';
import { holdPick } from '../utils/holdPick';

import { type BusyResult, useBusyButton } from './useBusyButton';
import { permissionRequestUnderWay, runPermissionRequest } from './usePermissionRequest';
import { useSitePermissions } from './useSitePermissions';

export interface PickerWindowState {
  isPickerWindow: boolean;
  originalTabId: number | null;
  originalUrl: string | null;
  originalHostname: string | null;
}

export interface PickerState {
  /**
   * From the press of Pick Element until the picker has started, or its start has failed and its
   * failure's hold has passed (useBusyButton): Chrome may be asked for the page's origin meanwhile, so
   * Add Site and Cancel wait (My-Prompt-Manager-nzbl). Not while the picker then picks on the page
   */
  startingPicker: boolean;
  /**
   * From the press of Pick Element until the picker sends the element of this pick, its start fails, or
   * the pick is cancelled on the page, its tab closes, or another pick replaces it there
   */
  pickingElement: boolean;
  pickerError: string | null;
  customSelector: string;
  elementFingerprint: ElementFingerprint | null;
  /**
   * The hostname of the page the element was picked on, as the picker's script there reads it; null
   * with no pick, or a pick that names no page. Add Site refuses a pick whose page is not the address's
   * site (My-Prompt-Manager-79c8)
   */
  pickedHostname: string | null;
}

export interface UsePickerWindowOptions {
  /**
   * The surface the hook is in: the side panel follows the active tab of its window. Not `interfaceMode`,
   * the "Open in" setting, which a side panel left open can change to the popup
   */
  context?: 'popup' | 'sidepanel';
  interfaceMode: 'popup' | 'sidepanel';
  siteConfigs: Record<string, unknown>;
  customSites: CustomSite[];
}

export interface UsePickerWindowReturn {
  pickerWindowState: PickerWindowState;
  pickerState: PickerState;
  currentTabState: {
    currentTabUrl: string | null;
    currentTabTitle: string | null;
    isCurrentSiteIntegrated: boolean;
    currentSiteHostname: string;
  };
  startElementPicker: () => Promise<void>;
  setCustomSelector: (selector: string) => void;
  setElementFingerprint: (fingerprint: ElementFingerprint | null) => void;
  resetPickerState: () => void;
}

// Built-in origins that always have permission (manifest declared)
const BUILT_IN_ORIGINS = [
  'https://claude.ai/',
  'https://chatgpt.com/',
  'https://www.perplexity.ai/',
  'https://chat.mistral.ai/',
];

/**
 * Pick Element's reason on a page `isOpenToExtensions` refuses (My-Prompt-Manager-ovxt). Its step
 * starts by closing My Prompt Manager, the one step that works in every mode: the side panel stays
 * open as the tab goes to the site, its form, used by that press, left as it was, so Pick Element
 * pressed again there picks on the site beside an address that is not the site's; the picker window
 * keeps starting on its original tab; the action popup closes on its own as the user leaves it. Opened
 * again on the site, each starts afresh there
 */
const PICKER_PAGE_OUT_OF_REACH =
  'Pick Element works on websites only: Chrome keeps extensions out of chrome:// pages, extension pages and the Chrome Web Store. Close My Prompt Manager, go to the site you want to add, then open My Prompt Manager there and try again.';

/** The hosts of the Chrome Web Store, its former address included (`extension_urls.cc` in Chromium) */
const WEB_STORE_HOSTS = ['chromewebstore.google.com', 'chrome.google.com'];

/**
 * Whether Chrome can grant this extension the page's origin, so the Element picker can run there.
 * - An http or https page alone: the manifest's optional_host_permissions name no other scheme, so
 *   Chrome's own pages (chrome://), extension pages (chrome-extension://, this extension's own
 *   included), files, about:, data: and view-source: pages are origins it cannot ask for. A PDF
 *   keeps its own address in the tab: an https one is asked for, a file: one refused as a file.
 *   Chromium refuses chrome:// and other extensions' pages to every extension too
 *   (`PermissionsData::IsRestrictedUrl`, extensions/common/permissions/permissions_data.cc).
 * - Not the Chrome Web Store: Chrome grants its origin, as any https one, then refuses every
 *   extension the page ("The extensions gallery cannot be scripted."): `IsScriptableURL` in
 *   chrome/common/extensions/chrome_extensions_client.cc refuses each host `IsWebstoreDomain`
 *   matches, a store host or one of its subdomains, a trailing dot ignored as GURL::DomainIs does.
 * A host an ExtensionSettings policy blocks is not known here: Chrome refuses it at the injection.
 */
const isOpenToExtensions = (url: URL): boolean => {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return false;
  }
  const host = url.hostname.replace(/\.$/, '');
  return !WEB_STORE_HOSTS.some((store) => host === store || host.endsWith(`.${store}`));
};

/** The host of a tab's address, null for no address or one that is not a URL */
const hostnameOf = (url: string | null): string | null => {
  if (!url) {
    return null;
  }
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
};

/**
 * Whether `title` is the tab's own address, which Chrome gives for a page that has no title: until it has
 * one, or for good ("localhost:3000/app/c/123?model=x"). Chrome drops its scheme and its "www." (but for a
 * domain that starts with it, www.com), and puts one shown with right-to-left letters between two invisible
 * marks, U+202A and U+202C. Read back as an address it is at the tab's host, whatever Chrome changed in the
 * rest to show it. The host alone is a page's own title ("Duck.ai") but when it is what Chrome gives: all
 * lowercase, for an address with nothing after the host (My-Prompt-Manager-uhbg)
 */
const isAddressAsTitle = (title: string, url: string): boolean => {
  const address = title.replace(/^\u202a|\u202c$/g, '');
  const shown = hostnameOf(`https://${address.replace(/^https?:\/\//, '')}`);
  const host = hostnameOf(url);
  if (shown === null || (shown !== host && shown !== host?.replace(/^www\./, ''))) {
    return false;
  }
  if (/[/?#]/.test(address)) {
    return true;
  }
  const { pathname, search, hash } = new URL(url);
  return address === address.toLowerCase() && pathname + search + hash === '/';
};

export function usePickerWindow({
  context = 'popup',
  interfaceMode,
  siteConfigs,
  customSites,
}: UsePickerWindowOptions): UsePickerWindowReturn {
  // Pick Element keeps the keyboard while the picker starts: the Loading State of
  // docs/DESIGN_GUIDELINES.md, busy at the press, a failure held RETRY_FAILURE_HOLD_MS from it
  // (useBusyButton, My-Prompt-Manager-hwzy). Started, it picks until the page sends the element
  const { busy: startingPicker, run: runPickerStart } = useBusyButton();
  const [pickingElement, setPickingElement] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [customSelector, setCustomSelector] = useState('');
  const [elementFingerprint, setElementFingerprint] = useState<ElementFingerprint | null>(null);
  const [pickedHostname, setPickedHostname] = useState<string | null>(null);
  const [currentTabUrl, setCurrentTabUrl] = useState<string | null>(null);
  const [currentTabTitle, setCurrentTabTitle] = useState<string | null>(null);
  // The name this page gives the pick it last asked the service worker for (START_ELEMENT_PICKER's
  // pickId), until the page sends the element, its start fails or the pick ends on its tab: the element
  // or the end of another pick, on another tab or on this one, is not this pick's (My-Prompt-Manager-nzbl)
  const pickId = useRef<string | null>(null);
  // How many times a form gave its pick up (endPick): a start reads it at its press, to tell whether its
  // own form still waits for it once Chrome has answered
  const givenUp = useRef(0);

  const { checkPermissionForOrigin, requestPermissionForOrigin } = useSitePermissions();

  // Check if we're in picker window mode - memoize since URL params don't change during component lifecycle
  const { isPickerWindow, originalTabId, originalUrl, originalHostname } = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const originalTabIdStr = params.get('originalTabId');
    return {
      isPickerWindow: params.get('picker') === 'true',
      originalTabId: originalTabIdStr ? parseInt(originalTabIdStr, 10) : null,
      originalUrl: params.get('originalUrl'),
      originalHostname: params.get('originalHostname'),
    };
  }, []);

  const pickerWindowState: PickerWindowState = {
    isPickerWindow,
    originalTabId,
    originalUrl,
    originalHostname,
  };

  // The pick `ended` has no picker left on its tab: this page picks no more, if that pick is its own
  const endedOnItsTab = useCallback((ended: string) => {
    if (ended === pickId.current) {
      pickId.current = null;
      setPickingElement(false);
    }
  }, []);

  // Element picker message handler: a single listener for the component's lifecycle, as endedOnItsTab never
  // changes and the state setters are stable references
  useEffect(() => {
    const handleMessage = (message: { type?: string; data?: unknown }) => {
      // The element picked, which the service worker sends every extension page, named by its pick: one
      // of another pick, a page's that replaced this one's on its tab say, is not this pick's
      // (My-Prompt-Manager-nzbl)
      if (message.type === 'ELEMENT_PICKER_RESULT') {
        const data = message.data as {
          fingerprint?: ElementFingerprint;
          selector?: string;
          elementType?: string;
          elementInfo?: Record<string, unknown>;
          hostname?: string;
          pickId?: unknown;
        } | undefined;

        if (data && pickId.current !== null && data.pickId === pickId.current) {
          setPickingElement(false);
          pickId.current = null;
          // No selector to name the element by, which the picker sends for none now: the pick has ended there,
          // with no element for the form
          if (!data.selector) {
            return;
          }
          setCustomSelector(data.selector);
          setElementFingerprint(data.fingerprint || null);
          setPickedHostname(typeof data.hostname === 'string' && data.hostname !== '' ? data.hostname : null);

          Logger.debug('Element picker result received', {
            component: 'usePickerWindow',
            hasFingerprint: !!data.fingerprint,
            selector: data.selector,
          });
        }
      }

      // The pick ended on its tab (Escape on its page, the page left, or the tab closed), which the
      // service worker tells every extension page by the pick's name: Pick Element is free again, with
      // no error, as the user chose to stop. The element picked before, if any, stays
      // (My-Prompt-Manager-nzbl)
      if (message.type === 'ELEMENT_PICKER_CANCELLED') {
        const ended = (message.data as { pickId?: unknown } | undefined)?.pickId;
        if (typeof ended === 'string') {
          endedOnItsTab(ended);
        }
      }
    };

    chrome.runtime.onMessage.addListener(handleMessage);
    return () => {
      chrome.runtime.onMessage.removeListener(handleMessage);
    };
  }, [endedOnItsTab]);

  // The form gives its pick up, closed (resetPickerState) or gone with Settings, left for another Section:
  // the pick under way, if any, ends with it, on the page too, and that one alone. Its picker stayed on the
  // page, and the element clicked was dropped with no word (My-Prompt-Manager-nzbl)
  const endPick = useCallback(() => {
    givenUp.current += 1;
    if (pickId.current !== null) {
      chrome.runtime.sendMessage({ type: 'STOP_ELEMENT_PICKER', data: { pickId: pickId.current } }).catch((error: unknown) => {
        Logger.warn('Could not end the pick its form gave up', { component: 'usePickerWindow', error: toError(error).message });
      });
      pickId.current = null;
    }
  }, []);
  useEffect(() => endPick, [endPick]);

  // The current tab, the active one of this page's window (not in the picker window, which is for its
  // original tab): its address and title, no title while its page has none, or neither on a page Chrome
  // keeps extensions out of, which no site can be added from (My-Prompt-Manager-fou2), and with no address
  // yet, its page not there. The side panel stays open as the user goes from tab to tab, so it reads the tab
  // again as another is activated, a tab closed among them, and as the active one's address or title changes;
  // `currentWindow` keeps it to its own window. Read afresh each time rather than from the event, and the last
  // read asked for wins, so an older answer never brings back a tab already left (My-Prompt-Manager-uhbg)
  useEffect(() => {
    if (isPickerWindow) {
      return undefined;
    }
    let reads = 0;
    const readCurrentTab = async () => {
      const read = ++reads;
      let url: string | null = null;
      let title: string | null = null;
      try {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true }) as (chrome.tabs.Tab | undefined)[];
        if (activeTab?.url && hostnameOf(activeTab.url) !== null && isOpenToExtensions(new URL(activeTab.url))) {
          url = activeTab.url;
          title = activeTab.title && !isAddressAsTitle(activeTab.title, url) ? activeTab.title : null;
        }
      } catch (error) {
        Logger.error('Failed to get current tab', toError(error));
      }
      if (read === reads) {
        setCurrentTabUrl(url);
        setCurrentTabTitle(title);
      }
    };
    void readCurrentTab();
    if (context !== 'sidepanel') {
      return undefined;
    }

    const handleActivated = () => { void readCurrentTab(); };
    const handleUpdated = (_tabId: number, change: { url?: string; title?: string }, tab: chrome.tabs.Tab) => {
      if (tab.active && (change.url !== undefined || change.title !== undefined)) {
        void readCurrentTab();
      }
    };
    chrome.tabs.onActivated.addListener(handleActivated);
    chrome.tabs.onUpdated.addListener(handleUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(handleActivated);
      chrome.tabs.onUpdated.removeListener(handleUpdated);
    };
  }, [isPickerWindow, context]);

  const currentTabHostname = hostnameOf(currentTabUrl);
  const currentSiteHostname = currentTabHostname ?? 'this website';
  // Read from the sites of this render, not kept from the last read of the tab: the current tab's own
  // custom site removed turns "Add a custom site" on in the commit that removes its row, so the keyboard
  // that row had lands there (My-Prompt-Manager-2pfa); a site added for the tab turns it off as its row comes
  const isCurrentSiteIntegrated = currentTabHostname !== null && (
    getPlatformByHostname(currentTabHostname) !== undefined
    || Object.keys(siteConfigs).includes(currentTabHostname)
    || customSites.some((site) => site.hostname === currentTabHostname)
  );

  const resetPickerState = useCallback(() => {
    setCustomSelector('');
    setElementFingerprint(null);
    setPickedHostname(null);
    setPickingElement(false);
    setPickerError(null);
    endPick();
  }, [endPick]);

  /**
   * The tab the picker is for, once Chrome lets the extension into its page: the original tab in picker
   * window mode, or the active tab otherwise, its origin asked of Chrome if it is not granted yet.
   * `outOfReach`: a page Chrome keeps extensions out of, for which Chrome is asked nothing; `givenUp`: the
   * form of this start went before Chrome was asked. It throws what the user is told of any other failure
   */
  const findGrantedTab = useCallback(async (givenUpBefore: number): Promise<number | 'outOfReach' | 'givenUp'> => {
    let targetTabId: number | null = null;
    let targetTab: chrome.tabs.Tab | undefined;

    if (isPickerWindow) {
      if (originalTabId) {
        targetTabId = originalTabId;
        try {
          targetTab = await chrome.tabs.get(originalTabId);
        } catch {
          throw new Error('Original tab is no longer available');
        }
      } else {
        throw new Error('No original tab ID found');
      }
    } else {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      targetTab = tabs[0] as chrome.tabs.Tab | undefined;
      targetTabId = targetTab?.id || null;

      if (!targetTabId || !targetTab?.url) {
        throw new Error('No active tab found');
      }
    }

    // Check if we need permission for this tab's URL
    if (targetTab.url) {
      const url = new URL(targetTab.url);

      // A page Chrome lets no extension into: asking for its origin fails, and saying "Permission
      // denied" blamed a refusal the user never made. Not the extension's failure, so not logged as one
      if (!isOpenToExtensions(url)) {
        Logger.info('Pick Element pressed on a page Chrome keeps extensions out of', { component: 'usePickerWindow', scheme: url.protocol });
        return 'outOfReach';
      }
      const origin = `${url.protocol}//${url.hostname}/*`;

      // Skip permission check for built-in origins declared in manifest
      const isBuiltInOrigin = BUILT_IN_ORIGINS.some((builtIn) => targetTab.url?.startsWith(builtIn));

      if (!isBuiltInOrigin) {
        const hasPermission = await checkPermissionForOrigin(origin);

        if (!hasPermission) {
          // Its form given up during that look: Chrome's prompt would open for no form, and the other
          // requests would wait for its answer
          if (givenUp.current !== givenUpBefore) {
            return 'givenUp';
          }
          const granted = await requestPermissionForOrigin(origin);

          if (!granted) {
            throw new Error('Permission denied. Please grant access to use the element picker on this site.');
          }
        }
      }
    }
    return targetTabId;
  }, [isPickerWindow, originalTabId, checkPermissionForOrigin, requestPermissionForOrigin]);

  /**
   * Starts the element picker in the tab it is for (findGrantedTab), with the appropriate message; a page
   * Chrome keeps extensions out of is refused with `PICKER_PAGE_OUT_OF_REACH`. In popup mode, opens a
   * dedicated picker window and closes the popup.
   * It is this page's request for a site's permission (runPermissionRequest) from its press until Chrome
   * lets the extension into the page, and no longer: the page then has its own time to answer, up to 15 s
   * for one held by a dialog (PICKER_PAGE_WAIT_MS of the service worker), which no other control waits for.
   */
  const startThePicker = useCallback(async (): Promise<BusyResult> => {
    setPickingElement(true);
    setPickerError(null);
    pickId.current = null;
    const givenUpBefore = givenUp.current;

    try {
      const targetTabId = await runPermissionRequest(() => findGrantedTab(givenUpBefore));
      if (targetTabId === 'outOfReach') {
        return () => {
          setPickerError(PICKER_PAGE_OUT_OF_REACH);
          setPickingElement(false);
        };
      }

      // Its form given up meanwhile: no form is left to take the element, and the action popup opens no
      // picker window for it, nor closes
      if (targetTabId === 'givenUp' || givenUp.current !== givenUpBefore) {
        return undefined;
      }

      // Now that permission is handled, start the element picker. Its pick named first, by this page: the
      // picker can be cancelled on the page before the service worker has answered this start
      if (isPickerWindow || interfaceMode === 'sidepanel') {
        const ownPick = crypto.randomUUID();
        pickId.current = ownPick;
        const response = (await chrome.runtime.sendMessage({
          type: 'START_ELEMENT_PICKER',
          data: { tabId: targetTabId, pickId: ownPick },
        })) as unknown as { success?: boolean; error?: string } | undefined;

        if (!response?.success) {
          throw new Error(response?.error || 'Failed to start element picker');
        }
        // Held from now on, unless it has ended already: this page closed, its picker leaves the tab, and
        // the tab's page left, this page picks no more
        if (pickId.current === ownPick) {
          holdPick(targetTabId, ownPick, () => { endedOnItsTab(ownPick); });
        }
      } else {
        // Named too, for the service worker to open no window once its form is given up (endPick)
        pickId.current = crypto.randomUUID();
        const response = (await chrome.runtime.sendMessage({
          type: 'OPEN_PICKER_WINDOW',
          data: { tabId: targetTabId, pickId: pickId.current },
        })) as unknown as { success?: boolean; error?: string } | undefined;

        // Whatever the answer, the popup stays: the user has gone on in it
        if (givenUp.current !== givenUpBefore) {
          return undefined;
        }
        pickId.current = null;
        if (response?.success) {
          window.close();
        } else {
          throw new Error(response?.error || 'Failed to open picker window');
        }
      }

      // Started: it picks until the page sends the element (ELEMENT_PICKER_RESULT)
      return undefined;
    } catch (error) {
      pickId.current = null;
      Logger.error('Failed to start element picker', toError(error));
      const errorMessage = error instanceof Error ? error.message : 'Failed to start element picker';
      return () => {
        setPickerError(errorMessage);
        setPickingElement(false);
      };
    }
  }, [isPickerWindow, interfaceMode, findGrantedTab, endedOnItsTab]);

  /**
   * Initiates the element picker to select a DOM element for custom positioning (startThePicker).
   * Busy from the press (useBusyButton): a press while it starts does nothing, and a failure shows no
   * sooner than RETRY_FAILURE_HOLD_MS after it. Each start clears the error first, so each failure is a
   * new alert (My-Prompt-Manager-b5qn).
   * It starts nothing while another control asks Chrome for a site's permission, and the others ask
   * nothing while it does (startThePicker, My-Prompt-Manager-nzbl).
   */
  const startElementPicker = useCallback(async (): Promise<void> => {
    if (permissionRequestUnderWay()) {
      return;
    }
    await runPickerStart(startThePicker);
  }, [runPickerStart, startThePicker]);

  return {
    pickerWindowState,
    pickerState: {
      startingPicker,
      pickingElement: startingPicker || pickingElement,
      pickerError,
      customSelector,
      elementFingerprint,
      pickedHostname,
    },
    currentTabState: {
      currentTabUrl,
      currentTabTitle,
      isCurrentSiteIntegrated,
      currentSiteHostname,
    },
    startElementPicker,
    setCustomSelector,
    setElementFingerprint,
    resetPickerState,
  };
}
