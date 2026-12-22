// @vitest-environment node
/**
 * The motion tokens of the Atelier 1C design live once in tokens.css; the timers of the components
 * read their durations from motion.ts. This keeps the two in step.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { EASE, LIST_RISE_KEYFRAMES, MOTION } from '../motion';

const tokens = readFileSync(path.resolve(__dirname, '../tokens.css'), 'utf8');

describe('motion tokens', () => {
  it('defines the easings of the design', () => {
    expect(tokens).toContain(`--ease-sheet: ${EASE.sheet};`);
    expect(tokens).toContain(`--ease-sheet-out: ${EASE.sheetOut};`);
    expect(tokens).toContain(`--ease-spring: ${EASE.spring};`);
  });

  it.each([
    ['sheet-in', `sheet-in ${MOTION.sheetIn}ms var(--ease-sheet) both`],
    ['sheet-out', `sheet-out ${MOTION.sheetOut}ms var(--ease-sheet-out) both`],
    ['recede-in', `recede-in ${MOTION.sheetIn}ms var(--ease-sheet) both`],
    ['recede-out', `recede-out ${MOTION.sheetOut}ms var(--ease-sheet-out) both`],
    ['scrim-in', `scrim-in ${MOTION.sheetIn}ms var(--ease-sheet) both`],
    ['scrim-out', `scrim-out ${MOTION.sheetOut}ms var(--ease-sheet-out) both`],
    ['pop', `pop ${MOTION.pop}ms var(--ease-spring) both`],
    ['pop-check', `pop ${MOTION.popCheck}ms var(--ease-spring) both`],
    ['toast-in', `toast-in ${MOTION.toastIn}ms var(--ease-spring) both`],
    ['toast-mark', `pop ${MOTION.toastIn}ms var(--ease-spring) ${MOTION.toastMarkDelay}ms both`],
    ['category-sheet-in', `sheet-in ${MOTION.categorySheetIn}ms var(--ease-sheet) both`],
    ['category-sheet-out', `sheet-out ${MOTION.categorySheetOut}ms var(--ease-sheet) both`],
    ['backdrop-in', `backdrop-in ${MOTION.backdropIn}ms ease both`],
    ['backdrop-out', `backdrop-out ${MOTION.backdropOut}ms ease both`],
    ['category-pop', `pop ${MOTION.categoryPop}ms var(--ease-spring) both`],
    ['bar-grow', `bar-grow ${MOTION.barGrow}ms var(--ease-spring) both`],
    ['card-rise', `card-rise ${MOTION.cardRise}ms var(--ease-spring) both`],
    ['rank-fill', `fill-grow ${MOTION.rankFill}ms var(--ease-spring) both`],
    ['clear-pop', `pop ${MOTION.clearPop}ms var(--ease-spring) both`],
    ['list-rise', `${LIST_RISE_KEYFRAMES.first} ${MOTION.listRise}ms var(--ease-spring) both`],
    ['list-rise-again', `${LIST_RISE_KEYFRAMES.again} ${MOTION.listRise}ms var(--ease-spring) both`],
    ['empty-rise', `card-rise ${MOTION.emptyRise}ms var(--ease-spring) both`],
    ['float', `float ${MOTION.float}ms ease-in-out`],
    ['badge-pop', `pop ${MOTION.badgePop}ms var(--ease-spring) ${MOTION.badgePopDelay}ms both`],
    ['ghost-grow', `bar-grow ${MOTION.ghostGrow}ms var(--ease-spring) both`]
  ])('animate-%s runs for the duration motion.ts gives', (name, animation) => {
    expect(tokens).toContain(`--animate-${name}: ${animation};`);
  });

  it.each([
    ['forward', 'section-from-right'],
    ['back', 'section-from-left']
  ])('animate-section-%s slides the Section in on the Section curve, from the duration tokens', (name, keyframes) => {
    expect(tokens).toContain(`--ease-section: ${EASE.section};`);
    expect(tokens).toContain(`--duration-section: ${MOTION.sectionIn}ms;`);
    expect(tokens).toContain(`--animate-section-${name}: ${keyframes} var(--duration-section) var(--ease-section) backwards;`);
  });

  it('slides a Section 26px over the 450ms of the mockup, near instant under reduced motion', () => {
    expect(MOTION.sectionIn).toBe(450);
    expect(EASE.section).toBe('cubic-bezier(0.32, 0.72, 0, 1)');
    // Offset with left, not transform: a transformed Section would hold the fixed dialogs inside it
    expect(tokens).toMatch(/@keyframes section-from-right \{\s*from \{ opacity: 0; position: relative; left: 26px; \}\s*to \{ position: relative; left: 0; \}/);
    expect(tokens).toMatch(/@keyframes section-from-left \{\s*from \{ opacity: 0; position: relative; left: -26px; \}\s*to \{ position: relative; left: 0; \}/);
    const reduced = tokens.slice(tokens.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('--duration-section: 1ms;');
  });

  it('keeps the keyframes of the mockup', () => {
    for (const name of ['sheet-in', 'sheet-out', 'recede-in', 'recede-out', 'scrim-in', 'scrim-out', 'pop', 'toast-in', 'backdrop-in', 'backdrop-out']) {
      expect(tokens).toContain(`@keyframes ${name}`);
    }
  });

  it('gives the twins of the Library cards\' rise, which LibraryView names on their end, the same keyframes', () => {
    const body = (name: string) => new RegExp(`@keyframes ${name} \\{([^}]*\\}[^}]*\\})`).exec(tokens)?.[1];
    expect(body(LIST_RISE_KEYFRAMES.first)).toMatch(/from \{ opacity: 0; transform: translateY\(12px\); \}\s*to \{ opacity: 1; transform: none; \}/);
    expect(body(LIST_RISE_KEYFRAMES.again)).toBe(body(LIST_RISE_KEYFRAMES.first));
  });

  it('lets the sheet rise in 400ms, gently, and leave a little faster', () => {
    expect(MOTION.sheetIn).toBe(400);
    expect(MOTION.sheetOut).toBeLessThan(MOTION.sheetIn);
  });

  it('keeps the timing approved for the Category sheet: in 500ms, out 280ms, backdrop 300/280ms, pop 500ms', () => {
    expect(MOTION.categorySheetIn).toBe(500);
    expect(MOTION.categorySheetOut).toBe(280);
    expect(MOTION.backdropIn).toBe(300);
    expect(MOTION.backdropOut).toBe(280);
    expect(MOTION.categoryPop).toBe(500);
  });

  it('keeps the Analytics timing of the mockup: bars 800ms from 200ms by 60ms, cards 500ms at 100/180ms, fills 1s from 300ms by 90ms', () => {
    expect([MOTION.barGrow, MOTION.barDelay, MOTION.barStagger]).toEqual([800, 200, 60]);
    expect([MOTION.cardRise, MOTION.cardDelay, MOTION.cardDelay + MOTION.cardStagger]).toEqual([500, 100, 180]);
    expect([MOTION.rankFill, MOTION.rankDelay, MOTION.rankStagger]).toEqual([1000, 300, 90]);
    expect(tokens).toContain('@keyframes bar-grow');
    expect(tokens).toContain('@keyframes card-rise');
  });

  it('makes the Analytics animations near instant, with no delay, under reduced motion', () => {
    const popupCss = readFileSync(path.resolve(__dirname, '../../popup.css'), 'utf8');
    const reduced = popupCss.slice(popupCss.indexOf('@media (prefers-reduced-motion: reduce)'));
    for (const name of ['bar-grow', 'card-rise', 'rank-fill']) {
      expect(reduced).toContain(`.animate-${name}`);
    }
    expect(reduced).toMatch(/animation-duration: 1ms;\s*animation-delay: 0ms !important;/);
  });

  // WCAG 2.2.2 (Pause, Stop, Hide, Level A): what moves by itself beside text for more than 5s needs a
  // way to stop it. The empty Library stays on screen as long as the Library is empty, beside its
  // title and text: its card floats once, as the Welcome's do, and is at rest within 5s of showing
  // (My-Prompt-Manager-2dqm). The mockup's 5.4s loop would move for as long as the screen shows
  it('floats the card of the empty Library 8px up and back once, at rest within 5s of its display', () => {
    // One iteration (no count, not infinite) and no delay: it ends MOTION.float after the empty Library shows
    const float = /--animate-float: ([^;]*);/.exec(tokens)?.[1] ?? '';
    expect(float).toBe(`float ${MOTION.float}ms ease-in-out`);
    expect(MOTION.float).toBeLessThanOrEqual(5000);
    expect(tokens).toMatch(/@keyframes float \{\s*0%, 100% \{ transform: translateY\(0\); \}\s*50% \{ transform: translateY\(-8px\); \}/);
  });

  it('makes the empty states near instant under reduced motion, and keeps the card still', () => {
    const popupCss = readFileSync(path.resolve(__dirname, '../../popup.css'), 'utf8');
    const reduced = popupCss.slice(popupCss.indexOf('@media (prefers-reduced-motion: reduce)'));
    for (const name of ['card-rise', 'badge-pop', 'ghost-grow']) {
      expect(reduced).toContain(`.animate-${name}`);
    }
    expect(reduced).toMatch(/\.animate-float\s*\{\s*animation: none;/);
  });

  it('makes the Save pause the 620ms of the mockup', () => {
    expect(MOTION.savedPause).toBe(620);
  });
});

// --- What's new tiles (My-Prompt-Manager-d1g.6) ---
describe("What's new tiles motion", () => {
  it('a tile rises 12px with a fade over 550ms, on its softer spring, first at 180ms then 70ms apart', () => {
    expect([MOTION.tileRise, MOTION.tileDelay, MOTION.tileStagger]).toEqual([550, 180, 70]);
    expect(EASE.rise).toBe('cubic-bezier(0.34, 1.3, 0.64, 1)');
    expect(tokens).toContain(`--ease-rise: ${EASE.rise};`);
    expect(tokens).toContain(`--animate-tile-rise: card-rise ${MOTION.tileRise}ms var(--ease-rise) both;`);
    expect(tokens).toMatch(/@keyframes card-rise \{\s*from \{ opacity: 0; transform: translateY\(12px\); \}/);
  });

  it('a pressed tile springs over 300ms, and both are near instant, with no cascade, under reduced motion', () => {
    const popupCss = readFileSync(path.resolve(__dirname, '../../popup.css'), 'utf8');
    expect(MOTION.tilePress).toBe(300);
    expect(popupCss).toMatch(new RegExp(`@utility transition-tile \\{\\s*transition:\\s*scale ${MOTION.tilePress}ms var\\(--ease-spring\\),\\s*background-color 200ms;`));
    // The reduced-motion rules of the tiles' own block, wherever other blocks sit around it
    const block = popupCss.slice(popupCss.indexOf("/* --- What's new tiles"), popupCss.indexOf("/* --- end What's new tiles --- */"));
    const reduced = block.slice(block.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).not.toBe('');
    expect(reduced).toMatch(/\.animate-tile-rise \{\s*animation-duration: 1ms;\s*animation-delay: 0ms !important;/);
    expect(reduced).toMatch(/\.transition-tile \{\s*transition-duration: 1ms;/);
  });
});
// --- end What's new tiles ---

// --- Welcome frame (My-Prompt-Manager-ojz.7) ---
describe('Welcome frame motion', () => {
  const popupCss = readFileSync(path.resolve(__dirname, '../../popup.css'), 'utf8');
  /** The Welcome's own block of popup.css, wherever other blocks sit around it */
  const block = popupCss.slice(popupCss.indexOf('/* --- Welcome frame'), popupCss.indexOf('/* --- end Welcome frame --- */'));

  it('fades the screen in at the opening in 100ms, not the mockup\'s 500ms, so it is whole within the 200ms the Welcome has', () => {
    expect(MOTION.welcomeIn).toBe(100);
    expect(tokens).toContain(`--animate-welcome-in: backdrop-in ${MOTION.welcomeIn}ms ease both;`);
    expect(tokens).toMatch(/@keyframes backdrop-in \{\s*from \{ opacity: 0; \}\s*to \{ opacity: 1; \}/);
  });

  it("slides a step 26px in from the side it comes from with a fade, over 500ms on the Section curve (the mockup's cL and cR)", () => {
    expect(MOTION.welcomeStep).toBe(500);
    expect(EASE.section).toBe('cubic-bezier(0.32, 0.72, 0, 1)');
    expect(tokens).toContain(`--animate-welcome-step-forward: welcome-from-right ${MOTION.welcomeStep}ms var(--ease-section) both;`);
    expect(tokens).toContain(`--animate-welcome-step-back: welcome-from-left ${MOTION.welcomeStep}ms var(--ease-section) both;`);
    expect(tokens).toMatch(/@keyframes welcome-from-right \{\s*from \{ opacity: 0; transform: translateX\(26px\); \}\s*to \{ opacity: 1; transform: none; \}/);
    expect(tokens).toMatch(/@keyframes welcome-from-left \{\s*from \{ opacity: 0; transform: translateX\(-26px\); \}\s*to \{ opacity: 1; transform: none; \}/);
  });

  it('pops Back in over 350ms and widens the active dot over 450ms, on the spring; the primary button presses over 250ms', () => {
    expect([MOTION.welcomeBackPop, MOTION.welcomeDot, MOTION.welcomePress]).toEqual([350, 450, 250]);
    expect(tokens).toContain(`--animate-welcome-back-pop: pop ${MOTION.welcomeBackPop}ms var(--ease-spring) both;`);
    expect(block).toMatch(new RegExp(`@utility transition-welcome-dot \\{\\s*transition:\\s*width ${MOTION.welcomeDot}ms var\\(--ease-spring\\),`));
    expect(block).toMatch(new RegExp(`@utility transition-welcome-press \\{\\s*transition:\\s*scale ${MOTION.welcomePress}ms var\\(--ease-spring\\),`));
  });

  it('makes every animation and transition of the frame near instant, with no delay, under reduced motion', () => {
    const reduced = block.slice(block.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).not.toBe('');
    for (const name of ['welcome-in', 'welcome-step-forward', 'welcome-step-back', 'welcome-back-pop']) {
      expect(reduced).toContain(`.animate-${name}`);
    }
    expect(reduced).toMatch(/animation-duration: 1ms;\s*animation-delay: 0ms !important;/);
    expect(reduced).toMatch(/\.transition-welcome-dot,\s*\.transition-welcome-press \{\s*transition-duration: 1ms;/);
  });
});
// --- end Welcome frame ---

// --- Welcome steps (My-Prompt-Manager-ojz.8) ---
describe('Welcome steps motion', () => {
  const popupCss = readFileSync(path.resolve(__dirname, '../../popup.css'), 'utf8');
  /** The Welcome steps' own block of popup.css */
  const block = popupCss.slice(popupCss.indexOf('/* --- Welcome steps'), popupCss.indexOf('/* --- end Welcome steps --- */'));

  /** The Welcome steps' own block of tokens.css */
  const stepsTokens = tokens.slice(tokens.indexOf('/* --- Welcome steps'), tokens.indexOf('/* --- end Welcome steps --- */'));

  it("floats the three cards of step 1 8px up and back once, each at its own pace: 3.4s, 3.8s from 0.5s, 3s from 0.25s (the mockup's cFloat, which loops)", () => {
    expect([MOTION.welcomeFloatLeft, MOTION.welcomeFloatRight, MOTION.welcomeFloatCenter]).toEqual([3400, 3800, 3000]);
    expect([MOTION.welcomeFloatRightDelay, MOTION.welcomeFloatCenterDelay]).toEqual([500, 250]);
    // One iteration each: no count is written, and none is infinite
    expect(tokens).toContain(`--animate-welcome-float-left: float ${MOTION.welcomeFloatLeft}ms ease-in-out;`);
    expect(tokens).toContain(`--animate-welcome-float-right: float ${MOTION.welcomeFloatRight}ms ease-in-out ${MOTION.welcomeFloatRightDelay}ms;`);
    expect(tokens).toContain(`--animate-welcome-float-center: float ${MOTION.welcomeFloatCenter}ms ease-in-out ${MOTION.welcomeFloatCenterDelay}ms;`);
    expect(tokens).toMatch(/@keyframes float \{\s*0%, 100% \{ transform: translateY\(0\); \}\s*50% \{ transform: translateY\(-8px\); \}/);
  });

  it("types a letter every 85ms, holds the whole name 1.2s, twice, and blinks the caret once a second, four times (the mockup's TYPE and cBlink, which loop)", () => {
    expect([MOTION.welcomeTypeLetter, MOTION.welcomeTypePause, MOTION.welcomeTypings]).toEqual([85, 1200, 2]);
    expect([MOTION.welcomeCaretBlink, MOTION.welcomeCaretBlinks]).toEqual([1000, 4]);
    expect(tokens).toContain(`--animate-welcome-caret: welcome-blink ${MOTION.welcomeCaretBlink}ms steps(1) ${String(MOTION.welcomeCaretBlinks)};`);
    expect(tokens).toMatch(/@keyframes welcome-blink \{\s*0%, 49% \{ opacity: 1; \}\s*50%, 100% \{ opacity: 0; \}/);
  });

  // WCAG 2.2.2 Pause, Stop, Hide (Level A): motion that starts by itself beside the text ends within 5s
  it('nothing on a step moves for ever: no animation of the Welcome steps is infinite', () => {
    expect(stepsTokens).not.toBe('');
    expect(stepsTokens).not.toMatch(/infinite/);
  });

  it('everything that moves on a step by itself ends within 5s of the step showing', () => {
    expect(MOTION.welcomeMotionLimit).toBe(5000);
    const floats = [
      MOTION.welcomeFloatLeft,
      MOTION.welcomeFloatRight + MOTION.welcomeFloatRightDelay,
      MOTION.welcomeFloatCenter + MOTION.welcomeFloatCenterDelay
    ];
    for (const end of floats) {
      expect(end).toBeLessThanOrEqual(MOTION.welcomeMotionLimit);
    }
    expect(MOTION.welcomeCaretBlink * MOTION.welcomeCaretBlinks).toBeLessThanOrEqual(MOTION.welcomeMotionLimit);
    // The typing of BlankDemo: each typing but the last is followed by its hold (14 letters' time)
    const name = 'Claire, Head of Sales';
    const holdTicks = Math.round(MOTION.welcomeTypePause / MOTION.welcomeTypeLetter);
    const typingEnds = ((name.length + holdTicks) * (MOTION.welcomeTypings - 1) + name.length) * MOTION.welcomeTypeLetter;
    expect(typingEnds).toBe(4760);
    expect(typingEnds).toBeLessThanOrEqual(MOTION.welcomeMotionLimit);
    // The step slide, the dot, Back's pop and a Pack's check are shorter still
    for (const once of [MOTION.welcomeStep, MOTION.welcomeDot, MOTION.welcomeBackPop, MOTION.welcomeCheck]) {
      expect(once).toBeLessThanOrEqual(MOTION.welcomeMotionLimit);
    }
  });

  it("pops the check of a selected Pack over 450ms on the spring (the mockup's cPop)", () => {
    expect(MOTION.welcomeCheck).toBe(450);
    expect(tokens).toContain(`--animate-welcome-check: pop ${MOTION.welcomeCheck}ms var(--ease-spring) both;`);
  });

  it('under reduced motion nothing floats or blinks, and the check shows at once', () => {
    const reduced = block.slice(block.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).not.toBe('');
    expect(reduced).toMatch(
      /\.animate-welcome-float-left,\s*\.animate-welcome-float-right,\s*\.animate-welcome-float-center,\s*\.animate-welcome-caret \{\s*animation: none;/
    );
    expect(reduced).toMatch(/\.animate-welcome-check \{\s*animation-duration: 1ms;\s*animation-delay: 0ms !important;/);
  });
});
// --- end Welcome steps ---
