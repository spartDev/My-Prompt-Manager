/**
 * E2E: a Library stored before 1.8.0, whose Prompts have no usage fields, with Chrome storage full to the byte
 * (My-Prompt-Manager-omo9), on the built extension. Every write put back every Prompt with its usage fields, 47
 * bytes each, so deleting a Prompt to free room added more than it freed: Chrome refused it, "Couldn't delete
 * Prompt", and nothing could be deleted. A write now puts back each Prompt it does not change as it is stored:
 *
 * - a Prompt deleted from its editor goes, Chrome storage frees its bytes and its comma, and every other Prompt
 *   stays as it was stored;
 * - a Category with a short name, whose Prompts take a longer one in Uncategorized, still needs room: with storage
 *   full again, its deletion is refused, the Notification says "Storage is full", and nothing changes;
 * - with the room its Prompts take, the Category goes, and Undo puts everything back as it was, with storage full
 *   to the byte once more;
 * - with the popup and the side panel open at once, each deletes a Prompt, and both go.
 *
 * Popup 400 x 500, its fixed size (popup.css), and side panel 320 x 600, in light. Screenshots in
 * OLD_LIBRARY_SCREENSHOTS (test-results/old-library when unset): <step>-<surface>-<theme>.png, the steps being
 * deleted (the Prompt gone, "Prompt deleted"), refused (the Category sheet, "Storage is full") and undone (the
 * Category back).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page, Worker } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { createCategorySeed } from '../utils/storage';
import { backgroundWorker, leaveRoom } from '../utils/storageFiller';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.OLD_LIBRARY_SCREENSHOTS ?? 'test-results/old-library';

const SURFACES = [
  { surface: 'popup', page: 'popup.html', width: 400, height: 500 },
  { surface: 'sidepanel', page: 'sidepanel.html', width: 320, height: 600 }
] as const;

/** A Prompt as a Release before 1.8.0 stored it: no usageCount, no lastUsedAt */
const beforeUsage = (id: string, title: string, category: string): Record<string, unknown> => ({
  id,
  title,
  content: `  ${title}, written before usage was counted. \n`,
  category,
  createdAt: 1_735_689_600_123,
  updatedAt: 1_735_689_600_123
});

const JOB = createCategorySeed({ id: 'job', name: 'Job', color: '#DB2777' });
const IN_JOB = 8;
const DELETED = beforeUsage('meeting', 'Meeting notes', DEFAULT_CATEGORY);
const PANEL_DELETED = beforeUsage('standup', 'Standup notes', DEFAULT_CATEGORY);
const LIBRARY = [
  DELETED,
  PANEL_DELETED,
  ...Array.from({ length: IN_JOB }, (_, i) => beforeUsage(`job-${String(i)}`, `Job application ${String(i + 1)}`, JOB.name)),
  ...Array.from({ length: 20 }, (_, i) => beforeUsage(`old-${String(i)}`, `Old prompt ${String(i + 1)}`, DEFAULT_CATEGORY))
];

const bytesInUse = (worker: Worker): Promise<number> => worker.evaluate(() => chrome.storage.local.getBytesInUse(null));

/** Once the writes that follow a load have landed: Chrome storage has stopped changing */
const storageSettled = async (worker: Worker): Promise<void> => {
  let previous = -1;
  await expect.poll(async () => {
    const now = await bytesInUse(worker);
    const settled = now === previous;
    previous = now;
    return settled;
  }, { intervals: [500] }).toBe(true);
};

const shoot = async (page: Page, height: number, name: string): Promise<void> => {
  await animationsDone(page);
  await page.mouse.move(2, height - 2);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

/** The editor of the Prompt titled `title` on its Delete, asked to confirm */
const askToDelete = async (page: Page, title: string): Promise<void> => {
  await page.getByRole('button', { name: `Edit ${title}`, exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Delete prompt' }).press('Enter');
  await expect(page.getByRole('button', { name: /^delete$/i })).toBeVisible();
};
const confirmDeletion = (page: Page): Promise<void> => page.getByRole('button', { name: /^delete$/i }).press('Enter');

const jobRow = (page: Page): Locator => page.getByRole('button', { name: `Edit category ${JOB.name}`, exact: true });
const deleteJob = async (page: Page): Promise<void> => {
  await jobRow(page).press('Enter');
  await page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i }).press('Enter');
};

const seedOf = (theme: 'light' | 'dark'): Record<string, unknown> => ({
  prompts: LIBRARY,
  categories: [createCategorySeed({ id: 'default', name: DEFAULT_CATEGORY }), JOB],
  settings: { ...DEFAULT_SETTINGS, theme }
});

test.describe('A Library stored before 1.8.0, storage full (My-Prompt-Manager-omo9)', () => {
  for (const { surface, page: entry, width, height } of SURFACES) {
    for (const theme of ONE_THEME) {
      test(`${surface} at ${String(width)} x ${String(height)} (${theme}): a Prompt deleted frees its room; a Category deletion with none says so; with room, it goes and Undo puts everything back`, async ({ page, storage, extensionId, context, extensionErrors }) => {
        extensionErrors.allow('Failed to delete category', 'storage has no room for the longer name its Prompts take, so Chrome refuses the deletion');
        await storage.seed(seedOf(theme));
        await page.setViewportSize({ width, height });
        await page.goto(`chrome-extension://${extensionId}/src/${entry}`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
        await expect(page.getByRole('button', { name: `Edit ${String(DELETED.title)}`, exact: true })).toBeVisible();
        const worker = await backgroundWorker(context);
        await storageSettled(worker);
        expect(await leaveRoom(worker, 0)).toBe(0);
        const full = await bytesInUse(worker);

        await askToDelete(page, String(DELETED.title));
        await confirmDeletion(page);
        await expect(page.getByTestId('toast')).toContainText('Prompt deleted');
        await expect(page.getByRole('button', { name: `Edit ${String(DELETED.title)}`, exact: true })).toHaveCount(0);
        expect((await storage.get(['prompts'])).prompts).toEqual(LIBRARY.slice(1));
        expect(full - (await bytesInUse(worker))).toBeGreaterThanOrEqual(JSON.stringify(DELETED).length);
        await shoot(page, height, `deleted-${surface}-${theme}.png`);

        // Full again: the eight Prompts of Job take 10 bytes more each in Uncategorized
        await page.getByTestId('tab-categories').press('Enter');
        await expect(jobRow(page)).toBeVisible();
        expect(await leaveRoom(worker, 0)).toBe(0);
        const before = await storage.get(['prompts', 'categories']);
        await deleteJob(page);
        const notification = page.getByTestId('toast');
        await expect(notification).toContainText("Couldn't delete Category");
        await expect(notification.getByTestId('toast-sub')).toHaveText('Storage is full');
        expect(await storage.get(['prompts', 'categories'])).toEqual(before);
        await shoot(page, height, `refused-${surface}-${theme}.png`);

        // Room to spare: 80 bytes for the eight Prompts, less the 44 the Category frees with its comma. The time of
        // the deletion takes none, the one it replaces being as long as Chrome writes a time, 18 bytes
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog', { name: 'Edit category', exact: true })).toHaveCount(0);
        expect(await leaveRoom(worker, 15 * IN_JOB)).toBe(15 * IN_JOB);
        await deleteJob(page);
        await expect(notification).toContainText('Category deleted');
        await expect(jobRow(page)).toHaveCount(0);
        await notification.getByRole('button', { name: 'Undo', exact: true }).press('Enter');
        await expect(jobRow(page)).toBeVisible();
        await expect.poll(() => storage.get(['prompts', 'categories'])).toEqual(before);
        await expect(page.getByText("Couldn't restore Category")).toHaveCount(0);
        await shoot(page, height, `undone-${surface}-${theme}.png`);
      });
    }
  }

  test('the popup and the side panel open at once, each deletes a Prompt: both go, every other as stored', async ({ page, storage, extensionId, context }) => {
    await storage.seed(seedOf('light'));
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 320, height: 600 });
    await page.setViewportSize({ width: 400, height: 500 });
    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    const worker = await backgroundWorker(context);
    await askToDelete(page, String(DELETED.title));
    await askToDelete(panel, String(PANEL_DELETED.title));
    await storageSettled(worker);
    expect(await leaveRoom(worker, 0)).toBe(0);

    await Promise.all([confirmDeletion(page), confirmDeletion(panel)]);

    await expect(page.getByTestId('toast')).toContainText('Prompt deleted');
    await expect(panel.getByTestId('toast')).toContainText('Prompt deleted');
    expect((await storage.get(['prompts'])).prompts).toEqual(LIBRARY.slice(2));
  });
});
