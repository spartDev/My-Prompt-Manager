/**
 * Element Picker Module
 * Provides visual element selection functionality for custom positioning
 */

import { repairablePlatformHostname } from '../../services/iconPlacementRepairs';
import { isHashClass, keepsAttribute, keepsIdentifier, MAX_SELECTOR_LENGTH } from '../../utils/pickedValues';
import { getElementFingerprintGenerator } from '../utils/element-fingerprint';
import { debug, info, isDebugMode } from '../utils/logger';
import { isOrphaned } from '../utils/orphan';
import { countsBeside, own, PROMPTS_BUTTON } from '../utils/own';

import { sensitiveAttributeOf } from './sensitive-attributes';

// Interface for audit log details
interface AuditDetails {
  reason?: string;
  selector?: string;
  domain?: string;
  elementType?: string;
  secure?: boolean;
  url?: string;
  timestamp?: string;
  [key: string]: unknown; // Allow additional properties while maintaining type safety
}

/** Whether the picker refuses an element, and what it tells the user */
interface BlockCheck {
  blocked: boolean;
  reason?: string;
  /** What to pick instead, for an element refused for another reason than what it may hold */
  advice?: string;
}

/**
 * On a Platform, the page itself: the icon goes before the element picked, and before the page it would
 * leave the chat box for the page's corner, and push the page down. Its pick is refused in the service
 * worker too (overrideFromPick)
 */
const WHOLE_PAGE: BlockCheck = {
  blocked: true,
  reason: 'It is the whole page',
  advice: 'Click the chat box, or a button beside it'
};

// Constants for element picker configuration
const MAX_DOM_DEPTH = 50; // Maximum depth to prevent infinite loops when traversing DOM
const MAX_AUDIT_ENTRIES = 50; // Maximum audit log entries to store in memory
const WARNING_DISMISS_TIMEOUT = 3000; // Auto-dismiss timeout for warning messages (ms)
const SELECTOR_PATH_DEPTH = 5; // Levels of the path the information box shows; a pick's goes further up, to MAX_DOM_DEPTH, until it names the element
const MAX_CLASS_NAMES = 2; // Maximum number of class names to use in selectors
const LOOK_INTERVAL = 1000; // How often the picker looks whether what started it is still there (ms)
const LOOKS_BEFORE_HELD = 5; // Looks given to the page that asked for a pick to hold it (holdPick)

/** Sets what no rule of the page wins over: inline, and `!important` */
const keepStyle = (element: HTMLElement, style: Record<string, string>): void => {
  for (const [property, value] of Object.entries(style)) {
    element.style.setProperty(property, value, 'important');
  }
};

/**
 * A level of a pick's path as the page that holds the Prompts button must be asked for it: the third button of
 * its toolbar, that one not counted. Nothing is moved in the page, which could see it. `of` is in Chrome since 111
 */
const withoutPromptsButton = (level: string): string => level
  .replace(/^(.+):nth-of-type\((\d+)\)$/s, `$1:nth-child($2 of $1:not(${PROMPTS_BUTTON}))`)
  .replace(/:nth-child\((\d+)\)$/, `:nth-child($1 of :not(${PROMPTS_BUTTON}))`);

/** The highest count up to `most` that `holds`: 0 does, whatever `most` is, and none past the first that does not. By halves: each look can search the whole page */
const highestThat = (most: number, holds: (count: number) => boolean): number => {
  let [yes, no] = [0, most + 1];
  while (no - yes > 1) {
    const half = Math.floor((yes + no) / 2);
    if (holds(half)) { yes = half; } else { no = half; }
  }
  return yes;
};

// Sensitive field selectors that should be blocked
const BLOCKED_SELECTORS = [
  'input[type="password"]',
  'input[type="hidden"]',
  'input[type="tel"]',
  'input[type="email"]',
  'input[type="ssn"]',
  'input[data-sensitive]',
  'input[data-private]',
  '[autocomplete*="cc-"]',           // Credit card fields
  '[autocomplete*="password"]',       // Password managers
  '[autocomplete*="transaction-"]',   // Payment fields
  '[autocomplete*="one-time-code"]',  // 2FA codes
  '.sensitive',                        // Custom sensitive class
  '[data-testid*="password"]',        // Common test IDs
  '[id*="cvv"]',                      // CVV fields
  '[id*="pin"]',                      // PIN fields
  '[name*="creditcard"]',             // Credit card by name
  '[name*="ssn"]',                    // SSN by name
  '[aria-label*="password"]',         // Accessibility labels
  'iframe'                             // Prevent iframe interaction
];

// Sensitive domain patterns
const SENSITIVE_DOMAINS = [
  /\.bank/i,
  /banking\./i,
  /\.gov/i,
  /healthcare/i,
  /medical/i,
  /paypal\./i,
  /stripe\./i,
  /square\./i,
  /venmo\./i,
  /coinbase\./i,
  /kraken\./i,
  /binance\./i,
  /\.tax/i,
  /irs\./i,
  /insurance/i,
  /fidelity\./i,
  /vanguard\./i,
  /schwab\./i,
  /wellsfargo\./i,
  /chase\./i,
  /bankofamerica\./i,
  /citibank\./i
];

/**
 * `attempt` names the start of the service worker an activation came from; a deactivation that names one
 * ends only that activation. `pickId`, on an activation, names the pick of a page that waits on it
 */
type ElementPickerMessage = { source?: string; type?: string; attempt?: string; pickId?: string };

interface ElementPickerListeners {
  pointerdown?: EventListener;
  /** Of both a pointerup and a pointercancel */
  release?: EventListener;
  mousemove?: EventListener;
  scroll?: EventListener;
  click?: EventListener;
  keydown?: EventListener;
  pagehide?: EventListener;
}

/**
 * Whether this click is the user's own on what the pointer is on: of a mouse, a pen or a finger, or of an
 * assistive tool that activates an element, which Chrome sends as a mouse's press and click. Neither the
 * page's script (not trusted) nor a key on the control that has the focus (trusted, no `detail`) says
 * anything of the element highlighted (My-Prompt-Manager-2hxy).
 *
 * Both are needed against the page's script, which can click a label: Chrome answers with a click of its own
 * on the label's control. Up to Chrome 147 that one is trusted, and has no `detail` whatever the script's
 * had; from 148 on it is not trusted, and has the script's `detail` (simulated_event_util.cc)
 */
const isPointerClick = (event: MouseEvent): boolean => event.isTrusted && event.detail > 0;

export class ElementPicker {
  private isActive = false;
  /** The start of the service worker this activation came from, if any */
  private attempt: string | undefined;
  /** The name of the pick when a page of the extension waits on it, and holds it (src/utils/holdPick.ts) */
  private pickId: string | undefined;
  /** The port by which that page holds the pick: Chrome closes it with the page, and with the extension */
  private hold: chrome.runtime.Port | null = null;
  private looksUnheld = 0;
  private lookInterval: ReturnType<typeof setInterval> | undefined;
  private overlay: HTMLDivElement | null = null;
  private highlightBox: HTMLDivElement | null = null;
  private infoBox: HTMLDivElement | null = null;
  private currentElement: Element | null = null;
  /** Where the pointer last moved to, in the window */
  private pointer: { x: number; y: number } | null = null;
  /** The press under way, of the mouse's main button or of a pen: the element it was made on, that element's box and whether it was shown then, and its place */
  private press: { by: string; element: Element; box: DOMRect; at: { x: number; y: number }; shown: boolean } | null = null;
  /** Whether the user's last press was on another element than the highlighted one (handlePress) */
  private pressedElsewhere = false;
  private originalCursor: string = '';
  private listeners: ElementPickerListeners = {};
  private auditLog: Array<{
    timestamp: number;
    action: string;
    details: AuditDetails;
  }> = [];

  constructor() {
    this.handleMouseMove = this.handleMouseMove.bind(this);
    this.handleClick = this.handleClick.bind(this);
    this.handleKeyDown = this.handleKeyDown.bind(this);
  }

  /**
   * Check if an element is blocked for security reasons, or is the whole page of a Platform
   */
  private isElementBlocked(element: Element): BlockCheck {
    if ((element === document.body || element === document.documentElement) && repairablePlatformHostname(window.location.href) !== null) {
      return WHOLE_PAGE;
    }

    // Check if element matches blocked selectors
    for (const selector of BLOCKED_SELECTORS) {
      try {
        if (own(element, 'matches')(selector)) {
          return {
            blocked: true,
            reason: `Sensitive field detected: ${selector}`
          };
        }
      } catch (error) {
        // Invalid selector, skip
        debug('[ElementPicker] Invalid selector:', { selector, error });
        continue;
      }
    }

    // Check if element is within a blocked container
    try {
      const sensitiveParent = own(element, 'closest')(BLOCKED_SELECTORS.join(','));
      if (sensitiveParent) {
        return {
          blocked: true,
          reason: 'Element is within a sensitive container'
        };
      }
    } catch (error) {
      // Invalid selector combination, continue with individual checks
      debug('[ElementPicker] Error checking parent containers:', { error: String(error) });
    }

    // Check the words of its attributes
    const sensitive = sensitiveAttributeOf(element, BLOCKED_SELECTORS.join(','));
    if (sensitive) {
      return {
        blocked: true,
        reason: sensitive.in === 'name'
          ? `Sensitive attribute detected: ${sensitive.name}`
          : `Sensitive attribute value detected: ${sensitive.name}="[REDACTED]"`
      };
    }

    return { blocked: false };
  }

  /**
   * Check if current domain is sensitive or requires confirmation
   */
  private isDomainSensitive(): { sensitive: boolean; requiresConfirmation: boolean } {
    const hostname = window.location.hostname;
    const href = window.location.href;

    // Check against sensitive domain patterns
    for (const pattern of SENSITIVE_DOMAINS) {
      if (pattern.test(hostname) || pattern.test(href)) {
        return { sensitive: true, requiresConfirmation: true };
      }
    }

    // Check for HTTPS and common sensitive indicators
    if (window.location.protocol === 'https:') {
      const sensitiveIndicators = /login|signin|checkout|payment|account|profile|banking|financial/i;
      if (sensitiveIndicators.test(href)) {
        return { sensitive: false, requiresConfirmation: true };
      }
    }

    return { sensitive: false, requiresConfirmation: false };
  }

  /**
   * Show warning message for blocked elements
   */
  private showWarning(message: string, element: Element): boolean {
    // Create warning overlay
    const warning = document.createElement('div');
    warning.id = 'mpm-security-warning';
    warning.style.cssText = `
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      pointer-events: none;
      background: #dc2626;
      color: white;
      padding: 16px 24px;
      border-radius: 8px;
      z-index: 2147483647;
      font-size: 14px;
      font-family: 'Segoe UI', system-ui, sans-serif;
      box-shadow: 0 10px 25px rgba(0,0,0,0.3);
      max-width: 400px;
      text-align: center;
      border: 2px solid #b91c1c;
    `;
    warning.textContent = message;
    document.body.appendChild(warning);

    // Auto-remove after 3 seconds
    setTimeout(() => {
      if (warning.parentNode) {
        warning.remove();
      }
    }, WARNING_DISMISS_TIMEOUT);

    // Log attempt for audit
    this.logAudit('blocked_selection', {
      reason: message,
      selector: this.shortPath(element),
      domain: window.location.hostname
    });

    return false; // Prevent selection
  }

  /**
   * Log audit events for security monitoring
   */
  private logAudit(action: string, details: AuditDetails): void {
    const entry = {
      timestamp: Date.now(),
      action,
      details: {
        ...details,
        url: window.location.href,
        timestamp: new Date().toISOString()
      }
    };

    this.auditLog.push(entry);

    // Store last 50 entries in session storage for debugging
    if (this.auditLog.length > MAX_AUDIT_ENTRIES) {
      this.auditLog.shift();
    }

    try {
      sessionStorage.setItem(
        'element-picker-audit',
        JSON.stringify(this.auditLog)
      );
    } catch (error) {
      // Session storage might be full or disabled
      debug('[ElementPicker] Audit log storage failed:', { error: String(error) });
    }

    // Log to console in debug mode (sanitized for security)
    if (isDebugMode()) {
      const sanitizedDetails = this.sanitizeAuditDetailsForLogging(details);
      // biome-ignore lint/suspicious/noConsole: opt-in audit trail, printed only in Debug mode
      console.log(`[ElementPicker Audit] ${action}:`, sanitizedDetails);
    }
  }

  /**
   * Sanitize audit details for safe console logging
   */
  private sanitizeAuditDetailsForLogging(details: AuditDetails): Record<string, unknown> {
    const sanitized: Record<string, unknown> = {};
    
    // Safe fields that don't contain sensitive information
    const safeFields = ['elementType', 'secure', 'timestamp'];
    
    for (const field of safeFields) {
      if (details[field] !== undefined) {
        sanitized[field] = details[field];
      }
    }
    
    // Sanitize potentially sensitive fields
    if (details.reason) {
      // Only log generic reason categories, not specific values
      sanitized.reasonType = details.reason.includes('password') ? 'password_field' :
                           details.reason.includes('credit') ? 'payment_field' :
                           details.reason.includes('sensitive') ? 'sensitive_field' :
                           details.reason.includes('attribute') ? 'sensitive_attribute' :
                           'other';
    }
    
    if (details.selector) {
      // Only log selector type, not the actual selector
      sanitized.selectorType = details.selector.startsWith('#') ? 'id_selector' :
                              details.selector.includes('.') ? 'class_selector' :
                              details.selector.includes('[') ? 'attribute_selector' :
                              'path_selector';
    }
    
    if (details.domain) {
      // Only log domain classification, not actual domain
      const domain = details.domain;
      sanitized.domainType = SENSITIVE_DOMAINS.some(pattern => pattern.test(domain)) 
        ? 'sensitive_domain' : 'regular_domain';
    }
    
    if (details.url) {
      // Only log URL protocol and whether it contains sensitive indicators
      try {
        const url = new URL(details.url);
        sanitized.protocol = url.protocol;
        sanitized.hasSensitivePath = /login|signin|checkout|payment|account|profile|banking|financial/i.test(url.pathname);
      } catch {
        sanitized.protocol = 'invalid';
        sanitized.hasSensitivePath = false;
      }
    }
    
    return sanitized;
  }

  /**
   * Get element depth in DOM tree
   */
  private getElementDepth(element: Element): number {
    let depth = 0;
    let current = element.parentElement;
    while (current && depth < MAX_DOM_DEPTH) { // Prevent infinite loops
      depth++;
      current = current.parentElement;
    }
    return depth;
  }

  /**
   * Check if element is visible
   */
  private isElementVisible(element: Element): boolean {
    const rect = own(element, 'getBoundingClientRect')();
    const style = window.getComputedStyle(element);
    
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      style.opacity !== '0'
    );
  }

  /**
   * Activate the element picker. `pickId` names the pick of a page that waits on it: that page holds it
   * from then on (`holdBy`). A pick with no name, "Place the icon"'s from the action popup, which closes
   * as it starts, is held by none
   */
  activate(attempt?: string, pickId?: string): void {
    // A start that activates the picker again takes it over: its deactivation is now the one that ends
    // it, and the page that asked for the earlier pick holds it no more
    this.attempt = attempt;
    this.letGo();
    this.pickId = pickId;
    if (this.isActive) {return;}
    
    info('[ElementPicker] Activating element picker mode');
    this.isActive = true;
    
    // Store original cursor
    this.originalCursor = document.body.style.cursor;
    
    // Create UI elements
    this.createOverlay();
    this.createHighlightBox();
    this.createInfoBox();
    
    // Add event listeners
    this.attachEventListeners();
    this.lookInterval = setInterval(() => { this.look(); }, LOOK_INTERVAL);
    
    // Set cursor style
    document.body.style.cursor = 'crosshair';
  }

  /**
   * Deactivate the element picker
   */
  deactivate(attempt?: string): void {
    if (!this.isActive) {return;}
    // A deactivation sent for an earlier start leaves the picker of a later one active
    if (attempt !== undefined && attempt !== this.attempt) {return;}
    
    info('[ElementPicker] Deactivating element picker mode');
    this.isActive = false;
    clearInterval(this.lookInterval);
    
    // Remove UI elements
    this.removeUI();
    
    // Remove event listeners
    this.detachEventListeners();
    
    // Restore cursor
    document.body.style.cursor = this.originalCursor;
    
    // Clear current element
    this.currentElement = null;
    this.pointer = null;
    this.press = null;
    this.pressedElsewhere = false;
    
    // Last, as what tells the extension comes once the picker has left the page (tell)
    this.letGo();
  }

  /**
   * Holds the pick by this port of the page that waits on it, until Chrome closes it: the side panel or
   * the picker window closed, or the extension updated, turned off or removed. The picker then leaves. A
   * port of a pick that has ended, or that another has replaced, is refused
   */
  holdBy(port: chrome.runtime.Port): void {
    if (!this.isActive || this.pickId === undefined || port.name !== this.pickId) {
      this.release(port);
      return;
    }
    this.letGo();
    this.hold = port;
    port.onDisconnect.addListener(() => {
      if (this.hold === port) {
        this.hold = null;
        this.cancel();
      }
    });
  }

  /**
   * Closes the port of a pick that has ended, or that another has replaced, with a word first: the service
   * worker tells that page how. A port that closes with none is of a page left (src/utils/holdPick.ts)
   */
  private release(port: chrome.runtime.Port): void {
    port.postMessage({ type: 'PICK_ENDED' });
    port.disconnect();
  }

  /** Closes the port that holds the pick, if any, and waits for another from the start */
  private letGo(): void {
    // In an orphaned script Chrome has closed it already
    if (this.hold && !isOrphaned()) {
      this.release(this.hold);
    }
    this.hold = null;
    this.looksUnheld = 0;
  }

  /**
   * Whether what started the pick is still there, for what no port tells: the extension gone from under a
   * pick no page holds, and a page closed before it could hold its own. The picker leaves if not
   */
  private look(): void {
    if (this.pickId !== undefined && !this.hold) {
      this.looksUnheld++;
    }
    if (isOrphaned() || this.looksUnheld > LOOKS_BEFORE_HELD) {
      this.cancel();
    }
  }

  /**
   * Ends the pick with no element, whatever ends it: Escape, the page left, a sensitive site, or what
   * started it gone. The service worker, if the extension is still there, forgets the pick and tells the
   * page that asked, by the start it names: it may have stored a later one's since
   */
  private cancel(): void {
    this.deactivate();
    this.tell({ type: 'PICKER_CANCELLED', attempt: this.attempt });
  }

  /**
   * Tells the service worker how the pick ended, once the picker has left the page: the extension updated,
   * turned off or removed under the page leaves this script with no chrome.runtime, or one that throws, and
   * nothing to tell. The picker told it first, and kept every click (My-Prompt-Manager-nzbl)
   */
  private tell(message: object): void {
    try {
      chrome.runtime.sendMessage(message).catch((error: unknown) => {
        debug('[ElementPicker] The service worker was not told:', { error: String(error) });
      });
    } catch (error) {
      debug('[ElementPicker] The extension is gone:', { error: String(error) });
    }
  }

  /**
   * Create overlay for visual feedback. What it holds is placed from its corner, so its size only gives the
   * scale it is drawn at: in per cent it would have the height of a transformed body, which can be 0.
   *
   * For the overlay and the highlight, no rule of the page for its divs places, sizes, clips or hides them:
   * `all` takes every property from it but `direction` and `unicode-bidi`, which place no box that has its
   * left, top, width and height. The page acts on them through its `<html>` and `<body>` alone, whose zoom and
   * scale placeHighlight reads, though not a rotation. In a contrast theme they keep their own colors or take
   * the system's, as the page does (`forced-color-adjust`)
   */
  private createOverlay(): void {
    this.overlay = document.createElement('div');
    this.overlay.id = 'mpm-element-picker-overlay';
    keepStyle(this.overlay, {
      all: 'initial',
      'forced-color-adjust': 'inherit',
      position: 'fixed',
      top: '0',
      left: '0',
      width: '100px',
      height: '100px',
      'pointer-events': 'none',
      'z-index': '2147483646'
    });
    document.body.appendChild(this.overlay);
  }

  /**
   * Create highlight box for hovering elements
   */
  private createHighlightBox(): void {
    this.highlightBox = document.createElement('div');
    this.highlightBox.id = 'mpm-element-highlight';
    keepStyle(this.highlightBox, {
      all: 'initial',
      'forced-color-adjust': 'inherit',
      position: 'absolute',
      'box-sizing': 'border-box',
      border: '2px solid #7c3aed',
      background: 'rgba(124, 58, 237, 0.1)',
      'pointer-events': 'none',
      'z-index': '2147483647',
      'box-shadow': '0 0 0 1px rgba(124, 58, 237, 0.3)'
    });
    
    if (this.overlay) {
      this.overlay.appendChild(this.highlightBox);
    }
  }

  /**
   * Create info box to show element details
   */
  private createInfoBox(): void {
    this.infoBox = document.createElement('div');
    this.infoBox.id = 'mpm-element-info';
    this.infoBox.style.cssText = `
      position: fixed;
      bottom: 20px;
      right: 20px;
      background: #1f2937;
      color: white;
      padding: 12px 16px;
      border-radius: 8px;
      font-family: 'Segoe UI', system-ui, sans-serif;
      font-size: 13px;
      line-height: 1.5;
      max-width: 400px;
      box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06);
      z-index: 2147483647;
      pointer-events: none;
    `;
    
    this.infoBox.innerHTML = `
      <div style="font-weight: 600; margin-bottom: 4px; color: #a78bfa;">Select an element</div>
      <div style="color: #9ca3af; font-size: 12px;">Click to select • ESC to cancel</div>
    `;
    
    document.body.appendChild(this.infoBox);
  }

  /**
   * Remove all UI elements
   */
  private removeUI(): void {
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
    }
    
    if (this.highlightBox) {
      this.highlightBox = null;
    }
    
    if (this.infoBox) {
      this.infoBox.remove();
      this.infoBox = null;
    }
  }

  /**
   * Attach event listeners
   */
  private attachEventListeners(): void {
    // Use capture phase to intercept events before page handlers
    const boundHandleMouseMove: EventListener = (event: Event) => {
      this.handleMouseMove(event as MouseEvent);
    };
    const boundHandleScroll: EventListener = (event: Event) => {
      // The page's script scrolls nothing by an event it makes
      if (event.isTrusted) {
        this.pointAt({ glide: false });
      }
    };
    const boundHandlePress: EventListener = (event: Event) => {
      this.handlePress(event as PointerEvent);
    };
    // With no move after it, what scrolls under the mouse is then highlighted again
    const boundHandleRelease: EventListener = (event: Event) => {
      if (event.isTrusted) {
        this.press = null;
      }
    };
    const boundHandleClick: EventListener = (event: Event) => {
      this.handleClick(event as MouseEvent);
    };
    const boundHandleKeyDown: EventListener = (event: Event) => {
      this.handleKeyDown(event as KeyboardEvent);
    };
    // The page unloads (a reload, a navigation): the pick can no longer come. Chrome closes the port, with no
    // word of the picker's, and that tells the page that holds the pick: what is sent to a service worker
    // Chrome has stopped is lost, as it starts none for a page that goes (My-Prompt-Manager-34hd)
    const boundHandlePageHide: EventListener = () => {
      this.hold = null;
      this.cancel();
    };
    
    document.addEventListener('mousemove', boundHandleMouseMove, true);
    // Captured on the document, it hears the window scroll and every container of the page, but for those
    // in a shadow root, whose scroll events stay in it (handlePress)
    document.addEventListener('scroll', boundHandleScroll, { capture: true, passive: true });
    // On the window, before the page's own handlers on the document: what they change on the press comes after
    window.addEventListener('pointerdown', boundHandlePress, true);
    window.addEventListener('pointerup', boundHandleRelease, true);
    // A drag of what the page lets drag, say
    window.addEventListener('pointercancel', boundHandleRelease, true);
    document.addEventListener('click', boundHandleClick, true);
    document.addEventListener('keydown', boundHandleKeyDown, true);
    window.addEventListener('pagehide', boundHandlePageHide);
    
    // Store listeners for cleanup
    this.listeners.mousemove = boundHandleMouseMove;
    this.listeners.scroll = boundHandleScroll;
    this.listeners.pointerdown = boundHandlePress;
    this.listeners.release = boundHandleRelease;
    this.listeners.click = boundHandleClick;
    this.listeners.keydown = boundHandleKeyDown;
    this.listeners.pagehide = boundHandlePageHide;
  }

  /**
   * Detach event listeners
   */
  private detachEventListeners(): void {
    const { mousemove, scroll, pointerdown, release, click, keydown, pagehide } = this.listeners;

    if (mousemove) {
      document.removeEventListener('mousemove', mousemove, true);
    }
    if (scroll) {
      document.removeEventListener('scroll', scroll, true);
    }
    if (pointerdown) {
      window.removeEventListener('pointerdown', pointerdown, true);
    }
    if (release) {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    }
    if (click) {
      document.removeEventListener('click', click, true);
    }
    if (keydown) {
      document.removeEventListener('keydown', keydown, true);
    }
    if (pagehide) {
      window.removeEventListener('pagehide', pagehide);
    }

    this.listeners = {};
  }

  /**
   * Handle mouse movement
   */
  private handleMouseMove(event: MouseEvent): void {
    if (!this.isActive) {return;}
    
    // Prevent default to avoid interference
    event.stopPropagation();
    
    // The page's script moves no pointer (My-Prompt-Manager-2hxy)
    if (!event.isTrusted) {return;}
    
    this.pointer = { x: event.clientX, y: event.clientY };
    // Released, or a pen, which takes what it is on as it moves
    if ((event.buttons & 1) === 0 || this.press?.by === 'pen') {
      this.press = null;
    }
    this.pointAt({ glide: true });
  }

  /**
   * Takes the element under the pointer, which a click then picks, and draws the highlight on it: as the
   * pointer moves, where the highlight glides to it, and as the page scrolls under a pointer that stays
   * still. Pressed, the mouse keeps the element it was pressed on, as either happens (stillPressed)
   */
  private pointAt({ glide }: { glide: boolean }): void {
    if (!this.pointer) {return;}
    const element = this.stillPressed(this.pointer) ?? document.elementFromPoint(this.pointer.x, this.pointer.y);
    if (!element) {return;}

    if (element !== this.currentElement) {
      this.currentElement = element;
      
      // Check if element is blocked for visual feedback
      const blockCheck = this.isElementBlocked(element);
      
      this.highlightElement(element, blockCheck.blocked);
      this.updateInfoBox(element, blockCheck);
    }
    if (!glide) {
      this.placeHighlight(element, { glide });
    }
  }

  /**
   * The element the pointer was pressed on, as long as the press lasts, the pointer is in that element's box, and
   * the page has put something else at the place of the press since: a menu that takes the pointer, a
   * backdrop, a ripple, a list that then scrolls to its option. A hand moves the mouse a little between the
   * press and the release of a click, which picked what the page had put there (My-Prompt-Manager-34hd).
   * Where the page has put nothing, the user has moved the mouse onto what is under it. None once the page
   * has removed the element, drawn it again, or hidden it, as a placeholder over a chat box: the user sees
   * it no more. Hidden is what `isShown` tells of an element shown at the press; one the page moves away,
   * clips or covers with something opaque counts as covered, which a menu does too
   */
  private stillPressed({ x, y }: { x: number; y: number }): Element | null {
    if (!this.press) {return null;}
    const { element, box, at, shown } = this.press;
    // A still mouse is on it even out of its box, on a text wider than it say
    const onIt = (x === at.x && y === at.y) || (x >= box.left && x < box.right && y >= box.top && y < box.bottom);
    const hidden = !element.isConnected || (shown && !this.isShown(element));
    return onIt && !hidden && document.elementFromPoint(at.x, at.y) !== element ? element : null;
  }

  /** Whether an element has a box of some size, visible, and neither it nor what holds it is transparent */
  private isShown(element: Element): boolean {
    const { width, height } = own(element, 'getBoundingClientRect')();
    return width > 0 && height > 0 && own(element, 'checkVisibility')({ checkOpacity: true, checkVisibilityCSS: true });
  }

  /**
   * Whether the user presses the mouse on another element than the highlighted one: the page has changed
   * under a pointer that stayed still, with no event the picker hears, a container scrolled in a shadow
   * root say. The highlight then goes to that element, and the click of this press picks nothing. Looked
   * for at the press, before the page hears it, never at the click: the page changes on the press too, a
   * menu that opens or a button that shrinks, and the user meant the element they saw highlighted. An
   * element the page has drawn again on its place, a new node of the same tag, is the one they saw. A
   * finger has no place before its press: the browser moves the pointer there after it, before the click
   */
  private handlePress(event: PointerEvent): void {
    if (!event.isTrusted) {return;}
    this.pressedElsewhere = false;
    this.press = null;
    if (event.pointerType === 'touch') {return;}
    const highlighted = this.currentElement;
    const place = this.highlightPlace();
    this.pointAt({ glide: false });
    const drawnAgain = highlighted !== null && this.currentElement !== null && !own(highlighted, 'isConnected')
      && own(highlighted, 'localName') === own(this.currentElement, 'localName') && place === this.highlightPlace();
    this.pressedElsewhere = this.currentElement !== highlighted && !drawnAgain;
    // No other button makes a click, and the menu a right one opens can keep its release from the page
    if (event.button === 0 && this.currentElement && this.pointer) {
      this.press = { by: event.pointerType, element: this.currentElement, box: own(this.currentElement, 'getBoundingClientRect')(), at: this.pointer, shown: this.isShown(this.currentElement) };
    }
  }

  /** Whether the user's click is of a press on another element than the highlighted one (handlePress) */
  private clickedElsewhere(): boolean {
    const elsewhere = this.pressedElsewhere;
    this.pressedElsewhere = false;
    return elsewhere;
  }

  /**
   * Handle click to select element
   */
  private handleClick(event: MouseEvent): void {
    if (!this.isActive) {return;}
    // The extension went since the last look: the click is the page's
    if (isOrphaned()) {
      this.cancel();
      return;
    }
    
    // Prevent default and stop propagation
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    
    // Another's click is kept from the page too, and picks, refuses and logs nothing
    if (!isPointerClick(event)) {return;}
    
    // The site first: a click on a sensitive one ends the picker, whatever it is on
    const domainCheck = this.isDomainSensitive();
    if (this.currentElement && domainCheck.sensitive) {
      this.showWarning(
        'Warning: You are on a sensitive website. ' +
        'Element picker has been disabled for security reasons.',
        this.currentElement
      );
      // No pick comes from this site: the form that asked is told, as on Escape
      this.cancel();
      return;
    }

    // The user picks what they saw highlighted, so the next click is the one that picks
    if (this.clickedElsewhere()) {return;}
    
    if (this.currentElement) {
      // Check if element is blocked
      const blockCheck = this.isElementBlocked(this.currentElement);
      if (blockCheck.blocked) {
        this.showWarning(
          `Cannot select this element: ${blockCheck.reason ?? 'Unknown reason'}. ` +
          `${blockCheck.advice ?? 'For security reasons, sensitive fields cannot be selected'}.`,
          this.currentElement
        );
        return;
      }

      if (domainCheck.requiresConfirmation) {
        // Show confirmation but allow if user has explicitly triggered picker
        this.showWarning(
          'Caution: This appears to be a sensitive page. ' +
          'Please ensure you are not selecting private information.',
          this.currentElement
        );
      }

      // Proceed with safe selection
      // Generate robust fingerprint (preferred method)
      const fingerprintGenerator = getElementFingerprintGenerator();
      const fingerprint = fingerprintGenerator.generate(this.currentElement as HTMLElement);
      
      // Also generate selector as fallback
      const selector = this.generateSelector(this.currentElement);
      const elementInfo = this.getElementInfo(this.currentElement, selector);
      
      debug('[ElementPicker] Element selected:', { 
        fingerprint, 
        fallbackSelector: selector, 
        elementInfo,
        confidence: fingerprint.meta.confidence
      });
      
      // Log successful selection
      this.logAudit('element_selected', {
        selector,
        elementType: own(this.currentElement, 'tagName').toLowerCase(),
        domain: window.location.hostname,
        secure: !domainCheck.requiresConfirmation,
        hasFingerprintId: !!fingerprint.primary.id,
        fingerprintConfidence: fingerprint.meta.confidence
      });
      
      // The selection for the background script, with both fingerprint and fallback selector. Names the start
      // whose picker it comes from, as a cancel does: the service worker gives it to that start's pick alone
      const selected = {
        type: 'ELEMENT_SELECTED',
        attempt: this.attempt,
        data: {
          fingerprint, // NEW: Robust fingerprint
          selector, // Legacy fallback
          elementType: own(this.currentElement, 'tagName').toLowerCase(),
          elementInfo,
          hostname: window.location.hostname
        }
      };
      
      // Deactivate picker, then send
      this.deactivate();
      this.tell(selected);
    }
  }

  /**
   * Handle keyboard events
   */
  private handleKeyDown(event: KeyboardEvent): void {
    if (!this.isActive) {return;}
    
    // ESC to cancel
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      
      this.cancel();
    }
  }

  /**
   * Places the highlight on the element. It glides to what the pointer moves onto; as the page scrolls it
   * would trail behind, so it is there at once
   */
  private placeHighlight(element: Element, { glide }: { glide: boolean }): void {
    if (!this.highlightBox || !this.overlay) {return;}
    
    const rect = own(element, 'getBoundingClientRect')();
    // From the overlay's own corner: the window's, unless the page's body has a transform or a filter,
    // which its fixed descendants are then placed in, and scroll with (My-Prompt-Manager-uydl)
    const origin = this.overlay.getBoundingClientRect();
    // The window's pixels for one of the overlay's: not 1 where the page zooms or scales its body, and not
    // the same across as down where it scales one axis more than the other
    const across = origin.width / this.overlay.offsetWidth || 1;
    const down = origin.height / this.overlay.offsetHeight || 1;
    
    keepStyle(this.highlightBox, {
      transition: glide ? 'all 0.1s ease' : 'none',
      left: `${String((rect.left - origin.left) / across)}px`,
      top: `${String((rect.top - origin.top) / down)}px`,
      width: `${String(rect.width / across)}px`,
      height: `${String(rect.height / down)}px`
    });
  }

  /** Where the highlight is drawn, or on its way to */
  private highlightPlace(): string {
    const { left, top, width, height } = this.highlightBox?.style ?? {};
    return [left, top, width, height].join(' ');
  }

  /**
   * Highlight the given element: red when the picker would refuse it, purple otherwise
   */
  private highlightElement(element: Element, isBlocked: boolean): void {
    if (!this.highlightBox) {return;}
    
    this.placeHighlight(element, { glide: true });
    
    // Update highlight style based on block status
    keepStyle(this.highlightBox, isBlocked ? {
      'background-color': 'rgba(239, 68, 68, 0.3)', // Red for blocked
      'border-color': '#dc2626',
      cursor: 'not-allowed',
      'box-shadow': '0 0 0 1px rgba(220, 38, 38, 0.5)'
    } : {
      'background-color': 'rgba(124, 58, 237, 0.1)', // Purple for allowed
      'border-color': '#7c3aed',
      cursor: 'pointer',
      'box-shadow': '0 0 0 1px rgba(124, 58, 237, 0.3)'
    });
  }

  /**
   * Update info box with element details
   */
  private updateInfoBox(element: Element, blockCheck?: BlockCheck): void {
    if (!this.infoBox) {return;}
    
    const selector = this.shortPath(element);
    const tagName = own(element, 'tagName').toLowerCase();
    // Handle both string className (HTML) and SVGAnimatedString (SVG)
    const classNameValue = element.className;
    const classNameStr = typeof classNameValue === 'string' ? classNameValue : (classNameValue as SVGAnimatedString | undefined)?.baseVal || '';
    const className = classNameStr ? `.${classNameStr.split(' ').join('.')}` : '';
    const ownId = own(element, 'id');
    const id = ownId ? `#${ownId}` : '';
    
    // Clear any existing warning
    const existingWarning = this.infoBox.querySelector('.warning');
    if (existingWarning) {
      existingWarning.remove();
    }
    
    // Clear existing content safely
    this.infoBox.textContent = '';

    // Create warning section if needed
    if (blockCheck?.blocked) {
      const warningDiv = document.createElement('div');
      warningDiv.className = 'warning';
      Object.assign(warningDiv.style, {
        color: '#ef4444',
        fontSize: '12px',
        marginBottom: '8px',
        padding: '6px',
        background: 'rgba(239, 68, 68, 0.1)',
        borderRadius: '4px',
        border: '1px solid #dc2626'
      });

      const warningTitle = document.createElement('span');
      warningTitle.style.fontWeight = '600';
      warningTitle.textContent = blockCheck.advice ? '⚠️ Cannot Be Picked' : '⚠️ Sensitive Field';

      const warningReason = document.createElement('span');
      warningReason.style.fontSize = '11px';
      warningReason.textContent = blockCheck.reason || 'Cannot select this element';

      warningDiv.appendChild(warningTitle);
      warningDiv.appendChild(document.createElement('br'));
      warningDiv.appendChild(warningReason);
      this.infoBox.appendChild(warningDiv);
    }

    // Title
    const title = document.createElement('div');
    Object.assign(title.style, {
      fontWeight: '600',
      marginBottom: '4px',
      color: '#a78bfa'
    });
    title.textContent = 'Element Info';
    this.infoBox.appendChild(title);

    // Type row
    const typeRow = this._createInfoRow('Type:', tagName, '#fbbf24');
    this.infoBox.appendChild(typeRow);

    // ID row (if exists)
    if (id) {
      const idRow = this._createInfoRow('ID:', id, '#34d399');
      this.infoBox.appendChild(idRow);
    }

    // Class row (if exists)
    if (className) {
      const classRow = this._createInfoRow('Class:', className, '#60a5fa');
      const valueSpan = classRow.querySelector('span:last-child');
      if (valueSpan) {
        const currentStyle = valueSpan.getAttribute('style') || '';
        valueSpan.setAttribute('style', currentStyle + '; word-break: break-all;');
      }
      this.infoBox.appendChild(classRow);
    }

    // Selector section
    const selectorSection = document.createElement('div');
    Object.assign(selectorSection.style, {
      marginTop: '6px',
      paddingTop: '6px',
      borderTop: '1px solid #374151'
    });

    const selectorLabel = document.createElement('span');
    selectorLabel.style.color = '#6b7280';
    selectorLabel.textContent = 'Selector:';

    const selectorValue = document.createElement('div');
    Object.assign(selectorValue.style, {
      color: '#e5e7eb',
      fontFamily: 'monospace',
      fontSize: '11px',
      marginTop: '2px',
      wordBreak: 'break-all'
    });
    selectorValue.textContent = selector;

    selectorSection.appendChild(selectorLabel);
    selectorSection.appendChild(selectorValue);
    this.infoBox.appendChild(selectorSection);

    // Footer message
    const footer = document.createElement('div');
    Object.assign(footer.style, {
      color: '#9ca3af',
      fontSize: '11px',
      marginTop: '8px'
    });
    footer.textContent = blockCheck?.blocked
      ? `${blockCheck.advice ?? 'Element blocked for security'} • ESC to cancel`
      : 'Click to select • ESC to cancel';
    this.infoBox.appendChild(footer);
  }

  /**
   * Create an info row with label and value
   * Uses textContent for XSS protection
   */
  private _createInfoRow(label: string, value: string, valueColor: string): HTMLDivElement {
    const row = document.createElement('div');
    row.style.marginBottom = '2px';

    const labelSpan = document.createElement('span');
    labelSpan.style.color = '#6b7280';
    labelSpan.textContent = label;

    const valueSpan = document.createElement('span');
    Object.assign(valueSpan.style, {
      color: valueColor,
      fontFamily: 'monospace'
    });
    valueSpan.textContent = ' ' + value;

    row.appendChild(labelSpan);
    row.appendChild(valueSpan);
    return row;
  }

  /**
   * The type selector of an element, escaped: a tag can hold a colon or a dot (`o:p`)
   */
  private typeSelector(element: Element): string {
    return CSS.escape(own(element, 'tagName').toLowerCase());
  }

  /**
   * Whether this selector matches this element, and no other element of the page. One match is not
   * enough: a selector that matches only another element names that one (CodeRabbit on PR #639).
   * The Prompts button is not of the page: the content script takes it out before it looks for the pick
   */
  private matchesOnlyOne(selector: string, element: Element): boolean {
    try {
      const matches = Array.from(document.querySelectorAll(selector)).filter((match) => match === element || !own(match, 'closest')(PROMPTS_BUTTON));
      return matches.length === 1 && matches[0] === element;
    } catch {
      // Invalid selector
      return false;
    }
  }

  /** The `#id` selector of this element's id, when the fingerprint would keep the id (src/utils/pickedValues.ts) */
  private idSelector(element: Element): string | null {
    const id = own(element, 'id');
    return keepsIdentifier(id) ? `#${CSS.escape(id)}` : null;
  }

  /**
   * The same, when no other element of the page has the id: a pick keeps no text, so two elements that share
   * an id often fit its fingerprint as well, and the content script then places the button by the selector,
   * which must name the element picked (CodeRabbit on PR #639)
   */
  private uniqueIdSelector(element: Element): string | null {
    const selector = this.idSelector(element);
    return selector && this.matchesOnlyOne(selector, element) ? selector : null;
  }

  /**
   * The path of tags and places from below the body down to this element, of its `depth` lowest levels at
   * most: none for the body itself, which goes by its tag. It starts at the lowest id `idOf` gives in the
   * five lowest levels, as far as privacy-policy.md says a selector takes one. No page makes the climb
   * endless: it reads the real parent, not a form's field of that name, and it has a last level
   */
  private pathOf(element: Element, depth: number, idOf: (element: Element) => string | null): string[] {
    const path: string[] = [];
    let current: Element | null = element;
    while (current && current !== document.body && path.length < depth) {
      const id = path.length < SELECTOR_PATH_DEPTH ? idOf(current) : null;
      if (id) {
        return [id, ...path];
      }
      const tagName = own(current, 'tagName');
      const parent: Element | null = own(current, 'parentElement');
      const siblings = parent ? Array.from(own(parent, 'children')).filter(countsBeside(current)) : [];
      const alike = siblings.filter(el => own(el, 'tagName') === tagName);
      let place = '';
      if (alike.length > 1) {
        place = `:nth-of-type(${String(alike.indexOf(current) + 1)})`;
      } else if (current === element && parent === document.body) {
        // Its tag alone would be all of the path
        place = `:nth-child(${String(siblings.indexOf(current) + 1)})`;
      }
      path.unshift(this.typeSelector(current) + place);
      current = parent;
    }
    return path;
  }

  /**
   * The element's path of at most five levels, for the information box and the log of a warning. It can match
   * other elements too: to look would search the whole page at each move of the pointer
   */
  private shortPath(element: Element): string {
    return this.pathOf(element, SELECTOR_PATH_DEPTH, (level) => this.idSelector(level)).join(' > ') || element.tagName.toLowerCase();
  }

  /**
   * The selector of a pick, made once, at its click: it can search the whole page several times. It names
   * an id or a `data-` attribute only when the fingerprint would keep it (src/utils/pickedValues.ts), an
   * ancestor's id included: a page's token, or a draft it copies into `data-draft`, goes into the selector
   * only in a shape those rules keep (a token such as `deadbeef123`, a draft that is only `true` or
   * `false`). An id is used only when no other element of the page has it, the element's and an ancestor's
   * alike. Every name and value the page wrote is escaped (`CSS.escape`), so the selector parses and matches
   * the element (My-Prompt-Manager-y3v6). An id, a `data-` attribute or classes that match another element
   * too leave it to the next route; the last one is a path of tags and places, five levels long, or longer,
   * up to MAX_DOM_DEPTH, until it matches the element alone (docs/ELEMENT_PICKER_SECURITY.md, section 3)
   */
  private generateSelector(element: Element): string {
    // Try ID first
    const idSelector = this.uniqueIdSelector(element);
    if (idSelector) {
      return idSelector;
    }
    
    // Try data attributes as they're often more stable: a test id, or a switch
    const dataAttrs = Array.from(own(element, 'attributes'))
      .filter(attr => attr.name.startsWith('data-') && keepsAttribute(attr.name, attr.value))
      .map(attr => `[${CSS.escape(attr.name)}="${CSS.escape(attr.value)}"]`);
    
    if (dataAttrs.length > 0) {
      const dataSelector = `${this.typeSelector(element)}${dataAttrs[0]}`;
      if (this.matchesOnlyOne(dataSelector, element)) {
        return dataSelector;
      }
    }
    
    // Try simple class names (avoid complex ones with special characters). classList reads the class
    // attribute as CSS does, split on ASCII whitespace only: `foo<U+00A0>bar` is one class, not a
    // simple one, where split(/\s+/) made `foo` and `bar` of it
    if (typeof element.className === 'string') {
      const classes = Array.from(own(element, 'classList'))
        .filter(c => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(c) && !isHashClass(c)) // Only simple class names, none made of a token
        .slice(0, MAX_CLASS_NAMES); // The first 2 simple ones, to avoid overly complex selectors
      
      if (classes.length > 0) {
        const classSelector = `${this.typeSelector(element)}.${classes.join('.')}`;
        if (this.matchesOnlyOne(classSelector, element)) {
          return classSelector;
        }
      }
    }
    
    // The path, further up than its five levels, or from the body, when they match another element too: the
    // fingerprints of two such elements tie, and the content script then places the button by the first
    // element the selector matches (Codex on PR #639)
    const counted = document.querySelector(PROMPTS_BUTTON) && !own(element, 'closest')(PROMPTS_BUTTON) ? withoutPromptsButton : (level: string) => level;
    const names = (levels: string[]): boolean => this.matchesOnlyOne(levels.map(counted).join(' > '), element);
    const longest = this.pathOf(element, MAX_DOM_DEPTH, (level) => (level === element ? null : this.uniqueIdSelector(level)));
    const unique = [longest, ['body', ...longest]].find(names);
    if (!unique) {
      // It left the page before the click, or its twin differs above the last level
      return longest.slice(-SELECTOR_PATH_DEPTH).join(' > ') || element.tagName.toLowerCase();
    }
    // A level more never makes a unique path match another element, nor does a `*` less
    let path = unique.slice(highestThat(unique.length - SELECTOR_PATH_DEPTH, (count) => names(unique.slice(count))));
    // In a path longer than a configuration code takes, `*` stands for each level it can do without above the
    // five lowest, from below the top, which it needs. One that needs many stays too long, and Export refuses it
    const tooLong = (levels: string[]) => levels.join(' > ').length > MAX_SELECTOR_LENGTH;
    const free = path.length - SELECTOR_PATH_DEPTH;
    for (let from = 1; from < free && tooLong(path); from++) {
      const starred = (count: number) => path.map((level, at) => (at >= from && at < from + count ? '*' : level));
      let enough = 1;
      while (from + enough < free && tooLong(starred(enough))) { enough++; }
      const count = highestThat(enough, (some) => names(starred(some)));
      path = starred(count);
      from += count;
    }
    return path.join(' > ');
  }

  /**
   * Get minimal information about an element (no sensitive data extraction)
   */
  private getElementInfo(element: Element, selector: string): Record<string, unknown> {
    const rect = own(element, 'getBoundingClientRect')();
    const domainSecurity = this.isDomainSensitive();
    
    return {
      // Only structural information, no content
      tagName: own(element, 'tagName').toLowerCase(),
      selector,
      position: {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height
      },
      // Add safe metadata only
      hasId: !!element.id,
      hasClasses: !!element.className,
      depth: this.getElementDepth(element),
      isVisible: this.isElementVisible(element),
      // Security context
      blocked: this.isElementBlocked(element).blocked,
      securityLevel: domainSecurity.sensitive ? 'high' : 
                    domainSecurity.requiresConfirmation ? 'medium' : 'low'
    };
  }
}

// Create singleton instance
let elementPickerInstance: ElementPicker | null = null;

export function getElementPicker(): ElementPicker {
  if (!elementPickerInstance) {
    elementPickerInstance = new ElementPicker();
  }
  return elementPickerInstance;
}

// Listen for activation messages
chrome.runtime.onMessage.addListener((message: ElementPickerMessage) => {
  if (message.source === 'background') {
    const picker = getElementPicker();
    
    switch (message.type) {
      case 'ACTIVATE_ELEMENT_PICKER':
        picker.activate(message.attempt, message.pickId);
        break;
      case 'DEACTIVATE_ELEMENT_PICKER':
        picker.deactivate(message.attempt);
        break;
    }
  }
});

// The page that asked for the pick, once its start is answered: it holds it (src/utils/holdPick.ts)
chrome.runtime.onConnect.addListener((port) => { getElementPicker().holdBy(port); });
