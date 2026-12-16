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

/**
 * A Category's color kept in forced colors (My-Prompt-Manager-6iww): a color swatch, a Category dot, the
 * Category sheet's preview, a Pack's dot and check round. Its fill is user data, which forced colors would
 * force to Canvas as any color but a system color, so it drew nothing. It keeps its colors
 * (`forced-color-adjust: none`, inherited by what it holds: the preview's initial, a Pack's check) and
 * draws a 1px edge in CanvasText inside its box, which takes no room, so that a color close to Canvas
 * (Slate on black, Yellow on white) is still seen. Under `none` nothing it sets is forced: its shadow is
 * taken off as forced colors would (an inline one, a swatch's chosen ring, is not), and any other color it
 * draws there names a system color of its own (a swatch's focus ring, Highlight; its chosen ring, CanvasText)
 */
export const CATEGORY_COLOR_FORCED_COLORS =
  'forced-color-adjust-none forced-colors:border forced-colors:border-[CanvasText] forced-colors:shadow-none';
