/**
 * E2E: the page copilot.cloud.microsoft shows a signed-out visitor (My-Prompt-Manager-1e9e). It is not
 * the composer of a signed-in account: a textarea, and a div that acts as the send button
 * (tests/fixtures/composers/m365copilot-signed-out.html, read on 2026-12-31). The anchor chain of
 * Microsoft 365 Copilot finds nothing there, so:
 *
 * - the Prompts button is on the Anchored overlay, and Settings offers Place the icon;
 * - once the user has placed it by hand, it stays where they put it: no anchor of the chain comes
 *   before their pick on that page.
 *
 * Served at m365.cloud.microsoft, where the content script runs with no grant.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { BrowserContext, Page } from '@playwright/test';

import type { IconPlacementRepairs } from '../../../src/services/iconPlacementRepairs';
import { withoutWritten } from '../../../src/test/helpers/icon-placement-repairs';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { promptsButton } from '../fixtures/platform-pages';
import { seedLibrary } from '../utils/storage';

const HOSTNAME = 'm365.cloud.microsoft';
const FIELD = fs.readFileSync(path.resolve(process.cwd(), 'tests/fixtures/composers/m365copilot-signed-out.html'), 'utf8');

const SIGNED_OUT_PAGE = /* html */ `
<!DOCTYPE html>
<html lang="en-US">
  <head>
    <meta charset="utf-8" />
    <title>Copilot</title>
    <style>
      body { margin: 0; padding: 48px; font-family: sans-serif; }
      .unauth-prompt-input-border { display: flex; align-items: center; gap: 8px; width: 622px; padding: 8px; border: 1px solid #d1d1d1; border-radius: 32px; }
      .unauth-prompt-input-field { flex: 1 1 0; }
      textarea { box-sizing: border-box; width: 100%; height: 36px; border: 0; resize: none; }
      .unauth-prompt-submit { width: 36px; height: 36px; border-radius: 18px; background: #242424; }
    </style>
  </head>
  <body>${FIELD}</body>
</html>`;

/** What the user picked in Settings: the page's send button, the Prompts button before it */
const PICK = { mode: 'custom', selector: '#unauth-prompt-submit', placement: 'before' } as const;

const openSignedOut = async (context: BrowserContext): Promise<Page> => {
  await context.route(`https://${HOSTNAME}/**`, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.fulfill({ status: 200, contentType: 'text/html', body: SIGNED_OUT_PAGE });
    } else {
      await route.abort();
    }
  });
  const page = await context.newPage();
  await page.goto(`https://${HOSTNAME}/`, { waitUntil: 'domcontentloaded' });
  return page;
};

const repairsOf = async (storage: ExtensionStorage): Promise<IconPlacementRepairs> =>
  withoutWritten((await storage.get<{ iconPlacementRepairs?: IconPlacementRepairs }>('iconPlacementRepairs')).iconPlacementRepairs ?? {});

test.describe('Microsoft 365 Copilot, on the page of a signed-out visitor', () => {
  test('no anchor of the chain is found: the Prompts button is on the overlay, and Settings is told', async ({ context, storage }) => {
    await seedLibrary(storage);

    const page = await openSignedOut(context);

    await expect(promptsButton(page)).toHaveAttribute('data-mpm-placement', 'overlay');
    await expect.poll(() => repairsOf(storage)).toEqual({ [HOSTNAME]: { status: 'overlay' } });
  });

  test('the Prompts button stays where the user placed it by hand, past the grace period for a late toolbar', async ({ context, storage }) => {
    await seedLibrary(storage);
    await storage.seed({ iconPlacementRepairs: { [HOSTNAME]: { status: 'overlay', override: PICK } } });

    const page = await openSignedOut(context);

    const button = promptsButton(page);
    await expect(button).toHaveAttribute('data-mpm-placement', 'override');
    // IconPlacementController.TOOLBAR_GRACE_MS, 5 s: an anchor of the chain found by then would take the button
    await page.waitForTimeout(6_000);
    await expect(button).toHaveCount(1);
    await expect(button).toHaveAttribute('data-mpm-placement', 'override');
    expect(await button.evaluate((element) => element.nextElementSibling?.id)).toBe('unauth-prompt-submit');
    expect(await repairsOf(storage)).toEqual({ [HOSTNAME]: { status: 'override', override: PICK } });
  });
});
