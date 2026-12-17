/**
 * E2E: Add a custom site refuses an element picked on another site's page (My-Prompt-Manager-79c8), on
 * the built extension.
 *
 * Pick Element picks on the active tab (side panel) or on the picker window's original tab (action
 * popup), while the address is a field of its own. On chat.example.com, the address changed to
 * http://www.example.org and the chat box picked, Add Site saved www.example.org with chat.example.com's
 * selector, which finds nothing on www.example.org, and its fingerprint, which holds chat.example.com's
 * whole page address. It refuses that pair now, before Chrome is asked: the reason shows beside Add
 * Site, in view with it, describing it, the keyboard kept on it, the address not marked, nothing stored.
 * Set back to the site picked on, the address saves with the same pick, its selector and fingerprint
 * with it, and the keyboard goes to the switch of the site added.
 *
 * The pick is a real one: Pick Element asks Chrome for the site's origin (allowed ahead of time with
 * `allowSiteAccessWhenAsked`), the service worker injects the content script and starts the picker, and
 * a click on the page's textarea sends the pick back.
 *
 * In the picker window of the action popup (popup.html?picker=true, 400 x 500) and a side panel 320 x 700,
 * light and dark. An address whose hostname has no break point wraps inside the reason's box. Screenshots
 * in CUSTOM_SITE_PICKED_ELSEWHERE_SCREENSHOTS (test-results/custom-site-picked-elsewhere when unset):
 * refused-<surface>-<theme>.png, refused-long-hostname-<surface>-<theme>.png and saved-<surface>-<theme>.png.
 */
import type { BrowserContext, Locator, Page, Worker } from '@playwright/test';

import { type CustomSite, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = process.env.CUSTOM_SITE_PICKED_ELSEWHERE_SCREENSHOTS ?? 'test-results/custom-site-picked-elsewhere';

/** The site the chat box is picked on: no Platform, so "Add a custom site" is open on it */
const SITE_URL = 'https://chat.example.com/';
const SITE_ORIGIN = 'https://chat.example.com/*';
const SITE_HOSTNAME = 'chat.example.com';

/** The address the ticket types in place of the site's */
const OTHER_ADDRESS = 'http://www.example.org';

/** A hostname whose first label, 62 characters, has no point where a line may break */
const LONG_HOSTNAME = 'averyveryveryverylongsubdomainwithnobreakpointsatallforthetest.example.org';

const refusalFor = (hostname: string) =>
  `The element was picked on chat.example.com, not on ${hostname}. Pick it again on ${hostname}, or change the URL.`;

const REFUSAL = refusalFor('www.example.org');

/** The danger box's tokens (src/theme/tokens.css) */
const DANGER = {
  light: { text: 'rgb(153, 27, 27)', box: 'rgb(253, 236, 236)' },
  dark: { text: 'rgb(252, 165, 165)', box: 'rgb(58, 21, 24)' }
} as const;

/**
 * The picker window of the action popup, which a pick reaches in popup mode (the popup itself closes as
 * Pick Element opens it), at the popup's 400 px; and a side panel at its narrowest, 320 px
 */
const SURFACES = {
  popup: { width: 400, height: 500 },
  sidepanel: { width: 320, height: 700 }
} as const;

type Surface = keyof typeof SURFACES;

const resolveBackgroundWorker = async (context: BrowserContext): Promise<Worker> => {
  const [existingWorker] = context.serviceWorkers();
  if (existingWorker) {
    return existingWorker;
  }
  return context.waitForEvent('serviceworker', {
    predicate: (candidate) => candidate.url().startsWith('chrome-extension://')
  });
};

/**
 * Notes each chrome.permissions.request of the page in `window.__permissionRequests`, then asks Chrome
 * as before: the hosts allowed ahead of time are granted with no prompt
 */
const notePermissionRequests = (page: Page) =>
  page.addInitScript(() => {
    const asked: string[][] = [];
    (window as unknown as { __permissionRequests: string[][] }).__permissionRequests = asked;
    const request = chrome.permissions.request.bind(chrome.permissions);
    Object.defineProperty(chrome.permissions, 'request', {
      configurable: true,
      value: (permissions: chrome.permissions.Permissions) => {
        asked.push(permissions.origins ?? []);
        return request(permissions);
      }
    });
  });

/**
 * Marks the element of `locator`, so that a later read can tell the same element from a new one: a
 * screen reader announces an alert as it enters the page, not the same one left in place
 */
const markAsSeen = (locator: Locator) => locator.evaluate((element) => { element.setAttribute('data-seen', ''); });

const permissionRequests = (page: Page): Promise<string[][]> =>
  page.evaluate(() => (window as unknown as { __permissionRequests: string[][] }).__permissionRequests);

/**
 * The lines of the reason's text drawn past its paragraph's left or right edge, as Chrome lays them out
 * (the client rects of its text): a word with no break point is drawn past the box unless it may wrap
 */
const linesOutside = (reason: Locator) =>
  reason.locator('p').evaluate((paragraph) => {
    const box = paragraph.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    return [...range.getClientRects()]
      .filter((line) => line.left < box.left - 0.5 || line.right > box.right + 0.5)
      .map((line) => ({ left: line.left, right: line.right, boxLeft: box.left, boxRight: box.right }));
  });

const storedCustomSites = async (storage: ExtensionStorage): Promise<CustomSite[]> =>
  (await storage.get<{ promptLibrarySettings?: { customSites?: CustomSite[] } }>('promptLibrarySettings')).promptLibrarySettings?.customSites ?? [];

/**
 * Types an address in the Website URL field. The form fills that field once with the current tab's
 * address, if it is still empty, which can land in the middle of a fill: fill again until the field
 * holds the address alone. A copy of `fillAddress` in tests/e2e/theme/site-integration.spec.ts, which
 * My-Prompt-Manager-497j moves to tests/e2e/utils/customSiteAddress.ts
 */
const fillAddress = async (field: Locator, address: string) => {
  await expect(async () => {
    await field.fill(address);
    await expect(field).toHaveValue(address, { timeout: 1000 });
  }).toPass();
};

/**
 * Opens the site in a tab of its own: a page with a textarea, served by the test. Opened after the
 * test's page, it is the active tab of the window, the one Pick Element picks on in the side panel
 */
const openTheSite = async (context: BrowserContext): Promise<Page> => {
  await context.route(`${SITE_URL}**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!DOCTYPE html><html><head><title>Chat Example</title></head><body><main><textarea id="notes" rows="6" cols="40"></textarea></main></body></html>'
    });
  });
  const site = await context.newPage();
  await site.goto(SITE_URL);
  return site;
};

/**
 * Opens the surface on Settings with the form of Add a custom site, the site's address filled in as the
 * surface fills it: the side panel from the active tab, the picker window from its original tab
 */
const openTheForm = async (page: Page, background: Worker, extensionId: string, surface: Surface, theme: 'light' | 'dark') => {
  await page.setViewportSize(SURFACES[surface]);
  if (surface === 'sidepanel') {
    await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
    await page.getByTestId('tab-settings').click();
  } else {
    // As the service worker opens it (handleOpenPickerWindow): on Settings, for the site's tab
    const siteTabId = await background.evaluate(async (url) => (await chrome.tabs.query({ url: `${url}*` }))[0]?.id, SITE_URL);
    expect(siteTabId, 'the tab of the site').toEqual(expect.any(Number));
    const params = new URLSearchParams({ picker: 'true', originalUrl: SITE_URL, originalHostname: SITE_HOSTNAME, originalTabId: String(siteTabId) });
    await page.goto(`chrome-extension://${extensionId}/src/popup.html?${params.toString()}`);
    await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
  }
  const section = page.getByRole('region', { name: 'AI sites' });
  await expect(section).toBeVisible();
  await section.getByRole('button', { name: /Add a custom site/ }).click();
  await section.getByRole('button', { name: /Manual Configuration/ }).click();
  const url = section.getByLabel('Website URL *');
  await expect(url).toHaveValue(SITE_URL);
  return { section, url };
};

/** Picks the site's textarea with the Element picker, as a person does: its pointer over it, then a click */
const pickTheTextarea = async (site: Page) => {
  await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1, { timeout: 15_000 });
  await site.bringToFront();
  const box = await site.locator('#notes').boundingBox();
  expect(box, 'the textarea').not.toBeNull();
  if (!box) {
    return;
  }
  await site.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await site.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};

test.describe('Add a custom site: an element picked on another site\'s page', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      test(`is refused beside Add Site, which keeps the keyboard, nothing asked or stored; the address of the site picked on saves it (${surface}, ${theme})`, async ({ context, page, storage, extensionId }) => {
        await seedLibrary(storage, {
          settings: { ...DEFAULT_SETTINGS, theme, interfaceMode: surface === 'sidepanel' ? 'sidepanel' : 'popup' }
        });
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [] } });
        // Chrome's prompt for the site, which Playwright cannot answer, allowed ahead of time
        await allowSiteAccessWhenAsked(context, extensionId, [SITE_ORIGIN]);
        await notePermissionRequests(page);
        const background = await resolveBackgroundWorker(context);
        const site = await openTheSite(context);

        // On chat.example.com, the address changed to http://www.example.org, then the chat box picked
        const { section, url } = await openTheForm(page, background, extensionId, surface, theme);
        await fillAddress(url, OTHER_ADDRESS);
        await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
        await expect(section.getByRole('button', { name: 'Picking...', exact: true })).toBeVisible();
        await pickTheTextarea(site);
        await page.bringToFront();
        await expect(section.getByRole('combobox', { name: 'Placement' })).toBeVisible();
        await expect(section.getByRole('button', { name: 'Pick Element', exact: true })).toBeVisible();
        expect(await permissionRequests(page), 'Pick Element asked for the site picked on').toEqual([[SITE_ORIGIN]]);

        // Add Site, pressed with Enter: refused at once, before Chrome is asked
        const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
        await addSite.evaluate((button) => { button.scrollIntoView({ block: 'end' }); });
        await addSite.focus();
        await page.keyboard.press('Enter');

        const reason = section.getByRole('alert');
        await expect(reason).toHaveText(REFUSAL);
        await expect(addSite).toBeFocused();
        await expect(addSite).not.toHaveAttribute('aria-disabled');
        await expect(addSite).toHaveAccessibleDescription(REFUSAL);
        await expect(url).not.toHaveAttribute('aria-invalid');
        await expect(url).not.toHaveAttribute('aria-describedby');
        await expect(url).toHaveValue(OTHER_ADDRESS);
        await expect(reason.locator('p')).toHaveCSS('color', DANGER[theme].text);
        await expect(reason).toHaveCSS('background-color', DANGER[theme].box);

        // The reason and Add Site drawn within what the Section's scroll box shows, the text inside its box
        const view = page.locator('[data-scroll-container]').filter({ has: section });
        const [shown, reasonBox, addSiteBox] = await Promise.all([view.boundingBox(), reason.boundingBox(), addSite.boundingBox()]);
        expect(shown, 'the scroll box').not.toBeNull();
        expect(reasonBox, 'the reason').not.toBeNull();
        expect(addSiteBox, 'Add Site').not.toBeNull();
        if (!shown || !reasonBox || !addSiteBox) {
          return;
        }
        for (const [what, box] of [['the reason', reasonBox], ['Add Site', addSiteBox]] as const) {
          expect(box.y, `${what}'s top`).toBeGreaterThanOrEqual(shown.y);
          expect(box.y + box.height, `${what}'s bottom`).toBeLessThanOrEqual(shown.y + shown.height);
        }
        expect(await linesOutside(reason)).toEqual([]);

        // Chrome asked nothing for www.example.org, and nothing is stored
        expect(await permissionRequests(page)).toEqual([[SITE_ORIGIN]]);
        expect(await storedCustomSites(storage)).toEqual([]);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/refused-${surface}-${theme}.png` });

        // An address whose hostname has no break point: refused again, a new alert, its text wrapping
        // inside its box
        await markAsSeen(reason);
        await fillAddress(url, `https://${LONG_HOSTNAME}/`);
        await expect(section.getByRole('alert')).toHaveCount(0);
        await addSite.focus();
        await page.keyboard.press('Enter');
        await expect(reason).toHaveText(refusalFor(LONG_HOSTNAME));
        await expect(reason).not.toHaveAttribute('data-seen');
        await expect(addSite).toBeFocused();
        expect(await linesOutside(reason)).toEqual([]);
        expect(await permissionRequests(page)).toEqual([[SITE_ORIGIN]]);
        expect(await storedCustomSites(storage)).toEqual([]);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/refused-long-hostname-${surface}-${theme}.png` });

        // Set back to the site picked on: the reason goes, and the same pick saves
        await fillAddress(url, SITE_HOSTNAME);
        await expect(section.getByRole('alert')).toHaveCount(0);
        await expect(addSite).not.toHaveAttribute('aria-describedby');
        const displayName = await section.getByLabel('Display Name').inputValue();
        expect(displayName, 'the name filled in').not.toBe('');
        await addSite.focus();
        await page.keyboard.press('Enter');

        const row = section.getByRole('switch', { name: displayName, exact: true });
        await expect(row).toBeFocused();
        await expect(addSite).toHaveCount(0);
        const [saved, ...others] = await storedCustomSites(storage);
        expect(others).toEqual([]);
        expect(saved).toMatchObject({
          hostname: SITE_HOSTNAME,
          displayName,
          enabled: true,
          positioning: { mode: 'custom', selector: '#notes', placement: 'before' }
        });
        expect(saved?.positioning?.fingerprint?.meta.url, 'the fingerprint\'s page').toBe(SITE_URL);
        expect(await permissionRequests(page)).toEqual([[SITE_ORIGIN], [SITE_ORIGIN]]);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/saved-${surface}-${theme}.png` });
      });
    }
  }
});
