/**
 * E2E: Settings, once the user has taken the access to a Custom site back in Chrome (My-Prompt-Manager-tr4z),
 * on dist/ as built. Its pages stopped (custom-site-revoked.spec.ts), while its row in AI sites kept its
 * switch on and said nothing.
 *
 * - Taken back in chrome://extensions with Settings open, in the popup and in the side panel: each row says the
 *   access is off, its switch on as the user left it; given back there, each is as before. Taken back with
 *   Settings closed, the row says so as Settings opens, and its new switch asks Chrome; allowed, it is as before.
 *   Both times the page open since the start has its Prompts button and // again with no reload, and the Site
 *   settings stored never change.
 * - Refused, and pressed again while Chrome asks; a site that is off, then turned on; an imported site, which
 *   holds https and http, one of them taken back; a site removed, then added again; a site picked on its http page,
 *   its address read as https; "On all sites".
 * - Kept at copilot.com, whose access the Microsoft Copilot row shares: written by the reviewer of
 *   My-Prompt-Manager-1k9a. Taken away in chrome://extensions, given back from the host's switch, from the
 *   site's own row, or in chrome://extensions, the pages on every port follow both times, with the site's switch
 *   off too.
 *
 * Chrome's prompt is answered Allow ahead of time (fixtures/site-access.ts): an origin the extension held is given
 * back as chrome://extensions records it, with no request, so one the row's switch must ask for is taken back
 * with chrome.permissions.remove, which the extension hears the same way. A refusal and a prompt left open are
 * a stand-in for chrome.permissions.request in the page. Light and dark, the popup and the side panel at 320 px:
 * screenshots in test-results/custom-site-access-off/, or in the folder SITE_ACCESS_SCREENSHOTS names.
 *
 * The tests that read nothing drawn in the colors of a theme run in light alone (ONE_THEME,
 * tests/e2e/utils/themes.ts), whatever the surfaces above say.
 */
import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Locator, Page } from '@playwright/test';

import type { CustomSite } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { HOSTS_TO_GRANT_EXTENSION_PATH } from '../fixtures/hosts-to-grant-build';
import { openPlatform, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { allowSiteAccessWhenAsked, giveSiteAccess, removeSiteAccess } from '../fixtures/site-access';
import { fillAddress } from '../utils/customSiteAddress';
import { animationsDone, focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { isGranted, launchWithOptionalGrant, type OptionalGrantInstall, revokeAsSettingsDoes, setHostGrant } from '../utils/hostGrants';
import { seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = process.env.SITE_ACCESS_SCREENSHOTS ?? 'test-results/custom-site-access-off';
const ICON = '.prompt-library-icon-base';

const SURFACES = {
  popup: { width: 400, height: 500 },
  sidepanel: { width: 320, height: 700 }
} as const;
type Surface = keyof typeof SURFACES;
type Theme = 'light' | 'dark';

const HOST = 'notes.example.com';
const HTTPS = `https://${HOST}/*`;
const HTTP = `http://${HOST}/*`;
const NOTES: CustomSite = {
  hostname: HOST, displayName: 'Team notes', enabled: true, dateAdded: 1_760_000_000_000,
  positioning: { mode: 'custom', selector: '#send', placement: 'before' }
};
const settingsWith = (...customSites: CustomSite[]) => ({ platformChoices: {}, customSites, debugMode: false });

const off = (address: string): string => `Access to ${address} is off in Chrome, so the extension can't work there.`;
const TURN_ON = 'Turn this switch on to allow it.';
const REFUSED = "You didn't allow it in Chrome. Turn it on to ask again.";
/** WCAG 1.4.11: a focus indicator against what is beside it */
const FOCUS_CONTRAST = 3;

/** The Library, the site as the user added it and allowed it, and its page served */
const start = async (context: BrowserContext, storage: ExtensionStorage, theme: Theme, site: CustomSite, allowed: string[]): Promise<void> => {
  await seedLibrary(storage, { settings: { theme } });
  await storage.seed({ promptLibrarySettings: settingsWith(site), grantedPermissions: allowed });
  await context.route(/^https?:\/\/notes\.example\.com\//, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!DOCTYPE html><title>Team notes</title><textarea id="notes" aria-label="Message"></textarea><button id="send" type="button">Send</button>'
  }));
};
/** Takes origins back, which Chrome gives again when asked, as after the user's Allow */
const takeBack = async (page: Page, ...origins: string[]): Promise<void> => {
  expect(await page.evaluate((given) => chrome.permissions.remove({ origins: given }), origins), 'Chrome takes the origins back').toBe(true);
};
/** Of the site's two origins, the ones Chrome holds */
const heldOrigins = (page: Page): Promise<string[]> => page.evaluate(async (origins) => {
  const held = await Promise.all(origins.map((origin) => chrome.permissions.contains({ origins: [origin] })));
  return origins.filter((_origin, index) => held[index]);
}, [HTTPS, HTTP]);

const openSite = async (context: BrowserContext): Promise<Page> => {
  const site = await context.newPage();
  await site.goto(`https://${HOST}/`);
  await site.evaluate(() => { document.body.dataset.opened = 'once'; });
  return site;
};
const isAsOpened = (site: Page) => expect(site.locator('body')).toHaveAttribute('data-opened', 'once');
const expectSlashesOpen = async (site: Page): Promise<void> => {
  await site.bringToFront();
  await site.locator('textarea').first().click();
  await site.keyboard.type('//');
  await expect(promptSelector(site)).toBeVisible();
  await site.keyboard.press('Escape');
  await expect(promptSelector(site)).toBeHidden();
};

/** Opens Settings on a surface; gives the row of the site */
const openSettings = async (page: Page, extensionId: string, surface: Surface, name = NOTES.displayName): Promise<Locator> => {
  await page.setViewportSize(SURFACES[surface]);
  await page.goto(`chrome-extension://${extensionId}/src/${surface}.html`);
  await page.getByTestId('tab-settings').click();
  const row = page.getByRole('region', { name: 'AI sites' }).getByTestId('site-row').filter({ has: page.getByRole('switch', { name, exact: true }) });
  await expect(row).toBeVisible();
  await row.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  return row;
};
const ownSwitch = (row: Locator, name = NOTES.displayName): Locator => row.getByRole('switch', { name, exact: true });
const accessSwitch = (row: Locator, address = HOST): Locator => row.getByRole('switch', { name: `Allow in Chrome ${address}`, exact: true });

const expectAccessOff = async (row: Locator, address = HOST): Promise<void> => {
  await expect(accessSwitch(row, address)).toHaveAttribute('aria-checked', 'false');
  await expect(accessSwitch(row, address)).toHaveAccessibleDescription(`${off(address)} ${TURN_ON}`);
  await expect(row.getByTestId('host-grant-kept')).toHaveText(`${off(address)} ${TURN_ON}`);
  await expect(ownSwitch(row)).toHaveAttribute('aria-checked', 'true');
  await expect(ownSwitch(row)).toHaveAccessibleDescription(off(address));
};
/** The row as it is with nothing to say: its own switch alone, on */
const expectAsBefore = async (row: Locator): Promise<void> => {
  await expect(row.getByTestId('host-grants')).toHaveCount(0);
  await expect(row.getByRole('switch')).toHaveCount(1);
  await expect(ownSwitch(row)).toHaveAttribute('aria-checked', 'true');
  await expect(ownSwitch(row)).not.toHaveAttribute('aria-describedby');
};
/** Nothing sticks out of the row, and the view does not scroll sideways */
const expectWhole = async (page: Page, row: Locator): Promise<void> => {
  expect(await row.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect();
    return [...element.querySelectorAll('*')].filter((inner) => {
      const box = inner.getBoundingClientRect();
      return box.left < left || box.right > right;
    }).length;
  }), 'elements past the row').toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no sideways scroll').toBe(true);
};

/** The view at rest, pointer away; a busy switch's spinner never ends, and turns on */
const shoot = async (page: Page, row: Locator, name: string): Promise<void> => {
  await page.bringToFront();
  await page.mouse.move(0, 0);
  await row.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
    .map((animation) => animation.finished.catch(() => undefined))));
  await page.screenshot({ path: `${SCREENSHOT_DIR}/${name}.png` });
};

/** Chrome's prompt, left open until refuseNow: what it was asked, and whether each request came in the user's gesture */
const holdChromePrompt = (page: Page): Promise<void> => page.evaluate(() => {
  const held = window as unknown as { asked: { origins: string[]; activation: boolean }[]; refuseNow: () => void };
  held.asked = [];
  chrome.permissions.request = ((permissions: chrome.permissions.Permissions) => {
    held.asked.push({ origins: permissions.origins ?? [], activation: navigator.userActivation.isActive });
    return new Promise<boolean>((resolve) => { held.refuseNow = () => { resolve(false); }; });
  }) as typeof chrome.permissions.request;
});
const refuseNow = (page: Page): Promise<void> => page.evaluate(() => { (window as unknown as { refuseNow: () => void }).refuseNow(); });
const askedOfChrome = (page: Page) => page.evaluate(() => (window as unknown as { asked: { origins: string[]; activation: boolean }[] }).asked);

test.describe('A Custom site whose access the user takes back in Chrome', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`with Settings open and closed, its row says so; allowed again from there, the row and the page open are as before (${theme})`, async ({ context, page, storage, extensionId }) => {
      await start(context, storage, theme, NOTES, [HTTPS]);
      const stored = async () => (await storage.get('promptLibrarySettings')).promptLibrarySettings;
      const before = await stored();
      const popup = await context.newPage();
      const rows = { popup: await openSettings(popup, extensionId, 'popup'), sidepanel: await openSettings(page, extensionId, 'sidepanel') };
      await giveSiteAccess(context, extensionId, [HTTPS]);
      const site = await openSite(context);
      await expect(site.locator(ICON)).toHaveCount(1);
      await expectAsBefore(rows.popup);
      await expectAsBefore(rows.sidepanel);
      await shoot(page, rows.sidepanel, `access-on-sidepanel-${theme}`);

      // Settings open, on both surfaces
      await removeSiteAccess(context, extensionId, HTTPS);
      await expect(site.locator(ICON)).toHaveCount(0);
      for (const [surface, view] of [['popup', popup], ['sidepanel', page]] as const) {
        await expectAccessOff(rows[surface]);
        await expectWhole(view, rows[surface]);
        await shoot(view, rows[surface], `access-off-${surface}-${theme}`);
        const { violations } = await new AxeBuilder({ page: view }).include('[data-testid="site-row"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
        expect(violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target }) => target.join(' ')) })), `axe, ${surface}`).toEqual([]);
      }
      expect(await stored()).toEqual(before);

      // Given back where it was taken
      await allowSiteAccessWhenAsked(context, extensionId, [HTTPS]);
      await expectAsBefore(rows.popup);
      await expectAsBefore(rows.sidepanel);
      await expect(site.locator(ICON)).toHaveCount(1);
      await expectSlashesOpen(site);
      await isAsOpened(site);

      // Settings closed as it is taken back, then opened
      await popup.close();
      await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
      await takeBack(page, HTTPS);
      await expect(site.locator(ICON)).toHaveCount(0);
      const row = await openSettings(page, extensionId, 'sidepanel');
      await expectAccessOff(row);

      // From the keyboard: after the site's switch, with a ring of its own
      await ownSwitch(row).focus();
      await page.keyboard.press('Tab');
      await expect(accessSwitch(row)).toBeFocused();
      const { ring, sides, contrast } = await focusedAsDrawn(page);
      expect.soft(contrast.lowest, `its ring ${contrast.ring} against ${contrast.surface}`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
      for (const side of sides) {
        expect.soft(side.worst, `its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
      }

      await allowSiteAccessWhenAsked(context, extensionId, [HTTP]);
      await page.bringToFront();
      await expectAccessOff(row);
      await page.keyboard.press('Space');

      await expectAsBefore(row);
      await expect(ownSwitch(row)).toBeFocused();
      // What the user had allowed, no more, though Chrome would have given both
      expect(await heldOrigins(page)).toEqual([HTTPS]);
      await animationsDone(page);
      await shoot(page, row, `access-back-sidepanel-${theme}`);
      await expect(site.locator(ICON)).toHaveCount(1);
      await expectSlashesOpen(site);
      await isAsOpened(site);
      expect(await stored()).toEqual(before);
    });
  }

  for (const theme of ONE_THEME) {
    test(`refused, it says so and can be asked again; pressed while Chrome asks, it asks nothing more (${theme})`, async ({ page, storage, extensionId, context }) => {
      await start(context, storage, theme, NOTES, [HTTPS]);
      for (const surface of ['popup', 'sidepanel'] as const) {
        const row = await openSettings(page, extensionId, surface);
        await expectAccessOff(row);
        await holdChromePrompt(page);
        const access = accessSwitch(row);

        await access.focus();
        await page.keyboard.press('Space');
        await expect(access).toHaveAttribute('aria-disabled', 'true');
        await expect(access).toHaveJSProperty('disabled', false);
        await expect(access.getByTestId('switch-spinner')).toHaveCount(1);
        await access.click({ force: true });
        await page.keyboard.press('Enter');
        // The Platform's hosts wait too: one prompt at a time
        await expect(page.getByRole('switch', { name: 'copilot.com', exact: true })).toHaveAttribute('aria-disabled', 'true');
        await page.waitForTimeout(300);
        expect(await askedOfChrome(page), 'one request, in the user\'s gesture').toEqual([{ origins: [HTTPS], activation: true }]);
        await shoot(page, row, `asking-${surface}-${theme}`);

        await refuseNow(page);
        await expect(row.getByRole('status')).toHaveText(REFUSED);
        await expect(access).toHaveAccessibleDescription(`${off(HOST)} ${TURN_ON} ${REFUSED}`);
        await expect(access).toBeFocused();
        await expect(access).not.toHaveAttribute('aria-disabled');
        await expectWhole(page, row);
        await shoot(page, row, `refused-${surface}-${theme}`);

        await page.keyboard.press('Space');
        await expect.poll(async () => (await askedOfChrome(page)).length).toBe(2);
        await expect(row.getByRole('status')).toHaveText('');
        await refuseNow(page);
      }
    });

    test(`an imported site, its https access alone taken back: the row names that address, and asks for it alone (${theme})`, async ({ context, page, storage, extensionId }) => {
      await start(context, storage, theme, NOTES, [HTTPS, HTTP]);
      const row = await openSettings(page, extensionId, 'sidepanel');
      await giveSiteAccess(context, extensionId, [HTTPS, HTTP]);
      const site = await openSite(context);
      await expect(site.locator(ICON)).toHaveCount(1);
      await expectAsBefore(row);

      await takeBack(page, HTTPS);
      await expect(site.locator(ICON)).toHaveCount(0);
      await expectAccessOff(row, `https://${HOST}`);
      expect(await heldOrigins(page)).toEqual([HTTP]);
      await expectWhole(page, row);
      await shoot(page, row, `https-off-sidepanel-${theme}`);

      await accessSwitch(row, `https://${HOST}`).click();
      await expectAsBefore(row);
      await expect(site.locator(ICON)).toHaveCount(1);
      await isAsOpened(site);
    });
  }

  test('off, it says nothing of it; turned on with its page open, its own switch asks for that page alone, and the row says what is still off', async ({ context, page, storage, extensionId }) => {
    await start(context, storage, 'light', { ...NOTES, enabled: false }, [HTTPS, HTTP]);
    const site = await openSite(context);
    const row = await openSettings(page, extensionId, 'sidepanel');
    await expect(ownSwitch(row)).toHaveAttribute('aria-checked', 'false');
    await page.waitForTimeout(500);
    await expect(row.getByRole('switch')).toHaveCount(1);
    await expect(row.getByTestId('host-grants')).toHaveCount(0);

    await allowSiteAccessWhenAsked(context, extensionId, [HTTPS, HTTP]);
    await page.bringToFront();
    await ownSwitch(row).click();

    // The user can have taken http back on purpose: nothing asks for it but the switch that names it
    await expectAccessOff(row, `http://${HOST}`);
    expect(await heldOrigins(page)).toEqual([HTTPS]);
    await expect(site.locator(ICON)).toHaveCount(1);

    await accessSwitch(row, `http://${HOST}`).click();
    await expectAsBefore(row);
    expect(await heldOrigins(page)).toEqual([HTTPS, HTTP]);
    await expect(site.locator(ICON)).toHaveCount(1);
    await isAsOpened(site);
  });

  test('removed with both its accesses, taken back since, then added again by its https address: the row says nothing of http, which that add never asked for', async ({ context, page, storage, extensionId }) => {
    await start(context, storage, 'light', NOTES, [HTTPS, HTTP]);
    await giveSiteAccess(context, extensionId, [HTTPS, HTTP]);
    const section = page.getByRole('region', { name: 'AI sites' });
    const removed = await openSettings(page, extensionId, 'sidepanel');
    await removed.getByRole('button', { name: `More actions for ${NOTES.displayName}` }).click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    await expect(removed).toHaveCount(0);
    await takeBack(page, HTTPS, HTTP);

    await allowSiteAccessWhenAsked(context, extensionId, [HTTPS]);
    await page.bringToFront();
    await section.getByRole('button', { name: /Add a custom site/ }).click();
    await section.getByRole('button', { name: /Manual Configuration/ }).click();
    await fillAddress(section.getByLabel('Website URL *'), `https://${HOST}/`);
    await section.getByLabel('Display Name').fill(NOTES.displayName);
    await section.getByRole('button', { name: 'Add Site', exact: true }).click();

    const added = section.getByTestId('site-row').filter({ has: page.getByRole('switch', { name: NOTES.displayName, exact: true }) });
    await expect(added).toBeVisible();
    // Long enough for the row to have read the access
    await page.waitForTimeout(500);
    expect(await heldOrigins(page)).toEqual([HTTPS]);
    await expectAsBefore(added);

    // What that add asked for is said, once taken back
    await takeBack(page, HTTPS);
    await expectAccessOff(added);
  });

  test('added by an address with no scheme, its element picked on its http page: http taken back since, its row says so', async ({ context, page, storage, extensionId }) => {
    const LOCAL = ['https://localhost/*', 'http://localhost/*'];
    await seedLibrary(storage, { settings: { theme: 'light', interfaceMode: 'sidepanel' } });
    await storage.seed({ promptLibrarySettings: settingsWith() });
    await context.route(/^http:\/\/localhost:3000\//, (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!DOCTYPE html><title>Local chat</title><main style="padding: 60px"><textarea id="message" rows="6" cols="40"></textarea></main>'
    }));
    await allowSiteAccessWhenAsked(context, extensionId, LOCAL);
    await page.setViewportSize(SURFACES.sidepanel);
    await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    await page.getByTestId('tab-settings').click();
    const section = page.getByRole('region', { name: 'AI sites' });
    await section.getByRole('button', { name: /Add a custom site/ }).click();
    await section.getByRole('button', { name: /Manual Configuration/ }).click();
    await fillAddress(section.getByLabel('Website URL *'), 'localhost:3000');
    await section.getByLabel('Display Name').fill(NOTES.displayName);

    // Pick Element asks for the page's origin, http; Add Site for the address's, https
    const site = await context.newPage();
    await site.goto('http://localhost:3000/');
    await site.evaluate(() => { document.body.dataset.opened = 'once'; });
    await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
    await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1, { timeout: 15_000 });
    await site.bringToFront();
    // The picker's overlay is over the page, and takes the click
    await site.locator('#message').click({ force: true });
    await expect(section.getByRole('combobox', { name: 'Placement' })).toBeVisible();
    await section.getByRole('button', { name: 'Add Site', exact: true }).click();
    const row = section.getByTestId('site-row').filter({ has: page.getByRole('switch', { name: NOTES.displayName, exact: true }) });
    await expect(row).toBeVisible();
    await expect(site.locator(ICON)).toHaveCount(1);
    await expectAsBefore(row);

    await takeBack(page, LOCAL[1]);
    await expect(site.locator(ICON)).toHaveCount(0);
    await expectAccessOff(row, 'http://localhost');

    await accessSwitch(row, 'http://localhost').click();
    await expectAsBefore(row);
    await expect(site.locator(ICON)).toHaveCount(1);
    await isAsOpened(site);
  });

  test('"On all sites" covers it: the row says nothing until that is taken back too', async ({ context, page, storage, extensionId }) => {
    const allSites = ['https://*/*', 'http://*/*'];
    await start(context, storage, 'light', NOTES, [HTTPS]);
    const row = await openSettings(page, extensionId, 'sidepanel');
    await expectAccessOff(row);

    await giveSiteAccess(context, extensionId, allSites);
    await expectAsBefore(row);

    await takeBack(page, ...allSites);
    await expectAccessOff(row);
  });
});

/** A Custom site the user kept at copilot.com, a host to grant: it runs on the grant the Platform's row shows */
const PERSONAL = 'copilot.com';
const PERSONAL_ORIGIN = `https://${PERSONAL}/*`;
const KEPT_SITE: CustomSite = { hostname: PERSONAL, displayName: 'Copilot (mine)', enabled: true, dateAdded: 1_760_000_000_000 };
const KEPT_NO_GRANT = `Your custom site ${PERSONAL} needs this access to work. ${TURN_ON}`;

/** `giveBack` gives the access again, from the host's switch in the Microsoft Copilot row, the site's own row or Chrome */
const keptSiteScenario = async (
  context: BrowserContext,
  storage: ExtensionStorage,
  extensionId: string,
  takeAway: () => Promise<void>,
  giveBack: (controls: { host: Locator; own: Locator; panel: Page }) => Promise<void>,
  shots?: Theme
): Promise<void> => {
  await seedLibrary(storage, { settings: { theme: shots ?? 'light' } });
  await storage.seed({ promptLibrarySettings: { platformChoices: { 'copilot.microsoft.com': true }, customSites: [KEPT_SITE] }, grantedPermissions: [PERSONAL_ORIGIN] });
  const stored = async () => (await storage.get('promptLibrarySettings')).promptLibrarySettings;
  const before = await stored();
  const chats = [
    await openPlatform(context, 'copilot', { url: `https://${PERSONAL}/` }),
    await openPlatform(context, 'copilot', { url: `https://${PERSONAL}:8443/` })
  ];
  for (const chat of chats) {
    await chat.evaluate(() => { document.body.dataset.opened = 'once'; });
    await expect(promptsButton(chat)).toHaveCount(1, { timeout: 30_000 });
  }
  const panel = await context.newPage();
  const row = await openSettings(panel, extensionId, 'sidepanel', 'Microsoft Copilot');
  const host = row.getByRole('switch', { name: PERSONAL, exact: true });
  const ownRow = panel.getByTestId('site-row').filter({ has: panel.getByRole('switch', { name: KEPT_SITE.displayName, exact: true }) });
  const mine = ownSwitch(ownRow, KEPT_SITE.displayName);
  const own = accessSwitch(ownRow, PERSONAL);
  await expect(host).toHaveAttribute('aria-disabled', 'true');
  await expect(host).toHaveAttribute('aria-checked', 'true');
  await expect(own).toHaveCount(0);

  await takeAway();
  expect(await isGranted(context, PERSONAL)).toBe(false);
  for (const chat of chats) {
    await expect(promptsButton(chat), `stopped ${chat.url()}`).toHaveCount(0);
  }
  await expect(host).toHaveAttribute('aria-checked', 'false');
  await expect(host).not.toHaveAttribute('aria-disabled');
  await expect(row.getByTestId('host-grant-kept')).toHaveText(KEPT_NO_GRANT);
  await expect(mine).toHaveAttribute('aria-checked', 'true');
  await expect(own).toHaveAccessibleDescription(`Personal account ${off(PERSONAL)} ${TURN_ON}`);
  if (shots) {
    await shoot(panel, ownRow, `kept-at-copilot-sidepanel-${shots}`);
  }
  expect(await stored()).toEqual(before);
  await chats[0].bringToFront();
  await chats[0].locator('textarea').first().click();
  await chats[0].keyboard.type('//');
  await chats[0].waitForTimeout(500);
  await expect(promptSelector(chats[0])).toHaveCount(0);
  await expect(chats[0].locator('textarea').first()).toHaveValue('//');
  await chats[0].locator('textarea').first().fill('');

  await panel.bringToFront();
  await giveBack({ host, own, panel });
  await expect.poll(() => isGranted(context, PERSONAL)).toBe(true);
  for (const chat of chats) {
    await expect(promptsButton(chat), `back ${chat.url()}`).toHaveCount(1, { timeout: 15_000 });
    await isAsOpened(chat);
  }
  await expect(host).toHaveAttribute('aria-checked', 'true');
  await expect(host).toHaveAttribute('aria-disabled', 'true');
  await expect(own).toHaveCount(0);
  await expectSlashesOpen(chats[0]);

  // Again, with the site's own switch off as it is given back: nothing starts, then the switch starts it
  await panel.bringToFront();
  await takeAway();
  for (const chat of chats) {
    await expect(promptsButton(chat)).toHaveCount(0);
  }
  await expect(own).toHaveCount(1);
  // Its pages open there, turning it on would ask Chrome again
  await mine.click();
  await expect(mine).toHaveAttribute('aria-checked', 'false');
  await expect(own).toHaveCount(0);
  await giveBack({ host, own: host, panel });
  await expect.poll(() => isGranted(context, PERSONAL)).toBe(true);
  await panel.waitForTimeout(1500);
  for (const chat of chats) {
    await expect(promptsButton(chat)).toHaveCount(0);
  }
  await expect(host).toHaveAttribute('aria-disabled', 'true');
  await mine.click();
  for (const chat of chats) {
    await expect(promptsButton(chat)).toHaveCount(1, { timeout: 15_000 });
  }
};

test.describe('A Custom site kept at copilot.com, its access taken back then given again', () => {
  /** The scenario on dist/ as built, holding the grant as an optional one, as after the user's Allow */
  const withOptionalGrant = async (run: (install: OptionalGrantInstall) => Promise<void>): Promise<void> => {
    test.setTimeout(180_000);
    const install = await launchWithOptionalGrant();
    try {
      await install.storage.reset();
      await run(install);
    } finally {
      await install.close();
    }
  };

  for (const [from, theme] of [['the host\'s switch', 'light'], ['the site\'s own row', 'dark']] as const) {
    test(`an optional grant, given back from ${from}`, () => withOptionalGrant(({ context, extensionId, storage, worker }) =>
      keptSiteScenario(context, storage, extensionId,
        () => revokeAsSettingsDoes(worker, PERSONAL),
        async ({ host, own, panel }) => {
          await allowSiteAccessWhenAsked(context, extensionId, [PERSONAL_ORIGIN]);
          await panel.bringToFront();
          expect(await isGranted(context, PERSONAL), 'Chrome gives it only when asked').toBe(false);
          await (from === 'the host\'s switch' ? host : own).click();
        },
        theme)));
  }

  test('an optional grant, removed then given back in chrome://extensions', () => withOptionalGrant(({ context, extensionId, storage }) =>
    keptSiteScenario(context, storage, extensionId,
      () => removeSiteAccess(context, extensionId, PERSONAL_ORIGIN),
      () => allowSiteAccessWhenAsked(context, extensionId, [PERSONAL_ORIGIN]))));

  test.describe('withheld', () => {
    test.use({ extensionPath: HOSTS_TO_GRANT_EXTENSION_PATH });

    test('withheld in chrome://extensions, then given back there', async ({ context, storage, extensionId }) => {
      test.setTimeout(180_000);
      await keptSiteScenario(context, storage, extensionId,
        () => setHostGrant(context, extensionId, PERSONAL, false),
        () => setHostGrant(context, extensionId, PERSONAL, true));
    });
  });
});
