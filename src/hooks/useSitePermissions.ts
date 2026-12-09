import { useCallback } from 'react';

import { Logger, toError } from '../utils';

export interface UseSitePermissionsReturn {
  /** Every scheme of a hostname, as a configuration code names it (see `hostnameOriginPatterns`) */
  requestSitePermission: (hostname: string) => Promise<boolean>;
  requestPermissionForOrigin: (origin: string) => Promise<boolean>;
  /**
   * Asks Chrome for the origin of each open tab of `hostname` that is not granted yet, and for
   * nothing when there is none; once granted, has those tabs injected. For a Custom site granted
   * https only, used over http (My-Prompt-Manager-v3hk)
   */
  requestOpenTabOrigins: (hostname: string) => Promise<boolean>;
  checkPermission: (url: string) => Promise<boolean>;
  checkPermissionForOrigin: (origin: string) => Promise<boolean>;
}

/**
 * The host permission an address needs: its own scheme and hostname, every port and path.
 * http://localhost:3000/chat needs http://localhost/*, https://example.com needs https://example.com/*.
 *
 * Never the port: the service worker checks a Custom site's permission by hostname
 * (`hasPermissionForHostname` in src/background/background.ts), which asks for http://<host>/*, that
 * is every port, and a grant of http://<host>:3000/* alone does not contain it, so the page would get
 * no Prompts button. A Custom site is stored by hostname and applies to every port of it.
 */
export const originPatternOf = (url: URL): string => `${url.protocol}//${url.hostname}/*`;

/**
 * The host permissions of a hostname with no address: https and http, asked in one request. A
 * configuration code names a hostname and no scheme, and Chrome's prompt names the host alone, the
 * same for one scheme or both. Asking for https alone left a site served over http without its
 * Prompts button (My-Prompt-Manager-v3hk).
 */
export const hostnameOriginPatterns = (hostname: string): string[] => [`https://${hostname}/*`, `http://${hostname}/*`];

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
      if (!(await chrome.permissions.request({ origins }))) {
        return false;
      }
    } catch (error) {
      Logger.error('Failed to request permission', toError(error));
      return false;
    }

    // Granted: a failure of the service worker's own follow-up does not take the grant back
    try {
      await chrome.runtime.sendMessage({
        type: 'REQUEST_PERMISSION',
        data: { origins },
      });
    } catch (error) {
      Logger.warn('The service worker did not take the permission granted', { component: 'useSitePermissions', error: toError(error).message, origins });
    }
    return true;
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
        const openTabs = (await chrome.tabs.query({ url: `*://${hostname}/*` })).flatMap((tab) => {
          try {
            return tab.url ? [{ id: tab.id, origin: originPatternOf(new URL(tab.url)) }] : [];
          } catch {
            return [];
          }
        });
        const origins = [...new Set(openTabs.map((tab) => tab.origin))];
        const missing = (await Promise.all(origins.map(async (origin) => ((await checkPermissionForOrigin(origin)) ? [] : [origin])))).flat();

        if (missing.length === 0 || !(await requestPermissionForOrigins(missing))) {
          return false;
        }

        // The service worker injects after REQUEST_PERMISSION only once its own chrome.permissions.request
        // passes, which needs the click's user activation: 5 s, often gone by the time a person answers
        // Chrome's prompt. An injection asked for a tab needs none (forceInjectContentScript)
        await Promise.allSettled(
          openTabs
            .filter((tab): tab is { id: number; origin: string } => tab.id !== undefined && missing.includes(tab.origin))
            .map((tab) => chrome.runtime.sendMessage({ type: 'REQUEST_INJECTION', data: { tabId: tab.id } }))
        );
        return true;
      } catch (error) {
        Logger.error('Failed to request the permission of open tabs', toError(error));
        return false;
      }
    },
    [checkPermissionForOrigin, requestPermissionForOrigins]
  );

  return {
    requestSitePermission,
    requestPermissionForOrigin,
    requestOpenTabOrigins,
    checkPermission,
    checkPermissionForOrigin,
  };
}
