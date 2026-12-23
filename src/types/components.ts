import type { ReactNode, RefObject } from 'react';

import type { ShowToast, UseSearchWithDebounceReturn } from './hooks';

import type { Category, LibraryFilter, Prompt } from './index';

// Shared toast type for consistent usage across components
export type ToastType = 'success' | 'error' | 'info' | 'warning';

// Component prop interfaces
export interface PromptCardProps {
  prompt: Prompt;
  categories: Category[];
  onEdit: (prompt: Prompt) => void;
  onCopy: (prompt: Prompt) => void;
  /** The Prompt of the card, not its id alone: two Prompts can share one (My-Prompt-Manager-idcm) */
  onTogglePin: (prompt: Prompt) => void;
  showToast: ShowToast;
  isSelected?: boolean;
  searchQuery?: string;
  /** The Copy button, for whoever gives it the keyboard: the Library, to its first card after the Welcome */
  copyButtonRef?: RefObject<HTMLButtonElement | null>;
}

export interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
  placeholder?: string;
  /** The field, for whoever moves the keyboard into it (the search shortcut) */
  inputRef?: RefObject<HTMLInputElement | null>;
}

export interface SearchEmptyStateProps {
  /** The search that found nothing, as it is shown and as Create it titles the new Prompt */
  query: string;
  /** Opens the editor on a new Prompt titled with the search */
  onCreate: () => void;
  /** Create it waits: the field holds a newer search than `query`, still to be looked up */
  createDisabled?: boolean;
  /** The active Library filter, when it is not All: the search looked only inside it */
  filterLabel?: string;
  /** Searches the whole Library instead; given with filterLabel */
  onSearchAll?: () => void;
}

export interface PromptEditorProps {
  /**
   * The Prompt to edit; omit to write a new one (or open a Share code). Its Category and its `updatedAt`
   * (shown as "Edited") are the ones the Library holds now: when a read changes the Category, the Category
   * chip follows, unless the user picked one (My-Prompt-Manager-nvfi)
   */
  prompt?: Prompt;
  /** A new Prompt starts with this title (Create it, from a search that found nothing) */
  initialTitle?: string;
  /** A new Prompt starts in this Category (the active Library filter) rather than the default one */
  initialCategory?: string;
  categories: Category[];
  /** The Prompts of the Library, to point out one the text looks like */
  library?: readonly Prompt[];
  /**
   * Saves the Prompt; rejects with the reason when it is refused, and the editor stays open. `category` is left
   * out for a Prompt edited whose user picked none: the Category storage holds is kept (My-Prompt-Manager-s4jk)
   */
  onSubmit: (data: { title: string; content: string; category?: string }) => Promise<void> | void;
  /** Leaves the editor: after a save, or on Cancel */
  onClose: () => void;
  /** Deletes the edited Prompt (edit only) */
  onDelete?: (id: string) => void;
  /** Creates a Category from the editor and resolves to it as stored */
  onCreateCategory?: (category: { name: string; color: string }) => Promise<Category>;
  /**
   * The Notification over the editor (App's ToastContainer, in the flow), or null while none shows
   * there: the editor makes room for it under its bar, where a floating pill lay over Cancel, the
   * heading or Save (My-Prompt-Manager-apyz), and its form gives way below. Left out, no room
   */
  notification?: ReactNode;
}

export interface LibraryViewProps {
  prompts: Prompt[];
  categories: Category[];
  searchWithDebounce: UseSearchWithDebounceReturn;
  libraryFilter: LibraryFilter;
  onAddNew: () => void;
  /** Opens Settings on its Backup import, from the empty Library */
  onImportBackup?: () => void;
  /** Opens the editor on a new Prompt titled with a search that found nothing, in the Category of the active Library filter if it is one */
  onCreateFromSearch: (title: string, category?: string) => void;
  /** Move the keyboard into the search field (the search shortcut), then call onSearchFocused */
  focusSearch?: boolean;
  onSearchFocused?: () => void;
  onEditPrompt: (prompt: Prompt) => void;
  /** The Prompt of the card, not its id alone: two Prompts can share one (My-Prompt-Manager-idcm) */
  onTogglePin: (prompt: Prompt) => void;
  onCopyPrompt: (prompt: Prompt) => void;
  showToast: ShowToast;
  onLibraryFilterChange: (filter: LibraryFilter) => void;
  /** Move focus to the active Library filter pill (arriving from Review in Analytics), then call onLibraryFilterFocused */
  focusLibraryFilter?: boolean;
  onLibraryFilterFocused?: () => void;
  /**
   * Give the keyboard to the first card's Copy once the cards are listed, unless it is on an element
   * already (the Welcome's exit with Packs), then call onFirstPromptFocused
   */
  focusFirstPrompt?: boolean;
  onFirstPromptFocused?: () => void;
  loading?: boolean;
  context?: 'popup' | 'sidepanel';
  /**
   * The Notification in the room the Library makes for it under its title, above the search, or null
   * while it has none: App gives it under 360px, where the pill, laid out whole, grew onto the search
   * field (ViewHeader's `notification`, My-Prompt-Manager-dmoc). Left out, it floats over the title
   */
  notification?: ReactNode;
}

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

