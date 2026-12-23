/**
 * UI Constants
 * Centralized configuration for UI components
 */

/**
 * How long Try again on Error Loading Data waits for the Library's reads before it can be pressed
 * again (My-Prompt-Manager-p4y9). A chrome.storage read of a 4 MB Library (2,000 Prompts) took about
 * 33 ms when measured, so no read that settles is cut short; a read still pending after 10 s is taken
 * as stuck, and 10 s is about as long as a person keeps their attention on a wait (Nielsen's limit).
 * Only the reads count: drawing a large Library after them does not. The reads go on past it, and
 * their outcome applies if they settle
 */
export const RETRY_READ_BOUND_MS = 10_000;

/**
 * How long after its press Try again on Error Loading Data stays busy when the Library's reads fail
 * again (owner's decision on PR #610). Those reads end within a frame or two (about 33 ms for a 4 MB
 * Library), so unheld the spinner and "Trying again..." flash for one frame, under the 0.1 s that a
 * person takes as no change at all, and the screen looks as it did before the press, as if the press
 * had done nothing. 300 ms is three times that 0.1 s, long enough to see and read "Trying again..." as
 * the answer to the press, and well under the 1 s at which a wait breaks the flow of thought (Nielsen's
 * limits, as for RETRY_READ_BOUND_MS). A read that works is never held: the Library replaces the
 * screen as soon as the reads end. Import in Settings, from the file chosen, and the starter
 * Categories of the empty Categories also hold a failure as long, through useBusyButton
 * (My-Prompt-Manager-tg6l). Import shows its outcome with its idle button; a starter holds only its
 * busy state, its outcome (App's failure Notification or storage warning) still shown at once until
 * My-Prompt-Manager-86lj. So do the Category sheet's Create or Save, whose refusal shows with its
 * idle button, and its Delete, which holds only its busy state (My-Prompt-Manager-f4r4), and Settings'
 * "Open in", whose save of the mode that fails shows its Notification and the mode storage holds with
 * the free control (My-Prompt-Manager-y563)
 */
export const RETRY_FAILURE_HOLD_MS = 300;

/**
 * Z-Index scale for proper stacking contexts
 * Based on industry best practices and inspired by Tailwind CSS scale
 */
export const Z_INDEX = {
  /** Base level content */
  BASE: 0,
  /** Dropdown menus, select options */
  DROPDOWN: 1000,
  /** Sticky elements (headers, toolbars) */
  STICKY: 1020,
  /** Fixed position elements */
  FIXED: 1030,
  /** Modal backdrop/overlay */
  MODAL_BACKDROP: 1040,
  /** Modal content */
  MODAL: 1050,
  /** Popover content (higher than modals) */
  POPOVER: 1060,
  /** Tooltips (highest priority) */
  TOOLTIP: 1070,
  /** Notifications/toasts */
  NOTIFICATION: 1080,
} as const;

/**
 * Dropdown configuration
 */
export const DROPDOWN_CONFIG = {
  /** Maximum height for filter dropdown (in pixels) */
  FILTER_MAX_HEIGHT: 250,

  /** Maximum height for sort dropdown (in pixels) */
  SORT_MAX_HEIGHT: 400,

  /** Z-index for portal-rendered dropdowns */
  PORTAL_Z_INDEX: Z_INDEX.DROPDOWN,

  /** Offset from trigger element (in pixels) */
  OFFSET: 4,
} as const;

/**
 * Default UI colors
 */
export const DEFAULT_COLORS = {
  /** Default category badge color (purple-500) */
  CATEGORY_BADGE: '#a855f7',
} as const;

/**
 * Add Site's reason, and the import preview's, for a site whose hostname another surface gave a custom site
 * while Chrome asked: that site is left as it is (My-Prompt-Manager-uml4)
 */
export const CUSTOM_SITE_ADDED_MEANWHILE = 'A custom site for this hostname was added meanwhile. Nothing was saved.';
