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
 * and send-button-keyboard-escape-*.png, light and dark). It is there as the closing animation
 * starts (My-Prompt-Manager-kedx), after Close and a second click on the Prompts button too: an
 * Enter pressed at once sends no form, and a press on the selector that leaves does not take the
 * keyboard. A text field in a form, locked by the page as it takes the focus, is left the same way. When
 * the page takes the Prompts button away in the same handler, no control has the keyboard, and when it
 * gives the keyboard to its full editor, it stays there; given to its Send button, it goes to the
 * Prompts button, and Enter sends no form (My-Prompt-Manager-ofp0).
 *
 * On a page whose picked element is a password (My-Prompt-Manager-ljuc), // typed in it stays in it
 * and opens nothing. It opens the selector while the page shows that password as text, and in a
 * read-only field once it is unlocked: the / key changes nothing in it before.
 *
 * On a page whose picked element is a paragraph of the editor (My-Prompt-Manager-hlok), Chrome gives the
 * keys to the editor, not to the paragraph. No letter typed fast after a // is lost: they come back to the
 * editor when the Prompt selector does not open, and an editor the extension does not find keeps them all.
 *
 * On a page served as application/xhtml+xml, whose tag names stay lowercase, the <textarea> takes
 * the keyboard back after Escape, and a Prompt chosen from the Prompts button arrives Verbatim. What
 * is typed as the selector closes goes in the draft, at its caret, and so does a Prompt. Its <textarea>
 * and its text <input> are text fields to the selector too (My-Prompt-Manager-ofp0): Undo puts the
 * draft back, what is typed right after an Insertion follows the Prompt, and // opens the selector.
 * Its contenteditable keeps its lines through an Insertion and Undo.
 *
 * Also takes, light and dark, the custom-site screenshots el4.7 never took (test-results/custom-site/):
 * the selector with a keyboard-selected Prompt, the Variable form, the icon at rest, on hover and
 * with its focus ring.
 */

import type { BrowserContext, CDPSession, Locator, Page } from '@playwright/test';

import type { CustomSite, Prompt } from '../../../src/types';
import { DEFAULT_CATEGORY } from '../../../src/types';
import { silenceLibrary } from '../fixtures/content-script-world';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME, CUSTOM_SITE_URL } from '../fixtures/custom-site-build';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { expectInsertionFlow, expectKeyboardInsertionFlow, fieldText, insertionPill, undoButton } from '../fixtures/insertion-flow';
import { typeAtPace } from '../fixtures/keys-in-a-burst';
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

/** `field` in a form that counts the times it is sent (formSubmits) */
const inCountedForm = (field: string): string => /* html */ `<form id="compose">
        ${field}
      </form>
      <script>
        window.__submits = 0;
        document.getElementById('compose').addEventListener('submit', (event) => {
          event.preventDefault();
          window.__submits += 1;
        });
      </script>`;

const FIELD_MARKUP: Record<FieldKind, string> = {
  textarea: '<label for="notes">Message</label>\n      <textarea id="notes"></textarea>',
  'plaintext-only':
    '<span id="notes-label">Message</span>\n      <div id="notes" class="field" contenteditable="plaintext-only" role="textbox" aria-labelledby="notes-label"></div>',
  'send-button': inCountedForm('<input id="send" class="send" type="submit" value="Send" />'),
};

/** How many times the page's form was sent (inCountedForm): Enter or Space on #send sends it, and Enter in a text <input>. */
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

/** Waits for the opening animation of the selector to end: a point measured before is not where its parts are */
const selectorAtRest = (page: Page) => promptSelector(page).evaluate(async (element) => {
  await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined)));
});

const centerOf = async (locator: Locator): Promise<{ x: number; y: number }> => {
  const box = await locator.boundingBox();
  if (!box) { throw new Error('nothing to press: the element is not laid out'); }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// Inputs sent over CDP one behind the other, with no wait for the page, as in selector-closing.spec.ts:
// a locator's click() waits first, and what is typed after it can come before it or after the animation
const pressAt = (cdp: CDPSession, point: { x: number; y: number }): Promise<unknown>[] =>
  (['mousePressed', 'mouseReleased'] as const).map((type) => cdp.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 }));
const KEYS = { Escape: { windowsVirtualKeyCode: 27 }, Enter: { windowsVirtualKeyCode: 13, text: '\r' } } as const;
const pressKey = (cdp: CDPSession, key: keyof typeof KEYS): Promise<unknown>[] =>
  (['keyDown', 'keyUp'] as const).map((type) => cdp.send('Input.dispatchKeyEvent', { type, key, code: key, ...KEYS[key] }));

const seedWithCustomSite = async (storage: ExtensionStorage, theme: 'light' | 'dark', more: Prompt[] = []) => {
  await seedLibrary(storage, { prompts: [verbatim, translate, summarize, ...more], settings: { theme } });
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
      // One property at a time: the order of the computed `outline` changes from one Chromium to the next
      await expect(icon).toHaveCSS('outline-color', PILL[theme].accent);
      await expect(icon).toHaveCSS('outline-style', 'solid');
      await expect(icon).toHaveCSS('outline-width', '2px');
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
  const FIELD_STYLE = 'style="display: block; width: 600px; height: 140px"';
  const TEXTAREA = `<textarea id="notes" ${FIELD_STYLE}></textarea>`;
  const xhtmlPage = (field: string) => /* xml */ `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head><title>Team notes</title></head>
  <body>
    <main>
      <h1>Team notes</h1>
      ${field}
    </main>
  </body>
</html>`;

  // Several lines with no spaces around them, which a contenteditable collapses on display
  const release = createPromptSeed({
    id: 'release',
    title: 'Release notes',
    content: 'Write the release notes:\n<b>Added</b>\nFixed',
    category: DEFAULT_CATEGORY,
  });

  /** The page, with its Prompts button in view */
  const openXhtmlPage = async (context: BrowserContext, storage: ExtensionStorage, markup = TEXTAREA) => {
    await seedWithCustomSite(storage, 'light', [release]);
    await context.route(`${CUSTOM_SITE_URL}**`, async (route) => {
      if (route.request().resourceType() === 'document') {
        await route.fulfill({ status: 200, contentType: 'application/xhtml+xml', body: xhtmlPage(markup) });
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
    const tag = markup.slice(1, markup.indexOf(' '));
    expect(await notes.evaluate((field) => [field.ownerDocument.contentType, field.tagName])).toEqual(['application/xhtml+xml', tag]);
    return { target, notes, icon, selector: promptSelector(target) };
  };

  // toHaveValue refuses a <textarea> whose tag name is lowercase: the value is read in the page
  const textOf = (notes: Locator) => notes.evaluate((field) => (field as HTMLTextAreaElement | HTMLInputElement).value);

  test('its <textarea> takes the keyboard back after Escape, and a Prompt Verbatim', async ({ context, storage }) => {
    const { target, notes, icon, selector } = await openXhtmlPage(context, storage);

    await icon.click();
    await expect(selector).toBeVisible();
    await target.keyboard.press('Escape');
    await expect(selector).toBeHidden();
    await expect(notes).toBeFocused();

    await icon.click();
    await expect(selector).toBeVisible();
    await promptRow(target, verbatim.id).click();
    await expect(selector).toBeHidden();
    await expect(insertionPill(target)).toHaveAttribute('data-kind', 'inserted');
    expect(await textOf(notes)).toBe(verbatim.content);
  });

  /** A draft typed in the field, with the caret after its first word: 'Review| this diff' */
  const typeDraft = async (target: Page, notes: Locator) => {
    await notes.click();
    await target.keyboard.type('Review this diff');
    for (let index = 0; index < ' this diff'.length; index++) {
      await target.keyboard.press('ArrowLeft');
    }
  };

  // Whatever the page does as its field takes the focus: one that selects everything had its whole
  // draft replaced by the Prompt (My-Prompt-Manager-ofp0)
  for (const { page, onFocus } of [
    { page: 'a page that leaves its field alone', onFocus: '' },
    { page: 'a page that selects everything on focus', onFocus: 'this.select()' },
    { page: 'a page that moves the caret to the start on focus', onFocus: 'this.setSelectionRange(0, 0)' },
  ]) {
    test(`${page}: a Prompt goes where the caret was in the draft, and Undo puts the draft back`, async ({ context, storage }) => {
      const { target, notes, icon, selector } = await openXhtmlPage(context, storage, `<textarea id="notes" ${FIELD_STYLE} onfocus="${onFocus}"></textarea>`);
      await typeDraft(target, notes);

      await icon.click();
      await expect(selector).toBeVisible();
      await promptRow(target, summarize.id).click();
      await expect(insertionPill(target)).toHaveAttribute('data-kind', 'inserted');
      expect(await textOf(notes)).toBe(`Review${summarize.content} this diff`);
      await expect(notes).toBeFocused();

      await undoButton(target).click();
      await expect.poll(() => textOf(notes)).toBe('Review this diff');
      await expect(notes).toBeFocused();
    });
  }

  // My-Prompt-Manager-ofp0: the field was read as an editable element, by its tag name, which holds
  // no text of its own: Undo emptied the draft, the caret was put in the page's text and not in the
  // field, so what was typed next went nowhere, and a // was not seen
  for (const { name, markup, draft } of [
    { name: '<textarea>', markup: TEXTAREA, draft: 'Hello draft\nsecond line' },
    { name: 'text <input>', markup: '<input id="notes" type="text" style="display: block; width: 600px" />', draft: 'Hello draft' },
  ]) {
    test(`Undo puts back the draft its ${name} held, and what is typed next follows it`, async ({ context, storage }) => {
      const { target, notes, icon } = await openXhtmlPage(context, storage, markup);
      await notes.click();
      await target.keyboard.type(draft);

      await icon.click();
      await promptRow(target, summarize.id).click();
      await expect(insertionPill(target)).toHaveAttribute('data-kind', 'inserted');
      expect(await textOf(notes)).toBe(`${draft}${summarize.content}`);
      await undoButton(target).click();

      await expect.poll(() => textOf(notes)).toBe(draft);
      await expect(notes).toBeFocused();
      await target.keyboard.type('!');
      expect(await textOf(notes)).toBe(`${draft}!`);
    });

    test(`text typed right after an Insertion in its ${name} follows the Prompt`, async ({ context, storage }) => {
      const { target, notes, icon } = await openXhtmlPage(context, storage, markup);
      await typeDraft(target, notes);

      await icon.click();
      await promptRow(target, summarize.id).click();
      await expect(insertionPill(target)).toHaveAttribute('data-kind', 'inserted');
      await target.keyboard.type(' Thanks.');

      expect(await textOf(notes)).toBe(`Review${summarize.content} Thanks. this diff`);
    });

    test(`// typed in its ${name} opens the selector, and typed again as it closes`, async ({ context, storage }) => {
      const { target, notes, selector } = await openXhtmlPage(context, storage, markup);
      await notes.click();
      await target.keyboard.type('My draft //');
      await expect(selector).toBeVisible();
      expect(await textOf(notes)).toBe('My draft ');

      await Promise.all([target.keyboard.press('Escape'), target.keyboard.type('//')]);
      await target.waitForTimeout(500);
      await expect(selector).toHaveAttribute('data-closing', 'false');
      expect(await textOf(notes)).toBe('My draft ');

      await promptRow(target, summarize.id).click();
      await expect(insertionPill(target)).toHaveAttribute('data-kind', 'inserted');
      expect(await textOf(notes)).toBe(`My draft ${summarize.content}`);
    });
  }

  // Its lines are <div> and <br> elements, whose tag names are lowercase too: read as one line, the
  // draft lost its line break, and the Prompt was written while its Insertion was said to have failed
  test('its contenteditable takes a Prompt of several lines after a draft of two, Undo puts the draft back, and // opens the selector', async ({
    context,
    storage,
  }) => {
    const { target, notes, icon, selector } = await openXhtmlPage(context, storage, `<div id="notes" contenteditable="true" role="textbox" ${FIELD_STYLE}></div>`);
    const lines = () => notes.evaluate((field) => (field as HTMLElement).innerText);
    await notes.click();
    await target.keyboard.type('Hello draft\nsecond line');
    expect(await lines()).toBe('Hello draft\nsecond line');

    await icon.click();
    await promptRow(target, release.id).click();
    await expect(insertionPill(target)).toHaveAttribute('data-kind', 'inserted');
    expect(await lines()).toBe(`Hello draft\nsecond line${release.content}`);

    await undoButton(target).click();
    await expect.poll(lines).toBe('Hello draft\nsecond line');
    await expect(notes).toBeFocused();
    await target.keyboard.type(' //');
    await expect(selector).toBeVisible();
  });

  // My-Prompt-Manager-kedx: the field has the keyboard back as the closing animation starts
  test('text typed as the selector closes goes in the draft, at its caret', async ({ context, storage }) => {
    const { target, notes, icon, selector } = await openXhtmlPage(context, storage);
    await typeDraft(target, notes);

    const cdp = await context.newCDPSession(target);
    let typed = 'Review';
    for (const [text, closedBy] of [
      [' and', 'Escape'],
      [' then', selector.getByRole('button', { name: 'Close' })],
      [' run', icon],
    ] as const) {
      await icon.click();
      await expect(selector).toHaveAttribute('data-closing', 'false');
      await selectorAtRest(target);
      const point = closedBy === 'Escape' ? null : await centerOf(closedBy);
      await Promise.all([...(point ? pressAt(cdp, point) : pressKey(cdp, 'Escape')), target.keyboard.type(text)]);
      typed += text;
      await expect.poll(() => textOf(notes)).toBe(`${typed} this diff`);
      await expect(selector).toBeHidden();
      await expect(notes).toBeFocused();
    }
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

  // The page locks the field as the Prompt selector gives it the keyboard back (My-Prompt-Manager-zhye):
  // read-only, a text <input> takes no typing, and Enter in it still sends its form
  const lockedOnFocus = [
    {
      name: 'a text <input>',
      field: '<input id="notes" type="text" value="Draft: " aria-label="Message" onfocus="this.readOnly = true">',
    },
    {
      name: 'a contenteditable',
      field: '<div id="notes" class="field" contenteditable="true" role="textbox" aria-label="Message" onfocus="this.contentEditable = \'false\'">Draft: </div>',
    },
  ];
  for (const { name, field } of lockedOnFocus) {
    test(`${name} locked on focus, in a form: after a refused Insertion and after Escape the keyboard is on the Prompts button, and Enter sends no form`, async ({
      context,
      storage,
    }) => {
      await seedWithCustomSite(storage, 'light');
      for (const leave of ['refused Insertion', 'Escape'] as const) {
        // A page of its own each time: the field stays locked once it has had the focus
        const target = await openWithField(context, inCountedForm(field));
        const icon = target.locator(ICON);
        const selector = promptSelector(target);
        const locked = () => target.locator('#notes').evaluate((element) => (element instanceof HTMLInputElement ? element.readOnly : !(element as HTMLElement).isContentEditable));
        expect(await locked(), leave).toBe(false);

        await icon.click();
        await expect(selector).toBeVisible();
        if (leave === 'Escape') {
          await target.keyboard.press('Escape');
        } else {
          await promptRow(target, summarize.id).click();
          await expect(insertionPill(target)).toHaveAttribute('data-kind', 'failed');
        }
        await expect(selector).toBeHidden();

        expect(await locked(), leave).toBe(true);
        await expect(icon, leave).toBeFocused();
        await target.keyboard.press('Enter');
        await expect(selector).toBeVisible();
        expect(await formSubmits(target), leave).toBe(0);
        expect(await fieldText(target.locator('#notes'))).toBe('Draft: ');
        await target.close();
      }
    });
  }

  // The page's handler does more than lock its field, in a form Enter would send
  // (My-Prompt-Manager-ofp0, from the review of zhye): it leaves no control to give the keyboard to,
  // or gives it itself to its full editor, or to its Send button, which Enter would press
  const lockedAndMore = [
    {
      name: 'which takes the Prompts button away: no control has the keyboard',
      onFocus: `document.querySelectorAll('${ICON}').forEach((icon) => { icon.remove(); })`,
      focused: null,
    },
    {
      name: 'which gives the keyboard to its full editor: it stays there',
      onFocus: `document.getElementById('full').focus()`,
      focused: 'full',
    },
    {
      name: 'which gives the keyboard to its <input type="submit">: the Prompts button has it',
      onFocus: `document.getElementById('submit').focus()`,
      focused: 'Prompts button',
    },
    {
      name: 'which gives the keyboard to its Send, a <button type="button">: the Prompts button has it',
      onFocus: `document.getElementById('button').focus()`,
      focused: 'Prompts button',
    },
  ];
  for (const { name, onFocus, focused } of lockedAndMore) {
    test(`a text <input> locked on focus by a page ${name}, after a refused Insertion and after Escape`, async ({ context, storage }) => {
      await seedWithCustomSite(storage, 'light');
      for (const leave of ['refused Insertion', 'Escape'] as const) {
        const field = `<input id="notes" type="text" value="Draft: " aria-label="Message" onfocus="this.readOnly = true; ${onFocus}">
          <div id="full" contenteditable="true" aria-label="Full editor"></div>
          <input id="submit" type="submit" value="Send">
          <button id="button" type="button" onclick="this.form.requestSubmit()">Send</button>`;
        const target = await openWithField(context, inCountedForm(field));
        const selector = promptSelector(target);

        await target.locator(ICON).click();
        await expect(selector).toBeVisible();
        if (leave === 'Escape') {
          await target.keyboard.press('Escape');
        } else {
          await promptRow(target, summarize.id).click();
          await expect(insertionPill(target)).toHaveAttribute('data-kind', 'failed');
        }
        await expect(selector).toBeHidden();

        expect(await target.locator('#notes').evaluate((input) => (input as HTMLInputElement).readOnly), leave).toBe(true);
        const holder = await target.evaluate((icon) => {
          const active = document.activeElement;
          return active === document.body ? null : active?.matches(icon) ? 'Prompts button' : active?.id;
        }, ICON);
        expect(holder, leave).toBe(focused);
        await target.keyboard.press('Enter');
        expect(await formSubmits(target), leave).toBe(0);
        expect(await fieldText(target.locator('#notes')), leave).toBe('Draft: ');
        await target.close();
      }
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

// My-Prompt-Manager-ljuc: // opened the selector from a password, took the two characters out of it,
// and only then was the Insertion refused
test.describe('Content script on a custom site whose picked element takes no Prompt', () => {
  const pickedSite: CustomSite = {
    ...customSite,
    positioning: { mode: 'custom', selector: '#notes', placement: 'after' },
  };
  const openPicked = async (context: BrowserContext, storage: ExtensionStorage, field: string) => {
    await seedLibrary(storage, { prompts: [summarize], settings: { theme: 'light' } });
    await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [pickedSite] } });
    const target = await openWithField(context, field);
    return { target, notes: target.locator('#notes'), selector: promptSelector(target) };
  };
  /** Types `text` in the field, and gives the selector the time it takes to open after a // */
  const typeIn = async (target: Page, field: Locator, text: string) => {
    await field.click();
    await target.keyboard.type(text);
    await target.waitForTimeout(500);
  };

  test('// typed in a password stays in it, and opens the selector while the page shows the password as text', async ({ context, storage }) => {
    const { target, notes, selector } = await openPicked(context, storage, '<input id="notes" type="password" aria-label="Password">');

    await typeIn(target, notes, '//');
    await expect(selector).toBeHidden();
    expect(await fieldText(notes)).toBe('//');
    await expect(notes).toBeFocused();
    await typeIn(target, notes, 'a //');
    await expect(selector).toBeHidden();
    expect(await fieldText(notes)).toBe('//a //');

    // What a "Show password" button does, then does again
    await notes.evaluate((input) => { (input as HTMLInputElement).type = 'text'; });
    await notes.fill('');
    await target.keyboard.type('//');
    await expect(selector).toBeVisible();
    expect(await fieldText(notes)).toBe('');
    await target.keyboard.press('Escape');
    await expect(selector).toBeHidden();
    await notes.evaluate((input) => { (input as HTMLInputElement).type = 'password'; });
    await typeIn(target, notes, '//');
    await expect(selector).toBeHidden();
    expect(await fieldText(notes)).toBe('//');
  });

  for (const { name, field } of [
    { name: 'a read-only <textarea>', field: '<textarea id="notes" readonly>Draft //</textarea>' },
    { name: 'a read-only text <input>', field: '<input id="notes" type="text" value="Draft //" aria-label="Message" readonly>' },
  ]) {
    test(`the / key in ${name} that ends with a // changes nothing, and // opens the selector once the field is unlocked`, async ({ context, storage }) => {
      const { target, notes, selector } = await openPicked(context, storage, field);
      await notes.evaluate((element) => {
        const control = element as HTMLTextAreaElement | HTMLInputElement;
        control.focus();
        control.setSelectionRange(control.value.length, control.value.length);
      });

      await target.keyboard.press('/');
      await target.waitForTimeout(500);
      await expect(selector).toBeHidden();
      expect(await fieldText(notes)).toBe('Draft //');

      await notes.evaluate((element) => { element.removeAttribute('readonly'); });
      await notes.fill('Draft ');
      await target.keyboard.type('//');
      await expect(selector).toBeVisible();
      expect(await fieldText(notes)).toBe('Draft ');
    });
  }

  for (const { name, tag, meanwhile } of [
    { name: 'an editor the extension finds: they wait for the focus', tag: 'div', meanwhile: 'Hi ' },
    { name: 'an editor it does not find: they are typed as they come', tag: 'section', meanwhile: 'Hi //su' },
  ]) {
    test(`letters typed fast after a // are not lost when the picked element is a paragraph of ${name}`, async ({ context, storage, extensionId }) => {
      const { target, notes, selector } = await openPicked(
        context, storage, `<button id="away" type="button">Away</button><${tag} class="field" contenteditable="true"><p id="notes">Hi</p></${tag}>`,
      );
      const editor = target.locator('.field');
      const text = async () => (await fieldText(editor)).replace(/\u00a0/g, ' ').trimEnd();
      await silenceLibrary(target, extensionId);
      await notes.click();
      await target.keyboard.press('End');
      await typeAtPace(await context.newCDPSession(target), ' //su', 30);
      await target.locator('#away').focus();
      // The time an opening has, and more
      await target.waitForTimeout(1500);
      await expect(selector).toBeHidden();
      expect(await text()).toBe(meanwhile.trimEnd());
      await expect(target.locator('#away')).toBeFocused();

      await editor.focus();
      await target.keyboard.type('m');
      expect(await text()).toBe(`${meanwhile.replace('su', '')}sum`);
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

  /** The page, with the selector opened by a click on the Prompts button */
  const openByClick = async (context: BrowserContext, storage: ExtensionStorage) => {
    await seedLibrary(storage, { prompts: [summarize], settings: { theme: 'light' } });
    await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [sendButtonSite] } });
    const target = await openCustomSite(context, 'light', 'send-button');
    const icon = target.locator(ICON);
    const selector = promptSelector(target);
    // Counts the times the Prompts button says the selector has opened (openings)
    await expect(icon).toBeVisible();
    await icon.evaluate((button) => {
      Object.assign(window, { __openings: 0 });
      new MutationObserver((changes) => {
        for (const { oldValue } of changes) {
          if (button.getAttribute('aria-expanded') === 'true' && oldValue !== 'true') { (window as unknown as { __openings: number }).__openings += 1; }
        }
      }).observe(button, { attributeFilter: ['aria-expanded'], attributeOldValue: true });
    });
    await icon.click();
    await expect(selector).toBeVisible();
    return { target, icon, selector };
  };
  const openings = (page: Page) => page.evaluate(() => (window as unknown as { __openings: number }).__openings);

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

  // My-Prompt-Manager-kedx: the focus goes back as the closing animation starts, 180 ms before the
  // selector has gone. Each way to close and the Enter after it are sent together
  test('PROOF: closed by Escape, by Close or by a second click on the Prompts button, an Enter pressed at once presses the Prompts button and sends no form', async ({
    context,
    storage,
  }) => {
    const { target, icon, selector } = await openByClick(context, storage);

    const cdp = await context.newCDPSession(target);
    for (const [closing, pressed] of [
      ['Escape', null],
      ['Close', selector.getByRole('button', { name: 'Close' })],
      ['second click', icon],
    ] as const) {
      await selectorAtRest(target);
      const point = pressed && (await centerOf(pressed));
      const opened = await openings(target);
      await Promise.all([...(point ? pressAt(cdp, point) : pressKey(cdp, 'Escape')), ...pressKey(cdp, 'Enter')]);

      // The Enter was not lost in the search field that leaves: it opened the selector again
      await expect.poll(() => openings(target), closing).toBe(opened + 1);
      await expect(selector, closing).toHaveAttribute('data-closing', 'false');
      expect(await formSubmits(target), closing).toBe(0);
    }

    await target.keyboard.press('Escape');
    await expect(selector).toBeHidden();
    await expect(icon).toBeFocused();
  });

  test('PROOF: a press on the selector that leaves does not take the keyboard from the Prompts button', async ({ context, storage }) => {
    const { target, icon, selector } = await openByClick(context, storage);
    const cdp = await context.newCDPSession(target);
    await target.evaluate(() => {
      const noted: string[] = [];
      Object.assign(window, { notedPresses: noted });
      window.addEventListener('mousedown', (event) => {
        const host = event.target instanceof Element && event.target.id === 'mpm-prompt-selector' ? event.target : null;
        noted.push(host?.shadowRoot?.querySelector('[role="dialog"]')?.getAttribute('data-closing') === 'true' ? 'leaving selector' : 'elsewhere');
      }, true);
    });

    for (const [part, locator] of [
      ['title', selector.getByRole('heading', { name: 'Insert a prompt' })],
      ['row', promptRow(target, summarize.id)],
      ['close button', selector.getByRole('button', { name: 'Close' })],
    ] as const) {
      await selectorAtRest(target);
      const point = await centerOf(locator);
      await target.evaluate(() => { (window as unknown as { notedPresses: string[] }).notedPresses.length = 0; });

      await Promise.all([...pressKey(cdp, 'Escape'), ...pressAt(cdp, point)]);
      await expect(selector).toBeHidden();
      expect(await target.evaluate(() => (window as unknown as { notedPresses: string[] }).notedPresses), part).toEqual(['leaving selector']);
      await expect(icon, part).toBeFocused();
      await expect(insertionPill(target)).toHaveCount(0);
      expect(await formSubmits(target)).toBe(0);

      await target.keyboard.press('Enter');
      await expect(selector).toBeVisible();
    }
  });
});
