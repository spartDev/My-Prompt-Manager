import type { FC, MouseEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { memo } from 'react';

import { type BusyResult, useBusyButton } from '../hooks/useBusyButton';
import { encode } from '../services/promptEncoder';
import type { PromptCardProps } from '../types/components';
import { Logger, toError } from '../utils';
import { extractVariables } from '../utils/promptVariables';
import { highlightMatch } from '../utils/textHighlight';
import { cutWithoutSplittingPairs } from '../utils/truncate';

import CategoryBadge from './CategoryBadge';

/**
 * Formats how many times a prompt was used ("Never used", "1 use", "18 uses").
 * Pure function hoisted to module scope to avoid recreation on every render.
 */
const formatUsage = (usageCount: number): string => {
  if (usageCount <= 0) {return 'Never used';}
  return usageCount === 1 ? '1 use' : `${String(usageCount)} uses`;
};

/** "1 variable" / "3 variables" for the chip counting a Prompt's distinct Variables. */
const formatVariableCount = (count: number): string =>
  count === 1 ? '1 variable' : `${String(count)} variables`;

/**
 * How many UTF-16 code units of a Prompt's content the card preview renders.
 * The preview is clamped to two lines by CSS, so anything past this is never seen;
 * bounding it keeps 20,000-char prompts out of the DOM and out of highlightText.
 */
const PREVIEW_MAX_LENGTH = 300;

/**
 * Whether a share failed because the Prompt is too large for a Share code: the encoder's refusal
 * carries the code size_limit_exceeded in its details. No retry can make that code fit, so the
 * Notification says why and what to do instead of "Please try again." (My-Prompt-Manager-lmur)
 */
const isTooLargeToShare = (err: unknown): boolean => {
  const details: unknown = typeof err === 'object' && err !== null ? (err as { details?: unknown }).details : undefined;
  return typeof details === 'object' && details !== null && (details as { type?: unknown }).type === 'size_limit_exceeded';
};

/**
 * A held Enter presses Copy or Share once: its auto-repeats are ignored, and a new Enter, once the key
 * is let go, presses again. After the Welcome the Library gives Copy the keyboard while the Enter that
 * added the Packs can still be down, and its repeats would copy a Prompt unasked. Share keeps the
 * keyboard while it writes and is idle again as soon as the write works, so each repeat after that
 * shared again (My-Prompt-Manager-zowi). A Space acts as it is let go, so a held one acts once anyway
 */
const ignoreEnterRepeat = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
  if (e.key === 'Enter' && e.repeat) {
    e.preventDefault();
  }
};

/** Bounded prefix of a Prompt's content for the card preview, with an ellipsis when cut. */
const previewOf = (content: string): string =>
  content.length <= PREVIEW_MAX_LENGTH ? content : `${cutWithoutSplittingPairs(content, PREVIEW_MAX_LENGTH)}…`;

/**
 * A title or a preview with the first match of the search marked.
 * The text is shown exactly as stored: React renders every segment as a text node, so markup in a
 * title is displayed, never interpreted, and nothing needs to be rewritten first.
 */
const highlightText = (text: string, query: string): ReactNode => {
  const { before, match, after } = highlightMatch(text, query);
  if (match === '') {return text;}
  return (
    <>
      {before}
      <mark className="bg-highlight text-primary rounded-[4px]">{match}</mark>
      {after}
    </>
  );
};

const PromptCard: FC<PromptCardProps> = ({
  prompt,
  categories,
  onEdit,
  onCopy,
  onTogglePin,
  showToast,
  searchQuery = '',
  copyButtonRef
}) => {
  // Share keeps the keyboard while its Share code is written to the clipboard: the Loading State of
  // docs/DESIGN_GUIDELINES.md, a refusal held RETRY_FAILURE_HOLD_MS from the press (My-Prompt-Manager-zowi).
  // Never disabled: Chrome takes the keyboard from a disabled button
  const { busy: sharing, run: runShare } = useBusyButton();
  const usageCount = typeof prompt.usageCount === 'number' && Number.isFinite(prompt.usageCount) ? prompt.usageCount : 0;

  const handleCopyClick = (e?: MouseEvent | KeyboardEvent) => {
    e?.stopPropagation();
    onCopy(prompt);
  };

  const isPinned = prompt.pinned === true;

  const handlePinClick = (e: MouseEvent) => {
    e.stopPropagation();
    onTogglePin(prompt.id);
  };

  const handleEditClick = () => {
    onEdit(prompt);
  };


  const logShareFailure = (err: unknown) => {
    Logger.error('Share failed', toError(err), {
      component: 'PromptCard',
      operation: 'share',
      promptId: prompt.id
    });
  };

  const handleShare = (e: MouseEvent) => {
    e.stopPropagation();
    // Busy, a press does nothing: the Share code is written once
    if (sharing) {
      return;
    }
    // The encoder refuses before anything is written, so Share is never busy for it and its reason
    // shows at once. The reason is the message, which is never cut, and the sub fits beside it on one
    // line in the popup and from 376px in the side panel; under 360px both wrap whole
    let shareCode: string;
    try {
      shareCode = encode(prompt);
    } catch (err) {
      logShareFailure(err);
      if (isTooLargeToShare(err)) {
        showToast('Prompt too large to share', 'error', { sub: 'Shorten it.' });
      } else {
        showToast("Couldn't share Prompt", 'error', { sub: 'Please try again.' });
      }
      return;
    }
    void runShare(async (): Promise<BusyResult> => {
      try {
        await navigator.clipboard.writeText(shareCode);
        showToast('Share code copied', 'success', { sub: prompt.title });
        return undefined;
      } catch (err) {
        logShareFailure(err);
        // A failure a retry can mend, the clipboard refusing, asks for one, with the idle Share
        return () => { showToast("Couldn't share Prompt", 'error', { sub: 'Please try again.' }); };
      }
    });
  };



  const category = categories.find(cat => cat.name === prompt.category);
  const variableCount = extractVariables(prompt.content).length;

  return (
    <article
      data-testid="prompt-card"
      className="bg-card border border-default min-w-0 rounded-2xl p-4 shadow-sm hover:shadow-md transition-shadow duration-200 relative group"
      aria-labelledby={`prompt-title-${prompt.id}`}
    >
      {/* Header: title and pin star */}
      <div className="flex items-start gap-2">
        <h3
          id={`prompt-title-${prompt.id}`}
          className="min-w-0 flex-1 font-semibold text-primary text-base leading-snug"
          aria-label={prompt.title}
        >
          {/* Stretched button: its ::after overlay covers the card, so clicking anywhere opens the editor.
              inline-block enables text-overflow: ellipsis with <mark> tags from search highlighting */}
          <button
            type="button"
            onClick={handleEditClick}
            className="inline-block max-w-full truncate text-left align-top cursor-pointer focus:outline-none after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-accent"
            aria-label={`Edit ${prompt.title}`}
            title={prompt.title}
          >
            {highlightText(prompt.title, searchQuery)}
          </button>
        </h3>

        {/* Pin star */}
        <button
          type="button"
          onClick={handlePinClick}
          className={`relative z-10 shrink-0 -mt-0.5 p-1 rounded-full transition-colors focus-interactive ${isPinned ? 'text-pin' : 'text-(--border-color-input) hover:text-pin'}`}
          aria-pressed={isPinned}
          aria-label={isPinned ? `Unpin ${prompt.title}` : `Pin ${prompt.title}`}
          title={isPinned ? 'Unpin' : 'Pin to top'}
        >
          <svg className="h-5 w-5" viewBox="0 0 24 24" fill={isPinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
            <path strokeLinejoin="round" d="M11.48 3.5a.56.56 0 011.04 0l2.13 5.11a.56.56 0 00.47.34l5.52.44c.5.04.7.66.32.99l-4.2 3.6a.56.56 0 00-.18.55l1.28 5.39a.56.56 0 01-.84.61l-4.73-2.89a.56.56 0 00-.58 0l-4.73 2.89a.56.56 0 01-.84-.61l1.28-5.39a.56.56 0 00-.18-.55l-4.2-3.6a.56.56 0 01.32-.99l5.52-.44a.56.56 0 00.47-.34L11.48 3.5z" />
          </svg>
        </button>
      </div>

      {/* Content preview (2 lines) */}
      <p className="mt-1.5 text-sm leading-relaxed text-tertiary line-clamp-2 break-words">
        {highlightText(previewOf(prompt.content), searchQuery)}
      </p>

      {/* Footer: Category, Variables and use count, then the round actions. The three wrap onto a
          second line rather than collide: a card keeps one line while its Category can show 6rem of
          its name beside them (My-Prompt-Manager-n4bu). Each is cut with an ellipsis, never drawn
          over the next, when its line is still too narrow */}
      <div className="mt-3 flex items-center gap-2" data-testid="prompt-card-footer">
        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5">
          {category ? (
            // Counts 6rem when the line breaks, then grows into the room left, never past its name
            <span className="flex min-w-0 max-w-max grow basis-24">
              <CategoryBadge category={category} className="min-w-0" />
            </span>
          ) : null}
          {variableCount > 0 ? (
            <span
              data-testid="prompt-variables-chip"
              className="max-w-full truncate rounded-full px-2.5 py-1 text-xs font-semibold bg-subtle text-secondary"
              title="Filled in when you insert this prompt on an AI site"
            >
              {formatVariableCount(variableCount)}
            </span>
          ) : null}
          {/* At the right end of its line, beside Copy, as on a card of one line */}
          <span className="ml-auto max-w-full truncate text-xs text-tertiary">
            {formatUsage(usageCount)}
          </span>
        </div>

        {/* Copy Button. Its ring is focus-interactive's, drawn on :focus-visible only: after the Welcome
            the Library gives it the keyboard by script, and Chrome shows that ring after a key press,
            not after a click, so a mouse user sees no ring appear */}
        <button
          ref={copyButtonRef}
          onClick={handleCopyClick}
          onKeyDown={ignoreEnterRepeat}
          className="relative z-10 shrink-0 h-10 w-10 inline-flex items-center justify-center rounded-full bg-accent-subtle text-accent hover:bg-accent-selected transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          aria-label={`Copy content of ${prompt.title} to clipboard`}
          title="Copy to clipboard"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
            />
          </svg>
        </button>

        {/* Share Button. Busy, it keeps the keyboard at full strength, with the busy cursor and no
            hover change, and a press does nothing; a held Enter shares once */}
        <button
          type="button"
          onClick={handleShare}
          onKeyDown={ignoreEnterRepeat}
          aria-disabled={sharing ? true : undefined}
          className="relative z-10 shrink-0 h-10 w-10 inline-flex items-center justify-center rounded-full bg-subtle text-secondary hover:bg-muted transition-colors focus-interactive aria-disabled:cursor-wait aria-disabled:hover:bg-subtle"
          aria-label={sharing ? `Sharing ${prompt.title}...` : `Share ${prompt.title}`}
          title="Share this prompt"
        >
          {sharing ? (
            // The spinner of the Loading State in place of the icon, in the label's color and not read out
            <span aria-hidden="true" className="size-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
          ) : (
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
              />
            </svg>
          )}
        </button>
      </div>

    </article>
  );
};

// Custom comparison function for React.memo optimization
// Only re-render when essential props change that affect the UI
const arePropsEqual = (prevProps: PromptCardProps, nextProps: PromptCardProps): boolean => {
  // Check if prompt data has changed (most critical for performance)
  if (prevProps.prompt.id !== nextProps.prompt.id) {return false;}
  if (prevProps.prompt.title !== nextProps.prompt.title) {return false;}
  if (prevProps.prompt.content !== nextProps.prompt.content) {return false;}
  if (prevProps.prompt.category !== nextProps.prompt.category) {return false;}
  if (prevProps.prompt.updatedAt !== nextProps.prompt.updatedAt) {return false;}
  if (prevProps.prompt.usageCount !== nextProps.prompt.usageCount) {return false;}
  if (prevProps.prompt.pinned !== nextProps.prompt.pinned) {return false;}
  
  // Check search query changes (affects highlighting)
  if (prevProps.searchQuery !== nextProps.searchQuery) {return false;}
  
  // Check isSelected prop if it exists
  if (prevProps.isSelected !== nextProps.isSelected) {return false;}

  // The card the Library gives the keyboard to: the ref moves with the first card
  if (prevProps.copyButtonRef !== nextProps.copyButtonRef) {return false;}
  
  // Check categories array length and relevant category data
  // We only need to check if the current prompt's category changed in the categories array
  if (prevProps.categories.length !== nextProps.categories.length) {return false;}
  
  const prevCategory = prevProps.categories.find(cat => cat.name === prevProps.prompt.category);
  const nextCategory = nextProps.categories.find(cat => cat.name === nextProps.prompt.category);
  
  // If category color changed, we need to re-render
  if (prevCategory?.color !== nextCategory?.color) {return false;}
  
  // Function references comparison - these should be stable from parent
  // but we'll do a shallow check to be safe
  if (prevProps.onEdit !== nextProps.onEdit) {return false;}
  if (prevProps.onCopy !== nextProps.onCopy) {return false;}
  if (prevProps.onTogglePin !== nextProps.onTogglePin) {return false;}
  // Note: showToast is excluded from comparison as function references change frequently
  // and re-rendering on showToast changes provides no benefit

  return true;
};

export default memo(PromptCard, arePropsEqual);