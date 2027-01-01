/**
 * E2E: the switches of the Microsoft Copilot row for its hosts to grant, in Settings (tickets
 * My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b, owner decisions of 2026-12-07). Under the row,
 * "Allow in Chrome" lists copilot.com (personal account) and copilot.cloud.microsoft (work account),
 * each with a switch named by its host that shows whether Chrome holds the host's grant. Turning one
 * on asks Chrome for the host in the user's gesture; turning it off gives the grant back. While a Custom
 * site is kept at one of them, on or off, its switch stays on, unavailable, and one info line says why and
 * what frees it; with no grant, it is off and free, and the line says why to turn it on
 * (My-Prompt-Manager-64ld). A page asks Chrome for one site's permission at a time, whichever control asks
 * (My-Prompt-Manager-nzbl): a host's switch and a Custom site's wait for each other.
 *
 * Playwright cannot accept Chrome's permission prompt (tests/e2e/fixtures/hosts-to-grant-build.ts), so:
 * - before the grant, on dist/ as built, the request is replaced in the page by one that records what
 *   it was asked and answers as a user who refuses, at once or when the test says so: what the switch asks,
 *   the refusal, and what waits while Chrome asks are proven; Chrome's own prompt and an accepted grant
 *   from it are not;
 * - granted, from launchWithOptionalGrant (dist/ as built holding both grants as optional ones, as after
 *   the user's grant): the revoke from the Settings switch is Chrome's own, and every open Settings follows
 *   it; with a Custom site kept at copilot.com, no press of the host's switch takes the grant, and the
 *   Custom site's switch, the host's and the pages open there agree at each step, on every port;
 * - on the test build loaded as is, the grant the user takes away and gives back in chrome://extensions
 *   (setHostGrant): the switch follows it both ways, with no reload, with a Custom site kept there too; and
 *   the unavailable switch as drawn: its colors, its ring, and forced colors.
 *
 * Light and dark, in the popup (400 x 500) and a 320px side panel. Screenshots of each state in
 * HOST_GRANT_SCREENSHOTS (test-results/host-grant-switches when unset; Playwright empties test-results
 * at each run, so set it to a folder outside it to keep them).
 *
 * The tests that read nothing drawn in the colors of a theme run in light alone (ONE_THEME,
 * tests/e2e/utils/themes.ts), whatever the surfaces above say.
 */

import type { Locator, Page } from '@playwright/test';

import type { CustomSite } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { HOSTS_TO_GRANT_EXTENSION_PATH } from '../fixtures/hosts-to-grant-build';
import { openPlatform, promptsButton } from '../fixtures/platform-pages';
import { animationsDone, focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { emulateForcedColors, holdForcedColors, systemColors } from '../utils/forcedColors';
import { isGranted, launchWithOptionalGrant, revokeAsSettingsDoes, setHostGrant } from '../utils/hostGrants';
import { seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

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
/** A Custom site kept at copilot.com, and what the host's line says with the grant, then without it */
const KEPT_SITE: CustomSite = { hostname: PERSONAL, displayName: 'Copilot (mine)', enabled: true, dateAdded: 1_760_000_000_000 };
const KEPT = 'Your custom site copilot.com uses this access, and its own switch decides there. To turn this switch off, first remove that site from the list below.';
const KEPT_NO_GRANT = 'Your custom site copilot.com needs this access to work. Turn this switch on to allow it.';
/** An on switch that is unavailable (bg-accent-unavailable, its knob in on-accent-unavailable) */
const UNAVAILABLE = {
  light: { track: 'rgb(189, 158, 238)', knob: 'rgb(255, 255, 255)' },
  dark: { track: 'rgb(79, 49, 138)', knob: 'rgb(134, 130, 143)' }
} as const;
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
const keptSiteSwitch = (page: Page): Locator => page.getByRole('switch', { name: KEPT_SITE.displayName, exact: true });

/** The host's switch held on by the Custom site kept there: unavailable, never disabled, and it says why */
const expectLocked = async (row: Locator): Promise<void> => {
  const control = hostSwitch(row, PERSONAL);
  await expect(control).toHaveAttribute('aria-checked', 'true');
  await expect(control).toHaveAttribute('aria-disabled', 'true');
  await expect(control).toHaveJSProperty('disabled', false);
  await expect(control).toHaveAccessibleDescription(`Personal account ${KEPT}`);
  await expect(row.getByTestId('host-grant-kept')).toHaveText(KEPT);
};

/** Presses a switch as a user does with the pointer, Space and Enter; forced: Playwright waits for a control that is aria-disabled */
const pressEveryWay = async (page: Page, control: Locator): Promise<void> => {
  await control.click({ force: true });
  await control.press('Space');
  await control.press('Enter');
  // What a press would have started has long ended
  await page.waitForTimeout(500);
};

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
  }

  for (const theme of ONE_THEME) {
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

    test(`a Custom site kept at copilot.com, Chrome holding no grant: the switch is off and free, says why to turn it on, and asks Chrome (${theme})`, async ({ page, storage, extensionId }) => {
      await seedSettings(storage, theme, [KEPT_SITE]);
      for (const surface of ['popup', 'sidepanel'] as const) {
        const row = await openCopilotRow(page, extensionId, surface, theme);
        await refuseChromePrompt(page);
        const personal = hostSwitch(row, PERSONAL);

        const line = row.getByTestId('host-grant-kept');
        await expect(line).toHaveCount(1);
        await expect(line).toHaveText(KEPT_NO_GRANT);
        const keptHost = row.getByTestId('host-grant').filter({ has: page.getByTestId('host-grant-kept') });
        await expect(keptHost).toHaveAttribute('data-host', PERSONAL);
        // Never on while Chrome holds no grant, the Custom site's own switch on
        await expect(personal).toHaveAttribute('aria-checked', 'false');
        await expect(personal).not.toHaveAttribute('aria-disabled');
        await expect(personal).toHaveAccessibleDescription(`Personal account ${KEPT_NO_GRANT}`);
        await expect(hostSwitch(row, WORK)).toHaveAccessibleDescription('Work account');
        await expect(keptSiteSwitch(page)).toHaveAttribute('aria-checked', 'true');
        await expectWhole(page, row);
        await shoot(page, `kept-custom-site-no-grant-${surface}-${theme}`);

        await personal.focus();
        await page.keyboard.press('Space');
        await expect.poll(() => askedOfChrome(page)).toEqual([{ origins: [`https://${PERSONAL}/*`], activation: true }]);
        await expect(personal).toHaveAccessibleDescription(`Personal account ${KEPT_NO_GRANT} ${REFUSED}`);
        await expect(personal).toHaveAttribute('aria-checked', 'false');
        await expect(personal).not.toHaveAttribute('aria-disabled');
        await expect(personal).toBeFocused();
      }
    });
  }
});

test.describe('The switches of the hosts to grant, granted as after the user\'s grant', () => {
  for (const theme of ONE_THEME) {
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

test.describe('A Custom site kept at copilot.com, granted as after the user\'s grant (My-Prompt-Manager-64ld)', () => {
  for (const theme of ONE_THEME) {
    test(`no press of the host's switch takes the grant; the Custom site's switch and the pages there agree; the site removed in another window, the host's switch is free at once and turns the access off (${theme})`, async () => {
      test.setTimeout(240_000);
      const install = await launchWithOptionalGrant();
      try {
        const { context, extensionId, storage } = install;
        await storage.reset();
        await seedSettings(storage, theme, [KEPT_SITE]);
        // The Custom site is its host's, whatever the port: the grant and its switch cover both pages
        const chats = [
          await openPlatform(context, 'copilot', { url: `https://${PERSONAL}/` }),
          await openPlatform(context, 'copilot', { url: `https://${PERSONAL}:8443/` })
        ];
        const expectRunning = async (running: boolean, when: string): Promise<void> => {
          for (const chat of chats) {
            await expect(promptsButton(chat), `${chat.url()}, ${when}`).toHaveCount(running ? 1 : 0, { timeout: 30_000 });
          }
        };
        await expectRunning(true, 'the Custom site on');

        const panel = await context.newPage();
        const row = await openCopilotRow(panel, extensionId, 'sidepanel', theme);
        const personal = hostSwitch(row, PERSONAL);
        const mine = keptSiteSwitch(panel);
        await expect(personal).toHaveAttribute('aria-checked', 'true');

        // The host's switch pressed: Chrome keeps the grant, and the Custom site, still on, still runs
        await pressEveryWay(panel, personal);
        expect(await isGranted(context, PERSONAL), 'the grant, after the presses').toBe(true);
        await expect(mine).toHaveAttribute('aria-checked', 'true');
        await expectRunning(true, 'after the presses');
        await expectLocked(row);
        await expect(personal).toBeFocused();
        await expectWhole(panel, row);
        await shoot(panel, `kept-custom-site-pressed-sidepanel-${theme}`);

        // The Platform's own switch says nothing there
        await row.getByRole('switch', { name: 'Microsoft Copilot', exact: true }).click();
        await expect(row.getByRole('switch', { name: 'Microsoft Copilot', exact: true })).toHaveAttribute('aria-checked', 'false');
        await expectRunning(true, 'the Platform off');
        await expectLocked(row);
        await row.getByRole('switch', { name: 'Microsoft Copilot', exact: true }).click();
        await expect(row.getByRole('switch', { name: 'Microsoft Copilot', exact: true })).toHaveAttribute('aria-checked', 'true');

        // The Custom site's own switch stops it and starts it; the host's stays on, the site still kept there
        await mine.click();
        await expect(mine).toHaveAttribute('aria-checked', 'false');
        await expectRunning(false, 'the Custom site off');
        await expectLocked(row);
        expect(await isGranted(context, PERSONAL), 'the grant, the Custom site off').toBe(true);
        await shoot(panel, `kept-custom-site-off-sidepanel-${theme}`);
        await mine.click();
        await expect(mine).toHaveAttribute('aria-checked', 'true');
        await expectRunning(true, 'the Custom site on again');

        // Removed from its menu in another window, as the line says: free at once here, still on
        const popup = await context.newPage();
        const popupRow = await openCopilotRow(popup, extensionId, 'popup', theme);
        await expectLocked(popupRow);
        await popup.getByRole('button', { name: `More actions for ${KEPT_SITE.displayName}`, exact: true }).click();
        await popup.getByRole('menuitem', { name: 'Remove', exact: true }).click();
        await expect(mine).toHaveCount(0);
        for (const [surface, page, copilotRow] of [['sidepanel', panel, row], ['popup', popup, popupRow]] as const) {
          await expect(hostSwitch(copilotRow, PERSONAL)).not.toHaveAttribute('aria-disabled');
          await expect(hostSwitch(copilotRow, PERSONAL)).toHaveAttribute('aria-checked', 'true');
          await expect(hostSwitch(copilotRow, PERSONAL)).toHaveAccessibleDescription('Personal account');
          await expect(copilotRow.getByTestId('host-grant-kept')).toHaveCount(0);
          await page.bringToFront();
          await copilotRow.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
          await shoot(page, `kept-custom-site-removed-${surface}-${theme}`);
        }
        await expectRunning(true, 'the site removed, the Platform on');

        await panel.bringToFront();
        await personal.click();
        await expect(personal).toHaveAttribute('aria-checked', 'false');
        expect(await isGranted(context, PERSONAL), 'the grant, turned off').toBe(false);
        await expectRunning(false, 'the access off');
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

  for (const theme of ['light', 'dark'] as const) {
    test(`with a Custom site kept at copilot.com, the switch is on and unavailable by its colors, its ring whole, in forced colors too; taken away there, the grant leaves it off and free, given back, on and unavailable again (${theme})`, async ({ page, storage, extensionId, context }) => {
      test.setTimeout(120_000);
      await seedSettings(storage, theme, [KEPT_SITE]);
      for (const surface of ['popup', 'sidepanel'] as const) {
        const row = await openCopilotRow(page, extensionId, surface, theme);
        const personal = hostSwitch(row, PERSONAL);
        const knob = personal.locator('> span');
        await expectLocked(row);
        await expect(hostSwitch(row, WORK)).not.toHaveAttribute('aria-disabled');
        await expectWhole(page, row);
        const line = row.getByTestId('host-grant-kept');
        expect(await line.evaluate((element) => element.scrollWidth <= element.clientWidth), 'the line whole in its box').toBe(true);
        await shoot(page, `kept-custom-site-${surface}-${theme}`);
        await expect(personal).toHaveCSS('background-color', UNAVAILABLE[theme].track);
        await expect(knob).toHaveCSS('background-color', UNAVAILABLE[theme].knob);
        await expect(personal).toHaveCSS('cursor', 'default');

        // The keyboard reaches it in its place, its ring at full strength
        await row.getByRole('switch', { name: 'Microsoft Copilot', exact: true }).focus();
        await page.keyboard.press('Tab');
        await expect(personal).toBeFocused();
        const { ring, sides, contrast, opacity } = await focusedAsDrawn(page);
        expect.soft(opacity, `${surface}: its opacity times its ancestors'`).toBe(1);
        expect.soft(contrast.lowest, `${surface}: its ring ${contrast.ring} against ${contrast.surface}`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
        for (const side of sides) {
          expect.soft(side.worst, `${surface}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
        }
        await shoot(page, `kept-custom-site-keyboard-${surface}-${theme}`);
        await page.keyboard.press('Tab');
        await expect(hostSwitch(row, WORK)).toBeFocused();

        // Forced colors: GrayText, as Chrome draws a disabled button, beside the other host's Highlight
        await hostSwitch(row, WORK).blur();
        await emulateForcedColors(page, theme);
        const palette = await systemColors(page);
        await animationsDone(page);
        await expect(personal).toHaveCSS('background-color', palette.grayText);
        await expect(personal).toHaveCSS('outline-color', palette.grayText);
        await expect(knob).toHaveCSS('background-color', palette.canvas);
        await expect(hostSwitch(row, WORK)).toHaveCSS('background-color', palette.highlight);
        await holdForcedColors(page);
        await shoot(page, `kept-custom-site-forced-colors-${surface}-${theme}`);
        await page.emulateMedia({ forcedColors: null, colorScheme: null });
      }

      const row = await openCopilotRow(page, extensionId, 'sidepanel', theme);
      const personal = hostSwitch(row, PERSONAL);
      await setHostGrant(context, extensionId, PERSONAL, false);
      await expect(personal).toHaveAttribute('aria-checked', 'false');
      await expect(personal).not.toHaveAttribute('aria-disabled');
      await expect(personal).toHaveAccessibleDescription(`Personal account ${KEPT_NO_GRANT}`);
      await expect(keptSiteSwitch(page)).toHaveAttribute('aria-checked', 'true');

      await setHostGrant(context, extensionId, PERSONAL, true);
      await expectLocked(row);
    });
  }
});
