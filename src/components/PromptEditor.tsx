import type { FC } from 'react';
import { useActionState, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { formatCharacterCount } from '../constants/validation';
import { type BusyResult, useBusyButton } from '../hooks/useBusyButton';
import { useLookalike } from '../hooks/useLookalike';
import { PROMPT_LIMITS } from '../services/promptAdmission';
import { MOTION, motionDuration } from '../theme/motion';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../types';
import type { PromptEditorProps } from '../types/components';
import { type FieldErrors, Logger, toError, validatePromptFields } from '../utils';
import { cn } from '../utils/cn';
import { ignoreHeldEnter, ignoreHeldEscape, keyboardOnAnElement } from '../utils/keyboard';
import { extractVariables } from '../utils/promptVariables';

import ConfirmDialog from './ConfirmDialog';
import CategoryChips from './editor/CategoryChips';
import LookalikeCallout from './editor/LookalikeCallout';
import { useShareCodeImport } from './editor/useShareCodeImport';
import VariableTextarea from './editor/VariableTextarea';
import NotificationSlot, { NOTIFICATION_SLOT } from './NotificationSlot';

type EditorMode = 'write' | 'import';

/** Why a save was refused, and which refusal in a row it is, the first being 1 */
interface Refusal {
  errors: FieldErrors;
  count: number;
}

/** No Library given: one array, so the Lookalike search is not restarted at each render */
const NO_PROMPTS: readonly Prompt[] = [];

// What the browser's fields hold of the text they are given: an input removes every line break, a textarea
// reads each one, \r\n and \r too, as \n
const asTitleField = (text: string): string => text.replace(/[\r\n]/g, '');
const asContentField = (text: string): string => text.replace(/\r\n?/g, '\n');

/** Share of a limit from which the counter shows the limit too */
const NEAR_LIMIT = 0.9;

const plural = (count: number, word: string): string =>
  `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;

/** "118 characters"; against the limit ("19,000/20,000 characters") once close to it */
const countLabel = (length: number, limit: number): string =>
  length >= limit * NEAR_LIMIT ? formatCharacterCount(length, limit) : plural(length, 'character');

const CheckIcon: FC = () => (
  <svg className="w-4 h-4 animate-pop-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

/**
 * The one editor for writing a new Prompt, opening a Share code, and editing a Prompt. One header
 * bar (Cancel, the heading, Save), the room of a Notification under it while one shows, then the
 * title, the Category chips, the text with its Variables highlighted, and the list of those Variables.
 * Cmd/Ctrl+S saves; Escape is Cancel, which asks before discarding changes.
 */
const PromptEditor: FC<PromptEditorProps> = ({
  prompt,
  initialTitle = '',
  initialCategory = DEFAULT_CATEGORY,
  categories,
  library = NO_PROMPTS,
  onSubmit,
  onClose,
  onDelete,
  onCreateCategory,
  notification
}) => {
  const isEdit = prompt !== undefined;
  const titleId = useId();
  const contentId = useId();
  const titleErrorId = useId();
  const contentErrorId = useId();
  const shareCodeId = useId();
  const shareCodeStatusId = useId();
  const saveRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const calloutRef = useRef<HTMLElement>(null);
  const calloutId = useId();
  const formId = useId();

  // The title takes the keyboard as the editor opens, while the sheet is still rising. It must not
  // scroll to the title: the sheet starts below the panel, and in the side panel (#root, overflow
  // hidden) that scroll would drag the whole app up at the first frame and cut the rise short
  useEffect(() => { titleRef.current?.focus({ preventScroll: true }); }, []);

  const [mode, setMode] = useState<EditorMode>('write');
  const openedTitle = prompt?.title ?? initialTitle;
  const openedContent = prompt?.content ?? '';
  // The text the fields hold, kept as their defaultValue: React 19 resets a form's uncontrolled
  // fields once its action completes, and the reset restores the defaultValue, so a refused save
  // keeps exactly what the user typed
  const [heldTitle, setHeldTitle] = useState(asTitleField(openedTitle));
  const [heldContent, setHeldContent] = useState(asContentField(openedContent));
  // The text Save writes for what a field holds: a field that holds what it showed as the editor opened was
  // not edited, and its text is the one stored, with the line breaks the field cannot hold (Verbatim,
  // ADR-001); an edited one is what its field holds. Everything here but the fields reads this text, so the
  // counters, the Lookalike and "Discard changes?" say what Save does (My-Prompt-Manager-9ss1)
  const titleToSave = (held: string): string => held === asTitleField(openedTitle) ? openedTitle : held;
  const contentToSave = (held: string): string => held === asContentField(openedContent) ? openedContent : held;
  const title = titleToSave(heldTitle);
  const content = contentToSave(heldContent);
  const [category, setCategory] = useState(prompt?.category ?? initialCategory);
  // A chip the user picked, or a Category they created here: the chip is theirs from then on, a read that
  // moves the Prompt edited to another Category leaves it as it is (below), and Save writes it. With none
  // picked, Save leaves the Category of a Prompt edited out of its write (My-Prompt-Manager-s4jk)
  const [categoryPicked, setCategoryPicked] = useState(false);
  const pickCategory = (name: string): void => {
    setCategoryPicked(true);
    setCategory(name);
  };
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState<'discard' | 'delete' | null>(null);
  // Keep both: no more "This looks familiar" until the editor closes
  const [keepBoth, setKeepBoth] = useState(false);
  // Keep both leaves with the callout it hides, and the Content takes the keyboard it had (below): the
  // repeats of an Enter held on it add no line break there (My-Prompt-Manager-3keq)
  const pressKeepBoth = () => {
    if (calloutRef.current?.contains(document.activeElement) === true) {
      ignoreHeldEnter();
    }
    setKeepBoth(true);
  };

  const [importCategory, setImportCategory] = useState(DEFAULT_CATEGORY);
  // A Share code naming a Category of the Library imports into it; otherwise into the default one
  const shareCode = useShareCodeImport((decoded) => {
    setImportCategory(categories.some(c => c.name === decoded.category) ? decoded.category : DEFAULT_CATEGORY);
  });

  // Save keeps the keyboard while the save runs: the Loading State of docs/DESIGN_GUIDELINES.md, a
  // failure held RETRY_FAILURE_HOLD_MS from the start of the write (useBusyButton): the press, or the
  // creation of the new Category the save waited for. As in the Category sheet
  const { run: runSave } = useBusyButton();

  // The outcome of the create a new-Category row runs, which a save started meanwhile waits for
  // (My-Prompt-Manager-i5wa), forgotten once known. Chips that leave first (the other mode, a Share code
  // cleared or no longer opening) tell null at once: the editor forgets it then, and their row will
  // choose no chip
  const rowCreate = useRef<Promise<Category | null> | null>(null);
  const noteCreate = (outcome: Promise<Category | null>) => {
    rowCreate.current = outcome;
    void outcome.then(() => {
      if (rowCreate.current === outcome) { rowCreate.current = null; }
    });
  };

  const isImport = mode === 'import';
  const hasChanges = isEdit
    ? title !== prompt.title || content !== prompt.content || category !== prompt.category
    : isImport
      ? shareCode.code !== ''
      // What the editor opened with (a title and a Category from the Library) is not a change
      : title !== initialTitle || content !== '' || category !== initialCategory;

  const [refusal, submitAction, isPending] = useActionState(
    async (previous: Refusal | null): Promise<Refusal | null> => {
      const refuse = (errors: FieldErrors): Refusal => {
        // An Enter still held is this refusal, not one more at each repeat, each read out again
        // (My-Prompt-Manager-tsvu). An Enter pressed afterwards, in the Content too, repeats as usual
        ignoreHeldEnter();
        return { errors, count: (previous?.count ?? 0) + 1 };
      };
      let data: { title: string; content: string; category: string };
      // An edit writes the Category only once the user picked it: otherwise the one storage holds is kept, which
      // may not be the chip's yet, as after an Undo whose read has not landed, or another window's rename
      // (My-Prompt-Manager-s4jk). A new Prompt has none stored
      let writesCategory = !isEdit || categoryPicked;

      if (isImport) {
        if (!shareCode.decoded || shareCode.error) {
          Logger.warn('Import refused: no Share code that can be opened', { component: 'PromptEditor', mode: 'import' });
          return refuse({ general: shareCode.error || 'Paste a valid Share code to import' });
        }
        data = { title: shareCode.decoded.title, content: shareCode.decoded.content, category: importCategory };
      } else {
        // The fields' own text, not the form's FormData, in which the browser writes each lone surrogate as
        // U+FFFD: an emoji split by a Hidden character, which Admission joins, came as two of them
        // (My-Prompt-Manager-imoy). Both fields are there whenever this runs; the text as typed otherwise
        data = {
          title: titleToSave(titleRef.current?.value ?? heldTitle),
          content: contentToSave(contentRef.current?.value ?? heldContent),
          category
        };
        const fieldErrors = validatePromptFields(data.title, data.content, {
          component: 'PromptEditor',
          ...(isEdit && { promptId: prompt.id, requireTitle: true })
        });
        if (Object.keys(fieldErrors).length > 0) {
          return refuse(fieldErrors);
        }
      }

      // A new Category the row was creating at the press: the save waits for it, then writes the chip
      // the chips chose as it was created, the Category created or the chip the user picked meanwhile
      // (My-Prompt-Manager-n0fr), so the chip chosen is always the Category written. Refused, the save
      // stops before any write, as a refusal does: the reason shows in the row, then the idle Save
      const running = rowCreate.current;
      if (running !== null) {
        const chosen = await running;
        if (chosen === null) {
          Logger.warn('Save stopped: the new Category it waited for was not created', { component: 'PromptEditor', mode: isEdit ? 'edit' : mode });
          return null;
        }
        data = { ...data, category: chosen.name };
        writesCategory = true;
      }

      if (isEdit && data.title === prompt.title && data.content === prompt.content && data.category === prompt.category) {
        Logger.warn('Form validation failed: No changes to save', { component: 'PromptEditor', promptId: prompt.id });
        return refuse({ general: 'No changes to save' });
      }

      const context = {
        component: 'PromptEditor',
        mode: isEdit ? 'edit' : mode,
        ...(writesCategory && { category: data.category }),
        ...(isEdit && { promptId: prompt.id })
      };
      // The hook's own busy state, set inside the action, would wait for the action's end to show:
      // isPending is the busy state shown. It lasts as long as runSave, a failure's hold included, and
      // the failure is the action's state, so it comes with the idle Save
      const outcome: { failure?: string } = {};
      await runSave(async (): Promise<BusyResult> => {
        try {
          await onSubmit(writesCategory ? data : { title: data.title, content: data.content });
          Logger.info('Prompt form submitted successfully', context);
          return undefined;
        } catch (err) {
          Logger.error('Failed to submit prompt form', toError(err), context);
          const failure = (err as Error).message || 'Failed to save prompt';
          return () => { outcome.failure = failure; };
        }
      });
      if (outcome.failure !== undefined) {
        return refuse({ general: outcome.failure });
      }

      // Save shows "Saved" for a moment, still locked, then the editor closes (effect below). The
      // pause is not awaited here: React would hold every later transition until the action ends
      setSaved(true);
      return null;
    },
    null
  );
  const errors = refusal?.errors;
  // The reasons under the Title and the Content are alerts, but not when Write a new prompt instead brings
  // them back with their fields: a screen reader read them out at the refusal (My-Prompt-Manager-tsvu)
  const [refusalLeft, setRefusalLeft] = useState<Refusal | null>(null);
  const fieldErrorRole = refusal === refusalLeft ? undefined : 'alert';

  // The latest onClose, so the pause below is not restarted by each render of the parent
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  useEffect(() => {
    if (!saved) { return; }
    const timer = setTimeout(() => { onCloseRef.current(); }, motionDuration(MOTION.savedPause));
    return () => { clearTimeout(timer); };
  }, [saved]);

  // While the save runs, then while Saved shows, every control waits: aria-disabled and never
  // disabled, the fields read-only, each keeping the keyboard at full strength with the busy cursor
  // and no hover or press change; a press or a key does nothing (Loading State, My-Prompt-Manager-9lfg)
  const locked = isPending || saved;
  // Save shows the spinner and "Saving…" until the save has ended, or its failure's hold has passed
  const saving = isPending && !saved;

  // The Category the Prompt edited is stored in, as the chip last followed it. A read that moves the Prompt
  // (the Undo of its deleted Category, landing while the editor is open) moves the chip with it unless the
  // user picked one: the chip shows where Save leaves the Prompt, and Save does not undo that Undo
  // (My-Prompt-Manager-nvfi). While the save runs and while Saved shows too: with no chip picked, a Save
  // pressed after Undo, before the restore's read lands, keeps the Category the restore stored, and the chip
  // goes to it with the Prompt as saved (My-Prompt-Manager-s4jk). A chip picked is the one the save writes
  const [followedCategory, setFollowedCategory] = useState(prompt?.category);
  if (prompt !== undefined && prompt.category !== followedCategory) {
    setFollowedCategory(prompt.category);
    if (!categoryPicked) {
      setCategory(prompt.category);
    }
  }

  // Nothing to point out once dismissed, while saving (the Library then holds this very Prompt) and
  // while a Share code is imported instead
  const found = useLookalike(content, library, prompt?.id);
  const lookalike = keepBoth || locked || isImport ? null : found;
  // "This looks familiar" can leave with the keyboard on Keep both: pressed, or with a read of the Library
  // that takes its Lookalike away (an Undo's, its landing having given Keep both the keyboard back, that
  // finds the Prompt pointed out deleted, or edited below 60% alike, in another window). The Content, the
  // field the callout is about, just before it in the Tab order, then takes the keyboard in the commit that
  // removes the callout, the caret where the user left it, so it is never on the document
  // (My-Prompt-Manager-3keq). Whether the callout has it is read while rendering, before the commit removes
  // anything, through its id as a ref is not read while rendering, as LibraryFilterBar reads its row. The
  // effect runs at every commit: it moves the keyboard only from a callout that had it to no element, so
  // a commit that keeps the callout (another Lookalike, a Notification in the room) leaves it on Keep
  // both, and with the keyboard on another control or on none, nothing moves
  const keyboardInCallout = document.getElementById(calloutId)?.contains(document.activeElement) ?? false;
  useLayoutEffect(() => {
    if (keyboardInCallout && !keyboardOnAnElement()) {
      contentRef.current?.focus();
    }
  });
  const saveBlocked = isImport && (!shareCode.decoded || !!shareCode.error || shareCode.validating);

  const requestClose = () => {
    // Closing would look like cancelling the save: the editor waits for it to end
    if (locked) { return; }
    if (hasChanges) {
      setConfirming('discard');
    } else {
      onClose();
    }
  };

  // The editor's shortcuts, on its whole surface. A native listener: the dialogs render in a
  // portal, outside this element, so their keys never reach it
  const handleKeyDown = (event: KeyboardEvent) => {
    if (confirming !== null || event.defaultPrevented) { return; }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      // Held, the shortcut is one press: its repeats, kept from Chrome's own Save as the press is, save
      // nothing, so a save refused is refused, and read out, once (My-Prompt-Manager-tsvu)
      if (event.repeat) { return; }
      // The keyboard goes with the press to Save, which says "Saving…" and keeps it, never to the document,
      // when the key comes from a part that the save takes away: "This looks familiar", which leaves as
      // the save starts, Keep both with it (My-Prompt-Manager-l5g8), and the Notification's room, whose
      // pill leaves it for the storage warning a refused save opens, Undo with it: the warning gives the
      // keyboard back to Save as it closes (My-Prompt-Manager-apyz)
      const fromCallout = event.target instanceof Node && calloutRef.current?.contains(event.target) === true;
      const fromNotification = event.target instanceof Element && event.target.closest(NOTIFICATION_SLOT) !== null;
      if (fromCallout || fromNotification) {
        saveRef.current?.focus();
      }
      // Pressing Save submits exactly like a click, through the form's action
      saveRef.current?.click();
    } else if (event.key === 'Escape') {
      // A part of the editor that uses Escape itself (the new Category row) is marked so; this
      // listener hears the key before React's handlers do
      if (event.target instanceof Element && event.target.closest('[data-keeps-escape]')) { return; }
      event.preventDefault();
      // The key stops here: React renders "Discard changes?" before the event goes on, and the
      // dialog's own Escape listener on the document would close it at once
      event.stopPropagation();
      // Held, its repeats reach nothing until it is let go (My-Prompt-Manager-yvip): from Keep editing they
      // would close "Discard changes?", the keyboard back in the field; from the control that opened the
      // editor, which takes the keyboard back as it closes, they would close the Notification, its Undo with it
      ignoreHeldEscape();
      requestClose();
    }
  };
  // In the commit that shows what the handler reads, not in a passive effect after it: an Escape in between,
  // as a read makes the chip the user picked a change, would close the editor without asking
  const keyHandlerRef = useRef(handleKeyDown);
  useLayoutEffect(() => { keyHandlerRef.current = handleKeyDown; });
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) { return; }
    const listener = (event: KeyboardEvent) => { keyHandlerRef.current(event); };
    root.addEventListener('keydown', listener);
    return () => { root.removeEventListener('keydown', listener); };
  }, []);

  const switchMode = (next: EditorMode) => {
    if (locked) { return; }
    if (next === 'write') { shareCode.reset(); }
    else { setRefusalLeft(refusal); }
    setMode(next);
  };


  const variables = extractVariables(content);
  const titleNearLimit = title.length >= PROMPT_LIMITS.title * NEAR_LIMIT;

  let saveLabel = 'Save';
  if (saved) { saveLabel = 'Saved'; }
  else if (saving) { saveLabel = 'Saving…'; }
  else if (isImport) { saveLabel = 'Import'; }

  return (
    <div ref={rootRef} className="h-full flex flex-col bg-card">
      {/* Seamless until the editor scrolls, like every Section header (scroll-edge-top): the line comes
          under the Notification's room, where the form scrolls away */}
      <div className="shrink-0 bg-card border-b border-transparent scroll-edge-top">
        <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-3">
          <button
            type="button"
            onClick={requestClose}
            aria-disabled={locked ? true : undefined}
            aria-keyshortcuts="Escape"
            className={cn(
              'justify-self-start h-9 px-3 rounded-full text-sm font-semibold text-accent transition-colors focus-interactive',
              locked ? 'cursor-wait' : 'hover:bg-muted'
            )}
          >
            Cancel
          </button>
          <h1 className="text-base font-extrabold text-primary tracking-tight">
            {isEdit ? 'Edit prompt' : 'New prompt'}
          </h1>
          <button
            ref={saveRef}
            type="submit"
            form={formId}
            // Import without a Share code that opens stays disabled: that is not a save running
            disabled={saveBlocked && !locked}
            aria-disabled={locked ? true : undefined}
            // A press, Enter in a field (the form's implicit submission clicks Save) and Cmd+S, which
            // clicks it too, save nothing more while it is busy
            onClick={(event) => { if (locked) { event.preventDefault(); } }}
            aria-keyshortcuts="Meta+S Control+S"
            title={isImport ? 'Import (⌘S)' : 'Save (⌘S)'}
            className={cn(
              'justify-self-end h-9 inline-flex items-center gap-1.5 rounded-full text-sm font-bold transition-save focus-primary disabled:cursor-not-allowed',
              // Busy, it gives 4px a side of its padding to the spinner, as the Category sheet's buttons do:
              // at 320 px its column is narrower than "Saving…", and the heading moves less to make room
              saving ? 'px-3' : 'px-4',
              saved ? 'bg-success-subtle text-success' : 'bg-accent text-on-accent',
              locked ? 'cursor-wait' : 'hover:bg-accent-hover disabled:opacity-50 active:scale-94'
            )}
          >
            {saved && <CheckIcon />}
            {/* The spinner of the Loading State, in the label's color and not read out */}
            {saving && (
              <span aria-hidden="true" className="size-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
            )}
            {saveLabel}
          </button>
        </header>

        {/* The Notification, under the bar: a floating pill lay over Cancel, the heading and Save at 320px
            (My-Prompt-Manager-apyz). The bar's 12px above it, 12px under it, 16px from each side at its
            widest; the form gives way below, and the room stays while the editor does */}
        {notification !== undefined && (
          <NotificationSlot testId="editor-notification" className="px-4 pb-3">{notification}</NotificationSlot>
        )}
      </div>

      {/* Keyed on the count of refusals, as the reasons under the Title and the Content are: a screen reader
          reads an alert out as it enters the page, not the same one left in place by a save refused again
          (My-Prompt-Manager-705w) */}
      {errors?.general && (
        <div key={refusal?.count} role="alert" className="shrink-0 px-5 py-3 text-sm font-medium text-danger bg-danger-subtle border-b border-danger">
          {errors.general}
        </div>
      )}

      <div className="flex-1 overflow-auto custom-scrollbar" data-scroll-container>
        <form id={formId} action={submitAction} className="flex flex-col gap-5 px-5 pt-5 pb-6" noValidate>
          {!isImport && (
            <div className="flex flex-col gap-1">
              <label htmlFor={titleId} className="sr-only">Title</label>
              <input
                id={titleId}
                ref={titleRef}
                type="text"
                name="title"
                defaultValue={heldTitle}
                onChange={(event) => { setHeldTitle(event.target.value); }}
                placeholder={isEdit ? 'Name your prompt' : 'Name your prompt (optional)'}
                // The save that runs holds the text: an edit now would show, then be lost
                readOnly={locked}
                aria-invalid={!!errors?.title}
                aria-describedby={errors?.title ? titleErrorId : undefined}
                // No ring outside forced colors; in them, the outline in Highlight focus-input draws there (My-Prompt-Manager-uqdb)
                className="w-full p-0 bg-transparent border-0 outline-none text-2xl font-extrabold tracking-tight text-primary placeholder:text-tertiary forced-colors:focus:outline-solid forced-colors:focus:outline-2 forced-colors:focus:outline-[Highlight]"
              />
              {errors?.title && (
                <p key={refusal?.count} id={titleErrorId} role={fieldErrorRole} className="text-sm font-medium text-danger">{errors.title}</p>
              )}
              {titleNearLimit && (
                <p className={cn('text-xs font-medium', title.length > PROMPT_LIMITS.title ? 'text-danger' : 'text-tertiary')}>
                  {formatCharacterCount(title.length, PROMPT_LIMITS.title)}
                </p>
              )}
            </div>
          )}

          {!isEdit && (
            <button
              type="button"
              onClick={() => { switchMode(isImport ? 'write' : 'import'); }}
              aria-disabled={locked ? true : undefined}
              className={cn(
                'self-start -mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-accent focus-interactive rounded',
                locked ? 'cursor-wait' : 'hover:underline'
              )}
            >
              {isImport ? 'Write a new prompt instead' : 'Paste a Share code'}
            </button>
          )}

          {isImport ? (
            <div className="flex flex-col gap-2">
              <label htmlFor={shareCodeId} className="text-xs font-bold text-secondary">Share code</label>
              <textarea
                id={shareCodeId}
                value={shareCode.code}
                onChange={(event) => { shareCode.setCode(event.target.value); }}
                placeholder="Paste the Share code you received"
                rows={5}
                readOnly={locked}
                aria-invalid={!!shareCode.error}
                aria-describedby={shareCodeStatusId}
                className={cn(
                  'w-full px-4 py-3 rounded-2xl border bg-subtle font-mono text-sm text-primary placeholder:text-tertiary resize-none focus-input',
                  shareCode.error ? 'border-error' : 'border-input'
                )}
              />
              <p id={shareCodeStatusId} aria-live="polite" className="text-xs font-medium">
                {shareCode.validating && <span className="text-accent">Opening the Share code…</span>}
                {!shareCode.validating && shareCode.error && <span className="text-danger">{shareCode.error}</span>}
                {!shareCode.validating && !shareCode.error && shareCode.decoded && (
                  <span className="text-success">Share code opened</span>
                )}
              </p>

              {shareCode.decoded && !shareCode.error && (
                <>
                  <div className="flex flex-col gap-2 p-4 rounded-2xl border border-default bg-raised">
                    <p className="text-base font-extrabold text-primary">{shareCode.decoded.title}</p>
                    <p className="max-h-40 overflow-y-auto custom-scrollbar text-sm text-secondary whitespace-pre-wrap break-words">
                      {shareCode.decoded.content}
                    </p>
                    <p className="text-xs text-tertiary">
                      {plural(shareCode.decoded.content.length, 'character')} · Shared in {shareCode.decoded.category}
                    </p>
                  </div>
                  <CategoryChips
                    label="Category"
                    categories={categories}
                    value={importCategory}
                    onChange={setImportCategory}
                    onCreateCategory={onCreateCategory}
                    onCreating={noteCreate}
                    locked={locked}
                  />
                </>
              )}
            </div>
          ) : (
            <>
              <CategoryChips
                label="Category"
                categories={categories}
                value={category}
                onChange={pickCategory}
                onCreateCategory={onCreateCategory}
                onCreating={noteCreate}
                locked={locked}
              />

              <div className="flex flex-col gap-1">
                <VariableTextarea
                  ref={contentRef}
                  id={contentId}
                  name="content"
                  ariaLabel="Content"
                  value={heldContent}
                  onChange={setHeldContent}
                  placeholder="Write your prompt here."
                  readOnly={locked}
                  invalid={!!errors?.content}
                  describedBy={errors?.content ? contentErrorId : undefined}
                />
                {errors?.content && (
                  <p key={refusal?.count} id={contentErrorId} role={fieldErrorRole} className="text-sm font-medium text-danger">{errors.content}</p>
                )}
              </div>

              {lookalike && (
                <LookalikeCallout
                  ref={calloutRef}
                  id={calloutId}
                  lookalike={lookalike}
                  yours={content}
                  onKeepBoth={pressKeepBoth}
                />
              )}

              <section aria-label="Variables" className="flex flex-col gap-2">
                <span className="text-xs font-bold text-secondary">Variables</span>
                {variables.length > 0 ? (
                  <ul className="flex flex-wrap gap-1.5">
                    {/* Keyed by name: a Variable already there keeps its element, so only a new one pops in */}
                    {variables.map(name => (
                      <li
                        key={name}
                        className="animate-pop h-7 px-2.5 inline-flex items-center rounded-full border-[1.5px] border-dashed border-accent bg-accent-subtle text-xs font-bold text-accent-strong"
                      >
                        {name}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-tertiary">
                    Type {'{{name}}'} to add a Variable you fill in at Insertion.
                  </p>
                )}
              </section>

              <div className="flex items-center justify-between gap-3 text-xs font-medium text-tertiary">
                <span className={cn(content.length > PROMPT_LIMITS.content && 'text-danger')}>
                  {countLabel(content.length, PROMPT_LIMITS.content)}
                </span>
                {isEdit && (
                  <span>Edited {new Date(prompt.updatedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
                )}
              </div>
            </>
          )}

          {isEdit && onDelete && (
            <button
              type="button"
              onClick={() => { if (!locked) { setConfirming('delete'); } }}
              aria-disabled={locked ? true : undefined}
              className={cn(
                'self-center mt-2 px-3 py-1.5 rounded-lg text-sm font-medium text-danger transition-colors focus-danger',
                locked ? 'cursor-wait' : 'hover:bg-danger-subtle'
              )}
            >
              Delete prompt
            </button>
          )}
        </form>
      </div>

      {/* "This looks familiar" for a screen reader, whose focus stays in the text: said once per Prompt
          pointed out, without the percentage, which changes at each pause in typing */}
      <p data-testid="lookalike-announcement" aria-live="polite" className="sr-only">
        {lookalike && `This looks familiar: it is like “${lookalike.prompt.title}”, a Prompt of your Library`}
      </p>

      <ConfirmDialog
        isOpen={confirming === 'discard'}
        onConfirm={() => { setConfirming(null); onClose(); }}
        onCancel={() => { setConfirming(null); }}
        title="Discard changes?"
        message={isEdit ? 'Your changes to this prompt will be lost.' : 'This prompt will not be saved.'}
        confirmText="Discard"
        cancelText="Keep editing"
        variant="warning"
      />

      {isEdit && onDelete && (
        <ConfirmDialog
          isOpen={confirming === 'delete'}
          onConfirm={() => { setConfirming(null); onDelete(prompt.id); }}
          onCancel={() => { setConfirming(null); }}
          title="Delete Prompt"
          message={`Are you sure you want to delete "${prompt.title}"? This action cannot be undone.`}
          confirmText="Delete"
          cancelText="Cancel"
          variant="danger"
        />
      )}
    </div>
  );
};

export default PromptEditor;
