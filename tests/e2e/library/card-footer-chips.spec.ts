/**
 * E2E: the chips of a Prompt card's footer never collide (My-Prompt-Manager-n4bu)
 *
 * In a side panel 320px wide, the first card of the Library a new user sees after the Welcome had its
 * Category cut to two letters with no ellipsis, and its "2 variables" chip drawn over "Never used".
 * At each width a side panel takes (320 to 480) and in the popup (400 x 500), light and dark, every
 * card's footer is read from the page:
 * - the Category chip, the Variables chip, the use count, Copy and Share overlap none of the others,
 *   and all stay inside the card's padding;
 * - the Variables chip and the use count are whole at every size: the footer wraps them onto a line of
 *   their own rather than cut them (My-Prompt-Manager-y33a);
 * - only the Category may be cut, and with an ellipsis that shows. Chrome draws it only in the block
 *   container that holds the text's line, the nearest box around the text that is not inline (an
 *   `inline list-item` too), `display: contents` or a ruby; only when that box clips on either axis
 *   (`overflow-y-clip` alone does) with `text-overflow: ellipsis`; and only at the end of the line, on
 *   the right, so a text cut on the left has none there. Never in a flex, grid, table or `-webkit-box`
 *   box, whose text sits in a box of its own that clips nothing. A box further out that cuts the text
 *   ends none of it with an ellipsis: it cuts it mid-letter, so a badge `truncate` around a `block`
 *   span holding its name shows it cut (My-Prompt-Manager-hpcz), or hides whole an inline-block that
 *   holds it, its ellipsis before it. The box that draws it is wide enough for the first letter and
 *   the ellipsis;
 * - no text is cut above or below, where no ellipsis ever shows: a text that boxes clip (`truncate`)
 *   lies within each one's clip, 1px over at most; a chip shorter than its line (`truncate h-2`) has
 *   its glyphs cut, and the failure names each side cut and the box that cuts it
 *   (My-Prompt-Manager-1mjf). Every box that clips it, from the text up to its piece, cuts it in
 *   turn, so a chip `truncate h-2` around a `block truncate` span holding the text cuts it as much
 *   (My-Prompt-Manager-74vb);
 * - on each axis, what shows of a text once every box that clips it has cut it lies within its own
 *   piece: across, inside its content box; above and below, inside its border box, 1px over at most
 *   (My-Prompt-Manager-fh06). A text no box clips that runs past it (`whitespace-nowrap` with no
 *   `truncate`, or a chip too short for its line) is drawn past it, and so is a text that a box inside
 *   the piece clips further out than the piece: a chip `overflow-x-clip h-2` around a `block truncate`
 *   span holding it draws it whole over the line below (My-Prompt-Manager-hpcz). That is said apart
 *   from how the text is cut, but for a side the piece's own clip cuts within its border box, which
 *   that cut says once. Every text of today's footer has `truncate`: this guards a piece that loses it;
 * - a box clips nothing when it is inline (an `inline list-item` too), `display: contents`, a ruby or
 *   its text, or a table's row or row group, whatever its `overflow` or `contain`. Any other box clips an axis whose `overflow` is not
 *   `visible`, and both axes under paint containment (`contain: paint`, `strict` or `content`, or
 *   `content-visibility: auto`). It cuts where `overflow-clip-margin` puts it when its `overflow` is
 *   `clip` on both axes or paint contains it, and is hidden, auto or scroll on neither; at its padding
 *   box otherwise. So Chromium 158 paints them (My-Prompt-Manager-hpcz);
 * - not modeled: a text, or a box around it inside its piece, positioned `absolute` or `fixed` escapes
 *   the boxes between it and its containing block, which this spec still counts as cutting it. Such a
 *   box is never the one that holds the line, and every cut it makes past the slack is a failure, so
 *   the error can only fail a text that shows whole, not pass one that is cut. No footer piece
 *   positions its text;
 * - at 480px, where every Category has 6rem and more beside the rest, every footer stays on one line.
 * Screenshots of the side panel at 320 x 600, light and dark, in CARD_CHIPS_SCREENSHOTS
 * (test-results/card-footer-chips when unset), named for scripts/pr-assets.sh: the first card (the
 * 50-character Category), and the Product Pack's first Prompt as the Welcome's exit leaves it.
 */

import path from 'node:path';

import type { Page } from '@playwright/test';

import { PROMPT_LIMITS } from '../../../src/services/promptAdmission';
import type { Category, Prompt } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = process.env.CARD_CHIPS_SCREENSHOTS ?? 'test-results/card-footer-chips';

/** A Category name of the 50 characters a name may have (PROMPT_LIMITS.category, checked below) */
const LONG_CATEGORY = 'Customer research, interviews, and usability tests';

const categories: Category[] = [
  { id: 'research', name: LONG_CATEGORY, color: '#7C3AED' },
  { id: 'product', name: 'Product', color: '#2563EB' },
  { id: 'eng', name: 'Engineering', color: '#047857' },
];

const now = Date.now();

/** Newest first: the Library lists by last update, so the long Category is the first card */
const prompts: Prompt[] = [
  createPromptSeed({
    id: 'long-category',
    title: 'Interview guide for a discovery call',
    content: 'Write an interview guide about {{topic}} for {{persona}}, with ten open questions.',
    category: LONG_CATEGORY,
    updatedAt: now,
  }),
  // The first Prompt of the Welcome's Product Pack, as the exit leaves it: 2 Variables, never used
  createPromptSeed({
    id: 'product-prd',
    title: 'PRD from a rough idea',
    content: 'Act as a senior product manager.\n\nIdea: {{idea}}\nTarget users: {{target_users}}',
    category: 'Product',
    updatedAt: now - 1000,
  }),
  createPromptSeed({
    id: 'many-uses',
    title: 'Code review checklist',
    content: 'Review {{a}} {{b}} {{c}} {{d}} {{e}} {{f}} {{g}} {{h}} {{i}} {{j}} {{k}} {{l}}.',
    category: 'Engineering',
    usageCount: 1234,
    updatedAt: now - 2000,
  }),
  createPromptSeed({
    id: 'no-variables',
    title: 'Release notes',
    content: 'Turn these merged pull requests into release notes.',
    category: LONG_CATEGORY,
    usageCount: 18,
    updatedAt: now - 3000,
  }),
];

/** The pieces each card's footer shows, in the order of `prompts`: the last Prompt has no Variables */
const FOOTER_PIECES = prompts.map(({ id }) =>
  id === 'no-variables'
    ? ['Category', 'use count', 'Copy', 'Share']
    : ['Category', 'Variables', 'use count', 'Copy', 'Share']
);

const SIDE_PANEL_WIDTHS = [320, 360, 400, 480] as const;

/** One piece of a card's footer as the page lays it out */
interface FooterPiece {
  name: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** The text the piece shows, when it shows one */
  text: string | null;
  /** How the text fits across, and across only: whole, cut with an ellipsis that shows, or cut without one */
  fit: 'whole' | 'ellipsis' | 'cut' | null;
  /** Why a text cut across has no ellipsis that shows: each box that cuts it, where, and why it draws none */
  why: string | null;
  /**
   * Where the boxes that clip the text cut it above or below, which no ellipsis ever shows, whatever
   * its fit across: each side cut, how far and by which box, or null when it is cut on neither
   */
  cutAboveOrBelow: string | null;
  /** How far what shows of the text runs past its piece's content box across, or null when it does not */
  runsAcross: string | null;
  /** How far what shows of the text runs past its piece's border box above or below, or null when it does not */
  runsAboveOrBelow: string | null;
}

interface CardFooter {
  title: string;
  /** The card's box less its border and padding */
  content: { left: number; right: number };
  pieces: FooterPiece[];
}

/** Reads every card's footer: its pieces' boxes, and how each text fits in the box that cuts it */
const readFooters = (page: Page): Promise<CardFooter[]> =>
  page.getByTestId('prompt-card').evaluateAll((cards) => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');

    const widthOf = (text: string, element: Element): number => {
      if (context === null) {
        return 0;
      }
      context.font = getComputedStyle(element).font;
      return context.measureText(text).width;
    };

    type Axis = 'across' | 'down';
    /** Where a box starts and ends on one axis, in the viewport */
    interface Edges {
      start: number;
      end: number;
    }
    type VisualBox = 'border-box' | 'padding-box' | 'content-box';
    const SIDES = { across: ['left', 'right'], down: ['top', 'bottom'] } as const;

    /** An element's border, padding or content box on one axis */
    const edgesOf = (element: Element, visualBox: VisualBox, axis: Axis): Edges => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const inset = (side: string) =>
        (visualBox === 'border-box' ? 0 : Number.parseFloat(style.getPropertyValue(`border-${side}-width`))) +
        (visualBox === 'content-box' ? Number.parseFloat(style.getPropertyValue(`padding-${side}`)) : 0);
      const [first, last] = SIDES[axis];
      return { start: box[first] + inset(first), end: box[last] - inset(last) };
    };

    /**
     * Boxes that clip nothing, whatever their `overflow` or `contain`: an inline box (`inline list-item`
     * too), a box `display: contents` (it has none), a ruby or its text, a table's row or row group. So
     * Chromium 158 paints them (My-Prompt-Manager-hpcz)
     */
    const CLIPS_NOTHING =
      /^(?:inline|inline list-item|contents|ruby|ruby-text|table-row|table-(?:row|header|footer)-group)$/;
    /** Boxes whose text lies on a line of the block container around them. A ruby's text has a line of its own */
    const ON_A_LINE_AROUND = /^(?:inline|inline list-item|contents|ruby)$/;
    /** Boxes that hold their text in a box of their own that clips nothing, so never end it with an ellipsis */
    const NO_ELLIPSIS = /flex|grid|table(?!-cell|-caption)|-webkit-(?:inline-)?box/;

    /** Paint containment clips a box on both axes, its `overflow` visible or not */
    const paintContained = (style: CSSStyleDeclaration) =>
      /\b(?:paint|strict|content)\b/.test(style.contain) || style.contentVisibility === 'auto';

    /** Whether a box clips what overflows it on one axis */
    const clips = (box: Element, axis: Axis): boolean => {
      const style = getComputedStyle(box);
      return (
        !CLIPS_NOTHING.test(style.display) &&
        (style[axis === 'across' ? 'overflowX' : 'overflowY'] !== 'visible' || paintContained(style))
      );
    };

    /**
     * Where a box that clips cuts what overflows it on one axis: the box `overflow-clip-margin` names,
     * pushed out by its length, when its `overflow` is `clip` on both axes or paint contains it, and is
     * hidden, auto or scroll on neither; its padding box otherwise (`truncate`, `overflow-x-clip` alone)
     */
    const clipEdgesOf = (box: Element, axis: Axis): Edges => {
      const style = getComputedStyle(box);
      const scrolls = [style.overflowX, style.overflowY].some((overflow) => overflow !== 'visible' && overflow !== 'clip');
      if (scrolls || !(paintContained(style) || (style.overflowX === 'clip' && style.overflowY === 'clip'))) {
        return edgesOf(box, 'padding-box', axis);
      }
      const visualBox = /\b(?:border|padding|content)-box\b/.exec(style.overflowClipMargin)?.[0] as VisualBox | undefined;
      const margin = Number.parseFloat(/[\d.]+px/.exec(style.overflowClipMargin)?.[0] ?? '0');
      const edges = edgesOf(box, visualBox ?? 'padding-box', axis);
      return { start: edges.start - margin, end: edges.end + margin };
    };

    /** What shows of `shown` within a cut */
    const within = (shown: Edges, cut: Edges): Edges => ({
      start: Math.max(shown.start, cut.start),
      end: Math.min(shown.end, cut.end),
    });

    /** Each side where `shown` runs past `bound` by more than `slack`, as "3.0px below", joined by "and" */
    const sidesPast = (shown: Edges, bound: Edges, names: readonly [string, string], slack: number): string =>
      (
        [
          [names[0], bound.start - shown.start],
          [names[1], shown.end - bound.end],
        ] as const
      )
        .filter(([, past]) => past > slack)
        .map(([side, past]) => `${past.toFixed(1)}px ${side}`)
        .join(' and ');

    const span = ({ start, end }: Edges) => `${start.toFixed(1)} to ${end.toFixed(1)}`;

    /**
     * How a text node fits. Across, only the block container that holds the text's line ends it with an
     * ellipsis, at the end of the line, when it clips on either axis; a box further out that cuts it ends
     * none of it with one (My-Prompt-Manager-hpcz). Above and below, every box from the text up to its
     * piece that clips it cuts its glyphs, and no ellipsis ever shows that cut (My-Prompt-Manager-74vb). On each axis, what shows once every box has cut it must
     * lie within its piece, a box clipping it there or not (My-Prompt-Manager-hpcz). `truncate` clips
     * both axes; only `overflow-x-clip` or `overflow-y-clip` clips one
     */
    const fitOf = (
      piece: Element
    ): Pick<FooterPiece, 'text' | 'fit' | 'why' | 'cutAboveOrBelow' | 'runsAcross' | 'runsAboveOrBelow'> => {
      const walker = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node !== null && (node.textContent ?? '').trim() === '') {
        node = walker.nextNode();
      }
      if (node === null) {
        return { text: null, fit: null, why: null, cutAboveOrBelow: null, runsAcross: null, runsAboveOrBelow: null };
      }
      const text = node.textContent ?? '';
      const range = document.createRange();
      range.selectNodeContents(node);
      const laidOut = range.getBoundingClientRect();
      const across: Edges = { start: laidOut.left, end: laidOut.right };
      const down: Edges = { start: laidOut.top, end: laidOut.bottom };

      /** Every box from the text up to its piece, nearest first */
      const boxes: Element[] = [];
      for (let box = node.parentElement; box !== null && box !== piece.parentElement; box = box.parentElement) {
        boxes.push(box);
      }
      const nameOf = (box: Element) => {
        if (box === piece) {
          return 'the piece';
        }
        const classes = box.getAttribute('class');
        return `the <${box.tagName.toLowerCase()}${classes === null ? '' : ` class="${classes}"`}> inside it`;
      };
      /** The boxes that clip it on an axis, and what they let show of it there */
      const letShow = (clippers: Element[], axis: string, shown: Edges) =>
        clippers.length === 1
          ? `the box that clips it ${axis}, ${nameOf(clippers[0])}, lets it show ${span(shown)}`
          : `the boxes that clip it ${axis}, ${clippers.map(nameOf).join(' and ')}, let it show ${span(shown)}`;

      // Across. The box that holds the text's line is the nearest one that does not lay its text on a
      // line of the box around it. A flex item is never inline, so the piece holds it at the latest
      const line = boxes.find((box) => !ON_A_LINE_AROUND.test(getComputedStyle(box).display)) ?? piece;
      const acrossClippers = boxes.filter((box) => clips(box, 'across'));
      /** It ends the text with an ellipsis when it clips on either axis: `overflow-y-clip` alone does */
      const lineClips = clips(line, 'across') || clips(line, 'down');
      /** Each box that cuts it across with no ellipsis that shows, where, and why */
      const noEllipsis: string[] = [];
      let shownAcross = across;
      let ellipsis = false;
      /** The box whose cut ends what shows on each side, if one does */
      const cutBy: { start: Element | null; end: Element | null } = { start: null, end: null };
      const cutAt = (box: Element, cut: Edges) => {
        if (cut.start > shownAcross.start + 0.5) {
          cutBy.start = box;
        }
        if (cut.end < shownAcross.end - 0.5) {
          cutBy.end = box;
        }
        shownAcross = within(shownAcross, cut);
      };
      if (lineClips) {
        const style = getComputedStyle(line);
        const room = edgesOf(line, 'content-box', 'across');
        // The ellipsis ends the line, on the right (on the left in rtl); text past its other side is cut
        // there with none (My-Prompt-Manager-hpcz)
        const rtl = style.direction === 'rtl';
        const reasons: string[] = [];
        if ((rtl ? room.start - shownAcross.start : shownAcross.end - room.end) > 0.5) {
          const firstLetterAndEllipsis = widthOf(`${Array.from(text)[0] ?? ''}…`, line);
          if (style.textOverflow !== 'ellipsis') {
            reasons.push(`text-overflow is ${style.textOverflow}`);
          }
          if (NO_ELLIPSIS.test(style.display)) {
            reasons.push(`its box is ${style.display}, which holds its text in a box of its own that clips nothing`);
          }
          if (style.whiteSpace !== 'nowrap') {
            reasons.push(`white-space is ${style.whiteSpace}`);
          }
          if (room.end - room.start < firstLetterAndEllipsis - 0.5) {
            reasons.push(
              `${(room.end - room.start).toFixed(1)}px of room, under the ${firstLetterAndEllipsis.toFixed(1)}px of a letter and the ellipsis`
            );
          }
          if (reasons.length === 0) {
            ellipsis = true;
            shownAcross = rtl ? { start: room.start, end: shownAcross.end } : { start: shownAcross.start, end: room.end };
          }
        }
        if (clips(line, 'across')) {
          const cut = clipEdgesOf(line, 'across');
          const sides = sidesPast(shownAcross, cut, ['on the left', 'on the right'], 0.5);
          if (sides !== '') {
            const why = [
              ...((rtl ? cut.start - shownAcross.start : shownAcross.end - cut.end) > 0.5 ? reasons : []),
              ...((rtl ? shownAcross.end - cut.end : cut.start - shownAcross.start) > 0.5
                ? [`an ellipsis ends only the end of the line, on the ${rtl ? 'left' : 'right'}`]
                : []),
            ];
            noEllipsis.push(
              `${nameOf(line)} holds its line and cuts it ${sides}, at ${span(cut)}, the text ${span(shownAcross)}, with no ellipsis: ${why.join(', ')}`
            );
            cutAt(line, cut);
          }
        }
      }
      // A box further out than the one that holds the line ends none of the text with an ellipsis: it
      // cuts it mid-letter, or hides whole an inline-block that holds it, its ellipsis before it
      for (const box of acrossClippers.filter((clipper) => clipper !== line)) {
        const cut = clipEdgesOf(box, 'across');
        const sides = sidesPast(shownAcross, cut, ['on the left', 'on the right'], 0.5);
        if (sides !== '') {
          const again = ellipsis || cutBy.start !== null || cutBy.end !== null;
          noEllipsis.push(
            `${nameOf(box)} cuts it${again ? ' again' : ''} ${sides}, at ${span(cut)}, the text shown ${span(shownAcross)}, and ends none of it with an ellipsis: only the box that holds its line, ${nameOf(line)}, can${lineClips ? '' : ', and it clips on neither axis'}`
          );
          ellipsis = false;
          cutAt(box, cut);
        }
      }
      // What shows keeps to its piece's content box. A side the piece's own clip ends within its border
      // box is said once, by that cut. Every text of today's footer has `truncate`, so with no box that
      // clips it this guards a piece that loses it
      const ownAcross = edgesOf(piece, 'content-box', 'across');
      const pill = edgesOf(piece, 'border-box', 'across');
      const unsaid: Edges = {
        start:
          cutBy.start === piece && shownAcross.start >= pill.start
            ? Math.max(shownAcross.start, ownAcross.start)
            : shownAcross.start,
        end: cutBy.end === piece && shownAcross.end <= pill.end ? Math.min(shownAcross.end, ownAcross.end) : shownAcross.end,
      };
      const pastAcross = sidesPast(unsaid, ownAcross, ['left of', 'right of'], 0.5);
      let runsAcross: string | null = null;
      if (pastAcross !== '') {
        runsAcross =
          acrossClippers.length === 0
            ? `no box clips it across, and what shows of it, ${span(shownAcross)}, runs ${pastAcross} its piece's content box, ${span(ownAcross)}`
            : `${letShow(acrossClippers, 'across', shownAcross)}, which runs ${pastAcross} its piece's content box, ${span(ownAcross)}`;
      }

      // Above and below, every box that clips the text cuts its glyphs, the innermost cut on each side
      // showing; what shows keeps to its piece's border box, the pill drawn behind it. Either way 1px
      // over at most (My-Prompt-Manager-fh06): a text's box is its font's ascent and descent, which may
      // pass a line-height set tighter. Headless, as CI runs, the footer's 12px text has a 15px box, and
      // the closest fit, the use count (a 16px line with no padding), holds it flush with its top edge
      // and 1px inside its bottom one: its top has only the slack. Headed, the box is 14.5px, 0.5px
      // inside the top. Each side the text passes is named (My-Prompt-Manager-1mjf), with the box that
      // cuts it there (My-Prompt-Manager-74vb)
      const downClippers = boxes.filter((box) => clips(box, 'down'));
      let shownDown = down;
      let cutAboveOrBelow: string | null = null;
      if (downClippers.length > 0) {
        const cuts = downClippers.map((box) => ({ box, ...clipEdgesOf(box, 'down') }));
        const top = cuts.reduce((tightest, cut) => (cut.start > tightest.start ? cut : tightest));
        const bottom = cuts.reduce((tightest, cut) => (cut.end < tightest.end ? cut : tightest));
        const sides = (
          [
            ['above', top.start - down.start, top],
            ['below', down.end - bottom.end, bottom],
          ] as const
        )
          .filter(([, past]) => past > 1)
          .map(
            ([side, past, { box, start, end }]) =>
              `${past.toFixed(1)}px ${side} where ${nameOf(box)} cuts it, its cut ${span({ start, end })}`
          )
          .join(' and ');
        if (sides !== '') {
          cutAboveOrBelow = `it runs ${sides}; the text ${span(down)}`;
        }
        shownDown = within(down, { start: top.start, end: bottom.end });
      }
      const ownDown = edgesOf(piece, 'border-box', 'down');
      const pastDown = sidesPast(shownDown, ownDown, ['above', 'below'], 1);
      let runsAboveOrBelow: string | null = null;
      if (pastDown !== '') {
        runsAboveOrBelow =
          downClippers.length === 0
            ? `no box clips it above or below, and it runs ${pastDown} its piece's border box, ${span(ownDown)}, the text ${span(shownDown)}`
            : `${letShow(downClippers, 'above or below', shownDown)}, which runs ${pastDown} its piece's border box, ${span(ownDown)}`;
      }

      let fit: FooterPiece['fit'] = 'whole';
      if (noEllipsis.length > 0) {
        fit = 'cut';
      } else if (ellipsis) {
        fit = 'ellipsis';
      }
      return {
        text,
        fit,
        why: noEllipsis.length > 0 ? noEllipsis.join('; ') : null,
        cutAboveOrBelow,
        runsAcross,
        runsAboveOrBelow,
      };
    };

    return cards.map((card) => {
      const named = (name: string, element: Element | null): FooterPiece[] => {
        if (element === null) {
          return [];
        }
        const box = element.getBoundingClientRect();
        return [{ name, left: box.left, right: box.right, top: box.top, bottom: box.bottom, ...fitOf(element) }];
      };
      const footer = card.querySelector('[data-testid="prompt-card-footer"]');
      const usage = Array.from(footer?.querySelectorAll('span') ?? []).find((span) =>
        /^(Never used|\d+ uses?)$/.test((span.textContent ?? '').trim())
      );
      const content = edgesOf(card, 'content-box', 'across');
      return {
        title: card.querySelector('h3')?.getAttribute('aria-label') ?? '',
        content: { left: content.start, right: content.end },
        pieces: [
          ...named('Category', card.querySelector('[title^="Category: "]')),
          ...named('Variables', card.querySelector('[data-testid="prompt-variables-chip"]')),
          ...named('use count', usage ?? null),
          ...named('Copy', card.querySelector('button[aria-label^="Copy content of"]')),
          ...named('Share', card.querySelector('button[aria-label^="Share "]')),
        ],
      };
    });
  });

/**
 * Every overlap, piece outside the card's padding, text cut across with no ellipsis, text cut above or
 * below, text drawn past its piece (across, above or below, each said apart) and piece other than the
 * Category cut at all, as sentences
 */
const problemsOf = (footers: CardFooter[]): string[] =>
  footers.flatMap(({ title, content, pieces }) => {
    const problems: string[] = [];
    for (const piece of pieces) {
      if (piece.left < content.left - 0.5 || piece.right > content.right + 0.5) {
        problems.push(
          `${title}: ${piece.name} [${piece.left.toFixed(1)}, ${piece.right.toFixed(1)}] leaves the card's padding [${content.left.toFixed(1)}, ${content.right.toFixed(1)}]`
        );
      }
      const subject = `${title}: ${piece.name} "${piece.text ?? ''}"`;
      if (piece.fit === 'cut') {
        problems.push(`${subject} is cut with no ellipsis (${piece.why ?? ''})`);
      }
      if (piece.cutAboveOrBelow !== null) {
        problems.push(`${subject} is cut above or below (${piece.cutAboveOrBelow})`);
      }
      if (piece.runsAcross !== null) {
        problems.push(`${subject} is drawn past its piece across (${piece.runsAcross})`);
      }
      if (piece.runsAboveOrBelow !== null) {
        problems.push(`${subject} is drawn past its piece above or below (${piece.runsAboveOrBelow})`);
      }
      if (piece.fit === 'ellipsis' && piece.name !== 'Category') {
        problems.push(`${subject} is cut with an ellipsis: only the Category may be cut, the footer wraps the rest`);
      }
    }
    pieces.forEach((a, index) => {
      for (const b of pieces.slice(index + 1)) {
        const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (across > 0.5 && down > 0.5) {
          problems.push(`${title}: ${a.name} and ${b.name} overlap by ${across.toFixed(1)}px`);
        }
      }
    });
    return problems;
  });

const seed = (storage: ExtensionStorage, theme: 'light' | 'dark') =>
  seedLibrary(storage, { prompts, categories, settings: { theme } });

const openLibrary = async (page: Page, extensionId: string, surface: 'sidepanel' | 'popup', width: number, height: number) => {
  await page.setViewportSize({ width, height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface}.html`);
  await expect(page.getByTestId('prompt-card')).toHaveCount(prompts.length);
  await expect(page.getByTestId('prompt-card').first()).toContainText('Interview guide for a discovery call');
  // The cards rise in: read them at rest, and with the font they are drawn in. Scroll-driven
  // animations (the scroll lines) stay running with no input, and are left out
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .filter((animation) => animation.timeline === document.timeline)
      .every((animation) => animation.playState !== 'running')
  );
};

test.describe('Prompt card footer chips', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const width of SIDE_PANEL_WIDTHS) {
      test(`side panel ${String(width)} x 600 (${theme}): no chip overlaps another, all whole but the Category, cut with an ellipsis`, async ({ page, storage, extensionId }) => {
        await seed(storage, theme);
        await openLibrary(page, extensionId, 'sidepanel', width, 600);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);

        const footers = await readFooters(page);
        test.info().annotations.push({ type: 'footers', description: JSON.stringify(footers) });
        if (width === 320) {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `library-chips-sidepanel-320-${theme}.png`),
            animations: 'disabled',
          });
        }

        // Every piece is found on every card, so none of them passes by being missed. The first card
        // shows its Category, as long as a name may be, Variables and Never used, then Copy and Share
        expect(footers.map(({ pieces }) => pieces.map((piece) => piece.name))).toEqual(FOOTER_PIECES);
        expect(LONG_CATEGORY).toHaveLength(PROMPT_LIMITS.category);
        expect(footers[0].pieces.map((piece) => piece.text)).toEqual([LONG_CATEGORY, '2 variables', 'Never used', null, null]);
        expect(problemsOf(footers)).toEqual([]);

        // The Welcome's own case: the Product Pack's first Prompt, as the exit leaves it
        if (width === 320) {
          await page.getByTestId('prompt-card').nth(1).scrollIntoViewIfNeeded();
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `library-chips-pack-card-sidepanel-320-${theme}.png`),
            animations: 'disabled',
          });
        }

        // A footer wraps only for want of room: 480px leaves every Category 6rem and more beside the rest
        if (width === 480) {
          expect(footers.map(({ title }) => title)).toEqual(prompts.map(({ title }) => title));
          for (const { title, pieces } of footers) {
            const middles = pieces.map((piece) => (piece.top + piece.bottom) / 2);
            expect(Math.max(...middles) - Math.min(...middles), `${title}: one line`).toBeLessThan(1);
          }
        }
      });
    }

    test(`popup 400 x 500 (${theme}): no chip overlaps another, all whole but the Category, cut with an ellipsis`, async ({ page, storage, extensionId }) => {
      await seed(storage, theme);
      await openLibrary(page, extensionId, 'popup', 400, 500);

      const footers = await readFooters(page);
      test.info().annotations.push({ type: 'footers', description: JSON.stringify(footers) });
      expect(footers.map(({ pieces }) => pieces.map((piece) => piece.name))).toEqual(FOOTER_PIECES);
      expect(problemsOf(footers)).toEqual([]);
    });
  }
});
