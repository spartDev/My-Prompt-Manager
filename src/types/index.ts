export interface Prompt {
  id: string; // uuid-v4-string
  title: string; // max 100 chars
  content: string; // max 20000 chars
  category: string; // default: 'Uncategorized'
  createdAt: number; // timestamp
  updatedAt: number; // timestamp
  usageCount?: number; // number of times the prompt has been used
  lastUsedAt?: number; // timestamp of the last usage (defaults to createdAt)
  pinned?: boolean; // Pinned Prompts always appear first in the Library (absent = unpinned)
}

/**
 * What the read of the Library a screen shows said of the id it gives a writer of one Prompt (updatePrompt,
 * deletePrompt, togglePinned and incrementUsageCount of StorageManager), so the writer finds the Prompt by more
 * than its id (My-Prompt-Manager-2jk9, My-Prompt-Manager-idcm). Made by promptIdAsRead, read by findAsRead
 * (src/utils/promptIdAsRead.ts)
 */
export interface PromptIdAsRead {
  /**
   * How many Prompts of that read bore the id: 1 for an id of its own, more while storage refused the read's new
   * ids (My-Prompt-Manager-3dh7). Once storage holds another number of Prompts under an id several bore (a read gave
   * the later ones ids of their own, a deletion took one), the writer refuses it
   */
  readonly bearers: number;
  /** The Prompt's rank among them, in the stored order: 0 for the first, -1 for a Prompt not in that read */
  readonly rank: number;
  /**
   * When the Prompt was created: the one of that rank in storage, or the first for an id of its own, was created
   * then, or another took its place and the writer refuses it
   */
  readonly createdAt: number;
}

// Usage Analytics types
// Known platform IDs with autocomplete support
export type KnownPlatformType = 'claude' | 'chatgpt' | 'gemini' | 'perplexity' | 'copilot' | 'mistral' | 'm365copilot' | 'custom';
// PlatformType allows known platforms plus arbitrary hostnames for custom site analytics
export type PlatformType = KnownPlatformType | (string & {});

export interface UsageEvent {
  promptId: string;        // Reference to the prompt
  timestamp: number;       // Unix milliseconds
  platform: PlatformType;
  categoryId: string | null;
}

// Re-export constants from centralized location for backward compatibility
export {
  DEFAULT_CATEGORY,
  DEFAULT_SETTINGS,
  PROMPT_SHARING_SIZE_LIMITS,
  USAGE_RETENTION_DAYS,
  USAGE_STORAGE_KEY,
  VALIDATION_LIMITS,
} from '../constants';

export interface Category {
  id: string; // uuid-v4-string
  name: string; // max 50 chars
  color?: string; // hex color code (optional)
}

/**
 * What deleting a Category changed, kept so the deletion can be undone.
 *
 * Declared as a class with a private member and a private constructor so it is nominal, as StoredPrompt
 * is (ADR-001): an object literal or an object spread can never be assigned to it, and only
 * StorageManager.deleteCategory makes one (My-Prompt-Manager-uqrd). restoreCategory gives back the name it
 * carries as the Library held it, "" or over the limit included, which every other route refuses, so it
 * must hold only what a deletion took. It widens to its fields, so the UI reads them as before.
 */
export declare class DeletedCategory {
  private readonly _deleted: never;
  private constructor();
  readonly category: Category;
  /**
   * Its place among the stored entries under the categories key, those that are not a Category
   * counted: where restoreCategory puts it back in storage. Not its place on screen, as a read skips
   * those entries
   */
  readonly index: number;
  /** The Prompts the deletion moved to the default Category, with their last edit before and after the move */
  readonly movedPrompts: ReadonlyArray<{ id: string; updatedAt: number; movedAt: number }>;
  /**
   * Every Prompt that bore the id of one it moved, when two or more bore it, as the deletion wrote them, in the
   * stored order: two Prompts can share an id (My-Prompt-Manager-3dh7), and the deletion writes the one they share
   * when storage refuses their new ids. Each comes with its text, its time of creation, which no edit changes, its
   * last edit before the deletion, and, if the deletion moved it, the time of the move: from these, the Undo tells
   * which of the Prompts under the id then are ones it moved, and leaves where it is one they cannot tell
   * (matchMoves, restoreCategory, My-Prompt-Manager-37g7, My-Prompt-Manager-idcm). Only in memory, from the deletion
   * to its Undo: never stored nor exported
   */
  readonly sharedBearers: ReadonlyArray<
    Readonly<Pick<Prompt, 'id' | 'title' | 'content' | 'createdAt' | 'updatedAt'> & { movedAt: number | undefined }>
  >;
  /**
   * The Prompts the deletion gave an id of their own, each with the id it shared with a Prompt before it: the
   * new ids the read could not write, storage being too full, which the deletion wrote with its own change,
   * as the room it freed could hold them. The Undo gives each back the id it shared when storage cannot hold
   * the new one beside what it puts back (restoreCategory, My-Prompt-Manager-ejjq). Only in memory, from the
   * deletion to its Undo: never stored nor exported
   */
  readonly renewedIds: ReadonlyArray<{ readonly id: string; readonly sharedId: string }>;
  /**
   * The other Categories that held its name, ignoring case, when it was deleted, the name the Undo gives
   * back, cleaned, each with its id and the very name it had then. One that holds the name at the Undo under
   * that name is as it was, so the Undo does with the two what the upgrade pass would have done; any other,
   * one renamed since included, took the name since, and the Undo is refused (restoreCategory,
   * My-Prompt-Manager-7aim)
   */
  readonly namesakes: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

// Sort order types for prompts
export type SortOrder = 'createdAt' | 'updatedAt' | 'title' | 'usageCount' | 'lastUsedAt';
export type SortDirection = 'asc' | 'desc';

// The one choice that narrows which Prompts the Library lists (see CONTEXT.md)
export type LibraryFilter =
  | { kind: 'all' }
  | { kind: 'pinned' }
  | { kind: 'mostUsed' }
  | { kind: 'category'; categoryId: string }
  // Reached only from Tidy up in Analytics
  | { kind: 'neverUsed' }
  // The Duplicate pairs found in Analytics: one list of ids per group, the original first
  | { kind: 'duplicates'; groups: string[][] };

export interface Settings {
  defaultCategory: string;
  sortOrder: SortOrder;
  sortDirection: SortDirection;
  theme: 'light' | 'dark' | 'system';
  interfaceMode?: 'popup' | 'sidepanel';
}

export interface StorageData {
  prompts: Prompt[];
  categories: Category[];
  settings: Settings;
}

// Custom site interface for site integration
export interface CustomSite {
  hostname: string;
  displayName: string;
  icon?: string;
  enabled: boolean;
  dateAdded: number;
  positioning?: {
    mode: 'custom';
    // NEW: Robust element fingerprint (preferred)
    fingerprint?: ElementFingerprint;
    // Legacy: CSS selector (fallback only)
    selector?: string;
    placement: 'before' | 'after' | 'inside-start' | 'inside-end';
    offset?: { x: number; y: number };
    zIndex?: number;
    description?: string;
    /**
     * @deprecated Legacy field for backward compatibility. Use `fingerprint` instead.
     * Tracking anchor ID used by the old element positioning system.
     */
    anchorId?: string;
    /**
     * @deprecated Legacy field for backward compatibility. Use `fingerprint` instead.
     * Element signature from the old positioning system, now superseded by ElementFingerprint.
     */
    signature?: ElementFingerprint;
  };
}

export type CustomSitePositioning = NonNullable<CustomSite['positioning']>;

export interface CustomSiteConfiguration {
  hostname: string;
  displayName: string;
  positioning?: CustomSitePositioning;
}

export interface SecurityWarning {
  field: string;
  message: string;
  severity: 'warning' | 'error';
}

export interface ConfigurationValidationIssue {
  field: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface ConfigurationValidationResult {
  isValid: boolean;
  issues: ConfigurationValidationIssue[];
  warnings: SecurityWarning[];
  sanitizedConfig: CustomSiteConfiguration;
}

export interface EncodedCustomSitePayloadV1 {
  v: string;
  h: string;
  n: string;
  p?: {
    s?: string;
    fp?: ElementFingerprint;
    pl: CustomSitePositioning['placement'];
    ox?: number;
    oy?: number;
    z?: number;
    d?: string;
  };
  c: string;
}

// Error types (string union for better tree-shaking - erased at compile time)
export type ErrorType =
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'STORAGE_UNAVAILABLE'
  | 'DATA_CORRUPTION'
  | 'VALIDATION_ERROR'
  | 'PERMISSION_DENIED'
  | 'EXTENSION_CONTEXT_LOST';

export interface AppError {
  type: ErrorType;
  message: string;
  details?: unknown;
}


// Prompt Sharing types
export interface SharedPromptData {
  title: string;
  content: string;
  category: string;
}


// Element Fingerprinting for robust element identification
export interface ElementFingerprint {
  // Primary identifiers (highest confidence, most stable)
  primary: {
    id?: string;
    dataTestId?: string;
    dataId?: string;
    name?: string;
    ariaLabel?: string;
  };
  
  // Secondary identifiers (medium confidence)
  secondary: {
    tagName: string; // Required - always present
    type?: string;
    role?: string;
    placeholder?: string;
  };
  
  // Content-based identifiers: empty since ticket My-Prompt-Manager-je37, as the element's text can be
  // the user's draft. A fingerprint stored before can hold them; a configuration code never does
  content: {
    textContent?: string; // Normalized, trimmed, max 50 chars
    textHash?: string; // Hash of text content for quick comparison
  };
  
  // Structural context (for disambiguation when multiple matches)
  context: {
    parentId?: string;
    parentDataTestId?: string;
    parentTagName?: string;
    siblingIndex?: number; // Position among same-type siblings
    siblingCount?: number; // Total same-type siblings in parent
    depth?: number; // Depth in DOM tree from body
  };
  
  // Other attributes: test ids, switches and ARIA tokens (keepsAttribute, src/utils/pickedValues.ts)
  attributes: {
    [key: string]: string;
  };
  
  // Semantic class patterns (e.g., ["button", "primary"])
  classPatterns?: string[];
  
  // Metadata about fingerprint generation
  meta: {
    generatedAt: number; // Timestamp when fingerprint was created
    /**
     * The address of the page the element was picked on, which a pick no longer keeps (ticket
     * My-Prompt-Manager-je37): nothing that finds the element reads it, though that one is there marks a
     * pick stored before, up to 2.0.1 (findElement); a configuration code never holds it
     */
    url?: string;
    confidence: 'high' | 'medium' | 'low'; // Estimated uniqueness
  };
}
