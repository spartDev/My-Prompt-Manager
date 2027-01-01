/**
 * E2E: Add a custom site, the refusals it makes before Chrome is asked, and one request to Chrome at a
 * time (My-Prompt-Manager-nzbl), on the built extension.
 *
 * The form refuses an address before Chrome is asked: none ("Please enter a URL"), one it cannot read
 * ("Please enter a valid URL"), a site already added ("This site is already added"). That refusal
 * showed under the address, while Add Site, which keeps the keyboard, is at the bottom of the form: with
 * an element picked, the positioning fields stand between them, and the refusal was out of view. It
 * shows beside Add Site now, as Chrome's refusal does (My-Prompt-Manager-rifi) and an element picked on
 * another site's page (My-Prompt-Manager-79c8): in view with it, describing it, the keyboard kept on
 * it, the address marked as the one refused and described by the refusal, Chrome asked nothing, nothing
 * stored. An address emptied stays empty, the current tab's no longer filled back in. Cancel then gives
 * the keyboard to 'Add a custom site', never to the document. Manual Configuration, chosen with Enter,
 * gives it to the Website URL field, where it fell to the document as the chooser went.
 *
 * And while Add Site waits for Chrome, Settings left for the Library and opened again, a new Settings,
 * still knows: 'Add a custom site' waits, opening nothing, so no new form asks Chrome a second time.
 * Free once Chrome answers, the row opens the chooser, whose Import Configuration, chosen with Enter,
 * gives the keyboard to the code field.
 *
 * The pick is a real one, as in custom-site-picked-elsewhere.spec.ts: Pick Element asks Chrome for the
 * site's origin (allowed ahead of time with `allowSiteAccessWhenAsked`), the service worker injects the
 * content script and starts the picker, and a click on the page's textarea sends the pick back.
 *
 * In the picker window of the action popup (popup.html?picker=true, 400 x 500), the popup itself
 * (400 x 500) and a side panel 320 x 700, light and dark. Screenshots in
 * CUSTOM_SITE_REFUSED_BEFORE_CHROME_SCREENSHOTS (test-results/custom-site-refused-before-chrome when
 * unset): manual-chosen-<surface>-<theme>.png, refused-<refusal>-<surface>-<theme>.png,
 * cancelled-<surface>-<theme>.png, row-waits-<surface>-<theme>.png and import-chosen-<surface>-<theme>.png.
 *
 * The tests that read nothing drawn in the colors of a theme run in light alone (ONE_THEME,
 * tests/e2e/utils/themes.ts), whatever the surfaces above say.
 */
import type { BrowserContext, Locator, Page, Worker } from '@playwright/test';

import { type CustomSite, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { allowSiteAccessWhenAsked, giveAccessToSites } from '../fixtures/site-access';
import { fillAddress } from '../utils/customSiteAddress';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = process.env.CUSTOM_SITE_REFUSED_BEFORE_CHROME_SCREENSHOTS ?? 'test-results/custom-site-refused-before-chrome';

/** The site the chat box is picked on: no Platform, so "Add a custom site" is open on it */
const SITE_URL = 'https://chat.example.com/';
const SITE_ORIGIN = 'https://chat.example.com/*';
const SITE_HOSTNAME = 'chat.example.com';

/** A Custom site already added */
const NOTES: CustomSite = { hostname: 'notes.example.com', displayName: 'Notes', enabled: true, dateAdded: 1_760_000_000_000 };

/**
 * The refusals made before Chrome is asked, in this order: an address with a scheme typed without its
 * colon (My-Prompt-Manager-igta), a site already added, and no address at all, the address emptied
 */
const REFUSALS = [
  { name: 'invalid', address: 'https//chat.example.com', message: 'Please enter a valid URL' },
  { name: 'already-added', address: `https://${NOTES.hostname}/`, message: 'This site is already added' },
  { name: 'no-address', address: '', message: 'Please enter a URL' }
] as const;

/** The danger box's tokens (src/theme/tokens.css) */
const DANGER = {
  light: { text: 'rgb(153, 27, 27)', box: 'rgb(253, 236, 236)' },
  dark: { text: 'rgb(252, 165, 165)', box: 'rgb(58, 21, 24)' }
} as const;

/** The popup, or the picker window of the action popup that a pick reaches in popup mode, at 400 px; a side panel at its narrowest, 320 px */
const SURFACES = {
  popup: { width: 400, height: 500 },
  sidepanel: { width: 320, height: 700 }
} as const;

type Surface = keyof typeof SURFACES;
type Theme = 'light' | 'dark';

const resolveBackgroundWorker = async (context: BrowserContext): Promise<Worker> => {
  const [existingWorker] = context.serviceWorkers();
  if (existingWorker) {
    return existingWorker;
  }
  return context.waitForEvent('serviceworker', {
    predicate: (candidate) => candidate.url().startsWith('chrome-extension://')
  });
};

interface NotedPermissions {
  __permissionRequests: string[][];
  __answerPermission?: (granted: boolean) => void;
}

/**
 * Notes each chrome.permissions.request of the page in `window.__permissionRequests`, then asks Chrome
 * as before: the hosts allowed ahead of time are granted with no prompt
 */
const notePermissionRequests = (page: Page) =>
  page.addInitScript(() => {
    const asked: string[][] = [];
    (window as unknown as NotedPermissions).__permissionRequests = asked;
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
 * Notes each chrome.permissions.request of the page in `window.__permissionRequests` and holds it, as
 * Chrome's prompt waits for the person, until the test answers it with `answerPermission`
 */
const holdPermissionRequests = (page: Page) =>
  page.addInitScript(() => {
    const asked: string[][] = [];
    const answers: ((granted: boolean) => void)[] = [];
    const held = window as unknown as NotedPermissions;
    held.__permissionRequests = asked;
    held.__answerPermission = (granted) => { answers.shift()?.(granted); };
    Object.defineProperty(chrome.permissions, 'request', {
      configurable: true,
      value: (permissions: chrome.permissions.Permissions) => {
        asked.push(permissions.origins ?? []);
        return new Promise<boolean>((resolve) => { answers.push(resolve); });
      }
    });
  });

/** Answers the oldest request `holdPermissionRequests` holds */
const answerPermission = (page: Page, granted: boolean) =>
  page.evaluate((answer) => { (window as unknown as NotedPermissions).__answerPermission?.(answer); }, granted);

const permissionRequests = (page: Page): Promise<string[][]> =>
  page.evaluate(() => (window as unknown as NotedPermissions).__permissionRequests);

/**
 * Marks the element of `locator`, so that a later read can tell the same element from a new one: a
 * screen reader announces an alert as it enters the page, not the same one left in place
 */
const markAsSeen = (locator: Locator) => locator.evaluate((element) => { element.setAttribute('data-seen', ''); });

/**
 * A press of the pointer on the middle of `locator`, as a person makes it. Playwright's click() waits
 * for a button to be enabled, and takes an aria-disabled one for disabled
 */
const pressWithThePointer = async (locator: Locator): Promise<void> => {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('The control to press is not on the screen');
  }
  await locator.page().mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};

const storedCustomSites = async (storage: ExtensionStorage): Promise<CustomSite[]> =>
  (await storage.get<{ promptLibrarySettings?: { customSites?: CustomSite[] } }>('promptLibrarySettings')).promptLibrarySettings?.customSites ?? [];

/** Fails unless each of `controls` is drawn within what the Section's scroll box shows */
const expectInView = async (page: Page, section: Locator, controls: Record<string, Locator>) => {
  const view = page.locator('[data-scroll-container]').filter({ has: section });
  const shown = await view.boundingBox();
  expect(shown, 'the scroll box').not.toBeNull();
  for (const [what, control] of Object.entries(controls)) {
    const box = await control.boundingBox();
    expect(box, what).not.toBeNull();
    if (!shown || !box) {
      return;
    }
    expect(box.y, `${what}'s top, in view`).toBeGreaterThanOrEqual(shown.y);
    expect(box.y + box.height, `${what}'s bottom, in view`).toBeLessThanOrEqual(shown.y + shown.height);
  }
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
const openTheFormOnTheSite = async (page: Page, background: Worker, extensionId: string, surface: Surface, theme: Theme) => {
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

  // Manual Configuration chosen with Enter: the Website URL field takes the keyboard, never the document
  const manual = section.getByRole('button', { name: /Manual Configuration/ });
  await manual.focus();
  await watchTheKeyboard(page);
  await page.keyboard.press('Enter');
  const url = section.getByLabel('Website URL *');
  await expect(url).toBeFocused();
  await expectNeverOnTheDocument(page, 'the Website URL field');
  await expect(url).toHaveValue(SITE_URL);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/manual-chosen-${surface}-${theme}.png` });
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

const seed = async (context: BrowserContext, extensionId: string, storage: ExtensionStorage, theme: Theme, surface: Surface) => {
  await seedLibrary(storage, {
    settings: { ...DEFAULT_SETTINGS, theme, interfaceMode: surface === 'sidepanel' ? 'sidepanel' : 'popup' }
  });
  await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [NOTES] } });
  await giveAccessToSites(context, extensionId, [NOTES]);
};

test.describe('Add a custom site: a refusal made before Chrome is asked', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      test(`shows beside Add Site, in view with it, which keeps the keyboard, the address marked, Chrome asked nothing; Cancel gives the keyboard to Add a custom site (${surface}, ${theme})`, async ({ context, page, storage, extensionId }) => {
        await seed(context, extensionId, storage, theme, surface);
        // Chrome's prompt for the site, which Playwright cannot answer, allowed ahead of time
        await allowSiteAccessWhenAsked(context, extensionId, [SITE_ORIGIN]);
        await notePermissionRequests(page);
        const background = await resolveBackgroundWorker(context);
        const site = await openTheSite(context);

        // The chat box picked on chat.example.com: the positioning fields stand between the address and Add Site
        const { section, url } = await openTheFormOnTheSite(page, background, extensionId, surface, theme);
        await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
        await expect(section.getByRole('button', { name: 'Picking...', exact: true })).toBeVisible();
        await pickTheTextarea(site);
        await page.bringToFront();
        await expect(section.getByRole('combobox', { name: 'Placement' })).toBeVisible();
        expect(await permissionRequests(page), 'Pick Element asked for the site picked on').toEqual([[SITE_ORIGIN]]);

        const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
        for (const refusal of REFUSALS) {
          await fillAddress(url, refusal.address);
          await expect(section.getByRole('alert'), 'the address edited, the last refusal goes').toHaveCount(0);

          // Add Site, scrolled down to and pressed with Enter: refused at once, before Chrome is asked
          await addSite.evaluate((button) => { button.scrollIntoView({ block: 'end' }); });
          await addSite.focus();
          await page.keyboard.press('Enter');

          const reason = section.getByRole('alert');
          await expect(reason).toHaveText(refusal.message);
          await expectInView(page, section, { 'the refusal': reason, 'Add Site': addSite });
          await expect(reason).not.toHaveAttribute('data-seen');
          await expect(addSite).toBeFocused();
          await expect(addSite).not.toHaveAttribute('aria-disabled');
          await expect(addSite).toHaveAccessibleName('Add Site');
          await expect(addSite).toHaveAccessibleDescription(refusal.message);
          await expect(url).toHaveAttribute('aria-invalid', 'true');
          await expect(url).toHaveAccessibleDescription(refusal.message);
          await expect(url).toHaveValue(refusal.address);
          await expect(reason.locator('p')).toHaveCSS('color', DANGER[theme].text);
          await expect(reason).toHaveCSS('background-color', DANGER[theme].box);

          // Chrome asked nothing more, and nothing is stored
          expect(await permissionRequests(page)).toEqual([[SITE_ORIGIN]]);
          expect(await storedCustomSites(storage)).toEqual([NOTES]);
          await page.mouse.move(0, 0);
          await page.screenshot({ path: `${SCREENSHOT_DIR}/refused-${refusal.name}-${surface}-${theme}.png` });
          await markAsSeen(reason);
        }

        // The address emptied stays empty: the current tab's is not filled back in
        await expect(url).toHaveValue('');

        // Cancel, pressed with Enter: 'Add a custom site' takes the keyboard, never the document
        const cancel = section.getByRole('button', { name: 'Cancel', exact: true });
        await cancel.focus();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        const addRow = section.getByRole('button', { name: /Add a custom site/ });
        await expect(addRow).toBeFocused();
        await expect(addSite).toHaveCount(0);
        await expectNeverOnTheDocument(page, 'Add a custom site');
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/cancelled-${surface}-${theme}.png` });
      });
    }
  }
});

// The page's request to Chrome outlives Settings: App unmounts Settings for another Section
test.describe('Add a custom site: Settings left and opened again while Add Site waits for Chrome', () => {
  for (const theme of ONE_THEME) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      test(`'Add a custom site' waits, opening nothing, Chrome asked once; free once Chrome answers (${surface}, ${theme})`, async ({ context, page, storage, extensionId }) => {
        await seed(context, extensionId, storage, theme, surface);
        await holdPermissionRequests(page);
        await page.setViewportSize(SURFACES[surface]);
        await page.goto(`chrome-extension://${extensionId}/src/${surface}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        await page.getByTestId('tab-settings').click();
        const section = page.getByRole('region', { name: 'AI sites' });
        await section.getByRole('button', { name: /Add a custom site/ }).click();
        await section.getByRole('button', { name: /Manual Configuration/ }).click();
        await fillAddress(section.getByLabel('Website URL *'), SITE_HOSTNAME);
        await section.getByRole('button', { name: 'Add Site', exact: true }).click();
        await expect(section.getByRole('button', { name: 'Adding Site...', exact: true })).toBeVisible();
        expect(await permissionRequests(page)).toEqual([[SITE_ORIGIN]]);

        // The Library, then Settings again: a new Settings
        await page.getByTestId('tab-library').click();
        await expect(section).toHaveCount(0);
        await page.getByTestId('tab-settings').click();
        await expect(section).toBeVisible();

        const addRow = section.getByRole('button', { name: /Add a custom site/ });
        // Waiting, never disabled: Playwright's toBeEnabled reads aria-disabled as disabled
        await expect(addRow).toHaveAttribute('aria-disabled', 'true');
        await expect(addRow).not.toHaveAttribute('disabled');
        await expect(addRow).toHaveCSS('cursor', 'wait');
        await addRow.evaluate((row) => { row.scrollIntoView({ block: 'center' }); });
        await pressWithThePointer(addRow);
        await addRow.focus();
        await page.keyboard.press('Enter');
        await expect(addRow).toBeFocused();
        await expect(section.getByText('Choose a method to continue')).toHaveCount(0);
        await expect(section.getByRole('button', { name: /Manual Configuration/ })).toHaveCount(0);
        expect(await permissionRequests(page), 'Chrome asked once').toEqual([[SITE_ORIGIN]]);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/row-waits-${surface}-${theme}.png` });

        // Chrome refuses: the row is free, and opens the way to add a site
        await answerPermission(page, false);
        await expect(addRow).not.toHaveAttribute('aria-disabled');
        await addRow.click();
        await expect(section.getByRole('button', { name: /Manual Configuration/ })).toBeVisible();
        expect(await storedCustomSites(storage)).toEqual([NOTES]);

        // Import Configuration chosen with Enter: the code field takes the keyboard, never the document
        const importTile = section.getByRole('button', { name: /Import Configuration/ });
        await importTile.focus();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        const code = section.getByLabel('Encoded configuration string');
        await expect(code).toBeFocused();
        await expect(code).toHaveValue('');
        await expectNeverOnTheDocument(page, 'the configuration code field');
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/import-chosen-${surface}-${theme}.png` });
      });
    }
  }
});
