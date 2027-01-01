/**
 * E2E: two Prompts stored under one id in the Prompt selector, on a Platform stand-in, storage 20 bytes from
 * QUOTA_BYTES, too full for a read to give the later one its own id (My-Prompt-Manager-3dh7).
 *
 * The selector found the chosen Prompt by its id, so the row of the second inserted the first one's text and counted
 * its use there (My-Prompt-Manager-nbve); the two rows had one element id and one React key, so aria-activedescendant
 * named the first, and a search that found only the second still showed both (My-Prompt-Manager-vfly).
 *
 * In light. Screenshots in test-results/prompt-selector-shared-id: second-selected (the row of the second
 * selected), second-inserted (its text in the field, its title in the confirmation) and second-found (the search that
 * finds it alone).
 */

import type { Page } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { fieldText, insertionPill } from '../fixtures/insertion-flow';
import { listedTitles, openPlatform, PLATFORM_FIELD, promptSelector } from '../fixtures/platform-pages';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { backgroundWorker, emptyFiller, leaveRoom } from '../utils/storageFiller';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = 'test-results/prompt-selector-shared-id';

// As Chrome stored a restore of 'restored-' and a lone high half: U+FFFD in its place
const SHARED_ID = 'restored-\uFFFD';
const WEEKLY = createPromptSeed({ id: SHARED_ID, title: 'Weekly report', content: 'Summarize my week in five lines.', category: 'Work', createdAt: 1_760_000_000_000 });
const STANDUP = createPromptSeed({ id: SHARED_ID, title: 'Standup notes', content: 'List what I did <yesterday>, one line each.', category: 'Work', createdAt: 1_760_000_100_000 });
const REVIEW = createPromptSeed({ id: 'code-review', title: 'Code review', content: 'Review this diff.', category: 'Work' });

/** The title of the selected row, which the search field and the list both name, and no other row */
const selectedTitle = async (page: Page): Promise<string> => {
  const { selected, named, ids } = await promptSelector(page).evaluate((dialog) => {
    const rows = [...dialog.querySelectorAll('[role="option"]')];
    const titles = (found: Element[]) => found.map((row) => row.querySelector('.mpm-row-title')?.textContent ?? '');
    return {
      ids: rows.map((row) => row.id),
      selected: titles(rows.filter((row) => row.getAttribute('aria-selected') === 'true')),
      named: ['.mpm-search', '.mpm-list'].map((owner) =>
        titles(rows.filter((row) => row.id === dialog.querySelector(owner)?.getAttribute('aria-activedescendant'))))
    };
  });
  expect(new Set(ids).size, `one element id to each row: ${ids.join(', ')}`).toBe(ids.length);
  expect(selected).toHaveLength(1);
  expect(named).toEqual([selected, selected]);
  return selected[0];
};

test.describe('Two Prompts stored under one id, in the Prompt selector (My-Prompt-Manager-nbve, My-Prompt-Manager-vfly)', () => {
  for (const theme of ONE_THEME) {
    test(`the row chosen is the Prompt inserted, and the one whose use counts (${theme})`, async ({ context, storage }) => {
      await seedLibrary(storage, {
        prompts: [WEEKLY, STANDUP, REVIEW],
        categories: [createCategorySeed({ name: 'Work', color: '#2563EB' })],
        settings: { ...DEFAULT_SETTINGS, theme }
      });
      const worker = await backgroundWorker(context);
      expect(await leaveRoom(worker, 20)).toBe(20);

      const page = await openPlatform(context, 'claude');
      await page.setViewportSize({ width: 900, height: 700 });
      await page.addStyleTag({ content: `main { margin-top: 440px; } ${theme === 'dark' ? 'body { background: #1f1e1d; color: #eee; }' : ''}` });
      const field = page.locator(PLATFORM_FIELD.claude);
      const shoot = (name: string) => page.screenshot({ path: `${SCREENSHOT_DIR}/${name}-${theme}.png`, animations: 'disabled' });
      const row = (title: string) => promptSelector(page).getByRole('option').filter({ hasText: title });
      const uses = async () => (await storage.getPrompts()).map(({ id, title, usageCount }) => ({ id, title, usageCount: usageCount ?? 0 }));
      const openEmpty = async (rows: number) => {
        await field.fill('');
        await field.click();
        await page.keyboard.type('//');
        await expect(promptSelector(page).getByRole('option')).toHaveCount(rows);
      };

      // By keyboard: // then the second row
      await openEmpty(3);
      await expect(page.locator('#mpm-prompt-selector')).toHaveAttribute('data-theme', theme);
      expect(await listedTitles(page)).toEqual(['Weekly report', 'Standup notes', 'Code review']);
      expect(await selectedTitle(page)).toBe('Weekly report');
      await page.keyboard.press('ArrowDown');
      await expect(row('Standup notes')).toHaveAttribute('aria-selected', 'true');
      expect(await selectedTitle(page)).toBe('Standup notes');
      await shoot('second-selected');
      await page.keyboard.press('Enter');
      await expect(insertionPill(page)).toContainText('Standup notes');
      expect(await fieldText(field)).toBe(STANDUP.content);
      await shoot('second-inserted');
      await expect.poll(uses).toEqual([
        { id: SHARED_ID, title: 'Weekly report', usageCount: 0 },
        { id: SHARED_ID, title: 'Standup notes', usageCount: 1 },
        { id: REVIEW.id, title: 'Code review', usageCount: 0 }
      ]);
      // Weekly report is as it was stored, to the field
      expect((await storage.getPrompts())[0]).toEqual(WEEKLY);

      // By pointer, from a search that finds the second alone
      await openEmpty(3);
      await page.keyboard.type('standup');
      await expect.poll(() => listedTitles(page)).toEqual(['Standup notes']);
      expect(await selectedTitle(page)).toBe('Standup notes');
      await shoot('second-found');
      await row('Standup notes').click();
      await expect(insertionPill(page)).toContainText('Standup notes');
      expect(await fieldText(field)).toBe(STANDUP.content);
      await expect.poll(async () => (await uses()).map(({ usageCount }) => usageCount)).toEqual([0, 2, 0]);

      // Room again, for the usage event an ordinary use records: a Prompt whose id is its own counts as before
      await emptyFiller(worker);
      await openEmpty(3);
      await row('Code review').click();
      await expect(insertionPill(page)).toContainText('Code review');
      expect(await fieldText(field)).toBe(REVIEW.content);
      await expect.poll(async () => (await uses()).map(({ usageCount }) => usageCount)).toEqual([0, 2, 1]);

      // That count's own read gave Standup notes an id of its own: opened again, the selector inserts and counts it still
      expect((await uses())[1].id).not.toBe(SHARED_ID);
      await openEmpty(3);
      await page.keyboard.press('ArrowDown');
      await expect(row('Standup notes')).toHaveAttribute('aria-selected', 'true');
      expect(await selectedTitle(page)).toBe('Standup notes');
      await page.keyboard.press('Enter');
      await expect(insertionPill(page)).toContainText('Standup notes');
      expect(await fieldText(field)).toBe(STANDUP.content);
      await expect.poll(async () => (await uses()).map(({ usageCount }) => usageCount)).toEqual([0, 3, 1]);
    });
  }
});
