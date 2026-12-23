import { type FC, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { getPlatformByHostname } from '../../config/platforms';
import { CUSTOM_SITE_ADDED_MEANWHILE } from '../../constants/ui';
import type { BusyButton, BusyResult } from '../../hooks/useBusyButton';
import { permissionRequestUnderWay, runPermissionRequest, usePermissionRequestUnderWay } from '../../hooks/usePermissionRequest';
import { originPatternOf, useSitePermissions } from '../../hooks/useSitePermissions';
import { CustomSiteExistsError } from '../../services/siteSettings';
import type { CustomSite, ElementFingerprint } from '../../types';
import { ignoreKeysHeldThroughWait } from '../../utils/keyboard';

interface AddCustomSiteFormProps {
  siteConfigs: Record<string, unknown>;
  customSites: CustomSite[];
  /** Saves the site; rejects when it cannot be saved, with CustomSiteExistsError when storage holds one of its hostname by then */
  onAddCustomSite?: (siteData: Omit<CustomSite, 'dateAdded'>) => Promise<void> | void;
  /** Called as the form shows why the site was not saved, for the caller to say it if the form has gone; `error` is onAddCustomSite's */
  onNotSaved?: (hostname: string, error: unknown) => void;
  /** The site is saved: the form is done, and the keyboard it has goes to the site's row */
  onAdded: (hostname: string) => void;
  onCancel: () => void;
  /**
   * Add Site's busy state (useBusyButton), held by the section so that 'Add a custom site' waits with it
   * while Chrome asks (My-Prompt-Manager-tsut)
   */
  addSite: BusyButton;
  // Picker state from parent
  pickerState: {
    /** From the press of Pick Element until the picker has started: Add Site and Cancel wait meanwhile */
    startingPicker: boolean;
    pickingElement: boolean;
    pickerError: string | null;
    customSelector: string;
    elementFingerprint: ElementFingerprint | null;
    /** The hostname of the page the element was picked on; null when the pick names none */
    pickedHostname: string | null;
  };
  onStartElementPicker: () => Promise<void>;
  // Picker window context
  pickerWindowState: {
    isPickerWindow: boolean;
    originalUrl: string | null;
    originalHostname: string | null;
  };
  // Current tab context
  currentTabState: {
    currentTabUrl: string | null;
    currentTabTitle: string | null;
    isCurrentSiteIntegrated: boolean;
  };
}

/**
 * An address that starts with a scheme: `http:` or `https:`, which Chrome reads with or without the
 * slashes (`http:example.com` is http://example.com/), or any scheme followed by a slash or a
 * backslash, as `ftp://x.com`, `HTTP://x.com` or the typos `https:/x.com` and `http:\\x.com`, which
 * Chrome reads as `//`. `localhost:3000`, `httpbin.org` and `sms:123` stay a hostname and a port
 */
const HAS_SCHEME = /^(?:https?:|[a-z][a-z\d+.-]*:[/\\])/i;

/**
 * Hostnames that are only a scheme's name: a scheme typed without its colon, `https//x.com`, is read
 * as https://https//x.com, and would add the site "https" (My-Prompt-Manager-igta). Refused whatever the
 * address, as a pasted `http://https://x.com` has the hostname "https" too. Compared with a trailing dot
 * dropped, for a colon typed as `.` (`https.//x.com`, the site "https.")
 */
const SCHEME_NAMES = new Set(['http', 'https']);

/**
 * Other common schemes' names, refused as a hostname only in an address with no scheme of its own, as a
 * typo has: `ftp//x.com` would add the site "ftp" (My-Prompt-Manager-3kcv), while `https://ws/chat` is
 * the host "ws" and `https://ws./` Samoa's top-level domain. Compared with a trailing dot dropped, as
 * SCHEME_NAMES
 */
const OTHER_SCHEME_NAMES = new Set(['ftp', 'ws', 'wss', 'file']);

/**
 * What a hostname holds once parsed: letters, digits, `-`, `.` and `_` (an IDN comes as `xn--`), or a
 * bracketed IPv6 address. A colon typed as `;` or `,` (`https;//x.com`, the site "https;") leaves a
 * character no site's hostname has
 */
const HOSTNAME_CHARACTERS = /^(?:[a-z\d._-]+|\[[\da-f:.]+\])$/;

/** Whether the extension already has the site of `hostname`: a built-in Platform, or a Custom site */
const isAlreadyAdded = (hostname: string, { siteConfigs, customSites }: Pick<AddCustomSiteFormProps, 'siteConfigs' | 'customSites'>) =>
  getPlatformByHostname(hostname) !== undefined
  || Object.keys(siteConfigs).includes(hostname)
  || customSites.some((site) => site.hostname === hostname);

/**
 * Why Add Site was refused. Every refusal shows beside Add Site, which keeps the keyboard, so it is in
 * view with it: in the popup the address is scrolled out of view (My-Prompt-Manager-rifi). `address`: the
 * form refuses the address before Chrome is asked (My-Prompt-Manager-nzbl). `permission`, Chrome refusing
 * the site, and `save`, the site not saved, come back from Add Site's wait. `pickedElsewhere`, an element
 * picked on another site's page, is refused before Chrome is asked: the positioning fields of the pick
 * stand between Add Site and the address (My-Prompt-Manager-79c8). The address is marked invalid, and
 * described by the refusal, for its own refusal and for Chrome's, the site Chrome refuses
 * (My-Prompt-Manager-phat asks the owner whether it should be for Chrome's), never for a save that fails,
 * which says nothing against it (My-Prompt-Manager-0qbx), nor for a pick made elsewhere: the address and
 * the pick are each valid, and either can change
 */
type RefusalKind = 'address' | 'permission' | 'save' | 'pickedElsewhere';

interface Refusal {
  kind: RefusalKind;
  message: string;
}

const AddCustomSiteForm: FC<AddCustomSiteFormProps> = ({
  siteConfigs,
  customSites,
  onAddCustomSite,
  onNotSaved,
  onAdded,
  onCancel,
  addSite,
  pickerState,
  onStartElementPicker,
  pickerWindowState,
  currentTabState,
}) => {
  const [newSiteUrl, setNewSiteUrl] = useState('');
  const [newSiteName, setNewSiteName] = useState('');
  const [placement, setPlacement] = useState<'before' | 'after' | 'inside-start' | 'inside-end'>('before');
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [zIndex, setZIndex] = useState(1000);
  const [positioningDescription, setPositioningDescription] = useState('');
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  // Counts the refusals, so that each one puts a new alert in the page: a screen reader announces an
  // alert as it enters, not the same text left in place by a second press (My-Prompt-Manager-v4yo)
  const [refusals, setRefusals] = useState(0);
  // Add Site keeps the keyboard while Chrome asks for the permission and the site is saved, Cancel and
  // Pick Element waiting with it: the Loading State of docs/DESIGN_GUIDELINES.md, a failure held
  // RETRY_FAILURE_HOLD_MS from the press (useBusyButton). Never disabled: Chrome takes the keyboard from
  // a disabled button, and Enter on Add Site then left it on the page (My-Prompt-Manager-klsg). The
  // fields wait too, readOnly: the site added is what they held at the press (My-Prompt-Manager-tsut)
  const { busy: adding, run: runAdd } = addSite;
  const refusalId = useId();
  const pickerErrorId = useId();

  const refuse = useCallback((kind: RefusalKind, message: string) => {
    setRefusal({ kind, message });
    setRefusals((count) => count + 1);
  }, []);

  const marksAddress = refusal !== null && (refusal.kind === 'address' || refusal.kind === 'permission');

  // A refusal shows beside Add Site and is scrolled into view with it, in the commit that shows it: in the
  // popup, Add Site can be at the bottom edge of the view
  const actionsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (refusal !== null) {
      actionsRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [refusal]);

  const { requestPermissionForOrigin } = useSitePermissions();

  const { isPickerWindow, originalUrl, originalHostname } = pickerWindowState;
  const { startingPicker, pickingElement, pickerError, customSelector, elementFingerprint, pickedHostname } = pickerState;

  // One request for a site's permission at a time in this page (usePermissionRequest): while another
  // control's is under way, or Pick Element starts, Add Site waits, with no spinner, and asks Chrome
  // nothing; Cancel waits while the form's own work runs (My-Prompt-Manager-nzbl)
  const requestUnderWay = usePermissionRequestUnderWay();
  const addSiteWaits = adding || startingPicker || requestUnderWay;
  const cancelWaits = adding || startingPicker;
  const pickWaits = adding || pickingElement || requestUnderWay;

  // The address and the name are filled in once, from the page the form is for, as soon as it is known:
  // the picker window's original page, or the current tab. Not once the user has used the form (typed in
  // the address or the name, pressed Pick Element or Add Site): an address emptied to type another stayed
  // empty only for a moment, the fill putting the current tab's back, and the name with it
  // (My-Prompt-Manager-nzbl)
  const [used, setUsed] = useState(false);
  const filled = useRef(false);
  // Filled before the tab's page had a title: named after the site, until that title comes
  const awaitsTitle = useRef(false);

  // The current tab as the form knows it. In the side panel the user goes from tab to tab with the form
  // open (usePickerWindow): opened on a page with no site to add, the form follows the tab until one fills
  // it in; filled or used, it is for that site, and a tab activated since, or another address of the tab,
  // changes nothing in it, its note included. What its own tab says goes on being read, its page's title;
  // and its site added or removed meanwhile from another surface shows or hides the note, whatever the tab
  // the user is on. A change that comes while a pick, Add Site or another control's request to Chrome runs,
  // its own tab's too, waits for its end (My-Prompt-Manager-uhbg)
  const [formTab, setFormTab] = useState(currentTabState);
  const keepsItsTab = used || newSiteUrl !== '';
  if (!pickWaits) {
    if (!keepsItsTab || formTab.currentTabUrl === currentTabState.currentTabUrl) {
      if (formTab !== currentTabState) {
        setFormTab(currentTabState);
      }
    } else if (formTab.currentTabUrl !== null) {
      const integrated = isAlreadyAdded(new URL(formTab.currentTabUrl).hostname, { siteConfigs, customSites });
      if (formTab.isCurrentSiteIntegrated !== integrated) {
        setFormTab({ ...formTab, isCurrentSiteIntegrated: integrated });
      }
    }
  }
  const { currentTabUrl, currentTabTitle, isCurrentSiteIntegrated } = formTab;

  // Auto-populate URL field in picker window mode
  useEffect(() => {
    if (filled.current || used) {
      return;
    }
    if (isPickerWindow && originalUrl) {
      filled.current = true;
      setNewSiteUrl(originalUrl);

      if (originalHostname) {
        try {
          const cleanName = originalHostname
            .replace(/^www\./, '')
            .replace(/\.(com|org|net|io|ai|app|dev)$/, '');
          const friendlyName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
          setNewSiteName(friendlyName);
        } catch {
          // If processing fails, leave the name empty
        }
      }
    }
  }, [isPickerWindow, originalUrl, originalHostname, used]);

  // Auto-populate URL and title fields with current tab when available
  useEffect(() => {
    if (used) {
      return;
    }
    if (filled.current) {
      // The first title alone: a page that goes on changing its own would change the name under the user's eyes
      if (awaitsTitle.current && currentTabTitle) {
        awaitsTitle.current = false;
        setNewSiteName(currentTabTitle);
      }
      return;
    }
    if (currentTabUrl && !isCurrentSiteIntegrated) {
      filled.current = true;
      awaitsTitle.current = !currentTabTitle;
      setNewSiteUrl(currentTabUrl);

      if (currentTabTitle) {
        setNewSiteName(currentTabTitle);
      } else {
        try {
          const url = new URL(currentTabUrl);
          const hostname = url.hostname;
          const cleanName = hostname
            .replace(/^www\./, '')
            .replace(/\.(com|org|net|io|ai|app|dev)$/, '');
          const friendlyName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
          setNewSiteName(friendlyName);
        } catch {
          // If URL parsing fails, leave the name empty
        }
      }
    }
  }, [currentTabUrl, currentTabTitle, isCurrentSiteIntegrated, used]);

  /**
   * Validates input, requests site permission, and adds a new custom site.
   * Parses the URL, checks for duplicates, requests permission for the origin,
   * constructs the site data with optional custom positioning, and triggers
   * content script injection on any already-open matching tabs.
   */
  const handleAddSite = useCallback(async () => {
    if (!newSiteUrl.trim()) {
      refuse('address', 'Please enter a URL');
      return;
    }

    // An address that names a scheme, in any case (Http://, FTP://), is read with it; one that does
    // not, such as httpbin.org or localhost:3000, is https
    const address = newSiteUrl.trim();
    const hasScheme = HAS_SCHEME.test(address);
    let url: URL;
    try {
      url = new URL(hasScheme ? address : `https://${address}`);
    } catch {
      refuse('address', 'Please enter a valid URL');
      return;
    }
    const hostname = url.hostname;
    const schemeName = hostname.replace(/\.$/, '');

    // The scheme goes into the permission request, where Chrome takes http and https only. Refused too,
    // a trailing dot dropped: a hostname that is http or https, whatever the address (SCHEME_NAMES);
    // another common scheme's name, only in an address with no scheme of its own, as a typo has
    // (OTHER_SCHEME_NAMES: https://ws/chat is a site). And one that holds a character no hostname has
    // (HOSTNAME_CHARACTERS)
    if (
      (url.protocol !== 'https:' && url.protocol !== 'http:') ||
      !HOSTNAME_CHARACTERS.test(hostname) ||
      SCHEME_NAMES.has(schemeName) ||
      (!hasScheme && OTHER_SCHEME_NAMES.has(schemeName))
    ) {
      refuse('address', 'Please enter a valid URL');
      return;
    }

    // Check if already exists
    if (isAlreadyAdded(hostname, { siteConfigs, customSites })) {
      refuse('address', 'This site is already added');
      return;
    }

    // An element picked on another site's page, or on a page the pick does not name, is refused before
    // Chrome is asked, rather than saved with a warning: saved, the site would hold that page's selector,
    // which finds nothing on its own pages, and its fingerprint, which holds that page's whole address,
    // and its configuration code would carry both (My-Prompt-Manager-79c8). Compared as the site is
    // matched to a page, on the exact hostname: any scheme, port or page of the site picks for it
    if (customSelector && pickedHostname !== hostname) {
      refuse(
        'pickedElsewhere',
        `The element was picked on ${pickedHostname ?? 'another site'}, not on ${hostname}. Pick it again on ${hostname}, or change the URL.`
      );
      return;
    }

    // The address's own scheme: an http address granted https only gets no Prompts button
    // (My-Prompt-Manager-v3hk). Every port: see originPatternOf
    const origin = originPatternOf(url);

    // Busy from here, while Chrome asks and the site is saved: a refusal above, made before Chrome is
    // asked, shows at once. This page's request for a site's permission until then (usePermissionRequest)
    await runAdd(() => runPermissionRequest(async (): Promise<BusyResult> => {
      // useSitePermissions answers false for a request that fails
      if (!(await requestPermissionForOrigin(origin))) {
        return () => { refuse('permission', 'Permission denied. Cannot add custom site without permission.'); };
      }

      const siteData: Omit<CustomSite, 'dateAdded'> = {
        hostname,
        displayName: newSiteName.trim() || hostname,
        enabled: true,
        ...(customSelector && {
          positioning: {
            mode: 'custom' as const,
            fingerprint: elementFingerprint || undefined,
            selector: customSelector,
            placement,
            offset: { x: offsetX, y: offsetY },
            zIndex,
            description: positioningDescription.trim() || undefined,
          },
        }),
      };

      // A save that fails says so and keeps the address, which is not at fault (My-Prompt-Manager-0qbx).
      // The caller logs it; said here alone, beside Add Site (My-Prompt-Manager-2vqm)
      try {
        if (onAddCustomSite) {
          await Promise.resolve(onAddCustomSite(siteData));
        }
      } catch (error) {
        // The other surface added a site of this hostname while Chrome asked: that one is kept, its picked
        // place included, and the address is at fault, as for a site already added (My-Prompt-Manager-uml4)
        return () => {
          if (error instanceof CustomSiteExistsError) {
            refuse('address', CUSTOM_SITE_ADDED_MEANWHILE);
          } else {
            refuse('save', "Couldn't save the site. Please try again.");
          }
          onNotSaved?.(hostname, error);
        };
      }

      // Inject content script immediately if tabs are open with this hostname
      try {
        const tabs = await chrome.tabs.query({ url: `*://${hostname}/*` });
        await Promise.allSettled(
          tabs
            .filter((tab): tab is chrome.tabs.Tab & { id: number } => tab.id !== undefined)
            .map((tab) =>
              chrome.runtime.sendMessage({
                type: 'REQUEST_INJECTION',
                data: { tabId: tab.id },
              })
            )
        );
      } catch {
        // Failed to inject content script into existing tabs - not critical
      }

      onAdded(hostname);
      return undefined;
    }));
  }, [
    newSiteUrl,
    newSiteName,
    siteConfigs,
    customSites,
    customSelector,
    elementFingerprint,
    pickedHostname,
    placement,
    offsetX,
    offsetY,
    zIndex,
    positioningDescription,
    onAddCustomSite,
    onNotSaved,
    onAdded,
    requestPermissionForOrigin,
    refuse,
    runAdd,
  ]);

  return (
    <div className="py-8 px-4 bg-raised border-2 border-dashed border-strong rounded-lg">
      <div className="text-center mb-6">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-accent-subtle text-accent mb-3">
          <svg className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
          </svg>
        </div>
        <h4 className="text-sm font-medium text-primary mb-1">Manual Configuration</h4>
        <p className="text-xs text-tertiary">Configure your custom site integration</p>
      </div>
      <div className="max-w-2xl mx-auto space-y-4">
        {/* Basic Information Card */}
        <div className="bg-card border border-default rounded-lg p-4">
          <h5 className="text-xs font-semibold text-secondary mb-3 uppercase tracking-wide">
            Basic Information
          </h5>
          <div className="space-y-3">
            <div>
              <label htmlFor="website-url" className="block text-xs font-medium text-secondary mb-1.5">
                Website URL *
              </label>
              <input
                id="website-url"
                type="text"
                value={newSiteUrl}
                onChange={(e) => {
                  setNewSiteUrl(e.target.value);
                  setUsed(true);
                  setRefusal(null);
                }}
                // The press holds the address while Chrome asks: an edit now would show, then be lost
                readOnly={adding}
                placeholder="example.com or https://example.com"
                aria-invalid={marksAddress ? true : undefined}
                aria-describedby={marksAddress ? refusalId : undefined}
                className={`w-full px-3 py-2 text-sm border rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input ${
                  marksAddress ? 'border-error' : 'border-input'
                }`}
              />

              {/* Auto-fill indicator: never once the user has used the form, which no fill then replaces */}
              {!isPickerWindow && currentTabUrl && !isCurrentSiteIntegrated && !newSiteUrl && !used && (
                <div className="mt-2 p-2 bg-accent-subtle border border-accent rounded-lg">
                  <div className="flex items-center gap-2">
                    <svg
                      className="w-4 h-4 text-accent"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                      />
                    </svg>
                    <div className="flex-1">
                      <p className="text-xs text-accent-strong font-medium">
                        Current page detected: {currentTabTitle || new URL(currentTabUrl).hostname}
                      </p>
                      <p className="text-xs text-accent mt-0.5">
                        Fields will auto-fill when you start adding this site
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Already integrated warning */}
              {!isPickerWindow && currentTabUrl && isCurrentSiteIntegrated && (
                <div className="mt-2 p-2 bg-warning-subtle border border-warning rounded-lg">
                  <div className="flex items-center gap-2">
                    <svg
                      className="w-4 h-4 text-warning"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
                      />
                    </svg>
                    <p className="text-xs text-warning">
                      <strong>Note:</strong> The current website ({new URL(currentTabUrl).hostname}) is already
                      integrated
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="display-name"
                className="block text-xs font-medium text-secondary mb-1.5"
              >
                Display Name
              </label>
              <input
                id="display-name"
                type="text"
                value={newSiteName}
                onChange={(e) => {
                  setNewSiteName(e.target.value);
                  setUsed(true);
                }}
                readOnly={adding}
                placeholder="My Website (optional)"
                className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input"
              />
            </div>
          </div>
        </div>

        {/* Element Picker Section */}
        <div className="bg-card border border-default rounded-lg p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h5 className="text-xs font-semibold text-secondary uppercase tracking-wide">
              Custom Positioning
            </h5>
            {/* Busy while it picks, in the Loading State as Add Site is: aria-disabled, never disabled, so
                Enter on it keeps the keyboard (My-Prompt-Manager-hwzy). It waits while Add Site is busy too,
                and while another control asks Chrome for a site's permission (My-Prompt-Manager-nzbl).
                Either way a press does nothing, at full strength with no hover change; an Enter or a Space
                held through the wait presses nothing once it ends (ignoreKeysHeldThroughWait): a fresh press does */}
            <button
              type="button"
              onKeyDown={(event) => { ignoreKeysHeldThroughWait(event, pickWaits); }}
              onClick={() => {
                if (pickWaits || permissionRequestUnderWay()) {
                  return;
                }
                // Picking again is a way past an element picked on another site's page: its reason goes,
                // as it goes when the address is edited
                setRefusal((current) => (current?.kind === 'pickedElsewhere' ? null : current));
                setUsed(true);
                void onStartElementPicker();
              }}
              aria-disabled={pickWaits ? true : undefined}
              aria-describedby={pickerError ? pickerErrorId : undefined}
              className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-3 py-1.5 bg-card text-secondary border border-strong text-xs font-medium rounded-lg focus-secondary transition-colors ${
                pickWaits ? 'cursor-wait' : 'hover:bg-muted'
              }`}
            >
              {/* The spinner of the Loading State in place of the icon, in the label's color and not read out */}
              {pickingElement ? (
                <span aria-hidden="true" className="size-3.5 border-2 border-current/30 border-t-current rounded-full animate-spin" />
              ) : (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M15 15l-2 5L9 9l11 4-5 2zm0 0l5 5M7.188 2.239l.777 2.897M5.136 7.965l-2.898-.777M13.95 4.05l-2.122 2.122m-5.657 5.656l-2.12 2.122"
                  />
                </svg>
              )}
              {pickingElement ? 'Picking...' : 'Pick Element'}
            </button>
          </div>
          <p className="text-xs text-tertiary mb-3">
            Specify where the prompt library icon should appear. If not set, the extension will automatically detect
            suitable input areas.
          </p>

          {/* An alert, which a screen reader reads as it enters the page: each start of the picker clears
              the error first (usePickerWindow), so each failure is a new one. It describes Pick Element,
              the control it is about, which takes no entry and so is never marked invalid
              (My-Prompt-Manager-b5qn) */}
          {pickerError && (
            <div id={pickerErrorId} role="alert" className="mt-2 p-3 bg-danger-subtle border border-danger rounded-lg">
              <p className="text-sm text-danger">{pickerError}</p>
              {pickerError.includes('refresh') && (
                <p className="text-xs text-danger mt-1">
                  This usually happens when the page was already open before the extension was installed or updated.
                </p>
              )}
            </div>
          )}

          {customSelector && (
            <div className="space-y-3 pt-3 border-t border-divider">
              {/* Placement */}
              <div>
                <label
                  htmlFor="placement-select"
                  className="block text-xs font-medium text-secondary mb-1.5"
                >
                  Placement
                </label>
                {/* A select cannot be readOnly: while Chrome asks it waits, aria-disabled, and neither opens
                    nor changes, the keyboard kept on it */}
                <select
                  id="placement-select"
                  value={placement}
                  onChange={(e) => {
                    if (adding) {
                      return;
                    }
                    setPlacement(e.target.value as 'before' | 'after' | 'inside-start' | 'inside-end');
                  }}
                  onMouseDown={(e) => {
                    if (adding) {
                      e.preventDefault();
                    }
                  }}
                  onKeyDown={(e) => {
                    if (adding && e.key !== 'Tab') {
                      e.preventDefault();
                    }
                  }}
                  aria-disabled={adding ? true : undefined}
                  className={`w-full px-3 py-2 text-sm border border-input rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input ${
                    adding ? 'cursor-wait' : ''
                  }`}
                >
                  <option value="before">Before element</option>
                  <option value="after">After element</option>
                  <option value="inside-start">Inside at start</option>
                  <option value="inside-end">Inside at end</option>
                </select>
              </div>

              {/* Offset */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="offset-x"
                    className="block text-xs font-medium text-secondary mb-1.5"
                  >
                    Offset X (px)
                  </label>
                  <input
                    id="offset-x"
                    type="number"
                    value={offsetX}
                    onChange={(e) => {
                      setOffsetX(Number(e.target.value));
                    }}
                    readOnly={adding}
                    className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input"
                    min="-500"
                    max="500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="offset-y"
                    className="block text-xs font-medium text-secondary mb-1.5"
                  >
                    Offset Y (px)
                  </label>
                  <input
                    id="offset-y"
                    type="number"
                    value={offsetY}
                    onChange={(e) => {
                      setOffsetY(Number(e.target.value));
                    }}
                    readOnly={adding}
                    className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input"
                    min="-500"
                    max="500"
                  />
                </div>
              </div>

              {/* Z-Index */}
              <div>
                <label
                  htmlFor="z-index"
                  className="block text-xs font-medium text-secondary mb-1.5"
                >
                  Z-Index
                </label>
                <input
                  id="z-index"
                  type="number"
                  value={zIndex}
                  onChange={(e) => {
                    setZIndex(Number(e.target.value));
                  }}
                  readOnly={adding}
                  className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input"
                  min="1"
                  max="2147483647"
                />
              </div>

              {/* Description */}
              <div>
                <label
                  htmlFor="positioning-description"
                  className="block text-xs font-medium text-secondary mb-1.5"
                >
                  Description
                </label>
                <input
                  id="positioning-description"
                  type="text"
                  value={positioningDescription}
                  onChange={(e) => {
                    setPositioningDescription(e.target.value);
                  }}
                  readOnly={adding}
                  placeholder="e.g., 'Next to submit button' (optional)"
                  className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input"
                />
              </div>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div ref={actionsRef} className="flex flex-col gap-3 pt-2">
          {/* Every refusal: an alert beside Add Site, which it describes and which keeps the keyboard
              (My-Prompt-Manager-rifi, My-Prompt-Manager-nzbl). A hostname with no break point wraps where
              it must */}
          {refusal !== null && (
            <div key={refusals} id={refusalId} role="alert" className="p-3 bg-danger-subtle border border-danger rounded-lg">
              <p className="text-sm text-danger break-words">{refusal.message}</p>
            </div>
          )}
          {/* Busy, or waiting for another control's request to Chrome or for Pick Element's start, it keeps
              the keyboard at full strength, with no hover change, and a press does nothing. Busy alone
              shows the spinner. It and Cancel ignore an Enter or a Space held through the wait
              (ignoreKeysHeldThroughWait), which would press them once it ends, Cancel taking the fields typed */}
          <button
            onKeyDown={(event) => { ignoreKeysHeldThroughWait(event, addSiteWaits); }}
            onClick={() => {
              if (addSiteWaits || permissionRequestUnderWay()) {
                return;
              }
              setUsed(true);
              void handleAddSite();
            }}
            aria-disabled={addSiteWaits ? true : undefined}
            aria-describedby={refusal !== null ? refusalId : undefined}
            className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-accent text-on-accent text-sm font-medium rounded-lg transition-colors focus-primary ${
              addSiteWaits ? 'cursor-wait' : 'hover:bg-accent-hover'
            }`}
          >
            {/* The spinner of the Loading State, in the label's color and not read out */}
            {adding && (
              <span aria-hidden="true" className="size-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
            )}
            {adding ? 'Adding Site...' : 'Add Site'}
          </button>
          <button
            onKeyDown={(event) => { ignoreKeysHeldThroughWait(event, cancelWaits); }}
            onClick={() => {
              // Waits while Add Site is busy or Pick Element starts: a press does nothing
              if (cancelWaits) {
                return;
              }
              onCancel();
            }}
            aria-disabled={cancelWaits ? true : undefined}
            className={`text-sm text-secondary underline transition-colors focus-interactive ${cancelWaits ? 'cursor-wait' : 'hover:text-primary'}`}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

export default AddCustomSiteForm;
