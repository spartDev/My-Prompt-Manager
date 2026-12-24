/**
 * E2E: what a pick on a Custom site keeps, and what its configuration code holds (My-Prompt-Manager-je37).
 *
 * The stand-in page is opened at an address with a path, a query and a fragment. Its chat box is a
 * textarea that behaves as a React-controlled one does, its text content kept equal to what is typed,
 * and the page copies the draft into a `data-draft` attribute; the textarea's id and its section's
 * id are session ids. The user types a draft, adds the page as a Custom site and picks the textarea
 * with the Element picker, in the real extension: Settings, the service worker and the content
 * script. What is stored, and the configuration code Export copies, hold none of it, and the button
 * is placed by the pick on another page of the site.
 *
 * Then a Custom site stored by a release before the change, its fingerprint holding the page's
 * address and the draft: it still places its button, stays stored as it was, and its configuration
 * code holds neither.
 *
 * Then a chat box whose labels hold an e-mail address and a card number, and whose class names a token
 * (My-Prompt-Manager-j6ge): what is stored and the code hold none of them, and the button is placed by the
 * pick, and by the code once imported.
 *
 * Last, a pick of one of two buttons that differ only by their text, which its fingerprint fits
 * both, a pick of one of two sibling buttons that the page then swaps, which only their place told
 * apart, a pick, made with the picker, of one of two sibling buttons with the same id, and one of a
 * button whose class holds a non-breaking space, beside one whose classes are the same words: the
 * button goes by the one its selector names (CodeRabbit on PR #639). A pick of the second of
 * two buttons with the same id, stored before the change with that id as its selector, still places the
 * button by the second (Copilot on PR #639), and one of a button whose id a submit button before it has too,
 * by the one 2.0.1 stood by, on the page it was picked on (My-Prompt-Manager-891m). A pick of the second of two buttons told apart only by the
 * section around them, five levels up or more, places the button by the second, and still does once
 * exported and imported when its path is longer than a configuration code takes (Codex on PR #639). So does
 * one of two buttons in forms with a field named `parentElement`, which made the picker hang the tab. So
 * does one of two icon buttons in a toolbar whose id the page makes anew at each load, so that its selector
 * finds nothing at the next visit (My-Prompt-Manager-891m).
 *
 * Playwright cannot accept Chrome's prompt for an optional host permission: this spec loads the
 * test-only build of tests/e2e/fixtures/custom-site-build.ts, as custom-site.spec.ts does. The tab
 * Pick Element looks for is the active tab of the Settings window, which is Settings itself here: the
 * spec points that one query at the stand-in's tab. Token-shaped values and the e-mail address are
 * built from parts.
 */

import type { BrowserContext, Locator, Page } from '@playwright/test';
import lzString from 'lz-string';

import type { CustomSite, ElementFingerprint } from '../../../src/types';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME, CUSTOM_SITE_URL } from '../fixtures/custom-site-build';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { fillAddress } from '../utils/customSiteAddress';
import { createPromptSeed, seedLibrary } from '../utils/storage';

test.use({ extensionPath: CUSTOM_SITE_EXTENSION_PATH });

// lz-string is a CommonJS module: Playwright's loader gives its functions on the default export only
const { decompressFromEncodedURIComponent } = lzString;

const DRAFT = 'Draft: merger closes Friday';
const TOKEN = ['tk', '9f8e7d6c5b4a3f2e'].join('');
const EMAIL = ['jane.doe', 'example.org'].join('@');
const SESSION = ['e5f6a7b8', '1c2d', '4e5f', '8a9b', '0c1d2e3f4a5b'].join('-');
const PATH = 'workspace/notes/42';
const QUERY = `invite=${TOKEN}&email=${encodeURIComponent(EMAIL)}`;
const FRAGMENT = 'reply-to-7c1d';
const PAGE_URL = `${CUSTOM_SITE_URL}${PATH}?${QUERY}#${FRAGMENT}`;

/** What neither the stored site nor its configuration code may hold */
const PRIVATE = [PAGE_URL, `/${PATH}`, QUERY, TOKEN, EMAIL, encodeURIComponent(EMAIL), FRAGMENT, DRAFT, 'merger', SESSION];

const pageBody = /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Team notes</title>
    <style>
      body { font-family: sans-serif; margin: 0; padding: 32px; background: #f6f7f9; }
      textarea { display: block; width: 560px; min-height: 120px; padding: 12px; font: inherit; }
    </style>
  </head>
  <body>
    <main>
      <h1>Team notes</h1>
      <section id="${SESSION}">
        <div class="composer">
          <textarea id="${SESSION}-input" name="message" class="composer-box" placeholder="Write a note"></textarea>
        </div>
      </section>
    </main>
    <script>
      // As a React-controlled textarea, whose default value (its text content) React keeps equal to
      // what is typed, and as a page that copies the draft into an attribute
      const field = document.querySelector('textarea');
      field.addEventListener('input', () => {
        field.defaultValue = field.value;
        field.dataset.draft = field.value;
      });
    </script>
  </body>
</html>
`;

const note = createPromptSeed({ id: 'note', title: 'Meeting notes', content: 'Summarize the meeting in five bullets.' });

const openStandIn = async (context: BrowserContext, url: string, body = pageBody): Promise<Page> => {
  await context.route(`${CUSTOM_SITE_URL}**`, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.fulfill({ status: 200, contentType: 'text/html', body });
    } else {
      await route.abort();
    }
  });
  const page = await context.newPage();
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(url);
  return page;
};

const storedSites = async (storage: ExtensionStorage): Promise<CustomSite[]> =>
  (await storage.get<{ promptLibrarySettings?: { customSites?: CustomSite[] } }>('promptLibrarySettings')).promptLibrarySettings?.customSites ?? [];

const expectNoneOf = (where: string, serialized: string) => {
  for (const value of PRIVATE) {
    expect(serialized, `${where} holds "${value}"`).not.toContain(value);
  }
};

const openSettings = async (context: BrowserContext, extensionId: string): Promise<Page> => {
  const settings = await context.newPage();
  await settings.setViewportSize({ width: 400, height: 700 });
  await settings.goto(`chrome-extension://${extensionId}/src/popup.html`);
  await settings.getByTestId('tab-settings').click();
  return settings;
};

/** Exports the site from its row's menu and returns the configuration code Export copied */
const exportCode = async (settings: Page, displayName: string): Promise<string> => {
  await settings.evaluate(() => {
    const copied: string[] = [];
    (window as Window & { copiedCodes?: string[] }).copiedCodes = copied;
    navigator.clipboard.writeText = async (text: string) => { copied.push(text); };
  });
  await settings.getByRole('button', { name: `More actions for ${displayName}` }).click();
  await settings.getByRole('menuitem', { name: 'Export configuration' }).click();
  await expect.poll(() => settings.evaluate(() => (window as Window & { copiedCodes?: string[] }).copiedCodes?.length ?? 0)).toBe(1);
  return settings.evaluate(() => (window as Window & { copiedCodes?: string[] }).copiedCodes?.[0] ?? '');
};

/**
 * Settings > AI sites > Add a custom site > Manual Configuration > Pick Element, a click on this
 * element of the stand-in, then Add Site: returns Settings once the site is stored
 */
const addSiteByPicking = async (context: BrowserContext, extensionId: string, storage: ExtensionStorage, element: Locator): Promise<Page> => {
  const target = element.page();
  const settings = await openSettings(context, extensionId);
  const section = settings.getByRole('region', { name: 'AI sites' });
  await section.getByRole('button', { name: /Add a custom site/ }).click();
  await section.getByRole('button', { name: /Manual Configuration/ }).click();
  await fillAddress(section.getByLabel('Website URL *'), CUSTOM_SITE_HOSTNAME);
  // The active tab of this window is Settings: Pick Element must find the stand-in's tab instead
  await settings.evaluate((host) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = ((info: chrome.tabs.QueryInfo) =>
      info.active && info.currentWindow ? query({ url: `https://${host}/*` }) : query(info)) as typeof chrome.tabs.query;
  }, CUSTOM_SITE_HOSTNAME);
  await section.getByRole('button', { name: 'Pick Element' }).click();

  // The picker opens in the page: the user clicks the element
  await expect(target.locator('#mpm-element-picker-overlay')).toHaveCount(1);
  await target.bringToFront();
  const box = await element.boundingBox();
  if (!box) {
    throw new Error('The element to pick has no box');
  }
  await target.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await target.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(target.locator('#mpm-element-picker-overlay')).toHaveCount(0);

  // The form has the pick: the site is added with it
  await settings.bringToFront();
  await expect(section.getByRole('combobox', { name: 'Placement' })).toBeVisible();
  await section.getByRole('button', { name: 'Add Site', exact: true }).click();
  await expect.poll(async () => (await storedSites(storage)).length).toBe(1);
  return settings;
};

/** The Prompts button stands by the textarea: the custom positioning anchors on it */
const expectPlacedByTheTextarea = async (page: Page) => {
  await expect(page.locator('.prompt-library-icon-base')).toHaveAttribute('data-mpm-placement', 'custom');
  await expect(page.locator('textarea')).toHaveAttribute('data-mpm-anchor-name', /.+/);
};

test.describe('A pick on a Custom site keeps nothing of the page address nor of the draft (je37)', () => {
  test('AC1, AC2: picked with a draft typed, at an address with a query and a fragment', async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { prompts: [note], settings: { interfaceMode: 'sidepanel' } });

    // The user types a draft: the page mirrors it into the textarea's text content and data-draft
    const target = await openStandIn(context, PAGE_URL);
    const field = target.locator('textarea');
    await field.fill(DRAFT);
    await expect(field).toHaveAttribute('data-draft', DRAFT);
    expect(await field.evaluate((element) => element.textContent)).toBe(DRAFT);

    // Settings > AI sites > Add a custom site > Manual Configuration > Pick Element: the user clicks the textarea
    const settings = await addSiteByPicking(context, extensionId, storage, field);

    // AC1: what is stored holds neither the address, its query, its fragment, the draft nor the session ids
    const [site] = await storedSites(storage);
    expectNoneOf('the stored Custom site', JSON.stringify(site));
    const fingerprint = site.positioning?.fingerprint as ElementFingerprint;
    expect(fingerprint.meta).not.toHaveProperty('url');
    expect(fingerprint.content).toEqual({});
    expect(fingerprint.primary).toEqual({ name: 'message' });
    expect(fingerprint.secondary).toMatchObject({ tagName: 'textarea', placeholder: 'Write a note' });
    expect(site.positioning?.selector).toBe('textarea.composer-box');

    // AC2: nor does its configuration code
    const code = await exportCode(settings, site.displayName);
    const payload = decompressFromEncodedURIComponent(code) ?? '';
    expect(payload).toContain(CUSTOM_SITE_HOSTNAME);
    expectNoneOf('the configuration code', payload);

    // The pick places the button, on another page of the site, its chat box empty
    await target.goto(`${CUSTOM_SITE_URL}workspace/notes/43`);
    await expectPlacedByTheTextarea(target);
  });

  // My-Prompt-Manager-j6ge: a label was kept as the site wrote it, and a class whatever it was made of
  test('picked with an e-mail address and a card number in its labels, and a token in its class names', async ({ context, storage, extensionId }) => {
    const userToken = ['a8f3c2e1', 'b7d94e06'].join('');
    const cardNumber = ['4111', '1111', '1111', '1111'].join(' ');
    const labelledBody = pageBody.replace(
      'class="composer-box" placeholder="Write a note"',
      `class="${userToken} composer-box" aria-label="Message ${EMAIL}" placeholder="Pay with ${cardNumber}"`
    );
    await seedLibrary(storage, { prompts: [note], settings: { interfaceMode: 'sidepanel' } });
    const target = await openStandIn(context, PAGE_URL, labelledBody);
    const field = target.locator('textarea');
    await expect(field).toHaveClass(`${userToken} composer-box`);

    const settings = await addSiteByPicking(context, extensionId, storage, field);

    const [site] = await storedSites(storage);
    const code = await exportCode(settings, site.displayName);
    const payload = decompressFromEncodedURIComponent(code) ?? '';
    expect(payload).toContain(CUSTOM_SITE_HOSTNAME);
    for (const [where, serialized] of [['the stored Custom site', JSON.stringify(site)], ['the configuration code', payload]]) {
      expectNoneOf(where, serialized);
      expect(serialized, where).not.toContain(userToken);
      expect(serialized, where).not.toContain(cardNumber);
    }
    expect(site.positioning?.selector).toBe('textarea.composer-box');
    expect(site.positioning?.fingerprint).toMatchObject({ primary: { name: 'message' }, secondary: { tagName: 'textarea' }, classPatterns: ['composer-box'] });

    // The pick places the button on another page of the site, and so does the site of the code
    await target.goto(`${CUSTOM_SITE_URL}workspace/notes/43`);
    await expectPlacedByTheTextarea(target);
    const { p } = JSON.parse(payload) as { p: { s: string; fp: ElementFingerprint } };
    expect(p.s).toBe('textarea.composer-box');
    await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [{ ...site, positioning: { mode: 'custom', placement: 'before', selector: p.s, fingerprint: p.fp } }] } });
    await target.reload();
    await expectPlacedByTheTextarea(target);
  });

  // My-Prompt-Manager-j6ge: Export asked for a CSS selector, which such a site has. 1.3.0 to 1.4.2 stored a selector
  // alone. The reason is the alert's text: at this width the Notification shows only its start, as for any failure
  for (const theme of ['light', 'dark'] as const) {
    test(`a site with only a selector that names a value of the page: Export says why it gives no code, ${theme}`, async ({ context, storage, extensionId }, testInfo) => {
      const site: CustomSite = {
        hostname: CUSTOM_SITE_HOSTNAME,
        displayName: 'Team notes',
        enabled: true,
        dateAdded: 1,
        positioning: { mode: 'custom', placement: 'before', selector: '#Jane Doe' }
      };
      await seedLibrary(storage, { prompts: [note], settings: { theme } });
      await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [site] } });
      const settings = await openSettings(context, extensionId);
      await settings.getByRole('button', { name: 'More actions for Team notes' }).click();
      await settings.getByRole('menuitem', { name: 'Export configuration' }).click();

      const failure = settings.getByRole('alert').filter({ hasText: "Couldn't export configuration" });
      await expect(failure).toContainText('The CSS selector names a value taken from the page');
      await expect(failure).toContainText('Pick the element on the site with the Element picker instead.');
      await expect(failure).not.toContainText('Doe');
      // Its entrance over, so the picture shows it at rest
      await failure.evaluate((alert) => Promise.all(alert.getAnimations({ subtree: true }).map((animation) => animation.finished)));
      await settings.screenshot({ path: testInfo.outputPath(`export-refused-${theme}.png`) });
    });
  }

  test('AC3: a Custom site stored before the change still places its button, stays as stored, and exports neither', async ({ context, storage, extensionId }) => {
    // As 2.0.0 stored a pick of this textarea, made at PAGE_URL with the draft typed
    const pickedBefore: CustomSite = {
      hostname: CUSTOM_SITE_HOSTNAME,
      displayName: 'Team notes',
      enabled: true,
      dateAdded: 1_760_000_000_000,
      positioning: {
        mode: 'custom',
        placement: 'before',
        selector: `#${SESSION}-input`,
        offset: { x: 0, y: 0 },
        zIndex: 1000,
        fingerprint: {
          primary: { id: `${SESSION}-input`, name: 'message' },
          secondary: { tagName: 'textarea', placeholder: 'Write a note' },
          content: { textContent: DRAFT, textHash: 'icuibp' },
          context: { parentTagName: 'div', siblingIndex: 0, siblingCount: 1, depth: 4 },
          attributes: { 'data-draft': DRAFT },
          classPatterns: ['composer-box'],
          meta: { generatedAt: 1_760_000_000_000, url: PAGE_URL, confidence: 'high' }
        }
      }
    };
    await seedLibrary(storage, { prompts: [note] });
    await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [pickedBefore] } });

    const target = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/43`);
    await expectPlacedByTheTextarea(target);

    // The stored pick is read as it is: its address and text stay on the device, where nothing reads the address
    expect(await storedSites(storage)).toEqual([pickedBefore]);

    // Its configuration code holds neither, nor the selector naming the session id: the fingerprint places the button
    const settings = await openSettings(context, extensionId);
    const code = await exportCode(settings, pickedBefore.displayName);
    const payload = decompressFromEncodedURIComponent(code) ?? '';
    expect(payload).toContain(CUSTOM_SITE_HOSTNAME);
    expectNoneOf('the configuration code', payload);
    const exported = JSON.parse(payload) as { p?: { s?: string; fp?: ElementFingerprint } };
    expect(exported.p?.s).toBe('');
    expect(exported.p?.fp?.primary).toEqual({ name: 'message' });
  });

  // CodeRabbit on PR #639: with no text in the pick, two buttons that differ only by their text fit
  // its fingerprint as well (35 each); the button must go by the one the selector names
  test('a pick of one of two buttons that differ only by their text places the button by that one', async ({ context, storage }) => {
    const twinsBody = /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Team notes</title></head>
  <body>
    <main>
      <textarea class="composer-box" placeholder="Write a note"></textarea>
      <div class="actions">
        <div><button type="button" name="action">Summarize</button></div>
        <div><button type="button" name="action">Translate</button></div>
      </div>
    </main>
  </body>
</html>
`;
    // As this release stores a pick of Translate: no text, and the selector the picker builds for it
    const pickedTranslate: CustomSite = {
      hostname: CUSTOM_SITE_HOSTNAME,
      displayName: 'Team notes',
      enabled: true,
      dateAdded: 1_760_000_000_000,
      positioning: {
        mode: 'custom',
        placement: 'after',
        selector: 'main > div > div:nth-of-type(2) > button',
        fingerprint: {
          primary: { name: 'action' },
          secondary: { tagName: 'button', type: 'button' },
          content: {},
          context: { parentTagName: 'div', siblingIndex: 0, siblingCount: 1, depth: 5 },
          attributes: {},
          meta: { generatedAt: 1_760_000_000_000, confidence: 'high' }
        }
      }
    };
    await seedLibrary(storage, { prompts: [note] });
    await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [pickedTranslate] } });

    const target = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/43`, twinsBody);

    await expect(target.locator('.prompt-library-icon-base')).toHaveAttribute('data-mpm-placement', 'custom');
    const [summarize, translate] = [target.getByRole('button', { name: 'Summarize' }), target.getByRole('button', { name: 'Translate' })];
    await expect(translate).toHaveAttribute('data-mpm-anchor-name', /.+/);
    await expect(summarize).not.toHaveAttribute('data-mpm-anchor-name');
  });

  // CodeRabbit on PR #639, pass 2: Send was picked second of two sibling buttons that differ only by
  // their text and its class `SendAction`, which a pick does not keep as a pattern. The page now puts
  // Send first: Attach stands at the place picked, and that place alone must not take the button
  // there (35 to 32); the selector finds Send
  test('a pick of one of two sibling buttons that the page then swaps places the button by the one picked', async ({ context, storage }) => {
    const swappedBody = /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Team notes</title></head>
  <body>
    <main>
      <textarea class="composer-box" placeholder="Write a note"></textarea>
      <div class="actions">
        <button type="button" name="action" class="SendAction">Send</button>
        <button type="button" name="action">Attach</button>
      </div>
    </main>
  </body>
</html>
`;
    // As this release stores a pick of Send made while Attach came first: no text, no class pattern,
    // and the selector the picker builds for it
    const pickedSend: CustomSite = {
      hostname: CUSTOM_SITE_HOSTNAME,
      displayName: 'Team notes',
      enabled: true,
      dateAdded: 1_760_000_000_000,
      positioning: {
        mode: 'custom',
        placement: 'after',
        selector: 'button.SendAction',
        fingerprint: {
          primary: { name: 'action' },
          secondary: { tagName: 'button', type: 'button' },
          content: {},
          context: { parentTagName: 'div', siblingIndex: 1, siblingCount: 2, depth: 4 },
          attributes: {},
          meta: { generatedAt: 1_760_000_000_000, confidence: 'high' }
        }
      }
    };
    await seedLibrary(storage, { prompts: [note] });
    await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [pickedSend] } });

    const target = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/44`, swappedBody);

    await expect(target.locator('.prompt-library-icon-base')).toHaveAttribute('data-mpm-placement', 'custom');
    const [send, attach] = [target.getByRole('button', { name: 'Send', exact: true }), target.getByRole('button', { name: 'Attach', exact: true })];
    await expect(send).toHaveAttribute('data-mpm-anchor-name', /.+/);
    await expect(attach).not.toHaveAttribute('data-mpm-anchor-name');
  });

  // CodeRabbit on PR #639, pass 3: Send is picked of two sibling buttons with the same id, name and
  // type. Its fingerprint fits Attach as well once its place is set aside, so the button goes by the
  // selector, which must name Send, not the id both buttons have
  test('a pick of one of two sibling buttons with the same id places the button by the one picked', async ({ context, storage, extensionId }) => {
    const sameIdBody = /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Team notes</title></head>
  <body>
    <main>
      <textarea class="composer-box" placeholder="Write a note"></textarea>
      <div class="actions">
        <button type="button" id="action" name="action">Attach</button>
        <button type="button" id="action" name="action">Send</button>
      </div>
    </main>
  </body>
</html>
`;
    await seedLibrary(storage, { prompts: [note], settings: { interfaceMode: 'sidepanel' } });
    const target = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/45`, sameIdBody);
    const send = () => target.getByRole('button', { name: 'Send', exact: true });
    const attach = () => target.getByRole('button', { name: 'Attach', exact: true });

    await addSiteByPicking(context, extensionId, storage, send());

    const [site] = await storedSites(storage);
    expect(site.positioning?.fingerprint?.primary).toEqual({ id: 'action', name: 'action' });
    const selector = site.positioning?.selector ?? '';
    expect(selector).not.toBe('#action');
    await expect(target.locator(selector)).toHaveText('Send');

    // On another page of the site, the button stands by Send
    await target.goto(`${CUSTOM_SITE_URL}workspace/notes/46`);
    await expect(target.locator('.prompt-library-icon-base')).toHaveAttribute('data-mpm-placement', 'custom');
    await expect(send()).toHaveAttribute('data-mpm-anchor-name', /.+/);
    await expect(attach()).not.toHaveAttribute('data-mpm-anchor-name');
  });

  // Copilot on PR #639 (element-fingerprint.ts:280): 2.0.1 and earlier stored the id as the selector though
  // both buttons have it. They hold no text, so their place alone tells the pick apart, as it did then
  test('a pick of the second of two icon buttons with the same id, stored before the change, still places the button by it', async ({ context, storage }) => {
    const iconsBody = /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Team notes</title></head>
  <body>
    <main>
      <textarea class="composer-box" placeholder="Write a note"></textarea>
      <div class="actions">
        <button type="button" id="action"><svg width="16" height="16"></svg></button>
        <button type="button" id="action"><svg width="16" height="16"></svg></button>
      </div>
    </main>
  </body>
</html>
`;
    const pickedSecond: CustomSite = {
      hostname: CUSTOM_SITE_HOSTNAME,
      displayName: 'Team notes',
      enabled: true,
      dateAdded: 1_760_000_000_000,
      positioning: {
        mode: 'custom',
        placement: 'after',
        selector: '#action',
        fingerprint: {
          primary: { id: 'action' },
          secondary: { tagName: 'button', type: 'button' },
          content: {},
          context: { parentTagName: 'div', siblingIndex: 1, siblingCount: 2, depth: 4 },
          attributes: {},
          meta: { generatedAt: 1_760_000_000_000, url: PAGE_URL, confidence: 'high' }
        }
      }
    };
    await seedLibrary(storage, { prompts: [note] });
    await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [pickedSecond] } });

    const target = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/49`, iconsBody);

    await expect(target.locator('.prompt-library-icon-base')).toHaveAttribute('data-mpm-placement', 'custom');
    await expect(target.locator('#action').nth(1)).toHaveAttribute('data-mpm-anchor-name', /.+/);
    await expect(target.locator('#action').first()).not.toHaveAttribute('data-mpm-anchor-name');
  });

  // My-Prompt-Manager-891m: the selector 2.0.1 stored matches the submit button first, which fits the pick less than
  // the two others. 2.0.1 took the first of those two, the one picked; the button then went to the submit button
  test('a pick 2.0.1 stored of a button whose id two others have still places the button by it, on the page it was picked on', async ({ context, storage }) => {
    const threeBody = /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Team notes</title></head>
  <body>
    <header><button type="submit" id="action"><svg width="16" height="16"></svg></button></header>
    <main>
      <textarea class="composer-box" placeholder="Write a note"></textarea>
      <div class="actions"><button type="button" id="action"><svg width="16" height="16"></svg></button></div>
      <div class="actions"><button type="button" id="action"><svg width="16" height="16"></svg></button></div>
    </main>
  </body>
</html>
`;
    // As 2.0.1 stores it for the second of the three buttons of this page
    const pickedBy201: CustomSite = {
      hostname: CUSTOM_SITE_HOSTNAME,
      displayName: 'Team notes',
      enabled: true,
      dateAdded: 1_760_000_000_000,
      positioning: {
        mode: 'custom',
        placement: 'after',
        selector: '#action',
        fingerprint: {
          primary: { id: 'action' },
          secondary: { tagName: 'button', type: 'button' },
          content: {},
          context: { parentTagName: 'div', siblingCount: 1, siblingIndex: 0, depth: 4 },
          attributes: {},
          meta: { generatedAt: 1_760_000_000_000, url: PAGE_URL, confidence: 'high' }
        }
      }
    };
    await seedLibrary(storage, { prompts: [note] });
    await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [pickedBy201] } });

    const target = await openStandIn(context, PAGE_URL, threeBody);

    await expect(target.locator('.prompt-library-icon-base')).toHaveAttribute('data-mpm-placement', 'custom');
    await expect(target.locator('#action').nth(1)).toHaveAttribute('data-mpm-anchor-name', /.+/);
    await expect(target.locator('[data-mpm-anchor-name]')).toHaveCount(1);
  });

  // CodeRabbit on PR #639 (element-picker.ts:908): Send's class is `foo<U+00A0>bar`, one class for
  // CSS, which splits a class attribute on ASCII whitespace only; Attach's is `foo bar`. The
  // fingerprint fits both, so the button goes by the selector, which must name Send: `button.foo.bar`
  // names Attach alone
  for (const [idCase, idAttribute] of [['an id the pick does not keep', ' id="session-send"'], ['no id', '']] as const) {
    test(`a pick of a button whose class holds a non-breaking space places the button by it, with ${idCase}`, async ({ context, storage, extensionId }) => {
      const nbspBody = /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Team notes</title></head>
  <body>
    <main>
      <textarea class="composer-box" placeholder="Write a note"></textarea>
      <div class="actions">
        <button type="button" class="foo bar">Attach</button>
        <button type="button"${idAttribute} class="foo&nbsp;bar">Send</button>
      </div>
    </main>
  </body>
</html>
`;
      await seedLibrary(storage, { prompts: [note], settings: { interfaceMode: 'sidepanel' } });
      const target = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/47`, nbspBody);
      const send = () => target.getByRole('button', { name: 'Send', exact: true });
      const attach = () => target.getByRole('button', { name: 'Attach', exact: true });
      expect(await send().evaluate((element) => Array.from(element.classList))).toEqual(['foo\u00A0bar']);

      await addSiteByPicking(context, extensionId, storage, send());

      const [site] = await storedSites(storage);
      const selector = site.positioning?.selector ?? '';
      // Soft: where the button stands on the next page is the check that matters
      await expect.soft(target.locator(selector)).toHaveText(['Send']);

      // On another page of the site, the button stands by Send
      await target.goto(`${CUSTOM_SITE_URL}workspace/notes/48`);
      await expect(target.locator('.prompt-library-icon-base')).toHaveAttribute('data-mpm-placement', 'custom');
      await expect(send()).toHaveAttribute('data-mpm-anchor-name', /.+/);
      await expect(attach()).not.toHaveAttribute('data-mpm-anchor-name');
    });
  }

  // Codex on PR #639 (element-picker.ts:1000): the two buttons differ only by the section around them,
  // above the five levels where the path of the selector stopped. The fingerprint fits both, and the path
  // matched both, so the button went by the first. The buttons hold nothing, so that the click is on the
  // button itself; the sections stand far enough apart that the Prompts button is by one or by the other
  const sectionTwinsBody = (levels: number, idAttribute: string, field = '') => {
    // Past the first case, each div has a sibling before it, so each level of the path writes its place
    const around = (inner: string) => Array.from({ length: levels }).reduce<string>(
      (html) => `${levels > 4 ? '<div></div>' : ''}<div>${html}</div>`, field ? `<form>${field}${inner}</form>` : inner);
    return /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Team notes</title>
    <style>
      main { display: flex; justify-content: space-between; }
      section button { width: 40px; height: 40px; }
    </style>
  </head>
  <body>
    <textarea class="composer-box" placeholder="Write a note"></textarea>
    <main>
      <section>${around('<button type="button" name="action"></button>')}</section>
      <section>${around(`<button type="button" name="action"${idAttribute}></button>`)}</section>
    </main>
  </body>
</html>
`;
  };

  /** By no ancestor: Playwright climbs by `parentElement` for `section button`, with no end in the form that has a field so named */
  const twins = (page: Page) => page.locator('button[name="action"]');

  /** The Prompts button stands by the second button: anchored on it, and beside it on the screen */
  const expectPlacedByTheSecond = async (page: Page) => {
    const icon = page.locator('.prompt-library-icon-base');
    await expect(icon).toHaveAttribute('data-mpm-placement', 'custom');
    await expect(twins(page).nth(1)).toHaveAttribute('data-mpm-anchor-name', /.+/);
    await expect(twins(page).first()).not.toHaveAttribute('data-mpm-anchor-name');
    const middles = await Promise.all([icon, twins(page).first(), twins(page).nth(1)].map(async (locator) => {
      const box = await locator.boundingBox();
      return box ? box.x + box.width / 2 : Number.NaN;
    }));
    expect(Math.abs(middles[0] - middles[2]), `middles across the page: ${middles.join(', ')}`).toBeLessThan(Math.abs(middles[0] - middles[1]));
  };

  for (const [idCase, idAttribute] of [['an id the pick does not keep', ' id="user-1234"'], ['no id', '']] as const) {
    test(`a pick of the second of two buttons told apart five levels up places the button by it, with ${idCase}`, async ({ context, storage, extensionId }) => {
      await seedLibrary(storage, { prompts: [note], settings: { interfaceMode: 'sidepanel' } });
      const target = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/50`, sectionTwinsBody(4, idAttribute));

      await addSiteByPicking(context, extensionId, storage, twins(target).nth(1));

      await target.goto(`${CUSTOM_SITE_URL}workspace/notes/51`);
      await expectPlacedByTheSecond(target);
      const [site] = await storedSites(storage);
      expect(site.positioning?.selector).toBe('section:nth-of-type(2) > div > div > div > div > button');
    });
  }

  // Chrome answers `form.parentElement` with the field of that name: the climb came back to the form, and the tab hung
  test('a pick of the second of two buttons, each in a form with a field named "parentElement", places the button by it', async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { prompts: [note], settings: { interfaceMode: 'sidepanel' } });
    const target = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/55`, sectionTwinsBody(1, '', '<input type="hidden" name="parentElement">'));

    await addSiteByPicking(context, extensionId, storage, twins(target).nth(1));

    await target.goto(`${CUSTOM_SITE_URL}workspace/notes/56`);
    await expectPlacedByTheSecond(target);
    const [site] = await storedSites(storage);
    expect(site.positioning?.selector).toBe('main > section:nth-of-type(2) > div > form > button');
  });

  // My-Prompt-Manager-891m: the selector finds nothing at the next visit, and the button left the toolbar for the chat box
  test('a pick of the second of two icon buttons in a toolbar whose id the page makes anew at each load places the button by it at the next visit', async ({ context, storage, extensionId }) => {
    const toolbarBody = (id: string) => /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Team notes</title>
    <style>
      #${id} { display: flex; justify-content: space-between; }
      #${id} button { width: 40px; height: 40px; }
    </style>
  </head>
  <body>
    <textarea class="composer-box" placeholder="Write a note"></textarea>
    <div id="${id}"><button type="button" name="action"></button><button type="button" name="action"></button></div>
  </body>
</html>
`;
    await seedLibrary(storage, { prompts: [note], settings: { interfaceMode: 'sidepanel' } });
    const target = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/57`, toolbarBody('ember123'));

    await addSiteByPicking(context, extensionId, storage, twins(target).nth(1));
    const [site] = await storedSites(storage);
    expect(site.positioning?.selector).toBe('#ember123 > button:nth-of-type(2)');

    const nextVisit = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/58`, toolbarBody('ember456'));
    await expect(nextVisit.locator(site.positioning?.selector ?? '')).toHaveCount(0);
    await expectPlacedByTheSecond(nextVisit);
  });

  test('a pick of the second of two buttons told apart 21 levels up places the button by it, before and after its configuration code is imported', async ({ context, storage, extensionId }) => {
    // An import asks Chrome for the site's http address too, which the test build does not grant
    await allowSiteAccessWhenAsked(context, extensionId, [`https://${CUSTOM_SITE_HOSTNAME}/*`, `http://${CUSTOM_SITE_HOSTNAME}/*`]);
    await seedLibrary(storage, { prompts: [note], settings: { interfaceMode: 'sidepanel' } });
    const target = await openStandIn(context, `${CUSTOM_SITE_URL}workspace/notes/52`, sectionTwinsBody(20, ' id="user-1234"'));

    const settings = await addSiteByPicking(context, extensionId, storage, twins(target).nth(1));
    await target.goto(`${CUSTOM_SITE_URL}workspace/notes/53`);
    await expectPlacedByTheSecond(target);

    // Exported, then imported over the site it came from: Settings takes the code, and the pick is the same
    const [picked] = await storedSites(storage);
    const code = await exportCode(settings, picked.displayName);
    const section = settings.getByRole('region', { name: 'AI sites' });
    await section.getByRole('button', { name: /Add a custom site/ }).click();
    await section.getByRole('button', { name: /Import Configuration/ }).click();
    await settings.getByLabel('Encoded configuration string').fill(code);
    await settings.getByRole('button', { name: 'Preview Configuration' }).click();
    await settings.getByRole('dialog').getByRole('button', { name: 'Replace & Import', exact: true }).click();
    await expect.poll(async () => (await storedSites(storage))[0]?.dateAdded).not.toBe(picked.dateAdded);
    const [imported] = await storedSites(storage);
    expect(imported.positioning?.selector).toBe(picked.positioning?.selector);

    await target.goto(`${CUSTOM_SITE_URL}workspace/notes/54`);
    await expectPlacedByTheSecond(target);
  });
});
