import type { FC, Ref } from 'react';

import { ignoreKeysHeldThroughWait } from '../../utils/keyboard';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /**
   * Its own change is saving (the Loading State of docs/DESIGN_GUIDELINES.md): aria-disabled, never
   * disabled, so it keeps the keyboard; a press does nothing
   */
  busy?: boolean;
  /**
   * Another control's work stands in its way (My-Prompt-Manager-nzbl): aria-disabled as when busy, never
   * disabled, but with no spinner, which shows its own change only; a press does nothing
   */
  waiting?: boolean;
  /**
   * On, and it stays on until the user does something else first, which describedBy says (the Unavailable
   * State of docs/DESIGN_GUIDELINES.md, My-Prompt-Manager-64ld): aria-disabled, never disabled, in the
   * colors of an unavailable primary button; a press does nothing. Busy meanwhile, it shows busy. An off
   * switch has no such colors: none is unavailable
   */
  unavailable?: boolean;
  /** Id of the visible label that names the switch; prefer it to ariaLabel */
  labelledBy?: string;
  /** Name of the switch when no visible label names it */
  ariaLabel?: string;
  /** Ids of the elements that describe the switch beyond its name (a detail, an outcome) */
  describedBy?: string;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * A setting that is on or off (Atelier 1C). On: the accent track; off: the field-outline track, 3:1 on the
 * bg-card of the Settings card it sits on, not on every surface (the Color Contrast section of DESIGN_GUIDELINES lists
 * where it falls under). The knob slides with the spring curve; both durations are motion tokens.
 *
 * Busy while its own change saves (My-Prompt-Manager-6bvn): Settings passes busy to the switch of an AI
 * site or Custom site, and Debug mode's, while that switch's change saves, to the switch of a host to
 * grant, or of a Custom site's access taken back (My-Prompt-Manager-tr4z), while Chrome answers it
 * (My-Prompt-Manager-1c88 and j74b), and to no other; the Notifications
 * switch saves at once and is never busy. Busy, it is aria-disabled, never disabled, as
 * Chrome takes the keyboard from a disabled button: it keeps the keyboard and its colors at full
 * strength, its knob shows a spinner in the accent, the busy cursor, and a press does nothing. As it
 * keeps the keyboard, an Enter held down would toggle it again each time a save ends: it ignores the
 * key's repeats, so a held Enter toggles it once, as a held Space does. A Space pressed while it is busy
 * or waits is prevented, its repeats too until it is let go (ignoreKeysHeldThroughWait): Space presses a
 * button on its keyup, so one pressed during the wait and let go after it would otherwise toggle it, a
 * site turned on from a press that was refused.
 *
 * Waiting, while another control asks Chrome for a site's permission (the switch of a Custom site or of a
 * host to grant that is off, whose change would ask Chrome too, My-Prompt-Manager-nzbl), it is all that
 * busy is but the spinner.
 *
 * Unavailable, the switch of a host to grant that a Custom site kept at the host needs on
 * (My-Prompt-Manager-64ld), and no other: it keeps the keyboard, so a screen reader names it where it
 * stands with the reason, and takes bg-accent-unavailable, its knob on-accent-unavailable, never an opacity,
 * which would dim its focus ring, and the default cursor.
 *
 * In forced colors, which force both fills to Canvas, the switch draws its state in system colors, which
 * they keep (My-Prompt-Manager-8r1d): a 1px edge in ButtonText inside the track, a Highlight track when
 * on, the knob ButtonText off and HighlightText on. Busy or unavailable, GrayText, as Chrome draws a disabled button:
 * the edge, the track on and the knob off, the knob on then Canvas; the spinner, whose colors forced
 * colors would make one, is not drawn there. With the keyboard, busy or not, the ring of
 * focus-interactive, whose :focus outranks the edge's classes, takes the edge's place.
 */
const Switch: FC<SwitchProps> = ({ checked, onChange, busy = false, waiting = false, unavailable = false, labelledBy, ariaLabel, describedBy, ref }) => {
  const inactive = busy || waiting || unavailable;
  const looksUnavailable = unavailable && checked && !busy;
  return (
    <button
      ref={ref}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : ariaLabel}
      aria-describedby={describedBy}
      aria-disabled={inactive || undefined}
      onClick={() => {
        if (!inactive) {
          onChange(!checked);
        }
      }}
      onKeyDown={(event) => { ignoreKeysHeldThroughWait(event, inactive); }}
      className={`
        group relative inline-flex shrink-0 w-[42px] h-6 rounded-full
        transition-colors duration-(--duration-track) focus-interactive ${looksUnavailable ? 'cursor-default' : 'cursor-pointer aria-disabled:cursor-wait'}
        forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-[ButtonText] forced-colors:aria-disabled:not-focus:outline-[GrayText]
        ${checked
          ? `${looksUnavailable ? 'bg-accent-unavailable' : 'bg-accent'} forced-colors:bg-[Highlight] forced-colors:aria-disabled:bg-[GrayText]`
          : 'bg-(--border-color-input)'}
      `}
    >
      <span
        aria-hidden="true"
        className={`
          absolute top-[3px] left-[3px] size-[18px] rounded-full shadow-knob
          ${looksUnavailable ? 'bg-(--text-color-on-accent-unavailable)' : 'bg-(--text-color-on-accent)'}
          flex items-center justify-center
          transition-transform duration-(--duration-spring) ease-spring
          ${checked
            ? 'translate-x-[18px] forced-colors:bg-[HighlightText] forced-colors:group-aria-disabled:bg-[Canvas]'
            : 'translate-x-0 forced-colors:bg-[ButtonText] forced-colors:group-aria-disabled:bg-[GrayText]'}
        `}
      >
        {busy && (
          <span
            data-testid="switch-spinner"
            className="size-3 rounded-full border-2 border-current/30 border-t-current text-(--background-color-accent) animate-spin forced-colors:hidden"
          />
        )}
      </span>
    </button>
  );
};

export default Switch;
