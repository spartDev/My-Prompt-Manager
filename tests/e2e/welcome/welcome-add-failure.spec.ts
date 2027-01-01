/**
 * E2E: the failure Notification of a refused add of the Packs, on the built extension
 * (My-Prompt-Manager-ojz.20). The add is refused for real: the store filled past the 98% the
 * extension keeps free (tests/e2e/utils/storageFiller.ts).
 *
 * - AC1: its whole text shows, never cut: the message does not overflow its box (scrollWidth <=
 *   clientWidth; where the room is short it wraps onto a second line), in the popup (400 x 500) and in
 *   side panels of 320 x 500 and 360 x 600, light and dark. It covers neither the close button
 *   (visible, the topmost element at its center, a trial click lands on it) nor any control of the
 *   step (the Packs, the dots, Back, the primary button). It is an alert, and the keyboard stays on
 *   the primary button. Three screenshots, error-<surface>-<w>x<h>-<theme>.png, in
 *   WELCOME_FAILURE_SCREENSHOTS (test-results/welcome-add-failure when unset).
 * - AC3: it stays until the user acts: the same element, still there 10s after it shows with no
 *   input. Try again, the store still full, shows it again; with room again, Try again adds the
 *   Packs and the Welcome is done.
 *
 * AC2 (the first add refused, Try again adds the same Packs once each) and Start empty from the step:
 * the last describe of scenarios.spec.ts, "Every way out of the Welcome".
 *
 * My-Prompt-Manager-5lf, no stale Try again:
 * - AC1: a Pack toggled after a refused add hides the failure Notification, the keyboard stays on that
 *   Pack, and the primary button adds exactly the Packs on screen.
 * - AC2: in AC1's geometry above, the pill stands 8px or more from the step's title and covers no part
 *   of the brand (the logo and the name), at 320 x 500 and 400 x 500 too, light and dark.
 * - Round 2: a Pack toggled after a refused add moves nothing (the title, the text and every Pack stay
 *   put), and a double-click on Product's lower half leaves Writing selected, in the popup (400 x 500)
 *   and a side panel of 320 x 500, in light. Two screenshots, toggled-<surface>-<w>x<h>-<theme>.png.
 * - AC3: Enter on Try again, the add refused again: the keyboard is on the Try again of the failure
 *   Notification now on screen, its ring drawn whole, never on the body. One screenshot,
 *   error-try-again-refused-again-focus-popup-400x500-light.png.
 *
 * My-Prompt-Manager-o9ro, the keyboard as Try again leaves, in the popup (400 x 500) and a side panel
 * of 320 x 500, light and dark, the probe of tests/e2e/utils/keyboardProbe.ts started before the key:
 * - Enter held on Try again: the primary button has the keyboard while the add runs, then, refused
 *   again, the new Try again, `:focus-visible`; the repeats press nothing, so the add is refused once.
 *   With room, Enter on that Try again: the primary button, then the first card's Copy. Never on the
 *   document. Screenshots o9ro-refused-again-* and o9ro-done-*, two of each.
 * - Escape on Try again: the Notification closes and the primary button has the keyboard, its ring
 *   drawn whole at 3:1 or more, never on the document; Enter there tries again. Screenshots
 *   o9ro-escape-*, four.
 *
 * My-Prompt-Manager-f39l, in the popup (400 x 500) and a side panel of 320 x 500, light and dark: Back,
 * then ArrowLeft, pressed after the add is refused and before React renders its failure Notification
 * (by the page, as the refusal is logged: pressAsTheRefusalIsLogged), do nothing: it shows on the last
 * step, and the same press then moves back a step and hides it, there and at the last step again. Two
 * screenshots, f39l-<surface>-<w>x<h>-<theme>.png, the last step after that Back.
 *
 * My-Prompt-Manager-0sip, on the same surfaces: Back, a dot and ArrowLeft pressed while the Packs are
 * being added (the page holds the quota check of the add: holdTheNextAdd) do nothing. Back and the dots
 * wait, aria-disabled at full strength with the busy cursor, Back keeping the keyboard and its ring. The
 * add then refused, the failure Notification shows on the last step, where its Try again belongs; Back
 * then moves back a step and hides it. Four screenshots, 0sip-<surface>-<w>x<h>-<theme>.png, the step
 * during the add.
 *
 * 20 screenshots in all, in WELCOME_FAILURE_SCREENSHOTS: 3 error-*, 2 toggled-*, the one of 5lf AC3,
 * 8 o9ro-*, 2 f39l-* and 4 0sip-*.
 *
 * The tests that read nothing drawn in the colors of a theme run in light alone (ONE_THEME,
 * tests/e2e/utils/themes.ts), whatever the surfaces above say.
 */
import fs from 'node:fs/promises';

import type { Page, Worker } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { PACKS } from '../../../src/welcome/packs';
import { WELCOME_KEY } from '../../../src/welcome/storage';
import type { PromptPack } from '../../../src/welcome/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { type FocusRing, focusedAsDrawn, RING_TOLERANCE, ringSides } from '../utils/focusRing';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { backgroundWorker, emptyFiller, fillStorage } from '../utils/storageFiller';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.WELCOME_FAILURE_SCREENSHOTS ?? 'test-results/welcome-add-failure';

const MESSAGE = "Couldn't add the prompts";
const DEFAULT_COUNT = PACKS.filter((pack) => pack.defaultSelected).reduce((count, pack) => count + pack.prompts.length, 0);

const SURFACES = [
  { surface: 'popup', file: 'popup', width: 400, height: 500, close: 'Close' },
  { surface: 'sidepanel', file: 'sidepanel', width: 320, height: 500, close: 'Close side panel' },
  { surface: 'sidepanel', file: 'sidepanel', width: 360, height: 600, close: 'Close side panel' }
] as const;

type Theme = 'light' | 'dark';

const welcome = (page: Page) => page.getByTestId('welcome');
const primary = (page: Page) => page.getByTestId('welcome-primary');
const notification = (page: Page) => page.getByTestId('toast');
const tryAgain = (page: Page) => page.getByRole('alert').getByRole('button', { name: 'Try again' });
/** A Pack's toggle, named "Product 5 prompts" */
const packToggle = (page: Page, pack: PromptPack) => page.getByTestId('welcome-packs').getByRole('button', { name: new RegExp(`^${pack.name} `) });

const packNamed = (name: string): PromptPack => {
  const pack = PACKS.find((candidate) => candidate.name === name);
  if (!pack) {
    throw new Error(`No Pack named ${name}`);
  }
  return pack;
};

/** Tabs until Try again has the keyboard, as a keyboard user reaches it */
const tabToTryAgain = async (page: Page): Promise<void> => {
  for (let presses = 0; presses < 30; presses++) {
    if (await tryAgain(page).evaluate((button) => button === document.activeElement)) {
      break;
    }
    await page.keyboard.press('Tab');
  }
  await expect(tryAgain(page)).toBeFocused();
};

/** From now on, notes in the page each control that takes the keyboard, by its test id, name or text */
const watchTheLandings = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen: string[] = [];
    (window as Window & { __landings?: string[] }).__landings = seen;
    document.addEventListener('focusin', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      seen.push(target?.getAttribute('data-testid') ?? target?.getAttribute('aria-label') ?? target?.textContent?.trim() ?? 'unknown');
    });
  });

/** The controls that took the keyboard since watchTheLandings, in order */
const landings = (page: Page): Promise<string[]> => page.evaluate(() => (window as Window & { __landings?: string[] }).__landings ?? []);

/** From now on, counts in the page the failure Notifications that show, even one gone before the test looks */
const countTheFailures = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const count = { shown: 0 };
    (window as Window & { __failures?: { shown: number } }).__failures = count;
    const failure = '[data-testid="toast"][data-type="error"]';
    new MutationObserver((records) => {
      for (const node of records.flatMap((record) => [...record.addedNodes])) {
        if (node instanceof Element && (node.matches(failure) || node.querySelector(failure) !== null)) {
          count.shown += 1;
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });

/** Two frames of the page go by: the probe of keyboardProbe.ts reads the keyboard at each, past any passive effect */
const twoFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      })
  );

/** The failure Notifications shown since countTheFailures */
const failuresShown = (page: Page): Promise<number> => page.evaluate(() => (window as Window & { __failures?: { shown: number } }).__failures?.shown ?? -1);

/**
 * Arms a press for the next refused add, in the page: as the exit logs the refusal (Logger.error, its
 * message second, the first thing the exit does with it), a microtask presses Back or ArrowLeft once
 * the refusal is handled, before React renders its failure Notification in a later task of its
 * Scheduler (My-Prompt-Manager-f39l). No click or key of Playwright's can be timed into that window.
 * Notes whether an alert was in the document at the press (pressedWithAlert)
 */
const pressAsTheRefusalIsLogged = (page: Page, press: 'Back' | 'ArrowLeft'): Promise<void> =>
  page.evaluate((key) => {
    const state: { alertAtPress: boolean | null } = { alertAtPress: null };
    (window as Window & { __refusalPress?: typeof state }).__refusalPress = state;
    const log = console.error;
    console.error = (...args: unknown[]) => {
      log.apply(console, args);
      if (args[1] !== 'Could not add the Packs at the end of the Welcome') {
        return;
      }
      console.error = log;
      queueMicrotask(() => {
        state.alertAtPress = document.querySelector('[role="alert"]') !== null;
        if (key === 'ArrowLeft') {
          document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
          return;
        }
        const back = [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Back');
        if (!back) {
          throw new Error('No Back on the step to press');
        }
        back.click();
      });
    };
  }, press);

/** Whether an alert was in the document as the press armed by pressAsTheRefusalIsLogged came; null before it came */
const pressedWithAlert = (page: Page): Promise<boolean | null> =>
  page.evaluate(() => (window as Window & { __refusalPress?: { alertAtPress: boolean | null } }).__refusalPress?.alertAtPress ?? null);

/** What the patch of holdTheNextAdd records: whether the add waits, and the way to let it go */
interface HeldAdd {
  held: boolean;
  release?: () => void;
}

/** In the page, from now on: the next add of the Packs waits for the test at its quota check, the read of the bytes in use */
const holdTheNextAdd = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const state: HeldAdd = { held: false };
    (window as Window & { __heldAdd?: HeldAdd }).__heldAdd = state;
    const local = chrome.storage.local as unknown as { getBytesInUse: () => Promise<number> };
    const read = local.getBytesInUse.bind(chrome.storage.local);
    local.getBytesInUse = () => {
      local.getBytesInUse = read;
      state.held = true;
      return new Promise((resolve, reject) => {
        state.release = () => { read().then(resolve, reject); };
      });
    };
  });

const addHeld = (page: Page): Promise<boolean | undefined> => page.evaluate(() => (window as Window & { __heldAdd?: HeldAdd }).__heldAdd?.held);

const releaseTheAdd = (page: Page): Promise<void> => page.evaluate(() => { (window as Window & { __heldAdd?: HeldAdd }).__heldAdd?.release?.(); });

/** The pixels a pill and the step's title must keep between them (the guidelines' mb-2, "between related elements") */
const TITLE_GAP_PX = 8;

/** Resolves once every finite animation of the page has ended */
const animationsDone = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.timeline instanceof DocumentTimeline && animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Where the Notification, its message, the close button and the step's controls are */
const geometryOf = (page: Page, closeName: string) =>
  page.evaluate((name) => {
    const box = (element: Element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const pill = document.querySelector('[data-testid="toast"]');
    const message = document.querySelector('[data-testid="toast-message"]');
    const close = document.querySelector(`[data-testid="welcome"] header button[aria-label="${name}"]`);
    // The brand: the logo in its violet square and the name, the header's first part
    const brand = document.querySelector('[data-testid="welcome"] header > span');
    const title = document.querySelector('[data-testid="welcome"] [data-welcome-title]');
    if (!(pill instanceof HTMLElement) || !(message instanceof HTMLElement) || !(close instanceof HTMLElement)) {
      throw new Error('No Notification, message or close button on the page');
    }
    if (!(brand instanceof HTMLElement) || !(title instanceof HTMLElement)) {
      throw new Error('No brand or step title on the page');
    }
    // Every point of the brand drawn, about every 4px: each must be the brand's own, nothing over it
    const brandBox = box(brand);
    const brandCovered: string[] = [];
    for (let x = brandBox.left + 1; x < brandBox.right; x += 4) {
      for (let y = brandBox.top + 1; y < brandBox.bottom; y += 4) {
        const at = document.elementFromPoint(x, y);
        if (at === null || !brand.contains(at)) {
          brandCovered.push(`${x.toFixed(0)},${y.toFixed(0)}`);
        }
      }
    }
    const range = document.createRange();
    range.selectNodeContents(message);
    const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    const closeBox = box(close);
    const hit = document.elementFromPoint((closeBox.left + closeBox.right) / 2, (closeBox.top + closeBox.bottom) / 2);
    const style = getComputedStyle(message);
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      pill: box(pill),
      role: pill.getAttribute('role'),
      message: {
        text: message.textContent,
        scrollWidth: message.scrollWidth,
        clientWidth: message.clientWidth,
        scrollHeight: message.scrollHeight,
        clientHeight: message.clientHeight,
        textOverflow: style.textOverflow,
        whiteSpace: style.whiteSpace,
        lines
      },
      close: { ...closeBox, topmost: hit !== null && close.contains(hit), visibility: getComputedStyle(close).visibility },
      brand: { ...brandBox, text: brand.textContent, covered: brandCovered },
      title: box(title),
      // Every control of the step: the Packs, the dots, Back and the primary button; not the
      // Notification's own Try again, the pill being in the Welcome's flow (My-Prompt-Manager-5lf)
      controls: [...document.querySelectorAll('[data-testid="welcome"] button')]
        .filter((button) => !button.closest('header') && !pill.contains(button))
        .map((button) => ({ name: button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '', ...box(button) })),
      focused: document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null
    };
  }, closeName);

/** Opens the surface at the Welcome's last step, then fills the store so the add is refused */
const atLastStepWithStoreFull = async (page: Page, extensionId: string, file: string, width: number, height: number) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width, height });
  await page.goto(`chrome-extension://${extensionId}/src/${file}.html`);
  await expect(welcome(page)).toHaveAttribute('data-welcome-step', '2');
  await expect(primary(page)).toHaveText(`Add ${String(DEFAULT_COUNT)} prompts`);
  // The font in (Schibsted Grotesk swaps in), so a late swap does not move what is measured
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
};

interface StepLayout {
  title: Box;
  text: Box;
  packs: (Box & { name: string })[];
}

/** Where the last step's title, its text and every Pack are, in viewport pixels */
const stepLayoutOf = (page: Page): Promise<StepLayout> =>
  page.evaluate(() => {
    const box = (element: Element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const title = document.querySelector('[data-testid="welcome"] [data-welcome-title]');
    const text = title?.nextElementSibling;
    if (!title || !text) {
      throw new Error('No step title or text on the page');
    }
    return {
      title: box(title),
      text: box(text),
      packs: [...document.querySelectorAll('[data-testid="welcome-packs"] button')].map((pack) => ({ name: pack.textContent?.trim() ?? '', ...box(pack) }))
    };
  });

/** Every box of `now` within 0.5px of the same box in `then`, side by side */
const expectStill = (now: StepLayout, then: StepLayout, what: string): void => {
  const boxes = (layout: StepLayout): [string, Box][] => [['the title', layout.title], ['the text', layout.text], ...layout.packs.map((pack): [string, Box] => [pack.name, pack])];
  const was = new Map(boxes(then));
  expect(boxes(now).map(([name]) => name)).toEqual(boxes(then).map(([name]) => name));
  for (const [name, box] of boxes(now)) {
    for (const side of ['left', 'top', 'right', 'bottom'] as const) {
      const moved = box[side] - (was.get(name)?.[side] ?? Number.NaN);
      expect(Math.abs(moved), `${what}: ${name}'s ${side} moved by ${moved.toFixed(1)}px`).toBeLessThanOrEqual(0.5);
    }
  }
};

test.describe('The failure Notification of a refused add', () => {
  for (const { surface, file, width, height, close } of SURFACES) {
    for (const theme of ONE_THEME) {
      test(`AC1: its whole text shows, clear of the brand, the close button, the step's title and its controls, ${theme}, ${surface} ${String(width)} x ${String(height)}`, async ({ context, page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test fills the store, so the quota check refuses the add of the Packs');
        await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 }, settings: { ...DEFAULT_SETTINGS, theme } });
        await atLastStepWithStoreFull(page, extensionId, file, width, height);
        if (theme === 'dark') {
          await expect(page.locator('html')).toHaveClass(/\bdark\b/);
        } else {
          await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
        }
        await fillStorage(await backgroundWorker(context));

        await primary(page).click();

        await expect(notification(page)).toHaveAttribute('data-type', 'error');
        await expect(page.getByRole('alert')).toContainText(MESSAGE);
        await expect(page.getByRole('alert').getByRole('button', { name: 'Try again' })).toBeVisible();
        await animationsDone(page);
        const geometry = await geometryOf(page, close);
        const combination = `${theme}, ${surface} ${String(width)}x${String(height)}`;
        // From the pill to the step's title, whichever is above the other; negative where they overlap
        const titleGap = Math.max(geometry.title.top - geometry.pill.bottom, geometry.pill.top - geometry.title.bottom);
        console.log(`[welcome add failure] ${combination}: ${JSON.stringify({ pill: geometry.pill, message: geometry.message, close: geometry.close, brand: geometry.brand, title: geometry.title, titleGap })}`);
        test.info().annotations.push({
          type: 'geometry',
          description: `${combination}: pill ${geometry.pill.left.toFixed(1)}-${geometry.pill.right.toFixed(1)} x ${geometry.pill.top.toFixed(1)}-${geometry.pill.bottom.toFixed(1)}, message ${String(geometry.message.scrollWidth)}/${String(geometry.message.clientWidth)}px on ${String(geometry.message.lines)} line(s); close ${geometry.close.left.toFixed(1)}-${geometry.close.right.toFixed(1)}; brand ${geometry.brand.left.toFixed(1)}-${geometry.brand.right.toFixed(1)} x ${geometry.brand.top.toFixed(1)}-${geometry.brand.bottom.toFixed(1)}, ${String(geometry.brand.covered.length)} point(s) covered; title from ${geometry.title.top.toFixed(1)}, ${titleGap.toFixed(1)}px from the pill`
        });

        // Whole: the text as written, nothing of it past its box, no ellipsis
        expect(geometry.role).toBe('alert');
        expect(geometry.message.text).toBe(MESSAGE);
        expect(geometry.message.scrollWidth, 'the message overflows its box').toBeLessThanOrEqual(geometry.message.clientWidth);
        expect(geometry.message.scrollHeight, 'the message overflows its box downward').toBeLessThanOrEqual(geometry.message.clientHeight);
        expect(geometry.message.textOverflow).not.toBe('ellipsis');
        expect(geometry.pill.left).toBeGreaterThanOrEqual(0);
        expect(geometry.pill.right).toBeLessThanOrEqual(geometry.viewport.width);

        // The close button: not covered, the topmost element at its center, and a click lands on it
        expect(overlaps(geometry.pill, geometry.close), 'the Notification covers the close button').toBe(false);
        expect(geometry.close.topmost, 'the close button is the topmost element at its center').toBe(true);
        expect(geometry.close.visibility).toBe('visible');
        const closeButton = page.getByRole('button', { name: close, exact: true });
        await expect(closeButton).toBeVisible();
        await closeButton.click({ trial: true, timeout: 5_000 });

        // My-Prompt-Manager-5lf AC2: the brand whole, every point of it its own; the title 8px away or more
        expect(geometry.brand.text).toBe('My Prompt Manager');
        expect(overlaps(geometry.pill, geometry.brand), 'the Notification covers the brand').toBe(false);
        expect(geometry.brand.covered, 'points of the brand under another element').toEqual([]);
        expect(titleGap, `the Notification stands ${titleGap.toFixed(1)}px from the step's title`).toBeGreaterThanOrEqual(TITLE_GAP_PX);

        // No control of the step under it
        expect(geometry.controls.length).toBeGreaterThan(0);
        for (const control of geometry.controls) {
          expect(overlaps(geometry.pill, control), `the Notification covers ${control.name}`).toBe(false);
        }

        // The keyboard stays on the primary button, which tries again
        expect(geometry.focused).toBe('welcome-primary');

        await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
        // The pointer off the controls, so none shows its hover
        await page.mouse.move(2, height - 2);
        // Not animations: 'disabled', which would cancel the scroll-driven fade and line of the Packs
        await page.screenshot({ path: `${SCREENSHOTS_DIR}/error-${surface}-${String(width)}x${String(height)}-${theme}.png` });
      });
    }
  }

  // Review round 1 of My-Prompt-Manager-5lf, fix 2: once the failure has made room under the header, the
  // room stays while the step does, so the toggle that hides it moves nothing the pointer is on
  for (const { surface, file, width, height } of SURFACES.filter((candidate) => candidate.height === 500)) {
    for (const theme of ONE_THEME) {
      test(`5lf round 2: a Pack toggled after a refused add moves nothing: the title, the text and every Pack stay put, and a double-click on Product's lower half leaves Writing selected, ${theme}, ${surface} ${String(width)} x ${String(height)}`, async ({ context, page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test fills the store, so the quota check refuses the add of the Packs');
        const product = packNamed('Product');
        const writing = packNamed('Writing');
        await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 }, settings: { ...DEFAULT_SETTINGS, theme } });
        await atLastStepWithStoreFull(page, extensionId, file, width, height);
        const opening = await stepLayoutOf(page);
        await fillStorage(await backgroundWorker(context));
        await primary(page).click();
        await expect(page.getByRole('alert')).toContainText(MESSAGE);
        await animationsDone(page);
        const withFailure = await stepLayoutOf(page);

        // The double-click of the review, 12px above Product's bottom: both clicks must land on Product
        const aimed = withFailure.packs.find((pack) => pack.name.startsWith(`${product.name} `));
        if (!aimed) {
          throw new Error('No Product on the step');
        }
        const x = (aimed.left + aimed.right) / 2;
        const y = aimed.bottom - 12;
        expect(await page.evaluate(([pointX, pointY]) => document.elementFromPoint(pointX, pointY)?.closest('button')?.textContent?.trim() ?? null, [x, y])).toMatch(/^Product /);
        await page.mouse.dblclick(x, y);

        await expect(notification(page)).toHaveCount(0);
        // Toggled twice, Product is selected again; Writing, under it, untouched
        await expect(packToggle(page, product)).toHaveAttribute('aria-pressed', 'true');
        await expect(packToggle(page, writing)).toHaveAttribute('aria-pressed', 'true');
        await expect(primary(page)).toHaveText(`Add ${String(DEFAULT_COUNT)} prompts`);
        await animationsDone(page);
        const toggled = await stepLayoutOf(page);
        const combination = `${theme}, ${surface} ${String(width)}x${String(height)}`;
        console.log(`[welcome add failure] 5lf round 2, ${combination}: title top ${opening.title.top.toFixed(1)} at the opening, ${withFailure.title.top.toFixed(1)} with the failure, ${toggled.title.top.toFixed(1)} after the double-click; Product ${withFailure.packs[0]?.top.toFixed(1) ?? '?'}-${withFailure.packs[0]?.bottom.toFixed(1) ?? '?'} then ${toggled.packs[0]?.top.toFixed(1) ?? '?'}-${toggled.packs[0]?.bottom.toFixed(1) ?? '?'}`);
        test.info().annotations.push({ type: 'round 2', description: `${combination}: title ${opening.title.top.toFixed(1)} / ${withFailure.title.top.toFixed(1)} / ${toggled.title.top.toFixed(1)}` });
        expectStill(toggled, withFailure, 'after the double-click that hid the failure');

        await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
        await page.mouse.move(2, height - 2);
        await animationsDone(page);
        await page.screenshot({ path: `${SCREENSHOTS_DIR}/toggled-${surface}-${String(width)}x${String(height)}-${theme}.png` });

        // The room goes with the step: Back, then Next to the Packs again, and the step is where it was at the opening
        await page.getByRole('button', { name: 'Back' }).click();
        await expect(welcome(page)).toHaveAttribute('data-welcome-step', '1');
        await primary(page).click();
        await expect(welcome(page)).toHaveAttribute('data-welcome-step', '2');
        await animationsDone(page);
        expectStill(await stepLayoutOf(page), opening, 'back on the Packs after a step change');
      });
    }
  }

  // My-Prompt-Manager-f39l: a step change pressed after the add is refused, before React renders the
  // failure Notification, hid nothing, and React then rendered it over the step the Welcome moved to. The
  // step stays locked until that render (My-Prompt-Manager-0sip)
  for (const { surface, file, width, height } of SURFACES.filter((candidate) => candidate.height === 500)) {
    for (const theme of ONE_THEME) {
      test(`f39l: Back, then ArrowLeft, pressed after the add is refused and before its failure Notification renders, do nothing: it shows on the last step, and the same press then moves back a step and hides it, ${theme}, ${surface} ${String(width)} x ${String(height)}`, async ({ context, page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test fills the store, so the quota check refuses the add of the Packs');
        await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 }, settings: { ...DEFAULT_SETTINGS, theme } });
        await atLastStepWithStoreFull(page, extensionId, file, width, height);
        await fillStorage(await backgroundWorker(context));
        const combination = `${surface}-${String(width)}x${String(height)}-${theme}`;

        // The store stays full: each press of the primary button is refused
        for (const press of ['Back', 'ArrowLeft'] as const) {
          await pressAsTheRefusalIsLogged(page, press);
          await primary(page).click();

          await expect.poll(() => pressedWithAlert(page), `${press} queued as the exit logs the refusal`).not.toBeNull();
          expect(await pressedWithAlert(page), `${press} landed after React rendered the failure Notification: this test no longer presses in the window it guards`).toBe(false);
          await expect(page.getByRole('alert')).toContainText(MESSAGE);
          await expect(tryAgain(page)).toBeVisible();
          await animationsDone(page);
          await expect(welcome(page)).toHaveAttribute('data-welcome-step', '2');
          if (press === 'Back') {
            await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
            await page.mouse.move(2, height - 2);
            await page.screenshot({ path: `${SCREENSHOTS_DIR}/f39l-${combination}.png` });
            await page.getByRole('button', { name: 'Back', exact: true }).click();
          } else {
            await page.keyboard.press('ArrowLeft');
          }

          // Once it shows, the same press moves back a step and hides it
          await expect(welcome(page)).toHaveAttribute('data-welcome-step', '1');
          await expect(notification(page)).toHaveCount(0);

          // Next: the last step again, with no Notification
          await primary(page).click();
          await expect(welcome(page)).toHaveAttribute('data-welcome-step', '2');
          await expect(notification(page)).toHaveCount(0);
        }
      });
    }
  }

  // My-Prompt-Manager-0sip: the step changed during the add, and its refusal then showed the failure
  // Notification over the step the Welcome had moved to
  for (const { surface, file, width, height } of SURFACES.filter((candidate) => candidate.height === 500)) {
    for (const theme of ['light', 'dark'] as const satisfies readonly Theme[]) {
      test(`0sip: Back, a dot and ArrowLeft pressed while the Packs are being added do nothing, Back and the dots waiting; the add refused, its failure Notification shows on the last step, and Back then hides it, ${theme}, ${surface} ${String(width)} x ${String(height)}`, async ({ context, page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test fills the store, so the quota check refuses the add of the Packs');
        await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 }, settings: { ...DEFAULT_SETTINGS, theme } });
        await atLastStepWithStoreFull(page, extensionId, file, width, height);
        await fillStorage(await backgroundWorker(context));
        await holdTheNextAdd(page);
        const back = page.getByRole('button', { name: 'Back', exact: true });
        const dots = page.getByRole('group', { name: 'Steps' }).getByRole('button');

        await primary(page).click();
        await expect.poll(() => addHeld(page), 'the add waits at its quota check').toBe(true);

        // Forced: Playwright waits for a control to be enabled, which aria-disabled says it is not. Each press
        // is followed long enough for a step change to show
        const presses: readonly [string, () => Promise<void>][] = [
          ['the first dot', () => dots.first().click({ force: true })],
          ['Back', () => back.click({ force: true })],
          ['Enter on Back', () => page.keyboard.press('Enter')],
          ['ArrowLeft', () => page.keyboard.press('ArrowLeft')]
        ];
        for (const [name, press] of presses) {
          await press();
          await page.waitForTimeout(200);
          expect(await welcome(page).getAttribute('data-welcome-step'), `the step after ${name}, pressed during the add`).toBe('2');
        }
        // They wait as the Loading State says: the keyboard kept, at full strength, the busy cursor, no hover
        // fill on Back, which the pointer is on
        await expect(back).toBeFocused();
        for (const control of [back, ...(await dots.all())]) {
          await expect(control).toHaveAttribute('aria-disabled', 'true');
          await expect(control).toBeVisible();
          await expect(control).toHaveCSS('cursor', 'wait');
          await expect(control).toHaveCSS('opacity', '1');
        }
        await expect(back).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
        await animationsDone(page);
        await page.screenshot({ path: `${SCREENSHOTS_DIR}/0sip-${surface}-${String(width)}x${String(height)}-${theme}.png` });

        await releaseTheAdd(page);

        await expect(page.getByRole('alert')).toContainText(MESSAGE);
        await expect(tryAgain(page)).toBeVisible();
        await expect(welcome(page)).toHaveAttribute('data-welcome-step', '2');
        await expect(back).toBeFocused();
        for (const control of [back, ...(await dots.all())]) {
          await expect(control).not.toHaveAttribute('aria-disabled');
        }
        expect((await storage.get<Record<string, unknown>>(WELCOME_KEY))[WELCOME_KEY]).toEqual({ status: 'pending', step: 2 });

        await back.click();
        await expect(welcome(page)).toHaveAttribute('data-welcome-step', '1');
        await expect(notification(page)).toHaveCount(0);
      });
    }
  }

  test('AC3: it stays until the user acts: the same Notification 10s after it shows with no input; Try again with the store still full shows it again, with room adds the Packs', async ({ context, page, storage, extensionId, extensionErrors }) => {
    extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test fills the store, so the quota check refuses the add of the Packs');
    test.setTimeout(90_000);
    await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 } });
    await atLastStepWithStoreFull(page, extensionId, 'popup', 400, 500);
    const worker = await backgroundWorker(context);
    await fillStorage(worker);

    await primary(page).click();
    await expect(page.getByRole('alert')).toContainText(MESSAGE);
    // Marked, so the element 10s later is known to be the same one, never shown again
    const shownAt = await notification(page).evaluate((pill) => {
      pill.setAttribute('data-e2e-first', 'true');
      return performance.now();
    });

    await page.waitForTimeout(10_000);

    const still = await notification(page).evaluate((pill, from) => ({ same: pill.getAttribute('data-e2e-first') === 'true', after: performance.now() - from }), shownAt);
    console.log(`[welcome add failure] AC3: the failure Notification still on screen ${still.after.toFixed(0)}ms after it showed, the same element: ${String(still.same)}`);
    test.info().annotations.push({ type: 'AC3', description: `still there ${still.after.toFixed(0)}ms after it showed, same element: ${String(still.same)}` });
    expect(still.after).toBeGreaterThanOrEqual(10_000);
    expect(still.same).toBe(true);
    await expect(page.getByRole('alert')).toContainText(MESSAGE);
    await expect(welcome(page)).toHaveAttribute('data-welcome-step', '2');

    // Try again with the store still full: refused again, a failure Notification again
    await page.getByRole('alert').getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('[data-testid="toast"][data-e2e-first]')).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText(MESSAGE);
    await expect(page.getByRole('alert').getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(await storage.getPrompts()).toEqual([]);
    expect((await storage.get<Record<string, unknown>>(WELCOME_KEY))[WELCOME_KEY]).toEqual({ status: 'pending', step: 2 });

    // Room again: Try again adds the Packs; the failure is gone and the Welcome done
    await emptyFiller(worker);
    await page.getByRole('alert').getByRole('button', { name: 'Try again' }).click();
    await expect(welcome(page)).toHaveCount(0);
    await expect(page.getByTestId('prompt-card')).toHaveCount(DEFAULT_COUNT);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(notification(page)).toContainText(`${String(DEFAULT_COUNT)} prompts added`);
    await expect.poll(async () => (await storage.get<Record<string, unknown>>(WELCOME_KEY))[WELCOME_KEY]).toEqual({ status: 'done' });
  });

  test('5lf AC1: a Pack toggled after a refused add hides the failure Notification, the keyboard stays on that Pack, and the primary button adds exactly the Packs on screen', async ({ context, page, storage, extensionId, extensionErrors }) => {
    extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test fills the store, so the quota check refuses the add of the Packs');
    const product = packNamed('Product');
    const writing = packNamed('Writing');
    const hiring = packNamed('Hiring');
    await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 } });
    await atLastStepWithStoreFull(page, extensionId, 'popup', 400, 500);
    const titleTop = () => page.locator('[data-welcome-title]').evaluate((title) => title.getBoundingClientRect().top);
    const worker = await backgroundWorker(context);
    await fillStorage(worker);
    await primary(page).click();
    await expect(page.getByRole('alert')).toContainText(MESSAGE);
    await expect(tryAgain(page)).toBeVisible();
    await animationsDone(page);
    const withFailure = await titleTop();

    // Product, selected by default, unselected from the keyboard: its Try again was about Product and Writing
    await packToggle(page, product).focus();
    await page.keyboard.press('Space');

    await expect(packToggle(page, product)).toHaveAttribute('aria-pressed', 'false');
    await expect(notification(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(packToggle(page, product)).toBeFocused();
    // The Notification's room stays while the step does: the title has not moved (round 2 below has every box)
    expect(Math.abs((await titleTop()) - withFailure)).toBeLessThanOrEqual(0.5);

    // Writing unselected and Hiring selected: the screen offers Hiring alone
    await packToggle(page, writing).click();
    await packToggle(page, hiring).click();
    await expect(primary(page)).toHaveText(`Add ${String(hiring.prompts.length)} prompts`);
    await expect(notification(page)).toHaveCount(0);
    expect(await storage.getPrompts()).toEqual([]);

    // Room again: the primary button adds Hiring's Prompts, none of the refused selection's
    await emptyFiller(worker);
    await primary(page).click();
    await expect(welcome(page)).toHaveCount(0);
    await expect(page.getByTestId('prompt-card')).toHaveCount(hiring.prompts.length);
    await expect(notification(page)).toContainText(`${String(hiring.prompts.length)} prompts added`);
    const contents = (await storage.getPrompts()).map((prompt) => prompt.content).sort();
    expect(contents).toEqual(hiring.prompts.map((prompt) => prompt.content).sort());
    await expect.poll(async () => (await storage.get<Record<string, unknown>>(WELCOME_KEY))[WELCOME_KEY]).toEqual({ status: 'done' });
  });

  test("5lf AC3: Enter on Try again, the add refused again: the keyboard is on the new failure Notification's Try again, its ring drawn whole", async ({ context, page, storage, extensionId, extensionErrors }) => {
    extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test fills the store, so the quota check refuses the add of the Packs');
    await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 } });
    await atLastStepWithStoreFull(page, extensionId, 'popup', 400, 500);
    await fillStorage(await backgroundWorker(context));
    await primary(page).click();
    await expect(page.getByRole('alert')).toContainText(MESSAGE);
    // Marked, so the Notification after the second refusal is known to be another one
    await notification(page).evaluate((pill) => { pill.setAttribute('data-e2e-first', 'true'); });

    // The keyboard alone to Try again
    await tabToTryAgain(page);

    await page.keyboard.press('Enter');

    // Refused again, the store still full: another failure Notification, and the keyboard on its Try again
    await expect(page.locator('[data-testid="toast"][data-e2e-first]')).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText(MESSAGE);
    await expect(tryAgain(page)).toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body), 'the keyboard fell to the body').toBe(false);
    expect(await storage.getPrompts()).toEqual([]);
    await expect(welcome(page)).toHaveAttribute('data-welcome-step', '2');

    // Its ring, as drawn: 2px of the button's own color all around it (ring-2 ring-current on
    // :focus-visible). A box-shadow, which Chrome antialiases where the button starts between two
    // pixels (the pill is centered by half its width): at the sides only one of its 2px is then pure,
    // so each side is read for 1px of the ring's color within its 2px band
    await animationsDone(page);
    const drawn = await tryAgain(page).evaluate((button) => {
      const style = getComputedStyle(button);
      const rect = button.getBoundingClientRect();
      const reach = 2;
      return {
        focusVisible: button.matches(':focus-visible'),
        boxShadow: style.boxShadow,
        ring: {
          color: style.color,
          style: 'solid',
          width: 1,
          reach,
          radius: Math.min(parseFloat(style.borderTopLeftRadius) || 0, rect.width / 2, rect.height / 2) + reach,
          left: rect.left - reach,
          top: rect.top - reach,
          right: rect.right + reach,
          bottom: rect.bottom + reach
        } satisfies FocusRing
      };
    });
    const sides = await ringSides(page, drawn.ring);
    console.log(`[welcome add failure] 5lf AC3: Try again focused after the second refusal, :focus-visible ${String(drawn.focusVisible)}, box-shadow ${drawn.boxShadow}, ring sides ${JSON.stringify(sides)}`);
    expect(drawn.focusVisible, 'Try again matches :focus-visible').toBe(true);
    expect(drawn.boxShadow).toMatch(/0px 0px 0px 2px/);
    for (const side of sides) {
      expect(side.worst, `the ring's ${side.side} side`).toBeLessThanOrEqual(RING_TOLERANCE);
    }
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
    await page.screenshot({ path: `${SCREENSHOTS_DIR}/error-try-again-refused-again-focus-popup-400x500-light.png` });
  });
});

// My-Prompt-Manager-o9ro: Try again left with its Notification, pressed or closed by Escape, and the
// keyboard with it, on the document. The primary button, the same add, now takes it before it leaves
test.describe("The keyboard as the failure Notification's Try again leaves (My-Prompt-Manager-o9ro)", () => {
  const O9RO_SURFACES = [
    { surface: 'popup', file: 'popup', width: 400, height: 500 },
    { surface: 'sidepanel', file: 'sidepanel', width: 320, height: 500 }
  ] as const;
  /** focus-primary, the primary button's ring: a 2px outline, 2px off the button */
  const PRIMARY_RING = { width: 2, offset: 2 };
  /** A focus indicator against what is beside it (WCAG 2.2, 1.4.11) */
  const FOCUS_CONTRAST = 3;

  /** The Welcome at its last step in `theme`, the store full, the first add refused from the primary button */
  const refusedOnce = async (
    page: Page,
    { storage, extensionId, worker }: { storage: ExtensionStorage; extensionId: string; worker: Worker },
    { file, width, height, theme }: { file: string; width: number; height: number; theme: Theme }
  ): Promise<void> => {
    await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 }, settings: { ...DEFAULT_SETTINGS, theme } });
    await atLastStepWithStoreFull(page, extensionId, file, width, height);
    if (theme === 'dark') {
      await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    } else {
      await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
    }
    await fillStorage(worker);
    await primary(page).click();
    await expect(page.getByRole('alert')).toContainText(MESSAGE);
    await expect(tryAgain(page)).toBeVisible();
  };

  for (const { surface, file, width, height } of O9RO_SURFACES) {
    for (const theme of ONE_THEME) {
      const combination = `${surface}-${String(width)}x${String(height)}-${theme}`;

      test(`Enter held on Try again: the primary button while the add runs, then the new Try again once refused again, or the first card's Copy once done; never the document, ${theme}, ${surface} ${String(width)} x ${String(height)}`, async ({ context, page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test fills the store, so the quota check refuses the add of the Packs');
        const worker = await backgroundWorker(context);
        await refusedOnce(page, { storage, extensionId, worker }, { file, width, height, theme });
        // Marked, so the Notification after the second refusal is known to be another one
        await notification(page).evaluate((pill) => { pill.setAttribute('data-e2e-first', 'true'); });
        await tabToTryAgain(page);
        await watchTheKeyboard(page);
        await watchTheLandings(page);
        await countTheFailures(page);

        // Enter down on Try again, and held: refused again, the store still full
        await page.keyboard.down('Enter');

        await expect(page.locator('[data-testid="toast"][data-e2e-first]')).toHaveCount(0);
        await expect(page.getByRole('alert')).toContainText(MESSAGE);
        await expect(tryAgain(page)).toBeFocused();
        await twoFrames(page);
        await expectNeverOnTheDocument(page, 'the primary button while the add runs, then the new Try again');
        expect(await landings(page), 'the controls that took the keyboard, in order').toEqual(['welcome-primary', 'Try again']);
        expect(await tryAgain(page).evaluate((button) => button.matches(':focus-visible')), 'the new Try again matches :focus-visible').toBe(true);
        // Its repeats, once the new Try again has the keyboard, press it no more than they pressed the
        // primary button while the add ran
        await notification(page).evaluate((pill) => { pill.setAttribute('data-e2e-second', 'true'); });
        await page.keyboard.down('Enter');
        await page.keyboard.down('Enter');
        await page.keyboard.up('Enter');
        // Time for an add a repeat would start to be refused and show, as the first one was
        await page.waitForTimeout(500);
        expect(await failuresShown(page), 'failure Notifications shown since the press: one refusal, none from the repeats').toBe(1);
        await expect(page.locator('[data-testid="toast"][data-e2e-second]')).toHaveCount(1);
        await expect(tryAgain(page)).toBeFocused();
        await expectNeverOnTheDocument(page, 'the new Try again, the repeats let go');
        expect(await storage.getPrompts()).toEqual([]);
        await expect(welcome(page)).toHaveAttribute('data-welcome-step', '2');
        await animationsDone(page);
        await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
        await page.screenshot({ path: `${SCREENSHOTS_DIR}/o9ro-refused-again-${combination}.png` });

        // Room again: Enter on the new Try again adds the Packs
        await emptyFiller(worker);
        await watchTheKeyboard(page);
        await watchTheLandings(page);
        await page.keyboard.press('Enter');

        await expect(welcome(page)).toHaveCount(0);
        await expect(page.getByTestId('prompt-card')).toHaveCount(DEFAULT_COUNT);
        const copy = page.getByTestId('prompt-card').first().getByRole('button', { name: /^Copy content of / });
        await expect(copy).toBeFocused();
        await twoFrames(page);
        await expectNeverOnTheDocument(page, "the primary button while the add runs, then the first card's Copy");
        const copyName = await copy.getAttribute('aria-label');
        expect(await landings(page), 'the controls that took the keyboard, in order').toEqual(['welcome-primary', copyName]);
        await expect.poll(async () => (await storage.get<Record<string, unknown>>(WELCOME_KEY))[WELCOME_KEY]).toEqual({ status: 'done' });
        await animationsDone(page);
        await page.screenshot({ path: `${SCREENSHOTS_DIR}/o9ro-done-${combination}.png` });
      });
    }

    for (const theme of ['light', 'dark'] as const satisfies readonly Theme[]) {
      const combination = `${surface}-${String(width)}x${String(height)}-${theme}`;

      test(`Escape on Try again: the Notification closes and the primary button has the keyboard, its ring drawn whole, never the document, ${theme}, ${surface} ${String(width)} x ${String(height)}`, async ({ context, page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test fills the store, so the quota check refuses the add of the Packs');
        const worker = await backgroundWorker(context);
        await refusedOnce(page, { storage, extensionId, worker }, { file, width, height, theme });
        await tabToTryAgain(page);
        await watchTheKeyboard(page);
        await watchTheLandings(page);

        await page.keyboard.press('Escape');

        await expect(notification(page)).toHaveCount(0);
        await twoFrames(page);
        await expectNeverOnTheDocument(page, 'the primary button');
        await expect(primary(page)).toBeFocused();
        await expect(primary(page)).toHaveText(`Add ${String(DEFAULT_COUNT)} prompts`);
        expect(await landings(page), 'the controls that took the keyboard, in order').toEqual(['welcome-primary']);
        expect(await primary(page).evaluate((button) => button.matches(':focus-visible')), 'the primary button matches :focus-visible').toBe(true);
        const { opacity, ring, sides, contrast } = await focusedAsDrawn(page);
        test.info().annotations.push({ type: 'ring', description: JSON.stringify({ combination, opacity, ring, sides, contrast }) });
        expect(opacity, "the primary button's opacity times its ancestors'").toBe(1);
        expect({ style: ring.style, width: ring.width, reach: ring.reach }).toEqual({ style: 'solid', width: PRIMARY_RING.width, reach: PRIMARY_RING.width + PRIMARY_RING.offset });
        for (const side of sides) {
          expect(side.worst, `the primary button's ring, its ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
        }
        expect(contrast.lowest, `its ring ${contrast.ring} against ${contrast.surface}, at its lowest of ${String(contrast.samples)} points`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
        await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
        await page.screenshot({ path: `${SCREENSHOTS_DIR}/o9ro-escape-${combination}.png` });

        // Enter there tries again, the store still full: refused, and the primary button keeps the keyboard
        await page.keyboard.press('Enter');

        await expect(page.getByRole('alert')).toContainText(MESSAGE);
        await expect(primary(page)).toBeFocused();
        expect(await storage.getPrompts()).toEqual([]);
      });
    }
  }
});
