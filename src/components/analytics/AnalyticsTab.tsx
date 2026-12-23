import { type FC, type ReactNode, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { type BusyResult, useBusyButton } from '../../hooks/useBusyButton';
import { useDuplicateGroups } from '../../hooks/useDuplicateGroups';
import { useModalFocus } from '../../hooks/useModalFocus';
import { useUsageStats } from '../../hooks/useUsageStats';
import {
  countDuplicatePairs,
  countNeverUsed,
  duplicateReviewGroups,
  rankByUses,
  topCategory,
  topPlatform,
  weekdayUsage,
  withLatestUsage
} from '../../services/usageInsights';
import { FILL_EDGE_FORCED_COLORS } from '../../theme/forcedColors';
import type { LibraryFilter, Prompt } from '../../types';
import { formatPlatformName } from '../../utils';
import { isLibraryEmpty, isStatsEmpty } from '../../utils/emptyStates';
import { keyboardOnAnElement } from '../../utils/keyboard';
import { TrashIcon } from '../icons/UIIcons';
import SectionHeader from '../SectionHeader';
import ViewHeader from '../ViewHeader';

import { MOST_USED_ROWS } from './constants';
import MostUsedCard from './MostUsedCard';
import StatCard from './StatCard';
import StatsEmpty from './StatsEmpty';
import StatsHero from './StatsHero';
import TidyUpCard from './TidyUpCard';

/**
 * Where App asks Analytics to put the keyboard (`takeFocus`): `mostUsed`, the first Most used row left, or the
 * content when none is, as the Prompt opened from Most used has gone; `content`, the content itself, whatever closes
 * the editor, Delete prompt included, when it was opened on an id another Prompt bore too: a read while it was open
 * or as it closes, or the deletion of the later Prompt under that id, can give the row that opened it to another
 * Prompt
 */
export type AnalyticsLanding = 'mostUsed' | 'content';

export interface AnalyticsTabProps {
  /** Callback when user wants to expand to full dashboard */
  onExpandDashboard?: () => void;
  /** Current context (popup or sidepanel) */
  context?: 'popup' | 'sidepanel';
  /** The Library's Prompts, kept current by the app; the ones loaded with the history otherwise */
  prompts?: Prompt[];
  /** Opens a Prompt of Most used in the editor */
  onEditPrompt?: (prompt: Prompt) => void;
  /** Opens the Library on the Prompts Tidy up offers to review */
  onReviewPrompts?: (filter: LibraryFilter) => void;
  /** Goes to the Library, from the empty state */
  onGoToLibrary?: () => void;
  /** Opens the editor on a new Prompt, from the empty state of an empty Library */
  onAddNew?: () => void;
  /** Take the keyboard where the landing says (AnalyticsLanding), then call onFocusTaken */
  takeFocus?: AnalyticsLanding | null;
  onFocusTaken?: () => void;
  /**
   * The Notification in the room the Section makes for it under its header, or null while it has none:
   * App gives it in the side panel, where the header holds Full Dashboard beside the close button
   * (SectionHeader's `notification`, My-Prompt-Manager-dmoc). Left out, it floats
   */
  notification?: ReactNode;
}

const AnalyticsTab: FC<AnalyticsTabProps> = ({
  onExpandDashboard,
  context = 'sidepanel',
  prompts: livePrompts,
  onEditPrompt,
  onReviewPrompts,
  onGoToLibrary,
  onAddNew,
  takeFocus = null,
  onFocusTaken,
  notification
}) => {
  const { stats, history, prompts: loadedPrompts, loading, error, clearHistory } = useUsageStats();
  // The app's Prompts, with the usage stored since (Insertions on a Platform while it was open)
  const prompts = useMemo(
    () => (livePrompts ? withLatestUsage(livePrompts, loadedPrompts) : loadedPrompts),
    [livePrompts, loadedPrompts]
  );
  const duplicateGroups = useDuplicateGroups(loading ? null : prompts);

  const weekdays = useMemo(() => weekdayUsage(history), [history]);
  const platform = useMemo(() => topPlatform(history), [history]);
  const category = useMemo(() => topCategory(history, prompts), [history, prompts]);
  const allRanked = useMemo(() => rankByUses(history, prompts, Number.POSITIVE_INFINITY), [history, prompts]);
  const ranked = allRanked.slice(0, MOST_USED_ROWS);
  // A row opens the Library's own Prompt, not its copy with the latest usage (withLatestUsage, one for each, in their
  // order): App finds by the object which of two Prompts that share an id it is (promptIdAsRead, My-Prompt-Manager-4vkx)
  const openPrompt = (prompt: Prompt): void => { onEditPrompt?.(livePrompts?.[prompts.indexOf(prompt)] ?? prompt); };
  const usedCount = allRanked.length;
  const neverUsed = useMemo(() => countNeverUsed(prompts), [prompts]);

  // The first Most used row left gets the keyboard, or the content when none is; the content alone when the editor
  // was opened on an id another Prompt bore too, as that row can open another Prompt since, or once the read that
  // follows lands (AnalyticsLanding). In the commit that asks for it, the one that closes the editor, so the
  // keyboard is never on the document in between (My-Prompt-Manager-dfai)
  const mainRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (takeFocus === null || loading) { return; }
    const main = mainRef.current;
    const row = takeFocus === 'mostUsed' ? main?.querySelector<HTMLElement>('section[aria-labelledby="most-used-title"] li button') : null;
    (row ?? main)?.focus();
    onFocusTaken?.();
  }, [takeFocus, loading, onFocusTaken]);

  // The uses that leave the 30 days as the local day changes in a side panel left open (useUsageStats) can take the
  // control with the keyboard with them: a Most used row, or, the last use gone, Clear history, View all or Full
  // Dashboard. The content takes it in the commit that removes that control, never left on the document (When the
  // control with the keyboard leaves, My-Prompt-Manager-tysr). Read while rendering, before that commit; from a
  // control of the Section only: the Clear history dialog, on the body, hands it on as it closes (below)
  const sectionId = useId();
  const keyboardInSection = document.getElementById(sectionId)?.contains(document.activeElement) ?? false;
  useLayoutEffect(() => {
    if (keyboardInSection && !keyboardOnAnElement()) {
      mainRef.current?.focus();
    }
  });
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  // Clear History keeps the keyboard while the history is cleared (Loading State, My-Prompt-Manager-bvm1):
  // busy from the press, a press meanwhile doing nothing
  const { busy: isClearing, run: runClear } = useBusyButton();
  const clearDialogRef = useRef<HTMLDivElement>(null);
  const clearCancelRef = useRef<HTMLButtonElement>(null);
  // Cancel, Escape and the backdrop wait with it: closing would look like cancelling the clear
  const closeClearConfirm = useCallback(() => {
    if (!isClearing) {setShowClearConfirm(false);}
  }, [isClearing]);
  useModalFocus({
    isOpen: showClearConfirm,
    onClose: closeClearConfirm,
    containerRef: clearDialogRef,
    initialFocusRef: clearCancelRef
  });

  // The dialog closes, and useModalFocus gives the keyboard back to the Clear history that opened it, on Cancel,
  // Escape and a click of the backdrop. When that button has gone, the content takes it, in the commit that closes
  // the dialog, from the dialog or from no element (a click of the backdrop), never left on the document. It goes
  // with the history as a clear ends, done, or failed, the error screen having no control (My-Prompt-Manager-dwg7);
  // and under the open dialog with the last use that leaves the 30 days, whatever closes the dialog then, and
  // another Clear history shown by a use counted since is not that one (My-Prompt-Manager-tysr)
  const clearOpenerRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const opener = clearOpenerRef.current;
    if (showClearConfirm || opener === null) { return; }
    clearOpenerRef.current = null;
    if (!opener.isConnected && !keyboardOnAnElement()) {
      mainRef.current?.focus();
    }
  }, [showClearConfirm]);

  const handleClearHistory = (): Promise<void> =>
    runClear(async (): Promise<BusyResult> => {
      try {
        await clearHistory();
      } catch {
        // The hook shows the error: the tab says so at once, with no hold, in place of the data and the dialog, which
        // closes too, or it would come back, idle, once a later read clears the error
      }
      setShowClearConfirm(false);
      return undefined;
    });

  // The side panel's close button, at the top right of the Section header, as every Section has it
  const closeButton = context === 'sidepanel' && (
    <ViewHeader.CloseButton onClick={() => { window.close(); }} context="sidepanel" />
  );

  const hasData = !error && !isStatsEmpty(history);

  return (
    <div id={sectionId} className="h-full flex flex-col bg-app relative">
      {/* Section header: the period counted is the Eyebrow. In the side panel, Full Dashboard goes under
          the title when the row has no room for both (320px), the close button staying at the top right;
          the Notification takes a room under the header there, as a floating pill would cover Full
          Dashboard (My-Prompt-Manager-dmoc). Full Dashboard is named by the words it shows, no aria-label,
          so a voice command saying them reaches it (WCAG 2.5.3, My-Prompt-Manager-tgbm). It stays with an
          error, but Full Dashboard, as there is nothing to expand to */}
      <SectionHeader
        title="Analytics"
        eyebrow="Last 30 days"
        action={context === 'sidepanel' && hasData && onExpandDashboard && (
          <button
            onClick={onExpandDashboard}
            className="h-9 px-4 text-sm font-bold text-on-accent bg-accent hover:bg-accent-hover rounded-full shadow-sm transition-colors focus-primary"
          >
            Full Dashboard
          </button>
        )}
        notification={notification}
      >
        {closeButton}
      </SectionHeader>

      {/* Content (Atelier 1C): the hero, Top platform and Top category, Most used, Tidy up; with no
          Insertion in the period, their ghosts and Tidy up; with an error, the error alone. It takes the keyboard
          where no Most used row can (takeFocus), and as the Clear history dialog closes on the clear's end, out
          of the Tab order, its ring drawn inside it as for the import preview's content, since its edges are the
          Section's. One element whether it shows an error or the data, so the keyboard on it stays as a read
          clears the error (My-Prompt-Manager-dwg7) */}
      <main
        ref={mainRef}
        tabIndex={-1}
        aria-label="Analytics"
        className={`${error ? 'flex-1 min-h-0 flex flex-col items-center justify-center p-6' : 'flex-1 overflow-auto custom-scrollbar px-4 pb-[18px]'} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent`}
        data-scroll-container
      >
        {error ? (
          <div className="flex flex-col items-center" role="alert">
            <div className="w-16 h-16 bg-danger-subtle text-danger rounded-full flex items-center justify-center mb-4">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <h3 className="text-lg font-semibold text-primary mb-2">Unable to load analytics</h3>
            <p className="text-sm text-secondary text-center">{error.message}</p>
          </div>
        ) : loading && !stats ? (
          <div className={`mt-3.5 h-[220px] rounded-hero bg-muted animate-pulse ${FILL_EDGE_FORCED_COLORS}`} role="status" aria-label="Loading analytics" />
        ) : (
          <>
            {hasData ? (
              <>
                <StatsHero total={history.length} weekdays={weekdays} />

                <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                  <StatCard label="Top platform" name={platform ? formatPlatformName(platform.platform) : '-'} count={platform?.count ?? 0} delayIndex={0} />
                  <StatCard label="Top category" name={category?.name ?? '-'} count={category?.count ?? 0} delayIndex={1} />
                </div>
              </>
            ) : (
              // No Insertion in the period: the page keeps its shape, as ghosts. Tidy up stays below,
              // since it counts Prompts, not Insertions
              <StatsEmpty
                days={weekdays.map(weekday => weekday.day)}
                libraryEmpty={isLibraryEmpty(prompts)}
                onGoToLibrary={onGoToLibrary}
                onWriteFirstPrompt={onAddNew}
              />
            )}

            {ranked.length > 0 && (
              <MostUsedCard
                ranked={ranked}
                usedCount={usedCount}
                onOpenPrompt={openPrompt}
                onViewAll={onExpandDashboard}
              />
            )}

            <TidyUpCard
              neverUsed={neverUsed}
              duplicatePairs={duplicateGroups ? countDuplicatePairs(duplicateGroups) : null}
              onReviewNeverUsed={() => { onReviewPrompts?.({ kind: 'neverUsed' }); }}
              onReviewDuplicates={() => {
                if (duplicateGroups) {
                  onReviewPrompts?.({ kind: 'duplicates', groups: duplicateReviewGroups(duplicateGroups) });
                }
              }}
            />

            {hasData && (
              <div className="mt-3 text-center">
                <button
                  type="button"
                  onClick={event => {
                    clearOpenerRef.current = event.currentTarget;
                    setShowClearConfirm(true);
                  }}
                  className="text-[12.5px] font-semibold text-tertiary hover:text-danger px-2 py-1 rounded-md transition-colors focus-danger"
                >
                  Clear history
                </button>
              </div>
            )}
          </>
        )}
      </main>

      {/* Clear History Confirmation Modal: on the body, like the other dialogs, out of reach of the
          Section's slide and fade; never over the error */}
      {showClearConfirm && !error && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop backdrop-blur-sm"
          role="presentation"
        >
          {/* Backdrop: closes the dialog on a click, but while the history is cleared */}
          <div
            className={`absolute inset-0 ${isClearing ? 'cursor-wait' : ''}`}
            onClick={closeClearConfirm}
            aria-hidden="true"
            data-testid="modal-backdrop"
          />
          {/* The panel carries the border of the other dialogs, ConfirmDialog's and StorageWarning's
              (Modal Container, My-Prompt-Manager-dwg7). In forced colors it keeps its edge (My-Prompt-Manager-bvm1),
              with the focus on itself too, from a click on its text: there forced-colors:focus:outline-solid
              undoes its focus:outline-none */}
          <div
            ref={clearDialogRef}
            tabIndex={-1}
            className={`relative z-10 bg-card border border-default rounded-xl p-6 max-w-sm mx-4 shadow-2xl focus:outline-none ${FILL_EDGE_FORCED_COLORS} forced-colors:focus:outline-solid`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-history-title"
          >
            <div className="flex items-center gap-3 mb-4">
              <div data-testid="clear-history-icon" className="w-10 h-10 bg-danger-subtle text-danger rounded-full flex items-center justify-center shrink-0">
                <TrashIcon className="w-5 h-5" />
              </div>
              <h3 id="clear-history-title" className="text-lg font-bold text-primary">
                Clear Usage History?
              </h3>
            </div>
            <p className="text-sm text-secondary mb-6">
              This will permanently delete all your usage analytics data. This action cannot be undone.
            </p>
            {/* While the history is cleared, both keep the keyboard at full strength, aria-disabled and never
                disabled, with the busy cursor and no hover change (Loading State); Clear History shows the
                spinner and its busy name, Cancel waits with it. Its busy name reaches 8px a side into its
                padding: a wider one would widen it, and narrow Cancel, at 320 px */}
            <div className="flex gap-3">
              <button
                ref={clearCancelRef}
                type="button"
                onClick={closeClearConfirm}
                aria-disabled={isClearing ? true : undefined}
                className={`flex-1 px-4 py-2 text-sm font-semibold text-secondary bg-card border border-strong rounded-xl transition-colors focus-secondary ${isClearing ? 'cursor-wait' : 'hover:bg-muted'}`}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => { void handleClearHistory(); }}
                aria-disabled={isClearing ? true : undefined}
                className={`flex-1 px-4 py-2 text-sm font-semibold text-on-accent bg-danger rounded-xl shadow-sm transition-colors focus-danger ${isClearing ? 'cursor-wait' : 'hover:bg-danger-hover'}`}
              >
                {isClearing ? (
                  <span className="-mx-2 flex items-center justify-center gap-2">
                    <span aria-hidden="true" className="size-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
                    Clearing...
                  </span>
                ) : 'Clear History'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default AnalyticsTab;
