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
import { openWithPicker, pickReceived } from '../fixtures/picker-window';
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

    const picked = pickReceived(form);
    await refusedAt(site, 40, 8);
    await site.mouse.down();
    await site.mouse.up();
    await expect(site.locator(await picked)).toHaveAttribute('aria-label', 'Pin this chat');
    await expect(form.getByRole('combobox', { name: 'Placement' })).toBeVisible();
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
