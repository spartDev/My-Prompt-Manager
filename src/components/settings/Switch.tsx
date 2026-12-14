import type { FC, Ref } from 'react';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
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
 * In forced colors, which force both fills to Canvas, the switch draws its state in system colors, which
 * they keep (My-Prompt-Manager-8r1d): a 1px edge in ButtonText inside the track, a Highlight track when
 * on, the knob ButtonText off and HighlightText on. Disabled, GrayText, as Chrome draws a disabled button:
 * the edge, the track on and the knob off, the knob on then Canvas. Settings disables every switch of AI
 * sites and Custom sites, and Debug mode's, while any change of the Site settings or of "Open in" saves.
 * With the keyboard, the ring of focus-interactive, whose :focus outranks these classes, takes the edge's
 * place.
 */
const Switch: FC<SwitchProps> = ({ checked, onChange, disabled = false, labelledBy, ariaLabel, describedBy, ref }) => (
  <button
    ref={ref}
    type="button"
    role="switch"
    aria-checked={checked}
    aria-labelledby={labelledBy}
    aria-label={labelledBy ? undefined : ariaLabel}
    aria-describedby={describedBy}
    onClick={() => { onChange(!checked); }}
    disabled={disabled}
    className={`
      group relative inline-flex shrink-0 w-[42px] h-6 rounded-full
      transition-colors duration-(--duration-track) focus-interactive
      forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-[ButtonText] forced-colors:disabled:outline-[GrayText]
      ${checked ? 'bg-accent forced-colors:bg-[Highlight] forced-colors:disabled:bg-[GrayText]' : 'bg-(--border-color-input)'}
      ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
    `}
  >
    <span
      aria-hidden="true"
      className={`
        absolute top-[3px] left-[3px] size-[18px] rounded-full bg-(--text-color-on-accent) shadow-knob
        transition-transform duration-(--duration-spring) ease-spring
        ${checked
          ? 'translate-x-[18px] forced-colors:bg-[HighlightText] forced-colors:group-disabled:bg-[Canvas]'
          : 'translate-x-0 forced-colors:bg-[ButtonText] forced-colors:group-disabled:bg-[GrayText]'}
      `}
    />
  </button>
);

export default Switch;
