/**
 * E2E: the content script on a custom site (My-Prompt-Manager-aqe)
 *
 * A page that is none of the built-in Platforms is added as a custom site from Settings > Site
 * Integration; the background injects the content script into the open tab, the floating icon
 * appears, and choosing a Prompt in the selector inserts its text Verbatim.
 *
 * Playwright cannot accept Chrome's prompt for an optional host permission, so this spec loads the
 * test-only build of tests/e2e/fixtures/custom-site-build.ts: a copy of dist/ whose manifest lists
 * the test origin in host_permissions, which Chrome grants on load. Everything else runs as built.
 *
 * The flows of the seven Platforms run here too (My-Prompt-Manager-q9j): around an Insertion with
 * the mouse, and the whole of it with the keyboard alone, from the Prompts button to Undo.
 *
 * On a page whose input field is contenteditable="plaintext-only" (My-Prompt-Manager-etsf), the
 * flow around an Insertion runs again, and a Prompt with markup and line breaks arrives Verbatim,
 * with its one use counted (screenshots plaintext-only-inserted-light.png and -dark.png).
 *
 * A Prompt of several lines is refused in a text <input>, and so is any Prompt in a field the page
 * locks on focus: the field keeps its text, the failure is said, and no use is counted. In a field
 * that selects everything on focus, the Prompt goes where the caret was, and the draft stays.
 *
 * On a page whose only element the extension finds is the Send button the user picked, an
 * <input type="submit"> (My-Prompt-Manager-ikk3), a Prompt chosen from the Prompts button is
 * refused: the button keeps its label, the failure is said, and no use is counted (screenshots
 * send-button-refused-light.png and -dark.png). Once the selector has closed, after that refusal
 * or Escape, the keyboard is on the Prompts button that opened it, not on the Send button, and the
 * next Enter sends no form (My-Prompt-Manager-zhye; screenshots send-button-keyboard-refused-*.png
 * and send-button-keyboard-escape-*.png, light and dark).
 *
 * On a page served as application/xhtml+xml, whose tag names stay lowercase, the <textarea> takes
 * the keyboard back after Escape, and a Prompt chosen from the Prompts button arrives Verbatim.
 *
 * Also takes, light and dark, the custom-site screenshots el4.7 never took (test-results/custom-site/):
 * the selector with a keyboard-selected Prompt, the Variable form, the icon at rest, on hover and
 * with its focus ring.
 */

import type { BrowserContext, Locator, Page } from '@playwright/test';

import type { CustomSite } from '../../../src/types';
import { DEFAULT_CATEGORY } from '../../../src/types';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME, CUSTOM_SITE_URL } from '../fixtures/custom-site-build';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { expectInsertionFlow, expectKeyboardInsertionFlow, fieldText, insertionPill, undoButton } from '../fixtures/insertion-flow';
import { choosePrompt, ENTER_COUNTER, enterKeys, promptRow, promptSelector } from '../fixtures/platform-pages';
import { fillAddress } from '../utils/customSiteAddress';
import { readWhileHovering } from '../utils/hover';
import { createPromptSeed, seedLibrary } from '../utils/storage';

test.use({ extensionPath: CUSTOM_SITE_EXTENSION_PATH });

const SCREENSHOT_DIR = 'test-results/custom-site';
const ICON = '.prompt-library-icon-base';
// The page's heading, input and floating icon: the icon is 32px, too small to judge on the whole page
const ICON_AREA = { x: 0, y: 0, width: 800, height: 300 };

// The hover background and focus ring el4.7 gave the floating icon (src/content/utils/styles.ts)
// The Prompts button follows the extension's theme, like the Prompt selector it opens
const PILL = {
  light: { rest: 'rgb(241, 235, 253)', text: 'rgb(91, 33, 182)', hover: 'rgb(237, 229, 255)', accent: 'rgb(109, 40, 217)' },
  dark: { rest: 'rgb(47, 35, 80)', text: 'rgb(196, 181, 253)', hover: 'rgb(56, 41, 106)', accent: 'rgb(132, 75, 242)' },
};

/**
 * The page's input field, #notes: a textarea, or an element whose contentEditable reads
 * 'plaintext-only', not 'true' (My-Prompt-Manager-etsf), which the [role="textbox"] of the
 * default strategy finds. It keeps its spaces and line breaks as typed, as a textarea does.
 * Or no field at all, only a Send button, #send, which a Custom site's picked selector names
 * (My-Prompt-Manager-ikk3), in a form that counts the times it is sent (formSubmits).
 */
type FieldKind = 'textarea' | 'plaintext-only' | 'send-button';

const FIELD_MARKUP: Record<FieldKind, string> = {
  textarea: '<label for="notes">Message</label>\n      <textarea id="notes"></textarea>',
  'plaintext-only':
    '<span id="notes-label">Message</span>\n      <div id="notes" class="field" contenteditable="plaintext-only" role="textbox" aria-labelledby="notes-label"></div>',
  'send-button': /* html */ `<form id="compose">
        <input id="send" class="send" type="submit" value="Send" />
      </form>
      <script>
        window.__submits = 0;
        document.getElementById('compose').addEventListener('submit', (event) => {
          event.preventDefault();
          window.__submits += 1;
        });
      </script>`,
};

/** How many times the send-button page's form was sent: Enter or Space on #send sends it. */
const formSubmits = (page: Page) => page.evaluate(() => (window as unknown as { __submits: number }).__submits);

// The dark screenshots are of a dark page, with the extension's theme set to dark
const pageBody = (theme: 'light' | 'dark', field: FieldKind = 'textarea') => /* html */ `
<!DOCTYPE html>
<html lang="en" class="${theme}">
  <head>
    <meta charset="utf-8" />
    <title>Team notes</title>
    <style>
      body { font-family: sans-serif; margin: 0; padding: 32px; background: #f6f7f9; color: #1f2933; }
      .dark body { background: #16181d; color: #e4e7eb; }
      .dark textarea, .dark .field { background: #1f2329; color: #e4e7eb; border-color: #3e4c59; }
      main { max-width: 640px; }
      textarea, .field { display: block; width: 100%; box-sizing: border-box; min-height: 140px; padding: 12px; font: inherit; border: 1px solid #cbd2d9; border-radius: 8px; }
      .field { background: #fff; white-space: pre-wrap; }
      .send { padding: 8px 20px; font: inherit; color: inherit; background: #fff; border: 1px solid #cbd2d9; border-radius: 8px; }
      .dark .send { background: #1f2329; border-color: #3e4c59; }
    </style>
  </head>
  <body>
    <main>
      <h1>Team notes</h1>
      ${FIELD_MARKUP[field]}
    </main>${ENTER_COUNTER}
  </body>
</html>
`;

// Verbatim: markup, entities, quotes, indentation, trailing spaces and blank lines stay as stored
const verbatim = createPromptSeed({
  id: 'verbatim',
  title: 'Release checklist',
  content: '<b>Ship</b> & "verify" the build:\n  1. tag v2.0\n  2. run `npm test`  \n\nDone <script>alert(1)</script>',
  category: DEFAULT_CATEGORY,
  createdAt: Date.now() - 120_000,
});

const translate = createPromptSeed({
  id: 'translate',
  title: 'Translate a text',
  content: 'Translate {{text}} into {{language}}.',
  category: DEFAULT_CATEGORY,
  createdAt: Date.now() - 60_000,
});

const summarize = createPromptSeed({
  id: 'summarize',
  title: 'Summarize the thread',
  content: 'Summarize the thread so far in five bullet points.',
  category: DEFAULT_CATEGORY,
  createdAt: Date.now(),
});

const customSite: CustomSite = {
  hostname: CUSTOM_SITE_HOSTNAME,
  displayName: 'Team notes',
  enabled: true,
  dateAdded: 1_760_000_000_000,
};

const openCustomSite = async (context: BrowserContext, theme: 'light' | 'dark' = 'light', field: FieldKind = 'textarea'): Promise<Page> => {
  await context.route(`${CUSTOM_SITE_URL}**`, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.fulfill({ status: 200, contentType: 'text/html', body: pageBody(theme, field) });
    } else {
      await route.abort();
    }
  });
  const target = await context.newPage();
  await target.setViewportSize({ width: 800, height: 760 });
  await target.goto(CUSTOM_SITE_URL);
  return target;
};

const seedWithCustomSite = async (storage: ExtensionStorage, theme: 'light' | 'dark') => {
  await seedLibrary(storage, { prompts: [verbatim, translate, summarize], settings: { theme } });
  await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [customSite] } });
};

test.describe('Content script on a custom site', () => {
  test('a page added as a custom site in Settings gets the floating icon, and a chosen Prompt is inserted Verbatim', async ({
    context,
    storage,
    extensionId,
  }) => {
    await seedLibrary(storage, { prompts: [verbatim, translate, summarize] });

    // The page is open before it is a custom site: no content script yet
    const target = await openCustomSite(context);
    await expect(target.locator('#notes')).toBeVisible();
    await expect(target.locator(ICON)).toHaveCount(0);

    // Settings > AI sites > Add a custom site > Manual Configuration
    const settings = await context.newPage();
    await settings.setViewportSize({ width: 400, height: 600 });
    await settings.goto(`chrome-extension://${extensionId}/src/popup.html`);
    await settings.getByTestId('tab-settings').click();
    const section = settings.getByRole('region', { name: 'AI sites' });
    await section.getByRole('button', { name: /Add a custom site/ }).click();
    await section.getByRole('button', { name: /Manual Configuration/ }).click();
    await fillAddress(section.getByLabel('Website URL *'), CUSTOM_SITE_HOSTNAME);
    await section.getByRole('button', { name: 'Add Site', exact: true }).click();
    await expect(section.getByText(CUSTOM_SITE_HOSTNAME).first()).toBeVisible();

    const stored = await storage.get<{ promptLibrarySettings?: { customSites?: CustomSite[] } }>('promptLibrarySettings');
    expect(stored.promptLibrarySettings?.customSites?.map((site) => [site.hostname, site.enabled])).toEqual([[CUSTOM_SITE_HOSTNAME, true]]);

    // Adding it injects the content script into the open tab
    await target.bringToFront();
    const icon = target.locator(ICON);
    await expect(icon).toHaveCount(1);
    await expect(icon).toBeVisible();

    await icon.click();
    const selector = promptSelector(target);
    await expect(selector).toBeVisible();
    await selector.getByRole('option').filter({ hasText: 'Release checklist' }).click();

    await expect(selector).toHaveCount(0);
    await expect(target.locator('#notes')).toHaveValue(verbatim.content);
  });

  // My-Prompt-Manager-q9j.3: the same flow as on the seven Platforms (prompt-insertion.spec.ts)
  test('// opens the selector, the Insertion is confirmed and undone, a failure is said', async ({ context, storage }) => {
    await seedWithCustomSite(storage, 'light');
    const target = await openCustomSite(context);
    await expect(target.locator(ICON)).toHaveCount(1);

    await expectInsertionFlow(target, {
      field: target.locator('#notes'),
      prompt: summarize,
      usageCount: async () => (await storage.getPrompts()).find((prompt) => prompt.id === summarize.id)?.usageCount ?? 0,
    });
  });

  // My-Prompt-Manager-q9j: the same flow as on the seven Platforms (prompt-selector.spec.ts), with no pointer
  test('the whole flow by keyboard alone, and no Enter reaches the page', async ({ context, storage }) => {
    await seedWithCustomSite(storage, 'light');
    const target = await openCustomSite(context);
    const notes = target.locator('#notes');
    const icon = target.locator(ICON);
    await expect(icon).toHaveCount(1);

    // Tab from the top of the page: the input field, then the Prompts button, which Enter presses
    await target.keyboard.press('Tab');
    await expect(notes).toBeFocused();
    await target.keyboard.press('Tab');
    await expect(icon).toBeFocused();
    await target.keyboard.press('Enter');
    const selector = promptSelector(target);
    await expect(selector).toBeVisible();

    // The arrows change tab and move the selection
    await target.keyboard.press('ArrowRight');
    await expect(selector.getByRole('tab', { selected: true })).toHaveText('Pinned');
    await target.keyboard.press('ArrowLeft');
    await expect(selector.getByRole('tab', { selected: true })).toHaveText('All');
    await target.keyboard.press('ArrowDown');
    await expect(promptRow(target, translate.id)).toHaveAttribute('aria-selected', 'true');

    // Enter opens the Variables of the selected Prompt: typed in, Tab from one to the next, Enter inserts
    await target.keyboard.press('Enter');
    await expect(selector.getByRole('textbox', { name: 'text', exact: true })).toBeFocused();
    await target.keyboard.type('the release notes');
    await target.keyboard.press('Tab');
    await expect(selector.getByRole('textbox', { name: 'language', exact: true })).toBeFocused();
    await target.keyboard.type('French');
    await target.keyboard.press('Enter');

    // The selector has closed, the text is in the field with the focus, and the Insertion is confirmed
    await expect(selector).toBeHidden();
    await expect(notes).toHaveValue('Translate the release notes into French.');
    await expect(notes).toBeFocused();
    await expect(insertionPill(target)).toContainText('Inserted “Translate a text”');
    expect(await enterKeys(target)).toBe(0);
  });

  // My-Prompt-Manager-q9j: the same flow as on the seven Platforms (prompt-insertion.spec.ts), with no pointer
  test('by keyboard alone, with Undo reached by the Tab key', async ({ context, storage }) => {
    await seedWithCustomSite(storage, 'light');
    const target = await openCustomSite(context);
    await expect(target.locator(ICON)).toHaveCount(1);

    await expectKeyboardInsertionFlow(target, { field: target.locator('#notes'), prompt: verbatim });
  });

  for (const theme of ['light', 'dark'] as const) {
    // My-Prompt-Manager-nvr: the button must not keep Chrome's default button look (grey background,
    // bevelled border) on a page with no button styles of its own. Since My-Prompt-Manager-q9j it is the
    // Prompts button: laid over the page, where its place was chosen for a 32px button, it is its badge alone
    test(`PROOF: the Prompts button has no default button look, and keeps its hover background and focus ring (${theme})`, async ({
      context,
      storage,
    }) => {
      await seedWithCustomSite(storage, theme);
      const target = await openCustomSite(context, theme);

      const icon = target.locator(ICON);
      await expect(icon).toBeVisible();
      await expect(icon).toHaveClass(theme === 'dark' ? /dark-theme/ : /^(?!.*dark-theme)/);
      await target.mouse.move(0, 0);

      // At rest: the accent-subtle pill, no border, the badge alone
      await expect(icon).toHaveCSS('background-color', PILL[theme].rest);
      await expect(icon).toHaveCSS('color', PILL[theme].text);
      await expect(icon).toHaveCSS('border-style', 'none');
      await expect(icon).toHaveCSS('border-width', '0px');
      await expect(icon).toHaveCSS('height', '32px');
      await expect(icon).toHaveCSS('width', '32px');
      await expect(icon.locator('.prompt-library-pill-label')).toBeHidden();
      await expect(icon).toHaveAccessibleName(/^Prompts/);
      await target.screenshot({ path: `${SCREENSHOT_DIR}/icon-rest-${theme}.png`, clip: ICON_AREA, animations: 'disabled' });

      // Read under the pointer, put back on the button when a window of another test took it (see utils/hover.ts)
      await readWhileHovering(icon, () => icon.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(PILL[theme].hover);
      await expect(icon).toHaveCSS('border-style', 'none');
      await target.screenshot({ path: `${SCREENSHOT_DIR}/icon-hover-${theme}.png`, clip: ICON_AREA, animations: 'disabled' });

      // Keyboard focus, so :focus-visible draws the ring
      await target.mouse.move(0, 0);
      await target.locator('#notes').focus();
      await target.keyboard.press('Tab');
      await expect(icon).toBeFocused();
      await expect(icon).toHaveCSS('outline', `${PILL[theme].accent} solid 2px`);
      await expect(icon).toHaveCSS('background-color', PILL[theme].rest);
      await target.screenshot({ path: `${SCREENSHOT_DIR}/icon-focus-${theme}.png`, clip: ICON_AREA, animations: 'disabled' });
    });

    test(`PROOF: selector with a keyboard-selected Prompt, Variable form (${theme})`, async ({ context, storage }) => {
      await seedWithCustomSite(storage, theme);
      const target = await openCustomSite(context, theme);

      const icon = target.locator(ICON);
      await expect(icon).toBeVisible();

      await target.locator('#notes').focus();
      await target.keyboard.press('Tab');
      await expect(icon).toBeFocused();
      await target.keyboard.press('Enter');
      const selector = promptSelector(target);
      await expect(selector).toBeVisible();
      await expect(target.locator('#mpm-prompt-selector')).toHaveAttribute('data-theme', theme);
      await target.keyboard.press('ArrowDown');
      await expect(selector.getByRole('option', { selected: true })).toHaveCount(1);
      await target.screenshot({ path: `${SCREENSHOT_DIR}/selector-keyboard-${theme}.png`, animations: 'disabled' });

      await selector.getByRole('option').filter({ hasText: 'Translate a text' }).click();
      const text = selector.getByRole('textbox', { name: 'text', exact: true });
      await expect(text).toBeFocused();
      await text.fill('the release notes');
      await target.screenshot({ path: `${SCREENSHOT_DIR}/variable-form-${theme}.png`, animations: 'disabled' });

      await selector.getByRole('textbox', { name: 'language', exact: true }).fill('French');
      await selector.getByRole('textbox', { name: 'language', exact: true }).press('Enter');
      await expect(target.locator('#notes')).toHaveValue('Translate the release notes into French.');
    });
  }
});

// My-Prompt-Manager-zhye round 1: an XHTML page's <textarea> is an HTMLTextAreaElement whose tag
// name stays lowercase ('textarea'). Told apart by tag name, it took no Prompt: the Insertion
// failed, the field stayed empty, and Escape gave the keyboard to the Prompts button
test.describe('Content script on a custom site served as XHTML', () => {
  const XHTML_PAGE = /* xml */ `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head><title>Team notes</title></head>
  <body>
    <main>
      <h1>Team notes</h1>
      <textarea id="notes" style="display: block; width: 600px; height: 140px"></textarea>
    </main>
  </body>
</html>`;

  test('its <textarea> takes the keyboard back after Escape, and a Prompt Verbatim', async ({ context, storage }) => {
    await seedWithCustomSite(storage, 'light');
    await context.route(`${CUSTOM_SITE_URL}**`, async (route) => {
      if (route.request().resourceType() === 'document') {
        await route.fulfill({ status: 200, contentType: 'application/xhtml+xml', body: XHTML_PAGE });
      } else {
        await route.abort();
      }
    });
    const target = await context.newPage();
    await target.setViewportSize({ width: 800, height: 760 });
    await target.goto(CUSTOM_SITE_URL);
    const notes = target.locator('#notes');
    const icon = target.locator(ICON);
    await expect(icon).toBeVisible();
    expect(
      await notes.evaluate((field) => [field.ownerDocument.contentType, field.tagName, field instanceof HTMLTextAreaElement])
    ).toEqual(['application/xhtml+xml', 'textarea', true]);

    await icon.click();
    const selector = promptSelector(target);
    await expect(selector).toBeVisible();
    await target.keyboard.press('Escape');
    await expect(selector).toBeHidden();
    await expect(notes).toBeFocused();

    await icon.click();
    await expect(selector).toBeVisible();
    await promptRow(target, verbatim.id).click();
    await expect(selector).toBeHidden();
    await expect(insertionPill(target)).toHaveAttribute('data-kind', 'inserted');
    // toHaveValue refuses a <textarea> whose tag name is lowercase: the value is read in the page
    expect(await notes.evaluate((field) => (field as HTMLTextAreaElement).value)).toBe(verbatim.content);
  });
});

// My-Prompt-Manager-etsf: such a field took no text, while the Insertion was confirmed and its use counted
test.describe('Content script on a custom site whose input field is contenteditable="plaintext-only"', () => {
  const usesOf = (storage: ExtensionStorage, promptId: string) => async () =>
    (await storage.getPrompts()).find((prompt) => prompt.id === promptId)?.usageCount ?? 0;

  /**
   * The field's text, line for line, and the elements it holds. Chromium lays out the line breaks
   * that execCommand('insertText') puts in a contenteditable, plaintext-only included, as <div>
   * blocks, an empty line being <div><br></div> (Chromium 158): its own layout of the lines, read
   * one line per block, as the extension reads the field.
   */
  const readField = (field: Locator) =>
    field.evaluate((element) => {
      const lines = [''];
      for (const node of Array.from(element.childNodes)) {
        if (node instanceof HTMLDivElement) {
          lines.push(node.textContent ?? '');
        } else {
          lines[lines.length - 1] += node.textContent ?? '';
        }
      }
      return { text: lines.join('\n'), tags: Array.from(element.querySelectorAll('*'), (child) => child.tagName) };
    });

  test('// opens the selector, the Insertion is confirmed and undone, a failure is said', async ({ context, storage }) => {
    await seedWithCustomSite(storage, 'light');
    const target = await openCustomSite(context, 'light', 'plaintext-only');
    const notes = target.locator('#notes');
    await expect(target.locator(ICON)).toHaveCount(1);
    expect(await notes.evaluate((element) => (element as HTMLElement).contentEditable)).toBe('plaintext-only');

    await expectInsertionFlow(target, { field: notes, prompt: summarize, usageCount: usesOf(storage, summarize.id) });
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`PROOF: a Prompt chosen from the Prompts button arrives Verbatim, as text, and counts one use (${theme})`, async ({
      context,
      storage,
    }) => {
      await seedWithCustomSite(storage, theme);
      const target = await openCustomSite(context, theme, 'plaintext-only');
      const notes = target.locator('#notes');
      const icon = target.locator(ICON);
      await expect(icon).toBeVisible();

      await icon.click();
      const selector = promptSelector(target);
      await expect(selector).toBeVisible();
      await promptRow(target, verbatim.id).click();

      await expect(selector).toBeHidden();
      await expect.poll(async () => (await readField(notes)).text).toBe(verbatim.content);
      // The markup in the Prompt stays text: the field holds no element but the layout of its lines
      expect((await readField(notes)).tags.filter((tag) => tag !== 'DIV' && tag !== 'BR')).toEqual([]);
      const pill = insertionPill(target);
      await expect(pill).toHaveAttribute('data-kind', 'inserted');
      await expect(pill).toContainText(`Inserted “${verbatim.title}”`);
      await target.screenshot({ path: `${SCREENSHOT_DIR}/plaintext-only-inserted-${theme}.png`, animations: 'disabled' });
      await expect.poll(usesOf(storage, verbatim.id)).toBe(1);
    });
  }
});

// Pull request #841: what the page's own input field does with an Insertion. The browser drops the
// line breaks of an <input>, so a Prompt of several lines left one line in the field while its
// Insertion was said to have failed. A page that locked its field on focus took the Prompt, with a
// use counted. One that selects everything on focus lost the whole draft to the Prompt
test.describe('Content script on a custom site whose input field has a will of its own', () => {
  /** The custom site, its input field written as `field`, with the Prompts button in view */
  const openWithField = async (context: BrowserContext, field: string): Promise<Page> => {
    const target = await context.newPage();
    await target.setViewportSize({ width: 800, height: 760 });
    await target.route(CUSTOM_SITE_URL, async (route) => {
      await route.fulfill({ status: 200, contentType: 'text/html', body: pageBody('light').replace(FIELD_MARKUP.textarea, field) });
    });
    await target.goto(CUSTOM_SITE_URL);
    await expect(target.locator(ICON)).toBeVisible();
    return target;
  };

  const refused = [
    {
      name: 'a Prompt of several lines, in a text <input>,',
      prompt: verbatim,
      field: '<input id="notes" type="text" value="Draft: " aria-label="Message">',
    },
    {
      name: 'a Prompt in a text <input> made read-only on focus',
      prompt: summarize,
      field: '<input id="notes" type="text" value="Draft: " aria-label="Message" onfocus="this.readOnly = true">',
    },
    {
      name: 'a Prompt in a contenteditable that is no longer editable on focus',
      prompt: summarize,
      field: '<div id="notes" class="field" contenteditable="true" role="textbox" aria-label="Message" onfocus="this.contentEditable = \'false\'">Draft: </div>',
    },
  ];
  for (const { name, prompt, field } of refused) {
    test(`${name} is refused: the field keeps its text, the failure is said, and no use is counted`, async ({ context, storage }) => {
      await seedWithCustomSite(storage, 'light');
      const target = await openWithField(context, field);

      await choosePrompt(target, prompt.id);

      const pill = insertionPill(target);
      await expect(pill).toHaveAttribute('data-kind', 'failed');
      await expect(pill).toHaveText(`Couldn't insert “${prompt.title}”`);
      await expect(undoButton(target)).toHaveCount(0);
      expect(await fieldText(target.locator('#notes'))).toBe('Draft: ');
      // A failed Insertion counts no use: the report of one has landed well within this wait
      await target.waitForTimeout(400);
      expect((await storage.getPrompts()).find(({ id }) => id === prompt.id)?.usageCount ?? 0).toBe(0);
    });
  }

  const selectsAll = [
    { name: 'a <textarea>', field: '<textarea id="notes" onfocus="this.select()"></textarea>' },
    {
      name: 'a contenteditable',
      field: '<div id="notes" class="field" contenteditable="true" role="textbox" aria-label="Message" onfocus="getSelection().selectAllChildren(this)"></div>',
    },
  ];
  for (const { name, field } of selectsAll) {
    test(`a Prompt goes where the caret was in ${name} that selects everything on focus, and the draft stays`, async ({ context, storage }) => {
      await seedWithCustomSite(storage, 'light');
      const target = await openWithField(context, field);
      const notes = target.locator('#notes');
      await notes.click();
      await target.keyboard.type('Review this diff');
      for (let index = 0; index < 'this diff'.length; index++) {
        await target.keyboard.press('ArrowLeft');
      }

      await choosePrompt(target, summarize.id);

      await expect(insertionPill(target)).toHaveAttribute('data-kind', 'inserted');
      expect(await fieldText(notes)).toBe(`Review ${summarize.content}this diff`);
    });
  }
});

// My-Prompt-Manager-ikk3: the element the user picked on a Custom site can be a Send button, whose
// label took the Prompt ('SendSummarize the thread...') while the Insertion was confirmed and counted
test.describe('Content script on a custom site whose picked element is a Send button', () => {
  const sendButtonSite: CustomSite = {
    ...customSite,
    positioning: { mode: 'custom', selector: '#send', placement: 'after' },
  };

  for (const theme of ['light', 'dark'] as const) {
    test(`PROOF: a Prompt chosen from the Prompts button is refused, the failure is said, and no use is counted (${theme})`, async ({
      context,
      storage,
    }) => {
      await seedLibrary(storage, { prompts: [summarize], settings: { theme } });
      await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [sendButtonSite] } });
      const usageCount = async () => (await storage.getPrompts()).find((prompt) => prompt.id === summarize.id)?.usageCount ?? 0;
      const target = await openCustomSite(context, theme, 'send-button');
      const send = target.locator('#send');
      const icon = target.locator(ICON);
      await expect(icon).toBeVisible();

      await icon.click();
      const selector = promptSelector(target);
      await expect(selector).toBeVisible();
      await promptRow(target, summarize.id).click();

      await expect(selector).toBeHidden();
      const pill = insertionPill(target);
      await expect(pill).toHaveAttribute('data-kind', 'failed');
      await expect(pill).toHaveText(`Couldn't insert “${summarize.title}”`);
      await expect(undoButton(target)).toHaveCount(0);
      await expect(send).toHaveValue('Send');
      await target.screenshot({ path: `${SCREENSHOT_DIR}/send-button-refused-${theme}.png`, animations: 'disabled' });
      // A failed Insertion counts no use: the report of one has landed well within this wait
      await target.waitForTimeout(400);
      expect(await usageCount()).toBe(0);

      // My-Prompt-Manager-zhye: the click gave the Prompts button the keyboard, and it has it back,
      // so Enter presses it and opens the selector again; on the Send button, Enter sent the form
      await expect(icon).toBeFocused();
      await expect(send).not.toBeFocused();
      await target.keyboard.press('Enter');
      expect(await formSubmits(target)).toBe(0);
      await expect(selector).toBeVisible();
    });
  }

  // My-Prompt-Manager-zhye: the selector gave the keyboard back to the field it opened over, even
  // one that takes no Prompt. On a Send button, the next Enter or Space sent the page's form
  for (const theme of ['light', 'dark'] as const) {
    /** Tab to the Prompts button, after the Send button, and Enter on it opens the selector. */
    const openByKeyboard = async (context: BrowserContext, storage: ExtensionStorage) => {
      await seedLibrary(storage, { prompts: [summarize], settings: { theme } });
      await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [sendButtonSite] } });
      const target = await openCustomSite(context, theme, 'send-button');
      const send = target.locator('#send');
      const icon = target.locator(ICON);
      await expect(icon).toBeVisible();

      await target.keyboard.press('Tab');
      await expect(send).toBeFocused();
      await target.keyboard.press('Tab');
      await expect(icon).toBeFocused();
      await target.keyboard.press('Enter');
      const selector = promptSelector(target);
      await expect(selector).toBeVisible();
      return { target, send, icon, selector };
    };

    test(`PROOF: after a refused Insertion the keyboard is on the Prompts button, not the Send button, and Enter sends no form (${theme})`, async ({
      context,
      storage,
    }) => {
      const { target, send, icon, selector } = await openByKeyboard(context, storage);

      await expect(promptRow(target, summarize.id)).toHaveAttribute('aria-selected', 'true');
      await target.keyboard.press('Enter');
      await expect(selector).toBeHidden();
      await expect(insertionPill(target)).toHaveAttribute('data-kind', 'failed');
      await expect(send).toHaveValue('Send');

      await expect(icon).toBeFocused();
      await expect(send).not.toBeFocused();
      await target.screenshot({ path: `${SCREENSHOT_DIR}/send-button-keyboard-refused-${theme}.png`, animations: 'disabled' });
      // Enter sends no form: it presses the Prompts button, which opens the selector again
      await target.keyboard.press('Enter');
      expect(await formSubmits(target)).toBe(0);
      await expect(selector).toBeVisible();
    });

    test(`PROOF: after Escape the keyboard is on the Prompts button, not the Send button, and Enter sends no form (${theme})`, async ({
      context,
      storage,
    }) => {
      const { target, send, icon, selector } = await openByKeyboard(context, storage);

      await target.keyboard.press('Escape');
      await expect(selector).toBeHidden();

      await expect(icon).toBeFocused();
      await expect(send).not.toBeFocused();
      await target.screenshot({ path: `${SCREENSHOT_DIR}/send-button-keyboard-escape-${theme}.png`, animations: 'disabled' });
      await target.keyboard.press('Enter');
      expect(await formSubmits(target)).toBe(0);
      await expect(selector).toBeVisible();
    });
  }
});
