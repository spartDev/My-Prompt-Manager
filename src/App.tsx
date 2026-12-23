import type { FC } from 'react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { type AnalyticsLanding, AnalyticsTab } from './components/analytics';
import CategoryManager from './components/CategoryManager';
import LibraryView from './components/LibraryView';
import { NOTIFICATION_SLOT } from './components/NotificationSlot';
import PromptEditor from './components/PromptEditor';
import SettingsView from './components/SettingsView';
import StorageWarning from './components/StorageWarning';
import TabBar, { SECTION_ORDER, type Section } from './components/TabBar';
import ToastContainer from './components/ToastContainer';
import WelcomeHost from './components/welcome/WelcomeHost';
import WhatsNewHost from './components/whatsNew/WhatsNewHost';
import { RETRY_FAILURE_HOLD_MS, RETRY_READ_BOUND_MS } from './constants/ui';
import { ThemeProvider } from './contexts/ThemeContext';
import { useAddPacks } from './hooks/useAddPacks';
import { useAnimatedPresence } from './hooks/useAnimatedPresence';
import { useCategories } from './hooks/useCategories';
import { useClipboard } from './hooks/useClipboard';
import { useLaunchScreen } from './hooks/useLaunchScreen';
import { returnKeyboardToOpenDialog } from './hooks/useModalFocus';
import { useNarrowSidePanel } from './hooks/useNarrowSidePanel';
import { usePrompts } from './hooks/usePrompts';
import { useSearchWithDebounce } from './hooks/useSearchWithDebounce';
import { useToast } from './hooks/useToast';
import { isAddFailure, useWelcomeExit } from './hooks/useWelcomeExit';
import { ALL_PROMPTS } from './services/libraryFilter';
import { onLibraryReviewRequested, takePendingLibraryReview } from './services/libraryReview';
import { onSiteAccessNotice, takeSiteAccessNotice } from './services/siteAccessNotice';
import { PromptChangedError } from './services/storage';
import { MOTION } from './theme/motion';
import { type AppError, type Category, DEFAULT_CATEGORY, type DeletedCategory, type LibraryFilter, type Prompt, type PromptIdAsRead } from './types';
import { Logger, toError } from './utils';
import { cn } from './utils/cn';
import { ignoreHeldEnter, ignoreHeldEscape, ignoreRepeatedEnter, keyboardOnAnElement } from './utils/keyboard';
import { findAsRead, promptIdAsRead } from './utils/promptIdAsRead';
import type { WhatsNewDestination } from './whatsNew/types';

/**
 * The editor, open over the Library: writing a new Prompt, or editing one. A new Prompt can open with a title and a
 * Category: Create it, from a search that found nothing. A Prompt edited comes with what the Library read that showed
 * its card said of its id (`asRead`, promptIdAsRead), taken as Edit opens it, for its Save and its Delete, and to
 * follow it through the reads that land while it is open (followedPrompt): while two Prompts share the id, the rank
 * of the card among them (My-Prompt-Manager-2jk9, My-Prompt-Manager-idcm)
 */
type EditorState =
  | { mode: 'add'; title?: string; category?: string }
  | { mode: 'edit'; prompt: Prompt; asRead: PromptIdAsRead };

/**
 * The Prompt of the Library read `prompts` that the editor opened on `asRead` edits: the one its id and `asRead` name
 * (findAsRead), as every writer finds it. A read since that gave the later Prompts under the id ids of their own
 * leaves the id to the first: the editor opened on the first card follows it by the id, as long as it is the Prompt
 * that card showed (created when it was), and the later one's follows nothing, no read naming it by the id
 * (My-Prompt-Manager-2jk9, Copilot 4956454300 on PR #887)
 */
const followedPrompt = (prompts: readonly Prompt[], id: string, asRead: PromptIdAsRead): Prompt | undefined => {
  const found = findAsRead(prompts, id, asRead);
  if (found.kind === 'found') {
    return prompts[found.index];
  }
  const first = found.kind === 'changed' && asRead.rank === 0 ? prompts.find(candidate => candidate.id === id) : undefined;
  return first?.createdAt === asRead.createdAt ? first : undefined;
};

/** A deletion being written: the id given to it, and what the read Delete came from said of it */
interface Deleting {
  readonly id: string;
  readonly asRead: PromptIdAsRead;
}

/** What the Notification says once the editor has closed after a save */
interface SavedNotice {
  message: string;
  sub: string;
}

/**
 * What the editor says of a Save refused because the Library was updated since Edit read it (PromptChangedError):
 * what to do next, Cancel discarding what was typed (My-Prompt-Manager-2jk9, My-Prompt-Manager-idcm)
 */
const SAVE_REFUSED_LIBRARY_UPDATED = 'Prompt not saved: the Library was updated. Copy your changes, then Cancel and edit it again.';

/** How long the Notification of a deleted Category stays, so its Undo can be reached */
const UNDO_DURATION_MS = 6000;

/** What the role=status of Error Loading Data says once Try again has read, or waited past its bound (My-Prompt-Manager-p4y9) */
const LOAD_STATUS = {
  back: 'Your library is back',
  failedAgain: "Still couldn't read your library",
  stillReading: 'Still reading your library. You can try again.'
} as const;

/** The fields of the editor, the first of which takes the keyboard of an Undo when the one that had it has gone */
const EDITOR_FIELDS = 'input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), select:not(:disabled)';

/** A Category name refused (by Admission, or taken): the Category sheet shows why, so no failure Notification */
const isRefusal = (error: AppError): boolean => error.type === 'VALIDATION_ERROR';

interface AppProps {
  context?: 'popup' | 'sidepanel';
}

const App: FC<AppProps> = ({ context = 'popup' }) => {
  // Check if we're in picker mode
  const urlParams = new URLSearchParams(window.location.search);
  const isPickerMode = urlParams.get('picker') === 'true';
  
  const [currentView, setCurrentView] = useState<Section>(isPickerMode ? 'settings' : 'library');
  // What this opening shows first: the Welcome, What's new over the Library, or the Library alone.
  // Neither in the element picker's Settings window, where nothing of it is even read
  const launch = useLaunchScreen({ enabled: !isPickerMode });
  const welcomeShown = launch.screen.kind === 'welcome';
  // Arriving on a Section slides it in from the side of its tab; the first Section shows at once
  const [sectionMotion, setSectionMotion] = useState<'forward' | 'back' | null>(null);
  // The editor rises as a sheet over the Section and leaves to the bottom: it stays in the
  // document for its exit animation, then unmounts
  const [editor, setEditor] = useState<EditorState | null>(null);
  const editorSheet = useAnimatedPresence(editor, MOTION.sheetOut);
  // One instance per opening: reopening while the sheet leaves starts from a blank editor
  const [editorKey, setEditorKey] = useState(0);
  // What had the keyboard when the editor opened (New, or Edit on a card): it gets it back once the sheet has left
  const editorTriggerRef = useRef<HTMLElement | null>(null);
  // The Notification of a save, shown when the editor closes, with the sheet
  const savedNoticeRef = useRef<SavedNotice | null>(null);
  // A save refused as its Prompt's id was given to another since the Library was read: the Library is read again
  // as the editor closes (handleFormSubmit, My-Prompt-Manager-2jk9)
  const readAgainOnCloseRef = useRef(false);
  // How many reads of the Library after a write refused as the card's read was out of date are running
  // (readAgainAfterRefusal): until they land, the cards still show the read the write was refused for
  const recoveryReadsRef = useRef(0);
  // The Library filter lasts while the popup or side panel stays open, across Sections
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>(ALL_PROMPTS);
  // Ask the Library to focus its active filter pill: after Review, or when the card that opened the
  // editor has left the list
  const [focusLibraryFilter, setFocusLibraryFilter] = useState(false);
  // The same in Analytics: its first Most used row left, when the Prompt opened from Most used has gone; its
  // content, whatever closes the editor, when it was opened on an id another Prompt bore too, as a read while it
  // was open or as it closes can give that row to another Prompt (closeEditor)
  const [focusAnalytics, setFocusAnalytics] = useState<AnalyticsLanding | null>(null);
  const handleAnalyticsFocused = useCallback(() => { setFocusAnalytics(null); }, []);
  // Undo of a deleted Category, pressed: the id of the Category it brings back, until the keyboard Undo
  // had as it left has landed (My-Prompt-Manager-zqfe); once the Undo has merged it into the Category
  // that holds its name, that Category's id (My-Prompt-Manager-yqhd). Over the editor, the editor's
  // control that had the keyboard, else its first field; over Error Loading Data, Try again, then the
  // Section the read takes the screen away for; on a Section, its own landing: the list of Categories
  // then the Category's row, the active Library filter, or the tab of Analytics or Settings
  const [undoLanding, setUndoLanding] = useState<string | null>(null);
  const handleUndoLanded = useCallback(() => { setUndoLanding(null); }, []);
  // Escape on Undo, which closes its Notification and brings nothing back (My-Prompt-Manager-3k82): the
  // keyboard Undo had lands where a pressed Undo's does, in the commit that removes Undo, and waits for no
  // row: in Categories the list, or "Create a category" in the empty Categories; over Error Loading Data,
  // Try again, as no read comes to take the screen away
  const [escapeLanding, setEscapeLanding] = useState(false);
  const handleEscapeLanded = useCallback(() => { setEscapeLanding(false); }, []);
  // Over a Category sheet, the keyboard goes back into it, on its control that had it last. The same
  // Escape closes the sheet, whose own way back follows, unless the sheet is busy (a create, save or
  // deletion running, or the hold of its failure: DESIGN_GUIDELINES.md, Category Sheet), which ignores
  // Escape: the keyboard waits in it until it closes, as in the storage warning while its data clears.
  // The storage warning that Escape closes is not here: its listener, on the document, closes it and
  // gives the keyboard to the control that opened it before the Notification reads where it was. An
  // Escape held does not reach the landing: the editor's Escape would ask "Discard changes?" or close it
  const handleEscapeWithKeyboard = useCallback(() => {
    ignoreHeldEscape();
    if (!returnKeyboardToOpenDialog()) {
      setEscapeLanding(true);
    }
  }, []);
  // Why the last save or Settings import was refused for lack of storage: the storage warning shows it
  const [storageRefusal, setStorageRefusal] = useState<string | null>(null);
  // The Category sheet is open: the tab bar is out of reach behind it
  const [categorySheetOpen, setCategorySheetOpen] = useState(false);
  // A side panel under 360px, where every Notification is laid out whole: each Section gives it a room
  // under its header (below)
  const narrow = useNarrowSidePanel();
  // What had the keyboard when the refused save started (Save, or the field where Enter was
  // pressed): it gets the keyboard back when the warning closes
  const storageRefusalTriggerRef = useRef<HTMLElement | null>(null);
  const sectionContentRef = useRef<HTMLDivElement>(null);

  const {
    prompts,
    loading: promptsLoading,
    error: promptsError,
    createPrompt,
    updatePrompt,
    deletePrompt,
    togglePin,
    refreshPrompts
  } = usePrompts();

  // The Prompts whose deletion is being written: the Library, its search and Analytics leave them out
  // from the commit that closes the editor until the write ends, and a write that fails brings them back
  // with its Notification (My-Prompt-Manager-y1k1). Not useOptimistic: in a synchronous transition its
  // update ends a commit later, and the Prompt came back until the write landed; in an async action it
  // would hold every other transition until then, the editor's and the Category sheet's actions among them.
  // Each is found as its writer finds it, by its id and what Delete's read said of it (findAsRead): while two
  // Prompts share the id, the other stays shown (My-Prompt-Manager-idcm)
  const [deleting, setDeleting] = useState<readonly Deleting[]>([]);
  const shownPrompts = useMemo(() => {
    if (deleting.length === 0) {
      return prompts;
    }
    const leaving = new Set(deleting.flatMap(({ id, asRead }) => {
      const found = findAsRead(prompts, id, asRead);
      return found.kind === 'found' ? [found.index] : [];
    }));
    return prompts.filter((_prompt, index) => !leaving.has(index));
  }, [prompts, deleting]);
  // The Library read the cards on screen show, for what a card's Pin passes on of its id (handleTogglePin): set in
  // the commit that shows them, before any press on them
  const shownReadRef = useRef<readonly Prompt[]>(prompts);
  useLayoutEffect(() => {
    shownReadRef.current = prompts;
  }, [prompts]);

  const {
    categories,
    loading: categoriesLoading,
    error: categoriesError,
    createCategory,
    updateCategory,
    deleteCategory,
    restoreCategory,
    refreshCategories
  } = useCategories();

  const { copyToClipboard } = useClipboard();
  const { toast, showToast, hideToast, latestToast, pauseToast, resumeToast, settings, settingsLoaded, updateSettings } = useToast();

  // The search looks through the Prompts shown, a deleted one left out while its write runs
  const searchWithDebounce = useSearchWithDebounce(shownPrompts);

  const openEditor = (next: EditorState) => {
    // New, Edit or "Create" pressed with Enter, still held as the editor's title takes the keyboard: a repeat
    // there would save at once, "Content is required" on a new Prompt (My-Prompt-Manager-2vqm)
    ignoreHeldEnter();
    editorTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // In the side panel the exit Notification of the Welcome (`whole`) leaves as the editor opens: it is
    // about the Library the user has moved on from, and its 6 s, over twice a confirmation's, would keep
    // it in the editor long after (My-Prompt-Manager-h1dh); so does the other one read whole, a refused
    // click's, about the page the user has moved on from (My-Prompt-Manager-qsy6). Every other
    // Notification, and the popup, keep theirs: they move into the editor's room under its bar
    // (My-Prompt-Manager-apyz)
    if (context === 'sidepanel' && toast?.whole === true) {
      hideToast(toast.id);
    }
    setEditorKey(key => key + 1);
    setEditor(next);
  };

  const handleAddNew = () => { openEditor({ mode: 'add' }); };

  const handleCreateFromSearch = (title: string, category?: string) => { openEditor({ mode: 'add', title, category }); };

  // What the Library read says of the Prompt's id, noted as Edit opens the editor: how many of its Prompts bore it,
  // and the card's rank among them. A read made while the editor is open can give the later ones ids of their own,
  // and the id then names the first alone (PromptIdAsRead, My-Prompt-Manager-2jk9). A card of an id another Prompt
  // bears too opens nothing while the Library is read again after a write refused as its read was out of date
  // (readAgainAfterRefusal): it shows that read still, its editor's Save would be refused again, and the read,
  // landing under it, gave the Prompt the id of its own the editor did not know, so that "This looks familiar"
  // pointed at the Prompt itself, 100% like it (Copilot on PR #887, My-Prompt-Manager-idcm). Once the read has
  // landed, its card opens the editor on the Prompt as stored
  const handleEditPrompt = (prompt: Prompt) => {
    const asRead = promptIdAsRead(prompts, prompt);
    if (recoveryReadsRef.current > 0 && asRead.bearers > 1) {
      return;
    }
    openEditor({ mode: 'edit', prompt, asRead });
  };

  // The Prompt the editor edits, as Edit opened it, with the Category and the time of its last edit the
  // Library holds now. A read that moves it while the editor is open (the Undo of its deleted Category,
  // whose restore lands after Edit and gives back its time from before the deletion) moves the editor's
  // chip with it unless the user picked one, so the chip shows where Save leaves it (My-Prompt-Manager-nvfi).
  // A Save pressed after Undo, before the restore's read lands, leaves the Category out of its write, so the
  // Undo stays done for it (My-Prompt-Manager-s4jk). Its title and text stay as Edit opened them; the time is
  // only shown ("Edited"), as Save stamps its own. It is found as its writers find it, by its id and the rank
  // of its card among the Prompts that bore it (followedPrompt), while storage refuses their new ids (My-Prompt-Manager-idcm);
  // once a read gave the later ones theirs, by the id for the first (Copilot 4956454300 on PR #887), and not at
  // all for a later one, which the id no longer names: it never takes another's Category (My-Prompt-Manager-2jk9)
  const editing = editorSheet.shown?.mode === 'edit' ? editorSheet.shown.prompt : undefined;
  const editingAsRead = editorSheet.shown?.mode === 'edit' ? editorSheet.shown.asRead : undefined;
  const storedPrompt = editing === undefined || editingAsRead === undefined ? undefined : followedPrompt(prompts, editing.id, editingAsRead);
  const storedCategory = storedPrompt?.category;
  const storedUpdatedAt = storedPrompt?.updatedAt;
  const editedPrompt = useMemo(
    () => (editing === undefined || storedCategory === undefined || storedUpdatedAt === undefined
      || (storedCategory === editing.category && storedUpdatedAt === editing.updatedAt)
      ? editing
      : { ...editing, category: storedCategory, updatedAt: storedUpdatedAt }),
    [editing, storedCategory, storedUpdatedAt]
  );

  // The editor on a new Prompt, from What's new or after the Welcome: an editor already open keeps
  // its draft, as a new one would remount it (editorKey)
  const openNewPrompt = () => {
    if (editor === null) {
      openEditor({ mode: 'add' });
    }
  };

  // The editor closes (Cancel, Discard, Save once "Saved" has shown, Delete prompt). The commit that
  // closes it makes its sheet inert for the 340 ms of its exit, which takes the keyboard off its
  // controls, and the Section beneath reachable again: the keyboard is handed on in that same commit, so
  // it is never on the document on the way (My-Prompt-Manager-dfai). What opened the editor, still
  // there, takes it back in the layout effect below. When that has gone (its Prompt deleted, the empty
  // state's main action once the first Prompt is written, a card edited out of the active Library
  // filter), or when no element had the keyboard as the editor opened (after the Welcome's Start empty),
  // the Section is asked in the same render and takes it in its own layout effect: in the Library, the
  // active Library filter's pill, or "Write your first prompt"; in Analytics, the first Most used row left
  const editorOpen = editor !== null;
  const editorReturnRef = useRef<HTMLElement | null>(null);
  const askTheSectionForTheKeyboard = useCallback(() => {
    if (currentView === 'library') {
      setFocusLibraryFilter(true);
    } else if (currentView === 'analytics') {
      setFocusAnalytics('mostUsed');
    }
  }, [currentView]);
  // The Library read again after a write refused as the read its card came from was out of date
  // (PromptChangedError): the cards show each Prompt as stored once it lands, and until then a card of an id another
  // Prompt bears too opens no editor (handleEditPrompt). Resolves as refreshPrompts does
  const readAgainAfterRefusal = useCallback(async (): Promise<boolean> => {
    recoveryReadsRef.current += 1;
    try {
      return await refreshPrompts();
    } finally {
      recoveryReadsRef.current -= 1;
    }
  }, [refreshPrompts]);
  // `openerLeaves`: the commit that closes the editor removes what opened it, as Delete prompt's removes
  // the Prompt's card or Most used row
  const closeEditor = (openerLeaves = false): void => {
    // A save refused as its Prompt's id names another Prompt since (handleFormSubmit): the Library is read again
    // as the editor closes
    if (readAgainOnCloseRef.current) {
      readAgainOnCloseRef.current = false;
      void readAgainAfterRefusal();
    }
    // Opened from Analytics on an id another Prompt bore too, the Most used row that opened the editor may name
    // another Prompt by the time it closes, whatever closes it: a row is keyed by its Prompt's id, one row to an
    // id, which shows the last Prompt that bears it, and once a read gives the later ones ids of their own (that
    // one, as the editor closes, or any landing while it is open: the Undo of a deleted Category), or Delete prompt
    // deletes the later one (My-Prompt-Manager-idcm), the row of that id, the same element, shows the first. Given
    // back the keyboard, the row then opened a Prompt the user did not choose at the next Enter (Copilot 4956454321
    // and 4957046389 on PR #887): the Analytics content takes it, which no read changes, rather than the first Most
    // used row left, which is that row. A Library card keeps the keyboard: keyed by its id and its rank among those
    // that bear it (listKeys), the first stays its own card, and a later one's card leaves as the read lands, the
    // active Library filter's pill taking the keyboard from it (My-Prompt-Manager-21d9)
    const rowMayNameAnother = currentView === 'analytics' && editor?.mode === 'edit' && editor.asRead.bearers > 1;
    const opener = editorTriggerRef.current;
    editorTriggerRef.current = null;
    setEditor(null);
    // No opener noted: the editor was already closing, nothing to hand on
    if (opener === null) { return; }
    // The landing has the keyboard before the key that closed the editor is let go: an Enter held on
    // Cancel, Discard or Delete's confirmation would press it with its repeats, and Edit, New or a Most
    // used row would open the editor again
    ignoreHeldEnter();
    if (rowMayNameAnother) {
      setFocusAnalytics('content');
    } else if (!openerLeaves && opener !== document.body && opener.isConnected) {
      editorReturnRef.current = opener;
    } else {
      askTheSectionForTheKeyboard();
    }
  };
  useLayoutEffect(() => {
    if (editorOpen) { return; }
    const opener = editorReturnRef.current;
    editorReturnRef.current = null;
    if (opener === null) { return; }
    if (opener.isConnected) {
      opener.focus();
    } else {
      // Removed by an update rendered with the close: the Section takes it in the commit that follows,
      // run before the browser draws a frame
      askTheSectionForTheKeyboard();
    }
  }, [editorOpen, askTheSectionForTheKeyboard]);

  // `title`: the Prompt's, as its card showed it, which the Notification names. The first Prompt under its id named
  // the other Prompt of two that share one, the one the deletion left (My-Prompt-Manager-idcm)
  const handleDeletePrompt = async (id: string, asRead: PromptIdAsRead, title: string) => {
    // Left out of the Prompts shown at once, in the render that closes the editor, until the write ends
    const entry: Deleting = { id, asRead };
    setDeleting(entries => [...entries, entry]);

    try {
      await deletePrompt(id, asRead);
      Logger.info('Prompt deleted successfully', {
        component: 'App',
        promptId: id,
        operation: 'deletePrompt'
      });
      showToast('Prompt deleted', 'success', { sub: title });
    } catch (err) {
      // Refused, not failed: the id named two Prompts until the deletion's own read, or one before it, gave each
      // its own, or the Prompts under it changed since, so which one was meant cannot be told, and nothing was
      // deleted (My-Prompt-Manager-ejjq, My-Prompt-Manager-2jk9, My-Prompt-Manager-idcm)
      const changed = err instanceof PromptChangedError;
      if (changed) {
        Logger.info('Prompt not deleted: it changed since the list was shown', {
          component: 'App',
          promptId: id,
          operation: 'deletePrompt'
        });
      } else {
        Logger.error('Failed to delete prompt', toError(err), {
          component: 'App',
          promptId: id,
          operation: 'deletePrompt'
        });
      }

      // The Library read again, so it shows what the storage holds after the failed write; false when that
      // read failed too, and Error Loading Data took the Library's place
      let readAgain = false;
      try {
        readAgain = changed ? await readAgainAfterRefusal() : await refreshPrompts();
        Logger.info('Prompts refreshed after delete failure', {
          component: 'App',
          operation: 'deletePrompt-recovery'
        });
      } catch (refreshErr) {
        // A read that fails shows Error Loading Data (refreshPrompts resolves to false): only what
        // throws past it is logged here
        Logger.error('Failed to refresh prompts after delete failure', toError(refreshErr), {
          component: 'App',
          operation: 'deletePrompt-recovery',
          originalError: (err as Error).message
        });
      }

      if (changed) {
        // The Library read again shows each Prompt under its own id: the user chooses again. Not done, so not
        // a confirmation's check: a warning, read in its 6s and announced, which says nothing broke. Short
        // enough for the message and its sub to show whole on one line in the popup
        // (docs/DESIGN_GUIDELINES.md). Read again in vain, the Library is not updated: Error Loading Data,
        // with its own Try again, says what to do next, so the Notification says only what happened
        showToast('Prompt not deleted', 'warning', readAgain ? { sub: 'Library updated, try again' } : {});
      } else {
        showToast("Couldn't delete Prompt", 'error', { sub: title });
      }
    } finally {
      // Once deleted, the Prompt is no longer in `prompts`, which deletePrompt updated before it
      // resolved; refused, it comes back in the render of the Notification, never before it
      setDeleting(entries => entries.filter(other => other !== entry));
    }
  };

  // The Prompt's card or Most used row leaves in the commit that closes the editor: the deletion takes it
  // out of the Prompts shown at once (deleting), and the Library shows the Prompts left meanwhile, or its
  // loading state when none is left (LibraryView, My-Prompt-Manager-21d9). What Edit noted of the id is what the
  // deletion passes on (My-Prompt-Manager-2jk9): the editor's, or, as it leaves, the sheet's, which offers Delete
  // prompt as long as it shows a Prompt edited
  const handleDeleteFromEdit = (id: string) => {
    const shown = editor ?? editorSheet.shown;
    if (shown?.mode !== 'edit') {
      return;
    }
    const { asRead, prompt } = shown;
    closeEditor(true);
    void handleDeletePrompt(id, asRead, prompt.title);
  };

  // Pin on a card: the Prompt of its rank among those that share its id, in the Library read the card shows, never
  // the first for the second's card (My-Prompt-Manager-idcm). Refused as that read is out of date, the Library is
  // read again, as for a deletion. Stable, so the cards (memo) do not render again at each read
  const handleTogglePin = useCallback((prompt: Prompt) => {
    const wasPinned = prompt.pinned === true;
    togglePin(prompt.id, promptIdAsRead(shownReadRef.current, prompt)).catch(async (err: unknown) => {
      if (err instanceof PromptChangedError) {
        Logger.info('Pin not changed: the Prompt changed since the list was shown', {
          component: 'App',
          promptId: prompt.id,
          operation: 'togglePin'
        });
        const readAgain = await readAgainAfterRefusal();
        // A warning, as for a deletion refused so (handleDeletePrompt): short enough to show whole on one line
        showToast(wasPinned ? 'Prompt not unpinned' : 'Prompt not pinned', 'warning', readAgain ? { sub: 'Library updated, try again' } : {});
        return;
      }
      Logger.error('Failed to toggle pin', toError(err), {
        component: 'App',
        promptId: prompt.id,
        operation: 'togglePin'
      });
      showToast("Couldn't update pin", 'error');
    });
  }, [togglePin, showToast, readAgainAfterRefusal]);

  const handleCopyPrompt = async (prompt: Prompt) => {
    const success = await copyToClipboard(prompt.content);
    if (success) {
      showToast('Prompt copied', 'success', { sub: prompt.title });
    } else {
      showToast("Couldn't copy Prompt", 'error', { sub: prompt.title });
    }
  };

  const handleFormSubmit = async (data: { title: string; content: string; category?: string }) => {
    // Save (or the field) has the keyboard as the form calls this, and keeps it while the save runs:
    // the editor's controls wait aria-disabled or read-only, never disabled (My-Prompt-Manager-9lfg)
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    try {
      if (editor?.mode === 'edit') {
        // What Edit noted of the id: while two Prompts share it, storage refusing their new ids, the rank of the card
        // among them, so the Save of the second writes the second, never the first (My-Prompt-Manager-idcm)
        const saved = await updatePrompt(editor.prompt.id, data, editor.asRead);
        Logger.info('Prompt updated successfully', {
          component: 'App',
          operation: 'updatePrompt',
          promptId: editor.prompt.id,
          category: saved.category
        });
        savedNoticeRef.current = { message: 'Prompt saved', sub: data.title };
        // Kept in a Category that is not the one read here, as an Undo or another window changed it since, or whose
        // chip is not there, the Undo's read of the Categories having failed (My-Prompt-Manager-s4jk): the Library is
        // read again before "Saved", its Categories, so its chip is there to choose, and its Prompts, or the others
        // of that Category would stay under the name it no longer has. Either read failing shows Error Loading Data
        // once the editor has closed (shownLoadError)
        if (data.category === undefined && (saved.category !== storedCategory || !categories.some(({ name }) => name === saved.category))) {
          // The editor keeps what the save stored: with the room a shorter text frees, that read can give a Prompt that
          // shared its id one of its own, which the editor, opened on the shared one, does not follow (followedPrompt)
          const { category, updatedAt } = saved;
          setEditor(open => (open?.mode === 'edit' ? { ...open, prompt: { ...open.prompt, category, updatedAt } } : open));
          await Promise.all([refreshPrompts(), refreshCategories()]);
        }
      } else {
        const { category = DEFAULT_CATEGORY, ...text } = data;
        await createPrompt({ ...text, category });
        Logger.info('Prompt created successfully', {
          component: 'App',
          operation: 'createPrompt',
          category
        });
        savedNoticeRef.current = { message: 'Prompt created', sub: data.title };
      }
      // The editor shows "Saved", then closes itself (onClose), and the Notification comes with the close
    } catch (error: unknown) {
      if (error instanceof PromptChangedError) {
        // Refused, not failed: the Prompts under the id another card bore too when Edit opened the editor are no
        // longer those of the Library it read, the id naming another Prompt now, and nothing was written
        // (My-Prompt-Manager-2jk9). The Library was updated, so the words are true whenever they show, and once
        // shown each Save of this editor is refused the same way. The editor keeps what was typed and says what
        // to do: Cancel discards it, so copy it first (Copilot on PR #887, My-Prompt-Manager-idcm). The Library is
        // read again as it closes, not now: read under the editor, the Prompt edited came back under an id of its
        // own, which the editor took for another Prompt of the Library ("This looks familiar", 100% like itself).
        // Its card, read again, edits the Prompt chosen
        Logger.info('Prompt not saved: it changed since the list was shown', {
          component: 'App',
          promptId: editor?.mode === 'edit' ? editor.prompt.id : undefined,
          operation: 'updatePrompt'
        });
        readAgainOnCloseRef.current = true;
        throw new Error(SAVE_REFUSED_LIBRARY_UPDATED);
      }
      const appError = error as AppError;
      Logger.error('Failed to save prompt', toError(appError), {
        component: 'App',
        operation: editor?.mode === 'edit' ? 'updatePrompt' : 'createPrompt',
        errorType: appError.type,
        category: data.category
      });

      if (appError.type === 'STORAGE_QUOTA_EXCEEDED') {
        storageRefusalTriggerRef.current = trigger;
        setStorageRefusal(appError.message || 'Failed to save prompt');
      }
      // The form shows the refusal and keeps what the user typed
      throw error;
    }
  };

  const handleEditorClose = () => {
    closeEditor();
    const notice = savedNoticeRef.current;
    savedNoticeRef.current = null;
    if (notice) {
      showToast(notice.message, 'success', { sub: notice.sub });
    }
  };

  // From the Category sheet: a refusal is shown in the sheet, a full storage opens the storage
  // warning, which gives the keyboard back to `trigger`; the AppError goes back to the sheet
  const handleCreateCategory = async (categoryData: { name: string; color: string }, trigger: HTMLElement | null): Promise<Category> => {
    try {
      const created = await createCategory(categoryData);
      showToast('Category created', 'success', { sub: created.name });
      return created;
    } catch (error: unknown) {
      const appError = error as AppError;
      if (appError.type === 'STORAGE_QUOTA_EXCEEDED') {
        storageRefusalTriggerRef.current = trigger;
        setStorageRefusal(appError.message || 'Failed to create category');
      } else if (!isRefusal(appError)) {
        showToast("Couldn't create Category", 'error', { sub: appError.message });
      }
      throw error;
    }
  };

  // From the editor's "New category": the editor shows a refusal itself, so only a full storage
  // opens the storage warning, and success has its toast like in Categories
  const handleCreateCategoryFromEditor = async (categoryData: { name: string; color: string }): Promise<Category> => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    try {
      const created = await createCategory(categoryData);
      showToast('Category created', 'success', { sub: created.name });
      return created;
    } catch (error: unknown) {
      const appError = error as AppError;
      if (appError.type === 'STORAGE_QUOTA_EXCEEDED') {
        storageRefusalTriggerRef.current = trigger;
        setStorageRefusal(appError.message || 'Failed to create category');
      }
      throw new Error(appError.message || 'Failed to create category');
    }
  };

  const handleUpdateCategory = async (id: string, updates: Partial<{ name: string; color?: string }>) => {
    try {
      const updated = await updateCategory(id, updates);
      // Refresh prompts to show the updated category names
      if (updates.name !== undefined) {
        await refreshPrompts();
      }
      showToast('Category saved', 'success', { sub: updated.name });
    } catch (error: unknown) {
      const appError = error as AppError;
      if (!isRefusal(appError)) {
        showToast("Couldn't save Category", 'error', { sub: appError.message });
      }
      throw error;
    }
  };

  // Undo of a deletion: the Category comes back with its Prompts, or, where the Undo merges it into the
  // Category that holds its name, its Prompts go there (My-Prompt-Manager-7aim). Undo leaves with its
  // Notification as it is pressed, so the keyboard it had is asked where it goes, in the commit that
  // removes it: the landing of the screen on display, below (My-Prompt-Manager-zqfe). Over a Category
  // sheet or the storage warning, which keep Tab inside so the pointer reached Undo, it goes back into
  // the dialog at once. An Enter held on Undo does not press the landing
  const handleRestoreCategory = async (deleted: DeletedCategory) => {
    ignoreHeldEnter();
    if (!returnKeyboardToOpenDialog()) {
      setUndoLanding(deleted.category.id);
    }
    try {
      const restored = await restoreCategory(deleted);
      // Merged, the deleted Category's row never comes back: a landing still waiting for it goes to the
      // row of the Category restoreCategory resolves to, the one its Prompts went into, and ends there.
      // One already ended (another Section, Try again, the editor's, or another Undo's since) stays as
      // it is (My-Prompt-Manager-yqhd)
      setUndoLanding(waiting => (waiting === deleted.category.id ? restored.id : waiting));
      await refreshPrompts();
    } catch (error: unknown) {
      // Not back: the keyboard stays where it waited for it
      setUndoLanding(null);
      showToast("Couldn't restore Category", 'error', { sub: toError(error).message });
    }
  };

  const handleDeleteCategory = async (category: Category) => {
    try {
      const deleted = await deleteCategory(category.id);
      // Refresh prompts to show them as Uncategorized after category deletion
      await refreshPrompts();
      showToast('Category deleted', 'success', {
        sub: category.name,
        duration: UNDO_DURATION_MS,
        action: { label: 'Undo', onClick: () => { void handleRestoreCategory(deleted); } }
      });
    } catch (error) {
      // Its Prompts take the default Category's name, longer than a short one: a full storage can refuse the
      // deletion, and says so in the name's place, which the sheet still shows
      const storageFull = (error as Partial<AppError> | null)?.type === 'STORAGE_QUOTA_EXCEEDED';
      showToast("Couldn't delete Category", 'error', { sub: storageFull ? 'Storage is full' : category.name });
      throw error;
    }
  };

  const handleSelectSection = useCallback((section: Section) => {
    if (section === currentView) {
      // iOS convention: pressing the active tab scrolls its content back to the top
      sectionContentRef.current
        ?.querySelector('[data-scroll-container]')
        ?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (currentView === 'settings') {
      // Settings may have imported prompts/categories: refresh so other Sections show them
      void refreshPrompts();
      void refreshCategories();
    }
    setSectionMotion(SECTION_ORDER.indexOf(section) > SECTION_ORDER.indexOf(currentView) ? 'forward' : 'back');
    setCurrentView(section);
    // The keyboard of an Undo lands on the Section it was pressed on: another one has its own way in
    setUndoLanding(null);
    setEscapeLanding(false);
    // Import takes it on the visit "Import a backup" opens alone, not on the next when that one was left first
    setFocusImport(false);
  }, [currentView, refreshPrompts, refreshCategories]);

  // Cmd/Ctrl+K, from any Section: back to the Library if need be, and the keyboard goes into its search
  // field. Not while the editor or a dialog is open over the Section, nor in the element picker's
  // Settings, nor while the Welcome covers the Library
  const [focusSearch, setFocusSearch] = useState(false);
  const handleSearchFocused = useCallback(() => { setFocusSearch(false); }, []);
  // Back to the Library if need be, with the keyboard in its search field: Cmd/Ctrl+K, and the
  // search tile of What's new
  const goToLibrarySearch = useCallback(() => {
    handleSelectSection('library');
    setFocusSearch(true);
  }, [handleSelectSection]);
  useEffect(() => {
    if (isPickerMode || welcomeShown) { return; }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') { return; }
      if (editorOpen || document.querySelector('[aria-modal="true"]')) { return; }
      event.preventDefault();
      goToLibrarySearch();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => { document.removeEventListener('keydown', handleKeyDown); };
  }, [isPickerMode, welcomeShown, editorOpen, goToLibrarySearch]);

  // A Feature tile of What's new, once the sheet has started to leave: where the Feature lives
  const handleWhatsNewOpen = (destination: WhatsNewDestination) => {
    switch (destination) {
      case 'library-search':
        goToLibrarySearch();
        return;
      case 'prompt-editor-new':
        openNewPrompt();
        return;
      case 'library':
      case 'categories':
      case 'analytics':
      case 'settings':
        handleSelectSection(destination);
    }
  };

  // Tidy up in Analytics: the Library on the Prompts to review, with no search hiding any of them
  // Review's button leaves with Analytics, so focus lands on the review filter's pill, in the commit
  // that shows it, while the read below runs (My-Prompt-Manager-xhtx)
  const { clearSearch } = searchWithDebounce;
  const handleLibraryFilterFocused = useCallback(() => {
    setFocusLibraryFilter(false);
    setUndoLanding(null);
    setEscapeLanding(false);
  }, []);
  // The Library is read again first: Analytics counts Insertions stored since this surface opened
  const handleReviewPrompts = useCallback((filter: LibraryFilter) => {
    clearSearch();
    void refreshPrompts();
    setLibraryFilter(filter);
    setFocusLibraryFilter(true);
    handleSelectSection('library');
  }, [clearSearch, refreshPrompts, handleSelectSection]);

  // The way out of the Welcome's last step: the Packs selected added, then the Welcome finished, then
  // the Library on All with the Notification of the add; with none, the Library, then the editor
  const addPacksToLibrary = useAddPacks({ refreshPrompts, refreshCategories });
  // While the Packs are being added, a Pack toggle or a step change does nothing: the selection on screen
  // stays the one being added, so a refusal's Try again is about the Packs on screen (My-Prompt-Manager-5lf,
  // R3), and its Notification shows on the last step, not over the one moved to (My-Prompt-Manager-0sip)
  const [addingPacks, setAddingPacks] = useState(false);
  const addPacks = useCallback(async (packs: Parameters<typeof addPacksToLibrary>[0]) => {
    setAddingPacks(true);
    try {
      return await addPacksToLibrary(packs);
    } finally {
      setAddingPacks(false);
    }
  }, [addPacksToLibrary]);
  // Defensive: the Welcome replaced the Library in this opening, so its filter is still All and its
  // search empty. This puts them back if something set them while the Welcome was up (a review the
  // side panel takes), so no Prompt the Packs added is filtered out of sight
  const showWholeLibrary = useCallback(() => {
    clearSearch();
    setLibraryFilter(ALL_PROMPTS);
  }, [clearSearch]);
  // After the Packs, the keyboard goes to the first Prompt the Library lists, so the first copy is one
  // Enter away (My-Prompt-Manager-ojz.17). Asked once: the Library is done with it as its cards show
  const [focusFirstPrompt, setFocusFirstPrompt] = useState(false);
  const askFirstPromptFocus = useCallback(() => { setFocusFirstPrompt(true); }, []);
  const handleFirstPromptFocused = useCallback(() => { setFocusFirstPrompt(false); }, []);
  // The only Notification over the Welcome is a refused add's: it goes as an exit starts (here), as the
  // step changes or a Pack is toggled (hideAddFailure)
  const shownToastId = toast?.id;
  const hideShownToast = useCallback(() => {
    if (shownToastId !== undefined) {
      hideToast(shownToastId);
    }
  }, [shownToastId, hideToast]);
  const leaveWelcome = useWelcomeExit({
    addPacks,
    finishWelcome: launch.finishWelcome,
    showLibrary: showWholeLibrary,
    focusFirstPrompt: askFirstPromptFocus,
    openNewPrompt,
    showToast,
    hideNotification: hideShownToast
  });
  // The failure Notification of a refused add goes as the step changes, as it belongs to the last step
  // (My-Prompt-Manager-ojz.20), and as a Pack is toggled, its Try again being about the Packs refused;
  // the primary button, which follows the selection, is the way on. Only that Notification: a toggle
  // hides no other (My-Prompt-Manager-5lf). Read from useToast at once, not from the render, for a step
  // change between the refusal and the render of its Notification (My-Prompt-Manager-f39l), which the lock
  // above, held until that render, refuses too (My-Prompt-Manager-0sip)
  const hideAddFailure = useCallback(() => {
    const shown = latestToast();
    if (isAddFailure(shown)) {
      hideToast(shown.id);
    }
  }, [latestToast, hideToast]);

  // A review asked from the full-page Analytics view opens the side panel and waits in session
  // storage: the side panel takes it, on opening or while it is already open
  useEffect(() => {
    if (context !== 'sidepanel') { return; }
    const apply = (): void => {
      takePendingLibraryReview()
        .then(filter => { if (filter) { handleReviewPrompts(filter); } })
        .catch((err: unknown) => { Logger.error('Could not read the pending review', toError(err), { component: 'App' }); });
    };
    apply();
    return onLibraryReviewRequested(apply);
  }, [context, handleReviewPrompts]);

  // A click on the toolbar icon that Chrome refused on the http page of a Custom site that is on, granted
  // over https alone: the side panel it opens, or finds open, says how to give access. Turned on again, the
  // site asks Chrome for the origin of its open page (requestOpenTabOrigins, My-Prompt-Manager-v3hk). Only
  // once the Notifications switch is read: before that, it would show with them off
  useEffect(() => {
    if (context !== 'sidepanel' || !settingsLoaded) { return; }
    const say = (): void => {
      takeSiteAccessNotice()
        .then(refused => {
          if (refused) {
            showToast('No access to this site over http', 'warning', { sub: 'Turn it off and on in Settings', whole: true });
          }
        })
        .catch((err: unknown) => { Logger.warn('Could not ask whether a click was refused', { component: 'App', error: toError(err).message }); });
    };
    say();
    return onSiteAccessNotice(say);
  }, [context, settingsLoaded, showToast]);

  // "Import a backup" of the empty Library: Settings opens with the keyboard on its Import button,
  // where the import's report and the storage warning already show. The button leaves with the Library, so
  // the tab of Settings holds the keyboard while Settings is read (My-Prompt-Manager-brkf)
  const [focusImport, setFocusImport] = useState(false);
  const handleImportFocused = useCallback(() => { setFocusImport(false); }, []);
  const handleImportBackup = useCallback(() => {
    // Held, the Enter would open the file chooser from Import at each repeat (My-Prompt-Manager-2vqm)
    ignoreHeldEnter();
    handleSelectSection('settings');
    setFocusSectionTab(true);
    setFocusImport(true);
  }, [handleSelectSection]);

  // "Go to the library" of the empty Analytics
  // The button leaves with Analytics: the keyboard goes to the active Library filter, as for a review
  const handleGoToLibrary = useCallback(() => {
    setFocusLibraryFilter(true);
    handleSelectSection('library');
  }, [handleSelectSection]);

  const handleExpandDashboard = useCallback(() => {
    // Open full analytics dashboard in a new tab
    void chrome.tabs.create({ url: chrome.runtime.getURL('src/analytics.html') });
  }, []);

  // A Settings import stopped by storage: like a refused save, it opens the storage warning, and
  // what had the keyboard (Import) gets it back when the warning closes
  const handleImportRefused = useCallback((reason: string) => {
    storageRefusalTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setStorageRefusal(reason);
  }, []);

  const handleCloseStorageWarning = useCallback(() => {
    const trigger = storageRefusalTriggerRef.current;
    storageRefusalTriggerRef.current = null;
    setStorageRefusal(null);
    if (trigger?.isConnected) {
      trigger.focus();
    }
  }, []);

  const loading = promptsLoading || categoriesLoading;

  // A read of the Library that failed, its Prompts or its Categories, even right after the Welcome's
  // Packs were stored: Error Loading Data, with Try again as the way on (CR26 of PR #607)
  const loadError = promptsError ?? categoriesError;
  // While Try again reads the Library, the error it is trying past: each read clears its own error as
  // it starts, and the screen stays on this one until both have ended, so its Try again keeps the
  // keyboard and nothing of the Library shows on the way (My-Prompt-Manager-ou48)
  const [retryError, setRetryError] = useState<AppError | null>(null);
  const retrying = useRef(false);
  // While it reads, Try again is busy: the spinner and "Trying again..." of the Loading State,
  // aria-disabled and not disabled, as Chrome takes the keyboard from a disabled button. How it went is
  // said in a role=status: the Library back, the read failed again, or a read still pending past
  // RETRY_READ_BOUND_MS, when the button can be pressed again (My-Prompt-Manager-p4y9)
  const [retryBusy, setRetryBusy] = useState(false);
  const [loadStatus, setLoadStatus] = useState('');
  // While busy, the screen shows the error it tries past, even once a read has failed with its own:
  // the new error, the button and the role=status change together
  const latestLoadError = retryBusy ? retryError : loadError ?? retryError;
  // Error Loading Data back over a Section, which no press of Try again brings (a later read failed):
  // the role=status, which said how an earlier press went, says nothing, never "Your library is back"
  // over it (My-Prompt-Manager-7v5k). Set while rendering, so the screen never shows with that text
  const [loadErrorOnScreen, setLoadErrorOnScreen] = useState(false);
  // A read that fails under the editor (the Undo of a deleted Category's, the save's own, a review the side
  // panel takes) waits for it to close: Error Loading Data in its place lost what was typed, and Try again
  // brought the editor back on the text from before, for its next Save to write over an edit already stored
  // (My-Prompt-Manager-s4jk). Save and Delete prompt read storage themselves, so none of them needs that read,
  // and one that works meanwhile ends the error. Not the error on screen before the editor opens, that of
  // the Welcome's Start empty, whose editor waits behind it (My-Prompt-Manager-ou48)
  const shownLoadError = editorOpen && !loadErrorOnScreen ? null : latestLoadError;
  if ((shownLoadError !== null) !== loadErrorOnScreen) {
    setLoadErrorOnScreen(shownLoadError !== null);
    if (shownLoadError !== null) {
      setLoadStatus('');
    }
  }
  // Error Loading Data on screen, in place of the Section or of the Welcome, as the returns below decide
  const errorScreenShown = !launch.loading && !welcomeShown && shownLoadError !== null;
  // When Error Loading Data takes the place of a screen while a control of it has the keyboard (the
  // Welcome's exit with Packs, a Category deleted, Review in Analytics' Tidy up whose review filter's
  // pill took it, then a read of the Library that fails), that control leaves with the screen: Try again
  // takes the keyboard, so it is not left on the document (My-Prompt-Manager-648m,
  // My-Prompt-Manager-xhtx). When no control has it as the screen changes, as at a plain opening, nothing
  // moves: it stays where a normal opening leaves it, on no element. Read while rendering the change of
  // screen, before its commit removes that control; set while rendering, as the status above
  const [errorScreenOn, setErrorScreenOn] = useState(false);
  const [tryAgainTakesKeyboard, setTryAgainTakesKeyboard] = useState(false);
  if (errorScreenShown !== errorScreenOn) {
    setErrorScreenOn(errorScreenShown);
    setTryAgainTakesKeyboard(errorScreenShown && keyboardOnAnElement());
  }
  // In the commit that shows the screen, as the Section's own landings, so the keyboard is never on the
  // document in between
  const tryAgainRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (tryAgainTakesKeyboard && !keyboardOnAnElement()) {
      tryAgainRef.current?.focus();
    }
  }, [tryAgainTakesKeyboard]);
  // The keyboard of an Undo pressed over Error Loading Data or over the editor, in the commit that
  // removes Undo, as the Sections take it for one pressed on them (My-Prompt-Manager-zqfe). Try again
  // takes it and leaves the landing waiting: the read the Undo starts takes the screen away, and the
  // Section that comes back takes it then; Try again pressed ends it, for its own. The editor gives it
  // to its control that had it before Undo, else to its first field, and the landing is done. Escape on
  // Undo lands the same way, and ends there, Try again's too (My-Prompt-Manager-3k82). Read at every
  // commit while one waits
  const editorSheetRef = useRef<HTMLDivElement | null>(null);
  // The editor's control that had the keyboard last, noted as each one takes it
  const editorFocusRef = useRef<HTMLElement | null>(null);
  const watchEditorFocus = useCallback((sheet: HTMLDivElement | null) => {
    editorSheetRef.current = sheet;
    if (sheet === null) { return; }
    // The Notification's Undo, in the editor's room under its bar, is not one of its controls: it leaves
    // with its Notification, and the keyboard goes back to the control it came from
    const note = (event: FocusEvent): void => {
      if (event.target instanceof Element && event.target.closest(NOTIFICATION_SLOT) !== null) { return; }
      editorFocusRef.current = event.target instanceof HTMLElement ? event.target : null;
    };
    sheet.addEventListener('focusin', note);
    return () => {
      sheet.removeEventListener('focusin', note);
      editorSheetRef.current = null;
      editorFocusRef.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    if (undoLanding === null && !escapeLanding) { return; }
    if (errorScreenShown) {
      if (!keyboardOnAnElement()) { tryAgainRef.current?.focus(); }
      if (escapeLanding) { setEscapeLanding(false); }
      return;
    }
    if (editor === null) { return; }
    const sheet = editorSheetRef.current;
    const held = editorFocusRef.current;
    if (!keyboardOnAnElement()) {
      (held !== null && sheet?.contains(held) ? held : sheet?.querySelector<HTMLElement>(EDITOR_FIELDS))?.focus();
    }
    setUndoLanding(null);
    setEscapeLanding(false);
  });
  // On a Section, when no editor covers it
  const undoLandsOnSection = undoLanding !== null && editor === null;
  const escapeLandsOnSection = escapeLanding && editor === null;
  // The Library and the tab of Analytics or Settings take either the same way
  const landsOnSection = undoLandsOnSection || escapeLandsOnSection;
  // The press an outcome belongs to: reads left pending past the bound, then overtaken by another
  // press, say nothing when they settle
  const retryAttempt = useRef(0);
  const retryBound = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A failure shows no sooner than RETRY_FAILURE_HOLD_MS after the press, so its busy state is seen
  const retryHold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    clearTimeout(retryBound.current);
    clearTimeout(retryHold.current);
  }, []);
  // The Section back after Error Loading Data, other than the Library: its tab takes the keyboard
  const [focusSectionTab, setFocusSectionTab] = useState(false);
  const handleSectionTabFocused = useCallback(() => {
    setFocusSectionTab(false);
    // The one the editor asked of Analytics as it closed on Error Loading Data (My-Prompt-Manager-s4jk)
    setFocusAnalytics(null);
    setUndoLanding(null);
    setEscapeLanding(false);
  }, []);

  // Try again on Error Loading Data: the Prompts and the Categories read again. Once both have ended,
  // the Section comes back if both worked, else the screen with the new error, its Try again still
  // with the keyboard. Nothing else is redone: after the Welcome's Packs, the add has resolved and the
  // Welcome is finished (My-Prompt-Manager-ojz.22). The Try again pressed leaves with the screen, so
  // the keyboard is asked where it goes, never left on the document (My-Prompt-Manager-ou48): in the
  // Library, which a normal opening leaves with the keyboard on no control, its active Library filter
  // (All, as at every opening), or with no Prompt the main action of its empty state, the place the
  // Library gives the keyboard when the control that had it leaves; the first Prompt's Copy instead
  // when the Welcome's exit asked for it and the Library has not shown since; another Section, its tab.
  // A press while it reads does nothing. Past RETRY_READ_BOUND_MS the button can be pressed again,
  // over the error shown, while the reads still pending go on (My-Prompt-Manager-p4y9). Reads that fail
  // again before RETRY_FAILURE_HOLD_MS has passed since the press show their failure then, the button
  // busy and a press doing nothing until it does; reads that work show the Section at once
  const retryLoad = useCallback(() => {
    // The error the press tries past: the read's own, or the one still shown once the bound has passed
    const past = loadError ?? retryError;
    if (retrying.current || past === null) {
      return;
    }
    retrying.current = true;
    const attempt = retryAttempt.current + 1;
    retryAttempt.current = attempt;
    setRetryError(past);
    setRetryBusy(true);
    setLoadStatus('');
    // Try again's own landing takes the place of an Undo's that waited on it
    setUndoLanding(null);
    if (currentView !== 'library') {
      setFocusSectionTab(true);
    } else if (!focusFirstPrompt) {
      setFocusLibraryFilter(true);
    }
    clearTimeout(retryBound.current);
    retryBound.current = setTimeout(() => {
      retrying.current = false;
      setRetryBusy(false);
      setLoadStatus(LOAD_STATUS.stillReading);
    }, RETRY_READ_BOUND_MS);
    const settle = (status: string): void => {
      retrying.current = false;
      setRetryBusy(false);
      setRetryError(null);
      setLoadStatus(status);
    };
    // The failure waits for the hold, whichever of the two ends last shows it
    let holding = true;
    let failedAgain = false;
    clearTimeout(retryHold.current);
    retryHold.current = setTimeout(() => {
      holding = false;
      if (failedAgain) {
        settle(LOAD_STATUS.failedAgain);
      }
    }, RETRY_FAILURE_HOLD_MS);
    void Promise.all([refreshPrompts(), refreshCategories()]).then((reads) => {
      if (attempt !== retryAttempt.current) {
        return;
      }
      clearTimeout(retryBound.current);
      if (reads.every(Boolean)) {
        clearTimeout(retryHold.current);
        settle(LOAD_STATUS.back);
      } else if (holding) {
        failedAgain = true;
      } else {
        settle(LOAD_STATUS.failedAgain);
      }
    });
  }, [loadError, retryError, currentView, focusFirstPrompt, refreshPrompts, refreshCategories]);

  // Until the opening knows what it shows, only the background: the Library never flashes before the Welcome
  if (launch.loading) {
    return (
      <ThemeProvider>
        <div data-testid="launch-deciding" className="h-full w-full bg-app" />
      </ThemeProvider>
    );
  }

  // The Welcome fills the popup or side panel, without the tab bar: nothing of the Library is rendered
  // behind it. Its Notification shows in it: a refused add of the Packs keeps the Welcome on screen.
  // That one is read whole (wrapped where the room is short) and takes room under the header, so it
  // covers neither the brand, the close button nor the step's title, at 320px wide too
  // (My-Prompt-Manager-5lf); it belongs to the last step, so a step change hides it
  // (My-Prompt-Manager-ojz.20), and so does a Pack toggled; neither happens while the add runs
  if (launch.screen.kind === 'welcome') {
    return (
      <ThemeProvider>
        <WelcomeHost
          step={launch.screen.step}
          packs={launch.screen.packs}
          saveStep={launch.saveStep}
          finishWelcome={launch.finishWelcome}
          onFinish={leaveWelcome}
          onStepChange={hideAddFailure}
          onPacksChange={hideAddFailure}
          packsLocked={addingPacks}
          notification={<ToastContainer toast={toast} onDismiss={hideToast} onPause={pauseToast} onResume={resumeToast} wrap inFlow />}
          context={context}
        />
      </ThemeProvider>
    );
  }

  // Error Loading Data: Try again is the way on, so no one is left on a screen with nothing to do but
  // close it, nor on a Library that lacks its Categories and says nothing (CR26 of PR #607)
  // The role=status of Try again, second in the error screen and second in the Section's tree, right
  // after the screen's own element, so React keeps the one element from one to the other and a screen
  // reader hears it (My-Prompt-Manager-p4y9). Never first: the app stays the root's first element, and
  // the status's sr-only box (1px, margin -1px) sits at -1px where it would be measured for the app
  const loadStatusRegion = (
    <p role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="load-status">{loadStatus}</p>
  );

  if (shownLoadError) {
    return (
      <ThemeProvider>
        <div className="h-full w-full p-4 bg-app flex items-center justify-center">
          <div className="text-center">
            {/* Read out as the screen shows (My-Prompt-Manager-0izf): an alert, as a role=status that enters the
                page with its text may not be. Once Try again is pressed, the role=status alone says how it went:
                no alert then, or a read that fails with another message would be read out twice */}
            <div role={retryBusy || loadStatus !== '' ? undefined : 'alert'}>
              <h2 className="text-xl font-semibold text-danger mb-2">Error Loading Data</h2>
              <p className="text-secondary">{shownLoadError.message}</p>
            </div>
            {/* The Primary Button of docs/DESIGN_GUIDELINES.md, with its Loading State while it reads.
                Busy, it keeps its fill, label and focus ring at full strength: opacity-50 would take the
                ring to 2.39:1 in light and 1.83:1 in dark, under the 3:1 of a focus indicator */}
            <button
              ref={tryAgainRef}
              type="button"
              onClick={retryLoad}
              onKeyDown={ignoreRepeatedEnter}
              aria-disabled={retryBusy ? true : undefined}
              className="mt-5 px-6 py-3 text-sm font-semibold text-on-accent bg-accent hover:bg-accent-hover rounded-xl transition-all duration-200 shadow-lg hover:shadow-xl focus-primary aria-disabled:cursor-wait aria-disabled:hover:bg-accent aria-disabled:hover:shadow-lg"
            >
              {retryBusy ? (
                <span className="flex items-center justify-center space-x-2">
                  <span aria-hidden="true" className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
                  <span>Trying again...</span>
                </span>
              ) : 'Try again'}
            </button>
          </div>
        </div>
        {loadStatusRegion}
        {/* A Notification stays: the Undo of a deletion whose Prompts could not be read again is in it.
            The screen has no close button, so the pill stays centered in the side panel too */}
        <ToastContainer toast={toast} onDismiss={hideToast} onPause={pauseToast} onResume={resumeToast} onEscapeWithKeyboard={handleEscapeWithKeyboard} centered />
      </ThemeProvider>
    );
  }

  // A Notification lies over no control (DESIGN_GUIDELINES.md, Notification). Over a Section it floats at
  // the top, over its header's title, clear of the side panel's close button. The editor's bar has a
  // control at each end and its heading between, which a floating pill covered at 320px (Cancel, the
  // heading, Save: My-Prompt-Manager-apyz), so while the editor is open the Notification takes the room
  // the editor makes under its bar, and its form gives way. Not once the editor is leaving (its sheet is
  // inert then), nor under the storage warning, which the Notification shows above wherever it is
  const notificationInEditor = editor !== null && storageRefusal === null;
  const notificationPill = (inFlow: boolean) => (
    <ToastContainer toast={toast} onDismiss={hideToast} onPause={pauseToast} onResume={resumeToast} onEscapeWithKeyboard={handleEscapeWithKeyboard} inFlow={inFlow} />
  );
  // A Section whose header's band cannot hold a floating pill clear of its controls makes room for it
  // under its header, as the editor does under its bar, and its content gives way (My-Prompt-Manager-dmoc):
  // the Analytics tab in the side panel, whose header holds Full Dashboard beside the close button, and
  // every Section under 360px, where the Notification, laid out whole, grows past the header's band onto
  // the controls below it (the search field, Settings' radios and sort select scrolled under it). Not
  // while something the Notification shows above is open over the Section: a Category sheet, which puts
  // Categories out of reach, What's new, the storage warning; there it floats, as over every other
  // Section. Nor while the editor is open, which has its own room; as it leaves, the Notification is in
  // the Section's room already (the one a save shows as the editor closes), seen as the sheet goes down,
  // so it comes in once. Each Section is given `undefined` where it makes no room, and null while its
  // room waits empty
  const sectionMakesRoom = narrow || (context === 'sidepanel' && currentView === 'analytics');
  const notificationInSection = sectionMakesRoom && editor === null && storageRefusal === null && !categorySheetOpen && launch.screen.kind !== 'whats-new';
  const sectionNotification = sectionMakesRoom ? (notificationInSection ? notificationPill(true) : null) : undefined;

  return (
    <ThemeProvider>
      <div className={`h-full w-full bg-app section-scroll-scope relative flex flex-col ${context === 'sidepanel' ? 'sidepanel' : ''}`}>
      {/* The Section and the tab bar wait, out of reach, while the editor is open above them; they
          recede a little as it rises and come back as it leaves */}
      <div
        data-testid="editor-beneath"
        className={cn(
          // Clips the 26px of a Section sliding in from the side, which would make the popup scroll
          // sideways; clip, unlike a transform, leaves the fixed dialogs inside it on the viewport
          'flex flex-1 min-h-0 flex-col origin-top overflow-x-clip',
          editorSheet.shown && (editorSheet.exiting ? 'animate-recede-out' : 'animate-recede-in')
        )}
        inert={editor !== null}
      >
      {/* Keyed by the Section, so that every arrival plays its slide */}
      <div
        ref={sectionContentRef}
        key={currentView}
        data-testid="section"
        className={cn(
          'flex-1 min-h-0',
          // Each name written whole: Tailwind writes a class's rule only when it finds its name in src/ (src/popup.css)
          sectionMotion === 'forward' && 'animate-section-forward',
          sectionMotion === 'back' && 'animate-section-back'
        )}
      >
      {currentView === 'library' && (
        <LibraryView
          prompts={shownPrompts}
          categories={categories}
          searchWithDebounce={searchWithDebounce}
          libraryFilter={libraryFilter}
          onAddNew={handleAddNew}
          onImportBackup={handleImportBackup}
          onCreateFromSearch={handleCreateFromSearch}
          focusSearch={focusSearch}
          onSearchFocused={handleSearchFocused}
          onEditPrompt={handleEditPrompt}
          onTogglePin={handleTogglePin}
          onCopyPrompt={(prompt: Prompt) => { void handleCopyPrompt(prompt); }}
          showToast={showToast}
          onLibraryFilterChange={setLibraryFilter}
          focusLibraryFilter={focusLibraryFilter || landsOnSection}
          onLibraryFilterFocused={handleLibraryFilterFocused}
          focusFirstPrompt={focusFirstPrompt}
          onFirstPromptFocused={handleFirstPromptFocused}
          loading={loading}
          context={context}
          notification={sectionNotification}
        />
      )}

      {currentView === 'categories' && (
        <CategoryManager
          categories={categories}
          prompts={prompts}
          onCreateCategory={handleCreateCategory}
          onUpdateCategory={handleUpdateCategory}
          onDeleteCategory={handleDeleteCategory}
          // No Undo without Notifications: confirm while they are off, or not known to be on yet
          confirmDelete={!settings.enabled || !settingsLoaded}
          onSheetOpenChange={setCategorySheetOpen}
          restoringId={undoLandsOnSection ? undoLanding : null}
          onRestoreLanded={handleUndoLanded}
          focusList={escapeLandsOnSection}
          onListFocused={handleEscapeLanded}
          context={context}
          notification={sectionNotification}
        />
      )}

      {currentView === 'settings' && (
        <SettingsView
          context={context}
          showToast={showToast}
          toastSettings={settings}
          onToastSettingsChange={updateSettings}
          onStorageRefused={handleImportRefused}
          focusImport={focusImport}
          onImportFocused={handleImportFocused}
          notification={sectionNotification}
        />
      )}

      {currentView === 'analytics' && (
        <AnalyticsTab
          onExpandDashboard={handleExpandDashboard}
          context={context}
          prompts={shownPrompts}
          onEditPrompt={handleEditPrompt}
          onReviewPrompts={handleReviewPrompts}
          onGoToLibrary={handleGoToLibrary}
          onAddNew={handleAddNew}
          takeFocus={focusAnalytics}
          onFocusTaken={handleAnalyticsFocused}
          notification={sectionNotification}
        />
      )}
      </div>

      <TabBar
        activeSection={currentView}
        onSelect={handleSelectSection}
        inert={categorySheetOpen}
        focusActive={focusSectionTab || (landsOnSection && (currentView === 'analytics' || currentView === 'settings'))}
        onFocusActiveDone={handleSectionTabFocused}
      />
      </div>

      {editorSheet.shown && (
        <div
          data-testid="editor-scrim"
          aria-hidden="true"
          className={cn('absolute inset-0 z-20 bg-backdrop backdrop-blur-sm pointer-events-none', editorSheet.exiting ? 'animate-scrim-out' : 'animate-scrim-in')}
        />
      )}

      {editorSheet.shown && (
        <div
          ref={watchEditorFocus}
          data-testid="editor-sheet"
          inert={editorSheet.exiting}
          // Its own scroll scope: the editor's header line follows the editor's scrolling, not the Section's
          className={cn('absolute inset-0 z-30 bg-card section-scroll-scope', editorSheet.exiting ? 'animate-sheet-out' : 'animate-sheet-in')}
        >
          <PromptEditor
            key={editorKey}
            prompt={editedPrompt}
            initialTitle={editorSheet.shown.mode === 'add' ? editorSheet.shown.title : undefined}
            initialCategory={editorSheet.shown.mode === 'add' ? editorSheet.shown.category : undefined}
            categories={categories}
            library={prompts}
            onSubmit={handleFormSubmit}
            onClose={handleEditorClose}
            onDelete={editorSheet.shown.mode === 'edit' ? handleDeleteFromEdit : undefined}
            onCreateCategory={handleCreateCategoryFromEditor}
            notification={notificationInEditor ? notificationPill(true) : null}
          />
        </div>
      )}

      {storageRefusal !== null && (
        <StorageWarning reason={storageRefusal} onClose={handleCloseStorageWarning} />
      )}

      {/* What's new, over the Library at the opening that follows an update, as the launch decided;
          never over the element picker's Settings, where the launch decides nothing */}
      <WhatsNewHost
        notes={launch.screen.kind === 'whats-new' ? launch.screen.notes : null}
        onClose={launch.closeWhatsNew}
        onOpen={handleWhatsNewOpen}
      />

      {!notificationInEditor && !notificationInSection && notificationPill(false)}
      </div>
      {loadStatusRegion}
    </ThemeProvider>
  );
};

export default App;
