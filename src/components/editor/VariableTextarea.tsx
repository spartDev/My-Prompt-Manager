import type { FC, Ref } from 'react';
import { useMemo } from 'react';

import { cn } from '../../utils/cn';
import { splitVariables } from '../../utils/promptVariables';

export interface VariableTextareaProps {
  id: string;
  name: string;
  /** The text as typed: also the textarea's defaultValue, so a form reset restores it (React 19) */
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** While the editor's save runs: the text cannot change, and the field keeps the keyboard at full strength */
  readOnly?: boolean;
  invalid?: boolean;
  describedBy?: string;
  ariaLabel: string;
  /** The textarea, for the editor to hand it the keyboard (Keep both, as "This looks familiar" leaves) */
  ref?: Ref<HTMLTextAreaElement>;
}

// Mirror and textarea share every rule that decides where a line wraps, so each Variable's mark
// sits exactly under its text
const TEXT_LAYOUT = 'px-4 py-3.5 text-sm leading-relaxed whitespace-pre-wrap break-words';

/**
 * A textarea whose Variables ({{name}}) are highlighted. The text is drawn by a mirror under a
 * transparent textarea, which keeps the caret, selection and editing native. The mirror is in the
 * flow, so the field grows with its text and never scrolls on its own. The text is never changed:
 * the mirror only shows it (Verbatim).
 */
const VariableTextarea: FC<VariableTextareaProps> = ({
  id,
  name,
  value,
  onChange,
  placeholder,
  readOnly = false,
  invalid = false,
  describedBy,
  ariaLabel,
  ref
}) => {
  // Each segment keyed by where it starts in the text
  const segments = useMemo(() => {
    let start = 0;
    return splitVariables(value).map(segment => {
      const keyed = { ...segment, start };
      start += segment.text.length;
      return keyed;
    });
  }, [value]);

  return (
    <div
      className={cn(
        // focus-input's ring, on the box around the field; in forced colors, which drop a box-shadow, a 2px outline in Highlight
        'relative rounded-2xl border bg-subtle transition-colors focus-within:ring-2 focus-within:ring-accent forced-colors:focus-within:outline-2 forced-colors:focus-within:outline-[Highlight]',
        invalid ? 'border-error' : 'border-input focus-within:border-focus'
      )}
    >
      <div aria-hidden="true" data-testid="variable-mirror" className={cn(TEXT_LAYOUT, 'min-h-44 text-primary')}>
        {segments.map(segment =>
          segment.kind === 'variable' ? (
            // Same weight as the textarea's text: a bolder mark would push the caret off its letters
            <mark key={segment.start} className="rounded bg-accent-selected text-accent-strong">
              {segment.text}
            </mark>
          ) : (
            <span key={segment.start}>{segment.text}</span>
          )
        )}
        {/* Keeps a last empty line (text ending with a line break) as tall as in the textarea */}
        {'\u200b'}
      </div>
      <textarea
        ref={ref}
        id={id}
        name={name}
        defaultValue={value}
        onChange={(event) => { onChange(event.target.value); }}
        placeholder={placeholder}
        readOnly={readOnly}
        required
        spellCheck={false}
        aria-label={ariaLabel}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        className={cn(
          TEXT_LAYOUT,
          'absolute inset-0 w-full h-full resize-none overflow-hidden bg-transparent border-0 outline-none text-transparent caret-(--text-color-primary) placeholder:text-tertiary selection:bg-accent-selected/60'
        )}
      />
    </div>
  );
};

export default VariableTextarea;
