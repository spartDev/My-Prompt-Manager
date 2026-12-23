/**
 * E2E: Share keeps the keyboard while the Share code is written to the clipboard (My-Prompt-Manager-zowi).
 *
 * Share was `disabled` during the write, and Chrome takes the keyboard from a disabled button: Enter on
 * it left the keyboard on the page, there after "Share code copied" and after a clipboard refusal. It
 * now follows the Loading State of docs/DESIGN_GUIDELINES.md (`useBusyButton`).
 *
 * The clipboard is held from the page's first script: `navigator.clipboard.writeText` notes each code it
 * is given and waits until the test answers, so the busy state lasts as long as the test reads it. Enter
 * on Share shows the spinner and "Sharing <title>...", aria-disabled and never disabled, the keyboard on
 * it two frames after it shows, at full strength (its opacity times every ancestor's 1) with the busy
 * cursor, its ring whole and 3:1 or more against the surface beside it, read back from the pixels
 * (`focusedAsDrawn`), and no hover change. A press, Enter or Space meanwhile writes nothing more. Let
 * go, "Share code copied" shows with the idle Share, which keeps the keyboard and its ring; refused,
 * "Couldn't share Prompt" does, the same way. The probe of tests/e2e/utils/keyboardProbe.ts, started
 * before Enter, never finds the keyboard on the document.
 *
 * With the write done at once, as the real clipboard does it, the busy state ends between two repeats
 * of an Enter held on Share, which keeps the keyboard: held 0.6 s (a keydown and 15 repeats), it writes
 * once, and Share keeps the keyboard. A new Enter writes again; a Space held writes once, as it is let go.
 *
 * Light and dark, in the popup (400 x 600) and a side panel 320 x 600. Screenshots in
 * SHARE_BUSY_SCREENSHOTS (test-results/share-busy when unset): share-busy-<surface>-<theme>.png,
 * share-copied-<surface>-<theme>.png and share-refused-<surface>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { animationsDone, type DrawnFocus, focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { readWhileHovering } from '../utils/hover';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = process.env.SHARE_BUSY_SCREENSHOTS ?? 'test-results/share-busy';

const TITLE = 'Standup notes';

/** What a focus ring needs against the surface beside it (DESIGN_GUIDELINES, Color Contrast) */
const FOCUS_CONTRAST = 3;

/** focus-interactive: a 2px outline, 1px off the button */
const RING = { width: 2, offset: 1 };

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 600 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

/** What the page's clipboard records: each code it was given, and the answer to the write it holds */
interface HeldClipboard {
  writes: string[];
  answer?: (written: boolean) => void;
}

/** In the page, before its own scripts: every write to the clipboard waits until the test answers it */
const holdTheClipboard = (): void => {
  const state: HeldClipboard = { writes: [] };
  (window as Window & { __heldClipboard?: HeldClipboard }).__heldClipboard = state;
  Object.defineProperty(navigator.clipboard, 'writeText', {
    configurable: true,
    value: (text: string) => {
      state.writes.push(text);
      return new Promise<void>((resolve, reject) => {
        state.answer = (written) => {
          if (written) {
            resolve();
          } else {
            // As Chrome refuses a write the page may not make
            reject(new DOMException('Write permission denied.', 'NotAllowedError'));
          }
        };
      });
    }
  });
};

/**
 * In the page, before its own scripts: every write to the clipboard is noted and done at once, as the
 * real clipboard does it, without the system clipboard a headed run shares with the other tests
 */
const writeTheClipboardAtOnce = (): void => {
  const state: HeldClipboard = { writes: [] };
  (window as Window & { __heldClipboard?: HeldClipboard }).__heldClipboard = state;
  Object.defineProperty(navigator.clipboard, 'writeText', {
    configurable: true,
    value: (text: string) => {
      state.writes.push(text);
      return Promise.resolve();
    }
  });
};

/** How many repeats a key held 0.6 s sends, 40 ms apart, as the review's probe held Enter */
const REPEATS = 15;

/** Holds `key` down: its keydown, then REPEATS auto-repeats 40 ms apart, then lets it go */
const holdTheKey = async (page: Page, key: 'Enter' | 'Space'): Promise<void> => {
  await page.keyboard.down(key);
  for (let repeat = 0; repeat < REPEATS; repeat += 1) {
    await page.waitForTimeout(40);
    // A down of a key already down is its auto-repeat (`repeat: true`)
    await page.keyboard.down(key);
  }
  await page.keyboard.up(key);
};

const clipboardWrites = (page: Page): Promise<number> =>
  page.evaluate(() => (window as Window & { __heldClipboard?: HeldClipboard }).__heldClipboard?.writes.length ?? 0);

/** Answers the write the clipboard holds: written, or refused */
const answerTheClipboard = (page: Page, written: boolean): Promise<void> =>
  page.evaluate((answer) => { (window as Window & { __heldClipboard?: HeldClipboard }).__heldClipboard?.answer?.(answer); }, written);

/** Resolves after two animation frames of the page: whatever its next rendering update does has been done */
const afterTwoFrames = (page: Page): Promise<void> =>
  page.evaluate(() => new Promise<void>((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(); }); }); }));

/**
 * A press of the pointer on the middle of `locator`, as a person makes it. Playwright's click() waits
 * for a button to be enabled, and takes an aria-disabled one for disabled
 */
const pressWithThePointer = async (locator: Locator): Promise<void> => {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('The control to press is not on the screen');
  }
  await locator.page().mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};

/** Whether `locator` is under the pointer, and its fill there once its own transitions have ended */
const fillUnderThePointer = (locator: Locator) => () =>
  locator.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
    return { hovered: element.matches(':hover'), fill: getComputedStyle(element).backgroundColor };
  });

/** The control with the keyboard, as drawn (`focusedAsDrawn`), noted in the test's `focus` annotation */
const measureFocused = async (page: Page, label: string): Promise<DrawnFocus> => {
  const measured = await focusedAsDrawn(page);
  test.info().annotations.push({ type: 'focus', description: JSON.stringify({ label, ...measured }) });
  return measured;
};

/** Drawn at full strength, its ring whole, 2px wide and 1px off, and 3:1 or more against the surface beside it */
const expectRingDrawn = (measured: DrawnFocus, label: string): void => {
  const { opacity, ring, sides, contrast } = measured;
  expect.soft(opacity, `${label}: its opacity times its ancestors'`).toBe(1);
  expect.soft({ style: ring.style, width: ring.width, reach: ring.reach }, `${label}: its ring`).toEqual({ style: 'solid', width: RING.width, reach: RING.width + RING.offset });
  for (const side of sides) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
  expect.soft(contrast.lowest, `${label}: its ring ${contrast.ring} against ${contrast.surface}, at its lowest of ${String(contrast.samples)} points`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
};

/** The Notification, held under the pointer once its entrance has ended, so its timer cannot take it before the screenshot */
const holdTheNotification = async (page: Page, notification: Locator): Promise<void> => {
  await readWhileHovering(notification, async () => {
    await animationsDone(page);
    return notification.isVisible();
  }).toBe(true);
};

const screenshot = async (page: Page, name: string): Promise<void> => {
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`) });
};

test.describe('Share keeps the keyboard while its Share code is written (My-Prompt-Manager-zowi)', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      const open = async (page: Page, storage: Parameters<typeof seedLibrary>[0], extensionId: string, clipboard: () => void = holdTheClipboard) => {
        await seedLibrary(storage, {
          prompts: [createPromptSeed({ id: 'standup', title: TITLE, content: 'Summarize what I did yesterday and what I plan today.', category: 'Uncategorized' })],
          settings: { theme }
        });
        await page.addInitScript(clipboard);
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        const card = page.getByTestId('prompt-card');
        await expect(card).toHaveCount(1);
        return {
          share: card.getByRole('button', { name: `Share ${TITLE}`, exact: true }),
          sharing: card.getByRole('button', { name: `Sharing ${TITLE}...`, exact: true })
        };
      };

      /** Enter on Share, the write held: the busy Share, as drawn, with the keyboard */
      const pressAndReadBusy = async (page: Page, share: Locator, sharing: Locator): Promise<void> => {
        await share.focus();
        await page.mouse.move(1, 1);
        const fillAtRest = await share.evaluate((button) => getComputedStyle(button).backgroundColor);
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');

        await expect.poll(() => clipboardWrites(page)).toBe(1);
        await expect(sharing).toBeVisible();
        // Chrome moves the keyboard off a disabled button as it next updates the rendering
        await afterTwoFrames(page);
        await expect(sharing).toBeFocused();
        await expectNeverOnTheDocument(page, `"Sharing ${TITLE}..."`);
        await expect(sharing).toHaveAttribute('aria-disabled', 'true');
        expect(await sharing.evaluate((button) => (button as HTMLButtonElement).disabled), 'Share disabled').toBe(false);
        await expect(sharing.locator('.animate-spin')).toBeVisible();
        await expect(sharing.locator('svg')).toHaveCount(0);

        const busy = await measureFocused(page, 'Share, busy');
        expectRingDrawn(busy, 'Share, busy');
        expect.soft(busy.cursor, 'Share, busy: its cursor').toBe('wait');
        await screenshot(page, `share-busy-${surface.name}-${theme}`);

        // No hover change, and a press, Enter or Space writes nothing more
        await readWhileHovering(sharing, fillUnderThePointer(sharing)).toEqual({ hovered: true, fill: fillAtRest });
        await pressWithThePointer(sharing);
        await expect(sharing).toBeFocused();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Space');
        await afterTwoFrames(page);
        await expect(sharing).toBeFocused();
        expect(await clipboardWrites(page), 'the writes to the clipboard').toBe(1);
      };

      test(`Enter on Share keeps the keyboard through the write, "Sharing ${TITLE}..." aria-disabled at full strength, and after "Share code copied" (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        const { share, sharing } = await open(page, storage, extensionId);
        await pressAndReadBusy(page, share, sharing);

        await answerTheClipboard(page, true);

        const copied = page.getByRole('status').filter({ hasText: 'Share code copied' });
        await expect(copied).toBeVisible();
        await expect(copied).toContainText(TITLE);
        await expect(share).toBeFocused();
        await expect(share).not.toHaveAttribute('aria-disabled');
        await expect(share.locator('.animate-spin')).toHaveCount(0);
        await expectNeverOnTheDocument(page, `Share, "Share code copied"`);
        await holdTheNotification(page, copied);
        await screenshot(page, `share-copied-${surface.name}-${theme}`);

        await expect(share).toBeFocused();
        expectRingDrawn(await measureFocused(page, 'Share, its code copied'), 'Share, its code copied');
        expect(await clipboardWrites(page), 'the writes to the clipboard').toBe(1);
      });

      test(`Enter on Share keeps the keyboard through a write the clipboard refuses, and after "Couldn't share Prompt" (${surface.name}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Share failed', 'the test refuses the clipboard write it holds, as Chrome refuses a write the page may not make');
        const { share, sharing } = await open(page, storage, extensionId);
        await pressAndReadBusy(page, share, sharing);

        await answerTheClipboard(page, false);

        const refused = page.getByRole('alert').filter({ hasText: "Couldn't share Prompt" });
        await expect(refused).toBeVisible();
        await expect(refused).toContainText('Please try again.');
        await expect(share).toBeFocused();
        await expect(share).not.toHaveAttribute('aria-disabled');
        await expect(share.locator('.animate-spin')).toHaveCount(0);
        await expectNeverOnTheDocument(page, `Share, "Couldn't share Prompt"`);
        await holdTheNotification(page, refused);
        await screenshot(page, `share-refused-${surface.name}-${theme}`);

        await expect(share).toBeFocused();
        expectRingDrawn(await measureFocused(page, 'Share, its write refused'), 'Share, its write refused');
      });

      // Review round 1: a write that works ends the busy state at once, and Share keeps the keyboard, so
      // the repeats of an Enter held on it shared again each time it ended (16 writes for 0.6 s held)
      test(`an Enter held on Share shares once, its repeats ignored, and Share keeps the keyboard; a new Enter shares again, and a Space held shares once (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        const { share } = await open(page, storage, extensionId, writeTheClipboardAtOnce);
        await share.focus();
        await watchTheKeyboard(page);

        await holdTheKey(page, 'Enter');

        await expect(page.getByRole('status').filter({ hasText: 'Share code copied' })).toBeVisible();
        await afterTwoFrames(page);
        expect(await clipboardWrites(page), `the writes to the clipboard of an Enter held, with ${String(REPEATS)} repeats`).toBe(1);
        await expect(share).toBeFocused();
        await expect(share).not.toHaveAttribute('aria-disabled');
        await expectNeverOnTheDocument(page, 'Share, an Enter held');

        // Let go, a new Enter shares again
        await page.keyboard.press('Enter');
        await expect.poll(() => clipboardWrites(page)).toBe(2);
        await expect(share).toBeFocused();

        // Space acts as it is let go: once, however long it is held
        await holdTheKey(page, 'Space');
        await expect.poll(() => clipboardWrites(page)).toBe(3);
        await afterTwoFrames(page);
        expect(await clipboardWrites(page), `the writes to the clipboard of a Space held, with ${String(REPEATS)} repeats`).toBe(3);
        await expect(share).toBeFocused();
        expectRingDrawn(await measureFocused(page, 'Share, after an Enter and a Space held'), 'Share, after an Enter and a Space held');
      });
    }
  }
});
