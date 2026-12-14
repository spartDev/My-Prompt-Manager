/** The action of a Settings row: a small secondary pill, as tall as a segmented control */
export const ROW_BUTTON_CLASSES = 'h-[34px] px-3.5 shrink-0 rounded-full border-[1.5px] border-strong bg-card text-[12.5px] font-bold text-secondary hover:bg-muted transition-colors focus-secondary disabled:opacity-50 disabled:cursor-not-allowed';

/**
 * The focus ring of a row that is itself the control, a link or a button that fills it (Help's links,
 * Add a custom site). The card clips what lies past its edges, so the ring is drawn inside the row: a
 * 2px outline-accent 3px in from its box, with bg-card on both its sides, 2px or more of it between the
 * ring and the divider under the row whatever fraction of a pixel the row starts at: the dividers and
 * the card's border are under 3:1 against the ring in dark. The first and last rows round their corners
 * as the inside of the card does (rounded-group less its 1px border), so the card's corners do not cut it
 */
export const ROW_CONTROL_FOCUS_CLASSES =
  'focus-visible:outline-2 focus-visible:-outline-offset-5 focus-visible:outline-accent first:rounded-t-[calc(var(--radius-group)-1px)] last:rounded-b-[calc(var(--radius-group)-1px)]';
