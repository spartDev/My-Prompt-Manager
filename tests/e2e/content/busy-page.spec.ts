/**
 * E2E: a Custom site whose page is busy as it loads still gets the Prompts button (review round 1 of
 * tickets My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b).
 *
 * The page busy-waits in a task queued at its load event, so it runs a script of the extension only
 * once that task is done. The service worker's probe of the tab (chrome.scripting.executeScript) is
 * bounded by PAGE_PROBE_TIMEOUT_MS (2 s, src/background/background.ts), so that a tab at a host the
 * user withheld, where Chrome never settles it, holds back no later injection. A page busy longer than
 * that answers late: it gets the content script then, once, as it did before the bound. Before the
 * fix, a page busy 3.5 s got no button, even 15 s later, until a reload.
 *
 * Loads the test-only build of tests/e2e/fixtures/custom-site-build.ts, where Chrome grants the test
 * origin on load (Playwright cannot accept Chrome's permission prompt). The Element picker's wait for
 * such a page is proven by the unit tests of src/background/__tests__/background.hostGrants.test.ts.
 */

import fs from 'node:fs/promises';

import type { CustomSite } from '../../../src/types';
import { DEFAULT_CATEGORY } from '../../../src/types';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME, CUSTOM_SITE_URL } from '../fixtures/custom-site-build';
import { expect, test } from '../fixtures/extension';
import { createPromptSeed, seedLibrary } from '../utils/storage';

test.use({ extensionPath: CUSTOM_SITE_EXTENSION_PATH });

const SCREENSHOT_DIR = 'test-results/busy-page';
const ICON = '[data-prompt-library-icon]';

/** Past PAGE_PROBE_TIMEOUT_MS (2 s), as the review's probe had it */
const BUSY_MS = 3_500;

const customSite: CustomSite = {
  hostname: CUSTOM_SITE_HOSTNAME,
  displayName: 'Team notes',
  enabled: true,
  dateAdded: 1_760_000_000_000,
};

const pageBody = /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Team notes</title></head>
  <body>
    <main>
      <h1>Team notes</h1>
      <label for="notes">Message</label>
      <textarea id="notes"></textarea>
    </main>
    <script>
      window.addEventListener('load', () => {
        setTimeout(() => {
          const start = performance.now();
          while (performance.now() - start < ${String(BUSY_MS)}) { /* busy */ }
          document.title = 'busy-done';
        }, 0);
      });
    </script>
  </body>
</html>
`;

test.describe('A Custom site busy as it loads', () => {
  test(`a page busy ${String(BUSY_MS)} ms after its load gets one Prompts button once it is done`, async ({ context, storage }) => {
    await seedLibrary(storage, {
      prompts: [createPromptSeed({ id: 'notes', title: 'Summarize the thread', content: 'Summarize the thread.', category: DEFAULT_CATEGORY })],
    });
    await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [customSite] } });
    await context.route(`${CUSTOM_SITE_URL}**`, async (route) => {
      if (route.request().resourceType() === 'document') {
        await route.fulfill({ status: 200, contentType: 'text/html', body: pageBody });
      } else {
        await route.abort();
      }
    });

    const page = await context.newPage();
    await page.setViewportSize({ width: 800, height: 400 });
    await page.goto(CUSTOM_SITE_URL);
    await expect(page).toHaveTitle('busy-done', { timeout: 30_000 });

    // The probe of the load ended past its bound while the page was busy: its late answer injects
    await expect(page.locator(ICON)).toHaveCount(1, { timeout: 15_000 });
    // One content script: no second button comes from the other answers of the busy time
    await page.waitForTimeout(2_000);
    await expect(page.locator(ICON)).toHaveCount(1);

    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/busy-custom-site.png` });
  });
});
