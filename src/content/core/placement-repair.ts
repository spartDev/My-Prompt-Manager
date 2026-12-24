/**
 * The content script's side of an icon placement repair (src/services/iconPlacementRepairs.ts):
 * keeps the override the user picked for this Platform in memory, follows its changes in
 * storage, finds the element it names, and tells the service worker how the icon was placed.
 *
 * The service worker keeps how each tab last placed the icon, so a Toolbar in one tab does not drop
 * a repair another tab needs. The tab's placement is sent when it differs from the last one sent; a
 * Toolbar is not sent while the Platform has no repair, so a Platform whose chain resolves costs one
 * storage read per page load and no message. It is sent again, whatever it is: once the Platform has
 * a repair, so every open tab is counted, those whose icon was in the Toolbar before the repair
 * included; after a report the service worker did not save, unless it refused it for good; when
 * storage drops the repair while this tab was off the Toolbar (as by Clear All Data), or holds an
 * override with no status (a pick stored after the chain resolved); and when the page comes back from
 * the back/forward cache, since the service worker forgot the tab when it left. While the icon waits
 * within the grace period for a toolbar or a pick rendered late, the tab reports `waiting`, as a
 * Toolbar only while the Platform has a repair: the service worker keeps the repair as it is for
 * that tab, so a Toolbar reported by another tab meanwhile does not drop the pick this one may need
 * once its wait ends.
 */

import {
  ICON_PLACEMENT_REPAIRS_KEY,
  type IconPlacementRepairs,
  type PlacementReport,
  type PlacementReportResponse,
  parseIconPlacementRepairs,
  readIconPlacementRepairs,
  redirectSourcesOf
} from '../../services/iconPlacementRepairs';
import type { CustomSitePositioning } from '../../types';
import { getElementFingerprintGenerator } from '../utils/element-fingerprint';
import { debug, info, warn } from '../utils/logger';
import { isOrphaned } from '../utils/orphan';

/** The message a content script sends the service worker after placing the icon on a built-in Platform */
export const PLACEMENT_REPORT_MESSAGE = 'ICON_PLACEMENT_REPORTED';

export class PlacementRepair {
  private override: CustomSitePositioning | null = null;
  /** The placement last sent for this tab; null when the service worker may hold none, or another */
  private sent: PlacementReport | null = null;
  /** How the icon was last placed in this tab, sent or not, `waiting` while it waits on the overlay or at a later anchor; null until a placement reports */
  private placed: PlacementReport | null = null;
  /** Whether the icon was last placed at a later anchor of the chain, where a pick comes first */
  private atLaterAnchor = false;
  /**
   * Whether storage holds a repair for this Platform, at this host or at a host that redirects here:
   * until it does, a Toolbar needs no report. A repair at a host that redirects here is cleared only
   * by a report of this one. None in 2.0.0, where no Platform has another hostname:
   * m365.cloud.microsoft, which sends a work account to copilot.cloud.microsoft, counts as one once
   * ticket My-Prompt-Manager-j74b gives that host back to M365 Copilot
   */
  private hasRepair = false;
  /** This host, then the hosts that redirect here (redirectSourcesOf) */
  private readonly platformHostnames: readonly string[];
  /** Counts the changes of the repairs this page followed, and the disposals: a read started before one is dropped */
  private changes = 0;
  private listening = false;
  private readonly hostname: string;
  private readonly onOverrideChange: () => void;

  /**
   * @param onOverrideChange - Called when the user picks a new element for this Platform, or the
   *   override is dropped elsewhere, while the icon is off the Toolbar, waits or is not yet placed;
   *   and for a new pick while it is at a later anchor of the chain. The icon is placed again
   */
  constructor(hostname: string, onOverrideChange: () => void) {
    this.hostname = hostname;
    this.platformHostnames = [hostname, ...redirectSourcesOf(hostname)];
    this.onOverrideChange = onOverrideChange;
  }

  /** The element the user picked for this Platform, if any */
  get positioning(): CustomSitePositioning | null {
    return this.override;
  }

  /**
   * Reads this Platform's repair and follows its changes. It listens before it reads: a repair stored
   * by another tab during the read reaches it by its storage event, which the read does not undo.
   */
  async load(): Promise<void> {
    // The first placement of the page is reported, but a Toolbar only while the Platform has a repair
    this.sent = null;
    if (!this.listening) {
      chrome.storage.onChanged.addListener(this.handleStorageChange);
      window.addEventListener('pageshow', this.handlePageShow);
      document.addEventListener('prerenderingchange', this.handlePrerenderingChange);
      this.listening = true;
    }
    const changesBefore = this.changes;
    const repairs = await readIconPlacementRepairs();
    if (this.changes !== changesBefore) {
      return;
    }
    this.override = repairs[this.hostname]?.override ?? null;
    this.hasRepair = this.platformHasRepair(repairs);
  }

  /** Stops following storage. A read still going on is dropped: it may be older than the next load()'s */
  dispose(): void {
    this.changes++;
    if (this.listening) {
      // The events of storage went with the extension of an orphaned script
      if (!isOrphaned()) {
        chrome.storage.onChanged.removeListener(this.handleStorageChange);
      }
      window.removeEventListener('pageshow', this.handlePageShow);
      document.removeEventListener('prerenderingchange', this.handlePrerenderingChange);
      this.listening = false;
    }
  }

  /**
   * The element the override names on the page, by its fingerprint, then by its selector. A click
   * in the Element picker lands on the deepest node, often the icon inside a button: the icon goes
   * by the button, not into it. `bySelectorOnly` skips the fingerprint, which scores every element
   * of the picked one's tag: for a look repeated while the page changes. `settled` says the page had
   * the time to render the picked element: only then can one like it, under another id, stand for it.
   */
  findAnchor({ bySelectorOnly = false, settled = false }: { bySelectorOnly?: boolean; settled?: boolean } = {}): HTMLElement | null {
    const picked = this.findPicked(bySelectorOnly, settled);
    if (!picked) {
      return null;
    }
    return picked.closest<HTMLElement>('button, [role="button"], a')
      ?? picked.closest('svg')?.parentElement
      ?? picked;
  }

  private findPicked(bySelectorOnly: boolean, settled: boolean): HTMLElement | null {
    const positioning = this.override;
    if (!positioning) {
      return null;
    }
    if (positioning.fingerprint && !bySelectorOnly) {
      const found = getElementFingerprintGenerator().findElement(positioning.fingerprint, positioning.selector, { settled });
      if (found) {
        return found;
      }
    }
    if (positioning.selector) {
      try {
        return document.querySelector<HTMLElement>(positioning.selector);
      } catch (err) {
        warn('The element picked for the icon has an invalid selector', { error: String(err) });
      }
    }
    return null;
  }

  /**
   * Tells the service worker how the icon was placed in this tab, when it differs from the last
   * report delivered. A placement in the Toolbar keeps the override here: the service worker drops
   * it, and storage says so, only when no other tab of the Platform still needs it; the chain comes
   * before the override, so it is not used while the Toolbar is found, unless the icon is at a later
   * anchor of the chain: a pick on the page comes before that one.
   *
   * A wait, like a Toolbar, is sent only while the Platform has a repair: it only keeps one.
   *
   * @param atLaterAnchor - The icon is in the Toolbar at an anchor of the chain after the first
   */
  report(placement: PlacementReport, atLaterAnchor = false): void {
    this.placed = placement;
    this.atLaterAnchor = atLaterAnchor;
    if (placement === this.sent || ((placement === 'toolbar' || placement === 'waiting') && !this.hasRepair)) {
      return;
    }
    if ((document as Document & { prerendering?: boolean }).prerendering) {
      // Not the tab's page yet: the service worker would count it for the page it may replace.
      // It is sent once the page is activated (prerenderingchange).
      return;
    }
    if (placement === 'toolbar' && this.override !== null) {
      info('The anchor chain of this Platform resolves again in this tab', { hostname: this.hostname });
    }
    this.sent = placement;
    debug('Icon placement reported', { hostname: this.hostname, placement });
    const notSaved = (reason: string) => {
      // The next placement reports again, whatever it is
      if (this.sent === placement) {
        this.sent = null;
      }
      debug('Icon placement report not saved', { placement, reason });
    };
    let sending: Promise<PlacementReportResponse | undefined>;
    try {
      sending = chrome.runtime.sendMessage({ type: PLACEMENT_REPORT_MESSAGE, data: { placement } });
    } catch (err) {
      // An orphaned page (the extension reloaded) throws at the call
      notSaved(String(err));
      return;
    }
    sending
      .then((response: PlacementReportResponse | undefined) => {
        if (response?.success) {
          return;
        }
        if (response?.permanent) {
          // Refused whenever it is sent: sending it again would only be refused again
          debug('Icon placement report refused', { placement, reason: response.error });
          return;
        }
        notSaved(response?.error ?? 'no answer');
      }, (err: unknown) => {
        // The service worker may be restarting
        notSaved(String(err));
      });
  }

  private readonly handleStorageChange = (changes: Record<string, chrome.storage.StorageChange>, areaName: string): void => {
    if (areaName !== 'local' || !(ICON_PLACEMENT_REPAIRS_KEY in changes)) {
      return;
    }
    this.changes++;
    const repairs = parseIconPlacementRepairs(changes[ICON_PLACEMENT_REPAIRS_KEY]?.newValue);
    const repair = repairs[this.hostname];
    // The service worker no longer counts this tab off the Toolbar (the repair was dropped, as by Clear
    // All Data), or an override waits for a status: this tab's placement is sent again
    if ((!repair && this.sent !== 'toolbar') || (repair && !repair.status)) {
      this.sent = null;
    }
    this.follow(repairs);
  };

  private platformHasRepair(repairs: IconPlacementRepairs): boolean {
    return this.platformHostnames.some((hostname) => repairs[hostname] !== undefined);
  }

  /**
   * Takes the Platform's repair as storage holds it now. A tab whose icon is off the Toolbar, or not
   * yet placed, places it again when the pick changed, and one at a later anchor of the chain when
   * the user picked an element, and that placement is sent; any other tab sends
   * its placement, when not yet sent: a Toolbar from before the repair included.
   */
  private follow(repairs: IconPlacementRepairs): void {
    this.hasRepair = this.platformHasRepair(repairs);
    const override = repairs[this.hostname]?.override ?? null;
    const changed = JSON.stringify(override) !== JSON.stringify(this.override);
    this.override = override;
    // At a later anchor of the chain, a new pick comes first; a pick dropped leaves the icon where it is
    if (changed && (this.placed !== 'toolbar' || (this.atLaterAnchor && override !== null))) {
      this.onOverrideChange();
      return;
    }
    // At the chain's first anchor the chain comes before any pick: the placement stands
    this.reportPlaced();
  }

  /**
   * The icon is placed again in this tab: until the placement reports, it has none to send, not the
   * one it replaced. A placement that waits for the grace period reports `waiting`.
   */
  placing(): void {
    this.placed = null;
    this.atLaterAnchor = false;
  }

  /** Sends how the icon was last placed, when it was placed and not yet sent */
  private reportPlaced(): void {
    if (this.placed) {
      this.report(this.placed, this.atLaterAnchor);
    }
  }

  /**
   * Back from the back/forward cache: the service worker forgot this tab when it left the Platform,
   * and storage may have changed while the page was frozen. The repair is read again, then this
   * tab's placement is sent.
   */
  private readonly handlePageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) {
      this.sendAgain('back/forward cache restore');
    }
  };

  /**
   * A prerendered page the user navigated to: it sent nothing while it was not the tab's page, so its
   * placement is sent now, on the repair read again.
   */
  private readonly handlePrerenderingChange = (): void => {
    this.sendAgain('prerendered page activated');
  };

  private sendAgain(reason: string): void {
    const changesBefore = this.changes;
    // Read here, not by readIconPlacementRepairs: a read that fails must not pass for "no repair".
    // An orphaned page (the extension reloaded) throws at the call: taken as a failed read.
    let read: Promise<Record<string, unknown>>;
    try {
      read = chrome.storage.local.get(ICON_PLACEMENT_REPAIRS_KEY);
    } catch (err) {
      read = Promise.reject(err);
    }
    read.then((result) => {
      this.sent = null;
      if (this.changes !== changesBefore) {
        // A storage event during the read is newer than the read, and was followed
        this.reportPlaced();
        return;
      }
      this.follow(parseIconPlacementRepairs(result[ICON_PLACEMENT_REPAIRS_KEY]));
    }, (err: unknown) => {
      // The repair this page holds stands; its placement is sent on it
      debug('Icon placement repair not read again', { reason, error: String(err) });
      this.sent = null;
      this.reportPlaced();
    });
  }
}
