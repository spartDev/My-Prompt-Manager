import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { USAGE_STORAGE_KEY } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { createAnalyticsScenario } from '../fixtures/test-data';
import { AnalyticsPage } from '../pages/AnalyticsPage';
import { analyticsAssertions } from '../utils/assertions';
import { animationsDone, focusRingOf, RING_TOLERANCE, ringSides } from '../utils/focusRing';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createPromptSeed, createUsageEventSeed, seedLibrary, seedUsageHistory } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

/**
 * Where the keyboard lands as the Clear history dialog closes (My-Prompt-Manager-dwg7, below). Screenshots in
 * CLEAR_HISTORY_SCREENSHOTS (test-results/clear-history when unset): clear-history-open-<surface>-<theme>.png,
 * the dialog and its border, then clear-history-cleared-<surface>-<theme>.png and
 * clear-history-failed-<surface>-<theme>.png, the Analytics content with the keyboard, and
 * last-use-gone-sidepanel-320-<theme>.png, the same once the last use has left the 30 days (My-Prompt-Manager-tysr)
 */
const SCREENSHOTS_DIR = process.env.CLEAR_HISTORY_SCREENSHOTS ?? 'test-results/clear-history';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

const PROMPTS = [
  createPromptSeed({ id: 'standup', title: 'Standup notes', category: 'Uncategorized' }),
  createPromptSeed({ id: 'summarize', title: 'Summarize', category: 'Uncategorized' })
];

/** Three uses of PROMPTS in the last days: Analytics shows them, and Clear history under them */
const USES = [1, 2, 3].map((daysAgo, index) =>
  createUsageEventSeed({ promptId: index === 0 ? 'summarize' : 'standup', timestamp: Date.now() - daysAgo * 24 * 60 * 60 * 1000, platform: 'claude' })
);

/** In the page, before its own scripts: once the test arms it, every write of the usage history is refused, as Chrome refuses a write */
const refuseUsageWritesWhenArmed = (): void => {
  const state = window as Window & { __refuseUsageWrites?: boolean };
  const local = chrome.storage.local;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) =>
    state.__refuseUsageWrites === true && 'usageHistory' in items ? Promise.reject(new Error('The write was refused')) : set(items);
};

const refuseTheUsageWrites = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __refuseUsageWrites?: boolean }).__refuseUsageWrites = true; });

/** The surface open on Analytics in `theme`, the writes of its usage history refused once the test arms it */
const openAnalytics = async (page: Page, extensionId: string, surface: (typeof SURFACES)[number], theme: 'light' | 'dark'): Promise<AnalyticsPage> => {
  await page.addInitScript(refuseUsageWritesWhenArmed);
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
  const analytics = new AnalyticsPage(page);
  await analytics.navigateToAnalyticsTab();
  await expect(analytics.getWeekdayBars()).toHaveCount(7);
  return analytics;
};

/** A keyboard user on Clear history, Enter: the dialog opens on Cancel */
const openTheDialogFromTheKeyboard = async (analytics: AnalyticsPage): Promise<{ opener: Locator; dialog: Locator }> => {
  const opener = analytics.getClearHistoryButton();
  await opener.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  await opener.focus();
  await opener.press('Enter');
  const dialog = analytics.getClearHistoryModal();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  return { opener, dialog };
};

/**
 * The Analytics content with the keyboard, as a keyboard user sees it: `:focus-visible`, its ring a 2px solid
 * outline drawn inside it (reach 0, its edges being the Section's), its left and right sides whole. Those run
 * down the content's 16px gutters (`px-4`), where no card lies. The top and bottom sides are noted in the
 * `ring` annotation, not held: a card that crosses the content's edge, scrolled past the top or running past
 * the bottom, is painted over them, as each card rises with a transform (`animate-card-rise`, its fill kept)
 * that paints it after the content's own outline. After a clear in the popup the content stays scrolled, and the
 * empty Analytics' first card covers the middle of the top side (2jk9's ring, reported apart)
 */
const expectTheContentWithTheKeyboard = async (page: Page, label: string): Promise<void> => {
  const content = page.getByRole('main', { name: 'Analytics' });
  await expect(content, `${label}: the Analytics content has the keyboard`).toBeFocused();
  expect(await content.evaluate((element) => element.matches(':focus-visible')), `${label}: :focus-visible`).toBe(true);
  await animationsDone(page);
  await page.mouse.move(2, (page.viewportSize()?.height ?? 500) - 2);
  const ring = await focusRingOf(content);
  expect({ style: ring.style, width: ring.width, reach: ring.reach }, `${label}: its ring`).toEqual({ style: 'solid', width: 2, reach: 0 });
  const sides = await ringSides(page, ring);
  test.info().annotations.push({ type: 'ring', description: JSON.stringify({ label, color: ring.color, sides }) });
  for (const side of sides.filter(({ side: name }) => name === 'left' || name === 'right')) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
};

test.describe('Analytics clear history', () => {
  test.describe('Modal interactions', () => {
    test('modal opens on click', async ({ context, storage, extensionId }) => {
      // Seed data with usage history
      const scenario = createAnalyticsScenario('VARIED_USAGE');
      await seedLibrary(storage, {
        prompts: scenario.prompts,
        categories: scenario.categories,
        settings: scenario.settings,
      });
      await seedUsageHistory(storage, scenario.usageHistory);

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`, { waitUntil: 'domcontentloaded' });

      const analyticsPage = new AnalyticsPage(page);
      await analyticsPage.navigateToAnalyticsTab();

      // Click clear history button
      await analyticsPage.getClearHistoryButton().click();

      // Verify modal is visible
      const modal = analyticsPage.getClearHistoryModal();
      await expect(modal).toBeVisible();
    });

    test('modal shows warning message', async ({ context, storage, extensionId }) => {
      const scenario = createAnalyticsScenario('VARIED_USAGE');
      await seedLibrary(storage, {
        prompts: scenario.prompts,
        categories: scenario.categories,
        settings: scenario.settings,
      });
      await seedUsageHistory(storage, scenario.usageHistory);

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`, { waitUntil: 'domcontentloaded' });

      const analyticsPage = new AnalyticsPage(page);
      await analyticsPage.navigateToAnalyticsTab();

      // Open the modal
      await analyticsPage.getClearHistoryButton().click();
      await analyticsAssertions.clearHistoryModalVisible(page);

      // Verify warning message is displayed
      await expect(page.getByText('This will permanently delete all your usage analytics data')).toBeVisible();
      await expect(page.getByText('This action cannot be undone')).toBeVisible();
    });

    test('cancel closes modal without clearing', async ({ context, storage, extensionId }) => {
      const scenario = createAnalyticsScenario('VARIED_USAGE');
      await seedLibrary(storage, {
        prompts: scenario.prompts,
        categories: scenario.categories,
        settings: scenario.settings,
      });
      await seedUsageHistory(storage, scenario.usageHistory);

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`, { waitUntil: 'domcontentloaded' });

      const analyticsPage = new AnalyticsPage(page);
      await analyticsPage.navigateToAnalyticsTab();

      // Open modal and cancel
      await analyticsPage.getClearHistoryButton().click();
      await analyticsAssertions.clearHistoryModalVisible(page);
      await analyticsPage.cancelClearHistory();

      // Verify modal is closed
      await analyticsAssertions.clearHistoryModalHidden(page);

      // Verify data is still present (Full Dashboard button should still be visible)
      await analyticsAssertions.expandButtonVisible(page);

      // Verify storage still has data
      const usageData = await storage.get<{ [USAGE_STORAGE_KEY]: unknown[] }>(USAGE_STORAGE_KEY);
      expect(usageData[USAGE_STORAGE_KEY]).toBeDefined();
      expect(usageData[USAGE_STORAGE_KEY].length).toBeGreaterThan(0);
    });

    test('backdrop click closes modal', async ({ context, storage, extensionId }) => {
      const scenario = createAnalyticsScenario('VARIED_USAGE');
      await seedLibrary(storage, {
        prompts: scenario.prompts,
        categories: scenario.categories,
        settings: scenario.settings,
      });
      await seedUsageHistory(storage, scenario.usageHistory);

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`, { waitUntil: 'domcontentloaded' });

      const analyticsPage = new AnalyticsPage(page);
      await analyticsPage.navigateToAnalyticsTab();

      // Open modal
      await analyticsPage.getClearHistoryButton().click();
      await analyticsAssertions.clearHistoryModalVisible(page);

      // Click backdrop (the div with aria-hidden="true" that's behind the dialog)
      // We click at a position that's on the backdrop but not on the dialog
      await page.locator('div[role="presentation"]').click({ position: { x: 5, y: 5 } });

      // Verify modal is closed
      await analyticsAssertions.clearHistoryModalHidden(page);

      // Verify data is still present
      const usageData = await storage.get<{ [USAGE_STORAGE_KEY]: unknown[] }>(USAGE_STORAGE_KEY);
      expect(usageData[USAGE_STORAGE_KEY].length).toBeGreaterThan(0);
    });
  });

  test.describe('Clear functionality', () => {
    test('confirm removes all history and storage is cleared', async ({ context, storage, extensionId }) => {
      const scenario = createAnalyticsScenario('VARIED_USAGE');
      await seedLibrary(storage, {
        prompts: scenario.prompts,
        categories: scenario.categories,
        settings: scenario.settings,
      });
      await seedUsageHistory(storage, scenario.usageHistory);

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`, { waitUntil: 'domcontentloaded' });

      const analyticsPage = new AnalyticsPage(page);
      await analyticsPage.navigateToAnalyticsTab();

      // Clear history via confirmation
      await analyticsPage.confirmClearHistory();

      // Verify storage is cleared
      const usageData = await storage.get<{ [USAGE_STORAGE_KEY]: unknown[] }>(USAGE_STORAGE_KEY);
      expect(usageData[USAGE_STORAGE_KEY]).toEqual([]);

      // Verify empty state shown
      await analyticsAssertions.tabEmptyState(page);
    });

    test('loading state is shown during clear operation', async ({ context, storage, extensionId }) => {
      const scenario = createAnalyticsScenario('VARIED_USAGE');
      await seedLibrary(storage, {
        prompts: scenario.prompts,
        categories: scenario.categories,
        settings: scenario.settings,
      });
      await seedUsageHistory(storage, scenario.usageHistory);

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`, { waitUntil: 'domcontentloaded' });

      const analyticsPage = new AnalyticsPage(page);
      await analyticsPage.navigateToAnalyticsTab();

      // Open modal
      await analyticsPage.getClearHistoryButton().click();
      const modal = analyticsPage.getClearHistoryModal();
      await expect(modal).toBeVisible();

      // Get the Clear History button in the modal
      const clearButton = modal.getByRole('button', { name: 'Clear History' });

      // The button should initially show "Clear History"
      await expect(clearButton).toHaveText('Clear History');

      // Click: while the history is cleared the button reads "Clearing...", aria-disabled and never disabled
      // (Loading State; busy-buttons.spec.ts reads that state, its write held)
      await clearButton.click();

      // Wait for the operation to complete and modal to close
      await expect(modal).toBeHidden();

      // Verify data was cleared
      await analyticsAssertions.tabEmptyState(page);
    });

    test('Full Dashboard button hides after clear', async ({ context, storage, extensionId }) => {
      const scenario = createAnalyticsScenario('VARIED_USAGE');
      await seedLibrary(storage, {
        prompts: scenario.prompts,
        categories: scenario.categories,
        settings: scenario.settings,
      });
      await seedUsageHistory(storage, scenario.usageHistory);

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`, { waitUntil: 'domcontentloaded' });

      const analyticsPage = new AnalyticsPage(page);
      await analyticsPage.navigateToAnalyticsTab();

      // Verify Full Dashboard button is visible before clearing
      const expandButton = analyticsPage.getExpandDashboardButton();
      await expect(expandButton).toBeVisible();

      // Clear history
      await analyticsPage.confirmClearHistory();

      // Verify Full Dashboard button is hidden after clearing
      await expect(expandButton).toBeHidden();

      // The error view hides the button too: the clear went through, the empty state shows and storage
      // holds no usage history
      await analyticsAssertions.tabEmptyState(page);
      const usageData = await storage.get<{ [USAGE_STORAGE_KEY]: unknown[] }>(USAGE_STORAGE_KEY);
      expect(usageData[USAGE_STORAGE_KEY]).toEqual([]);
    });
  });

  test.describe('Button visibility', () => {
    test('clear button is only visible when data exists', async ({ context, storage, extensionId }) => {
      // Start with empty data
      const emptyScenario = createAnalyticsScenario('EMPTY');
      await seedLibrary(storage, {
        prompts: emptyScenario.prompts,
        categories: emptyScenario.categories,
        settings: emptyScenario.settings,
      });
      await seedUsageHistory(storage, emptyScenario.usageHistory);

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`, { waitUntil: 'domcontentloaded' });

      const analyticsPage = new AnalyticsPage(page);
      await analyticsPage.navigateToAnalyticsTab();

      // Verify empty state is shown
      await analyticsAssertions.tabEmptyState(page);

      // Verify clear button is NOT visible when no data
      await expect(analyticsPage.getClearHistoryButton()).toBeHidden();
    });

    test('clear button becomes hidden after clearing data', async ({ context, storage, extensionId }) => {
      const scenario = createAnalyticsScenario('VARIED_USAGE');
      await seedLibrary(storage, {
        prompts: scenario.prompts,
        categories: scenario.categories,
        settings: scenario.settings,
      });
      await seedUsageHistory(storage, scenario.usageHistory);

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`, { waitUntil: 'domcontentloaded' });

      const analyticsPage = new AnalyticsPage(page);
      await analyticsPage.navigateToAnalyticsTab();

      // Verify clear button is visible before clearing
      await expect(analyticsPage.getClearHistoryButton()).toBeVisible();

      // Clear history
      await analyticsPage.confirmClearHistory();

      // Verify clear button is now hidden
      await expect(analyticsPage.getClearHistoryButton()).toBeHidden();

      // The error view hides the button too: the clear went through, the empty state shows and storage
      // holds no usage history
      await analyticsAssertions.tabEmptyState(page);
      const usageData = await storage.get<{ [USAGE_STORAGE_KEY]: unknown[] }>(USAGE_STORAGE_KEY);
      expect(usageData[USAGE_STORAGE_KEY]).toEqual([]);
    });
  });

  test.describe('Storage verification', () => {
    test('storage.get confirms usageHistory is cleared', async ({ context, storage, extensionId }) => {
      const scenario = createAnalyticsScenario('VARIED_USAGE');
      await seedLibrary(storage, {
        prompts: scenario.prompts,
        categories: scenario.categories,
        settings: scenario.settings,
      });
      await seedUsageHistory(storage, scenario.usageHistory);

      // Verify initial data exists
      const initialData = await storage.get<{ [USAGE_STORAGE_KEY]: unknown[] }>(USAGE_STORAGE_KEY);
      expect(initialData[USAGE_STORAGE_KEY].length).toBe(scenario.usageHistory.length);

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`, { waitUntil: 'domcontentloaded' });

      const analyticsPage = new AnalyticsPage(page);
      await analyticsPage.navigateToAnalyticsTab();

      // Clear history
      await analyticsPage.confirmClearHistory();

      // Verify storage is completely cleared
      const clearedData = await storage.get<{ [USAGE_STORAGE_KEY]: unknown[] }>(USAGE_STORAGE_KEY);
      expect(clearedData[USAGE_STORAGE_KEY]).toEqual([]);
    });
  });

  // My-Prompt-Manager-dwg7: the Clear history button that opened the dialog goes with the history it clears, and the
  // error screen of a clear that fails has no control, so the dialog's way back (useModalFocus) found nothing and
  // the keyboard was left on the document. The Analytics content takes it, in the commit that closes the dialog
  test.describe('Where the keyboard lands as the dialog closes (My-Prompt-Manager-dwg7)', () => {
    for (const surface of SURFACES) {
      for (const theme of ['light', 'dark'] as const) {
        const where = `${surface.name}, ${theme}`;

        test(`a clear that works, from the keyboard (${where}): the Analytics content takes the keyboard, its ring drawn, never the document`, async ({ page, storage, extensionId }) => {
          await seedLibrary(storage, { prompts: PROMPTS, settings: { theme } });
          await seedUsageHistory(storage, USES);
          const analytics = await openAnalytics(page, extensionId, surface, theme);
          const { dialog } = await openTheDialogFromTheKeyboard(analytics);
          await animationsDone(page);
          await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `clear-history-open-${surface.name}-${theme}.png`) });

          await page.keyboard.press('Tab');
          await expect(dialog.getByRole('button', { name: 'Clear History', exact: true })).toBeFocused();
          await watchTheKeyboard(page);
          await page.keyboard.press('Enter');

          await expect(dialog).toBeHidden();
          await expect(page.getByTestId('stats-empty')).toBeVisible();
          await expect(analytics.getClearHistoryButton()).toHaveCount(0);
          expect(await storage.get<{ [USAGE_STORAGE_KEY]: unknown[] }>(USAGE_STORAGE_KEY)).toEqual({ [USAGE_STORAGE_KEY]: [] });
          await expectTheContentWithTheKeyboard(page, `Cleared (${where})`);
          await expectNeverOnTheDocument(page, `the Analytics content, the history cleared (${where})`);
          await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `clear-history-cleared-${surface.name}-${theme}.png`) });
        });

        test(`a clear that fails, from the keyboard (${where}): the dialog closes on the error, and the Analytics content, which shows it, takes the keyboard, never the document`, async ({ page, storage, extensionId }) => {
          await seedLibrary(storage, { prompts: PROMPTS, settings: { theme } });
          await seedUsageHistory(storage, USES);
          const analytics = await openAnalytics(page, extensionId, surface, theme);
          const { dialog } = await openTheDialogFromTheKeyboard(analytics);
          await page.keyboard.press('Tab');
          await refuseTheUsageWrites(page);
          await watchTheKeyboard(page);
          await page.keyboard.press('Enter');

          await expect(page.getByRole('alert')).toContainText('Unable to load analytics');
          await expect(dialog).toBeHidden();
          await expect(page.getByRole('main', { name: 'Analytics' }).getByRole('alert')).toBeVisible();
          await expectTheContentWithTheKeyboard(page, `Failed (${where})`);
          await expectNeverOnTheDocument(page, `the Analytics content, the clear failed (${where})`);
          expect((await storage.get<{ [USAGE_STORAGE_KEY]: unknown[] }>(USAGE_STORAGE_KEY))[USAGE_STORAGE_KEY]).toHaveLength(USES.length);
          await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `clear-history-failed-${surface.name}-${theme}.png`) });
        });
      }

      for (const theme of ONE_THEME) {
        const where = `${surface.name}, ${theme}`;

        test(`a clear that fails, then a use counted (${where}): Analytics comes back with its data and no dialog, the keyboard still on its content`, async ({ page, storage, extensionId }) => {
          await seedLibrary(storage, { prompts: PROMPTS, settings: { theme } });
          await seedUsageHistory(storage, USES);
          const analytics = await openAnalytics(page, extensionId, surface, theme);
          const { dialog } = await openTheDialogFromTheKeyboard(analytics);
          await page.keyboard.press('Tab');
          await refuseTheUsageWrites(page);
          await page.keyboard.press('Enter');
          await expect(page.getByRole('alert')).toContainText('Unable to load analytics');

          // A use counted meanwhile, an Insertion on a Platform: Analytics reads the history again, and the error goes.
          // The content, one element with the error or the data, keeps the keyboard
          await watchTheKeyboard(page);
          await seedUsageHistory(storage, [...USES, createUsageEventSeed({ promptId: 'standup', platform: 'claude' })]);
          await expect(analytics.getHeroTotal()).toHaveText('4');
          await expect(dialog).toBeHidden();
          await expect(page.getByRole('main', { name: 'Analytics' })).toBeFocused();
          await expectNeverOnTheDocument(page, `the Analytics content, its data back after a failed clear (${where})`);
        });

        test(`Cancel, Escape and a click of the backdrop (${where}): the keyboard back on Clear history, as before`, async ({ page, storage, extensionId }) => {
          await seedLibrary(storage, { prompts: PROMPTS, settings: { theme } });
          await seedUsageHistory(storage, USES);
          const analytics = await openAnalytics(page, extensionId, surface, theme);
          const content = page.getByRole('main', { name: 'Analytics' });

          for (const way of ['Cancel', 'Escape', 'a click of the backdrop'] as const) {
            const { opener, dialog } = await openTheDialogFromTheKeyboard(analytics);
            if (way === 'Cancel') {
              await page.keyboard.press('Enter');
            } else if (way === 'Escape') {
              await page.keyboard.press('Escape');
            } else {
              const backdrop = await page.getByTestId('modal-backdrop').boundingBox();
              if (!backdrop) {
                throw new Error('The backdrop is not on the screen');
              }
              await page.mouse.click(backdrop.x + 8, backdrop.y + 8);
            }
            await expect(dialog, way).toBeHidden();
            await expect(opener, `${way}: Clear history has the keyboard back`).toBeFocused();
            await expect(content, way).not.toBeFocused();
          }
          expect((await storage.get<{ [USAGE_STORAGE_KEY]: unknown[] }>(USAGE_STORAGE_KEY))[USAGE_STORAGE_KEY]).toHaveLength(USES.length);
        });
      }
    }
  });

  // My-Prompt-Manager-tysr: a side panel left open follows the local day, and the uses that leave the 30 days go, the
  // last one with Clear history, with no press of the user's
  test.describe('Where the keyboard goes as the last use leaves the 30 days (My-Prompt-Manager-tysr)', () => {
    const today = new Date();
    const dayAt = (days: number, hours: number, minutes = 0) =>
      new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, hours, minutes).getTime();
    /** The laptop, asleep at midnight, wakes at 14:00 the next day */
    const sleepPastMidnight = (page: Page) => page.clock.fastForward(dayAt(1, 14) - dayAt(0, 23, 45));

    for (const theme of ['light', 'dark'] as const) {
      const where = `sidepanel-320, ${theme}`;

      /** The side panel on Analytics at 23:45, over one use made on the first of the 30 days */
      const openBeforeMidnight = async (page: Page, storage: ExtensionStorage, extensionId: string): Promise<AnalyticsPage> => {
        await seedLibrary(storage, { prompts: PROMPTS, settings: { theme } });
        await seedUsageHistory(storage, [createUsageEventSeed({ promptId: 'standup', timestamp: dayAt(-29, 12), platform: 'claude' })]);
        await page.clock.install({ time: dayAt(0, 23, 45) });
        const analytics = await openAnalytics(page, extensionId, SURFACES[1], theme);
        await expect(analytics.getHeroTotal()).toHaveText('1');
        return analytics;
      };

      test(`from Clear history, asleep at midnight and woken later (${where}): the Analytics content takes the keyboard, its ring drawn, never the document`, async ({ page, storage, extensionId }) => {
        const analytics = await openBeforeMidnight(page, storage, extensionId);
        // Reached with Tab, as a keyboard user does
        await analytics.getClearHistoryButton().focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await expect(analytics.getClearHistoryButton()).toBeFocused();
        await watchTheKeyboard(page);

        await sleepPastMidnight(page);

        await expect(page.getByTestId('stats-empty')).toBeVisible();
        await expect(analytics.getClearHistoryButton()).toHaveCount(0);
        await expectTheContentWithTheKeyboard(page, `The last use gone (${where})`);
        await expectNeverOnTheDocument(page, `the Analytics content, the last use gone (${where})`);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `last-use-gone-sidepanel-320-${theme}.png`) });
      });

      test(`from the Clear history dialog, open meanwhile, on Cancel (${where}): the Analytics content takes the keyboard, its ring drawn, never the document`, async ({ page, storage, extensionId }) => {
        const analytics = await openBeforeMidnight(page, storage, extensionId);
        const { dialog } = await openTheDialogFromTheKeyboard(analytics);
        await watchTheKeyboard(page);

        await sleepPastMidnight(page);

        await expect(page.getByTestId('stats-empty')).toBeAttached();
        await expect(page.getByRole('button', { name: 'Clear history', exact: true, includeHidden: true })).toHaveCount(0);
        await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(dialog).toBeHidden();
        await expectTheContentWithTheKeyboard(page, `Cancel, the last use gone (${where})`);
        await expectNeverOnTheDocument(page, `the Analytics content, Cancel with the last use gone (${where})`);
      });
    }
  });
});
