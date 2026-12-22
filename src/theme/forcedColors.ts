import { NO_CATEGORY_COLOR } from './categoryChip';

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
 * The grey of a Category with no color in forced colors (My-Prompt-Manager-pvb5): a token, not user data,
 * so it is forced as every token is, its fill to Canvas, and only its 1px edge in CanvasText inside its box
 * is drawn, an empty ring, as the Prompt selector draws such a dot (My-Prompt-Manager-qofy). Forced colors
 * take its shadow off, and force what it holds (the Category sheet preview's initial) to CanvasText
 */
export const NO_CATEGORY_COLOR_FORCED_COLORS = 'forced-colors:border forced-colors:border-[CanvasText]';

/**
 * The forced-colors classes of a swatch or dot filled with `color`, the color a Category is drawn in
 * (categoryColorOf): a Category's own color is kept (CATEGORY_COLOR_FORCED_COLORS), the grey of one with
 * none is forced (NO_CATEGORY_COLOR_FORCED_COLORS)
 */
export const categoryColorForcedColors = (color: string): string =>
  color === NO_CATEGORY_COLOR ? NO_CATEGORY_COLOR_FORCED_COLORS : CATEGORY_COLOR_FORCED_COLORS;

/**
 * A Platform's logo in forced colors (My-Prompt-Manager-nrxd), in Settings' AI sites: a drawing on a round
 * of its brand color (brandColors, src/config/platforms.ts). The drawing is an `<svg>`, which keeps the
 * colors it sets, while the round, on an HTML element, was forced to Canvas under it: ChatGPT's black was
 * lost on black, Perplexity's white and Claude's cream on white. Brand colors are data, as a Category's
 * color is, so the round keeps its own in the same way, and each logo is drawn whole on the color it is
 * made for; the edge in CanvasText shows a round close to Canvas (ChatGPT's white on white, Copilot's near
 * black on black). A logo switched off stays grey there, at full strength: at the half strength it has
 * outside forced colors, on white, Claude's stands out from its round by 1.69:1 at most
 */
export const PLATFORM_LOGO_FORCED_COLORS = `${CATEGORY_COLOR_FORCED_COLORS} forced-colors:opacity-100`;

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

/**
 * The edge of a shape of Analytics drawn by its fill alone, in forced colors (My-Prompt-Manager-ubgi): the
 * hero, Prompts used, and the empty Analytics' hero (bg-inverse), the chart tooltip (bg-inverse), a ranked
 * row's rank round past the first (bg-subtle), the loading placeholder (bg-muted), 'Chart unavailable',
 * shown in place of a chart that failed to draw (bg-subtle, My-Prompt-Manager-gksu), and the Clear history
 * dialog's panel (bg-card, My-Prompt-Manager-bvm1). Forced colors force its fill to Canvas and drop its
 * shadow, so it drew no shape: the heroes had no edge where every other card keeps its border, the
 * tooltip lay as bare text over the chart, the placeholder drew nothing while Analytics loads, 'Chart
 * unavailable' lay as a bare line in its card, and the dialog showed only against the backdrop. It draws a
 * 1px edge in CanvasText inside its box, where a card's border is, which takes no room, so nothing moves.
 * A shape that takes the focus and clears its outline on it (focus:outline-none), as the dialog's panel
 * does, adds forced-colors:focus:outline-solid, which undoes that clear there
 */
export const FILL_EDGE_FORCED_COLORS =
  'forced-colors:outline-solid forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-[CanvasText]';

/**
 * The first ranked row's rank round in forced colors (My-Prompt-Manager-ubgi): outside them its fill,
 * bg-accent-selected, tells it apart from the other rounds' bg-subtle, and forced colors force both to
 * Canvas. Its edge is 2px wide where theirs is 1px (FILL_EDGE_FORCED_COLORS), inside its box
 */
export const TOP_RANK_FORCED_COLORS =
  'forced-colors:outline-solid forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[CanvasText]';

/**
 * The band behind a hovered column of Daily use or Time of day in forced colors (My-Prompt-Manager-ubgi),
 * whose fill, bg-muted, forced to Canvas there, drew nothing: a 1px edge in CanvasText 1px outside its
 * box, as a ranked row's track draws (CHART_TRACK_FORCED_COLORS). Outside the box, the pill it holds,
 * whose foot is on the band's bottom and whose sides can reach the band's, stays apart from the edge
 */
export const CHART_BAND_FORCED_COLORS = CHART_TRACK_FORCED_COLORS;

/**
 * The bar of a ghost tile in the empty Analytics, in forced colors (My-Prompt-Manager-ubgi): outside them a
 * fill, the color of a strong border, which forced colors force to Canvas, so it drew nothing. It is drawn
 * as every other ghost of the empty Analytics is, the ghost weekday bars and the tiles themselves: a dashed
 * edge 1.5px wide as theirs, in CanvasText, inside its box (the bar's size is set, so the edge takes no
 * room). Not a fill: one in CanvasText would read as a bar of data, as the bars of Analytics are drawn there
 */
export const GHOST_BAR_FORCED_COLORS =
  'forced-colors:border-[1.5px] forced-colors:border-dashed forced-colors:border-[CanvasText]';

/**
 * The Notification's pill in forced colors (My-Prompt-Manager-3l5a). It is drawn by its fill, bg-inverse, and
 * its shadow, shadow-toast, alone: forced colors force the fill to Canvas and drop the shadow, so it drew no
 * shape, and its text lay over the text under it, the Section header's where it floats. It draws the edge of
 * a shape drawn by its fill alone (FILL_EDGE_FORCED_COLORS): 1px in CanvasText inside its box, which takes no
 * room, so nothing moves; its action's own edge (src/popup.css) is 6px or more inside it. The pill never
 * takes the keyboard, so no focus utility of its own clears the edge's outline
 */
export const NOTIFICATION_FORCED_COLORS = FILL_EDGE_FORCED_COLORS;
