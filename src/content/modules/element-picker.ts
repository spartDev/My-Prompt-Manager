/**
 * Element Picker Module
 * Provides visual element selection functionality for custom positioning
 */

import { repairablePlatformHostname } from '../../services/iconPlacementRepairs';
import { keepsAttribute, keepsIdentifier, MAX_SELECTOR_LENGTH } from '../../utils/pickedValues';
import { getElementFingerprintGenerator } from '../utils/element-fingerprint';
import { debug, info, isDebugMode } from '../utils/logger';
import { own } from '../utils/own';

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
const SELECTOR_PATH_DEPTH = 5; // Levels of a CSS selector path that names the element; one that does not goes further up, to MAX_DOM_DEPTH
const MAX_CLASS_NAMES = 2; // Maximum number of class names to use in selectors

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

/** `attempt` names the start of the service worker an activation came from; a deactivation that names one ends only that activation */
type ElementPickerMessage = { source?: string; type?: string; attempt?: string };

interface ElementPickerListeners {
  mousemove?: EventListener;
  click?: EventListener;
  keydown?: EventListener;
  pagehide?: EventListener;
}

export class ElementPicker {
  private isActive = false;
  /** The start of the service worker this activation came from, if any */
  private attempt: string | undefined;
  private overlay: HTMLDivElement | null = null;
  private highlightBox: HTMLDivElement | null = null;
  private infoBox: HTMLDivElement | null = null;
  private currentElement: Element | null = null;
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
        if (element.matches(selector)) {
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
      const sensitiveParent = element.closest(BLOCKED_SELECTORS.join(','));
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

    // Check element attributes for sensitive patterns
    const attributes = element.getAttributeNames();
    const sensitivePatterns = /password|secret|token|key|credential|private|ssn|credit|card|cvv|pin|bank|account/i;
    
    for (const attr of attributes) {
      if (sensitivePatterns.test(attr)) {
        return {
          blocked: true,
          reason: `Sensitive attribute detected: ${attr}`
        };
      }
      
      const attrValue = element.getAttribute(attr);
      if (attrValue && sensitivePatterns.test(attrValue)) {
        return {
          blocked: true,
          reason: `Sensitive attribute value detected: ${attr}="[REDACTED]"`
        };
      }
    }

    // Check placeholder text for sensitive patterns
    const placeholder = element.getAttribute('placeholder');
    if (placeholder && sensitivePatterns.test(placeholder)) {
      return {
        blocked: true,
        reason: 'Sensitive placeholder text detected'
      };
    }

    // Check ARIA labels for sensitive patterns
    const ariaLabel = element.getAttribute('aria-label');
    if (ariaLabel && sensitivePatterns.test(ariaLabel)) {
      return {
        blocked: true,
        reason: 'Sensitive ARIA label detected'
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
      selector: this.generateSelector(element),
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
    const rect = element.getBoundingClientRect();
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
   * Activate the element picker
   */
  activate(attempt?: string): void {
    // A start that activates the picker again takes it over: its deactivation is now the one that ends it
    this.attempt = attempt;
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
    
    // Remove UI elements
    this.removeUI();
    
    // Remove event listeners
    this.detachEventListeners();
    
    // Restore cursor
    document.body.style.cursor = this.originalCursor;
    
    // Clear current element
    this.currentElement = null;
  }

  /**
   * Ends the pick with no element: Escape, the page left or a sensitive site. The service worker forgets
   * the pick and tells the page that asked, by the start it names: it may have stored a later one's since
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
   * Create overlay for visual feedback
   */
  private createOverlay(): void {
    this.overlay = document.createElement('div');
    this.overlay.id = 'mpm-element-picker-overlay';
    this.overlay.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 2147483646;
    `;
    document.body.appendChild(this.overlay);
  }

  /**
   * Create highlight box for hovering elements
   */
  private createHighlightBox(): void {
    this.highlightBox = document.createElement('div');
    this.highlightBox.id = 'mpm-element-highlight';
    this.highlightBox.style.cssText = `
      position: absolute;
      border: 2px solid #7c3aed;
      background: rgba(124, 58, 237, 0.1);
      pointer-events: none;
      transition: all 0.1s ease;
      z-index: 2147483647;
      box-shadow: 0 0 0 1px rgba(124, 58, 237, 0.3);
    `;
    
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
    const boundHandleClick: EventListener = (event: Event) => {
      this.handleClick(event as MouseEvent);
    };
    const boundHandleKeyDown: EventListener = (event: Event) => {
      this.handleKeyDown(event as KeyboardEvent);
    };
    // The page unloads (a reload, a navigation): the pick can no longer come
    const boundHandlePageHide: EventListener = () => {
      this.cancel();
    };
    
    document.addEventListener('mousemove', boundHandleMouseMove, true);
    document.addEventListener('click', boundHandleClick, true);
    document.addEventListener('keydown', boundHandleKeyDown, true);
    window.addEventListener('pagehide', boundHandlePageHide);
    
    // Store listeners for cleanup
    this.listeners.mousemove = boundHandleMouseMove;
    this.listeners.click = boundHandleClick;
    this.listeners.keydown = boundHandleKeyDown;
    this.listeners.pagehide = boundHandlePageHide;
  }

  /**
   * Detach event listeners
   */
  private detachEventListeners(): void {
    const { mousemove, click, keydown, pagehide } = this.listeners;

    if (mousemove) {
      document.removeEventListener('mousemove', mousemove, true);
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
    
    const element = document.elementFromPoint(event.clientX, event.clientY);
    
    if (element && element !== this.currentElement) {
      this.currentElement = element;
      
      // Check if element is blocked for visual feedback
      const blockCheck = this.isElementBlocked(element);
      
      this.highlightElement(element, blockCheck.blocked);
      this.updateInfoBox(element, blockCheck);
    }
  }

  /**
   * Handle click to select element
   */
  private handleClick(event: MouseEvent): void {
    if (!this.isActive) {return;}
    
    // Prevent default and stop propagation
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    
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

      // Check if domain requires special handling
      const domainCheck = this.isDomainSensitive();
      if (domainCheck.sensitive) {
        this.showWarning(
          'Warning: You are on a sensitive website. ' +
          'Element picker has been disabled for security reasons.',
          this.currentElement
        );
        // No pick comes from this site: the form that asked is told, as on Escape
        this.cancel();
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
      const elementInfo = this.getElementInfo(this.currentElement);
      
      debug('[ElementPicker] Element selected:', { 
        fingerprint, 
        fallbackSelector: selector, 
        elementInfo,
        confidence: fingerprint.meta.confidence
      });
      
      // Log successful selection
      this.logAudit('element_selected', {
        selector,
        elementType: this.currentElement.tagName.toLowerCase(),
        domain: window.location.hostname,
        secure: !domainCheck.requiresConfirmation && !domainCheck.sensitive,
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
          elementType: this.currentElement.tagName.toLowerCase(),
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
   * Highlight the given element
   */
  private highlightElement(element: Element, isBlocked = false): void {
    if (!this.highlightBox) {return;}
    
    const rect = element.getBoundingClientRect();
    
    this.highlightBox.style.left = `${String(rect.left + window.scrollX)}px`;
    this.highlightBox.style.top = `${String(rect.top + window.scrollY)}px`;
    this.highlightBox.style.width = `${String(rect.width)}px`;
    this.highlightBox.style.height = `${String(rect.height)}px`;
    
    // Update highlight style based on block status
    if (isBlocked) {
      this.highlightBox.style.backgroundColor = 'rgba(239, 68, 68, 0.3)'; // Red for blocked
      this.highlightBox.style.borderColor = '#dc2626';
      this.highlightBox.style.cursor = 'not-allowed';
      this.highlightBox.style.boxShadow = '0 0 0 1px rgba(220, 38, 38, 0.5)';
    } else {
      this.highlightBox.style.backgroundColor = 'rgba(124, 58, 237, 0.1)'; // Purple for allowed
      this.highlightBox.style.borderColor = '#7c3aed';
      this.highlightBox.style.cursor = 'pointer';
      this.highlightBox.style.boxShadow = '0 0 0 1px rgba(124, 58, 237, 0.3)';
    }
  }

  /**
   * Update info box with element details
   */
  private updateInfoBox(element: Element, blockCheck?: BlockCheck): void {
    if (!this.infoBox) {return;}
    
    const selector = this.generateSelector(element);
    const tagName = element.tagName.toLowerCase();
    // Handle both string className (HTML) and SVGAnimatedString (SVG)
    const classNameValue = element.className;
    const classNameStr = typeof classNameValue === 'string' ? classNameValue : (classNameValue as SVGAnimatedString | undefined)?.baseVal || '';
    const className = classNameStr ? `.${classNameStr.split(' ').join('.')}` : '';
    const id = element.id ? `#${element.id}` : '';
    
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
   * Escape special characters in CSS identifiers
   */
  private escapeCSSIdentifier(identifier: string): string {
    // CSS identifier escape rules
    return identifier.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
  }

  /**
   * Whether this selector matches this element, and no other element of the page. One match is not
   * enough: a selector that matches only another element names that one (CodeRabbit on PR #639)
   */
  private matchesOnlyOne(selector: string, element: Element): boolean {
    try {
      const matches = document.querySelectorAll(selector);
      return matches.length === 1 && matches[0] === element;
    } catch {
      // Invalid selector
      return false;
    }
  }

  /**
   * The `#id` selector of this element's id, when the fingerprint would keep the id
   * (src/utils/pickedValues.ts) and no other element of the page has it: a pick keeps no text, so two
   * elements that share an id often fit its fingerprint as well, and the content script then places
   * the button by the selector, which must name the element picked (CodeRabbit on PR #639)
   */
  private uniqueIdSelector(element: Element): string | null {
    if (!keepsIdentifier(element.id)) {
      return null;
    }
    const selector = `#${this.escapeCSSIdentifier(element.id)}`;
    return this.matchesOnlyOne(selector, element) ? selector : null;
  }

  /**
   * Generate a unique selector for an element. It names an id or a `data-` attribute only when the
   * fingerprint would keep it (src/utils/pickedValues.ts), an ancestor's id included: a page's token,
   * or a draft it copies into `data-draft`, goes into the selector only in a shape those rules keep
   * (a token such as `deadbeef123`, a draft that is only `true` or `false`). An id is used only when
   * no other element of the page has it, the element's and an ancestor's alike. With none of them, it is
   * a path of tags and places, five levels long, or longer, up to MAX_DOM_DEPTH, until it matches the
   * element alone
   */
  private generateSelector(element: Element): string {
    // Try ID first
    const idSelector = this.uniqueIdSelector(element);
    if (idSelector) {
      return idSelector;
    }
    
    // Try data attributes as they're often more stable: a test id, or a switch
    const dataAttrs = Array.from(element.attributes)
      .filter(attr => attr.name.startsWith('data-') && keepsAttribute(attr.name, attr.value))
      .map(attr => `[${attr.name}="${attr.value}"]`);
    
    if (dataAttrs.length > 0) {
      const dataSelector = `${element.tagName.toLowerCase()}${dataAttrs[0]}`;
      if (this.matchesOnlyOne(dataSelector, element)) {
        return dataSelector;
      }
    }
    
    // Try simple class names (avoid complex ones with special characters). classList reads the class
    // attribute as CSS does, split on ASCII whitespace only: `foo<U+00A0>bar` is one class, not a
    // simple one, where split(/\s+/) made `foo` and `bar` of it
    if (typeof element.className === 'string') {
      const classes = Array.from(element.classList)
        .filter(c => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(c)) // Only simple class names
        .slice(0, MAX_CLASS_NAMES); // The first 2 simple ones, to avoid overly complex selectors
      
      if (classes.length > 0) {
        const classSelector = `${element.tagName.toLowerCase()}.${classes.join('.')}`;
        if (this.matchesOnlyOne(classSelector, element)) {
          return classSelector;
        }
      }
    }
    
    // Generate path-based selector with nth-child, further up than its five levels while it matches
    // another element too: the fingerprints of two such elements tie, and the content script then places
    // the button by the first element the selector matches (Codex on PR #639). No page makes the climb
    // endless: it reads the real parent, not a form's field of that name, and it stops at MAX_DOM_DEPTH,
    // since each level more is a search of the whole page as the pointer moves
    const path: string[] = [];
    let current: Element | null = element;
    
    while (current && current !== document.body && path.length < MAX_DOM_DEPTH
      && (path.length < SELECTOR_PATH_DEPTH || !this.matchesOnlyOne(path.join(' > '), element))) {
      const tagName = own(current, 'tagName');
      let selector = tagName.toLowerCase();
      
      // Only an id the fingerprint would keep, and that no other element has; none further up than the
      // five levels, which is what privacy-policy.md says a selector can hold
      const ancestorIdSelector = path.length < SELECTOR_PATH_DEPTH ? this.uniqueIdSelector(current) : null;
      if (ancestorIdSelector) {
        path.unshift(ancestorIdSelector);
        break;
      }
      
      // Add nth-child for specificity
      const parent: Element | null = own(current, 'parentElement');
      if (parent) {
        const siblings = Array.from(own(parent, 'children')).filter(el => own(el, 'tagName') === tagName);
        if (siblings.length > 1) {
          const index = siblings.indexOf(current) + 1;
          selector += `:nth-of-type(${String(index)})`;
        }
      }
      
      path.unshift(selector);
      current = parent;
    }
    
    // If path is too generic, add more specificity
    if (path.length === 1 && path[0] === element.tagName.toLowerCase()) {
      const parent = element.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children);
        const index = siblings.indexOf(element) + 1;
        path[0] += `:nth-child(${String(index)})`;
      }
    }
    
    // The path stops below the body: the body itself has none, and is named by its tag
    return path.length > 0 ? this.uniquePath(path, element, { toTheBody: current === document.body }) : element.tagName.toLowerCase();
  }

  /**
   * The selector of this path, which starts at the body when the path goes up to it and alone matches
   * another element too (a button right under the body, and one in a section). In one longer than a
   * configuration code takes, `*` stands for each level above the five lowest that it can do without, from
   * the top; one that needs the places of many levels stays too long, and Export then refuses it. When
   * neither names the element (it left the page before the click, a tag above it is no CSS name, or what
   * tells it from another is above the path's last level), it is the path's five lowest levels
   */
  private uniquePath(path: string[], element: Element, { toTheBody }: { toTheBody: boolean }): string {
    const names = (candidate: string[]): boolean => this.matchesOnlyOne(candidate.join(' > '), element);
    const unique = [path, ...(toTheBody ? [['body', ...path]] : [])].find(names);
    if (!unique) {
      return path.slice(-SELECTOR_PATH_DEPTH).join(' > ');
    }
    const levels = [...unique];
    for (let level = 0; level < levels.length - SELECTOR_PATH_DEPTH && levels.join(' > ').length > MAX_SELECTOR_LENGTH; level++) {
      const name = levels[level];
      levels[level] = '*';
      if (!names(levels)) {
        levels[level] = name;
      }
    }
    return levels.join(' > ');
  }

  /**
   * Get minimal information about an element (no sensitive data extraction)
   */
  private getElementInfo(element: Element): Record<string, unknown> {
    const rect = element.getBoundingClientRect();
    const domainSecurity = this.isDomainSensitive();
    
    return {
      // Only structural information, no content
      tagName: element.tagName.toLowerCase(),
      selector: this.generateSelector(element),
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
        picker.activate(message.attempt);
        break;
      case 'DEACTIVATE_ELEMENT_PICKER':
        picker.deactivate(message.attempt);
        break;
    }
  }
});
