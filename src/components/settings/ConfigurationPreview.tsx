import type { FC } from 'react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useModalFocus } from '../../hooks/useModalFocus';
import type { CustomSiteConfiguration, SecurityWarning } from '../../types';
import { ignoreKeysHeldThroughWait } from '../../utils/keyboard';

interface ConfigurationPreviewProps {
  isOpen: boolean;
  config: CustomSiteConfiguration | null;
  warnings: SecurityWarning[];
  /**
   * A custom site has this hostname now: the import replaces it, and the preview says so. It can turn true
   * while the preview is open (My-Prompt-Manager-uml4)
   */
  duplicate: boolean;
  existingDisplayName?: string;
  onClose: () => void;
  onConfirm: () => void;
  /**
   * The import is busy: Chrome asks for the site, then it is saved. Replace & Import (or Import
   * Configuration) shows "Importing...", and every control waits with it (My-Prompt-Manager-d24h)
   */
  isProcessing?: boolean;
  /**
   * Another request to Chrome is open, Add Site's: Replace & Import waits for it without a spinner, so
   * Chrome is not asked a second time (My-Prompt-Manager-d24h), and a status beside it says why
   * (My-Prompt-Manager-2vqm)
   */
  waiting?: boolean;
  /**
   * Why the last import failed, Chrome refusing the site or the save failing. It shows here, beside the
   * button it describes, whatever the Notifications setting: under this modal a Notification or an alert
   * of the page is hidden (My-Prompt-Manager-xcyv)
   */
  error?: string | null;
  /** Counts the failures, so that each one puts a new alert in the page, which a screen reader announces */
  errorKey?: number;
}

interface ExistingConfigurationWarningProps {
  /** The name of the custom site the import would replace; null when there is none */
  existingName: string | null;
  /** Counts the failures: one shown takes room from the content, so a late warning is brought back into view */
  failures: number;
}

/**
 * Says that the import replaces a custom site. That site can be added while the preview is open, by the
 * other surface or by Add Site's grant: the warning is then an alert, read out as it enters, and is
 * scrolled into view, as the content can hold it out of sight (My-Prompt-Manager-uml4)
 */
const ExistingConfigurationWarning: FC<ExistingConfigurationWarningProps> = ({ existingName, failures }) => {
  const exists = existingName !== null;
  // Whether the site was there as the preview opened, and has stayed: the warning is then no news
  const [thereAtOpening, setThereAtOpening] = useState(exists);
  if (thereAtOpening && !exists) {
    setThereAtOpening(false);
  }
  const late = exists && !thereAtOpening;

  const boxRef = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a failure shown shrinks the content, which can push the warning out of view again
  useLayoutEffect(() => {
    if (late) {
      boxRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [late, failures]);

  if (!exists) {
    return null;
  }
  return (
    <div ref={boxRef} role={late ? 'alert' : undefined} className="scroll-my-5 rounded-lg border border-danger bg-danger-subtle p-3">
      <div className="flex items-center gap-2 mb-2">
        <svg className="w-4 h-4 text-danger" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
        </svg>
        <p className="text-xs font-semibold text-danger uppercase tracking-wide">Existing Configuration</p>
      </div>
      <p className="text-xs text-danger leading-relaxed">
        A custom site named <strong className="font-semibold">{existingName}</strong> already exists for this hostname. Importing will replace the current configuration.
      </p>
    </div>
  );
};

const ConfigurationPreview: FC<ConfigurationPreviewProps> = ({
  isOpen,
  config,
  warnings,
  duplicate,
  existingDisplayName,
  onClose,
  onConfirm,
  isProcessing = false,
  waiting = false,
  error = null,
  errorKey = 0
}) => {
  const modalRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const errorId = useId();
  const waitingId = useId();

  // While the import is busy, the Loading State of docs/DESIGN_GUIDELINES.md: Close, Cancel, the
  // backdrop and Escape wait with Replace & Import, which keeps the keyboard; none is disabled, since
  // Chrome takes the keyboard from a disabled button and Enter then left it on the page
  // (My-Prompt-Manager-d24h)
  const close = () => {
    if (!isProcessing) {
      onClose();
    }
  };
  const confirmWaits = isProcessing || waiting;
  const waitsForAnother = waiting && !isProcessing;

  // The press begun while the button said Import Configuration, the pointer or Space down on it. The site can
  // be added before it comes up: the click then lands on Replace & Import, a replacement the user was not
  // warned of, and does nothing. The next one does (My-Prompt-Manager-uml4). An Enter clicks as it goes down.
  // A press that ends with no click leaves nothing that a later click could take for its own: a pointer's
  // click always comes after its own pointer down, Space's record goes with the keyboard (blur) or the
  // preview, and a Space pressed while the button waits, which makes no click, is not noted
  const unwarnedPress = useRef<'pointer' | 'Space' | null>(null);
  useLayoutEffect(() => {
    if (!isOpen) {
      unwarnedPress.current = null;
    }
  }, [isOpen]);

  // Close, the safe choice, takes the focus first; Tab and Shift+Tab wrap inside, Escape closes,
  // and the focus goes back to Preview Configuration when the dialog closes
  useModalFocus({ isOpen: isOpen && config !== null, onClose: close, containerRef: modalRef, initialFocusRef: closeButtonRef });

  if (!isOpen || !config) {
    return null;
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="configuration-preview-title"
    >
      <div className={`absolute inset-0 bg-backdrop backdrop-blur-sm ${isProcessing ? 'cursor-wait' : ''}`} aria-hidden="true" onClick={close}></div>
      {/* A column no taller than the view: the content scrolls, so the footer and the reason beside its
          button stay in view. Where the content can shrink no further, the header and the footer taller
          than the view (a side panel 320 px wide and 300 px high, a reason shown), the panel scrolls
          itself, so Cancel can still be reached (My-Prompt-Manager-wy8f) */}
      <div
        ref={modalRef}
        tabIndex={-1}
        className="relative flex flex-col max-h-full max-w-lg w-full bg-raised rounded-2xl shadow-2xl border border-default overflow-x-hidden overflow-y-auto focus:outline-none"
      >
        {/* Header */}
        <div className="shrink-0 bg-card border-b border-default px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-subtle text-accent">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <div>
                <h3 id="configuration-preview-title" className="text-base font-semibold text-primary">
                  Review Configuration
                </h3>
                <p className="text-xs text-tertiary">
                  Confirm details before importing
                </p>
              </div>
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={close}
              aria-disabled={isProcessing ? true : undefined}
              className={`text-tertiary transition-colors focus-interactive ${isProcessing ? 'cursor-wait' : 'hover:text-primary'}`}
              aria-label="Close preview"
              data-testid="close-modal"
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Content. It takes the keyboard itself, as What's new's body does, so the arrow keys scroll it to
            what lies out of view, the Existing Configuration warning in the popup with a reason shown: it
            holds nothing else to focus (My-Prompt-Manager-wy8f). Its own name, not the dialog's, so that
            one is not read twice. No focus:outline-none: it would turn the ring off for focus-visible too */}
        <div
          role="region"
          aria-label="Configuration details"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take the keyboard to scroll when nothing inside it can (WCAG 2.1.1)
          tabIndex={0}
          className="min-h-0 px-6 py-5 space-y-4 overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        >

          {/* Site Information Card */}
          <div className="bg-card border border-default rounded-lg p-4">
            <h5 className="text-xs font-semibold text-secondary uppercase tracking-wide mb-3">Site Information</h5>
            <div className="space-y-3">
              <div>
                <p className="text-xs font-medium text-tertiary mb-1">Hostname</p>
                <p className="text-sm font-medium text-primary break-all">{config.hostname}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-tertiary mb-1">Display Name</p>
                <p className="text-sm font-medium text-primary">{config.displayName}</p>
              </div>
            </div>
          </div>

          {/* Custom Positioning Card */}
          {config.positioning && (
            <div className="bg-card border border-default rounded-lg p-4">
              <h5 className="text-xs font-semibold text-secondary uppercase tracking-wide mb-3">Custom Positioning</h5>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-xs font-medium text-tertiary mb-1">Placement</p>
                    <p className="text-sm font-medium text-primary">{config.positioning.placement}</p>
                  </div>
                  {config.positioning.zIndex !== undefined && (
                    <div>
                      <p className="text-xs font-medium text-tertiary mb-1">Z-Index</p>
                      <p className="text-sm font-medium text-primary">{config.positioning.zIndex}</p>
                    </div>
                  )}
                </div>
                {config.positioning.offset && (
                  <div>
                    <p className="text-xs font-medium text-tertiary mb-1">Offset</p>
                    <p className="text-sm font-medium text-primary">
                      X: {config.positioning.offset.x}px, Y: {config.positioning.offset.y}px
                    </p>
                  </div>
                )}
                {config.positioning.description && (
                  <div>
                    <p className="text-xs font-medium text-tertiary mb-1">Description</p>
                    <p className="text-sm text-secondary">{config.positioning.description}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Security Warnings */}
          {warnings.length > 0 && (
            <div className="rounded-lg border border-warning bg-warning-subtle p-3">
              <div className="flex items-center gap-2 mb-2">
                <svg className="w-4 h-4 text-warning" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                </svg>
                <p className="text-xs font-semibold text-warning uppercase tracking-wide">Security Notes</p>
              </div>
              <ul className="space-y-1.5">
                {warnings.map((warning) => (
                  <li key={`${warning.field}-${warning.message}`} className="text-xs text-warning flex gap-1.5">
                    <span className="text-warning">•</span>
                    <span><strong className="font-semibold">{warning.field}:</strong> {warning.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Duplicate Warning */}
          <ExistingConfigurationWarning existingName={duplicate ? existingDisplayName ?? config.displayName : null} failures={errorKey} />
        </div>

        {/* Footer */}
        <div className="shrink-0 bg-card border-t border-default px-6 py-4">
          {/* Why the import failed: an alert beside the button it describes, in Add Site's danger box */}
          {error && (
            <div key={errorKey} id={errorId} role="alert" className="mb-3 p-3 bg-danger-subtle border border-danger rounded-lg">
              <p className="text-sm text-danger">{error}</p>
            </div>
          )}
          {/* Why the button does nothing: the control that asks Chrome, a busy Add Site, is under this modal
              or gone. One plain line, as the footer never shrinks (My-Prompt-Manager-wy8f) */}
          {waitsForAnother && (
            <p id={waitingId} role="status" className="mb-3 text-xs text-secondary">
              Chrome is asking for another permission. Answer it first.
            </p>
          )}
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
            <button
              type="button"
              onClick={close}
              aria-disabled={isProcessing ? true : undefined}
              className={`px-4 py-2 text-sm font-medium rounded-lg border border-strong bg-card text-secondary focus-secondary transition-colors ${
                isProcessing ? 'cursor-wait' : 'hover:bg-muted'
              }`}
            >
              Cancel
            </button>
            {/* Busy, or waiting for Add Site's request, it keeps the keyboard at full strength, with no
                hover change, and a press does nothing; an Enter or a Space held through the wait imports
                nothing once it ends (ignoreKeysHeldThroughWait): a fresh press does */}
            <button
              type="button"
              onPointerDown={() => { unwarnedPress.current = duplicate ? null : 'pointer'; }}
              onKeyDown={(event) => {
                // A Space held goes on with the press it began
                if (event.key === ' ' && !event.repeat) {
                  unwarnedPress.current = duplicate || confirmWaits ? null : 'Space';
                }
                ignoreKeysHeldThroughWait(event, confirmWaits);
              }}
              onBlur={() => {
                if (unwarnedPress.current === 'Space') {
                  unwarnedPress.current = null;
                }
              }}
              onClick={(event) => {
                // `detail` counts the pointer's clicks: 0 for a key's click, and for assistive technology's
                const press = event.detail > 0 ? 'pointer' : 'Space';
                const unwarned = duplicate && unwarnedPress.current === press;
                unwarnedPress.current = null;
                if (!confirmWaits && !unwarned) {
                  onConfirm();
                }
              }}
              aria-disabled={confirmWaits ? true : undefined}
              aria-describedby={[error && errorId, waitsForAnother && waitingId].filter(Boolean).join(' ') || undefined}
              className={`flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg bg-accent text-on-accent transition-colors focus-primary ${
                confirmWaits ? 'cursor-wait' : 'hover:bg-accent-hover'
              }`}
            >
              {/* The spinner of the Loading State, in the label's color and not read out */}
              {isProcessing && (
                <span aria-hidden="true" className="size-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
              )}
              {isProcessing ? 'Importing...' : duplicate ? 'Replace & Import' : 'Import Configuration'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ConfigurationPreview;
