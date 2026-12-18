/** The action of a Settings row: a small secondary pill, as tall as a segmented control */
export const ROW_BUTTON_CLASSES = 'h-[34px] px-3.5 shrink-0 rounded-full border-[1.5px] border-strong bg-card text-[12.5px] font-bold text-secondary hover:bg-muted transition-colors focus-secondary disabled:opacity-50 disabled:cursor-not-allowed';

/**
 * The focus ring of a row that is itself the control, a link or a button that fills it, in a card that
 * clips what lies past its edges: the ring is drawn inside the row, a 2px outline-accent 3px in from its
 * box, with bg-card on both its sides, 2px or more of it between the ring and the divider under the row
 * whatever fraction of a pixel the row starts at: the dividers and the card's border are under 3:1
 * against the ring in dark. A row that takes it rounds the corners it shares with its card as the
 * inside of that card does (the card's radius less its 1px border), so the card's corners do not cut
 * the ring and the row's hover fill meets the card's edge
 */
export const ROW_CONTROL_RING_CLASSES = 'focus-visible:outline-2 focus-visible:-outline-offset-5 focus-visible:outline-accent';

/**
 * The focus ring of a Settings row that is itself the control (Help's links, Add a custom site): the
 * ring of ROW_CONTROL_RING_CLASSES, the first and last rows rounded as the inside of the Settings
 * group's card (rounded-group less its 1px border)
 */
export const ROW_CONTROL_FOCUS_CLASSES =
  `${ROW_CONTROL_RING_CLASSES} first:rounded-t-[calc(var(--radius-group)-1px)] last:rounded-b-[calc(var(--radius-group)-1px)]`;
