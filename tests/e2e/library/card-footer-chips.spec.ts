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
 * - no text is cut above or below, where no ellipsis ever shows: one its own box clips (`truncate`)
 *   lies within that box's padding box, where the clip falls, 1px over at most; a chip shorter than
 *   its line (`truncate h-2`) has its glyphs cut, and the failure names each side cut
 *   (My-Prompt-Manager-1mjf);
 * - a text that no box cuts is whole only if it is drawn within its own piece: across, inside its
 *   content box; above and below, inside its border box, 1px over at most (My-Prompt-Manager-fh06).
 *   One that runs past it (`whitespace-nowrap` with no `truncate`, or a chip too short for its line)
 *   is drawn over what lies beside it. Every text of today's footer has `truncate`: this guards a
 *   piece that loses it;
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
   * How the text fits across: whole, cut with an ellipsis that shows, cut without one, or drawn past
   * its piece where no box clips it (above or below as well)
   */
  fit: 'whole' | 'ellipsis' | 'cut' | 'overflows' | null;
  /** Why a cut text has no ellipsis that shows, or how far a text runs past its piece */
  why: string | null;
  /**
   * Where the box that clips the text cuts it above or below, which no ellipsis ever shows, whatever
   * its fit across: the sides cut and how far, or null when it is cut on neither
   */
  cutAboveOrBelow: string | null;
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

    const contentBox = (element: Element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const inset = (side: 'Left' | 'Right') =>
        Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) +
        Number.parseFloat(style.getPropertyValue(`padding-${side.toLowerCase()}`));
      return { left: box.left + inset('Left'), right: box.right - inset('Right') };
    };

    /** Where a box that clips cuts what overflows it above and below: its padding box, inside its border */
    const paddingBox = (element: Element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        top: box.top + Number.parseFloat(style.borderTopWidth),
        bottom: box.bottom - Number.parseFloat(style.borderBottomWidth),
      };
    };

    /**
     * How a text node fits. On each axis the nearest ancestor that clips it decides: across, it draws
     * the ellipsis or not; above and below, it cuts the glyphs, and no ellipsis ever shows that cut.
     * On an axis no box clips, the text is drawn whole wherever it runs, so it must lie within its own
     * piece. `truncate` clips both axes; only `overflow-x-clip` or `overflow-y-clip` clips one
     */
    const fitOf = (piece: Element): Pick<FooterPiece, 'text' | 'fit' | 'why' | 'cutAboveOrBelow'> => {
      const walker = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node !== null && (node.textContent ?? '').trim() === '') {
        node = walker.nextNode();
      }
      if (node === null) {
        return { text: null, fit: null, why: null, cutAboveOrBelow: null };
      }
      const text = node.textContent ?? '';
      const range = document.createRange();
      range.selectNodeContents(node);
      const laidOut = range.getBoundingClientRect();
      const parent = node.parentElement;
      const clipperOn = (axis: 'overflowX' | 'overflowY'): Element | null => {
        for (let box = parent; box !== null && box !== piece.parentElement; box = box.parentElement) {
          if (getComputedStyle(box)[axis] !== 'visible') {
            return box;
          }
        }
        return null;
      };
      /** Drawn past its piece where no box clips it, over what lies beside it */
      const runs: string[] = [];
      /** Why the box that clips it across cuts it with no ellipsis that shows */
      const noEllipsis: string[] = [];

      // Across, a text no box clips keeps to its piece's content box. Every text of today's footer
      // has `truncate`, so this guards a piece that loses it
      const acrossClipper = clipperOn('overflowX');
      let ellipsis = false;
      if (acrossClipper === null) {
        const own = contentBox(piece);
        const past = Math.max(own.left - laidOut.left, laidOut.right - own.right);
        if (past > 0.5) {
          runs.push(
            `no box clips it across, and it runs ${past.toFixed(1)}px past its piece's content box [${own.left.toFixed(1)}, ${own.right.toFixed(1)}]`
          );
        }
      } else {
        const room = contentBox(acrossClipper);
        if (laidOut.left < room.left - 0.5 || laidOut.right > room.right + 0.5) {
          const style = getComputedStyle(acrossClipper);
          const firstLetterAndEllipsis = widthOf(`${Array.from(text)[0] ?? ''}…`, acrossClipper);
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
          if (room.right - room.left < firstLetterAndEllipsis - 0.5) {
            reasons.push(
              `${(room.right - room.left).toFixed(1)}px of room, under the ${firstLetterAndEllipsis.toFixed(1)}px of a letter and the ellipsis`
            );
          }
          noEllipsis.push(...reasons);
          ellipsis = reasons.length === 0;
        }
      }

      // Above and below, the box that clips the text cuts its glyphs at its padding box; a text no box
      // clips keeps to its piece's border box, the pill drawn behind it. Either way 1px over at most
      // (My-Prompt-Manager-fh06): a text's box is its font's ascent and descent, which may pass a
      // line-height set tighter. Headless, as CI runs, the footer's 12px text has a 15px box, and the
      // closest fit, the use count (a 16px line with no padding), holds it flush with its top edge and
      // 1px inside its bottom one: its top has only the slack. Headed, the box is 14.5px, 0.5px inside
      // the top. Each side the text passes is named (My-Prompt-Manager-1mjf)
      const downClipper = clipperOn('overflowY');
      const frame = downClipper === null ? piece.getBoundingClientRect() : paddingBox(downClipper);
      const sides = (
        [
          ['above', frame.top - laidOut.top],
          ['below', laidOut.bottom - frame.bottom],
        ] as const
      )
        .filter(([, past]) => past > 1)
        .map(([side, past]) => `${past.toFixed(1)}px ${side}`)
        .join(' and ');
      const extents = `${frame.top.toFixed(1)} to ${frame.bottom.toFixed(1)}, the text ${laidOut.top.toFixed(1)} to ${laidOut.bottom.toFixed(1)}`;
      if (sides !== '' && downClipper === null) {
        runs.push(`no box clips it above or below, and it runs ${sides} its piece's border box, ${extents}`);
      }
      const cutAboveOrBelow =
        sides !== '' && downClipper !== null
          ? `it runs ${sides} the padding box of the box that clips it, which cuts it there: the padding box ${extents}`
          : null;

      if (runs.length > 0) {
        return { text, fit: 'overflows', why: [...runs, ...noEllipsis].join('; '), cutAboveOrBelow };
      }
      if (noEllipsis.length > 0) {
        return { text, fit: 'cut', why: noEllipsis.join('; '), cutAboveOrBelow };
      }
      return { text, fit: ellipsis ? 'ellipsis' : 'whole', why: null, cutAboveOrBelow };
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
      return {
        title: card.querySelector('h3')?.getAttribute('aria-label') ?? '',
        content: contentBox(card),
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
 * below, text drawn past its piece and piece other than the Category cut at all, as sentences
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
        problems.push(`${subject} is drawn over what lies beside it (${piece.why ?? ''})`);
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
