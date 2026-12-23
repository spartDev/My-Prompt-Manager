import type { ToastType } from './components';

import type { AppError, Category, DeletedCategory, Prompt, PromptIdAsRead, UsageEvent } from './index';

/**
 * Type guard function that validates an unknown value is of type T.
 * Used for runtime type validation in storage operations.
 *
 * @example
 * ```typescript
 * // Simple type guard
 * const isString: TypeGuard<string> = (value): value is string =>
 *   typeof value === 'string';
 *
 * // Object type guard
 * const isPrompt: TypeGuard<Prompt> = (value): value is Prompt =>
 *   value !== null &&
 *   typeof value === 'object' &&
 *   typeof (value as Prompt).id === 'string' &&
 *   typeof (value as Prompt).title === 'string';
 * ```
 */
export type TypeGuard<T> = (value: unknown) => value is T;

// Hook return types
export interface UsePromptsReturn {
  prompts: Prompt[];
  loading: boolean;
  /** A failed load only: a failed save rejects to its caller instead */
  error: AppError | null;
  createPrompt: (prompt: Omit<Prompt, 'id' | 'createdAt' | 'updatedAt' | 'usageCount' | 'lastUsedAt'>) => Promise<void>;
  /**
   * Resolves to the Prompt as stored, with what `updates` left out as storage held it. `asRead`: what the read the id
   * came from said of it (PromptIdAsRead, My-Prompt-Manager-2jk9)
   */
  updatePrompt: (id: string, updates: Partial<Prompt>, asRead?: PromptIdAsRead) => Promise<Prompt>;
  /** `asRead`: what the read the id came from said of it (PromptIdAsRead, My-Prompt-Manager-2jk9) */
  deletePrompt: (id: string, asRead?: PromptIdAsRead) => Promise<void>;
  /** `asRead`: what the read the id came from said of it (PromptIdAsRead, My-Prompt-Manager-idcm) */
  togglePin: (id: string, asRead?: PromptIdAsRead) => Promise<void>;
  /** Never rejects: true once the Prompts are read, false when the read failed (its error in `error`) */
  refreshPrompts: () => Promise<boolean>;
}

export interface UseCategoriesReturn {
  categories: Category[];
  loading: boolean;
  error: AppError | null;
  createCategory: (category: Omit<Category, 'id'>) => Promise<Category>;
  updateCategory: (id: string, updates: Partial<Category>) => Promise<Category>;
  deleteCategory: (id: string) => Promise<DeletedCategory>;
  restoreCategory: (deleted: DeletedCategory) => Promise<Category>;
  /** Never rejects: true once the Categories are read, false when the read failed (its error in `error`) */
  refreshCategories: () => Promise<boolean>;
}

export interface UseClipboardReturn {
  copyToClipboard: (text: string) => Promise<boolean>;
  lastCopied: string | null;
  copyStatus: 'idle' | 'copying' | 'success' | 'error';
}

export interface UseSearchReturn {
  query: string;
  filteredPrompts: Prompt[];
  highlightedResults: HighlightedPrompt[];
}

export interface UseSearchWithDebounceReturn {
  query: string;
  debouncedQuery: string;
  filteredPrompts: Prompt[];
  highlightedResults: HighlightedPrompt[];
  isSearching: boolean;
  setQuery: (query: string) => void;
  clearSearch: () => void;
}

export interface UseStorageReturn {
  saveData: <T>(key: string, data: T) => Promise<void>;
  /**
   * Load data from storage with optional runtime type validation.
   *
   * @param key - Storage key to retrieve data from
   * @param validator - Optional type guard function for runtime validation.
   *                    If provided and validation fails, returns null.
   *                    If not provided, returns data cast to T (unsafe, TypeScript-only).
   * @returns Promise resolving to validated data of type T, or null if not found/invalid
   *
   * @example
   * ```typescript
   * // Without validator (TypeScript-only safety)
   * const data = await loadData<Settings>('settings');
   *
   * // With validator (runtime safety)
   * const isSettings: TypeGuard<Settings> = (v): v is Settings =>
   *   v !== null && typeof v === 'object' && 'theme' in v;
   * const data = await loadData<Settings>('settings', isSettings);
   * ```
   */
  loadData: <T>(key: string, validator?: TypeGuard<T>) => Promise<T | null>;
  removeData: (key: string) => Promise<void>;
  clearAll: () => Promise<void>;
  getStorageUsage: () => Promise<{ used: number; total: number }>;
}

// Extended interfaces for search functionality
export interface HighlightedPrompt extends Prompt {
  titleHighlights: TextHighlight[];
  contentHighlights: TextHighlight[];
}

export interface TextHighlight {
  start: number;
  end: number;
  text: string;
}

// Notification (toast) hook types
export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  /**
   * Second, lighter part of the Notification: the object's name or the reason. Cut with an ellipsis
   * when it does not fit, but in a side panel under 360px, where it takes lines of its own under the
   * message and is never cut (My-Prompt-Manager-2dqm)
   */
  sub?: string;
  /** Milliseconds on screen; by default 2.7 s for success and info, 6 s for error and warning */
  duration?: number;
  action?: ToastAction;
  /**
   * For a Notification that must be read whole wherever it shows (the exit of the Welcome, a click
   * Chrome refused on an http page): its sub
   * takes a line of its own under the message, and neither is cut. Left out, the sub is cut as above,
   * but in a side panel under 360px, where every Notification is laid out so
   */
  whole?: boolean;
  /**
   * For a Notification that follows one whose action the user pressed, which left with the keyboard
   * on it (the Welcome's Try again refused again): its own action takes the keyboard as it shows, when
   * the keyboard is on no element or still on the landing the pressed action gave it to (the Welcome's
   * primary button, My-Prompt-Manager-o9ro), not from a control the user has moved it to. Left out, a
   * Notification never takes the keyboard
   */
  focusAction?: boolean;
}

export interface Toast {
  id: string;
  message: string;
  sub?: string;
  type: ToastType;
  duration: number;
  action?: ToastAction;
  /** Read whole: the sub on a line of its own, nothing cut (ToastOptions.whole) */
  whole?: boolean;
  /** Its action takes the keyboard as it shows, from no element or the landing the last one gave it to (ToastOptions.focusAction) */
  focusAction?: boolean;
}

export interface ToastSettings {
  /** Off: no Notification at all, failures included */
  enabled: boolean;
}

export type ShowToast = (message: string, type?: ToastType, options?: ToastOptions) => void;

export interface UseToastReturn {
  /** The one Notification on screen: a new one replaces it */
  toast: Toast | null;
  settings: ToastSettings;
  /** False until the stored settings have been read, or failed to be: until then settings holds the defaults */
  settingsLoaded: boolean;
  showToast: ShowToast;
  hideToast: (id: string) => void;
  /**
   * The Notification showToast last showed, unless hidden since, read at once: until React renders it,
   * `toast` still holds the one before. For a handler a key can run in between (My-Prompt-Manager-f39l)
   */
  latestToast: () => Toast | null;
  /** Stops the time of the Notification on screen while it is hovered or focused */
  pauseToast: (id: string) => void;
  /** Runs out the time it had left */
  resumeToast: (id: string) => void;
  updateSettings: (settings: Partial<ToastSettings>) => void;
}

// Usage Analytics types
export interface DailyUsage {
  date: string;  // YYYY-MM-DD format
  count: number;
}

export interface TimeOfDayDistribution {
  bucket: string;  // 'Morning', 'Afternoon', 'Evening', 'Night'
  count: number;
}

export interface UsageStats {
  totalUses: number;
  dailyUsage: DailyUsage[];
  timeOfDayDistribution: TimeOfDayDistribution[];
}

export interface UseUsageStatsReturn {
  stats: UsageStats | null;
  history: UsageEvent[];
  /** The Library's Prompts, as loaded with the history */
  prompts: Prompt[];
  /** The Library's Categories, loaded with them */
  categories: Category[];
  loading: boolean;
  error: AppError | null;
  refresh: () => Promise<void>;
  clearHistory: () => Promise<void>;
}
