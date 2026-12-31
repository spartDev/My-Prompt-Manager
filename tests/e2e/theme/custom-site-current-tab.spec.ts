/**
 * E2E: Add a custom site and the tab the user is on, on the built extension.
 *
 * A page Chrome keeps extensions out of (an extension's own page, a chrome:// one) is no site to add: the
 * form opens empty on it, with no "Current page detected" and no note, where it was filled with that page's
 * address and title, "My Prompt Manager - Side Panel" among them (My-Prompt-Manager-fou2). On a website it
 * is filled in as before. The Chrome Web Store is one of those pages, but Chrome lets no debugger on it:
 * Playwright loses its browser there, so the unit tests of usePickerWindow alone cover it.
 *
 * The side panel stays open as the user goes from tab to tab. Settings read the current tab once per visit;
 * it follows the active tab now: "Add a custom site" turns on or off, with the reason of the tab the user
 * is on, without leaving Settings, and the form is filled from that tab as it opens. Filled, or used, it is
 * for that site: no tab changes it, and its note follows the sites, whatever the tab. Filled while the page
 * loads, it is not named after the address Chrome shows in place of a title, but after the site, then after
 * the page once its title comes. Turned off with the keyboard on it, the row hands it to the switch above,
 * never to the document (My-Prompt-Manager-uhbg).
 *
 * The current tab's own site added from another surface while Chrome asks for Add Site: the reason beside Add
 * Site and the form's note under the address show together, each in its place (My-Prompt-Manager-uml4).
 *
 * The label of Pick Element sits on one line, in a row no wider than its card: at 320 px it was cut in two
 * (My-Prompt-Manager-5w61).
 *
 * In the popup (popup.html, 400 x 500) and a side panel 320 x 700, light and dark. Screenshots in
 * CUSTOM_SITE_CURRENT_TAB_SCREENSHOTS (test-results/custom-site-current-tab when unset):
 * nothing-to-offer-<surface>-<theme>.png, filled-<surface>-<theme>.png, pick-element-<surface>-<theme>.png,
 * integrated-sidepanel-<theme>.png, tab-switched-sidepanel-<theme>.png, added-elsewhere-sidepanel-<theme>.png,
 * turned-off-sidepanel-<theme>.png and added-meanwhile-<surface>-<theme>.png.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { BrowserContext, Locator, Page } from '@playwright/test';

import { type CustomSite, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { giveAccessToSites, giveSiteAccess } from '../fixtures/site-access';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = process.env.CUSTOM_SITE_CURRENT_TAB_SCREENSHOTS ?? 'test-results/custom-site-current-tab';

/** A Custom site already added, open in a tab */
const WIKI: CustomSite = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1_760_000_000_000 };
const WIKI_URL = `https://${WIKI.hostname}/start`;
/** Two sites not added */
const CHAT = { url: 'https://chat.example.com/', title: 'Chat Example' };
const NOTES = { url: 'https://notes.example.com/', title: 'Notes Example' };

const SURFACES = {
  popup: { width: 400, height: 500 },
  sidepanel: { width: 320, height: 700 }
} as const;

type Surface = keyof typeof SURFACES;
type Theme = 'light' | 'dark';

const THEMES: readonly Theme[] = ['light', 'dark'];

/** Every page of the test's websites, each with its own title, and Wiki's access given, before the test opens its tabs */
const serveTheSites = async (context: BrowserContext, extensionId: string): Promise<void> => {
  await giveAccessToSites(context, extensionId, [WIKI]);
  await context.route(/^https:\/\/(?:wiki|chat|notes)\.example\.com\//, async (route) => {
    const { hostname } = new URL(route.request().url());
    const title = [CHAT, NOTES].find(({ url }) => new URL(url).hostname === hostname)?.title ?? WIKI.displayName;
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!DOCTYPE html><html><head><title>${title}</title></head><body><main><textarea rows="6" cols="40"></textarea></main></body></html>`
    });
  });
};

/** A tab opened at `url`, the active one of the window */
const openTab = async (context: BrowserContext, url: string): Promise<Page> => {
  const tab = await context.newPage();
  await tab.goto(url);
  return tab;
};

/** The surface on Settings, its theme drawn, with Wiki among the custom sites; the active tab stays the one it was */
const openSettings = async (page: Page, storage: ExtensionStorage, extensionId: string, surface: Surface, theme: Theme): Promise<Locator> => {
  await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme, interfaceMode: surface } });
  await storage.seed({ promptLibrarySettings: { enabledSites: ['claude.ai'], customSites: [WIKI] } });
  await page.setViewportSize(SURFACES[surface]);
  await page.goto(`chrome-extension://${extensionId}/src/${surface}.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
  await page.getByTestId('tab-settings').click();
  const section = page.getByRole('region', { name: 'AI sites' });
  await expect(section.getByRole('switch', { name: 'Wiki' })).toBeVisible();
  return section;
};

const addRow = (section: Locator) => section.getByRole('button', { name: /Add a custom site/ });

const openTheForm = async (section: Locator) => {
  await addRow(section).click();
  await section.getByRole('button', { name: /Manual Configuration/ }).click();
  await expect(section.getByLabel('Website URL *')).toBeFocused();
};

const expectTheForm = async (section: Locator, { url, title }: { url: string; title: string }) => {
  await expect(section.getByLabel('Website URL *')).toHaveValue(url);
  await expect(section.getByLabel('Display Name')).toHaveValue(title);
};

/** The page's animations ended first: a tab in the background, as the side panel's page is here, draws none */
const screenshot = async (page: Page, name: string) => {
  await page.evaluate(() => { for (const animation of document.getAnimations()) { animation.finish(); } });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/${name}.png` });
};

/** The lines the label is drawn on, and how far its row's contents reach past the row */
const pickElementRow = (button: Locator) => button.evaluate((element) => {
  const text = Array.from(element.childNodes).find((node) => node.nodeType === Node.TEXT_NODE);
  const range = document.createRange();
  range.selectNodeContents(text ?? element);
  const label = range.getBoundingClientRect();
  const row = element.parentElement as HTMLElement;
  const heading = row.querySelector('h5') as HTMLElement;
  return {
    lines: range.getClientRects().length,
    labelHeight: label.height,
    lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
    overflow: row.scrollWidth - row.clientWidth,
    pastTheRow: element.getBoundingClientRect().right - row.getBoundingClientRect().right,
    overTheHeading: heading.getBoundingClientRect().right - element.getBoundingClientRect().left
  };
});

for (const theme of THEMES) {
  for (const surface of ['popup', 'sidepanel'] as const) {
    test(`the label of Pick Element is on one line, in a row that does not overflow (${surface}, ${theme})`, async ({ context, page, storage, extensionId }) => {
      await serveTheSites(context, extensionId);
      await openTab(context, CHAT.url);
      const section = await openSettings(page, storage, extensionId, surface, theme);
      await openTheForm(section);
      const button = section.getByRole('button', { name: 'Pick Element', exact: true });
      await button.scrollIntoViewIfNeeded();
      await screenshot(page, `pick-element-${surface}-${theme}`);

      const row = await pickElementRow(button);
      expect(row.lines).toBe(1);
      expect(row.labelHeight).toBeLessThanOrEqual(row.lineHeight);
      expect(row.overflow).toBe(0);
      expect(row.pastTheRow).toBeLessThanOrEqual(0);
      expect(row.overTheHeading).toBeLessThanOrEqual(0);
    });
  }
}

/** The active tab's address once the page's reads of it so far have been answered: Chrome answers them in order */
const activeTabUrl = (page: Page) => page.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.url);

test.describe('The form on a page Chrome keeps extensions out of', () => {
  for (const theme of THEMES) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      test(`offers nothing: empty fields, no "Current page detected" and no note; on a website, filled as before (${surface}, ${theme})`, async ({ context, page, storage, extensionId }) => {
        await serveTheSites(context, extensionId);
        const own = `chrome-extension://${extensionId}/src/${surface}.html`;
        for (const url of ['chrome://version/', own]) {
          const tab = url === own ? page : await openTab(context, url);
          await tab.bringToFront();
          const section = await openSettings(page, storage, extensionId, surface, theme);
          await openTheForm(section);
          expect(await activeTabUrl(page), 'the tab the form opened on').toBe(url);

          await expectTheForm(section, { url: '', title: '' });
          await expect(section.getByText(/Current page detected/)).toHaveCount(0);
          await expect(section.getByText(/already integrated/)).toHaveCount(0);
        }
        await screenshot(page, `nothing-to-offer-${surface}-${theme}`);

        await openTab(context, CHAT.url);
        const section = await openSettings(page, storage, extensionId, surface, theme);
        await openTheForm(section);
        await expectTheForm(section, CHAT);
        await screenshot(page, `filled-${surface}-${theme}`);
      });
    }
  }
});

// My-Prompt-Manager-uml4: the note comes above Add Site in the commit that shows its reason, which is scrolled
// into view with it all the same
for (const theme of THEMES) {
  for (const surface of ['popup', 'sidepanel'] as const) {
    test(`the current tab's site added from another surface while Chrome asks for Add Site: the reason is in view beside Add Site, with the keyboard, the note under the address, and the site is kept as it was (${surface}, ${theme})`, async ({ context, page, storage, extensionId }) => {
      await serveTheSites(context, extensionId);
      // The page's grant is the test's; Chrome holds the access the other surface was given
      await giveSiteAccess(context, extensionId, [`${CHAT.url}*`]);
      await openTab(context, CHAT.url);
      await page.addInitScript(() => {
        Object.defineProperty(chrome.permissions, 'request', {
          configurable: true,
          value: () => new Promise<boolean>((resolve) => { (window as unknown as { __grant: () => void }).__grant = () => { resolve(true); }; })
        });
      });
      const section = await openSettings(page, storage, extensionId, surface, theme);
      await openTheForm(section);
      await expectTheForm(section, CHAT);
      const addSite = section.getByRole('button', { name: /^(Add Site|Adding Site\.\.\.)$/ });
      await addSite.focus();
      await page.keyboard.press('Enter');
      await expect(addSite).toHaveAccessibleName('Adding Site...');

      const theirs = { hostname: new URL(CHAT.url).hostname, displayName: 'Added meanwhile', enabled: true, dateAdded: 1_760_000_000_000, positioning: { mode: 'custom', selector: '#composer', placement: 'after' } };
      await storage.seed({ promptLibrarySettings: { enabledSites: ['claude.ai'], customSites: [WIKI, theirs] } });
      await expect(section.getByRole('switch', { name: 'Added meanwhile' })).toHaveCount(1);
      const note = section.getByText('The current website (chat.example.com) is already integrated');
      await expect(note, 'while Chrome asks').toHaveCount(0);
      await page.evaluate(() => { (window as unknown as { __grant: () => void }).__grant(); });

      const reason = section.getByRole('alert');
      await expect(reason).toHaveText('A custom site for this hostname was added meanwhile. Nothing was saved.');
      await expect(note).toBeVisible();
      await expect(addSite).toHaveAccessibleName('Add Site');
      await expect(addSite).toBeFocused();
      for (const [name, locator] of [['the reason', reason], ['Add Site', addSite]] as const) {
        const seen = await locator.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return { inView: box.top >= 0 && box.bottom <= window.innerHeight, onTop: element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) };
        });
        expect(seen, name).toEqual({ inView: true, onTop: true });
      }
      await screenshot(page, `added-meanwhile-${surface}-${theme}`);
      await expectTheForm(section, CHAT);
      await expect(section.getByLabel('Website URL *')).toHaveAttribute('aria-invalid', 'true');
      await expect(addRow(section)).toBeDisabled();
      expect((await storage.get<{ promptLibrarySettings: { customSites: unknown[] } }>('promptLibrarySettings')).promptLibrarySettings.customSites).toEqual([WIKI, theirs]);

      // Gone to another tab, the side panel's form is still for its site, with its reason
      if (surface === 'sidepanel') {
        await openTab(context, NOTES.url);
        await expect(addRow(section)).toBeEnabled();
        await expectTheForm(section, CHAT);
        await expect(reason).toHaveCount(1);
      }
    });
  }
}

test.describe('The side panel as the user goes from tab to tab', () => {
  const REASON = `Current site (${WIKI.hostname}) is already integrated`;

  for (const theme of THEMES) {
    test(`"Add a custom site" turns on and off with the tab, and the form is for the tab it opened on (${theme})`, async ({ context, page, storage, extensionId }) => {
      await serveTheSites(context, extensionId);
      const wiki = await openTab(context, WIKI_URL);
      const section = await openSettings(page, storage, extensionId, 'sidepanel', theme);
      await expect(addRow(section)).toBeDisabled();
      await expect(addRow(section)).toContainText(REASON);
      await addRow(section).scrollIntoViewIfNeeded();
      await screenshot(page, `integrated-sidepanel-${theme}`);

      // Another tab
      const chat = await openTab(context, CHAT.url);
      await expect(addRow(section)).toBeEnabled();
      await expect(addRow(section)).not.toContainText('already integrated');
      await screenshot(page, `tab-switched-sidepanel-${theme}`);

      // That tab closed: Chrome activates the one beside it
      await chat.close();
      await expect(addRow(section)).toBeDisabled();
      await expect(addRow(section)).toContainText(REASON);

      // The same tab at another address, then back
      await wiki.goto(CHAT.url);
      await expect(addRow(section)).toBeEnabled();
      await wiki.goto(WIKI_URL);
      await expect(addRow(section)).toBeDisabled();

      // The form, filled from the tab it opens on, stays that site's
      const notes = await openTab(context, NOTES.url);
      await expect(addRow(section)).toBeEnabled();
      await openTheForm(section);
      await expectTheForm(section, NOTES);
      await openTab(context, CHAT.url);
      await wiki.bringToFront();
      await expect(addRow(section)).toBeDisabled();
      await expectTheForm(section, NOTES);
      await expect(section.getByText(/The current website/)).toHaveCount(0);
      await notes.bringToFront();
      await expect(addRow(section)).toBeEnabled();
      await expectTheForm(section, NOTES);
    });

    // The other surface's write is one of the service worker's here: the popup, or another window's side panel
    test(`the form's own site added, then removed, elsewhere: its note says so at once, the user on another tab (${theme})`, async ({ context, page, storage, extensionId }) => {
      await serveTheSites(context, extensionId);
      await openTab(context, CHAT.url);
      const section = await openSettings(page, storage, extensionId, 'sidepanel', theme);
      await openTheForm(section);
      await expectTheForm(section, CHAT);
      await openTab(context, NOTES.url);
      await expect.poll(() => activeTabUrl(page)).toBe(NOTES.url);
      const note = section.getByText(/The current website/);
      await expect(note).toHaveCount(0);

      const added: CustomSite = { hostname: new URL(CHAT.url).hostname, displayName: CHAT.title, enabled: true, dateAdded: 1_760_000_000_001 };
      await storage.seed({ promptLibrarySettings: { enabledSites: ['claude.ai'], customSites: [WIKI, added] } });
      await expect(section.getByRole('switch', { name: CHAT.title })).toBeVisible();
      await expect(note).toHaveText(`Note: The current website (${added.hostname}) is already integrated`);
      await expectTheForm(section, CHAT);
      await note.scrollIntoViewIfNeeded();
      await screenshot(page, `added-elsewhere-sidepanel-${theme}`);

      await storage.seed({ promptLibrarySettings: { enabledSites: ['claude.ai'], customSites: [WIKI] } });
      await expect(section.getByRole('switch', { name: CHAT.title })).toHaveCount(0);
      await expect(note).toHaveCount(0);
      await expectTheForm(section, CHAT);
    });

    test(`turned off with the keyboard on it, "Add a custom site" hands it to the switch above (${theme})`, async ({ context, page, storage, extensionId }) => {
      await serveTheSites(context, extensionId);
      const wiki = await openTab(context, WIKI_URL);
      await openTab(context, CHAT.url);
      const section = await openSettings(page, storage, extensionId, 'sidepanel', theme);
      await expect(addRow(section)).toBeEnabled();
      await addRow(section).focus();
      await watchTheKeyboard(page);

      await wiki.bringToFront();

      await expect(addRow(section)).toBeDisabled();
      await expect(section.getByRole('switch', { name: 'Wiki' })).toBeFocused();
      await expectNeverOnTheDocument(page, 'the switch of the row above');
      await screenshot(page, `turned-off-sidepanel-${theme}`);
    });
  }

  test('a fast series of switches: the last tab wins', async ({ context, page, storage, extensionId }) => {
    await serveTheSites(context, extensionId);
    await openTab(context, WIKI_URL);
    await openTab(context, CHAT.url);
    await openTab(context, NOTES.url);
    const section = await openSettings(page, storage, extensionId, 'sidepanel', 'light');
    const switchThrough = (urls: string[]) => page.evaluate(async (addresses) => {
      const tabs = await chrome.tabs.query({ currentWindow: true });
      await Promise.all(addresses.map((url) => chrome.tabs.update(tabs.find((tab) => tab.url === url)?.id ?? -1, { active: true })));
    }, urls);

    await switchThrough([CHAT.url, WIKI_URL, NOTES.url, CHAT.url, WIKI_URL]);
    await expect(addRow(section)).toBeDisabled();
    await expect(addRow(section)).toContainText(REASON);

    await switchThrough([NOTES.url, WIKI_URL, NOTES.url, WIKI_URL, CHAT.url]);
    await openTheForm(section);
    await expectTheForm(section, CHAT);
  });

  // Two hosts Chrome keeps on this computer. It drops "www." from the address it titles a page with
  for (const { host, site, when, late } of [
    { host: 'localhost', site: 'Localhost' },
    { host: 'www.acme.localhost', site: 'Acme.localhost' }
  ].flatMap((at) => [{ ...at, when: 'at once', late: false }, { ...at, when: 'late', late: true }])) {
    test(`a tab whose page is still loading, with no address yet, offers nothing; the form open on it is filled once the page has come, at ${host}, its title given ${when}`, async ({ context, page, storage, extensionId }) => {
      await serveTheSites(context, extensionId);
      // A server of the test's own, not a route: Playwright routes nothing of a tab the extension opens until it has attached to it
      let answer: () => void = () => undefined;
      const answered = new Promise<void>((resolve) => { answer = resolve; });
      let giveTheTitle: () => void = () => undefined;
      const titled = new Promise<void>((resolve) => { giveTheTitle = resolve; });
      const server = createServer((_request, response) => {
        void answered.then(async () => {
          response.setHeader('content-type', 'text/html');
          // The head sent before the title: Chrome shows the page, and tells its address, with no title yet
          response.write(`<!DOCTYPE html><html><head>${' '.repeat(2048)}`);
          await (late ? titled : new Promise((resolve) => { setTimeout(resolve, 0); }));
          response.end('<title>Slow Example</title><p>Here</p>');
        });
      });
      await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
      try {
        const slowUrl = `http://${host}:${String((server.address() as AddressInfo).port)}/app/c/123?model=x`;
        await openTab(context, WIKI_URL);
        const section = await openSettings(page, storage, extensionId, 'sidepanel', 'light');
        await expect(addRow(section)).toBeDisabled();

        await page.evaluate((url) => chrome.tabs.create({ url, active: true }), slowUrl);

        await expect(addRow(section)).toBeEnabled();
        await openTheForm(section);
        expect(await activeTabUrl(page), 'the address of a tab whose page has not come').toBe('');
        await expectTheForm(section, { url: '', title: '' });

        answer();
        if (late) {
          // Chrome titles the page with its address, "localhost:<port>/app/c/123?model=x", which is no name
          await expectTheForm(section, { url: slowUrl, title: site });
          giveTheTitle();
        }
        await expectTheForm(section, { url: slowUrl, title: 'Slow Example' });
      } finally {
        answer();
        giveTheTitle();
        server.closeAllConnections();
        server.close();
      }
    });
  }
});
