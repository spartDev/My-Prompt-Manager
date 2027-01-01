/**
 * E2E: the same invalid file chosen twice in a row for Import (My-Prompt-Manager-c6ao), on the built
 * extension.
 *
 * Chrome fires no change event when the file chosen is the one the file input already holds. Import
 * empties its input as soon as a file is chosen, so the same file chosen again after a failure is read
 * again, and "Import failed" shows again. The file is chosen by its path, as Chrome's file chooser gives
 * it: Chromium then compares it with the input's file, as it does for a person's choice. A file given as
 * a buffer is a new file at each choice and always fires the change event, so it cannot show this bug.
 *
 * In light, in the popup (400 x 500) and a side panel 320 x 600. Screenshots of the second failure
 * in IMPORT_SAME_FILE_SCREENSHOTS (test-results/import-same-file when unset):
 * import-failed-again-<surface>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from '../fixtures/extension';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.IMPORT_SAME_FILE_SCREENSHOTS ?? 'test-results/import-same-file';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

const PROMPTS = [
  createPromptSeed({ id: 'standup', title: 'Standup notes', category: 'Uncategorized' }),
  createPromptSeed({ id: 'summarize', title: 'Summarize', category: 'Uncategorized' })
];

const INVALID_JSON = 'Invalid JSON format. Please select a valid backup file.';

test.describe('Import: the same file chosen twice in a row', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ONE_THEME) {
    for (const surface of SURFACES) {
      test(`an invalid file chosen twice in a row (${surface.name}, ${theme}): "Import failed" both times, the keyboard on the idle Import, the Library unchanged`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Import failed', 'the test imports a file that is not a backup, twice');
        await seedLibrary(storage, { prompts: PROMPTS, settings: { theme } });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        await page.getByTestId('tab-settings').click();
        await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

        // The invalid file, on disk: the same path both times
        const invalidFile = test.info().outputPath('notes.json');
        await fs.mkdir(path.dirname(invalidFile), { recursive: true });
        await fs.writeFile(invalidFile, 'not a backup');
        let fileChoosers = 0;
        page.on('filechooser', () => { fileChoosers += 1; });

        // A keyboard user on Import
        const importButton = page.getByRole('button', { name: 'Import', exact: true });
        await importButton.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await importButton.focus();
        const failure = page.getByRole('alert').filter({ hasText: 'Import failed' });

        for (const attempt of [1, 2]) {
          const chooser = page.waitForEvent('filechooser');
          await page.keyboard.press('Enter');
          await (await chooser).setFiles(invalidFile);

          await expect(failure, `attempt ${String(attempt)}: the failure Notification`).toBeVisible();
          await expect(failure.getByText(INVALID_JSON, { exact: true })).toBeVisible();
          await expect(importButton, `attempt ${String(attempt)}: the keyboard on Import`).toBeFocused();
          await expect(importButton).not.toHaveAttribute('aria-disabled');
          if (attempt === 1) {
            // Escape takes the first Notification away, so the one that shows next is the second failure
            await page.keyboard.press('Escape');
            await expect(failure).toHaveCount(0);
            await expect(importButton).toBeFocused();
          }
        }

        expect(fileChoosers).toBe(2);
        expect(await storage.getPrompts()).toHaveLength(PROMPTS.length);
        await page.mouse.move(1, 1);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `import-failed-again-${surface.name}-${theme}.png`), animations: 'disabled' });
      });
    }
  }
});
