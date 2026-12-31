/**
 * Background script for Chrome extension
 * Handles message passing, content script injection, and coordination between popup and content scripts
 */

import { isHostToGrant, isManifestHost } from "../config/platforms";
import { withGrantedPermissionsLock } from "../services/grantedPermissionsLock";
import {
  type HostGrantAnswer,
  type HostGrantChangedMessage,
  type HostGrantQuestion,
  isPageGranted,
  reachableHostnames,
} from "../services/hostGrants";
import {
  changeIconPlacementRepairs,
  expectIconPlacementReports,
  forgetIconPlacementTab,
  isPlacementReport,
  moveIconPlacementTab,
  overrideFromPick,
  type PlacementReport,
  type PlacementReportResponse,
  repairablePlatformHostname,
} from "../services/iconPlacementRepairs";
import { tellSidePanelsOfRefusedClick } from "../services/siteAccessNotice";
import {
  enabledCustomSite,
  enabledHostnames,
  isHostnameEnabled,
  readSiteSettings,
  upgradeStoredSiteSettings,
} from "../services/siteSettings";
import { PromptChangedError, StorageManager } from "../services/storage";
import { UsageTracker } from "../services/UsageTracker";
import type { AppError, ElementFingerprint, PlatformType } from "../types";
import { getErrorMessage, Logger, toError } from "../utils";
import { showsAPageThatStays } from "../utils/pageOfTab";
import { readPromptIdAsRead } from "../utils/promptIdAsRead";
import { markExistingUserDone, recordWelcomePending } from "../welcome/storage";
import { recordInstall, recordUpdateFrom } from "../whatsNew/storage";

/** An Element picker open in a tab, from START_ELEMENT_PICKER until the pick or its cancel */
interface PickerSession {
  tabId: number;
  windowId: number;
  /** Set when the pick repairs the icon placement of this built-in Platform (Settings, "Place the icon") */
  repairHostname?: string;
  /** The START_ELEMENT_PICKER that stored it: a stop removes a session only as it saw it, never a newer start's */
  attempt?: string;
  /** When its activation was sent, in the order of all activations: a cancel removes it if sent no later than the one cancelled */
  activation?: number;
  /** The name the extension page that asked gave its pick (pickIdOf), so the end of this pick is told to that page alone */
  pickId?: string;
}

/** The longest name an extension page may give its pick: an id, a UUID being 36 characters */
const PICK_ID_MAX_LENGTH = 100;

/**
 * The name an extension page gave the pick it asked START_ELEMENT_PICKER for, when it is one: a string
 * of 1 to PICK_ID_MAX_LENGTH characters. ELEMENT_PICKER_CANCELLED names the picks it ends by it, so a
 * page still picking on the same tab under another name goes on (My-Prompt-Manager-nzbl). A start
 * named by nothing else, as "Place the icon"'s, which nothing waits on, is told of by no notice
 */
function pickIdOf(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= PICK_ID_MAX_LENGTH ? value : undefined;
}

const PICKER_SESSION_KEY_PREFIX = "pickerSession:";
const pickerSessionKey = (tabId: number): string => `${PICKER_SESSION_KEY_PREFIX}${tabId}`;

function isPickerSession(value: unknown): value is PickerSession {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const session = value as Record<string, unknown>;
  return typeof session.tabId === "number"
    && typeof session.windowId === "number"
    && (session.repairHostname === undefined || typeof session.repairHostname === "string")
    && (session.attempt === undefined || typeof session.attempt === "string")
    && (session.activation === undefined || typeof session.activation === "number")
    && (session.pickId === undefined || typeof session.pickId === "string");
}

// The changes of picker sessions run one after the other, so a change that reads then writes is one step
let pickerSessionChanges: Promise<unknown> = Promise.resolve();
function changePickerSessions<T>(change: () => Promise<T>): Promise<T> {
  const run = pickerSessionChanges.then(change);
  pickerSessionChanges = run.catch(() => undefined);
  return run;
}

/** The sessions held now, by tab, with the start that stored each */
async function readPickerSessions(): Promise<Map<number, PickerSession>> {
  const stored = await chrome.storage.session.get(null);
  const sessions = new Map<number, PickerSession>();
  for (const [key, value] of Object.entries(stored)) {
    if (key.startsWith(PICKER_SESSION_KEY_PREFIX) && isPickerSession(value)) {
      sessions.set(value.tabId, value);
    }
  }
  return sessions;
}

/**
 * A START_ELEMENT_PICKER not yet stored. A stop that runs meanwhile finds no session to end, so it
 * marks the starts in flight instead: each one it marked stores nothing, and ends its picker if it
 * already sent its activation. Held in memory: a service worker restart ends the starts in flight with it.
 */
interface PickerStart {
  stopped: boolean;
  /**
   * Set as its own cancel stops it, one on the page of its tab naming its attempt (Escape, or the page
   * unloading) or naming none, as its tab closing does: the user ended the pick there, which the
   * extension pages are told (ELEMENT_PICKER_CANCELLED), so the start answers success, never
   * PICKER_STOPPED, and the page that asked shows no failure for the user's own stop
   * (My-Prompt-Manager-nzbl). Set too as the page that asked ends its own pick (handleEndPick). A stop
   * of every picker (STOP_ELEMENT_PICKER naming no pick), or the cancel of another attempt, sets
   * nothing: its starts answer PICKER_STOPPED, which tells their pages
   */
  cancelledOnPage?: boolean;
  /** Names its activation in the page, and its session */
  attempt: string;
  /** Resolves once it has ended: its session stored, or none to be */
  ended: Promise<void>;
  /** The name the extension page that asked gave its pick (pickIdOf), kept in its session */
  pickId?: string;
  /** The tab it activates the picker in, once known: a cancel there stops it too */
  tabId?: number;
  /** When its activation was sent, in the order of all activations; 0 until then */
  activation: number;
  /**
   * Set while its store step writes its session, past the stop check: a cancel does not count it
   * among the starts it stops, since it will keep its picker once the write succeeds. Should the
   * write fail, the step itself removes the older session (see pickerSessions.set).
   */
  storing?: boolean;
}
const pickerStarts = new Set<PickerStart>();

/**
 * By tab, the latest activation sent there that the page answered. The page keeps the picker of the
 * last activation it received, and those arrive in the order they were sent, whatever the order
 * their answers come back in: a start whose activation a later one followed stores no session,
 * so the session stored always names the activation the page holds. An activation sent again,
 * while the content script did not listen yet, is numbered again when it is sent.
 */
let pickerActivationsSent = 0;

/**
 * The stamp of an activation sent now: above every one this service worker sent before, and above
 * those of a session stored before it restarted as long as the clock was not set back meanwhile
 */
function nextPickerActivation(): number {
  pickerActivationsSent = Math.max(Date.now(), pickerActivationsSent + 1);
  return pickerActivationsSent;
}
const pickerActivationsAnswered = new Map<number, number>();

/**
 * The open picker sessions, in chrome.storage.session under one key per tab, not in memory: Chrome
 * stops the service worker after about 30 s with no event, and hovering the page sends none, so a
 * session held in memory would be gone by the time the user clicks, and the pick lost. Every
 * change goes through one chain, and a change that depends on what is stored reads it in its step.
 */
const pickerSessions = {
  async get(tabId: number): Promise<PickerSession | undefined> {
    const key = pickerSessionKey(tabId);
    const stored: unknown = (await chrome.storage.session.get(key))[key];
    return isPickerSession(stored) ? stored : undefined;
  },
  /**
   * Stores the session of a picker now active in its tab, unless a stop marked its start
   * ("stopped") or a later activation in the tab took over the picker ("superseded"). Checked in
   * the step, so a stop either marked the start first or reads the session it stored.
   */
  set(session: PickerSession, start: PickerStart): Promise<"stored" | "stopped" | "superseded"> {
    return changePickerSessions(async () => {
      if (start.stopped) {
        return "stopped";
      }
      if ((pickerActivationsAnswered.get(session.tabId) ?? 0) > start.activation) {
        return "superseded";
      }
      start.storing = true;
      // The tab holds one picker: the pick of the session this one replaces ended there
      const replaced = await pickerSessions.get(session.tabId).catch(() => undefined);
      try {
        await chrome.storage.session.set({ [pickerSessionKey(session.tabId)]: session });
      } catch (error) {
        start.storing = false;
        // The page took this start's activation after the older session's, so that session has
        // no picker left: it goes too. Should this removal fail as well, after the write (two
        // storage failures), the older session stays until something else removes it
        const older = await pickerSessions.get(session.tabId).catch(() => undefined);
        if (older && (older.activation ?? 0) < start.activation) {
          await chrome.storage.session.remove(pickerSessionKey(session.tabId)).catch(() => undefined);
          if (older.pickId !== undefined && older.pickId !== session.pickId) {
            tellPickCancelled(session.tabId, older.pickId);
          }
        }
        throw error;
      }
      if (replaced?.pickId !== undefined && replaced.pickId !== session.pickId) {
        tellPickCancelled(session.tabId, replaced.pickId);
      }
      return "stored";
    });
  },
  /** Takes the tab's session for the pick of the start `attempt`, if it is that start's: read and removed in one step */
  take(tabId: number, attempt: string): Promise<PickerSession | undefined> {
    return changePickerSessions(async () => {
      const session = await pickerSessions.get(tabId);
      if (session?.attempt !== attempt) {
        return undefined;
      }
      await chrome.storage.session.remove(pickerSessionKey(tabId));
      return session;
    });
  },
  /**
   * Removes the tab's session as its picker is cancelled, read and removed in one step. The session
   * goes if it is the cancelled start's, or of an activation sent no later than `activation`, the
   * latest one among the starts in flight the cancel stopped, which each end their own picker. A
   * session of a later activation is kept: its picker is the one the page holds now. With no start
   * named, the session goes whichever it is. Resolves to the session it removed, if any.
   */
  cancel(tabId: number, attempt: string | undefined, activation: number | undefined): Promise<PickerSession | undefined> {
    return changePickerSessions(async () => {
      const session = await pickerSessions.get(tabId);
      if (!session) {
        return undefined;
      }
      const cancelled = attempt === undefined
        || session.attempt === attempt
        || (activation !== undefined && (session.activation ?? 0) <= activation);
      if (!cancelled) {
        return undefined;
      }
      await chrome.storage.session.remove(pickerSessionKey(tabId));
      return session;
    });
  },
  /** The sessions held now, to stop them */
  snapshot(): Promise<Map<number, PickerSession>> {
    return changePickerSessions(readPickerSessions);
  },
  /** Removes the sessions of a snapshot still as they were: a start since keeps its own */
  removeUnchanged(snapshot: ReadonlyMap<number, PickerSession>): Promise<void> {
    return changePickerSessions(async () => {
      const current = await readPickerSessions();
      const keys = [...snapshot.values()]
        .filter((session) => current.get(session.tabId)?.attempt === session.attempt)
        .map((session) => pickerSessionKey(session.tabId));
      if (keys.length > 0) {
        await chrome.storage.session.remove(keys);
      }
    });
  },
};

/**
 * Ends the picks of a tab as it closes, or as Chrome takes the access to its page back
 * (applyHostGrantsToOpenTabs), as a cancel naming no attempt does (endPicksInTab): its session
 * and the starts still activating there, whose answer may come back once the tab is gone. The page that
 * asked for each is told (ELEMENT_PICKER_CANCELLED, My-Prompt-Manager-nzbl): the tab's page may send no
 * cancel (a crash, a discard), or one the service worker handles after this. Whichever comes first
 * ends them, and the other finds nothing to end
 */
function forgetPickerSession(tabId: number): void {
  pickerActivationsAnswered.delete(tabId);
  endPicksInTab(tabId, undefined).catch((error: unknown) => {
    Logger.warn("Could not forget a picker session", {
      component: "Background",
      tabId,
      error: getErrorMessage(error),
    });
  });
}

const storageManager = StorageManager.getInstance();

// Configuration constants
const ORPHANED_TAB_DETECTION_WINDOW_MS = 10000; // 10 seconds after extension start

/**
 * How long a probe of a tab (the test of access to it, the check of its content script) may hold
 * what waits on it. Chrome may never settle chrome.scripting.executeScript in a tab at a host the
 * user withheld (site access "On click", or the toggle in chrome://extensions), even once the host
 * is granted again (seen on Chrome for Testing 158): unbounded, the wait would hold that tab's
 * injection, which every later one for the tab joins (`injectionPromises`), forever. A probe takes a
 * few milliseconds, but a page runs it only once its main thread is free: one busy past the bound as
 * it loads answers late (`LateProbe`), and gets the content script then (`injectOnceAnswered`), as
 * it did before the bound; the Element picker waits for it (`waitForPage`).
 */
export const PAGE_PROBE_TIMEOUT_MS = 2_000;

/**
 * A probe Chrome did not settle within its time (probeTab). `answer` is Chrome's own promise, kept:
 * it settles once the page runs the probe, late for a page busy as it loads, never in a tab at a host
 * the user withheld.
 */
export class LateProbe extends Error {
  readonly answer: Promise<unknown>;

  constructor(tabId: number, answer: Promise<unknown>, within: number) {
    super(`Tab ${tabId.toString()} ran no script within ${within.toString()} ms`);
    this.name = "LateProbe";
    this.answer = answer;
  }
}

/**
 * Runs a probe script in a tab; rejects with a LateProbe when Chrome has not settled it after `within`
 * ms: PAGE_PROBE_TIMEOUT_MS, or PICKER_PAGE_WAIT_MS for the Element picker, which waits for its page
 */
function probeTab<Result>(tabId: number, func: () => Result, within = PAGE_PROBE_TIMEOUT_MS): Promise<chrome.scripting.InjectionResult<Awaited<Result>>[]> {
  return settledWithin(tabId, chrome.scripting.executeScript({ target: { tabId }, func }), within);
}

/** Chrome's answer to a script run in a tab; rejects with a LateProbe when Chrome has not settled it after `within` ms */
function settledWithin<Answer>(tabId: number, answer: Promise<Answer>, within: number): Promise<Answer> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unanswered = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new LateProbe(tabId, answer, within));
    }, within);
  });
  return Promise.race([answer, unanswered]).finally(() => {
    clearTimeout(timer);
  });
}

// The extension files changed on disk since Chrome loaded them (a rebuild): only a reload recovers
const STALE_BUILD_ERROR =
  "The extension was updated on disk. Reload it in chrome://extensions, then refresh this page and try again.";

/**
 * What Chrome says when the page an injection was for went away while it ran: its tab was closed or
 * discarded, or it moved to a page the extension cannot script. Each is Chrome's whole message, only its
 * numbers and its URL left open, so any other failure, one that names a tab or a frame among them, is
 * still logged. A page Chrome refuses counts as gone because `injectContentScript` checks the permission
 * and runs a probe script on the page before it injects: a refusal after those means the page changed.
 * Each was seen in a probe of `chrome.scripting.executeScript` on Chromium 158 (My-Prompt-Manager-grbe)
 * but the two marked as read in Chromium's source (`extensions/browser/script_executor.cc`,
 * `extensions/browser/api/execute_code_function.cc`).
 */
const PAGE_GONE_MESSAGES: readonly RegExp[] = [
  // The tab closed before the call; `chrome.tabs.get` ends it with a period, `chrome.scripting` does not
  /^No tab with id: \d+\.?$/,
  // The page went while the script was on its way: its tab or window closed, or its tab discarded
  /^Frame with ID \d+ was removed\.$/,
  // Its tab went with the frame still waiting (source)
  /^Tab containing frame with ID \d+ was removed\.$/,
  // The tab closed, in the words of `chrome.tabs.executeScript`, which `chrome.scripting` does not use (source)
  /^The tab was closed\.$/,
  // The tab moved to a site the extension has no permission for; Chrome names it, the extension holding "tabs"
  /^Cannot access contents of url ".*"\. Extension manifest must request permission to access this host\.$/,
  // The tab was discarded, its page unloaded
  /^Cannot access contents of the page\. Extension manifest must request permission to access the respective host\.$/,
  // The tab moved to a chrome:// page, or to an error page
  /^Cannot access a chrome:\/\/ URL$/,
  /^Frame with ID \d+ is showing error page$/,
];

/**
 * What an attempt to give a tab the content script came to: the tab has it, its page is not one the
 * script goes to (its site off or not granted, a page of the browser), or it failed, `cause` as thrown.
 * `later`: its page had not answered within PAGE_PROBE_TIMEOUT_MS, and this is what the attempt made once
 * it answers comes to; a page that never does (a host the user withheld) never settles it
 */
type InjectionOutcome =
  | { result: "ready" | "left_out" }
  | { result: "failed"; cause: string; later?: Promise<InjectionOutcome> };

/**
 * Content script injection controller
 * Handles programmatic injection of content scripts based on site enablement
 */
export class ContentScriptInjector {
  private injectedTabs: Set<number> = new Set();
  private injectionPromises: Map<number, Promise<InjectionOutcome>> = new Map();
  // Per tab, the injection that its latest late probe starts once Chrome answers it
  private lateInjections: Map<number, Promise<InjectionOutcome>> = new Map();
  private extensionStartTime: number = Date.now();
  private orphanedTabs: Set<number> = new Set();

  /**
   * Inject content script if needed for the given tab. It never throws. A page that has not answered a
   * probe within PAGE_PROBE_TIMEOUT_MS, one held by a dialog say, ends it as failed, and gets the script
   * once it answers (`injectOnceAnswered`). It can still take seconds, or longer where the page stops
   * answering after the probes: nothing the user waits for may await it, nor may the attempt in another tab
   */
  async injectIfNeeded(tabId: number): Promise<InjectionOutcome> {
    // One attempt at a time in a tab. A call made while one runs makes its own once that one has ended,
    // rather than take its result: it may have read the Site settings before the change, or the page
    // before the one, this call is for (My-Prompt-Manager-uyew)
    while (this.injectionPromises.has(tabId)) {
      await this.injectionPromises.get(tabId);
    }

    const injectionPromise: Promise<InjectionOutcome> = this._injectIfNeededInternal(
      tabId,
      () => this.injectionPromises.get(tabId) === injectionPromise,
    );
    this.injectionPromises.set(tabId, injectionPromise);

    try {
      return await injectionPromise;
    } finally {
      // Not a later attempt's: `cleanup` forgets this one when the tab's host is revoked, and the next
      // grant starts another without waiting for it
      if (this.injectionPromises.get(tabId) === injectionPromise) {
        this.injectionPromises.delete(tabId);
      }
    }
  }

  /**
   * A page that has not answered within PAGE_PROBE_TIMEOUT_MS, busy as it loads or held by a dialog: its
   * tab gets the content script once it answers the probe, through `injectIfNeeded`, which checks the
   * site again and never injects a second content script. The injection under way ends meanwhile, so it
   * holds back no later one for the tab. Only the tab's latest late probe counts; `cleanup` (the tab
   * closed, its host revoked) and a new page in the tab (`forgetLateProbe`) forget it, and one that never
   * answers (a host the user withheld) starts nothing.
   */
  private injectOnceAnswered(tabId: number, answer: Promise<unknown>): void {
    const settle = (answered: boolean): Promise<InjectionOutcome> | InjectionOutcome => {
      if (this.lateInjections.get(tabId) !== later) {
        return { result: "left_out" };
      }
      this.lateInjections.delete(tabId);
      return answered ? this.injectIfNeeded(tabId) : { result: "left_out" };
    };
    const later: Promise<InjectionOutcome> = answer.then(() => settle(true), () => settle(false));
    this.lateInjections.set(tabId, later);
  }

  /** A new page in the tab: an answer of the page before it starts nothing */
  forgetLateProbe(tabId: number): void {
    this.lateInjections.delete(tabId);
  }

  /**
   * Injects the content script into the tab when its site is enabled, permitted and not injected
   * yet. A tab left with elements of an earlier injection (the extension was updated) is cleaned first.
   * `isCurrent`: false once `cleanup` has forgotten this attempt, which then adds nothing: the next one
   * for the tab, a host revoked then granted again say, runs without waiting for it
   */
  private async _injectIfNeededInternal(tabId: number, isCurrent: () => boolean): Promise<InjectionOutcome> {
    // Check our memory first for performance, but don't trust it completely
    // We'll verify actual injection state in injectContentScript
    if (this.injectedTabs.has(tabId)) {
      // Even if we think it's injected, verify where the manifest's content script does not run:
      // a page reloaded there has none until it is injected again
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.url) {
          const url = new URL(tab.url);
          const hostname = url.hostname;

          // A Custom site, or a host to grant of a Platform (copilot.com, copilot.cloud.microsoft)
          const isCustomSite =
            isHostToGrant(hostname) ||
            enabledCustomSite(await readSiteSettings(), hostname) !== null;

          if (isCustomSite) {
            // For custom sites, verify the content script is actually there
            const isActuallyInjected =
              await this.isContentScriptInjected(tabId);
            if (!isActuallyInjected) {
              // It's not there, remove from our tracking and continue to inject
              this.injectedTabs.delete(tabId);
            } else {
              // It's actually there, we're done
              return { result: "ready" };
            }
          } else {
            // For non-custom sites (manifest-injected sites), trust our tracking
            return { result: "ready" };
          }
        }
      } catch {
        // If we can't verify, trust our tracking
        return { result: "ready" };
      }
    }

    try {
      const ready = (await this.shouldInjectIntoTab(tabId))
        && (await this.injectContentScript(tabId, async () => (await this.shouldInjectIntoTab(tabId)) && isCurrent()));
      return { result: ready ? "ready" : "left_out" };
    } catch (error) {
      // Never thrown: injectContentScript has logged a failure that is not an ordinary event
      const later = this.lateInjections.get(tabId);
      return { result: "failed", cause: getErrorMessage(error), ...(later ? { later } : {}) };
    }
  }

  /** Whether the page the tab shows now is one the content script goes to: its site is on, and granted */
  private async shouldInjectIntoTab(tabId: number): Promise<boolean> {
    const { url } = await chrome.tabs.get(tabId);
    // Don't inject on extension or browser pages
    return url !== undefined && url !== "" && !this.isRestrictedUrl(url) && this.shouldInjectForSite(new URL(url));
  }

  /**
   * Check if URL is restricted (extension pages, chrome:// URLs, etc.)
   */
  private isRestrictedUrl(url: string): boolean {
    const restrictedPatterns = [
      "chrome://",
      "chrome-extension://",
      "moz-extension://",
      "edge-extension://",
      "about:",
      "data:",
      "file://",
      "ftp://",
    ];

    return restrictedPatterns.some((pattern) => url.startsWith(pattern));
  }

  /**
   * Determine if content script should be injected in the page at the given address
   */
  private async shouldInjectForSite(url: URL): Promise<boolean> {
    const { hostname } = url;
    try {
      // First, check if we have the required permission for this page
      const hasPermission = await this.hasPermissionForPage(url);
      if (!hasPermission) {
        return false;
      }

      return isHostnameEnabled(await readSiteSettings(), hostname);
    } catch (error) {
      Logger.error("Error checking site enablement", toError(error), {
        component: "ContentScriptInjector",
        hostname,
      });
      return false;
    }
  }

  /** Whether Chrome granted the page's own origin (isPageGranted); a grant that cannot be read counts as none */
  private async hasPermissionForPage(url: URL): Promise<boolean> {
    // The schemes a site can be granted over: Chrome refuses the pattern of some others
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return false;
    }
    try {
      return await isPageGranted(url);
    } catch (error) {
      Logger.error(
        `[ContentScriptInjector] Error checking permissions for ${url.hostname}`,
        toError(error),
      );
      return false;
    }
  }

  /**
   * Test if we can actually inject into the specific tab (more robust than just checking permissions)
   */
  private async canInjectIntoTab(tabId: number, within?: number): Promise<boolean> {
    try {
      const tab = await chrome.tabs.get(tabId);

      // `loading` alone refuses nothing: the page may stay, and only load a frame it added. The probe
      // below waits until its document is ready
      if (!tab.url || !showsAPageThatStays(tab)) {
        return false;
      }

      // Don't try to inject into restricted URLs
      if (this.isRestrictedUrl(tab.url)) {
        return false;
      }

      // Try to execute a minimal script to test access, in the time of a probe
      await probeTab(tabId, () => true, within);
      return true;
    } catch (error) {
      if (error instanceof LateProbe) {
        this.injectOnceAnswered(tabId, error.answer);
      }
      return false;
    }
  }

  /**
   * Classify injection error types for appropriate handling. `page_gone`: the page the injection was for
   * went away while it ran (`PAGE_GONE_MESSAGES`), an ordinary event that logs nothing
   */
  private classifyInjectionError(
    error: Error,
    tabId: number,
  ):
    | "permission"
    | "tab_access_denied"
    | "orphaned_tab"
    | "network"
    | "page_gone"
    | "security"
    | "unknown" {
    const message = error.message;

    // Check if this is an orphaned tab from before extension reload
    if (
      this.isLikelyOrphanedTab(tabId) &&
      message.includes("tab access denied")
    ) {
      return "orphaned_tab";
    }

    if (message.includes("No permission to inject into")) {
      return "permission";
    }
    if (message.includes("tab access denied") || error instanceof LateProbe) {
      return "tab_access_denied";
    }
    if (message.includes("interrupted by user")) {
      return "network";
    }
    if (PAGE_GONE_MESSAGES.some((pattern) => pattern.test(message))) {
      return "page_gone";
    }
    if (message.includes("violates CSP")) {
      return "security";
    }

    return "unknown";
  }

  /**
   * Check if a tab is likely orphaned from before extension reload
   */
  private isLikelyOrphanedTab(_tabId: number): boolean {
    // If tab was created before extension started, it might be orphaned
    const timeSinceExtensionStart = Date.now() - this.extensionStartTime;
    return timeSinceExtensionStart < ORPHANED_TAB_DETECTION_WINDOW_MS;
  }

  /**
   * Inject the content script into the specified tab, and tells whether the tab has it. `stillWanted` is
   * asked last, once the page has answered, which can take long: false, the script is not added, as for a
   * site turned off meanwhile or a tab moved to another site
   */
  private async injectContentScript(tabId: number, stillWanted?: () => Promise<boolean>, within?: number): Promise<boolean> {
    try {
      // Get tab info for permission double-check
      const tab = await chrome.tabs.get(tabId);
      if (!tab.url) {
        throw new Error("Tab has no URL");
      }

      const url = new URL(tab.url);
      const { hostname } = url;

      // Double-check permissions right before injection
      const hasPermission = await this.hasPermissionForPage(url);
      if (!hasPermission) {
        throw new Error(`No permission to inject into ${hostname}`);
      }

      // More robust check: test if we can actually inject into this specific tab
      const canInject = await this.canInjectIntoTab(tabId, within);
      if (!canInject) {
        throw new Error(
          `Cannot inject into tab ${tabId.toString()} for ${hostname} - tab access denied`,
        );
      }

      // Check if already injected by testing for marker. A page that answers late gets the content
      // script then, never a second one now
      let isAlreadyInjected: boolean;
      try {
        isAlreadyInjected = await this.readInjectionMarker(tabId, within);
      } catch (error) {
        if (error instanceof LateProbe) {
          this.injectOnceAnswered(tabId, error.answer);
        }
        throw new Error(
          `Cannot inject into tab ${tabId.toString()} for ${hostname} - tab access denied`,
        );
      }
      if (isAlreadyInjected) {
        this.injectedTabs.add(tabId);
        return true;
      }

      // Then inject the main content script
      const contentScriptFile = await this.getContentScriptFilename();
      if (stillWanted && !(await stillWanted())) {
        return false;
      }
      const added = chrome.scripting.executeScript({
        target: { tabId },
        files: [contentScriptFile],
      });
      // Only the Element picker, waited for in its form, gives up on a page held since the probes: the page
      // still runs the content script once it is free, and no picker opens then
      await (within === undefined ? added : settledWithin(tabId, added, within));
      this.injectedTabs.add(tabId);
      return true;
    } catch (error) {
      const hostname = await this.getTabHostname(tabId);

      // Classify error and handle appropriately
      const errorType = this.classifyInjectionError(toError(error), tabId);

      switch (errorType) {
        case "permission":
          // Expected for most sites - suppress logging for cleaner console
          break;
        case "orphaned_tab":
          // Expected after extension reload - suppress logging and mark as orphaned
          this.orphanedTabs.add(tabId);
          break;
        case "tab_access_denied":
          // Log warning for unexpected access issues (not orphaned tabs)
          if (!this.isLikelyOrphanedTab(tabId)) {
            Logger.warn(`Tab access denied for tab ${tabId.toString()}`, {
              component: "ContentScriptInjector",
              hostname,
              tabId,
            });
          }
          break;
        case "network":
        case "page_gone":
          // Transient errors - suppress logging
          break;
        case "security":
        case "unknown":
        default:
          // Unexpected errors - always log
          Logger.error(
            `Unexpected injection failure for tab ${tabId.toString()}`,
            toError(error),
            { component: "ContentScriptInjector", hostname, errorType },
          );
          break;
      }

      throw error;
    }
  }

  /**
   * Check if content script is already injected in the tab
   * Also performs cleanup of orphaned DOM elements from previous injections
   * False when the tab cannot be read, or is not read within PAGE_PROBE_TIMEOUT_MS
   */
  isContentScriptInjected(tabId: number): Promise<boolean> {
    return this.readInjectionMarker(tabId).catch(() => false);
  }

  /** As isContentScriptInjected, but rejects with a LateProbe when the page has not answered in the time of a probe (probeTab) */
  private async readInjectionMarker(tabId: number, within?: number): Promise<boolean> {
    try {
      const [result] = await probeTab(tabId, () => {
          const isInjected =
            (window as { __promptLibraryInjected?: boolean })
              .__promptLibraryInjected === true;

          // If not injected, clean up any orphaned DOM elements from previous extension versions
          if (!isInjected) {
            try {
              // Remove any orphaned icons
              const orphanedIcons = document.querySelectorAll(
                ".prompt-library-cleanup-target, [data-prompt-library-icon]",
              );
              orphanedIcons.forEach((icon) => {
                try {
                  icon.remove();
                } catch {
                  // Element might already be removed
                }
              });

              // Remove any orphaned selectors: the shadow host of the Prompt selector
              // (SELECTOR_HOST_ID in src/content/selector/controller.ts; this function runs in
              // the page and cannot import it), and the selector of versions before it
              const orphanedSelectors = document.querySelectorAll(
                "#mpm-prompt-selector, .prompt-library-selector",
              );
              orphanedSelectors.forEach((selector) => {
                try {
                  selector.remove();
                } catch {
                  // Element might already be removed
                }
              });

              // Return cleanup info along with injection status
              return {
                isInjected: false,
                orphanedElements:
                  orphanedIcons.length + orphanedSelectors.length,
              };
            } catch {
              return { isInjected: false, orphanedElements: 0 };
            }
          }

          return { isInjected: true, orphanedElements: 0 };
      }, within);

      if (typeof result.result === "boolean") {
        // Legacy response format
        return result.result;
      } else if (result.result && typeof result.result === "object") {
        // New response format with cleanup info
        const { isInjected } = result.result as {
          isInjected: boolean;
          orphanedElements: number;
        };
        // Silent cleanup - no logging needed for expected orphaned element removal
        return isInjected;
      }

      return false;
    } catch (error) {
      if (error instanceof LateProbe) {
        throw error;
      }
      return false;
    }
  }

  /**
   * A click on the toolbar icon, on the page at `pageUrl`: adds the content script where a page load does,
   * on a page Chrome granted whose site is on. Returns whether Chrome refuses it on the http page of a
   * Custom site that is on, which the user can put right; it is false anywhere else.
   */
  async injectOnActionClick(tabId: number, pageUrl: string): Promise<boolean> {
    const url = new URL(pageUrl);
    if (await this.hasPermissionForPage(url)) {
      if (isHostnameEnabled(await readSiteSettings(), url.hostname)) {
        await this.forceInjectContentScript(tabId, () => this.shouldInjectIntoTab(tabId));
      }
      return false;
    }
    return url.protocol === "http:" && enabledCustomSite(await readSiteSettings(), url.hostname) !== null;
  }

  /**
   * Injects the content script even into a tab tracked as injected, and whatever the Site settings say:
   * for the Element picker, which picks on a site not added yet, and on a click on the toolbar icon, which
   * checks them itself (`injectOnActionClick`), once more through `stillWanted`. The other callers, an
   * install or an update and the REQUEST_PERMISSION and REQUEST_INJECTION messages among them, go through
   * `injectIfNeeded`. Only where the extension holds the host permission for the tab's page
   * (`injectContentScript`). A failure comes back with `error`, the advice shown to the user who picks,
   * and `cause`, what failed, as thrown: the advice is written for a click (an orphaned tab's "refresh
   * this tab"), the cause holds wherever the injection was asked from. `within`: the time each of its
   * probes gives the page (probeTab)
   */
  async forceInjectContentScript(
    tabId: number,
    stillWanted?: () => Promise<boolean>,
    within?: number,
  ): Promise<{ success: boolean; error?: string; cause?: string }> {
    try {
      // Remove from injected and orphaned tabs to force re-injection
      this.injectedTabs.delete(tabId);
      this.orphanedTabs.delete(tabId);
      return { success: await this.injectContentScript(tabId, stillWanted, within) };
    } catch (error) {
      const hostname = await this.getTabHostname(tabId);
      const errorType = this.classifyInjectionError(toError(error), tabId);
      const cause = getErrorMessage(error);

      // Handle different error types appropriately
      switch (errorType) {
        case "permission":
          return {
            success: false,
            error: `Permission required for ${hostname}. Please grant permission to use the extension on this site.`,
            cause,
          };
        case "orphaned_tab":
          return {
            success: false,
            error: `Please refresh this tab and try again. The extension was recently reloaded.`,
            cause,
          };
        case "tab_access_denied":
          return {
            success: false,
            error: `Cannot access this tab. Please refresh the page and try again.`,
            cause,
          };
        case "page_gone":
          return {
            success: false,
            error: `Tab is no longer available.`,
            cause,
          };
        default:
          // Log unexpected errors
          Logger.error(
            `Force injection failed for tab ${tabId.toString()}`,
            toError(error),
            { component: "ContentScriptInjector", hostname, errorType },
          );
          return {
            success: false,
            error: getErrorMessage(error),
            cause,
          };
      }
    }
  }

  /** The attempts of every tab as they are now, for a `cleanup` that comes later */
  attemptsUnderWay(): { injections: Map<number, Promise<InjectionOutcome>>; late: Map<number, Promise<InjectionOutcome>> } {
    return { injections: new Map(this.injectionPromises), late: new Map(this.lateInjections) };
  }

  /**
   * Clean up injection tracking for a tab: it is closed, or its host was revoked. Of its attempts, only
   * those in `attempts` are forgotten: one started since may be for another page the tab went to, and goes
   * on. That the tab was injected is read again from its page (`readInjectionMarker`)
   */
  cleanup(tabId: number, attempts = this.attemptsUnderWay()): void {
    this.injectedTabs.delete(tabId);
    this.orphanedTabs.delete(tabId);
    if (this.injectionPromises.get(tabId) === attempts.injections.get(tabId)) {
      this.injectionPromises.delete(tabId);
    }
    if (this.lateInjections.get(tabId) === attempts.late.get(tabId)) {
      this.lateInjections.delete(tabId);
    }
  }

  /**
   * The content script loader the manifest names (crxjs writes it as assets/index.ts-loader-<hash>.js).
   *
   * Chrome reads the manifest once, when it loads the extension: after a rebuild that Chrome has not
   * reloaded, the manifest still names a loader that is no longer on disk, and only a reload helps.
   */
  private async getContentScriptFilename(): Promise<string> {
    const contentScriptPath =
      chrome.runtime.getManifest().content_scripts?.[0]?.js?.[0];
    if (!contentScriptPath) {
      throw new Error("The extension manifest declares no content script");
    }

    try {
      await fetch(chrome.runtime.getURL(contentScriptPath));
      return contentScriptPath;
    } catch {
      Logger.warn("Content script named by the manifest is not on disk", {
        component: "ContentScriptInjector",
        contentScriptPath,
      });
      throw new Error(STALE_BUILD_ERROR);
    }
  }

  /**
   * Get injection status for debugging
   */
  getInjectionStatus(): {
    injectedTabs: number[];
    activePromises: number[];
    orphanedTabs: number[];
    extensionUptime: number;
  } {
    return {
      injectedTabs: Array.from(this.injectedTabs),
      activePromises: Array.from(this.injectionPromises.keys()),
      orphanedTabs: Array.from(this.orphanedTabs),
      extensionUptime: Date.now() - this.extensionStartTime,
    };
  }

  /**
   * Get hostname for a tab (helper for error reporting)
   */
  private async getTabHostname(tabId: number): Promise<string> {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.url) {
        return new URL(tab.url).hostname;
      }
    } catch {
      // Tab might have been closed or is inaccessible
    }
    return "unknown";
  }
}

// Create global injector instance
const injector = new ContentScriptInjector();

// Interface mode types
type InterfaceMode = "popup" | "sidepanel";

// ===============================
// TAB LIFECYCLE MANAGEMENT
// ===============================

// Inject when tab is updated (navigation)
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "loading") {
    injector.forgetLateProbe(tabId);
  }
  if (changeInfo.status === "complete" && tab.url) {
    void injector.injectIfNeeded(tabId);
  }
});

// Clean up when tab is closed
chrome.tabs.onRemoved.addListener((tabId) => {
  injector.cleanup(tabId);
  forgetPickerSession(tabId);
  forgetPlacementTab(tabId, null);
});

// ===============================
// PAGES THE USER GRANTS
// ===============================

/**
 * The page of a tab, when only a grant of the user lets the extension in: a host to grant, a Custom site, a
 * page the Element picker is on. Null for a Platform's page the manifest lists, whose access nothing here
 * follows, and for a page of another scheme than http and https, which no site is granted over
 */
function pageToGrant(url: string | undefined): URL | null {
  try {
    const page = new URL(url ?? "");
    return (page.protocol === "https:" || page.protocol === "http:") && !isManifestHost(page.hostname) ? page : null;
  } catch {
    // No address yet, or none that parses
    return null;
  }
}

/**
 * Tells the content script of a tab whether the page of `origin` is granted, and waits until it heard it, at most
 * PAGE_PROBE_TIMEOUT_MS: a page held by a dialog (`alert()`) or frozen answers nothing until it is
 * free. It then hears every message sent meanwhile, in the order they were sent, and so ends on the
 * last one. A tab with no content script hears nothing, and one that shows another page by then leaves
 * a word on the origin before.
 */
async function tellHostGrant(tabId: number, origin: string, granted: boolean): Promise<void> {
  const message: HostGrantChangedMessage = { type: "HOST_GRANT_CHANGED", origin, granted };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    chrome.tabs.sendMessage(tabId, message).catch(() => undefined),
    new Promise((resolve) => { timer = setTimeout(resolve, PAGE_PROBE_TIMEOUT_MS); }),
  ]);
  clearTimeout(timer);
}

/**
 * Brings each open tab at a page to grant (pageToGrant) in line with the grant of its own origin as
 * Chrome holds it now, the tabs side by side: one that does not answer holds back no other. Not the tabs
 * of the Custom sites of the Site settings alone: a site being added is not there yet, and one removed can
 * be added again, its content script still in its page (My-Prompt-Manager-1k9a).
 * Its content script hears it first (`granted: false` stops it, `granted: true` starts again one a
 * revoke stopped), so a revoke reaches the page whatever an injection does next: Chrome may never
 * settle a script run in a tab at a host the user withheld (site access "On click", or the toggle in
 * chrome://extensions), even once the host is granted again. Granted: the tab then gets the content
 * script if it has none and the Site settings have its site on; the pass does not wait for that
 * injection, which runs on its own (one at a time per tab, `injectIfNeeded`), so it does not hold
 * back the next pass. An injection that starts its content script later asks for the grant itself
 * (`GET_HOST_GRANT`). Not granted: the tab is forgotten first, so the next grant injects or starts it
 * again, and a tab that moves to a granted host while its old page is waited for gets the content
 * script there. The Element picker open there closes, and its pick ends as when the tab closes, told to
 * the page that asked (My-Prompt-Manager-u2e2).
 */
async function applyHostGrantsToOpenTabs(): Promise<void> {
  // Before the tabs are listed: each of these is for the page listed below, or one before it
  const attempts = injector.attemptsUnderWay();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(async ({ id: tabId, url }) => {
    const page = pageToGrant(url);
    if (tabId === undefined || page === null) {
      return;
    }
    try {
      const granted = await isPageGranted(page);
      if (!granted) {
        // Before the wait for its page: a tab that moves meanwhile keeps the injection its new page started
        injector.cleanup(tabId, attempts);
      }
      // A tab that went to another site, or closed, as Chrome answered: that page has its own grant, which it
      // reads as it loads. One that goes after this look leaves the message, which names the origin
      const tab = await chrome.tabs.get(tabId).catch(() => undefined);
      if (!tab || pageToGrant(tab.url)?.origin !== page.origin) {
        return;
      }
      if (!granted) {
        forgetPickerSession(tabId);
        void deactivatePicker(tabId, undefined);
      }
      await tellHostGrant(tabId, page.origin, granted);
      // One discarded, or leaving for another page, gets its script as its next page loads
      if (granted && showsAPageThatStays(tab)) {
        void injector.injectIfNeeded(tabId);
      }
    } catch (error) {
      // The other tabs still follow their grant
      Logger.warn("Could not follow the grant of the page in a tab", {
        component: "Background",
        tabId,
        hostname: page.hostname,
        error: getErrorMessage(error),
      });
    }
  }));
}

// The passes run one after the other, each reading the permissions when it starts: the last one
// follows the last change, so a tab never ends on a grant older than the one Chrome holds. A page
// that does not answer holds back the next pass for PAGE_PROBE_TIMEOUT_MS at most (`tellHostGrant`)
let hostGrantPasses: Promise<void> = Promise.resolve();

/** Runs a pass over the open tabs at pages to grant after the ones before it; a failure is logged */
function followHostGrants(): Promise<void> {
  const run = hostGrantPasses.then(applyHostGrantsToOpenTabs).catch((error: unknown) => {
    Logger.error("Could not follow the grants of the user in the open tabs", toError(error), {
      component: "Background",
    });
  });
  hostGrantPasses = run;
  return run;
}

// The user grants or revokes a host from Settings, chrome://extensions or Chrome's site access menu, one
// by one or all sites at once: every grant goes through Chrome, which tells the service worker
chrome.permissions.onAdded.addListener(() => {
  void followHostGrants();
});
chrome.permissions.onRemoved.addListener(() => {
  void followHostGrants();
});

/** Answers a content script that asks, as it starts, whether its tab's page is granted */
async function handleGetHostGrant(
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: HostGrantAnswer) => void,
): Promise<void> {
  const page = pageToGrant(sender.tab?.url);
  if (page === null) {
    sendResponse({ error: "Not a tab at a page to grant" });
    return;
  }
  try {
    sendResponse({ granted: await isPageGranted(page) });
  } catch (error) {
    sendResponse({ error: getErrorMessage(error) });
  }
}

// A tab whose page Chrome swapped (a prerender, a discard) gets a new id: its placement on the
// Platform the new page is on goes with it, whatever order Chrome tells the swap and the new URL in;
// its placements on other Platforms are forgotten
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  void movePlacementTab(removedTabId, addedTabId);
});

async function movePlacementTab(removedTabId: number, addedTabId: number): Promise<void> {
  try {
    const tab = await chrome.tabs.get(addedTabId).catch(() => undefined);
    const hostname = repairablePlatformHostname(tab?.url);
    if (hostname) {
      await moveIconPlacementTab(removedTabId, addedTabId, hostname);
    }
  } catch (error) {
    Logger.warn("Could not move the icon placement of a replaced tab", { component: "Background", addedTabId, removedTabId, error: getErrorMessage(error) });
  }
  forgetPlacementTab(removedTabId, null);
}

// A tab that leaves a Platform no longer keeps its icon placement repair
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url !== undefined) {
    forgetPlacementTab(tabId, repairablePlatformHostname(changeInfo.url));
  }
});

/** Forgets the icon placement of a tab, but on the Platform it is on now */
function forgetPlacementTab(tabId: number, keepHostname: string | null): void {
  forgetIconPlacementTab(tabId, keepHostname).catch((error: unknown) => {
    Logger.warn("Could not forget the icon placement of a tab", {
      component: "Background",
      tabId,
      error: getErrorMessage(error),
    });
  });
}

// Inject when the extension icon is clicked (side panel mode; in popup mode Chrome opens the popup
// instead). The click grants no access of its own: only a page the extension holds the host
// permission for gets the script, and only while its site is on
chrome.action.onClicked.addListener(({ id: tabId, url, windowId }) => {
  if (tabId === undefined || !url) {
    return;
  }
  const refused = injector.injectOnActionClick(tabId, url).catch((error: unknown) => {
    Logger.error("Failed to inject on a toolbar click", toError(error), {
      component: "Background",
      tabId,
      url,
    });
    return false;
  });
  lastActionClicks.set(windowId, refused);
  void refused.then((isRefused) => (isRefused ? tellSidePanelsOfRefusedClick() : undefined));
});

/**
 * The last click of each window, until its side panel has asked about it: whether Chrome refused it on the
 * http page of a Custom site that is on, for the side panel to say how to give access
 * (src/services/siteAccessNotice.ts). The last click alone counts, whichever is answered first: an earlier
 * one is of another page. In memory, so written nowhere: a side panel already open is told at once, and the
 * one the click opens asks as it is drawn, long before Chrome stops an idle service worker (30 s)
 */
const lastActionClicks = new Map<number, Promise<boolean>>();

/** The word on a window's last click, given once, and not if a later click came while Chrome was answering this one */
async function handleTakeRefusedClick(windowId: number | undefined, sendResponse: (response: { refused: boolean }) => void): Promise<void> {
  const click = windowId === undefined ? undefined : lastActionClicks.get(windowId);
  if (windowId === undefined || click === undefined) {
    sendResponse({ refused: false });
    return;
  }
  const refused = await click;
  const isStillLast = lastActionClicks.get(windowId) === click;
  if (isStillLast) {
    lastActionClicks.delete(windowId);
  }
  sendResponse({ refused: refused && isStillLast });
}

// Initialize the extension on service worker start
void (async () => {
  try {
    const mode = await getInterfaceMode();
    await updateActionBehavior(mode);
  } catch (error) {
    Logger.error("Error during initial setup", toError(error), {
      component: "Background",
      phase: "initialization",
      action: "updateActionBehavior",
    });
  }
})();

/** The picker window of the Custom site flow, and the tab it picks in */
interface PickerWindow {
  windowId: number | null;
  originalTabId: number | null;
}

const PICKER_WINDOW_KEY = "pickerWindow";
const NO_PICKER_WINDOW: PickerWindow = { windowId: null, originalTabId: null };
let pickerWindowUpdates: Promise<void> = Promise.resolve();

/**
 * The picker window, in chrome.storage.session like the picker sessions, so that after a service
 * worker restart a pick still brings the window back to the front. Its closing forgets it, and ends no
 * pick: each page holds its own, on the tab (src/utils/holdPick.ts, My-Prompt-Manager-r8cr).
 */
const pickerWindow = {
  async read(): Promise<PickerWindow> {
    const stored: unknown = (await chrome.storage.session.get(PICKER_WINDOW_KEY))[PICKER_WINDOW_KEY];
    if (typeof stored !== "object" || stored === null) {
      return NO_PICKER_WINDOW;
    }
    const { windowId, originalTabId } = stored as Record<string, unknown>;
    return {
      windowId: typeof windowId === "number" ? windowId : null,
      originalTabId: typeof originalTabId === "number" ? originalTabId : null,
    };
  },
  /** Records a window just opened as the picker window; returns the one it replaces */
  async replace(opened: PickerWindow): Promise<PickerWindow> {
    let replaced = NO_PICKER_WINDOW;
    await changePickerWindow((current) => {
      replaced = current;
      return opened;
    });
    return replaced;
  },
  /** Puts back the picker window that window `windowId` replaced; a window opened since keeps its record */
  async putBack(windowId: number | null, replaced: PickerWindow): Promise<void> {
    await changePickerWindow((current) => (current.windowId === windowId ? replaced : null));
  },
  /** Forgets the tab it picks in if it is this one: a picker window opened since for another tab keeps its own */
  async forgetTabIf(tabId: number): Promise<void> {
    await changePickerWindow((current) => (current.originalTabId === tabId ? { originalTabId: null } : null));
  },
  /** Forgets the picker window if it is this one, in one change: a window opened since keeps its record */
  async forgetIf(windowId: number): Promise<void> {
    await changePickerWindow((current) => (current.windowId === windowId ? NO_PICKER_WINDOW : null));
  },
};

/** Runs a change of the picker window after the ones before it, so none is lost or undone; one that returns null writes nothing */
function changePickerWindow(change: (current: PickerWindow) => Partial<PickerWindow> | null): Promise<void> {
  const run = pickerWindowUpdates.then(async () => {
    const current = await pickerWindow.read();
    const fields = change(current);
    if (fields === null) {
      return;
    }
    const next = { ...current, ...fields };
    if (next.windowId === null && next.originalTabId === null) {
      await chrome.storage.session.remove(PICKER_WINDOW_KEY);
      return;
    }
    await chrome.storage.session.set({ [PICKER_WINDOW_KEY]: next });
  });
  pickerWindowUpdates = run.catch(() => undefined);
  return run;
}

// Message types for element picker and injection
interface BackgroundMessage {
  type:
    | "START_ELEMENT_PICKER"
    | "STOP_ELEMENT_PICKER"
    | "ELEMENT_SELECTED"
    | "PICKER_CANCELLED"
    | "OPEN_PICKER_WINDOW"
    | "GET_INTERFACE_MODE"
    | "REQUEST_INJECTION"
    | "REQUEST_PERMISSION"
    | "PROMPT_USAGE_INCREMENT"
    | "ICON_PLACEMENT_REPORTED"
    | "TAKE_REFUSED_CLICK"
    | HostGrantQuestion["type"];
  /** PICKER_CANCELLED, ELEMENT_SELECTED: the start whose picker the page cancelled, or the element comes from */
  attempt?: string;
  data?: {
    /** START_ELEMENT_PICKER: the built-in Platform the pick places the icon for */
    repairHostname?: string;
    /** ICON_PLACEMENT_REPORTED: how the content script placed the icon */
    placement?: PlacementReport;
    fingerprint?: ElementFingerprint; // Element fingerprint for robust identification
    selector?: string;
    elementType?: string;
    elementInfo?: Record<string, unknown>;
    hostname?: string;
    tabId?: number;
    origins?: string[];
    promptId?: string;
    /** START_ELEMENT_PICKER, OPEN_PICKER_WINDOW: the name the extension page gives its pick (pickIdOf); STOP_ELEMENT_PICKER: the one pick to end */
    pickId?: unknown;
    /** PROMPT_USAGE_INCREMENT: what the Prompt selector's read said of `promptId` (handlePromptUsageIncrement) */
    asRead?: unknown;
    /** TAKE_REFUSED_CLICK: the window of the side panel that asks */
    windowId?: number;
  };
}

// Handle messages from popup and content scripts
chrome.runtime.onMessage.addListener(
  (message: BackgroundMessage, sender, sendResponse) => {
    switch (message.type) {
      case "START_ELEMENT_PICKER":
        void handleStartElementPicker(
          message.data?.tabId,
          sender,
          sendResponse,
          message.data?.repairHostname,
          pickIdOf(message.data?.pickId),
        );
        break;

      case "OPEN_PICKER_WINDOW":
        void handleOpenPickerWindow(message.data?.tabId, pickIdOf(message.data?.pickId), sendResponse);
        break;

      case "ELEMENT_SELECTED":
        void handleElementSelected(message.data, message.attempt, sender, sendResponse);
        break;

      case "PICKER_CANCELLED":
        // From the picker in a tab (Escape, or its page unloading): only that tab's pick ends
        if (sender.tab?.id !== undefined) {
          void handlePickerCancelled(sender.tab.id, message.attempt, sendResponse);
          break;
        }
        void handleStopElementPicker(undefined, sender, sendResponse);
        break;

      case "STOP_ELEMENT_PICKER":
        if (message.data?.pickId !== undefined) {
          void handleEndPick(message.data.pickId, sendResponse);
          break;
        }
        void handleStopElementPicker(undefined, sender, sendResponse);
        break;

      case "GET_INTERFACE_MODE":
        void handleGetInterfaceMode(sendResponse);
        break;

      case "REQUEST_INJECTION":
        void handleRequestInjection(message.data?.tabId, sendResponse);
        break;

      case "REQUEST_PERMISSION":
        void handleRequestPermission(message.data?.origins || [], sendResponse);
        break;

      case "PROMPT_USAGE_INCREMENT":
        void handlePromptUsageIncrement(message.data, sendResponse);
        break;

      case "GET_HOST_GRANT":
        void handleGetHostGrant(sender, sendResponse);
        break;

      case "ICON_PLACEMENT_REPORTED":
        void handleIconPlacementReported(message.data?.placement, sender, sendResponse);
        break;

      case "TAKE_REFUSED_CLICK":
        void handleTakeRefusedClick(message.data?.windowId, sendResponse);
        break;

      default:
        break;
    }

    // Return true to indicate async response
    return true;
  },
);

/**
 * A content script placed the icon on a built-in Platform: kept for Settings, which offers to
 * place the icon while it is on the Anchored overlay. The hostname is the sender tab's, never one
 * the message names.
 */
async function handleIconPlacementReported(
  placement: PlacementReport | undefined,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: PlacementReportResponse) => void,
) {
  // A prerendered page is not the tab's page yet: its sender tab is the page it may replace
  if (sender.documentLifecycle === "prerender") {
    sendResponse({ success: false, error: "Not the tab's page yet" });
    return;
  }
  const hostname = repairablePlatformHostname(sender.tab?.url);
  if (!hostname || !isPlacementReport(placement)) {
    sendResponse({ success: false, error: "Not a placement report of a built-in platform", permanent: true });
    return;
  }
  try {
    await changeIconPlacementRepairs({ type: "reportPlacement", hostname, placement, tabId: sender.tab?.id });
    sendResponse({ success: true });
  } catch (error) {
    Logger.error("Failed to record the icon placement", toError(error), {
      component: "Background",
      hostname,
    });
    sendResponse({ success: false, error: getErrorMessage(error) });
  }
}

/**
 * Gives the content script to the tab of a Custom site a page of the extension just saved, if the Site
 * settings still have the site on: one turned off or removed since gets nothing in its tab. The answer
 * waits for no tab, as handleRequestPermission's
 */
async function handleRequestInjection(
  tabId: number | undefined,
  sendResponse: (response?: { success: boolean; error?: string }) => void,
) {
  let targetTabId = tabId;

  try {
    if (!targetTabId) {
      const tabs = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tabs.length > 0 && tabs[0]?.id) {
        targetTabId = tabs[0].id;
      }
    }

    if (!targetTabId) {
      sendResponse({ success: false, error: "No valid tab found" });
      return;
    }

    void injector.injectIfNeeded(targetTabId);
    sendResponse({ success: true });
  } catch (error) {
    Logger.error("Manual injection failed", toError(error), {
      component: "Background",
      tabId: targetTabId,
    });
    sendResponse({ success: false, error: getErrorMessage(error) });
  }
}

/**
 * A page of the extension says Chrome granted it these origins: each open tab of them whose site is on
 * gets the content script, with no reload. Chrome is not asked again: that needs the click's user
 * activation, 5 s, often gone by the time a person answers Chrome's prompt, and it logged an error for
 * a site granted (My-Prompt-Manager-uyew). What the message says is checked instead, and the Site
 * settings are read now, so a site turned off or removed while Chrome asked gets nothing in its tabs.
 * Chrome matches the tabs to the origins, scheme included and every port; one that leaves for another
 * page gets the script on that page (chrome.tabs.onUpdated). The answer waits for no tab: the page of
 * the extension waits for it before it saves the site, and a tab held by a dialog answers no script while
 * it is open.
 */
async function handleRequestPermission(
  origins: string[],
  sendResponse: (response?: { success: boolean; error?: string }) => void,
) {
  try {
    // Chrome holds "no origin" as granted, and a query for the tabs of none finds them all
    const granted = origins.length > 0 && (await chrome.permissions.contains({ origins }));

    if (granted) {
      for (const tab of await chrome.tabs.query({ url: origins })) {
        if (tab.id !== undefined && showsAPageThatStays(tab)) {
          void injector.injectIfNeeded(tab.id);
        }
      }

      // Under the lock Clear All Data takes too: of two requests at once, from two windows, neither writes back a list
      // read before the other's write, nor one read before a clear (My-Prompt-Manager-x1fg)
      await withGrantedPermissionsLock(async () => {
        // At a hostname no stored site has, the record first drops what Chrome no longer holds: a site is being added
        // there, and its row would say that what was taken back of one removed since is off (My-Prompt-Manager-tr4z).
        // A read that fails drops nothing
        const customSites = await readSiteSettings().then((stored) => stored.customSites, () => null);
        const isBeingAdded = (hostname: string) =>
          customSites !== null && origins.some((origin) => origin.split("/")[2] === hostname) && !customSites.some((site) => site.hostname === hostname);

        // Store the permission grant for tracking: last, so a write that fails costs the tabs nothing
        const settings = await chrome.storage.local.get(["grantedPermissions"]);
        const allowed = (settings.grantedPermissions as string[] | undefined) || [];
        const kept = await Promise.all(allowed.map(async (origin) =>
          !isBeingAdded(origin.split("/")[2]) || (await chrome.permissions.contains({ origins: [origin] }).catch(() => true))));
        const grantedPermissions = allowed.filter((_origin, index) => kept[index]);

        for (const origin of origins) {
          if (!grantedPermissions.includes(origin)) {
            grantedPermissions.push(origin);
          }
        }

        await chrome.storage.local.set({ grantedPermissions });
      });
    }

    sendResponse({ success: granted });
  } catch (error) {
    Logger.error("Could not follow up a permission granted", toError(error), {
      component: "Background",
      origins,
    });
    sendResponse({ success: false, error: getErrorMessage(error) });
  }
}

/**
 * An Insertion the content script reports (PROMPT_USAGE_INCREMENT): `promptId`, the Platform, the Prompt's Category,
 * and, optionally, `asRead`, what the Prompt selector's read said of the id (`{ bearers, rank, createdAt }`,
 * PromptIdAsRead, My-Prompt-Manager-idcm). The use counts on the Prompt the id and `asRead` name: while two Prompts
 * share the id, storage refusing their new ids, the one of its rank among them. A message without `asRead`, sent by
 * the content script of an earlier Release still running in an open tab, counts on the first, as before. One whose
 * `asRead` cannot be read (readPromptIdAsRead) counts nowhere: the first may not be the Prompt inserted.
 *
 * The usage event is recorded under the id only when the id names the Prompt in every read, as it names the first
 * of those that share it: Analytics counts an event on the Prompt its id names, and the later one takes an id of
 * its own once storage has room, so its use under the shared id would count on the first. A later one's use is
 * counted on the Prompt alone. A use whose Prompt the id and `asRead` no longer name, its read out of date
 * (PromptChangedError), counts nowhere, and so does one whose Prompt is no longer in the Library, deleted or cleared
 * since the Prompt selector opened: neither records an event (My-Prompt-Manager-j89d).
 */
async function handlePromptUsageIncrement(
  data: { promptId?: string; platform?: PlatformType; categoryId?: string | null; asRead?: unknown } | undefined,
  sendResponse: (response?: { success: boolean; error?: string }) => void,
) {
  const promptId = data?.promptId;
  const platform = data?.platform;
  const categoryId = data?.categoryId ?? null;

  if (!promptId) {
    sendResponse({ success: false, error: "Prompt ID is required" });
    return;
  }

  const asRead = readPromptIdAsRead(data?.asRead);
  if (data?.asRead !== undefined && asRead === undefined) {
    Logger.warn("Use not counted: the message's asRead cannot be read, so the Prompt inserted is not known", {
      component: "Background",
      promptId,
      platform,
    });
    sendResponse({ success: false, error: "The Prompt inserted cannot be told from the message" });
    return;
  }
  const laterUnderItsId = asRead !== undefined && asRead.rank > 0;

  try {
    const usageTracker = UsageTracker.getInstance();
    // The event waits for the count, which tells whether the Prompt is there. Counted, or refused by storage for lack
    // of room, the Prompt found and inserted: recorded. Any other failure records none
    const counted = storageManager.incrementUsageCount(promptId, asRead);
    const recorded = platform && !laterUnderItsId
      ? counted.then(
        () => usageTracker.record(promptId, platform, categoryId),
        (error: unknown) => ((error as Partial<AppError> | null)?.type === "STORAGE_QUOTA_EXCEEDED"
          ? usageTracker.record(promptId, platform, categoryId)
          : undefined)
      )
      : Promise.resolve();
    await Promise.all([counted, recorded]);
    sendResponse({ success: true });
  } catch (error) {
    if (error instanceof PromptChangedError) {
      Logger.info("Use not counted: the Prompt inserted is no longer the one its id names", {
        component: "Background",
        promptId,
        platform,
      });
      sendResponse({ success: false, error: getErrorMessage(error) });
      return;
    }
    Logger.error("Failed to increment prompt usage", toError(error), {
      component: "Background",
      promptId,
      platform,
    });
    sendResponse({ success: false, error: getErrorMessage(error) });
  }
}

// How long the log of injectIntoOpenTabs waits for the open tabs' pages to answer
const OPEN_TABS_LOG_WAIT_MS = 10_000;

/**
 * Gives the content script to each open tab of a site the extension works on, as the extension
 * starts in it. After an update, the tabs' content scripts are orphaned: this handles them gracefully.
 * After a first install, a tab opened before has none: Chrome runs a manifest's content scripts only
 * in pages loaded after the extension, and the Welcome tells a new user to type // in their AI chat
 * (decision D1, My-Prompt-Manager-ojz.19), so that chat must answer without a reload. On a fresh
 * install no Site settings are stored (the defaults apply) and no icon placement either, so the
 * count of the placement reports below does nothing. A host to grant that the user has not granted
 * is left out: the extension cannot run there.
 * Every tab's attempt starts at once: a page held by a dialog answers no script until the dialog is
 * closed, and holds no other tab (My-Prompt-Manager-uyew). Only the log waits, 10 s at most, and that
 * tab still gets its script once its page answers, while this service worker runs: Chrome stopped it 6
 * minutes into an alert(). A site turned off since the pass began counts nowhere.
 * Its logs are worded for both reasons (My-Prompt-Manager-2dqm): a first install has no orphaned tab
 * and re-injects nothing, and a tab that already has the content script is ready without an injection.
 * A tab it could not inject into is logged with its state as queried and what failed, not with the
 * advice a click on the toolbar icon shows: within 10s of the worker's start, which an install always is, a tab
 * with no page that stays (discarded by Memory Saver, or leaving for another page) is classed as orphaned
 * by an update, and that advice says the extension was reloaded.
 */
async function injectIntoOpenTabs(reason: "install" | "update"): Promise<void> {
  try {
    const allEnabledHosts = await reachableHostnames(enabledHostnames(await readSiteSettings()));

    // Every open tab of a site the extension works on gets the content script
    const tabs = await chrome.tabs.query({});
    await expectPlacementReports(async () => ({ tabs, enabledHosts: allEnabledHosts }));
    const injectionResults: Array<{
      tabId: number;
      hostname: string;
      status?: string;
      discarded: boolean;
      outcome?: InjectionOutcome;
    }> = [];
    const attempts: Promise<void>[] = [];

    for (const tab of tabs) {
      const tabId = tab.id;
      if (tabId && tab.url) {
        try {
          const url = new URL(tab.url);
          const hostname = url.hostname;

          if (allEnabledHosts.includes(hostname)) {
            const injection: (typeof injectionResults)[number] = {
              tabId,
              hostname,
              status: tab.status,
              discarded: tab.discarded === true,
            };
            injectionResults.push(injection);
            // A failure comes back as an outcome, the tab orphaned by an update among them. That of a page
            // that has not answered yet is what the attempt made once it answers comes to
            attempts.push((async () => {
              let outcome = await injector.injectIfNeeded(tabId);
              while (outcome.result === "failed" && outcome.later) {
                outcome = await outcome.later;
              }
              injection.outcome = outcome;
            })());
          }
        } catch {
          // Invalid URL, skip
          continue;
        }
      }
    }

    let logWait: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(attempts),
      new Promise((resolve) => {
        logWait = setTimeout(resolve, OPEN_TABS_LOG_WAIT_MS);
      }),
    ]);
    clearTimeout(logWait);

    // A warning only when a tab could not get the content script, each with its state and what failed
    const wantedInjections = injectionResults.filter(({ outcome }) => outcome?.result !== "left_out");
    const failedInjections = wantedInjections.flatMap(({ outcome, ...tab }) => {
      if (!outcome) {
        return [{ ...tab, cause: `The page has run no script in ${(OPEN_TABS_LOG_WAIT_MS / 1000).toString()} s` }];
      }
      return outcome.result === "failed" ? [{ ...tab, cause: outcome.cause }] : [];
    });
    if (failedInjections.length > 0) {
      Logger.warn(
        `Could not inject the content script into ${failedInjections.length.toString()} of ${wantedInjections.length.toString()} open tabs after extension ${reason}`,
        {
          component: "ContentScriptInjector",
          failedCount: failedInjections.length,
          totalTabs: wantedInjections.length,
          failedTabs: failedInjections,
        },
      );
    } else if (wantedInjections.length > 0) {
      Logger.info(
        `Content script ready in ${wantedInjections.length.toString()} open tabs after extension ${reason}`,
        {
          component: "ContentScriptInjector",
          totalTabs: wantedInjections.length,
        },
      );
    }
  } catch (error) {
    Logger.error(`Error handling extension ${reason}`, toError(error), {
      component: "Background",
      phase: `extension_${reason}`,
    });
  }
}

/**
 * An extension update or a browser restart emptied the icon placement of each tab (session storage)
 * while the repairs stay: each open tab of an enabled Platform, discarded ones included, counts as
 * waiting until its content script reports, so the first report does not drop a pick another tab
 * needs. On update (and on install, which finds no repair), before the re-injection, so no report
 * comes first; the update read the open tabs before, for the re-injection. At startup,
 * `readOpenTabs` reads them under the repairs lock, with the count. A failure is logged: the
 * re-injection, or the startup, goes on.
 */
async function expectPlacementReports(
  readOpenTabs: () => Promise<{ tabs: chrome.tabs.Tab[]; enabledHosts: readonly string[] }>,
): Promise<void> {
  try {
    await expectIconPlacementReports(async () => {
      const { tabs, enabledHosts } = await readOpenTabs();
      return tabs.flatMap((tab) => {
        const hostname = repairablePlatformHostname(tab.url);
        return tab.id !== undefined && hostname && enabledHosts.includes(hostname) ? [{ tabId: tab.id, hostname }] : [];
      });
    });
  } catch (error) {
    Logger.warn("Could not count the open tabs of the Platforms after an update or a restart", {
      component: "Background",
      error: getErrorMessage(error),
    });
  }
}

/**
 * A browser restart empties the icon placement of each tab (session storage) as an update does: the
 * restored tabs of an enabled Platform with a repair count as waiting until their content scripts
 * report, so a tab at another host of the Platform that reports first does not drop their repair as
 * one no tab is open for. The Site settings and the open tabs are read under the repairs lock, so no
 * report runs between that read and the count. A tab Chrome restores after this read is not counted
 * (design §6). A tab at a host to grant that the user has not granted gets no content script, so it
 * reports nothing and is not counted.
 */
function expectPlacementReportsOnStartup(): Promise<void> {
  return expectPlacementReports(async () => ({
    enabledHosts: await reachableHostnames(enabledHostnames(await readSiteSettings())),
    tabs: await chrome.tabs.query({}),
  }));
}

/**
 * Clean stored Prompts and Category names of Hidden characters on extension update, and again
 * at every browser startup so a pass that failed or was cut short is retried (ADR-001). The pass
 * writes nothing on a clean Library. Independent of the re-injection above: nothing waits for
 * it, and a failure is logged here and never reaches the caller.
 */
async function upgradeStoredData(): Promise<void> {
  try {
    const { promptsChanged, categoriesChanged } =
      await storageManager.upgradeStoredData();

    if (promptsChanged || categoriesChanged) {
      Logger.info("Cleaned stored data of Hidden characters", {
        component: "Background",
        promptsChanged,
        categoriesChanged,
      });
    }
  } catch (error) {
    Logger.error(
      "Error cleaning stored data of Hidden characters",
      toError(error),
      { component: "Background", phase: "upgrade_pass" },
    );
  }
}

/**
 * Remove from the usage history the insertions older than the retention period (USAGE_RETENTION_DAYS,
 * the 30 days Analytics shows), on extension update and at every browser startup: each insertion
 * removes them too (UsageTracker.record), but without an insertion they would stay. A failure is
 * logged here and never reaches the caller.
 */
async function removeExpiredUsage(): Promise<void> {
  try {
    const removed = await UsageTracker.getInstance().cleanup();
    if (removed > 0) {
      Logger.info("Removed the usage history entries older than the retention period", {
        component: "Background",
        removed,
      });
    }
  } catch (error) {
    Logger.error(
      "Error removing the usage history entries older than the retention period",
      toError(error),
      { component: "Background", phase: "usage_retention" },
    );
  }
}

/**
 * Write back, on extension update and again at every browser startup like the pass above, the Site
 * settings an earlier release stored as the list of the Platforms that were on, or whose list it
 * changed after a rollback, as the Platform choices, and those with a Platform choice or a list entry
 * at a Custom site's host without them (2.0.0 and 2.0.1 stored them, and a release before the
 * Platform choices leaves them when, after a rollback, it adds a Custom site at a hostname of its
 * list that is no Platform's). Until it runs, the extension already works on the same hosts: the
 * write spares later releases from reading the old shape, and a host from being turned on when,
 * after a rollback to a release before the Platform choices, a Custom site stored before the
 * rollback is removed there. A failure is logged here and never reaches the caller.
 */
async function upgradeSiteSettings(): Promise<void> {
  try {
    if (await upgradeStoredSiteSettings()) {
      Logger.info("Upgraded the stored Site settings", { component: "Background" });
    }
  } catch (error) {
    Logger.error(
      "Error upgrading the stored Site settings",
      toError(error),
      { component: "Background", phase: "site_settings_upgrade" },
    );
  }
}

/**
 * Get the current interface mode from storage
 */
async function getInterfaceMode(): Promise<InterfaceMode> {
  const result = await chrome.storage.local.get("interfaceMode");
  return (result.interfaceMode as InterfaceMode | undefined) || "sidepanel";
}

/**
 * Update the action button behavior based on interface mode
 */
async function updateActionBehavior(mode: InterfaceMode): Promise<void> {
  if (mode === "popup") {
    // Set popup for action button
    await chrome.action.setPopup({ popup: "src/popup.html" });
  } else {
    // Clear popup to enable onClicked event for side panel
    await chrome.action.setPopup({ popup: "" });
  }
}

/**
 * Handle getting the interface mode
 */
async function handleGetInterfaceMode(
  sendResponse: (response?: { mode: InterfaceMode }) => void,
) {
  const mode = await getInterfaceMode();
  sendResponse({ mode });
}

/** A picker window an action popup asked for: the name the popup gave its pick, and the window once recorded */
interface PickerWindowOpening {
  pickId: string | undefined;
  givenUp: boolean;
  opened: { windowId: number | null; replaced: PickerWindow } | null;
}

/**
 * The picker windows under way, and the last one opened: the popup whose form is given up before it has its
 * answer says so (handleEndPick) in a message that comes as the window is recorded, or just after the answer
 * (My-Prompt-Manager-nzbl)
 */
const pickerWindowOpenings = new Set<PickerWindowOpening>();

/**
 * Closes a picker window whose form was given up, there being none to pick for. The window it replaced is
 * the picker window again first, for its pick to bring it back to the front: the closing of the picker
 * window forgets it. A pick of the window closed ends with it, and no other (src/utils/holdPick.ts)
 */
async function closeGivenUpPickerWindow({ windowId, replaced }: NonNullable<PickerWindowOpening["opened"]>): Promise<void> {
  await pickerWindow.putBack(windowId, replaced);
  if (windowId !== null) {
    // Refused when the user has closed it already
    await chrome.windows.remove(windowId).catch(() => undefined);
  }
}

/**
 * Open picker in a new window to prevent popup from closing
 */
async function handleOpenPickerWindow(
  targetTabId: number | undefined,
  pickId: string | undefined,
  sendResponse: (response?: { success: boolean; error?: string }) => void,
) {
  for (const earlier of pickerWindowOpenings) {
    if (earlier.opened) {
      pickerWindowOpenings.delete(earlier);
    }
  }
  const opening: PickerWindowOpening = { pickId, givenUp: false, opened: null };
  pickerWindowOpenings.add(opening);
  try {
    // Store the original tab that we're picking from
    let originalTabId: number | null = null;
    let originalUrl = "";
    let originalHostname = "";

    if (targetTabId) {
      originalTabId = targetTabId;
      const tab = await chrome.tabs.get(targetTabId);
      if (tab.url) {
        originalUrl = tab.url;
        try {
          const url = new URL(tab.url);
          originalHostname = url.hostname;
        } catch {
          // Invalid URL, keep empty
        }
      }
    } else {
      const tabs = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tabs.length > 0 && tabs[0]) {
        const activeTab = tabs[0];
        originalTabId = activeTab.id || null;
        if (activeTab.url) {
          originalUrl = activeTab.url;
          try {
            const url = new URL(activeTab.url);
            originalHostname = url.hostname;
          } catch {
            // Invalid URL, keep empty
          }
        }
      }
    }

    // Create URL with original tab info as parameters
    const params = new URLSearchParams({
      picker: "true",
      originalUrl: originalUrl,
      originalHostname: originalHostname,
      originalTabId: String(originalTabId || ""),
    });

    if (opening.givenUp) {
      sendResponse({ success: false, error: PICKER_STOPPED });
      return;
    }

    // Create a new window with the popup HTML and original tab info
    const window = await chrome.windows.create({
      url: chrome.runtime.getURL(`src/popup.html?${params.toString()}`),
      type: "popup",
      width: 400,
      height: 600,
      left: 100,
      top: 100,
    });

    const windowId = window?.id ?? null;
    const opened = { windowId, replaced: await pickerWindow.replace({ windowId, originalTabId }) };
    // Read once the window is recorded: Chrome hands over the popup's stop after the window it has opened
    if (opening.givenUp) {
      await closeGivenUpPickerWindow(opened);
      sendResponse({ success: false, error: PICKER_STOPPED });
      return;
    }

    // A stop that comes from here on closes it (handleEndPick)
    opening.opened = opened;
    sendResponse({ success: true });
  } catch (error) {
    Logger.error("Error opening picker window", toError(error), {
      component: "Background",
      targetTabId,
    });
    sendResponse({ success: false, error: getErrorMessage(error) });
  } finally {
    if (!opening.opened) {
      pickerWindowOpenings.delete(opening);
    }
  }
}

/** The answer to a start a stop ended while it activated, or to a picker window given up as it opened */
const PICKER_STOPPED = "The element picker was stopped";
const PICKER_TAB_CLOSED = "The tab was closed";

/**
 * The answer to a start a stop ended while it activated in its tab: success when a cancel on that
 * tab's page stopped it, the user's own stop, which the extension pages are told of
 * (ELEMENT_PICKER_CANCELLED), or the page that asked did (handleEndPick); PICKER_STOPPED when every
 * picker was stopped (STOP_ELEMENT_PICKER naming no pick)
 */
function stoppedStartAnswer(start: PickerStart, tabId: number): { success: boolean; error?: string; tabId?: number } {
  return start.cancelledOnPage ? { success: true, tabId } : { success: false, error: PICKER_STOPPED };
}

/**
 * How long a content script just injected is given to listen for the picker's activation. Its loader
 * imports the script, which registers its listener once loaded: a moment, or seconds on a loaded
 * machine, where a fixed wait of 100 ms lost the activation (e2e, PR #576, 2026-11-16).
 */
const PICKER_LISTENER_TIMEOUT_MS = 5000;
const PICKER_LISTENER_RETRY_MS = 100;

/** Chrome's answer to a message sent to a tab where nothing listens yet */
const isNoListener = (error: unknown): boolean => /Receiving end does not exist/i.test(toError(error).message);

/**
 * How long the Element picker waits for a page that runs no script yet: one busy as it loads (a long
 * task) or held by a dialog answers once it is done, a tab at a host the user withheld never does, and
 * is answered with an error once this passes. Looked at every PICKER_LISTENER_RETRY_MS from the start,
 * so a stop (the form that asked given up, Settings left) or a closed tab ends it at once. Each
 * script of the injection that follows waits as long, for a page held again meanwhile. The form's
 * Add Site and Cancel wait for this start; the page's other requests for a site's permission do not
 * (startThePicker of src/hooks/usePickerWindow.ts).
 */
export const PICKER_PAGE_WAIT_MS = 15_000;

/** The answer to a start in a tab that never ran the extension's probe (a host the user withheld) */
const PICKER_PAGE_SILENT = "Cannot access this tab. Please refresh the page and try again.";

/**
 * Waits until the tab's page runs a probe, at most PICKER_PAGE_WAIT_MS, while the start is not
 * stopped and the tab is open. "answered" too when Chrome refuses the probe: the injection says why.
 */
async function waitForPage(tabId: number, start: PickerStart): Promise<"answered" | "silent" | "stopped" | "closed"> {
  const settled = chrome.scripting.executeScript({ target: { tabId }, func: () => true }).then(() => true, () => true);
  for (let waited = 0; waited < PICKER_PAGE_WAIT_MS; waited += PICKER_LISTENER_RETRY_MS) {
    const aMoment = new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false); }, PICKER_LISTENER_RETRY_MS); });
    if (await Promise.race([settled, aMoment])) {
      return "answered";
    }
    if (!(await chrome.tabs.get(tabId).then(() => true, () => false))) {
      return "closed";
    }
    if (start.stopped) {
      return "stopped";
    }
  }
  return "silent";
}

/**
 * Sends a message to every extension page (the side panel, the popup, the picker window), not waited
 * for. With none open nothing receives it, which Chrome answers "Receiving end does not exist": no
 * error. Any other failure is logged as `failure`, never left unhandled in the service worker
 */
function tellExtensionPages(message: { type: string; data: object }, failure: string, tabId: number): void {
  chrome.runtime.sendMessage(message).catch((error: unknown) => {
    if (!isNoListener(error)) {
      Logger.warn(failure, {
        component: "Background",
        tabId,
        error: getErrorMessage(error),
      });
    }
  });
}

/**
 * Ends the picker a start activated in its tab, and only that one: the page has one picker per
 * tab, and a start since may have activated it again. A tab that closed has none to end.
 */
function deactivatePicker(tabId: number, attempt: string | undefined): Promise<unknown> {
  return chrome.tabs.sendMessage(tabId, { type: "DEACTIVATE_ELEMENT_PICKER", source: "background", attempt }).catch(() => undefined);
}

/**
 * Start element picker mode
 */
async function handleStartElementPicker(
  passedTabId: number | undefined,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: {
    success: boolean;
    error?: string;
    tabId?: number;
  }) => void,
  repairHostname?: string,
  pickId?: string,
) {
  // Names this start's activation in the page, and its session
  const attempt = crypto.randomUUID();
  let end: () => void = () => undefined;
  const ended = new Promise<void>((resolve) => { end = resolve; });
  const start: PickerStart = { stopped: false, attempt, activation: 0, ended, ...(pickId !== undefined ? { pickId } : {}) };
  pickerStarts.add(start);
  try {
    // Determine which tab to activate picker on
    let targetTabId: number | null = null;

    // First priority: the explicitly passed tab ID (from picker window); second, the original
    // tab stored as the picker window opened, if any
    const storedTabId = passedTabId ? null : (await pickerWindow.read()).originalTabId;
    if (passedTabId) {
      targetTabId = passedTabId;
    } else if (storedTabId) {
      targetTabId = storedTabId;
    } else {
      // Otherwise, get the active tab (but not the popup itself)
      const tabs = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tabs.length > 0 && tabs[0]) {
        const activeTab = tabs[0];
        // Don't activate on extension pages
        if (activeTab.url && !activeTab.url.startsWith("chrome-extension://")) {
          targetTabId = activeTab.id || null;
        }
      }
    }

    if (!targetTabId) {
      sendResponse({
        success: false,
        error: "No valid tab found for element picking",
      });
      return;
    }
    start.tabId = targetTabId;

    // Get the tab details
    const tab = await chrome.tabs.get(targetTabId);
    if (!tab.url) {
      sendResponse({ success: false, error: "Cannot access tab URL" });
      return;
    }

    // A repair is kept only for the built-in Platform the tab is on
    if (repairHostname !== undefined && repairablePlatformHostname(tab.url) !== repairHostname) {
      sendResponse({ success: false, error: "The tab is not on this platform" });
      return;
    }


    // Switch to the target tab
    await chrome.tabs.update(targetTabId, { active: true });

    // Focus on the tab's window
    if (tab.windowId) {
      await chrome.windows.update(tab.windowId, { focused: true });
    }

    // A page busy as it loads, or held by a dialog, runs the checks below only once it is done: wait for
    // it, rather than take it for a tab no script reaches
    const page = await waitForPage(targetTabId, start);
    if (page === "stopped") {
      sendResponse(stoppedStartAnswer(start, targetTabId));
      return;
    }
    if (page !== "answered") {
      sendResponse({ success: false, error: page === "closed" ? PICKER_TAB_CLOSED : PICKER_PAGE_SILENT });
      return;
    }

    // Use the ContentScriptInjector to ensure content script is injected. One already there listens
    // (its flag is set once its modules, the picker's listener among them, are loaded); one injected
    // now may not yet
    let justInjected = false;
    try {
      // Check if content script is already injected
      const isInjected = await injector.isContentScriptInjected(targetTabId);

      if (!isInjected) {
        justInjected = true;
        // Force inject the content script. A page held again since its first script is not read yet: this
        // waits for it, and injects nothing if its content script is there after all (My-Prompt-Manager-jkgw)
        const injectionResult =
          await injector.forceInjectContentScript(targetTabId, undefined, PICKER_PAGE_WAIT_MS);

        if (!injectionResult.success) {
          // Stopped meanwhile, by the access taken back or the tab closed say, which may be why it failed
          if (start.stopped) {
            sendResponse(stoppedStartAnswer(start, targetTabId));
            return;
          }
          sendResponse({
            success: false,
            error:
              injectionResult.error ||
              "Failed to inject content script. Please refresh the page and try again.",
          });
          return;
        }
      }
    } catch (error) {
      Logger.error("Error checking/injecting content script", toError(error), {
        component: "Background",
        tabId: targetTabId,
      });
      sendResponse({
        success: false,
        error:
          "Failed to initialize content script. Please refresh the page and try again.",
      });
      return;
    }

    // A start stopped before it activates sends nothing: an activation sent after the stop could
    // reach the page after the one of a start since, and take its place
    if (start.stopped) {
      sendResponse(stoppedStartAnswer(start, targetTabId));
      return;
    }

    // Now send the message to activate element picker. A content script injected a moment ago may
    // not listen yet: the activation is sent again until it does, the start is stopped or the tab
    // is gone. Each send takes a new number: one sent after a newer start's must not pass for older
    start.activation = nextPickerActivation();
    const listenedBy = Date.now() + PICKER_LISTENER_TIMEOUT_MS;
    try {
      for (;;) {
        try {
          await chrome.tabs.sendMessage(targetTabId, {
            type: "ACTIVATE_ELEMENT_PICKER",
            source: "background",
            attempt,
            // The page that named the pick holds it (src/utils/holdPick.ts): the picker waits for it
            ...(pickId !== undefined ? { pickId } : {}),
          });
          break;
        } catch (notListening) {
          if (!justInjected || !isNoListener(notListening) || Date.now() >= listenedBy) {
            throw notListening;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, PICKER_LISTENER_RETRY_MS));
        // A closed tab will never listen
        const open = await chrome.tabs.get(targetTabId).then(() => true, () => false);
        if (!open) {
          Logger.warn("The tab closed before the element picker could be activated", {
            component: "Background",
            tabId: targetTabId,
          });
          sendResponse({ success: false, error: PICKER_TAB_CLOSED });
          return;
        }
        // Checked last, with nothing awaited until the send: a stop during the wait sends nothing
        if (start.stopped) {
          sendResponse(stoppedStartAnswer(start, targetTabId));
          return;
        }
        start.activation = nextPickerActivation();
      }
    } catch (messageError) {
      // Stopped meanwhile, by the page's cancel say, which may be why the page answered nothing
      if (start.stopped) {
        sendResponse(stoppedStartAnswer(start, targetTabId));
        return;
      }
      Logger.error("Failed to activate element picker", toError(messageError), {
        component: "Background",
        tabId: targetTabId,
      });
      sendResponse({
        success: false,
        error:
          "Failed to activate element picker. Please refresh the page and try again.",
      });
      return;
    }
    if ((pickerActivationsAnswered.get(targetTabId) ?? 0) < start.activation) {
      pickerActivationsAnswered.set(targetTabId, start.activation);
    }

    // Stored once the picker is active, never before: a start that fails leaves nothing behind,
    // and of two starts on one tab, the last one active is the one kept
    let stored: "stored" | "stopped" | "superseded";
    try {
      stored = await pickerSessions.set({
        tabId: targetTabId,
        windowId: sender.tab?.windowId || 0,
        ...(repairHostname !== undefined ? { repairHostname } : {}),
        ...(pickId !== undefined ? { pickId } : {}),
        attempt,
        activation: start.activation,
      }, start);
    } catch (error) {
      // A picker with no session would take a pick nobody keeps
      await deactivatePicker(targetTabId, attempt);
      throw error;
    }
    if (stored === "stopped") {
      // Stopped while it activated: the stop could not reach this picker, so it ends here
      await deactivatePicker(targetTabId, attempt);
      sendResponse(stoppedStartAnswer(start, targetTabId));
      return;
    }
    // Superseded: the picker is active in the tab, under the later start that stores its session.
    // Should that start then fail to store it, it ends the picker and answers the failure itself.
    // This start's pick ended there: its page is told
    if (stored === "superseded" && pickId !== undefined) {
      tellPickCancelled(targetTabId, pickId);
    }
    sendResponse({ success: true, tabId: targetTabId });
  } catch (error) {
    Logger.error("Error starting element picker", toError(error), {
      component: "Background",
      passedTabId,
      senderTabId: sender.tab?.id,
    });
    sendResponse({ success: false, error: getErrorMessage(error) });
  } finally {
    pickerStarts.delete(start);
    end();
  }
}

/**
 * Whether an element picked may be taken: Chrome still lets the extension into the page it was clicked on, read
 * now, as the pass that follows a revoke (applyHostGrantsToOpenTabs) can come seconds later. Only Chrome's
 * own no refuses it: the pick began with the access, and that pass too ends none when Chrome cannot be read
 */
async function isPickedPageGranted({ url, tab }: chrome.runtime.MessageSender): Promise<boolean> {
  // The page's own address: its tab may show the next page by now
  const page = pageToGrant(url);
  if (page === null) {
    return true;
  }
  try {
    return await isPageGranted(page);
  } catch (error) {
    Logger.warn("Could not read the grant of the page an element was picked on", {
      component: "Background",
      tabId: tab?.id,
      hostname: page.hostname,
      error: getErrorMessage(error),
    });
    return true;
  }
}

/**
 * Handle element selection from content script. `attempt` names the start whose picker it comes from, the
 * page's word, so the element goes to that start's pick: one the tab's session is not of is refused
 */
async function handleElementSelected(
  data: BackgroundMessage["data"],
  attempt: string | undefined,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: { success: boolean; error?: string }) => void,
) {
  try {
    const tabId = sender.tab?.id;

    // The page holds a start's picker before the service worker has its answer and stores its session,
    // which replaces an earlier pick's: that start ends first (My-Prompt-Manager-nzbl)
    const start = [...pickerStarts].find((candidate) => candidate.attempt === attempt);
    await start?.ended;
    // Taken in one step: a start that lands meanwhile keeps its own session
    const session = tabId && attempt !== undefined ? await pickerSessions.take(tabId, attempt) : undefined;
    if (!tabId || !session) {
      // That start ended with no session (its activation's answer lost), yet the element shows that the page
      // held its picker: the pick it took the page from, of an activation sent earlier, has none left and ends
      if (tabId && start?.tabId === tabId) {
        const displaced = await pickerSessions.cancel(tabId, attempt, start.activation);
        if (displaced?.pickId !== undefined) {
          tellPickCancelled(tabId, displaced.pickId);
        }
      }
      sendResponse({ success: false, error: "No active picker session" });
      return;
    }

    // The user took the access back: the pick ends as the pass that follows the revoke ends one, which finds
    // no session here by then, and so tells nothing (My-Prompt-Manager-jkgw)
    if (!(await isPickedPageGranted(sender))) {
      if (session.pickId !== undefined) {
        tellPickCancelled(tabId, session.pickId);
      }
      sendResponse({ success: false, error: "No access to the page of the element" });
      return;
    }

    // A pick for a built-in Platform's icon is its override, stored here: the popup that asked
    // for it has closed by now. The content script places the icon there when storage changes.
    if (session.repairHostname) {
      const positioning = overrideFromPick(data);
      if (!positioning || repairablePlatformHostname(sender.tab?.url) !== session.repairHostname) {
        sendResponse({ success: false, error: "The pick names no element of this platform" });
        return;
      }
      await changeIconPlacementRepairs({ type: "setOverride", hostname: session.repairHostname, positioning });
      await pickerWindow.forgetTabIf(tabId);
      sendResponse({ success: true });
      return;
    }

    // Forward selected element data to all popup instances and the picker window, named by the pick
    // its session holds (its pickId, never one the page sends): the page that asked takes it, the
    // others leave it (My-Prompt-Manager-nzbl)
    tellExtensionPages({
      type: "ELEMENT_PICKER_RESULT",
      data: {
        fingerprint: data?.fingerprint, // NEW: Forward fingerprint
        selector: data?.selector,
        elementType: data?.elementType,
        elementInfo: data?.elementInfo,
        hostname: data?.hostname,
        ...(session.pickId !== undefined ? { pickId: session.pickId } : {}),
      },
    }, "Could not send the element picked to the extension pages", tabId);

    // If we have a picker window, focus it. One that closed is forgotten by windows.onRemoved, not here:
    // a window opened since may have taken its place
    const { windowId } = await pickerWindow.read();
    if (windowId) {
      await chrome.windows.update(windowId, { focused: true }).catch(() => undefined);
    }

    // Clear the original tab reference
    await pickerWindow.forgetTabIf(tabId);

    sendResponse({ success: true });
  } catch (error) {
    Logger.error("Error handling element selection", toError(error), {
      component: "Background",
      senderTabId: sender.tab?.id,
    });
    sendResponse({ success: false, error: getErrorMessage(error) });
  }
}

/**
 * Tells the extension pages that the pick `pickId` ended in its tab, cancelled on its page or with the
 * tab closed, so the page that named it, a side panel or a picker window still on "Picking...", stops
 * (My-Prompt-Manager-nzbl); a page picking under another name, on that tab too, goes on. Sent as
 * ELEMENT_PICKER_RESULT is (tellExtensionPages). It holds two ids, nothing of the page
 */
function tellPickCancelled(tabId: number, pickId: string): void {
  tellExtensionPages({ type: "ELEMENT_PICKER_CANCELLED", data: { tabId, pickId } }, "Could not tell the extension pages a pick was cancelled", tabId);
}

/**
 * Ends the picks of a tab for a cancel there naming `attempt`, or naming none, as the tab closing does:
 * its session is forgotten, and the starts still activating there stopped; the picks open in other
 * tabs go on. Each pick it ends is told to the extension pages by its name (ELEMENT_PICKER_CANCELLED):
 * its session's, and those of the starts it stops that are its own, the one named or, naming none,
 * every one; the others answer PICKER_STOPPED, which tells their pages. The cancel of a stale attempt,
 * which ends nothing, tells them nothing, and a pick of the tab it leaves alone, a later start's, goes on
 */
async function endPicksInTab(tabId: number, attempt: string | undefined): Promise<void> {
  // A start in flight in the tab would bring the picker back after the cancel: marked, it stores
  // nothing and ends its picker by its attempt, unless its store step already passed the stop check.
  // A start whose tab is not known yet is not one of them: every caller names the tab.
  // The latest activation sent among the starts it stops: each of them ends its own picker, so a
  // session of an activation sent no later has no picker left either
  let latestStopped: number | undefined;
  // The picks it ends: first those of its own starts it stops that no stop had stopped before, each
  // of which answers success (cancelledOnPage), then its session's
  const endedPicks: string[] = [];
  for (const start of pickerStarts) {
    if (start.tabId === tabId) {
      // One writing its session keeps its picker if the write succeeds: it is not counted
      if (!start.stopped && !start.storing && (attempt === undefined || start.attempt === attempt)) {
        start.cancelledOnPage = true;
        if (start.pickId !== undefined) {
          endedPicks.push(start.pickId);
        }
      }
      start.stopped = true;
      if (start.activation > 0 && !start.storing) {
        latestStopped = Math.max(latestStopped ?? 0, start.activation);
      }
    }
  }
  try {
    // Not the session of a later start: it may have stored its own since, and its picker is the
    // one the page holds
    const removed = await pickerSessions.cancel(tabId, attempt, latestStopped);
    if (removed?.pickId !== undefined) {
      endedPicks.push(removed.pickId);
    }
  } finally {
    for (const pickId of new Set(endedPicks)) {
      tellPickCancelled(tabId, pickId);
    }
  }
}

/** The picker of one tab was cancelled there (Escape, or its page unloading): endPicksInTab */
async function handlePickerCancelled(
  tabId: number,
  attempt: string | undefined,
  sendResponse: (response?: { success: boolean; error?: string }) => void,
) {
  try {
    await endPicksInTab(tabId, attempt);
    sendResponse({ success: true });
  } catch (error) {
    Logger.error("Error cancelling element picker", toError(error), {
      component: "Background",
      tabId,
    });
    sendResponse({ success: false, error: getErrorMessage(error) });
  }
}

/**
 * Ends the pick an extension page named `pickId`, given up by its form (cancelled, or gone with Settings;
 * STOP_ELEMENT_PICKER naming it, My-Prompt-Manager-nzbl), and that pick alone. Its start sends no activation if it has sent
 * none; past that it ends first, as the page may hold its picker and the pick it replaced is told then.
 * The page that asked is told nothing: it waits on that pick no more. The picker window the action popup
 * asked for is not opened if Chrome was not asked for it yet, and closes again if it was
 */
async function handleEndPick(pickId: unknown, sendResponse: (response?: { success: boolean; error?: string }) => void) {
  try {
    const opening = [...pickerWindowOpenings].find((candidate) => candidate.pickId === pickId);
    if (opening) {
      opening.givenUp = true;
      if (opening.opened) {
        pickerWindowOpenings.delete(opening);
        await closeGivenUpPickerWindow(opening.opened);
      }
    }
    const start = [...pickerStarts].find((candidate) => candidate.pickId === pickId);
    if (start?.activation === 0) {
      start.cancelledOnPage = true;
      start.stopped = true;
    }
    await start?.ended;
    const sessions = [...await pickerSessions.snapshot()].filter(([, session]) => session.pickId === pickId);
    for (const [tabId, session] of sessions) {
      await deactivatePicker(tabId, session.attempt);
    }
    await pickerSessions.removeUnchanged(new Map(sessions));
    sendResponse({ success: true });
  } catch (error) {
    Logger.error("Error ending a pick", toError(error), { component: "Background" });
    sendResponse({ success: false, error: getErrorMessage(error) });
  }
}

/**
 * Stop element picker mode
 */
async function handleStopElementPicker(
  _passedTabId: number | undefined,
  _sender: chrome.runtime.MessageSender,
  sendResponse: (response?: { success: boolean; error?: string }) => void,
) {
  let sessions: Map<number, PickerSession> = new Map();
  // The starts in flight have no session yet: marked now, before the snapshot, they store none
  for (const start of pickerStarts) {
    start.stopped = true;
  }
  try {
    // Clear all active sessions: those held now, unless a start replaced one meanwhile
    sessions = await pickerSessions.snapshot();
    // Each picker as the snapshot saw it: one a start activated since in the same tab goes on
    for (const session of sessions.values()) {
      await deactivatePicker(session.tabId, session.attempt);
    }

    await pickerSessions.removeUnchanged(sessions);
    // The page that asked for each is told
    for (const { tabId, pickId } of sessions.values()) {
      if (pickId !== undefined) {
        tellPickCancelled(tabId, pickId);
      }
    }
    sendResponse({ success: true });
  } catch (error) {
    Logger.error("Error stopping element picker", toError(error), {
      component: "Background",
      activeSessionCount: sessions.size,
    });
    sendResponse({ success: false, error: getErrorMessage(error) });
  }
}

// The picker window closed: only its record goes. The pick it held ends on the tab, as the side panel's
// does when that closes, and a pick of another page goes on (My-Prompt-Manager-r8cr)
chrome.windows.onRemoved.addListener((windowId) => {
  pickerWindow.forgetIf(windowId).catch((error: unknown) => {
    Logger.warn("Could not forget the picker window that closed", {
      component: "Background",
      windowId,
      error: getErrorMessage(error),
    });
  });
});

/** Records the Release of a first install, so What's new never shows on it (CONTEXT.md, Releases) */
async function recordFirstInstall(): Promise<void> {
  const version = chrome.runtime.getManifest().version;
  try {
    await recordInstall(version);
    Logger.info("Recorded the Release of the first install", {
      component: "Background",
      version,
    });
  } catch (error) {
    Logger.error(
      "Could not record the Release of the first install",
      toError(error),
      { component: "Background", version },
    );
  }
}

/**
 * Records the Release an update came from, when the What's new record has no Release of install
 * (an install older than What's new), so What's new shows after that update (CONTEXT.md, Releases)
 */
async function recordUpdateOrigin(previousVersion: string | undefined): Promise<void> {
  try {
    const recorded = await recordUpdateFrom(previousVersion);
    if (recorded) {
      Logger.info("Recorded the Release the update came from", {
        component: "Background",
        previousVersion,
      });
    }
  } catch (error) {
    Logger.error(
      "Could not record the Release the update came from",
      toError(error),
      { component: "Background", previousVersion },
    );
  }
}

/**
 * Records the Welcome as pending at a first install, so the first opening shows it from its first
 * step (CONTEXT.md, Welcome). A record already stored is kept.
 */
async function recordWelcomeOfFirstInstall(): Promise<void> {
  try {
    const recorded = await recordWelcomePending();
    Logger.info(
      recorded
        ? "Recorded the Welcome as pending"
        : "Kept the Welcome record already stored",
      { component: "Background" },
    );
  } catch (error) {
    Logger.error(
      "Could not record the Welcome of the first install",
      toError(error),
      { component: "Background" },
    );
  }
}

/**
 * Marks the Welcome as done at an update when there is no Welcome record: the user installed a
 * Release from before the Welcome and never sees it (CONTEXT.md, Welcome). A record is kept.
 */
async function markWelcomeDoneForExistingUser(
  previousVersion: string | undefined,
): Promise<void> {
  try {
    const marked = await markExistingUserDone();
    if (marked) {
      Logger.info("Marked the Welcome as done for an existing user", {
        component: "Background",
        previousVersion,
      });
    }
  } catch (error) {
    Logger.error(
      "Could not mark the Welcome as done for an existing user",
      toError(error),
      { component: "Background", previousVersion },
    );
  }
}

// Initialize interface mode on extension startup and handle updates
chrome.runtime.onInstalled.addListener((details) => {
  // Clean stored data of Hidden characters, and remove the usage history entries older than the
  // retention period, after an update, alongside (not before) the rest
  if (details.reason === "update") {
    void upgradeStoredData();
    void upgradeSiteSettings();
    void removeExpiredUsage();
  }

  // A first install records its Release; an update records where it came from, only when the
  // What's new record has no Release of install yet. A first install records the Welcome as
  // pending; an update marks it done when there is no Welcome record (an existing user). Other
  // reasons (chrome_update, shared_module_update) write neither record
  if (details.reason === "install") {
    void recordFirstInstall();
    void recordWelcomeOfFirstInstall();
  }
  if (details.reason === "update") {
    void recordUpdateOrigin(details.previousVersion);
    void markWelcomeDoneForExistingUser(details.previousVersion);
  }

  void (async () => {
    try {
      const mode = await getInterfaceMode();
      await updateActionBehavior(mode);

      // The content script in the open tabs of the sites the extension works on: re-injected after
      // an update, injected after a first install into the tabs opened before it
      if (details.reason === "update" || details.reason === "install") {
        await injectIntoOpenTabs(details.reason);
      }
    } catch (error) {
      Logger.error(
        "Error initializing interface mode on install",
        toError(error),
        { component: "Background", reason: details.reason },
      );
    }
  })();
});

// Initialize interface mode on browser startup
chrome.runtime.onStartup.addListener(() => {
  // Retry the upgrade pass: one that failed or was cut short on update left stored data uncleaned
  void upgradeStoredData();
  void upgradeSiteSettings();
  void expectPlacementReportsOnStartup();
  void removeExpiredUsage();

  void (async () => {
    try {
      const mode = await getInterfaceMode();
      await updateActionBehavior(mode);
    } catch (error) {
      Logger.error(
        "Error initializing interface mode on startup",
        toError(error),
        { component: "Background", phase: "startup" },
      );
    }
  })();
});

// Handle action button clicks for side panel mode
chrome.action.onClicked.addListener((tab) => {
  // This handler only fires when popup is not set (i.e., in side panel mode)
  // We can safely open the side panel here as it's a direct user action
  if (tab.windowId) {
    try {
      void chrome.sidePanel.open({ windowId: tab.windowId });
    } catch (error) {
      Logger.error("Error opening side panel", toError(error), {
        component: "Background",
        windowId: tab.windowId,
        tabId: tab.id,
      });
    }
  }
});

// Listen for storage changes to update interface mode
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && "interfaceMode" in changes) {
    const interfaceModeChange = changes.interfaceMode;
    if (interfaceModeChange.newValue) {
      void (async () => {
        try {
          const newMode = interfaceModeChange.newValue as InterfaceMode;
          await updateActionBehavior(newMode);
        } catch (error) {
          Logger.error("Error updating interface mode", toError(error), {
            component: "Background",
            newMode: interfaceModeChange.newValue,
          });
        }
      })();
    }
  }
});

export {};
