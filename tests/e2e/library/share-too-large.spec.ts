/**
 * E2E: a Prompt too large to share says why and what to do (My-Prompt-Manager-lmur).
 *
 * A Prompt of 20,000 CJK characters, the most content Admission admits, makes a Share code
 * of some 81,000 characters, twice the longest one may be (PROMPT_SHARING_SIZE_LIMITS.ENCODED_MAX): the
 * encoder refuses it, with the code size_limit_exceeded. No retry can mend that, so the Notification
 * says "Prompt too large to share" and "Shorten it.", where it said "Couldn't share Prompt" and
 * "Please try again.".
 *
 * Share is pressed with Enter and keeps the keyboard. The Notification is a failure (`role="alert"`),
 * held under the pointer while it is read as drawn, light and dark:
 * - in the popup (400 x 600) and a side panel 400 x 600: on one line, neither text cut;
 * - in a side panel 320 x 600: laid out whole (My-Prompt-Manager-2dqm), the sub on a line of its own
 *   under the message, every line inside the pill.
 * In the side panel no pixel of the close button hit-tests to the Notification.
 *
 * Screenshots, with the measures beside them, `<surface>-<width>-<theme>.png` and `.json`, in
 * SHARE_TOO_LARGE_SCREENSHOTS (test-results/share-too-large when unset).
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { PROMPT_LIMITS } from '../../../src/services/promptAdmission';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { readWhileHovering } from '../utils/hover';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = process.env.SHARE_TOO_LARGE_SCREENSHOTS ?? 'test-results/share-too-large';

const HEIGHT = 600;
const MESSAGE = 'Prompt too large to share';
const SUB = 'Shorten it.';
const TITLE = 'Field notes, Kyoto';

/** The side panel's close button, in the header of every Section */
const CLOSE = '[data-testid="close-modal"][aria-label="Close side panel"]';

/** 20,000 CJK characters, the most content Admission admits: no Share code can carry them */
const tooLargeToShare = (): string => {
  let seed = 1;
  return Array.from({ length: PROMPT_LIMITS.content }, () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return String.fromCharCode(0x4E_00 + (seed % 20_000));
  }).join('');
};

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A text of the pill as drawn: its box, what overflows it, and the box of each line of its text */
interface TextAsDrawn {
  text: string;
  box: Box;
  overflowX: number;
  overflowY: number;
  lines: Box[];
}

interface PillAsDrawn {
  pill: Box & { width: number; height: number };
  message: TextAsDrawn | null;
  sub: TextAsDrawn | null;
}

const pillAsDrawn = (page: Page): Promise<PillAsDrawn> =>
  page.getByTestId('toast').evaluate((pill) => {
    const boxOf = (rect: DOMRect): Box => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
    const read = (testId: string): TextAsDrawn | null => {
      const element = pill.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
      if (!element) {
        return null;
      }
      // Each line of the text where it is laid out, past a box that clips it included
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines: Box[] = [];
      for (const rect of range.getClientRects()) {
        const last = lines.at(-1);
        if (last && Math.abs(last.top - rect.top) < 1) {
          last.left = Math.min(last.left, rect.left);
          last.right = Math.max(last.right, rect.right);
          last.bottom = Math.max(last.bottom, rect.bottom);
        } else {
          lines.push(boxOf(rect));
        }
      }
      return {
        text: element.textContent ?? '',
        box: boxOf(element.getBoundingClientRect()),
        overflowX: element.scrollWidth - element.clientWidth,
        overflowY: element.scrollHeight - element.clientHeight,
        lines
      };
    };
    const { left, top, right, bottom, width, height } = pill.getBoundingClientRect();
    return { pill: { left, top, right, bottom, width, height }, message: read('toast-message'), sub: read('toast-sub') };
  });

/**
 * The pill as drawn once its entrance has ended, the pointer put back on it before each read: it stops
 * the failure's 6s, and a headed run can take it away (tests/e2e/utils/hover.ts)
 */
const pillHeld = async (page: Page, notification: Locator): Promise<PillAsDrawn> => {
  let drawn: PillAsDrawn | null = null;
  await readWhileHovering(notification, async () => {
    await animationsDone(page);
    drawn = await pillAsDrawn(page);
    return drawn.message !== null;
  }).toBe(true);
  if (!drawn) {
    throw new Error('The Notification was not read');
  }
  return drawn;
};

/** The pixels of the side panel's close button that hit-test to the Notification, of all its pixels */
const closePixelsUnderTheNotification = (page: Page): Promise<{ underTheNotification: number; total: number }> =>
  page.locator(CLOSE).evaluate((button) => {
    const pill = document.querySelector('[data-testid="toast"]');
    const { left, top, right, bottom } = button.getBoundingClientRect();
    let underTheNotification = 0;
    let total = 0;
    for (let x = Math.floor(left); x < right; x += 1) {
      for (let y = Math.floor(top); y < bottom; y += 1) {
        total += 1;
        const hit = document.elementFromPoint(x + 0.5, y + 0.5);
        if (hit && pill?.contains(hit)) {
          underTheNotification += 1;
        }
      }
    }
    return { underTheNotification, total };
  });

/** The screenshot and the measures, kept before they are judged, so a failure keeps them too */
const keepEvidence = async (page: Page, name: string, measures: unknown): Promise<void> => {
  test.info().annotations.push({ type: `${name} (px)`, description: JSON.stringify(measures) });
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  await fs.writeFile(path.join(SCREENSHOT_DIR, `${name}.json`), `${JSON.stringify(measures, null, 2)}\n`);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`) });
};

/** A text whole: its words, nothing past its box, and every line of it inside its box and inside the pill */
const expectWhole = (text: TextAsDrawn | null, pill: Box, label: string, expected: string): void => {
  expect(text, label).not.toBeNull();
  if (!text) {
    return;
  }
  expect(text.text, label).toBe(expected);
  expect(text.overflowX, `${label}: past its box across`).toBeLessThanOrEqual(0);
  expect(text.overflowY, `${label}: past its box above or below`).toBeLessThanOrEqual(0);
  expect(text.lines.length, `${label}: its lines`).toBeGreaterThan(0);
  for (const [index, line] of text.lines.entries()) {
    const where = `${label}, line ${String(index + 1)} of ${String(text.lines.length)}`;
    expect(line.left, `${where}: inside its box on the left`).toBeGreaterThanOrEqual(text.box.left - 0.5);
    expect(line.right, `${where}: inside its box on the right`).toBeLessThanOrEqual(text.box.right + 0.5);
    expect(line.left, `${where}: inside the pill on the left`).toBeGreaterThanOrEqual(pill.left);
    expect(line.right, `${where}: inside the pill on the right`).toBeLessThanOrEqual(pill.right);
    expect(line.top, `${where}: inside the pill above`).toBeGreaterThanOrEqual(pill.top);
    expect(line.bottom, `${where}: inside the pill below`).toBeLessThanOrEqual(pill.bottom);
  }
};

const CASES = [
  { surface: 'popup', width: 400, whole: false },
  { surface: 'sidepanel', width: 320, whole: true },
  { surface: 'sidepanel', width: 400, whole: false }
] as const;

test.describe('A Prompt too large to share: why and what to do, never "try again"', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const { surface, width, whole } of CASES) {
      const layout = whole ? 'the sub on a line of its own under the message' : 'on one line';
      test(`"${MESSAGE}" and "${SUB}", both whole, ${layout} (${surface} ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        // The encoder logs the refusal, then the card logs the Share it stops
        extensionErrors.allow('Failed to encode prompt - size limit exceeded', 'the test shares a Prompt too large to share');
        extensionErrors.allow('Share failed', 'the same refusal, as the card reports it');
        await seedLibrary(storage, {
          prompts: [createPromptSeed({ id: 'too-large', title: TITLE, content: tooLargeToShare(), category: 'Uncategorized' })],
          settings: { theme }
        });
        await page.setViewportSize({ width, height: HEIGHT });
        await page.goto(`chrome-extension://${extensionId}/src/${surface}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        await expect(page.getByTestId('prompt-card')).toHaveCount(1);

        const share = page.getByTestId('prompt-card').getByRole('button', { name: `Share ${TITLE}` });
        await share.focus();
        await page.keyboard.press('Enter');

        const notification = page.getByRole('alert').filter({ hasText: MESSAGE });
        await expect(notification).toBeVisible();
        await expect(notification).not.toContainText(/try again/i);
        // The refusal comes before Share is ever busy: it keeps the keyboard
        await expect(share).toBeFocused();

        const drawn = await pillHeld(page, notification);
        const closeHits = surface === 'sidepanel' ? await closePixelsUnderTheNotification(page) : null;
        await keepEvidence(page, `${surface}-${String(width)}-${theme}`, { ...drawn, closeHits });

        const { pill } = drawn;
        expectWhole(drawn.message, pill, 'the message', MESSAGE);
        expectWhole(drawn.sub, pill, 'the sub', SUB);
        const lastOfMessage = drawn.message?.lines.at(-1);
        const firstOfSub = drawn.sub?.lines[0];
        if (whole) {
          expect(firstOfSub?.top ?? Number.NaN, 'the sub, on a line of its own under the message').toBeGreaterThanOrEqual((lastOfMessage?.bottom ?? Number.NaN) - 0.5);
        } else {
          expect(drawn.message?.lines.length, 'the message, on one line').toBe(1);
          expect(drawn.sub?.lines.length, 'the sub, on one line').toBe(1);
          expect(firstOfSub?.left ?? Number.NaN, 'the sub, beside the message').toBeGreaterThan(lastOfMessage?.right ?? Number.NaN);
        }
        if (closeHits) {
          expect(closeHits.total, 'the close button, read').toBeGreaterThan(0);
          expect(closeHits.underTheNotification, `pixels of the close button under the Notification, of ${String(closeHits.total)}`).toBe(0);
        }
      });
    }
  }
});
