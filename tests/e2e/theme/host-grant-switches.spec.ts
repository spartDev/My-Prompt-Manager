/**
 * E2E: the switches of the Microsoft Copilot row for its hosts to grant, in Settings (tickets
 * My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b, owner decisions of 2026-12-07). Under the row,
 * "Allow in Chrome" lists copilot.com (personal account) and copilot.cloud.microsoft (work account),
 * each with a switch named by its host that shows whether Chrome holds the host's grant. Turning one
 * on asks Chrome for the host in the user's gesture; turning it off gives the grant back. A Custom site
 * the user kept at one of them shows one info line there. A page asks Chrome for one site's permission at a
 * time, whichever control asks (My-Prompt-Manager-nzbl): a host's switch and a Custom site's wait for each
 * other.
 *
 * Playwright cannot accept Chrome's permission prompt (tests/e2e/fixtures/hosts-to-grant-build.ts), so:
 * - before the grant, on dist/ as built, the request is replaced in the page by one that records what
 *   it was asked and answers as a user who refuses, at once or when the test says so: what the switch asks,
 *   the refusal, and what waits while Chrome asks are proven; Chrome's own prompt and an accepted grant
 *   from it are not;
 * - granted, from launchWithOptionalGrant (dist/ as built holding both grants as optional ones, as after
 *   the user's grant): the revoke from the Settings switch is Chrome's own, and every open Settings follows it;
 * - on the test build loaded as is, the grant the user takes away and gives back in chrome://extensions
 *   (setHostGrant): the switch follows it both ways, with no reload.
 *
 * Light and dark, in the popup (400 x 500) and a 320px side panel. Screenshots of each state in
 * HOST_GRANT_SCREENSHOTS (test-results/host-grant-switches when unset; Playwright empties test-results
 * at each run, so set it to a folder outside it to keep them).
 */

import type { Locator, Page } from '@playwright/test';

import type { CustomSite } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { HOSTS_TO_GRANT_EXTENSION_PATH } from '../fixtures/hosts-to-grant-build';
import { focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { isGranted, launchWithOptionalGrant, revokeAsSettingsDoes, setHostGrant } from '../utils/hostGrants';
import { seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = process.env.HOST_GRANT_SCREENSHOTS ?? 'test-results/host-grant-switches';

/** The popup is 400 x 500; the side panel is at least 320 px wide (docs/DESIGN_GUIDELINES.md) */
const SURFACES = {
  popup: { width: 400, height: 500 },
  sidepanel: { width: 320, height: 700 }
} as const;
type Surface = keyof typeof SURFACES;
type Theme = 'light' | 'dark';

const PERSONAL = 'copilot.com';
const WORK = 'copilot.cloud.microsoft';
const REFUSED = "You didn't allow it in Chrome. Turn it on to ask again.";
const KEPT = 'A Custom site you added decides here';
/** WCAG 1.4.11: a focus indicator against what is beside it */
const FOCUS_CONTRAST = 3;

/** The Site settings as stored: Copilot on, and the Custom sites given */
const seedSettings = async (storage: ExtensionStorage, theme: Theme, customSites: CustomSite[] = []): Promise<void> => {
  await seedLibrary(storage, { settings: { theme } });
  await storage.seed({ promptLibrarySettings: { platformChoices: { 'copilot.microsoft.com': true }, customSites } });
};

/** Opens Settings on a surface, and gives the Microsoft Copilot row, in the middle of the view */
const openCopilotRow = async (page: Page, extensionId: string, surface: Surface, theme: Theme): Promise<Locator> => {
  await page.setViewportSize(SURFACES[surface]);
  await page.goto(`chrome-extension://${extensionId}/src/${surface}.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
  await page.getByTestId('tab-settings').click();
  const section = page.getByRole('region', { name: 'AI sites' });
  const row = section.getByTestId('site-row').filter({ has: page.getByRole('switch', { name: 'Microsoft Copilot', exact: true }) });
  await expect(row.getByTestId('host-grants')).toBeVisible();
  await row.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  return row;
};

const hostSwitch = (row: Locator, host: string): Locator => row.getByRole('switch', { name: host, exact: true });

/** The view at rest, pointer away and transitions over; a busy switch's spinner never ends, and turns on */
const shoot = async (page: Page, name: string): Promise<void> => {
  await page.mouse.move(0, 0);
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
    .map((animation) => animation.finished.catch(() => undefined))));
  await page.screenshot({ path: `${SCREENSHOT_DIR}/${name}.png` });
};

/** Fails when a line of the row sticks out of it, or the view scrolls sideways */
const expectWhole = async (page: Page, row: Locator): Promise<void> => {
  const rowBox = await row.boundingBox();
  expect(rowBox, 'the row').not.toBeNull();
  for (const line of await row.getByTestId('host-grant').all()) {
    const box = await line.boundingBox();
    expect(box, 'a host line').not.toBeNull();
    if (rowBox && box) {
      expect(box.x, 'its left edge').toBeGreaterThanOrEqual(rowBox.x);
      expect(box.x + box.width, 'its right edge').toBeLessThanOrEqual(rowBox.x + rowBox.width);
    }
    // The host's name keeps to its own box: drawn whole, never under the switch
    const name = line.locator('span').first();
    expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth), 'the host whole in its box').toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no sideways scroll').toBe(true);
};

/** What the page's chrome.permissions.request was asked, from a stand-in that answers as a user who refuses */
interface RecordedRequest {
  origins: string[];
  /** Whether the call came in the user's gesture, as Chrome requires to show its prompt */
  activation: boolean;
}

const refuseChromePrompt = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const asked: { origins: string[]; activation: boolean }[] = [];
    (window as unknown as { asked: typeof asked }).asked = asked;
    chrome.permissions.request = ((permissions: chrome.permissions.Permissions) => {
      asked.push({ origins: permissions.origins ?? [], activation: navigator.userActivation.isActive });
      return Promise.resolve(false);
    }) as typeof chrome.permissions.request;
  });

/** As refuseChromePrompt, but the prompt stays open until refuseNow */
const holdChromePrompt = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const asked: { origins: string[]; activation: boolean }[] = [];
    const held = window as unknown as { asked: typeof asked; refuseNow: () => void };
    held.asked = asked;
    chrome.permissions.request = ((permissions: chrome.permissions.Permissions) => {
      asked.push({ origins: permissions.origins ?? [], activation: navigator.userActivation.isActive });
      return new Promise<boolean>((resolve) => { held.refuseNow = () => { resolve(false); }; });
    }) as typeof chrome.permissions.request;
  });

const refuseNow = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as unknown as { refuseNow: () => void }).refuseNow(); });

/** A switch that does nothing for now, never disabled: busy with its own change, its spinner turning, or waiting for another's, with none */
const expectHeld = async (control: Locator, why: 'busy' | 'waiting'): Promise<void> => {
  await expect(control).toHaveAttribute('aria-disabled', 'true');
  await expect(control).toHaveJSProperty('disabled', false);
  await expect(control).toHaveCSS('cursor', 'wait');
  await expect(control.getByTestId('switch-spinner')).toHaveCount(why === 'busy' ? 1 : 0);
};

const askedOfChrome = (page: Page): Promise<RecordedRequest[]> =>
  page.evaluate(() => (window as unknown as { asked: RecordedRequest[] }).asked);

test.describe('The switches of the hosts to grant, as built, before any grant', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`one switch per host, named by it and off, reached by the keyboard with its ring whole (${theme})`, async ({ page, storage, extensionId, context }) => {
      await seedSettings(storage, theme);
      for (const surface of ['popup', 'sidepanel'] as const) {
        const row = await openCopilotRow(page, extensionId, surface, theme);

        await expect(row.getByRole('list', { name: 'Allow in Chrome' })).toBeVisible();
        await expect(hostSwitch(row, PERSONAL)).toHaveAttribute('aria-checked', 'false');
        await expect(hostSwitch(row, WORK)).toHaveAttribute('aria-checked', 'false');
        await expect(hostSwitch(row, PERSONAL)).toHaveAccessibleDescription('Personal account');
        await expect(hostSwitch(row, WORK)).toHaveAccessibleDescription('Work account');
        // The row's own line still names only the hosts its switch turns on
        await expect(row.getByText('copilot.microsoft.com · m365.cloud.microsoft', { exact: true })).toBeVisible();
        await expectWhole(page, row);
        await shoot(page, `no-grant-${surface}-${theme}`);

        // The keyboard goes from the row's switch to each host's, in order
        await row.getByRole('switch', { name: 'Microsoft Copilot', exact: true }).focus();
        for (const host of [PERSONAL, WORK]) {
          await page.keyboard.press('Tab');
          await expect(hostSwitch(row, host)).toBeFocused();
          const { ring, sides, contrast } = await focusedAsDrawn(page);
          expect.soft(contrast.lowest, `${host} (${surface}): its ring ${contrast.ring} against ${contrast.surface}`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
          for (const side of sides) {
            expect.soft(side.worst, `${host} (${surface}): its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
          }
        }
      }
      expect(await isGranted(context, PERSONAL)).toBe(false);
      expect(await isGranted(context, WORK)).toBe(false);
    });

    test(`a switch asks Chrome for its own host in the user's gesture; refused, it stays off and says so (${theme})`, async ({ page, storage, extensionId, context }) => {
      await seedSettings(storage, theme);
      for (const surface of ['popup', 'sidepanel'] as const) {
        const row = await openCopilotRow(page, extensionId, surface, theme);
        await refuseChromePrompt(page);
        const personal = hostSwitch(row, PERSONAL);

        // From the keyboard: the request comes with the key press, as Chrome's prompt requires
        await personal.focus();
        await page.keyboard.press('Space');

        await expect.poll(() => askedOfChrome(page)).toEqual([{ origins: [`https://${PERSONAL}/*`], activation: true }]);
        await expect(personal).toHaveAccessibleDescription(`Personal account ${REFUSED}`);
        await expect(personal).toHaveAttribute('aria-checked', 'false');
        await expect(personal).toBeFocused();
        // Said once, in the status of the host's own line
        await expect(row.getByRole('status').filter({ hasText: REFUSED })).toHaveCount(1);
        await expect(row.getByTestId('host-grant').filter({ hasText: REFUSED })).toHaveAttribute('data-host', PERSONAL);
        await expect(hostSwitch(row, WORK)).toHaveAccessibleDescription('Work account');
        await expectWhole(page, row);
        await shoot(page, `refused-${surface}-${theme}`);

        // With the pointer too, for the other host: only its own origin is asked
        await hostSwitch(row, WORK).click();
        await expect.poll(() => askedOfChrome(page)).toEqual([
          { origins: [`https://${PERSONAL}/*`], activation: true },
          { origins: [`https://${WORK}/*`], activation: true }
        ]);
        await expect(hostSwitch(row, WORK)).toHaveAttribute('aria-checked', 'false');
      }
      expect(await isGranted(context, PERSONAL)).toBe(false);
      expect(await isGranted(context, WORK)).toBe(false);
    });

    test(`while Chrome asks for a host, the other host and a Custom site that is off wait, and the reverse; answered, each is free (${theme})`, async ({ page, storage, extensionId, context }) => {
      // Open at an address Chrome has not granted: turned on, its switch asks Chrome for it
      const ollama: CustomSite = { hostname: 'ollama.lan', displayName: 'Ollama', enabled: false, dateAdded: 1_760_000_000_000 };
      await context.route('http://ollama.lan/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><title>Ollama</title>' }));
      const site = await context.newPage();
      await site.goto('http://ollama.lan/');
      await page.bringToFront();
      for (const surface of ['popup', 'sidepanel'] as const) {
        await seedSettings(storage, theme, [ollama]);
        const row = await openCopilotRow(page, extensionId, surface, theme);
        await holdChromePrompt(page);
        const personal = hostSwitch(row, PERSONAL);
        const work = hostSwitch(row, WORK);
        const custom = page.getByRole('switch', { name: 'Ollama', exact: true });

        await personal.focus();
        await page.keyboard.press('Space');
        await expectHeld(personal, 'busy');
        await expect(personal).toBeFocused();
        for (const waiting of [work, custom]) {
          await expectHeld(waiting, 'waiting');
          // Forced: Playwright waits for a control that is aria-disabled, which a user presses all the same
          await waiting.click({ force: true });
          await waiting.press('Enter');
          await expect(waiting).toBeFocused();
          await expect(waiting).toHaveAttribute('aria-checked', 'false');
        }
        expect(await askedOfChrome(page), 'one request, whatever was pressed').toEqual([{ origins: [`https://${PERSONAL}/*`], activation: true }]);
        await row.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await expectWhole(page, row);
        await shoot(page, `asking-for-a-host-${surface}-${theme}`);
        await refuseNow(page);
        await expect(personal).toHaveAccessibleDescription(`Personal account ${REFUSED}`);
        for (const control of [personal, work, custom]) {
          await expect(control).not.toHaveAttribute('aria-disabled');
        }

        // The other way: the Custom site's switch asks, the hosts' wait
        await custom.focus();
        await page.keyboard.press('Space');
        await expect.poll(async () => (await askedOfChrome(page)).map(({ origins }) => origins)).toEqual([[`https://${PERSONAL}/*`], ['http://ollama.lan/*']]);
        for (const waiting of [personal, work]) {
          await expectHeld(waiting, 'waiting');
          await waiting.click({ force: true });
          await waiting.press('Space');
          await expect(waiting).toBeFocused();
        }
        expect(await askedOfChrome(page)).toHaveLength(2);
        await row.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await shoot(page, `asking-for-a-custom-site-${surface}-${theme}`);
        await refuseNow(page);
        for (const control of [personal, work, custom]) {
          await expect(control).not.toHaveAttribute('aria-disabled');
        }
        await work.click();
        await expect.poll(async () => (await askedOfChrome(page)).at(-1)?.origins).toEqual([`https://${WORK}/*`]);
        await refuseNow(page);
      }
    });

    test(`a Custom site kept at copilot.com shows one info line on that host, and no other action (${theme})`, async ({ page, storage, extensionId }) => {
      const kept: CustomSite = { hostname: PERSONAL, displayName: 'Copilot (mine)', enabled: true, dateAdded: 1_760_000_000_000 };
      await seedSettings(storage, theme, [kept]);
      for (const surface of ['popup', 'sidepanel'] as const) {
        const row = await openCopilotRow(page, extensionId, surface, theme);

        const line = row.getByTestId('host-grant-kept');
        await expect(line).toHaveCount(1);
        await expect(line).toHaveText(KEPT);
        const keptHost = row.getByTestId('host-grant').filter({ has: page.getByTestId('host-grant-kept') });
        await expect(keptHost).toHaveAttribute('data-host', PERSONAL);
        await expect(hostSwitch(row, PERSONAL)).toHaveAccessibleDescription(`Personal account ${KEPT}`);
        await expect(hostSwitch(row, WORK)).toHaveAccessibleDescription('Work account');
        await expect(keptHost.getByRole('button')).toHaveCount(0);
        // The Custom site is still listed with the others, its switch its own
        await expect(page.getByRole('switch', { name: 'Copilot (mine)', exact: true })).toHaveAttribute('aria-checked', 'true');
        await expectWhole(page, row);
        await shoot(page, `kept-custom-site-${surface}-${theme}`);
      }
    });
  }
});

test.describe('The switches of the hosts to grant, granted as after the user\'s grant', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`both on; one turned off from Settings gives Chrome's grant back, and every open Settings follows (${theme})`, async () => {
      test.setTimeout(180_000);
      const install = await launchWithOptionalGrant();
      try {
        const { context, extensionId, worker, storage } = install;
        expect(await isGranted(context, PERSONAL)).toBe(true);
        expect(await isGranted(context, WORK)).toBe(true);
        // The first install's pending Welcome would cover Settings: start from an empty store, as the storage fixture does
        await storage.reset();
        await seedSettings(storage, theme);

        const pages: Record<Surface, { page: Page; row: Locator }> = {} as never;
        for (const surface of ['popup', 'sidepanel'] as const) {
          const page = await context.newPage();
          const row = await openCopilotRow(page, extensionId, surface, theme);
          pages[surface] = { page, row };
          await expect(hostSwitch(row, PERSONAL)).toHaveAttribute('aria-checked', 'true');
          await expect(hostSwitch(row, WORK)).toHaveAttribute('aria-checked', 'true');
          await expectWhole(page, row);
          await shoot(page, `both-granted-${surface}-${theme}`);
        }

        // Turned off in the side panel: Chrome's own revoke
        const { page: panel, row: panelRow } = pages.sidepanel;
        await panel.bringToFront();
        await hostSwitch(panelRow, WORK).click();
        await expect(hostSwitch(panelRow, WORK)).toHaveAttribute('aria-checked', 'false');
        expect(await isGranted(context, WORK)).toBe(false);
        expect(await isGranted(context, PERSONAL)).toBe(true);
        await expect(hostSwitch(panelRow, WORK)).toHaveAccessibleDescription('Work account');
        await expect(hostSwitch(panelRow, WORK)).toBeFocused();

        // The popup open beside it follows, with no reload
        const { page: popup, row: popupRow } = pages.popup;
        await expect(hostSwitch(popupRow, WORK)).toHaveAttribute('aria-checked', 'false');
        await expect(hostSwitch(popupRow, PERSONAL)).toHaveAttribute('aria-checked', 'true');
        for (const surface of ['popup', 'sidepanel'] as const) {
          await pages[surface].page.bringToFront();
          await shoot(pages[surface].page, `one-granted-${surface}-${theme}`);
        }

        // Revoked outside Settings: both follow
        await revokeAsSettingsDoes(worker, PERSONAL);
        await expect(hostSwitch(popupRow, PERSONAL)).toHaveAttribute('aria-checked', 'false');
        await expect(hostSwitch(panelRow, PERSONAL)).toHaveAttribute('aria-checked', 'false');
        await popup.close();
        await panel.close();
      } finally {
        await install.close();
      }
    });
  }
});

test.describe('The switches of the hosts to grant, changed in chrome://extensions', () => {
  test.use({ extensionPath: HOSTS_TO_GRANT_EXTENSION_PATH });

  test('a switch follows the grant the user takes away and gives back there, with no reload', async ({ page, storage, extensionId, context }) => {
    test.setTimeout(120_000);
    await seedSettings(storage, 'light');
    const row = await openCopilotRow(page, extensionId, 'popup', 'light');
    await expect(hostSwitch(row, PERSONAL)).toHaveAttribute('aria-checked', 'true');
    await expect(hostSwitch(row, WORK)).toHaveAttribute('aria-checked', 'true');

    await setHostGrant(context, extensionId, PERSONAL, false);
    await expect(hostSwitch(row, PERSONAL)).toHaveAttribute('aria-checked', 'false');
    await expect(hostSwitch(row, WORK)).toHaveAttribute('aria-checked', 'true');

    await setHostGrant(context, extensionId, PERSONAL, true);
    await expect(hostSwitch(row, PERSONAL)).toHaveAttribute('aria-checked', 'true');
  });
});
