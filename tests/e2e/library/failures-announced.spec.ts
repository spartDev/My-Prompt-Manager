/**
 * E2E: a failure is read out by a screen reader, once, on the built extension: an alert as it enters the
 * page. What is read out is noted in the page from its first script: an element with role=alert or
 * role=status that enters the page with a text, takes the role, or changes its text.
 *
 * - Error Loading Data as it takes the screen (My-Prompt-Manager-0izf), the read of the Prompts refused by a
 *   patch of chrome.storage.local, in the popup (400 x 500) and a side panel 400 x 600, light and dark:
 *   - at a plain opening, the keyboard on no element, where the screen leaves it: the accessibility snapshot
 *     holds the heading and the message in an alert, read out once, and Try again, reached by Tab, repeats
 *     neither. Pressed, its read refused again with another message, only the role=status speaks;
 *   - the keyboard on Undo, in the Notification of a deleted Category, as a read the way back from Settings
 *     started is refused: the same alert, read out once, the keyboard on Undo or on Try again.
 * - A save of the Prompt editor refused twice (My-Prompt-Manager-705w), its write refused by the patch, in the
 *   popup (400 x 500) and a side panel 320 x 600, light and dark: the second refusal's alert is a new element,
 *   the same text read out again, the keyboard on Save from the first press.
 *
 * Screenshots in FAILURES_ANNOUNCED_SCREENSHOTS (test-results/failures-announced when unset):
 * load-error-<opening|undo>-<surface>-<theme>.png and save-refused-again-<surface>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.FAILURES_ANNOUNCED_SCREENSHOTS ?? 'test-results/failures-announced';

const ERROR_TITLE = 'Error Loading Data';
const READ_FAILURE = 'forced: the Prompts could not be read';
const WRITE_FAILURE = 'forced: the Prompt could not be written';

const PROMPTS = [createPromptSeed({ id: 'draft-email', title: 'Draft email', category: 'Work' })];
const CATEGORIES = [
  createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' }),
  createCategorySeed({ id: 'cat-writing', name: 'Writing', color: '#10B981' })
];

interface Announcement {
  role: string;
  text: string;
}

/** What the page's first script gives the test: what was read out, and what the patch does with the Prompts' next read and writes */
interface Probe {
  announced: Announcement[];
  reads: 'go through' | 'refused' | 'held';
  writes: 'go through' | 'refused';
  readFailure: string;
  refuseHeld?: () => void;
}
type ProbedWindow = Window & { __failures?: Probe };

const install = ({ reads, readFailure, writeFailure }: { reads: Probe['reads']; readFailure: string; writeFailure: string }): void => {
  const probe: Probe = { announced: [], reads, writes: 'go through', readFailure };
  (window as ProbedWindow).__failures = probe;

  // The text each live region was last seen with, so one that keeps its element and its text is noted once
  let seen = new Map<Element, string>();
  new MutationObserver(() => {
    const now = new Map<Element, string>();
    for (const region of Array.from(document.querySelectorAll('[role="alert"], [role="status"]'))) {
      const text = region.textContent ?? '';
      if (text !== '' && seen.get(region) !== text) {
        probe.announced.push({ role: region.getAttribute('role') ?? '', text });
      }
      now.set(region, text);
    }
    seen = now;
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['role'] });

  const local = chrome.storage.local as unknown as {
    get: (keys?: unknown) => Promise<Record<string, unknown>>;
    set: (items: Record<string, unknown>) => Promise<void>;
  };
  const get = local.get.bind(local);
  const set = local.set.bind(local);
  local.get = (keys) => {
    const names = Array.isArray(keys) ? keys.map(String) : [String(keys)];
    if (!names.includes('prompts') || probe.reads === 'go through') { return get(keys); }
    if (probe.reads === 'refused') { return Promise.reject(new Error(probe.readFailure)); }
    return new Promise((_, reject) => { probe.refuseHeld = () => { reject(new Error(probe.readFailure)); }; });
  };
  local.set = (items) => (probe.writes === 'refused' && 'prompts' in items ? Promise.reject(new Error(writeFailure)) : set(items));
};

const setProbe = (page: Page, change: Partial<Pick<Probe, 'reads' | 'writes' | 'readFailure'>>): Promise<void> =>
  page.evaluate((next) => { Object.assign((window as ProbedWindow).__failures ?? {}, next); }, change);

/** What was read out so far and holds `text` */
const announced = (page: Page, text: string): Promise<Announcement[] | undefined> =>
  page.evaluate((held) => (window as ProbedWindow).__failures?.announced.filter((one) => one.text.includes(held)), text);

const keyboardOnNoElement = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.activeElement === null || document.activeElement === document.body);

interface Surface { name: string; file: 'popup' | 'sidepanel'; width: number; height: number }

const open = async (page: Page, extensionId: string, surface: Surface, theme: 'light' | 'dark', reads: Probe['reads']): Promise<void> => {
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.addInitScript(install, { reads, readFailure: READ_FAILURE, writeFailure: WRITE_FAILURE });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
};

const shoot = async (page: Page, name: string): Promise<void> => {
  await animationsDone(page);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}.png`) });
};

/** Error Loading Data as a screen reader finds it: its heading and its message in an alert, read out once */
const expectReadOutOnce = async (page: Page): Promise<void> => {
  await expect(page.locator('body')).toMatchAriaSnapshot(`
    - alert:
      - heading "${ERROR_TITLE}" [level=2]
      - paragraph: "${READ_FAILURE}"
    - button "Try again"
  `);
  expect(await announced(page, READ_FAILURE)).toEqual([{ role: 'alert', text: `${ERROR_TITLE}${READ_FAILURE}` }]);
};

test.describe('Error Loading Data is read out as it takes the screen (My-Prompt-Manager-0izf)', () => {
  const surfaces: Surface[] = [
    { name: 'popup-400', file: 'popup', width: 400, height: 500 },
    { name: 'sidepanel-400', file: 'sidepanel', width: 400, height: 600 }
  ];
  for (const surface of surfaces) {
    for (const theme of ['light', 'dark'] as const) {
      test(`a plain opening, the keyboard on no element: an alert holds the message, read out once; Try again refused again, the role=status alone speaks (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme, 'refused');

        await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
        await shoot(page, `load-error-opening-${surface.name}-${theme}`);
        await expectReadOutOnce(page);
        expect(await keyboardOnNoElement(page)).toBe(true);

        await page.keyboard.press('Tab');
        const tryAgain = page.getByRole('button', { name: 'Try again', exact: true });
        await expect(tryAgain).toBeFocused();
        await expect(tryAgain).toHaveAccessibleDescription('');
        const otherFailure = 'forced: refused another way';
        await setProbe(page, { readFailure: otherFailure });
        await page.keyboard.press('Enter');

        await expect(page.getByText(otherFailure, { exact: true })).toBeVisible();
        await expect(tryAgain).toBeFocused();
        expect(await announced(page, "Still couldn't read your library")).toEqual([{ role: 'status', text: "Still couldn't read your library" }]);
        expect(await announced(page, otherFailure)).toEqual([]);
        expect(await announced(page, READ_FAILURE), 'the first failure, not read out again').toHaveLength(1);
      });

      test(`the keyboard on Undo: an alert holds the message, read out once, the keyboard on Undo or on Try again (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme, 'go through');
        await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
        await page.getByTestId('tab-categories').press('Enter');
        await page.getByRole('button', { name: 'Edit category Work', exact: true }).press('Enter');
        await page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i }).press('Enter');
        const undo = page.getByTestId('toast').getByRole('button', { name: 'Undo', exact: true });
        await expect(undo).toBeVisible();

        // Leaving Settings reads the Library again: that read held, the keyboard goes to Undo, then it is refused
        await page.getByTestId('tab-settings').press('Enter');
        await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
        await setProbe(page, { reads: 'held' });
        await page.getByTestId('tab-categories').press('Enter');
        await expect.poll(() => page.evaluate(() => (window as ProbedWindow).__failures?.refuseHeld !== undefined)).toBe(true);
        await undo.focus();
        await expect(undo).toBeFocused();
        await page.evaluate(() => { (window as ProbedWindow).__failures?.refuseHeld?.(); });

        await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
        await shoot(page, `load-error-undo-${surface.name}-${theme}`);
        await expectReadOutOnce(page);
        // Where it is, is the rule of the control that leaves (docs/DESIGN_GUIDELINES.md), not this spec's
        const keyboard = await page.evaluate(() => document.activeElement?.textContent ?? '');
        expect(['Undo', 'Try again']).toContain(keyboard);
      });
    }
  }
});

test.describe('A save of the Prompt editor refused again is read out again (My-Prompt-Manager-705w)', () => {
  const surfaces: Surface[] = [
    { name: 'popup-400', file: 'popup', width: 400, height: 500 },
    { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
  ];
  for (const surface of surfaces) {
    for (const theme of ['light', 'dark'] as const) {
      test(`the second refusal's alert is a new element, the keyboard on Save throughout (${surface.name}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Failed to save prompt', 'the test refuses the write of the Prompt, so its save fails');
        extensionErrors.allow('Failed to submit prompt form', 'the test refuses the write of the Prompt, so its save fails');
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme, 'go through');
        await page.getByRole('button', { name: 'Edit Draft email', exact: false }).first().press('Enter');
        const sheet = page.getByTestId('editor-sheet');
        await expect(sheet.getByRole('heading', { name: 'Edit prompt', exact: true })).toBeVisible();
        await animationsDone(page);
        await sheet.getByLabel('Content', { exact: true }).fill('Another text');
        await setProbe(page, { writes: 'refused' });
        const save = sheet.getByRole('button', { name: 'Save', exact: true });
        await save.focus();

        await page.keyboard.press('Enter');
        const alert = sheet.getByRole('alert');
        await expect(alert).toHaveText(WRITE_FAILURE);
        await expect(save).toBeFocused();
        expect(await announced(page, WRITE_FAILURE)).toHaveLength(1);
        await alert.evaluate((element) => { element.setAttribute('data-first-refusal', ''); });

        await page.keyboard.press('Enter');
        await expect(sheet.locator('[data-first-refusal]'), 'the first refusal\'s alert, gone').toHaveCount(0);
        await expect(alert).toHaveText(WRITE_FAILURE);
        await expect(save).toBeFocused();
        expect(await announced(page, WRITE_FAILURE)).toEqual([
          { role: 'alert', text: WRITE_FAILURE },
          { role: 'alert', text: WRITE_FAILURE }
        ]);
        await shoot(page, `save-refused-again-${surface.name}-${theme}`);
      });
    }
  }
});
