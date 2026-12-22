/**
 * E2E: Add a custom site and the tab the user is on, on the built extension.
 *
 * A page Chrome keeps extensions out of (an extension's own page, a chrome:// one) is no site to add: the
 * form opens empty on it, with no "Current page detected" and no note, where it was filled with that page's
 * address and title, "My Prompt Manager - Side Panel" among them (My-Prompt-Manager-fou2). On a website it
 * is filled in as before. The Chrome Web Store is one of those pages, but Chrome lets no debugger on it:
 * Playwright loses its browser there, so the unit tests of usePickerWindow alone cover it.
 *
 * The label of Pick Element sits on one line, in a row no wider than its card: at 320 px it was cut in two
 * (My-Prompt-Manager-5w61).
 *
 * In the popup (popup.html, 400 x 500) and a side panel 320 x 700, light and dark. Screenshots in
 * CUSTOM_SITE_CURRENT_TAB_SCREENSHOTS (test-results/custom-site-current-tab when unset):
 * nothing-to-offer-<surface>-<theme>.png, filled-<surface>-<theme>.png and pick-element-<surface>-<theme>.png.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test';

import { type CustomSite, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = process.env.CUSTOM_SITE_CURRENT_TAB_SCREENSHOTS ?? 'test-results/custom-site-current-tab';

/** A Custom site already added */
const WIKI: CustomSite = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1_760_000_000_000 };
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

/** Every page of the test's websites, each with its own title */
const serveTheSites = (context: BrowserContext) =>
  context.route(/^https:\/\/(?:wiki|chat|notes)\.example\.com\//, async (route) => {
    const { hostname } = new URL(route.request().url());
    const title = [CHAT, NOTES].find(({ url }) => new URL(url).hostname === hostname)?.title ?? WIKI.displayName;
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!DOCTYPE html><html><head><title>${title}</title></head><body><main><textarea rows="6" cols="40"></textarea></main></body></html>`
    });
  });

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
      await serveTheSites(context);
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
        await serveTheSites(context);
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
