/**
 * E2E: the Element picker picks an ordinary element whose words only hold the letters of a sensitive one
 * (My-Prompt-Manager-hx23), in the real extension: a card, a spinner, "Pin this chat"... were refused as a card
 * number or a PIN is, with a warning the user could do nothing about. The real fields still are.
 *
 * Every rule and name: src/content/modules/__tests__/element-picker-sensitive.test.ts. Screenshots in
 * test-results/picker-ordinary-elements, in light and dark.
 */
import type { Page } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { listenForPick, openWithPicker } from '../fixtures/picker-window';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { seedLibrary } from '../utils/storage';

const SITE_URL = 'https://chat.example.com/';
const SCREENSHOT_DIR = 'test-results/picker-ordinary-elements';

const ORDINARY = [
  '<div class="card">Card</div>', '<div class="spinner">Spinner</div>', '<button class="keyboard-shortcuts">Shortcuts</button>', '<button class="account-menu">Account</button>',
  '<div class="typing-indicator">Typing</div>', '<div class="input-wrapping">Wrapping</div>', '<div class="MuiCardContent-root">Content</div>', '<button accesskey="k">Search</button>',
  '<button aria-label="Pin this chat">Pin</button>',
];
const SENSITIVE = [
  '<input type="password">', '<input autocomplete="cc-number">', '<input name="cardNumber">', '<input name="cvv">', '<input name="ssn">', '<input name="api_key">', '<input name="codigo_pin">',
  '<div class="card" style="padding: 0 70px"><input autocomplete="cc-number"></div>', '<div class="card-number">4242</div>',
  // Chrome answers `form.attributes` with the field of that name, which happy-dom does not
  '<form class="card-number" style="padding: 0 70px"><input name="attributes"></form>',
];
/** Two columns of rows 50 px apart: the ordinary elements on the left, the sensitive ones on the right */
const column = (rows: string[], left: number) =>
  rows.map((row, at) => `<section style="position: absolute; left: ${String(left)}px; top: ${String(20 + at * 50)}px; width: 300px">${row}</section>`).join('');
const html = `<!DOCTYPE html><html><head><title>Chat</title><style>
  :root { color-scheme: light dark; } body { margin: 0; } section > * { box-sizing: border-box; display: block; width: 100%; height: 40px; }
</style></head><body>${column(ORDINARY, 40)}${column(SENSITIVE, 500)}</body></html>`;

/** Points at an element of a column, and tells whether the picker would refuse it: the color of its highlight */
const refusedAt = async (site: Page, left: number, row: number): Promise<boolean> => {
  const at = { x: left + 10, y: 40 + row * 50 };
  await site.mouse.move(5, 595);
  await site.mouse.move(at.x, at.y);
  const { width, color } = await site.locator('#mpm-element-highlight').evaluate((box) => ({ width: box.style.width, color: box.style.borderColor }));
  expect(width, 'the highlight is on the element').toBe('300px');
  return color === 'rgb(220, 38, 38)';
};

/** Cards the picker refuses for what they hold, or for what their other attributes say: where the page alone has no field to look at */
const PASSWORD = '<input type="password">';
/** Named as what the picker reads of an element: a form answers with them first, as `attributes` above */
const FIELDS = ['closest', 'matches', 'querySelectorAll', 'getAttributeNames', 'getAttribute', 'id', 'children', 'parentElement', 'attributes', 'getBoundingClientRect']
  .map((name) => `<input name="${name}">`).join('');
const CARDS_OF_A_FIELD = {
  "a password field of the site's own": '<div class="card row"><sl-input type="password"></sl-input></div>',
  'a password field of Material Web': '<div class="card row"><md-outlined-text-field type="password"></md-outlined-text-field></div>',
  "a payment field of the site's own": '<div class="card row"><payment-field name="card-number"></payment-field></div>',
  'a password in its own shadow root': `<div class="card row"><template shadowrootmode="open">${PASSWORD}</template></div>`,
  'a password in its own shadow root, closed': `<div class="card row"><template shadowrootmode="closed">${PASSWORD}</template></div>`,
  'a password in the shadow root of what it holds': `<div class="card row"><div><template shadowrootmode="open">${PASSWORD}</template></div></div>`,
  'a password in the closed shadow root of what it holds': `<div class="card row"><div><template shadowrootmode="closed">${PASSWORD}</template></div></div>`,
  'a security code, by its id': '<div class="card row" id="cvc"></div>',
  'a security code, by the field it labels': '<label class="card row" for="cvc"></label>',
  'a password it labels, elsewhere in the page': '<label class="card row" for="field-1"></label>',
  "a field of the site's own it labels, whose shadow root is closed": '<label class="card row" for="field-2"></label>',
  "another site's page, in an object": '<div class="card row"><object type="text/html" data="about:blank"></object></div>',
  "another site's page, embedded": '<div class="card row"><embed type="text/html" src="about:blank"></div>',
  'a security code, by one of the roles of its field': '<div class="card row"><div role="textbox combobox" aria-label="CVC"></div></div>',
  'a security code, by its label': '<div class="card row" aria-label="Security code"></div>',
  'a password, in a form with such fields': `<form class="card row">${FIELDS}<input name="localName"><input name="tagName">${PASSWORD}</form>`,
  'a password, in a form with such fields that it holds': `<div class="card row"><form>${FIELDS}${PASSWORD}</form></div>`,
};
/** And cards it picks: Chrome's own fields and players have a shadow root of the browser's, which is not one of the page */
const CARDS_OF_NONE = {
  'a chat box, a file and a list': '<div class="card row"><textarea placeholder="Ask anything"></textarea><input type="file"><select><option>Auto</option></select></div>',
  'the label of a chat box elsewhere in the page': '<label class="card row" for="field-3"></label>',
  "a video, a sound and Chrome's own disclosure": '<div class="card row"><video controls></video><audio controls></audio><details><summary>More</summary></details></div>',
  'a form with such fields': `<form class="card row">${FIELDS}</form>`,
};
const cardsPage = `<!DOCTYPE html><html><head><title>Chat</title><style>
  body { margin: 0; } .row { box-sizing: border-box; display: block; width: 300px; height: 24px; margin: 0 0 4px 40px; padding-left: 100px; overflow: hidden; }
  #labelled { position: absolute; left: 500px; top: 20px; width: 200px; }
</style></head><body>${[...Object.values(CARDS_OF_A_FIELD), ...Object.values(CARDS_OF_NONE)].join('')}
  <form id="labelled"><input id="field-1" type="password"><x-field id="field-2"></x-field><textarea id="field-3"></textarea></form>
  <script>customElements.define('x-field', class extends HTMLElement {
    static formAssociated = true;
    constructor() { super(); this.attachShadow({ mode: 'closed' }).innerHTML = '${PASSWORD}'; }
  });</script></body></html>`;

test.describe('Element picker: ordinary elements and sensitive ones', () => {
  test.beforeEach(async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'popup' } });
    await allowSiteAccessWhenAsked(context, extensionId, [`${SITE_URL}*`]);
  });

  test('the ordinary ones are highlighted to be picked, the sensitive ones refused, and a click on "Pin this chat" picks it', async ({ context, page, background, extensionId }) => {
    const { site, form } = await openWithPicker(context, page, background, extensionId, { url: SITE_URL, html });

    const refused: string[] = [];
    for (const [row, element] of ORDINARY.entries()) {
      if (await refusedAt(site, 40, row)) { refused.push(element); }
    }
    expect(refused).toEqual([]);
    const pickable: string[] = [];
    for (const [row, element] of SENSITIVE.entries()) {
      if (!await refusedAt(site, 500, row)) { pickable.push(element); }
    }
    expect(pickable).toEqual([]);

    await site.mouse.down();
    await site.mouse.up();
    await expect(site.locator('#mpm-security-warning')).toContainText('Cannot select this element');
    await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1);

    const picked = await listenForPick(form);
    await refusedAt(site, 40, 8);
    await site.mouse.down();
    await site.mouse.up();
    await expect(site.locator(await picked())).toHaveAttribute('aria-label', 'Pin this chat');
    await expect(form.getByRole('combobox', { name: 'Placement' })).toBeVisible();
  });

  test('a card is refused for a sensitive field it holds out of sight, or that its other attributes name', async ({ context, page, background, extensionId }) => {
    const { site, form } = await openWithPicker(context, page, background, extensionId, { url: SITE_URL, html: cardsPage });
    const picked: string[] = [];
    await form.exposeFunction('onPicked', (selector: string) => { picked.push(selector); });
    await form.evaluate(() => {
      chrome.runtime.onMessage.addListener((message: { type?: string; data?: { selector?: string } }) => {
        if (message.type === 'ELEMENT_PICKER_RESULT') { (window as unknown as { onPicked: (selector: string) => void }).onPicked(message.data?.selector ?? ''); }
      });
    });

    const pickable: string[] = [];
    const names = [...Object.keys(CARDS_OF_A_FIELD), ...Object.keys(CARDS_OF_NONE)];
    for (const [row, name] of names.entries()) {
      await site.mouse.move(700, 590);
      await site.mouse.move(60, 12 + row * 28);
      const { width, color } = await site.locator('#mpm-element-highlight').evaluate((box) => ({ width: box.style.width, color: box.style.borderColor }));
      expect(width, name).toBe('300px');
      if (color !== 'rgb(220, 38, 38)') { pickable.push(name); }
    }
    expect(pickable).toEqual(Object.keys(CARDS_OF_NONE));

    await site.mouse.move(60, 12);
    await site.mouse.down();
    await site.mouse.up();
    await expect(site.locator('#mpm-security-warning')).toContainText('Cannot select this element');
    expect(picked).toEqual([]);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`an ordinary card is drawn as one to pick, a card number as refused (${colorScheme})`, async ({ context, page, background, extensionId }) => {
      const { site } = await openWithPicker(context, page, background, extensionId, { url: SITE_URL, html });
      await site.emulateMedia({ colorScheme });
      for (const [name, left, row] of [['card', 40, 0], ['card-number', 500, 2]] as const) {
        expect(await refusedAt(site, left, row)).toBe(name === 'card-number');
        // The highlight glides to its element
        await expect.poll(() => site.locator('#mpm-element-highlight').evaluate((box) => box.getAnimations().length)).toBe(0);
        await site.screenshot({ path: `${SCREENSHOT_DIR}/${name}-${colorScheme}.png` });
      }
    });
  }
});
