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
 *
 * Given their ids by the read of an earlier deletion, Code review's once Old notes' has freed room, while the
 * cards still carry the shared id (My-Prompt-Manager-2jk9): deleting Standup notes deleted Weekly report, with
 * no Undo, and editing it wrote its title over Weekly report's. The deletion is now refused as above; the edit
 * is refused in the editor ("Prompt not saved: the Library was updated. Copy your changes, then Cancel and edit
 * it again."), nothing written, and from its card, read again as the editor closes, Standup notes takes the edit.
 * Screenshots split-listed (both cards, Standup notes' id written), split-refused, split-deleted-again,
 * split-edit-refused (the editor and its refusal) and split-edited-again (Standup notes edited, Weekly report as
 * it was).
 *
 * Opened from Analytics' Most used, whose row of the shared id shows the last Prompt that bears it, the same edit is
 * refused, and the editor cancelled: the keyboard goes to the Analytics content, its ring drawn whole inside it, not
 * back to the row, which the read as the editor closes gives to Weekly report, so Enter opened it (Copilot
 * 4956454321 on PR #887). Screenshot split-analytics-closed (the content with the keyboard, the row now Weekly
 * report's).
 *
 * With storage still too full for Standup notes' new id, 20 bytes from QUOTA_BYTES, the cards carry the shared id
 * through every write (My-Prompt-Manager-idcm): Standup notes, the second, pinned, edited and deleted from its card
 * reaches Standup notes alone, by its rank among the Prompts under the id, where before the fix its pin pinned
 * Weekly report and showed it on both cards, its Save was refused at each press, and its deletion deleted both, with
 * no Undo, under "Weekly report". Screenshots quota-listed (both cards), quota-pinned (Standup notes pinned, Weekly
 * report not), quota-edited (Standup notes edited, Weekly report as it was) and quota-deleted (Weekly report left,
 * the Notification naming Standup).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { BrowserContext, Page, Worker } from '@playwright/test';

import { DEFAULT_SETTINGS, type Prompt } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { focusRingOf, RING_TOLERANCE, ringSides } from '../utils/focusRing';
import { createCategorySeed, createPromptSeed, createUsageEventSeed, seedLibrary, seedUsageHistory } from '../utils/storage';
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

/** What the editor says of a Save refused as the Library was updated since its card was read */
const SAVE_REFUSED = 'Prompt not saved: the Library was updated. Copy your changes, then Cancel and edit it again.';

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

// A Prompt whose deletion, once Old notes' has freed room, writes Standup notes' new id: its own read does, so
// the cards, read before, still carry the shared one
const CODE_REVIEW = createPromptSeed({ id: 'code-review', title: 'Code review', content: 'Review this diff.', category: 'Work' });

/**
 * The reviewer's state (review round 1 of My-Prompt-Manager-ejjq, My-Prompt-Manager-2jk9): the Library read with
 * storage 10 bytes from QUOTA_BYTES, both cards under the shared id; Old notes deleted frees room, and Code review
 * deleted then gives Standup notes its id in storage, while its card keeps the shared one
 */
const openSplitByAnEarlierDeletion = async (
  { page, storage, extensionId, context }: { page: Page; storage: ExtensionStorage; extensionId: string; context: BrowserContext },
  { entry, width, height, theme }: { entry: string; width: number; height: number; theme: 'light' | 'dark' }
): Promise<string | undefined> => {
  await seedLibrary(storage, { categories: CATEGORIES, prompts: [WEEKLY, STANDUP, OLD, CODE_REVIEW], settings: { ...DEFAULT_SETTINGS, theme } });
  expect(await leaveRoom(await backgroundWorker(context), 10)).toBe(10);
  await page.setViewportSize({ width, height });
  await page.goto(`chrome-extension://${extensionId}/src/${entry}`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
  await expect(page.getByTestId('prompt-card')).toHaveCount(4);
  // Storage refused the new id: both cards carry the shared one, as stored
  expect((await storage.getPrompts()).map(({ id }) => id)).toEqual([SHARED_ID, SHARED_ID, OLD.id, CODE_REVIEW.id]);

  await deleteFromItsEditor(page, 'Old notes');
  await expect(page.getByTestId('toast-sub')).toHaveText('Old notes');
  await deleteFromItsEditor(page, 'Code review');
  await expect(page.getByTestId('toast-sub')).toHaveText('Code review');
  await expect(page.getByTestId('prompt-card')).toHaveCount(2);
  const read = await storage.getPrompts();
  const standupId = titled(read, 'Standup notes')?.id;
  expect(standupId).not.toBe(SHARED_ID);
  expect(read).toEqual([WEEKLY, { ...STANDUP, id: standupId }]);
  return standupId;
};

test.describe('Two Prompts stored under one id, given their ids by the read of an earlier deletion while the cards carry the shared one (My-Prompt-Manager-2jk9)', () => {
  for (const { surface, page: entry, width, height } of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${surface} at ${String(width)} x ${String(height)} (${theme}): deleting Standup notes is refused, Weekly report kept; deleted again, Standup notes goes`, async ({ page, storage, extensionId, context }) => {
        const standupId = await openSplitByAnEarlierDeletion({ page, storage, extensionId, context }, { entry, width, height, theme });
        await shoot(page, height, `split-listed-${surface}-${theme}.png`);

        // From the id its card was shown under, which names Weekly report alone now: refused, nothing deleted,
        // where before the fix Weekly report was deleted, with no Undo
        await deleteFromItsEditor(page, 'Standup notes');
        const toast = page.getByTestId('toast');
        await expect(toast.getByTestId('toast-message')).toHaveText('Prompt not deleted');
        await expect(toast.getByTestId('toast-sub')).toHaveText('Library updated, try again');
        await expect(toast).toHaveAttribute('data-type', 'warning');
        await expect(page.getByTestId('prompt-card')).toHaveCount(2);
        await expect(page.getByRole('heading', { name: 'Weekly report', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Standup notes', exact: true })).toBeVisible();
        expect(await storage.getPrompts()).toEqual([WEEKLY, { ...STANDUP, id: standupId }]);
        await shoot(page, height, `split-refused-${surface}-${theme}.png`);
        await expect(toast.getByTestId('toast-message')).toHaveText('Prompt not deleted');

        await deleteFromItsEditor(page, 'Standup notes');
        await expect(toast.getByTestId('toast-message')).toHaveText('Prompt deleted');
        await expect(toast.getByTestId('toast-sub')).toHaveText('Standup notes');
        await expect(page.getByTestId('prompt-card')).toHaveCount(1);
        await expect(page.getByRole('heading', { name: 'Weekly report', exact: true })).toBeVisible();
        expect(await storage.getPrompts()).toEqual([WEEKLY]);
        await shoot(page, height, `split-deleted-again-${surface}-${theme}.png`);
      });

      test(`${surface} at ${String(width)} x ${String(height)} (${theme}): editing Standup notes is refused in the editor, Weekly report Verbatim; edited again from its card, Standup notes takes the edit`, async ({ page, storage, extensionId, context, extensionErrors }) => {
        extensionErrors.allow('Failed to submit prompt form', 'the editor form reports every save it does not make, the edit refused here');
        const standupId = await openSplitByAnEarlierDeletion({ page, storage, extensionId, context }, { entry, width, height, theme });

        // A shorter title: storage, full to the byte but for what the two deletions freed, takes no edit that grows
        // past 98%, and one that does not grow went over Weekly report before the fix
        await page.getByRole('button', { name: 'Edit Standup notes', exact: true }).press('Enter');
        const title = page.getByLabel('Title', { exact: true });
        await expect(title).toHaveValue('Standup notes');
        await title.fill('Standup');
        await page.getByRole('button', { name: 'Save', exact: true }).press('Enter');
        const editor = page.getByTestId('editor-sheet');
        // Refused, where before the fix the edit went over Weekly report's title and text
        await expect(editor.getByRole('alert')).toHaveText(SAVE_REFUSED);
        await expect(title).toHaveValue('Standup');
        expect(await storage.getPrompts()).toEqual([WEEKLY, { ...STANDUP, id: standupId }]);
        await shoot(page, height, `split-edit-refused-${surface}-${theme}.png`);

        await page.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
        await page.getByRole('button', { name: 'Discard', exact: true }).press('Enter');
        await expect(editor).toHaveCount(0);
        await page.getByRole('button', { name: 'Edit Standup notes', exact: true }).press('Enter');
        await expect(title).toHaveValue('Standup notes');
        await title.fill('Standup');
        await page.getByRole('button', { name: 'Save', exact: true }).press('Enter');
        await expect(editor).toHaveCount(0);
        await expect(page.getByTestId('toast')).toContainText('Prompt saved');
        await expect(page.getByRole('heading', { name: 'Standup', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Weekly report', exact: true })).toBeVisible();
        const edited = await storage.getPrompts();
        expect(edited[0]).toEqual(WEEKLY);
        expect(edited[1]).toMatchObject({ id: standupId, title: 'Standup', content: STANDUP.content });
        await shoot(page, height, `split-edited-again-${surface}-${theme}.png`);
      });

      // Most used keys a row by its Prompt's id and shows the last Prompt that bears it: Standup notes, while the cards
      // carry the shared id. The read as the refused editor closes gives Standup notes its own id, and the row of the
      // shared id, the same element, shows Weekly report: given the keyboard back, Enter opened Weekly report, a
      // Prompt the user did not choose (Copilot 4956454321 on PR #887)
      test(`${surface} at ${String(width)} x ${String(height)} (${theme}): editing Standup notes from Analytics' Most used is refused; closed, the keyboard is on the Analytics content, its ring drawn whole, where Enter opens no Prompt`, async ({ page, storage, extensionId, context, extensionErrors }) => {
        extensionErrors.allow('Failed to submit prompt form', 'the editor form reports every save it does not make, the edit refused here');
        await seedUsageHistory(storage, [createUsageEventSeed({ promptId: SHARED_ID, platform: 'claude' }), createUsageEventSeed({ promptId: SHARED_ID, platform: 'claude' })]);
        const standupId = await openSplitByAnEarlierDeletion({ page, storage, extensionId, context }, { entry, width, height, theme });
        await page.getByRole('tab', { name: 'Analytics' }).press('Enter');

        await page.getByRole('button', { name: 'Standup notes, 2 uses. Open', exact: true }).press('Enter');
        const title = page.getByLabel('Title', { exact: true });
        await expect(title).toHaveValue('Standup notes');
        await title.fill('Standup');
        await page.getByRole('button', { name: 'Save', exact: true }).press('Enter');
        const editor = page.getByTestId('editor-sheet');
        await expect(editor.getByRole('alert')).toHaveText(SAVE_REFUSED);
        await page.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
        await page.getByRole('button', { name: 'Discard', exact: true }).press('Enter');
        await expect(editor).toHaveCount(0);
        // Read again as the editor closed: the row of the shared id shows Weekly report
        await expect(page.getByRole('button', { name: 'Weekly report, 2 uses. Open', exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: /^Standup notes, / })).toHaveCount(0);

        // The keyboard on the Analytics content, drawn as a keyboard user sees it: its ring inside it, whole
        const content = page.getByRole('main', { name: 'Analytics' });
        await expect(content).toBeFocused();
        expect(await content.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
        await animationsDone(page);
        await page.mouse.move(2, height - 2);
        const ring = await focusRingOf(content);
        expect({ style: ring.style, width: ring.width, reach: ring.reach }).toEqual({ style: 'solid', width: 2, reach: 0 });
        const sides = await ringSides(page, ring);
        test.info().annotations.push({ type: 'ring', description: JSON.stringify({ surface, theme, color: ring.color, sides }) });
        for (const side of sides) {
          expect.soft(side.worst, `the Analytics content's ring, ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
        }
        await shoot(page, height, `split-analytics-closed-${surface}-${theme}.png`);

        await page.keyboard.press('Enter');
        await animationsDone(page);
        expect(await editor.count()).toBe(0);
        await expect(content).toBeFocused();
        // Nothing written
        expect(await storage.getPrompts()).toEqual([WEEKLY, { ...STANDUP, id: standupId }]);
      });
    }
  }
});

// Storage stays too full for Standup notes' new id (24 bytes more): both cards carry the shared id through every
// write, which the id alone sent to Weekly report, the first under it (My-Prompt-Manager-idcm)
test.describe('Two Prompts stored under one id, storage still too full for the new id: each card writes its own Prompt (My-Prompt-Manager-idcm)', () => {
  for (const { surface, page: entry, width, height } of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${surface} at ${String(width)} x ${String(height)} (${theme}): Standup notes pinned, edited and deleted from its card, Weekly report as stored at each step`, async ({ page, storage, extensionId, context }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: [WEEKLY, STANDUP, OLD], settings: { ...DEFAULT_SETTINGS, theme } });
        // Room for a Pin (14 bytes at most), not for the new id
        expect(await leaveRoom(await backgroundWorker(context), 20)).toBe(20);
        await page.setViewportSize({ width, height });
        await page.goto(`chrome-extension://${extensionId}/src/${entry}`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
        await expect(page.getByTestId('prompt-card')).toHaveCount(3);
        expect((await storage.getPrompts()).map(({ id }) => id)).toEqual([SHARED_ID, SHARED_ID, OLD.id]);
        await shoot(page, height, `quota-listed-${surface}-${theme}.png`);

        // Pinned from the second card: Standup notes alone, where before the fix Weekly report was pinned, and shown on both cards
        await page.getByRole('button', { name: 'Pin Standup notes', exact: true }).press('Enter');
        await expect(page.getByRole('button', { name: 'Unpin Standup notes', exact: true })).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByRole('button', { name: 'Pin Weekly report', exact: true })).toHaveAttribute('aria-pressed', 'false');
        await expect(page.getByTestId('prompt-card')).toHaveCount(3);
        const pinned = await storage.getPrompts();
        expect(pinned.map(({ id }) => id)).toEqual([SHARED_ID, SHARED_ID, OLD.id]);
        expect(pinned[0]).toEqual(WEEKLY);
        expect(pinned[1]).toEqual({ ...STANDUP, pinned: true });
        await shoot(page, height, `quota-pinned-${surface}-${theme}.png`);

        // Edited from its card: Standup notes takes the edit, where before the fix the Save was refused at each press
        await page.getByRole('button', { name: 'Edit Standup notes', exact: true }).press('Enter');
        const title = page.getByLabel('Title', { exact: true });
        await expect(title).toHaveValue('Standup notes');
        // Shorter: storage, past 98%, takes no edit that grows
        await title.fill('Standup');
        await page.getByRole('button', { name: 'Save', exact: true }).press('Enter');
        await expect(page.getByTestId('editor-sheet')).toHaveCount(0);
        const toast = page.getByTestId('toast');
        await expect(toast.getByTestId('toast-message')).toHaveText('Prompt saved');
        await expect(page.getByRole('heading', { name: 'Standup', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Weekly report', exact: true })).toBeVisible();
        const edited = await storage.getPrompts();
        expect(edited.map(({ id }) => id)).toEqual([SHARED_ID, SHARED_ID, OLD.id]);
        expect(edited[0]).toEqual(WEEKLY);
        expect(edited[1]).toMatchObject({ title: 'Standup', content: STANDUP.content, pinned: true, createdAt: STANDUP.createdAt });
        await shoot(page, height, `quota-edited-${surface}-${theme}.png`);

        // Deleted from its editor: Standup notes alone, the Notification naming it, where before the fix both went,
        // with no Undo, under "Weekly report"
        await deleteFromItsEditor(page, 'Standup');
        await expect(toast.getByTestId('toast-message')).toHaveText('Prompt deleted');
        await expect(toast.getByTestId('toast-sub')).toHaveText('Standup');
        await expect(toast).toHaveAttribute('data-type', 'success');
        await expect(page.getByTestId('prompt-card')).toHaveCount(2);
        await expect(page.getByRole('heading', { name: 'Weekly report', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Standup', exact: true })).toHaveCount(0);
        expect(await storage.getPrompts()).toEqual([WEEKLY, OLD]);
        await shoot(page, height, `quota-deleted-${surface}-${theme}.png`);
      });
    }
  }
});
