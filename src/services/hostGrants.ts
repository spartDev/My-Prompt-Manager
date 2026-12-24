/**
 * The grants of the hosts to grant: the hosts of the Platforms that the manifest does not list
 * (copilot.com for Copilot, copilot.cloud.microsoft for M365 Copilot: `hostsToGrant` of
 * src/config/platforms.ts). The user grants each from the Site settings, through the optional host
 * permission (`optional_host_permissions` of manifest.json). Owner decision of 2026-12-07, tickets
 * My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b: nothing is added to the manifest's
 * `host_permissions` or content scripts, so an update disables no one.
 *
 * Chrome holds each grant and nothing is stored: the user may grant or revoke a host from Settings,
 * from chrome://extensions or from Chrome's site access menu, so every surface reads Chrome again on
 * `chrome.permissions.onAdded` and `onRemoved` (`onHostGrantsChanged`).
 *
 * The service worker follows the grants itself (src/background/background.ts): once a host is
 * granted, it gives the content script to its open tabs and to every page loaded there after; once
 * the grant is revoked, it tells the content script of those tabs to stop (`HostGrantChangedMessage`),
 * closes the Element picker open there and injects nothing more there. A surface that grants or revokes
 * sends it no message. It follows the grant of a Custom site in the same way (My-Prompt-Manager-1k9a),
 * each page by its own origin (`isPageGranted`), and Settings says in the site's row what the user took back
 * in Chrome (`readLostSiteAccess`, My-Prompt-Manager-tr4z).
 *
 * The extension works at a host to grant when Chrome holds its grant and the Site settings say so
 * (`isHostnameEnabled` of src/services/siteSettings.ts).
 *
 * No React and no `StorageManager`. The content script imports types only from this module: a value
 * imported from it would put a chunk in the content script that `web_accessible_resources` does not list.
 */

import { allHostsToGrant, isHostToGrant } from '../config/platforms';
import { hostnameOriginPatterns, originPatternOf } from '../utils/originPattern';

/** By host to grant, whether Chrome holds its grant */
export type HostGrants = Record<string, boolean>;

/**
 * Sent by the service worker to the content script of each open tab at a host the manifest does not list
 * (a host to grant, a Custom site) when Chrome adds or removes a permission: whether Chrome holds the
 * grant of the tab's page now. `granted: false`:
 * the content script stops, as when the Site settings turn its site off, and starts nothing until
 * `granted: true`, whatever the Site settings say meanwhile. `granted: true`: it starts again if the
 * Site settings have its site on, and changes nothing if it runs already. Sent after every change of
 * permissions, so the same value may come again. A message goes to a tab, which may show another page by
 * then: a page leaves one about another origin than its own.
 */
export interface HostGrantChangedMessage {
  type: 'HOST_GRANT_CHANGED';
  /** The origin `granted` is about, as `location.origin` gives it: scheme, host and port, no path */
  origin: string;
  granted: boolean;
}

/**
 * Sent by the content script to the service worker as it starts at a host the manifest does not list,
 * after it listens for `HostGrantChangedMessage`: a revoke that came between its injection and its
 * listener reached no one. Answered with `HostGrantAnswer`, for the page of the tab that sent it, never
 * one the message names.
 */
export interface HostGrantQuestion {
  type: 'GET_HOST_GRANT';
}

/**
 * Whether Chrome holds the host permission of the asking tab's page. No `granted` when the service
 * worker could not tell: the content script then keeps the state it has. A `HostGrantChangedMessage`
 * that arrives after the question was sent is newer than the answer: the answer then changes nothing.
 */
export type HostGrantAnswer = { granted: boolean } | { error: string };

/** The origin a grant asks Chrome for: the host over https, every path */
export function grantOrigin(hostname: string): string {
  return `https://${hostname}/*`;
}

/** Whether Chrome holds the grant of a host: its own origin, or a wider one the user allowed (every site) */
export function isHostGranted(hostname: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [grantOrigin(hostname)] });
}

/**
 * Whether Chrome granted the page's own origin, scheme included, on every port: a grant of
 * https://<host>/* lets no script into http://<host>/ (My-Prompt-Manager-qsy6). Rejects when Chrome
 * cannot be read
 */
export function isPageGranted(url: URL): Promise<boolean> {
  return chrome.permissions.contains({ origins: [originPatternOf(url)] });
}

/**
 * Whether Chrome holds the grant of each host to grant, read now. Rejects when Chrome cannot be read:
 * the caller decides what a failed read means for it.
 */
export async function readHostGrants(): Promise<HostGrants> {
  const hosts = allHostsToGrant();
  const granted = await Promise.all(hosts.map(isHostGranted));
  return Object.fromEntries(hosts.map((hostname, index) => [hostname, granted[index]]));
}

/**
 * The origins a Custom site can run on: https and http, each its own grant in Chrome; https alone at a host
 * to grant, whose grant the site shares with the Platform's row
 */
const originsOfSite = (hostname: string): string[] =>
  isHostToGrant(hostname) ? [grantOrigin(hostname)] : hostnameOriginPatterns(hostname);

/** These origins, less those Chrome holds a grant for, a wider one included */
async function notHeld(origins: string[]): Promise<string[]> {
  const held = await Promise.all(origins.map((origin) => chrome.permissions.contains({ origins: [origin] })));
  return origins.filter((_origin, index) => !held[index]);
}

/**
 * The origins of a Custom site the user allowed when the extension asked (`grantedPermissions`, which the
 * service worker keeps) and has taken back in Chrome since. Rejects when Chrome cannot be read
 */
export async function originsTakenBack(hostname: string): Promise<string[]> {
  const { grantedPermissions: allowed } = await chrome.storage.local.get('grantedPermissions');
  return Array.isArray(allowed) ? notHeld(originsOfSite(hostname).filter((origin) => allowed.includes(origin))) : [];
}

/** The access to a Custom site Chrome holds no more */
export interface LostSiteAccess {
  /** What to call it: the site's hostname, or, while Chrome still holds the other scheme, the address lost (http://notes.example.com) */
  address: string;
  /** What to ask Chrome for, to have it back */
  origins: string[];
}

/**
 * What the user took back in Chrome of the access to a Custom site (My-Prompt-Manager-tr4z), or null when
 * nothing is missing. A site imported from a configuration code holds https and http, which
 * chrome://extensions lists apart, and Chrome's site access menu takes back the one of the page alone: each
 * one taken back counts. One the user never allowed is not missing while Chrome holds the other; with
 * neither held, and no record of what was allowed, both are asked for, as for a configuration code. Rejects
 * when Chrome cannot be read: an access that could not be read is not one that is missing
 */
export async function readLostSiteAccess(hostname: string): Promise<LostSiteAccess | null> {
  const all = originsOfSite(hostname);
  const [takenBack, missing] = await Promise.all([originsTakenBack(hostname), notHeld(all)]);
  const holdsNone = missing.length === all.length;
  const origins = takenBack.length === 0 && holdsNone ? all : takenBack;
  return origins.length === 0 ? null : { address: holdsNone ? hostname : origins[0].replace(/\/\*$/, ''), origins };
}

/**
 * These hostnames, less the hosts to grant that Chrome holds no grant for: the ones the extension
 * can run on. A host to grant whose grant cannot be read is left out, so nothing is injected there.
 */
export async function reachableHostnames(hostnames: readonly string[]): Promise<string[]> {
  const granted = await Promise.all(
    hostnames.map((hostname) => (isHostToGrant(hostname) ? isHostGranted(hostname).catch(() => false) : true))
  );
  return hostnames.filter((_hostname, index) => granted[index]);
}

function refuseOthers(hostnames: readonly string[]): Error | null {
  const others = hostnames.filter((hostname) => !isHostToGrant(hostname));
  return hostnames.length === 0 || others.length > 0
    ? new Error(`Not a host to grant of a Platform: ${others.join(', ') || 'none named'}`)
    : null;
}

/**
 * Asks Chrome to grant these hosts to grant, in the user's click. Chrome refuses a request made
 * outside a user gesture: call it first in the click handler, before anything is awaited (this
 * function awaits nothing before it asks). Chrome shows its prompt, or none for hosts already
 * granted. Resolves true once every host is granted, false when the user refuses; rejects when one
 * is no host to grant, or when Chrome refuses the request itself. The service worker gives the
 * content script to their open tabs on its own.
 */
export function requestHostGrant(hostnames: readonly string[]): Promise<boolean> {
  const refused = refuseOthers(hostnames);
  if (refused) {
    return Promise.reject(refused);
  }
  return chrome.permissions.request({ origins: hostnames.map(grantOrigin) });
}

/**
 * Gives back the grant of these hosts to grant. Resolves true once Chrome removed it; rejects when one
 * is no host to grant. The service worker stops the content script in their open tabs on its own. A
 * Custom site the user kept at such a host (keptCustomSite of src/services/siteSettings.ts) runs on
 * the same grant, so it stops too. A wider grant (every site) still covers the host: read the grants
 * again (`onHostGrantsChanged`) rather than assume.
 */
export function revokeHostGrant(hostnames: readonly string[]): Promise<boolean> {
  const refused = refuseOthers(hostnames);
  if (refused) {
    return Promise.reject(refused);
  }
  return chrome.permissions.remove({ origins: hostnames.map(grantOrigin) });
}

/**
 * Calls the listener with the grants of the hosts to grant (`readHostGrants`), or with what `readGrants` reads,
 * each time Chrome adds or removes a permission, whoever did. Each change reads Chrome again; only the read started last
 * is delivered, so a read that ends after a later one started changes nothing, and the listener never
 * gets older grants after newer ones. A failed read goes to `onError`, if given. Returns what stops it.
 */
export function onHostGrantsChanged(
  listener: (grants: HostGrants) => void,
  onError?: (error: unknown) => void,
  readGrants: () => Promise<HostGrants> = readHostGrants
): () => void {
  let started = 0;
  let stopped = false;
  const readAgain = (): void => {
    started += 1;
    const read = started;
    readGrants().then(
      (grants) => {
        if (!stopped && read === started) {
          listener(grants);
        }
      },
      (error: unknown) => {
        if (!stopped && read === started) {
          onError?.(error);
        }
      }
    );
  };
  chrome.permissions.onAdded.addListener(readAgain);
  chrome.permissions.onRemoved.addListener(readAgain);
  return () => {
    stopped = true;
    chrome.permissions.onAdded.removeListener(readAgain);
    chrome.permissions.onRemoved.removeListener(readAgain);
  };
}
