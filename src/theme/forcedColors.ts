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

/**
 * A bar of Analytics in forced colors (My-Prompt-Manager-66e9): Prompts used's weekday bars, the bar of a
 * ranked row (Most used, the Platforms, the Categories) and the pills of Daily use and Time of day. Drawn
 * by its fill alone, a token's, which forced colors force to Canvas as any color but a system color, it
 * drew nothing, and the charts were empty. It is filled with CanvasText, the color of text on Canvas,
 * which the user's palette keeps apart from it. Every bar alike, the busiest and a hovered one too: the
 * busiest weekday is named in words, by the hero's subtitle ("Tuesday is your busiest day.") and the
 * chart's aria-label, as its height alone does not tell it (a tie draws bars of one height, 52 uses
 * against 51 bars of 72 and 70px), and a hovered bar shows its count
 */
export const CHART_BAR_FORCED_COLORS = 'forced-colors:bg-[CanvasText]';

/**
 * The track of a ranked row's bar in forced colors (My-Prompt-Manager-66e9), whose fill, forced to Canvas
 * there, shows how far the bar could go: it draws that as a 1px edge in CanvasText, an outline 1px
 * outside its box past a gap of 1px, which takes no room, so the bar inside keeps its length. Outside the
 * bar's box, the edge leaves a bar of a hair's width apart: a row with 1% of the first row's uses has a
 * bar 2px long in a side panel 320px wide, which an edge drawn inside the box covered
 */
export const CHART_TRACK_FORCED_COLORS =
  'forced-colors:outline-solid forced-colors:outline-1 forced-colors:outline-offset-1 forced-colors:outline-[CanvasText]';
