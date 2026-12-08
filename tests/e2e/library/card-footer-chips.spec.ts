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
 * - only the Category may be cut, and with an ellipsis that shows: the box that cuts it is a block
 *   container with `text-overflow: ellipsis` (a flex container never draws one), wide enough for its
 *   first letter and the ellipsis;
 * - no text is cut above or below, where no ellipsis ever shows: a text that boxes clip (`truncate`)
 *   lies within each one's clip, 1px over at most; a chip shorter than its line (`truncate h-2`) has
 *   its glyphs cut, and the failure names each side cut and the box that cuts it
 *   (My-Prompt-Manager-1mjf). Every box that clips it, from the text up to its piece, cuts it in
 *   turn, so a chip `truncate h-2` around a `block truncate` span holding the text cuts it as much
 *   (My-Prompt-Manager-74vb). A box clips at its padding box, or, with `overflow: clip` on both axes,
 *   where `overflow-clip-margin` puts it;
 * - across, a box further out than the one that ends the text with its ellipsis cuts it with none;
 * - the rule is per axis: on an axis no box clips, a text is whole only if it is drawn within its own
 *   piece: across, inside its content box; above and below, inside its border box, 1px over at most
 *   (My-Prompt-Manager-fh06). One that runs past it (`whitespace-nowrap` with no `truncate`, or a chip
 *   too short for its line) is drawn over what lies beside it, and that is said apart from how the
 *   other axis fits it. Every text of today's footer has `truncate`: this guards a piece that loses it;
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
  /**
   * How the text fits across, and across only: whole, cut with an ellipsis that shows, cut without
   * one, or drawn past its piece where no box clips it across
   */
  fit: 'whole' | 'ellipsis' | 'cut' | 'overflows' | null;
  /** Why a text cut across has no ellipsis that shows, or how far it runs past its piece across */
  why: string | null;
  /**
   * Where the boxes that clip the text cut it above or below, which no ellipsis ever shows, whatever
   * its fit across: each side cut, how far and by which box, or null when it is cut on neither
   */
  cutAboveOrBelow: string | null;
  /** How far a text no box clips above or below runs past its piece there, or null when it does not */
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
     * Where a box that clips cuts what overflows it on one axis: its padding box, or, on a box with
     * `overflow: clip` on both axes, the box `overflow-clip-margin` names, pushed out by its length.
     * Chrome draws that margin only with `overflow: clip` on both axes, or under paint containment
     * (`contain: paint`), which this spec does not model. No footer piece sets either today
     */
    const clipEdgesOf = (element: Element, axis: Axis): Edges => {
      const style = getComputedStyle(element);
      if (style.overflowX !== 'clip' || style.overflowY !== 'clip') {
        return edgesOf(element, 'padding-box', axis);
      }
      const visualBox = /\b(?:border|padding|content)-box\b/.exec(style.overflowClipMargin)?.[0] as VisualBox | undefined;
      const margin = Number.parseFloat(/[\d.]+px/.exec(style.overflowClipMargin)?.[0] ?? '0');
      const edges = edgesOf(element, visualBox ?? 'padding-box', axis);
      return { start: edges.start - margin, end: edges.end + margin };
    };

    /**
     * How a text node fits. Across, the nearest box that clips it draws the ellipsis or not, and a box
     * further out that cuts what that one shows cuts it with none. Above and below, every box from the
     * text up to its piece that clips it cuts its glyphs, so what shows is where all their cuts
     * overlap, and no ellipsis ever shows that cut (My-Prompt-Manager-74vb). On an axis no box clips,
     * the text is drawn whole wherever it runs, so on that axis it must lie within its own piece.
     * `truncate` clips both axes; only `overflow-x-clip` or `overflow-y-clip` clips one
     */
    const fitOf = (piece: Element): Pick<FooterPiece, 'text' | 'fit' | 'why' | 'cutAboveOrBelow' | 'runsAboveOrBelow'> => {
      const walker = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node !== null && (node.textContent ?? '').trim() === '') {
        node = walker.nextNode();
      }
      if (node === null) {
        return { text: null, fit: null, why: null, cutAboveOrBelow: null, runsAboveOrBelow: null };
      }
      const text = node.textContent ?? '';
      const range = document.createRange();
      range.selectNodeContents(node);
      const laidOut = range.getBoundingClientRect();
      const across: Edges = { start: laidOut.left, end: laidOut.right };
      const down: Edges = { start: laidOut.top, end: laidOut.bottom };
      const parent = node.parentElement;

      /** Every box from the text up to its piece that clips it on one axis, nearest first. An inline box clips nothing, whatever its `overflow` */
      const clippersOn = (axis: Axis): Element[] => {
        const clippers: Element[] = [];
        for (let box = parent; box !== null && box !== piece.parentElement; box = box.parentElement) {
          const style = getComputedStyle(box);
          if (style[axis === 'across' ? 'overflowX' : 'overflowY'] !== 'visible' && !/^(?:inline|contents)$/.test(style.display)) {
            clippers.push(box);
          }
        }
        return clippers;
      };
      const nameOf = (box: Element) => {
        if (box === piece) {
          return 'the piece';
        }
        const classes = box.getAttribute('class');
        return `the <${box.tagName.toLowerCase()}${classes === null ? '' : ` class="${classes}"`}> inside it`;
      };
      const span = ({ start, end }: Edges) => `${start.toFixed(1)} to ${end.toFixed(1)}`;

      /** Drawn past its piece across where no box clips it, over what lies beside it */
      const runs: string[] = [];
      /** Why the boxes that clip it across cut it with no ellipsis that shows */
      const noEllipsis: string[] = [];

      // Across, a text no box clips keeps to its piece's content box. Every text of today's footer
      // has `truncate`, so this guards a piece that loses it
      const [nearest, ...further] = clippersOn('across');
      let ellipsis = false;
      if (nearest === undefined) {
        const own = edgesOf(piece, 'content-box', 'across');
        const past = Math.max(own.start - across.start, across.end - own.end);
        if (past > 0.5) {
          runs.push(
            `no box clips it across, and it runs ${past.toFixed(1)}px past its piece's content box [${own.start.toFixed(1)}, ${own.end.toFixed(1)}]`
          );
        }
      } else {
        const room = edgesOf(nearest, 'content-box', 'across');
        /** What the nearest box lets show: up to its ellipsis, or to where it cuts */
        let shown = across;
        if (across.start < room.start - 0.5 || across.end > room.end + 0.5) {
          const style = getComputedStyle(nearest);
          const firstLetterAndEllipsis = widthOf(`${Array.from(text)[0] ?? ''}…`, nearest);
          const reasons: string[] = [];
          if (style.textOverflow !== 'ellipsis') {
            reasons.push(`text-overflow is ${style.textOverflow}`);
          }
          if (/flex|grid/.test(style.display)) {
            reasons.push(`its box is ${style.display}, which draws no ellipsis`);
          }
          if (style.whiteSpace !== 'nowrap') {
            reasons.push(`white-space is ${style.whiteSpace}`);
          }
          if (room.end - room.start < firstLetterAndEllipsis - 0.5) {
            reasons.push(
              `${(room.end - room.start).toFixed(1)}px of room, under the ${firstLetterAndEllipsis.toFixed(1)}px of a letter and the ellipsis`
            );
          }
          noEllipsis.push(...reasons);
          ellipsis = reasons.length === 0;
          const cut = ellipsis ? room : clipEdgesOf(nearest, 'across');
          shown = { start: Math.max(across.start, cut.start), end: Math.min(across.end, cut.end) };
        }
        // A box further out that cuts what the nearest one shows draws no ellipsis there
        for (const box of further) {
          const cut = clipEdgesOf(box, 'across');
          const sides = (
            [
              ['on the left', cut.start - shown.start],
              ['on the right', shown.end - cut.end],
            ] as const
          )
            .filter(([, past]) => past > 0.5)
            .map(([side, past]) => `${past.toFixed(1)}px ${side}`)
            .join(' and ');
          if (sides !== '') {
            noEllipsis.push(`${nameOf(box)} cuts it again ${sides}, at ${span(cut)}, the text shown ${span(shown)}`);
            ellipsis = false;
          }
        }
      }

      // Above and below, every box that clips the text cuts its glyphs, the cut nearest the text on each
      // side showing; a text no box clips keeps to its piece's border box, the pill drawn behind it.
      // Either way 1px over at most (My-Prompt-Manager-fh06): a text's box is its font's ascent and
      // descent, which may pass a line-height set tighter. Headless, as CI runs, the footer's 12px text
      // has a 15px box, and the closest fit, the use count (a 16px line with no padding), holds it flush
      // with its top edge and 1px inside its bottom one: its top has only the slack. Headed, the box is
      // 14.5px, 0.5px inside the top. Each side the text passes is named (My-Prompt-Manager-1mjf), with
      // the box that cuts it there (My-Prompt-Manager-74vb)
      const downClippers = clippersOn('down');
      let cutAboveOrBelow: string | null = null;
      let runsAboveOrBelow: string | null = null;
      if (downClippers.length === 0) {
        const own = edgesOf(piece, 'border-box', 'down');
        const sides = (
          [
            ['above', own.start - down.start],
            ['below', down.end - own.end],
          ] as const
        )
          .filter(([, past]) => past > 1)
          .map(([side, past]) => `${past.toFixed(1)}px ${side}`)
          .join(' and ');
        if (sides !== '') {
          runsAboveOrBelow = `no box clips it above or below, and it runs ${sides} its piece's border box, ${span(own)}, the text ${span(down)}`;
        }
      } else {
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
      }

      const aboveOrBelow = { cutAboveOrBelow, runsAboveOrBelow };
      if (runs.length > 0) {
        return { text, fit: 'overflows', why: runs.join('; '), ...aboveOrBelow };
      }
      if (noEllipsis.length > 0) {
        return { text, fit: 'cut', why: noEllipsis.join('; '), ...aboveOrBelow };
      }
      return { text, fit: ellipsis ? 'ellipsis' : 'whole', why: null, ...aboveOrBelow };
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
      if (piece.fit === 'overflows') {
        problems.push(`${subject} is drawn over what lies beside it across (${piece.why ?? ''})`);
      }
      if (piece.runsAboveOrBelow !== null) {
        problems.push(`${subject} is drawn over what lies above or below it (${piece.runsAboveOrBelow})`);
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
