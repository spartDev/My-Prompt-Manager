/**
 * E2E: two Prompts stored under one id (My-Prompt-Manager-3dh7), on the built extension. Before
 * My-Prompt-Manager-86zn, restoring twice a Backup whose Prompt id holds a lone surrogate stored the Prompt
 * again under the same stored id, as Chrome writes U+FFFD in its place; a hand edit can leave the same.
 * deletePrompt found the Prompts by id, so deleting one deleted both, with no Undo, and updatePrompt edited
 * the first whichever was opened: the second's edit went over the first, whose text was lost. The read now
 * gives the later one an id of its own, written once, the first keeping it:
 *
 * - the first read keeps Weekly report's id and gives Standup notes one of its own, in storage, every other
 *   field as stored;
 * - Standup notes, the second, edited from the keyboard: its own entry changes, and Weekly report stays as
 *   it was stored;
 * - Weekly report, the first, deleted from its editor: Standup notes stays, on the screen and in storage.
 *
 * Popup 400 x 500, its fixed size (popup.css), and side panel 320 x 600, light and dark. Screenshots in
 * PROMPT_SHARED_ID_SCREENSHOTS (test-results/prompt-shared-id when unset): <step>-<surface>-<theme>.png, the
 * steps being listed (both cards), edited (Standup notes edited, Weekly report as it was) and deleted
 * (Standup notes left, the Notification of the deletion).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { DEFAULT_SETTINGS, type Prompt } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.PROMPT_SHARED_ID_SCREENSHOTS ?? 'test-results/prompt-shared-id';

const SURFACES = [
  { surface: 'popup', page: 'popup.html', width: 400, height: 500 },
  { surface: 'sidepanel', page: 'sidepanel.html', width: 320, height: 600 }
] as const;

// As Chrome stored a restore of 'restored-' and a lone high half: U+FFFD in its place
const SHARED_ID = 'restored-\uFFFD';
const CATEGORIES = [createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' })];
const WEEKLY = createPromptSeed({ id: SHARED_ID, title: 'Weekly report', content: 'Summarize my week in five lines.', category: 'Work' });
const STANDUP = createPromptSeed({ id: SHARED_ID, title: 'Standup notes', content: 'List what I did yesterday.', category: 'Work' });
const REVIEW = createPromptSeed({ id: 'code-review', title: 'Code review', content: 'Review this diff.', category: 'Work' });
const PROMPTS = [WEEKLY, STANDUP, REVIEW];

const titled = (prompts: readonly Prompt[], title: string): Prompt | undefined => prompts.find((prompt) => prompt.title === title);

const shoot = async (page: Page, height: number, name: string): Promise<void> => {
  await animationsDone(page);
  await page.mouse.move(2, height - 2);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

test.describe('Two Prompts stored under one id (My-Prompt-Manager-3dh7)', () => {
  for (const { surface, page: entry, width, height } of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${surface} at ${String(width)} x ${String(height)} (${theme}): both listed; the second edited, the first stays as stored; the first deleted, the second stays`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await page.setViewportSize({ width, height });
        await page.goto(`chrome-extension://${extensionId}/src/${entry}`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
        await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);

        // The first read gave Standup notes an id of its own; Weekly report keeps its id
        await expect.poll(async () => titled(await storage.getPrompts(), 'Standup notes')?.id).not.toBe(SHARED_ID);
        const read = await storage.getPrompts();
        const standupId = titled(read, 'Standup notes')?.id;
        expect(read).toEqual([WEEKLY, { ...STANDUP, id: standupId }, REVIEW]);
        expect(new Set(read.map((prompt) => prompt.id)).size).toBe(PROMPTS.length);
        await shoot(page, height, `listed-${surface}-${theme}.png`);

        // The second edited from the keyboard: its own entry changes, the first stays as stored
        await page.getByRole('button', { name: 'Edit Standup notes', exact: true }).press('Enter');
        const title = page.getByLabel('Title', { exact: true });
        await expect(title).toHaveValue('Standup notes');
        await title.fill('Standup notes, edited');
        await page.getByRole('button', { name: 'Save', exact: true }).press('Enter');
        await expect(page.getByTestId('editor-sheet')).toHaveCount(0);
        await expect(page.getByTestId('toast')).toContainText('Prompt saved');
        await expect(page.getByRole('heading', { name: 'Standup notes, edited' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Weekly report', exact: true })).toBeVisible();
        const edited = await storage.getPrompts();
        expect(edited[0]).toEqual(WEEKLY);
        expect(edited[1]).toMatchObject({ id: standupId, title: 'Standup notes, edited', content: STANDUP.content });
        await shoot(page, height, `edited-${surface}-${theme}.png`);

        // The first deleted from its editor: the second stays, on the screen and in storage
        await page.getByRole('button', { name: 'Edit Weekly report', exact: true }).press('Enter');
        await page.getByRole('button', { name: 'Delete prompt' }).press('Enter');
        await page.getByRole('button', { name: /^delete$/i }).press('Enter');
        await expect(page.getByTestId('editor-sheet')).toHaveCount(0);
        await expect(page.getByTestId('toast')).toContainText('Prompt deleted');
        await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length - 1);
        await expect(page.getByRole('heading', { name: 'Standup notes, edited' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Weekly report', exact: true })).toHaveCount(0);
        const left = await storage.getPrompts();
        expect(left.map(({ id, title: name }) => ({ id, title: name }))).toEqual([
          { id: standupId, title: 'Standup notes, edited' },
          { id: REVIEW.id, title: REVIEW.title }
        ]);
        await shoot(page, height, `deleted-${surface}-${theme}.png`);
      });
    }
  }
});
