/**
 * E2E: the CSS selector of a pick parses in Chrome and finds the element picked (My-Prompt-Manager-y3v6),
 * on the built extension, from Pick Element in a real picker window to the element its form receives.
 *
 * An id was escaped but for a first digit or a space, a `data-` attribute's name and a tag not at all:
 * `#1abc` or `o:p > div` finds nothing, and the content script had no fallback for its fingerprint. The id
 * that starts with a digit, the UUID and the text are left out of a pick since My-Prompt-Manager-je37.
 */
import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { listenForPick, openPickerWindow, pressPickElement } from '../fixtures/picker-window';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { seedLibrary } from '../utils/storage';

const SITE_URL = 'https://chat.example.com/';
const UUID = ['9b1deb4d', '3b7d', '4bad', '9bdd', '2b0d7b3dcb6d'].join('-');

/**
 * A form whose fields have the names of what the picker reads of it. Not `getAttribute`, with which a click on
 * the form is lost, in its fingerprint; nor the two that Playwright calls too: picker-highlight.spec.ts has them
 */
const formOfFields = (attributes = '') => `<form style="height: 40px" ${attributes}>${[
  'id', 'parentElement', 'parentElement', 'children', 'tagName', 'localName', 'className', 'classList', 'attributes', 'textContent', 'isConnected',
  'getAttributeNames', 'matches', 'closest', 'querySelectorAll',
].map((field) => `<input type="hidden" name="${field}">`).join('')}</form>`;

/** Each picks the element of `picked`; `selector` is the one the form receives, whole */
const ROWS = [
  { name: 'an id that starts with a digit', html: '<textarea></textarea><textarea id="1abc"></textarea>', picked: '[id^="1"]', selector: 'textarea:nth-of-type(2)' },
  { name: 'a UUID id', html: `<textarea></textarea><textarea id="${UUID}"></textarea>`, picked: '[id^="9"]', selector: 'textarea:nth-of-type(2)' },
  { name: 'an id with spaces', html: '<textarea></textarea><textarea id="ask the bot"></textarea>', picked: '[id^="ask"]', selector: 'textarea:nth-of-type(2)' },
  { name: 'a switch whose name holds a colon', html: '<textarea data-on:send="true"></textarea><textarea></textarea>', picked: 'textarea >> nth=0', selector: 'textarea[data-on\\:send="true"]' },
  { name: 'an ancestor whose tag holds a colon', html: '<p><button>Attach</button></p><o:p><button>Send</button></o:p>', picked: 'text=Send', selector: 'o\\:p > button' },
  { name: 'a tag that holds a colon at each level of a path that goes past five', html: ['Attach', 'Send'].map((label) => `${'<o:p>'.repeat(5)}<button>${label}</button>${'</o:p>'.repeat(5)}`).join(''), picked: 'text=Send', selector: 'o\\:p:nth-of-type(2) > o\\:p > o\\:p > o\\:p > o\\:p > button' },
  { name: 'what is in a form whose fields are named as what the DOM answers of it', html: ['Attach', 'Send'].map((label) => `<form>${['id', 'parentElement', 'children', 'tagName', 'localName', 'classList', 'attributes', 'getAttribute'].map((field) => `<input name="${field}">`).join('')}<p>${label}</p></form>`).join(''), picked: 'text=Send', selector: 'form:nth-of-type(2) > p' },
  { name: 'what is in a form with an id, and a field named "id"', html: '<form id="composer"><input name="id"><p>Send</p></form>', picked: 'text=Send', selector: '#composer > p' },
  { name: 'a form whose fields are named as what the DOM answers of it', html: formOfFields().repeat(2), picked: 'form >> nth=1', selector: 'form:nth-of-type(2)' },
  { name: 'such a form, by its test id', html: formOfFields() + formOfFields('data-testid="composer"'), picked: 'form >> nth=1', selector: 'form[data-testid="composer"]' },
  { name: 'a form with a field named "classList", by its class', html: '<form class="composer" style="height: 40px"><input type="hidden" name="classList"></form><form></form>', picked: '.composer', selector: 'form.composer' },
];

test.describe('Element picker: the selector of a pick finds its element', () => {
  test.beforeEach(async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'popup' } });
    await allowSiteAccessWhenAsked(context, extensionId, [`${SITE_URL}*`]);
  });

  for (const { name, html, picked, selector } of ROWS) {
    test(name, async ({ context, page, background, extensionId }) => {
      await context.route(`${SITE_URL}**`, (route) => route.fulfill({ contentType: 'text/html', body: `<!DOCTYPE html><html><head><title>Chat</title></head><body>${html}</body></html>` }));
      await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
      const site = await context.newPage();
      await site.goto(SITE_URL);
      const form = await openPickerWindow(background, page, SITE_URL);
      const pick = await listenForPick(form);
      await pressPickElement(form);
      await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1, { timeout: 15_000 });
      const element = site.locator(picked);
      await site.bringToFront();
      // By its place: Playwright's own click climbs by `parentElement`, and never ends in a form with a field of that name
      const box = await element.boundingBox();
      if (!box) { throw new Error(`${picked} is not shown`); }
      const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
      await site.mouse.move(...at);
      await expect(site.locator('#mpm-element-info')).toContainText('Selector:');
      // As a field reads, where the form's id should be
      await expect(site.locator('#mpm-element-info')).not.toContainText('[object');
      await site.mouse.click(...at);

      const css = await pick();
      expect(await element.evaluate((clicked, query) => {
        const found = document.querySelectorAll(query);
        return found.length === 1 && found[0] === clicked;
      }, css), css).toBe(true);
      expect(css).toBe(selector);
    });
  }
});
