/**
 * E2E: only the user's own pointer picks (My-Prompt-Manager-2hxy), in the real extension, the pick started
 * from a real picker window on a Custom site, or for a Platform's icon.
 *
 * Any click that reached the page completed a pick of the element last under the pointer: one the page's
 * script made, or a key's on the control that has the focus. A mousemove the script made chose that element
 * too, before the user's click or as the answer to its press. On a Platform the element was stored at once as
 * the place of its icon.
 *
 * The user's own events, which the picker takes, are trusted: a mouse's, a pen's and a finger's, each read
 * here as Chrome sends them.
 */
import type { Page } from '@playwright/test';

import type { IconPlacementRepairs } from '../../../src/services/iconPlacementRepairs';
import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { listenForPick, openWithPicker } from '../fixtures/picker-window';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { seedLibrary } from '../utils/storage';

const SITE_URL = 'https://chat.example.com/';
const OVERLAY = '#mpm-element-picker-overlay';
const COMPOSER = { x: 200, y: 100 };
const OTHER = { x: 200, y: 300 };

/** A composer, and a button that has the focus; the clicks the page hears are counted */
const html = `<!DOCTYPE html><html><head><title>Chat</title><style>
  body { margin: 0; } #composer, #other { position: absolute; left: 100px; width: 200px; height: 60px; }
  #composer { top: 70px; background: #eee; } #other { top: 270px; }
</style></head><body><div id="composer"></div><button id="other" type="button" autofocus>Other</button><label id="label"><input type="checkbox">Web search</label><script>
  document.getElementById('other').focus();
  let clicks = 0;
  document.addEventListener('click', () => { document.body.dataset.clicks = String(++clicks); });
</script></body></html>`;

/** What the picker wrote in the page's session storage */
const log = (site: Page) => site.evaluate(() => sessionStorage.getItem('element-picker-audit'));
const pressAndRelease = async (site: Page) => {
  await site.mouse.down();
  await site.mouse.up();
};
/** The page's script moves the mouse onto the composer, where the user's pointer never was */
const moveOntoTheComposer = `document.getElementById('composer').dispatchEvent(new MouseEvent('mousemove', { clientX: ${String(COMPOSER.x)}, clientY: ${String(COMPOSER.y)}, bubbles: true }));`;

const NOT_THE_POINTERS = {
  "the page's script, by click()": (site: Page) => site.evaluate(() => { document.getElementById('other')?.click(); }),
  "the page's script, on the element highlighted, with a place and a count": (site: Page) => site.evaluate(({ x, y }) => {
    document.elementFromPoint(x, y)?.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, detail: 1, bubbles: true }));
  }, COMPOSER),
  // Chrome answers it with a click of its own on the label's control. Up to 147, that one is trusted, with no
  // count; from 148 on, it is not, with the count the script gave: never both, which the picker asks for
  "the page's script, on a label, which it keeps from the picker": async (site: Page) => {
    const [ofTheScript, ofChrome, ...more] = await site.evaluate(() => {
      const clicks: Array<{ on: string; isTrusted: boolean; detail: number }> = [];
      window.addEventListener('click', (event) => {
        clicks.push({ on: (event.target as Element).localName, isTrusted: event.isTrusted, detail: event.detail });
        if (clicks.length === 1) { event.stopImmediatePropagation(); }
      }, true);
      document.getElementById('label')?.dispatchEvent(new PointerEvent('click', { detail: 1, bubbles: true, cancelable: true }));
      return clicks;
    });
    expect(ofTheScript).toEqual({ on: 'label', isTrusted: false, detail: 1 });
    expect(ofChrome.on).toBe('input');
    expect(ofChrome.isTrusted && ofChrome.detail > 0).toBe(false);
    expect(more).toEqual([]);
  },
  Enter: (site: Page) => site.keyboard.press('Enter'),
  Space: (site: Page) => site.keyboard.press('Space'),
};

test.describe("Element picker: only the user's own pointer picks", () => {
  test.beforeEach(async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'popup' } });
    await allowSiteAccessWhenAsked(context, extensionId, [`${SITE_URL}*`]);
  });

  for (const [name, click] of Object.entries(NOT_THE_POINTERS)) {
    test(`a click made by ${name} picks nothing and logs nothing; the user's own click then picks`, async ({ context, page, background, extensionId }) => {
      const { site, form } = await openWithPicker(context, page, background, extensionId, { url: SITE_URL, html });
      const picked = await listenForPick(form);
      await site.mouse.move(COMPOSER.x, COMPOSER.y);
      await expect(site.locator('#mpm-element-info')).toContainText('#composer');
      await expect(site.locator('#other')).toBeFocused();

      await click(site);

      expect(await log(site)).toBeNull();
      await expect(site.locator(OVERLAY)).toHaveCount(1);
      await expect(form.getByRole('button', { name: 'Picking...' })).toBeVisible();

      await pressAndRelease(site);
      expect(await picked()).toBe('#composer');
      expect(await site.evaluate(() => document.body.dataset.clicks), 'the clicks that reached the page').toBeUndefined();
    });
  }

  for (const [name, script] of Object.entries({
    'before the click': `${moveOntoTheComposer}`,
    "as the answer to the user's press": `document.addEventListener('mousedown', () => { ${moveOntoTheComposer} }, { once: true });`,
  })) {
    test(`a mousemove the page's script makes ${name} chooses no element: the click picks what the user's pointer is on`, async ({ context, page, background, extensionId }) => {
      const { site, form } = await openWithPicker(context, page, background, extensionId, { url: SITE_URL, html });
      const picked = await listenForPick(form);
      await site.mouse.move(OTHER.x, OTHER.y);
      await expect(site.locator('#mpm-element-info')).toContainText('#other');

      await site.evaluate(script);
      await pressAndRelease(site);

      expect(await picked()).toBe('#other');
    });
  }

  /** What the page hears of the pointer before the picker does: the type, who points, whether it is trusted, its count */
  const heard = async (site: Page) => {
    await site.evaluate(() => {
      const events: string[] = [];
      Object.assign(window, { __heard: events });
      for (const type of ['pointerdown', 'mousemove', 'mousedown', 'click']) {
        window.addEventListener(type, (event) => {
          const { pointerType = '', detail, isTrusted } = event as PointerEvent;
          events.push([type, pointerType, isTrusted ? 'trusted' : 'not trusted', type === 'click' ? detail : ''].join(' ').trim());
        }, true);
      }
    });
    return () => site.evaluate(() => (window as unknown as { __heard: string[] }).__heard);
  };

  test("a tap of the user's finger picks the element under it, its events trusted", async ({ context, page, background, extensionId }) => {
    const { site, form } = await openWithPicker(context, page, background, extensionId, { url: SITE_URL, html });
    const events = await heard(site);
    const picked = await listenForPick(form);
    const cdp = await context.newCDPSession(site);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });

    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [COMPOSER] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    expect(await picked()).toBe('#composer');
    expect(await events()).toEqual(['pointerdown touch trusted', 'mousemove  trusted', 'mousedown  trusted', 'click touch trusted 1']);
  });

  test("a click of the user's pen picks the element under it, its events trusted", async ({ context, page, background, extensionId }) => {
    const { site, form } = await openWithPicker(context, page, background, extensionId, { url: SITE_URL, html });
    const events = await heard(site);
    const picked = await listenForPick(form);
    const cdp = await context.newCDPSession(site);

    for (const [type, button, clickCount] of [['mouseMoved', 'none', 0], ['mousePressed', 'left', 1], ['mouseReleased', 'left', 1]] as const) {
      await cdp.send('Input.dispatchMouseEvent', { type, button, clickCount, pointerType: 'pen', ...COMPOSER });
    }

    expect(await picked()).toBe('#composer');
    expect(await events()).toEqual(['mousemove  trusted', 'pointerdown pen trusted', 'mousedown  trusted', 'click pen trusted 1']);
  });

  test("on a Platform, a click of the page's script stores no place for the icon; the user's own click does", async ({ context, page, extensionId, storage }) => {
    const placed = async () => (await storage.get<{ iconPlacementRepairs?: IconPlacementRepairs }>('iconPlacementRepairs')).iconPlacementRepairs?.['claude.ai']?.override?.selector;
    await context.route('https://claude.ai/**', (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
    const site = await context.newPage();
    await site.goto('https://claude.ai/new');
    await page.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'https://claude.ai/*' });
      return chrome.runtime.sendMessage({ type: 'START_ELEMENT_PICKER', data: { tabId: tab.id, repairHostname: 'claude.ai' } });
    });
    await expect(site.locator(OVERLAY)).toHaveCount(1, { timeout: 15_000 });
    await site.mouse.move(COMPOSER.x, COMPOSER.y);
    await expect(site.locator('#mpm-element-info')).toContainText('#composer');

    await site.evaluate(() => { document.getElementById('other')?.click(); });

    await expect(site.locator(OVERLAY)).toHaveCount(1);
    expect(await placed()).toBeUndefined();

    await pressAndRelease(site);
    await expect.poll(placed).toBe('#composer');
  });
});
