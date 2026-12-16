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
 *
 * With storage too full for that write (My-Prompt-Manager-ejjq, CodeRabbit 4948034938 on PR #863), the
 * cards carry the shared id. Old notes deleted frees room, so the next deletion's own read gives Standup
 * notes its id: deleting Standup notes from its card's id then deleted Weekly report, and Standup notes,
 * kept, was hidden until the next read. That deletion is now refused, nothing deleted: App reads again, the
 * Notification says "Prompt not deleted", "Library updated, try again", both whole on one line in the popup, and
 * deleting Standup notes again deletes it. Each card keeps a key of its own while the two share an id, so
 * Old notes, listed first, deleted, leaves one card each (review round 1). Screenshots full-listed (both
 * cards, storage full), changed (both cards, the Notification) and deleted-again (Weekly report left, the
 * Notification of the deletion).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Page, Worker } from '@playwright/test';

import { DEFAULT_SETTINGS, type Prompt } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { backgroundWorker, FILLER_KEY } from '../utils/storageFiller';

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

/** Fills Chrome storage, from the service worker, to `room` bytes short of QUOTA_BYTES; resolves to the room left */
const leaveRoom = (worker: Worker, room: number): Promise<number> =>
  worker.evaluate(async ({ key, bytes }) => {
    const local = chrome.storage.local;
    // The key and the quotes of its JSON count too
    await local.set({ [key]: 'x'.repeat(local.QUOTA_BYTES - (await local.getBytesInUse(null)) - key.length - 2 - bytes) });
    return local.QUOTA_BYTES - (await local.getBytesInUse(null));
  }, { key: FILLER_KEY, bytes: room });

// A Prompt whose deletion frees room for Standup notes' new id, which adds 24 bytes. Edited a minute after the
// two, so listed before them whatever the milliseconds between the seeds: deleting it is what left a card twice
// when the cards were keyed by id alone
const OLD = createPromptSeed({
  id: 'old-notes',
  title: 'Old notes',
  content: 'Notes to drop. '.repeat(30),
  category: 'Work',
  updatedAt: Math.max(WEEKLY.updatedAt, STANDUP.updatedAt) + 60_000
});

/** Delete prompt in the editor of the card titled `title`, then Delete in its confirmation, from the keyboard */
const deleteFromItsEditor = async (page: Page, title: string): Promise<void> => {
  await page.getByRole('button', { name: `Edit ${title}`, exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Delete prompt' }).press('Enter');
  await page.getByRole('button', { name: /^delete$/i }).press('Enter');
  await expect(page.getByTestId('editor-sheet')).toHaveCount(0);
};

test.describe('Deleting one of two Prompts stored under one id, the list read while storage was full (My-Prompt-Manager-ejjq)', () => {
  for (const { surface, page: entry, width, height } of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${surface} at ${String(width)} x ${String(height)} (${theme}): refused once room is freed, the list read again; deleted again, the card chosen goes`, async ({ page, storage, extensionId, context }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: [WEEKLY, STANDUP, OLD], settings: { ...DEFAULT_SETTINGS, theme } });
        expect(await leaveRoom(await backgroundWorker(context), 10)).toBe(10);
        await page.setViewportSize({ width, height });
        await page.goto(`chrome-extension://${extensionId}/src/${entry}`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
        await expect(page.getByTestId('prompt-card')).toHaveCount(3);
        // Storage refused the new id: both cards carry the shared one, as stored
        expect((await storage.getPrompts()).map(({ id }) => id)).toEqual([SHARED_ID, SHARED_ID, OLD.id]);
        await shoot(page, height, `full-listed-${surface}-${theme}.png`);

        await deleteFromItsEditor(page, 'Old notes');
        await expect(page.getByTestId('toast')).toContainText('Prompt deleted');
        await expect(page.getByTestId('prompt-card')).toHaveCount(2);

        // Standup notes, from the id its card was shown under: refused, as the id now names Weekly report alone
        await deleteFromItsEditor(page, 'Standup notes');
        const toast = page.getByTestId('toast');
        await expect(toast.getByTestId('toast-message')).toHaveText('Prompt not deleted');
        await expect(toast.getByTestId('toast-sub')).toHaveText('Library updated, try again');
        await expect(toast).toHaveAttribute('data-type', 'warning');
        await expect(page.getByRole('alert')).toContainText('Prompt not deleted');
        // Whole, the message and its sub: neither cut
        for (const part of ['toast-message', 'toast-sub']) {
          const { scrollWidth, clientWidth } = await toast.getByTestId(part).evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
          expect(scrollWidth, `${part} cut`).toBe(clientWidth);
        }
        await expect(page.getByTestId('prompt-card')).toHaveCount(2);
        await expect(page.getByRole('heading', { name: 'Weekly report', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Standup notes', exact: true })).toBeVisible();
        // Nothing deleted; read again, each under an id of its own
        const read = await storage.getPrompts();
        const standupId = titled(read, 'Standup notes')?.id;
        expect(standupId).not.toBe(SHARED_ID);
        expect(read).toEqual([WEEKLY, { ...STANDUP, id: standupId }]);
        await shoot(page, height, `changed-${surface}-${theme}.png`);
        await expect(toast.getByTestId('toast-message')).toHaveText('Prompt not deleted');

        await deleteFromItsEditor(page, 'Standup notes');
        await expect(toast.getByTestId('toast-message')).toHaveText('Prompt deleted');
        await expect(toast.getByTestId('toast-sub')).toHaveText('Standup notes');
        await expect(page.getByTestId('prompt-card')).toHaveCount(1);
        await expect(page.getByRole('heading', { name: 'Weekly report', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Standup notes', exact: true })).toHaveCount(0);
        expect(await storage.getPrompts()).toEqual([WEEKLY]);
        await shoot(page, height, `deleted-again-${surface}-${theme}.png`);
      });
    }
  }
});
