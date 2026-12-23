/**
 * The Site settings: which Platforms and Custom sites the extension works on, and the debug
 * switch kept with them (CONTEXT.md). One shape, one validated read and one rule for "is this
 * hostname enabled", shared by the popup and side panel, the service worker and the content
 * script.
 *
 * Stored shape: the Platform choices, what the user turned on or off, Platform by Platform. A
 * Platform the user never switched takes its default, so a Platform added in a later release is on
 * for every user, and a user's choices for the Platforms they knew are kept (product decision of
 * 2026-11-15, ticket My-Prompt-Manager-dx8). Up to that release the store held the list of the
 * Platforms that were on (`enabledSites`); `parseSiteSettings` reads that list as the choices it
 * stands for, and `upgradeStoredSiteSettings` writes it back in the new shape.
 *
 * Reading: `parseSiteSettings` and the rules are pure; `readSiteSettings` reads storage.
 *
 * Saving: a save is a change (`changeSiteSettings`), applied to what storage holds at that moment
 * under a lock shared by every context of the extension. The open tabs follow the key in storage
 * (`onSiteSettingsChanged`), so nothing is sent to them. Nothing
 * saves a whole copy of the Site settings it read earlier, so a copy that is stale, or that a
 * failed read replaced with the defaults, can never be written over what is stored.
 *
 * A host to grant of a Platform (copilot.com, copilot.cloud.microsoft: `hostsToGrant` of
 * src/config/platforms.ts) also needs the user's grant before the extension works there. Chrome
 * holds the grant, not the Site settings: src/services/hostGrants.ts reads it, and the service worker
 * checks both before it injects the content script.
 *
 * The module imports neither `StorageManager` nor React, so the content script can load it.
 */

import { getLinkedPlatformHostnames, getPlatformByHostname, getPlatformsByPriority, isHostToGrant, platformHostnames } from '../config/platforms';
import type { CustomSite } from '../types';
import { AsyncMutex } from '../utils/asyncMutex';

import { cleanLabel } from './promptAdmission';

/** The `chrome.storage.local` key the Site settings are stored under */
export const SITE_SETTINGS_KEY = 'promptLibrarySettings';

export interface SiteSettings {
  /**
   * The Platform choices: what the user turned on (true) or off (false), by hostname. A Platform
   * that is not in it is the user's to choose still and takes its default (`isPlatformEnabled`).
   */
  platformChoices: Record<string, boolean>;
  customSites: CustomSite[];
  debugMode: boolean;
}

/** The Site settings of a store that holds none: no choice made, so the default Platforms on, no Custom site */
export function defaultSiteSettings(): SiteSettings {
  return {
    platformChoices: {},
    customSites: [],
    debugMode: false
  };
}

/**
 * The Platforms of the releases that stored the list of the Platforms that were on, up to the one
 * that stores the Platform choices. A Platform of this list missing from a stored list is off; one
 * that is not in this list did not exist when the list was written, so it takes its default.
 * Frozen: a Platform added later is never added here.
 *
 * A stored list does not say which release wrote it. Mistral (v1.4.0), Gemini (v1.6.0) and Copilot
 * (v1.8.0) were added while the list was stored, so for a list written before them, one missing
 * from it may never have been turned off; it was off for that user all the same, and stays off
 * rather than turning on a Platform the user may have turned off. Only M365 Copilot (v1.8.1) is
 * told apart: it is switched with Copilot, so it follows Copilot.
 */
export const PLATFORMS_OF_THE_ENABLED_LIST: readonly string[] = Object.freeze([
  'claude.ai',
  'chatgpt.com',
  'chat.mistral.ai',
  'www.perplexity.ai',
  'gemini.google.com',
  'copilot.microsoft.com',
  'm365.cloud.microsoft'
]);

/**
 * The Platform choices a stored list of the Platforms that were on stands for. `mayPredateM365` for
 * a list a release before the Platform choices wrote, which may be older than M365 Copilot; not for
 * one it changed after a rollback, which lists M365 Copilot as it is.
 */
function choicesOfEnabledList(enabledSites: readonly string[], mayPredateM365: boolean): Record<string, boolean> {
  const choices: Record<string, boolean> = {};
  for (const hostname of PLATFORMS_OF_THE_ENABLED_LIST) {
    choices[hostname] = enabledSites.includes(hostname);
  }
  // M365 Copilot is switched with Copilot, so a list with Copilot and without M365 Copilot was
  // written before M365 Copilot existed. Frozen like the list: a later link changes nothing here
  if (mayPredateM365 && enabledSites.some((hostname) => hostname === 'copilot.microsoft.com')) {
    choices['m365.cloud.microsoft'] = true;
  }
  // A hostname on the list that is no Platform of those releases stays on, as it was
  for (const hostname of enabledSites) {
    choices[hostname] = true;
  }
  return choices;
}

/**
 * Whether a hostname is one of the other hosts of a Platform (`otherHostnames`: copilot.com for
 * Copilot, copilot.cloud.microsoft for M365 Copilot). Such a host holds no Platform choice of its
 * own: it is on or off as its Platform is, whatever a store or the list of an earlier release says
 * of it.
 */
function followsItsPlatform(hostname: string): boolean {
  const platform = getPlatformByHostname(hostname);
  return platform !== undefined && platform.hostname !== hostname;
}

/** The choices without any for a host that follows its Platform */
function withoutOtherHosts(choices: Record<string, boolean>): Record<string, boolean> {
  return Object.fromEntries(Object.entries(choices).filter(([hostname]) => !followsItsPlatform(hostname)));
}

/** The stored Platform choices, leaving out an entry that is not a hostname and a switch */
function parsePlatformChoices(stored: Record<string, unknown>): Record<string, boolean> {
  const choices: Record<string, boolean> = {};
  for (const [hostname, enabled] of Object.entries(stored)) {
    // `__proto__` would set the prototype of the choices, not a choice
    if (hostname.length > 0 && hostname !== '__proto__' && typeof enabled === 'boolean') {
      choices[hostname] = enabled;
    }
  }
  return choices;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether a Custom site at this hostname gives way to the Platform whose manifest content script runs
 * there: one the user added before a later release made the host a Platform's. Its Platform's switch
 * decides there. A Custom site at a host to grant does not: see `keptCustomSite`.
 */
function givesWayToItsPlatform(hostname: string): boolean {
  return getPlatformByHostname(hostname) !== undefined && !isHostToGrant(hostname);
}

/** A Custom site entry is kept when it has a hostname, a display name, its switch and its date */
function isCustomSite(site: unknown): site is CustomSite {
  return (
    isRecord(site) &&
    typeof site.hostname === 'string' && site.hostname.length > 0 &&
    typeof site.displayName === 'string' && site.displayName.length > 0 &&
    typeof site.enabled === 'boolean' &&
    typeof site.dateAdded === 'number'
  );
}

/** The hostnames of a stored list, or null when the value is not a list */
function hostnamesOf(value: unknown): string[] | null {
  return Array.isArray(value)
    ? value.filter((site): site is string => typeof site === 'string' && site.length > 0)
    : null;
}

/**
 * Whether a stored value holds the list of the Platforms that were on, as the releases before the
 * Platform choices stored it, and no Platform choices
 */
function isEnabledListStore(stored: unknown): stored is Record<string, unknown> & { enabledSites: unknown[] } {
  return isRecord(stored) && !isRecord(stored.platformChoices) && Array.isArray(stored.enabledSites);
}

/**
 * The list of the Platforms that were on, when a release before the Platform choices changed it
 * after this release stored it (a rollback): that release saves the whole object back, keeping the
 * Platform choices this release wrote as they were and changing only the list. Told by the copy of
 * the list this release writes beside it (`storedShape`), which that release keeps unchanged.
 */
function listRewrittenByEarlierRelease(stored: Record<string, unknown>): string[] | null {
  const list = hostnamesOf(stored.enabledSites);
  const written = hostnamesOf(stored.enabledSitesWritten);
  if (!isRecord(stored.platformChoices) || list === null || written === null) {
    return null;
  }
  const same = list.length === written.length && list.every((hostname) => written.includes(hostname));
  return same ? null : list;
}

/**
 * The Site settings a stored value stands for. A value that is not an object gives the defaults;
 * a field that is missing or of the wrong type takes its default; an entry of a list or of the
 * Platform choices that is not what it holds is left out. A store of an earlier release that holds
 * the list of the Platforms that were on gives the Platform choices that list stands for, and
 * Platform choices win over such a list, unless an earlier release changed the list after this one
 * wrote it (`listRewrittenByEarlierRelease`). Fields the Site settings no longer have are ignored.
 */
export function parseSiteSettings(stored: unknown): SiteSettings {
  const defaults = defaultSiteSettings();
  if (!isRecord(stored)) {
    return defaults;
  }

  let platformChoices = defaults.platformChoices;
  if (isRecord(stored.platformChoices)) {
    platformChoices = parsePlatformChoices(stored.platformChoices);
    // The switches an earlier release made after a rollback win over the choices it carried through;
    // a Platform it did not know keeps its choice
    const rewritten = listRewrittenByEarlierRelease(stored);
    if (rewritten !== null) {
      platformChoices = { ...platformChoices, ...choicesOfEnabledList(rewritten, false) };
    }
  } else if (isEnabledListStore(stored)) {
    platformChoices = choicesOfEnabledList(hostnamesOf(stored.enabledSites) ?? [], true);
  }

  return {
    platformChoices: withoutOtherHosts(platformChoices),
    // A Custom site at a host where a Platform's manifest content script runs gives way to the
    // Platform; one at a host to grant stays, with its choices (keptCustomSite)
    customSites: Array.isArray(stored.customSites)
      ? stored.customSites.filter(isCustomSite).filter((site) => !givesWayToItsPlatform(site.hostname))
      : defaults.customSites,
    debugMode: typeof stored.debugMode === 'boolean' ? stored.debugMode : defaults.debugMode
  };
}

/** The Custom site of a hostname, when the user has it turned on */
export function enabledCustomSite(settings: SiteSettings, hostname: string): CustomSite | null {
  return settings.customSites.find((site) => site.hostname === hostname && site.enabled) ?? null;
}

/**
 * The Custom site the user added at a host to grant (copilot.com, copilot.cloud.microsoft) before
 * the host was its Platform's, on or off: a release up to 2.0.1 ran nothing there, so a user could
 * add it, and so has already granted it. It is kept with every choice the user made (its name, its
 * switch, the element picked for the Prompts button) until the user removes it, and while it is
 * there its switch alone decides whether the extension works at its host, as before the update,
 * whatever the Platform's switch says. Its pick places the Prompts button when the Platform's Toolbar
 * is not found. Owner rule of 2026-12-07: none of the user's sites disappears silently (ticket
 * My-Prompt-Manager-j74b). The Add form and the import of a configuration refuse a new one there.
 */
export function keptCustomSite(settings: SiteSettings, hostname: string): CustomSite | null {
  return isHostToGrant(hostname) ? settings.customSites.find((site) => site.hostname === hostname) ?? null : null;
}

/** Whether a hostname is a Custom site's, turned on or off: one the user added, at a host no Platform has */
function isCustomSiteHost(settings: SiteSettings, hostname: string): boolean {
  return getPlatformByHostname(hostname) === undefined && settings.customSites.some((site) => site.hostname === hostname);
}

/** The choice of the user for a hostname, own entries only: `constructor` must not read what every object inherits */
function choiceOf(settings: SiteSettings, hostname: string): boolean | undefined {
  return Object.hasOwn(settings.platformChoices, hostname) ? settings.platformChoices[hostname] : undefined;
}

/**
 * Whether a Platform is on: as the user turned it; when the user never switched it, as they turned
 * a Platform linked to it, since one switch turns them together (a Platform linked to Copilot in a
 * later release stays off for a user who turned Copilot off); else as the Platform is by default.
 * One of the other hosts of a Platform holds no choice: it is on or off as its Platform is.
 * A hostname that is no Platform and that the user never turned on is off.
 */
export function isPlatformEnabled(settings: SiteSettings, hostname: string): boolean {
  const own = choiceOf(settings, hostname);
  if (own !== undefined) {
    return own;
  }
  for (const linked of getLinkedPlatformHostnames(hostname)) {
    const choice = choiceOf(settings, linked);
    if (choice !== undefined) {
      return choice;
    }
  }
  return getPlatformByHostname(hostname)?.defaultEnabled ?? false;
}

/**
 * The hostnames of the Platforms that are on, highest priority first, each followed by the other
 * hosts it is served on, then any other hostname the user has turned on (one kept from a list an
 * earlier release stored) but a Custom site's, where the Custom site's switch decides
 * (`isHostnameEnabled`)
 */
export function enabledPlatforms(settings: SiteSettings): string[] {
  const platforms = getPlatformsByPriority().flatMap(platformHostnames);
  const others = Object.keys(settings.platformChoices)
    .filter((hostname) => !platforms.includes(hostname) && !isCustomSiteHost(settings, hostname));
  return [...platforms, ...others].filter((hostname) => isPlatformEnabled(settings, hostname));
}

/**
 * Whether the extension works on a hostname, as far as the Site settings say. One switch decides at
 * each host:
 * - at a Platform's host, the Platform's (`isPlatformEnabled`), even over a Custom site there, which
 *   `parseSiteSettings` drops and Settings refuses to add; but at a host to grant where the user kept
 *   a Custom site, that Custom site's switch alone (`keptCustomSite`).
 * - at a Custom site's host, the Custom site's own, whatever a Platform choice for the same hostname
 *   says. Such a choice names no Platform: an earlier release kept it on its list, or a Platform a
 *   later release removed left it behind (ticket My-Prompt-Manager-d5dz). Removing the Custom site
 *   removes that choice with it (`applySiteSettingsChange`), so the host is off from then on. No
 *   such choice is written either (`asStored`), nor the hostname on the list written for a rollback
 *   (`storedShape`), and the upgrade pass drops both from a store that holds them
 *   (`upgradeStoredSiteSettings`: 2.0.0 and 2.0.1 wrote them, and a release before the Platform
 *   choices leaves them when, after a rollback, it adds a Custom site at a hostname of its list that
 *   is no Platform's). So after a rollback from this release to one before the Platform choices,
 *   removing there a Custom site stored before the rollback, which saves the Platform choices back
 *   as they were, leaves the host off too once updated again.
 * - at any other host, a Platform choice kept for its hostname in the same way; with none, it is off.
 * A host to grant needs its grant too, which Chrome holds.
 */
export function isHostnameEnabled(settings: SiteSettings, hostname: string): boolean {
  const kept = keptCustomSite(settings, hostname);
  if (kept) {
    return kept.enabled;
  }
  return isCustomSiteHost(settings, hostname)
    ? enabledCustomSite(settings, hostname) !== null
    : isPlatformEnabled(settings, hostname);
}

/**
 * Every hostname the extension works on (isHostnameEnabled), each once: the Platforms that are on,
 * then the Custom sites that are on
 */
export function enabledHostnames(settings: SiteSettings): string[] {
  const hostnames = [
    ...getPlatformsByPriority().flatMap(platformHostnames),
    ...Object.keys(settings.platformChoices),
    ...settings.customSites.map((site) => site.hostname)
  ];
  return [...new Set(hostnames)].filter((hostname) => isHostnameEnabled(settings, hostname));
}

/**
 * The Site settings as storage has them. Rejects when storage cannot be read: the caller decides
 * what a failed read means for it, and the defaults are never passed off as what is stored.
 */
export async function readSiteSettings(): Promise<SiteSettings> {
  const result = await chrome.storage.local.get([SITE_SETTINGS_KEY]);
  return parseSiteSettings(result[SITE_SETTINGS_KEY]);
}

/**
 * The Site settings as they are stored: without a Platform choice for a Custom site's hostname.
 * The Custom site's switch decides there (`isHostnameEnabled`), so leaving it out changes nothing
 * the extension works on. A release before the Platform choices removes a Custom site saving the
 * Platform choices back as they were, so a stored one would turn the host on once updated again
 * (ticket My-Prompt-Manager-y0bh). A Platform's own choice is kept, and so is the choice for a
 * hostname no Custom site has, such as one an earlier release kept on (ticket My-Prompt-Manager-dx8).
 */
function asStored(settings: SiteSettings): SiteSettings {
  const platformChoices = Object.fromEntries(
    Object.entries(settings.platformChoices).filter(([hostname]) => !isCustomSiteHost(settings, hostname))
  );
  return { ...settings, platformChoices };
}

/**
 * What storage holds for the Site settings: the Site settings as they are stored (`asStored`), and
 * beside them the list of the Platforms that are on, which a release before the Platform choices
 * reads, so a rollback to it keeps the Platforms the user turned off off, with a copy of that list
 * that such a release keeps unchanged, so the switches it makes are seen on the next update
 * (`listRewrittenByEarlierRelease`). Both can go once no rollback to v1.9.0 or earlier is possible.
 */
function storedShape(settings: SiteSettings): SiteSettings & { enabledSites: string[]; enabledSitesWritten: string[] } {
  const stored = asStored(settings);
  // An earlier release switches the hosts it knows only: a host it does not know, left on its list,
  // would no longer follow its Platform once updated again. A Custom site's hostname is not on it
  // (`enabledPlatforms`): such a release turns on a hostname of its list whatever the site's switch
  const enabledSites = enabledPlatforms(stored).filter((hostname) => !followsItsPlatform(hostname));
  return { ...stored, enabledSites, enabledSitesWritten: [...enabledSites] };
}

/** One change the user makes to the Site settings */
export type SiteSettingsChange =
  /** Turn a Platform on or off, with the Platforms linked to it */
  | { type: 'setPlatformEnabled'; hostname: string; enabled: boolean }
  /** Add a Custom site. One of the same hostname is replaced only when told to (`CustomSiteExistsError`) */
  | { type: 'addCustomSite'; site: Omit<CustomSite, 'dateAdded'>; replace?: boolean }
  | { type: 'removeCustomSite'; hostname: string }
  | { type: 'setCustomSiteEnabled'; hostname: string; enabled: boolean }
  | { type: 'setDebugMode'; enabled: boolean }
  /** Back to the defaults: nothing is left stored */
  | { type: 'reset' };

/**
 * A Custom site not added, as one of its hostname is stored, which the change was not told to replace:
 * another surface can add it while Chrome asks for the site here (ticket My-Prompt-Manager-uml4)
 */
export class CustomSiteExistsError extends Error {
  constructor(hostname: string) {
    super(`A Custom site is already stored for ${hostname}`);
    this.name = 'CustomSiteExistsError';
  }
}

/**
 * A Custom site as it is added, by hand or from a configuration code: its name and its description cleaned of
 * Hidden characters and trimmed, as Admission cleans a label (ADR-001, "Custom site names",
 * My-Prompt-Manager-w52f), since either can be pasted or come from someone else. A name that this empties is
 * the hostname, as when Add Site's field is left empty: a stored site with no name is left out at the read
 * (isCustomSite). A description that it empties is none. A site already stored is never cleaned.
 */
function withCleanLabels(site: Omit<CustomSite, 'dateAdded'>): Omit<CustomSite, 'dateAdded'> {
  const named = { ...site, displayName: cleanLabel(site.displayName) || site.hostname };
  if (named.positioning?.description === undefined) {
    return named;
  }
  const { description, ...positioning } = named.positioning;
  const cleaned = cleanLabel(description);
  return { ...named, positioning: cleaned === '' ? positioning : { ...positioning, description: cleaned } };
}

/**
 * The Site settings once a change is applied to them. `now` dates a Custom site that is added. Throws
 * CustomSiteExistsError for one that would replace another without being told to.
 */
export function applySiteSettingsChange(settings: SiteSettings, change: SiteSettingsChange, now: number): SiteSettings {
  switch (change.type) {
    case 'setPlatformEnabled': {
      // A Platform already as asked is left without a choice, so it keeps following its default
      const switched = getLinkedPlatformHostnames(change.hostname)
        .filter((hostname) => !followsItsPlatform(hostname) && isPlatformEnabled(settings, hostname) !== change.enabled);
      if (switched.length === 0) {
        return settings;
      }
      const platformChoices = { ...settings.platformChoices };
      for (const hostname of switched) {
        platformChoices[hostname] = change.enabled;
      }
      return { ...settings, platformChoices };
    }
    case 'addCustomSite':
      if (!change.replace && settings.customSites.some((site) => site.hostname === change.site.hostname)) {
        throw new CustomSiteExistsError(change.site.hostname);
      }
      return {
        ...settings,
        customSites: [
          ...settings.customSites.filter((site) => site.hostname !== change.site.hostname),
          { ...withCleanLabels(change.site), dateAdded: now }
        ]
      };
    case 'removeCustomSite': {
      const customSites = settings.customSites.filter((site) => site.hostname !== change.hostname);
      if (!isCustomSiteHost(settings, change.hostname)) {
        return { ...settings, customSites };
      }
      // A Platform choice for the Custom site's hostname names no Platform (`isHostnameEnabled`): it
      // goes with the site, or it would turn the host on (ticket My-Prompt-Manager-hg2b)
      const platformChoices = Object.fromEntries(
        Object.entries(settings.platformChoices).filter(([hostname]) => hostname !== change.hostname)
      );
      return { ...settings, platformChoices, customSites };
    }
    case 'setCustomSiteEnabled':
      return {
        ...settings,
        customSites: settings.customSites.map((site) =>
          site.hostname === change.hostname ? { ...site, enabled: change.enabled } : site
        )
      };
    case 'setDebugMode':
      return { ...settings, debugMode: change.enabled };
    case 'reset':
      return defaultSiteSettings();
  }
}

// Shared with the popup, the side panel and the service worker through the Web Locks API, like
// the locks of StorageManager (ADR-001): two surfaces changing the Site settings at once lose
// neither change, and Clear All Data, which takes this lock after the usage history lock
// (withUsageHistoryLock) and before the icon placement repairs lock (withIconPlacementRepairsLock),
// is not undone by a change that was waiting.
const siteSettingsLock = new AsyncMutex({ scope: 'SiteSettings' });

/** Runs an operation while no context can change the Site settings */
export function withSiteSettingsLock<T>(operation: () => Promise<T>): Promise<T> {
  return siteSettingsLock.withLock(SITE_SETTINGS_KEY, operation);
}

/**
 * Applies a change to the Site settings storage holds and saves the result. Resolves with the Site
 * settings as they now are. The open tabs follow the key in storage (onSiteSettingsChanged): no
 * message is sent to them.
 *
 * Rejects, with storage untouched, when storage cannot be read or written: a change is never
 * applied to the defaults in place of what is stored. Rejects so with CustomSiteExistsError too, for a
 * Custom site whose hostname storage holds one for by then. A change that changes nothing writes
 * nothing. A reset reads nothing, so it works on a store that cannot be read.
 */
export function changeSiteSettings(change: SiteSettingsChange): Promise<SiteSettings> {
  return withSiteSettingsLock(async () => {
    if (change.type === 'reset') {
      // Nothing stored is what the defaults mean: a stored copy of them would keep today's
      // Platforms and miss the ones a later version adds
      await chrome.storage.local.remove(SITE_SETTINGS_KEY);
      return defaultSiteSettings();
    }

    const before = await readSiteSettings();
    const after = applySiteSettingsChange(before, change, Date.now());
    if (JSON.stringify(after) === JSON.stringify(before)) {
      return after;
    }
    // Resolves with what it stores, a Platform choice for a Custom site's hostname left out
    const saved = asStored(after);
    await chrome.storage.local.set({ [SITE_SETTINGS_KEY]: storedShape(saved) });
    return saved;
  });
}

/**
 * Whether a stored value holds, at a Custom site's host, a Platform choice or an entry of the list
 * written for a rollback, neither of which is written any more (`asStored`, `storedShape`). 2.0.0
 * and 2.0.1 wrote them, and a release before the Platform choices leaves them when, after a
 * rollback, it adds a Custom site at a hostname of its list that is no Platform's. Such a release
 * turns on a hostname of its list whatever the Custom site's switch, and removes a Custom site
 * saving the Platform choices back as they were, so a choice kept would turn the host on once
 * updated again (ticket My-Prompt-Manager-rxpt). Neither a Platform's own choice, even with a Custom
 * site stored at its host, nor the choice for a hostname no Custom site has counts (ticket
 * My-Prompt-Manager-dx8).
 */
function holdsEntryAtCustomSiteHost(stored: Record<string, unknown>): boolean {
  const settings = parseSiteSettings(stored);
  const atCustomSiteHost = (hostname: string) => isCustomSiteHost(settings, hostname);
  return Object.keys(settings.platformChoices).some(atCustomSiteHost) ||
    (hostnamesOf(stored.enabledSites) ?? []).some(atCustomSiteHost);
}

/**
 * Whether the upgrade pass has a store to write back: a list of an earlier release, one such a
 * release changed after a rollback, or a store with a Platform choice or a list entry at a Custom
 * site's host
 */
function needsUpgrade(stored: unknown): boolean {
  return isRecord(stored) &&
    (isEnabledListStore(stored) || listRewrittenByEarlierRelease(stored) !== null || holdsEntryAtCustomSiteHost(stored));
}

/**
 * The upgrade of stored data for the Site settings, under the Site settings lock: a store an earlier
 * release wrote with the list of the Platforms that were on, or one whose list such a release
 * changed after a rollback, is written back as the Platform choices it stands for, and a store with
 * a Platform choice or a list entry at a Custom site's host (2.0.0 and 2.0.1 wrote them, and a
 * release before the Platform choices leaves them when, after a rollback, it adds a Custom site at a
 * hostname of its list that is no Platform's) is written back without them. Each is written as a
 * change writes it (`storedShape`), so without a choice or a list entry at a Custom site's host.
 * Resolves with whether it wrote. Writes nothing on any other store, so it is safe to run any number
 * of times. The tabs see the write, and change nothing on it: what the extension works on is the
 * same before and after. Rejects when storage cannot be read or written, leaving the store as it was.
 */
export function upgradeStoredSiteSettings(): Promise<boolean> {
  return withSiteSettingsLock(async () => {
    const stored = (await chrome.storage.local.get([SITE_SETTINGS_KEY]))[SITE_SETTINGS_KEY];
    if (!needsUpgrade(stored)) {
      return false;
    }
    await chrome.storage.local.set({ [SITE_SETTINGS_KEY]: storedShape(parseSiteSettings(stored)) });
    return true;
  });
}

/**
 * Calls the listener with the Site settings each time storage changes them, whoever did: this
 * surface, another one, Clear All Data. Returns what stops it.
 */
export function onSiteSettingsChanged(listener: (settings: SiteSettings) => void): () => void {
  const handleChange = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
    if (areaName === 'local' && SITE_SETTINGS_KEY in changes) {
      listener(parseSiteSettings(changes[SITE_SETTINGS_KEY].newValue));
    }
  };
  chrome.storage.onChanged.addListener(handleChange);
  return () => { chrome.storage.onChanged.removeListener(handleChange); };
}
