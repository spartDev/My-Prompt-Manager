import { useCallback } from 'react';

import { originsTakenBack, readLostSiteAccess } from '../services/hostGrants';
import { Logger, toError } from '../utils';
import { hostnameOriginPatterns, originPatternOf } from '../utils/originPattern';
import { showsAPageThatStays } from '../utils/pageOfTab';

export interface UseSitePermissionsReturn {
  /** Every scheme of a hostname, as a configuration code names it (see `hostnameOriginPatterns`) */
  requestSitePermission: (hostname: string) => Promise<boolean>;
  requestPermissionForOrigin: (origin: string) => Promise<boolean>;
  /**
   * Asks Chrome for the origin of each open tab of `hostname` that is not granted yet, and for
   * nothing when there is none; once granted, the service worker adds the content script to those
   * tabs. For a Custom site granted https only, used over http (My-Prompt-Manager-v3hk). What the user
   * took back of the site in Chrome comes in the same request, as the site's row would still say it is off
   * (My-Prompt-Manager-tr4z)
   */
  requestOpenTabOrigins: (hostname: string) => Promise<boolean>;
  /**
   * Asks Chrome again for the access to a Custom site the user took back there (`readLostSiteAccess`);
   * true, with nothing asked, when none is missing by now. Rejects when Chrome cannot be read or asked
   */
  requestLostSiteAccess: (hostname: string) => Promise<boolean>;
  /**
   * Has the service worker add the content script to the open tabs of a site just added, imported or
   * turned on, so its Prompts button comes with no reload. For a site added: REQUEST_PERMISSION comes before the
   * save, when the site is not on yet and its tabs get nothing. Never rejects: a tab left without
   * the script gets it on its next load
   */
  injectIntoOpenTabs: (hostname: string) => Promise<void>;
  checkPermission: (url: string) => Promise<boolean>;
  checkPermissionForOrigin: (origin: string) => Promise<boolean>;
}

export { hostnameOriginPatterns, originPatternOf };

/** Asks Chrome for these origins, in the user's click; false when the user refuses. Rejects when Chrome refuses the request itself */
async function askChrome(origins: string[]): Promise<boolean> {
  if (!(await chrome.permissions.request({ origins }))) {
    return false;
  }

  // Granted: the service worker adds the content script to the open tabs of the origins whose site is
  // on, however late Chrome's answer came (My-Prompt-Manager-uyew). It answers at once, no tab holding
  // the caller's save, and a failure there does not take the grant back
  try {
    await chrome.runtime.sendMessage({
      type: 'REQUEST_PERMISSION',
      data: { origins },
    });
  } catch (error) {
    Logger.warn('The service worker did not take the permission granted', { component: 'useSitePermissions', error: toError(error).message, origins });
  }
  return true;
}

export function useSitePermissions(): UseSitePermissionsReturn {
  const checkPermissionForOrigin = useCallback(async (origin: string): Promise<boolean> => {
    try {
      return await chrome.permissions.contains({ origins: [origin] });
    } catch (error) {
      Logger.error('Failed to check permission', toError(error));
      return false;
    }
  }, []);

  const checkPermission = useCallback(
    async (url: string): Promise<boolean> => {
      try {
        return await checkPermissionForOrigin(originPatternOf(new URL(url)));
      } catch (error) {
        Logger.error('Failed to parse URL for permission check', toError(error));
        return false;
      }
    },
    [checkPermissionForOrigin]
  );

  const requestPermissionForOrigins = useCallback(async (origins: string[]): Promise<boolean> => {
    try {
      return await askChrome(origins);
    } catch (error) {
      Logger.error('Failed to request permission', toError(error));
      return false;
    }
  }, []);

  const requestPermissionForOrigin = useCallback(
    (origin: string): Promise<boolean> => requestPermissionForOrigins([origin]),
    [requestPermissionForOrigins]
  );

  const requestSitePermission = useCallback(
    (hostname: string): Promise<boolean> => requestPermissionForOrigins(hostnameOriginPatterns(hostname)),
    [requestPermissionForOrigins]
  );

  const requestOpenTabOrigins = useCallback(
    async (hostname: string): Promise<boolean> => {
      try {
        const tabs = await chrome.tabs.query({ url: `*://${hostname}/*` });
        const origins = new Set(tabs.flatMap((tab) => {
          try {
            return tab.url ? [originPatternOf(new URL(tab.url))] : [];
          } catch {
            return [];
          }
        }));
        const missing = (await Promise.all([...origins].map(async (origin) => ((await checkPermissionForOrigin(origin)) ? [] : [origin])))).flat();

        if (missing.length === 0) {
          return false;
        }
        const takenBack = await originsTakenBack(hostname).catch(() => []);
        return await requestPermissionForOrigins([...new Set([...missing, ...takenBack])]);
      } catch (error) {
        Logger.error('Failed to request the permission of open tabs', toError(error));
        return false;
      }
    },
    [checkPermissionForOrigin, requestPermissionForOrigins]
  );

  const requestLostSiteAccess = useCallback(async (hostname: string): Promise<boolean> => {
    const lost = await readLostSiteAccess(hostname);
    return lost === null || askChrome(lost.origins);
  }, []);

  const injectIntoOpenTabs = useCallback(async (hostname: string): Promise<void> => {
    try {
      // A tab that leaves for another page gets the script from the service worker on that page
      const tabs = await chrome.tabs.query({ url: `*://${hostname}/*` });
      await Promise.allSettled(
        tabs
          .filter((tab): tab is chrome.tabs.Tab & { id: number } => tab.id !== undefined && showsAPageThatStays(tab))
          .map((tab) => chrome.runtime.sendMessage({ type: 'REQUEST_INJECTION', data: { tabId: tab.id } }))
      );
    } catch (error) {
      Logger.warn('Could not add the content script to the open tabs of a site', { component: 'useSitePermissions', error: toError(error).message, hostname });
    }
  }, []);

  return {
    requestSitePermission,
    requestPermissionForOrigin,
    requestOpenTabOrigins,
    requestLostSiteAccess,
    injectIntoOpenTabs,
    checkPermission,
    checkPermissionForOrigin,
  };
}
