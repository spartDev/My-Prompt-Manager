/**
 * The mark of the item chosen among several in forced colors (Forced Colors in docs/DESIGN_GUIDELINES.md),
 * which force its fill and border to the user's palette as the others': a 3px bar in Highlight under its
 * label, 2px above its bottom, an ::after drawn in forced colors only. Not a Highlight fill: Chrome draws
 * a Canvas backplate behind text there, on which a HighlightText label vanishes, and the item's ring with
 * the keyboard, in Highlight too, would merge into it. Each item adds how far in from its sides the bar
 * starts (`forced-colors:after:inset-x-*`): the active Section tab, 16px (My-Prompt-Manager-8r1d), and the
 * active Library filter pill, its padding, so the bar runs under its icon and label (My-Prompt-Manager-cyuo)
 */
export const CHOSEN_FORCED_COLORS_MARK =
  "forced-colors:relative forced-colors:after:absolute forced-colors:after:bottom-0.5 forced-colors:after:h-[3px] forced-colors:after:rounded-full forced-colors:after:bg-[Highlight] forced-colors:after:content-['']";
