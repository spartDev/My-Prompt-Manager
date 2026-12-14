import { type FC, useCallback, useEffect, useId, useState } from 'react';

import { getPlatformByHostname } from '../../config/platforms';
import { type BusyResult, useBusyButton } from '../../hooks/useBusyButton';
import { originPatternOf, useSitePermissions } from '../../hooks/useSitePermissions';
import type { CustomSite, ElementFingerprint } from '../../types';

interface AddCustomSiteFormProps {
  siteConfigs: Record<string, unknown>;
  customSites: CustomSite[];
  onAddCustomSite?: (siteData: Omit<CustomSite, 'dateAdded'> & { positioning?: CustomSite['positioning'] }) => Promise<void> | void;
  onCancel: () => void;
  // Picker state from parent
  pickerState: {
    pickingElement: boolean;
    pickerError: string | null;
    customSelector: string;
    elementFingerprint: ElementFingerprint | null;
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

const AddCustomSiteForm: FC<AddCustomSiteFormProps> = ({
  siteConfigs,
  customSites,
  onAddCustomSite,
  onCancel,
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
  const [urlError, setUrlError] = useState('');
  // Counts the refusals, so that each one puts a new alert in the page: a screen reader announces an
  // alert as it enters, not the same text left in place by a second press (My-Prompt-Manager-v4yo)
  const [refusals, setRefusals] = useState(0);
  // Add Site keeps the keyboard while Chrome asks for the permission, Cancel and Pick Element waiting
  // with it: the Loading State of docs/DESIGN_GUIDELINES.md, a refusal held RETRY_FAILURE_HOLD_MS from
  // the press (useBusyButton). Never disabled: Chrome takes the keyboard from a disabled button, and
  // Enter on Add Site then left it on the page (My-Prompt-Manager-klsg)
  const { busy: adding, run: runAdd } = useBusyButton();
  const urlErrorId = useId();
  const pickerErrorId = useId();

  const refuse = useCallback((message: string) => {
    setUrlError(message);
    setRefusals((count) => count + 1);
  }, []);

  const { requestPermissionForOrigin } = useSitePermissions();

  const { isPickerWindow, originalUrl, originalHostname } = pickerWindowState;
  const { currentTabUrl, currentTabTitle, isCurrentSiteIntegrated } = currentTabState;
  const { pickingElement, pickerError, customSelector, elementFingerprint } = pickerState;

  // Auto-populate URL field in picker window mode
  useEffect(() => {
    if (isPickerWindow && originalUrl && !newSiteUrl) {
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
  }, [isPickerWindow, originalUrl, originalHostname, newSiteUrl]);

  // Auto-populate URL and title fields with current tab when available
  useEffect(() => {
    if (currentTabUrl && !isCurrentSiteIntegrated && !newSiteUrl) {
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
  }, [currentTabUrl, currentTabTitle, isCurrentSiteIntegrated, newSiteUrl]);

  /**
   * Validates input, requests site permission, and adds a new custom site.
   * Parses the URL, checks for duplicates, requests permission for the origin,
   * constructs the site data with optional custom positioning, and triggers
   * content script injection on any already-open matching tabs.
   */
  const handleAddSite = useCallback(async () => {
    if (!newSiteUrl.trim()) {
      refuse('Please enter a URL');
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
      refuse('Please enter a valid URL');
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
      refuse('Please enter a valid URL');
      return;
    }

    // Check if already exists
    if (getPlatformByHostname(hostname) || Object.keys(siteConfigs).includes(hostname) || customSites.some((s) => s.hostname === hostname)) {
      refuse('This site is already added');
      return;
    }

    // The address's own scheme: an http address granted https only gets no Prompts button
    // (My-Prompt-Manager-v3hk). Every port: see originPatternOf
    const origin = originPatternOf(url);

    // Busy from here, while Chrome asks: a refusal above, made before Chrome is asked, shows at once
    await runAdd(async (): Promise<BusyResult> => {
      try {
        const granted = await requestPermissionForOrigin(origin);

        if (!granted) {
          return () => { refuse('Permission denied. Cannot add custom site without permission.'); };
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

        if (onAddCustomSite) {
          await Promise.resolve(onAddCustomSite(siteData));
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

        onCancel();
        return undefined;
      } catch {
        return () => { refuse('Please enter a valid URL'); };
      }
    });
  }, [
    newSiteUrl,
    newSiteName,
    siteConfigs,
    customSites,
    customSelector,
    elementFingerprint,
    placement,
    offsetX,
    offsetY,
    zIndex,
    positioningDescription,
    onAddCustomSite,
    onCancel,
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
                  setUrlError('');
                }}
                placeholder="example.com or https://example.com"
                aria-invalid={urlError ? true : undefined}
                aria-describedby={urlError ? urlErrorId : undefined}
                className={`w-full px-3 py-2 text-sm border rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input ${
                  urlError ? 'border-error' : 'border-input'
                }`}
              />
              {urlError && (
                <p key={refusals} id={urlErrorId} role="alert" className="mt-1.5 text-xs text-danger">
                  {urlError}
                </p>
              )}

              {/* Auto-fill indicator */}
              {!isPickerWindow && currentTabUrl && !isCurrentSiteIntegrated && !newSiteUrl && (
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
                }}
                placeholder="My Website (optional)"
                className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input"
              />
            </div>
          </div>
        </div>

        {/* Element Picker Section */}
        <div className="bg-card border border-default rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h5 className="text-xs font-semibold text-secondary uppercase tracking-wide">
              Custom Positioning
            </h5>
            <button
              type="button"
              onClick={() => {
                // Waits while Add Site is busy: a press does nothing
                if (adding) {
                  return;
                }
                void onStartElementPicker();
              }}
              disabled={pickingElement}
              aria-disabled={adding ? true : undefined}
              aria-describedby={pickerError ? pickerErrorId : undefined}
              className={`flex items-center gap-1.5 px-3 py-1.5 bg-card text-secondary border border-strong text-xs font-medium rounded-lg focus-secondary transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                adding ? 'cursor-wait' : 'hover:bg-muted'
              }`}
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15 15l-2 5L9 9l11 4-5 2zm0 0l5 5M7.188 2.239l.777 2.897M5.136 7.965l-2.898-.777M13.95 4.05l-2.122 2.122m-5.657 5.656l-2.12 2.122"
                />
              </svg>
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
                <select
                  id="placement-select"
                  value={placement}
                  onChange={(e) => {
                    setPlacement(e.target.value as 'before' | 'after' | 'inside-start' | 'inside-end');
                  }}
                  className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input"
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
                  placeholder="e.g., 'Next to submit button' (optional)"
                  className="w-full px-3 py-2 text-sm border border-input rounded-lg bg-subtle text-primary placeholder:text-tertiary focus-input"
                />
              </div>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col gap-3 pt-2">
          {/* Busy, it keeps the keyboard at full strength, with no hover change, and a press does nothing */}
          <button
            onClick={() => {
              if (adding) {
                return;
              }
              void handleAddSite();
            }}
            aria-disabled={adding ? true : undefined}
            className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-accent text-on-accent text-sm font-medium rounded-lg transition-colors ${
              adding ? 'cursor-wait' : 'hover:bg-accent-hover'
            }`}
          >
            {/* The spinner of the Loading State, in the label's color and not read out */}
            {adding && (
              <span aria-hidden="true" className="size-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
            )}
            {adding ? 'Adding Site...' : 'Add Site'}
          </button>
          <button
            onClick={() => {
              // Waits while Add Site is busy: a press does nothing
              if (adding) {
                return;
              }
              onCancel();
            }}
            aria-disabled={adding ? true : undefined}
            className={`text-sm text-secondary underline transition-colors ${adding ? 'cursor-wait' : 'hover:text-primary'}`}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

export default AddCustomSiteForm;
