/**
 * E2E: the Element picker's highlight is drawn on the element under the pointer (My-Prompt-Manager-uydl),
 * in the real extension, the pick started from a real picker window.
 *
 * The highlight is placed in an overlay fixed to the window, but its place was given in the page: on a page
 * that scrolls the window, 1000 px down put it 1000 px under the element, out of view. It also stayed where
 * it was while the page scrolled under a still pointer. A page that does not scroll, or scrolls a container
 * of its own, showed neither.
 *
 * Screenshots in test-results/picker-highlight: the page scrolled, in light and dark (the highlight draws
 * its own colors, the page's color scheme changes what is behind it).
 */
import type { BrowserContext, Page, Worker } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { openPickerWindow, pressPickElement } from '../fixtures/picker-window';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { seedLibrary } from '../utils/storage';

const SITE_URL = 'https://chat.example.com/';
const SCREENSHOT_DIR = 'test-results/picker-highlight';

/** The page's own reset, which most sites have; the highlight's size must not depend on it */
const RESET = '* { box-sizing: border-box; }';
/** Blocks 90 px high, 100 px apart, on 4000 px, each 300 px wide and 700 px from the left */
const blocks = Array.from({ length: 40 }, (_, row) => `<button type="button" class="block" style="top: ${String(row * 100)}px">Block ${String(row)}</button>`).join('');
const content = `<div style="position: relative; width: 3000px; height: 4000px">${blocks}</div>`;

/** A window 1000 px wide and 600 high shows the blocks not scrolled at x 800, and scrolled by 300 at x 540 */
const NOT_SCROLLED = { left: 0, top: 0, at: { x: 800, y: 300 } };
const SCROLLED = { left: 300, top: 1000, at: { x: 540, y: 300 } };

const PAGES = {
  'a page that scrolls the window': { css: RESET, body: content, scroller: 'html' },
  'a page that scrolls the window and sets no box-sizing': { css: '', body: content, scroller: 'html' },
  // position: fixed is then in the body, which scrolls with the page
  'a page that scrolls the window, its body transformed': { css: `${RESET} body { transform: translateZ(0); }`, body: content, scroller: 'html' },
  'a page that scrolls a container of its own': { css: `${RESET} #scroller { position: absolute; inset: 40px; overflow: auto; }`, body: `<div id="scroller">${content}</div>`, scroller: '#scroller' },
} as const;

const servedPage = ({ css, body }: { css: string; body: string }) => `<!DOCTYPE html><html><head><title>Chat</title><style>
  :root { color-scheme: light dark; } body { margin: 0; } ${css} .block { position: absolute; left: 700px; width: 300px; height: 90px; }
</style></head><body>${body}</body></html>`;

/** The page open, the picker on it, started from a picker window, whose form takes the element picked */
const openWithPicker = async (context: BrowserContext, opener: Page, background: Page | Worker, extensionId: string, served: { css: string; body: string }): Promise<{ site: Page; form: Page }> => {
  await context.route(`${SITE_URL}**`, (route) => route.fulfill({ contentType: 'text/html', body: servedPage(served) }));
  await opener.goto(`chrome-extension://${extensionId}/src/analytics.html`);
  const site = await context.newPage();
  await site.setViewportSize({ width: 1000, height: 600 });
  await site.goto(SITE_URL);
  const form = await openPickerWindow(background, opener, SITE_URL);
  await pressPickElement(form);
  await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1, { timeout: 15_000 });
  await site.bringToFront();
  return { site, form };
};

/** The block under the point, and how far each side of the highlight is from the block's */
const highlightAt = (site: Page, at: { x: number; y: number }) => site.evaluate(({ x, y }) => {
  const under = document.elementFromPoint(x, y);
  const box = document.getElementById('mpm-element-highlight');
  if (!under || !box) { throw new Error('nothing under the pointer, or no highlight'); }
  const [element, highlight] = [under.getBoundingClientRect(), box.getBoundingClientRect()];
  const off = Math.max(...(['left', 'top', 'right', 'bottom'] as const).map((side) => Math.abs(element[side] - highlight[side])));
  return { under: under.textContent, off };
}, at);

/** Moves the pointer onto a block and checks that the highlight covers it, within 1 px */
const isOnTheBlockAt = async (site: Page, at: { x: number; y: number }, message: string) => {
  await site.mouse.move(at.x, at.y);
  await expect.poll(async () => (await highlightAt(site, at)).off, { message }).toBeLessThanOrEqual(1);
  expect((await highlightAt(site, at)).under).toMatch(/^Block \d+$/);
};

const POINTER = SCROLLED.at;

test.describe("Element picker: its highlight", () => {
  test.beforeEach(async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'popup' } });
    await allowSiteAccessWhenAsked(context, extensionId, [`${SITE_URL}*`]);
  });

  test('is on the element under the pointer: a page that does not scroll', async ({ context, page, background, extensionId }) => {
    const { site } = await openWithPicker(context, page, background, extensionId, { css: `${RESET} html { overflow: hidden; }`, body: content });
    for (const at of [NOT_SCROLLED.at, { x: 720, y: 510 }, { x: 990, y: 20 }]) {
      await isOnTheBlockAt(site, at, `at ${String(at.x)}, ${String(at.y)}`);
    }
  });

  for (const [name, served] of Object.entries(PAGES)) {
    test(`is on the element under the pointer: ${name}`, async ({ context, page, background, extensionId }) => {
      const { site } = await openWithPicker(context, page, background, extensionId, served);
      const scrollTo = (left: number, top: number) => site.locator(served.scroller).evaluate((scroller, [x, y]) => { scroller.scrollTo(x, y); }, [left, top]);

      for (const { left, top, at } of [NOT_SCROLLED, SCROLLED]) {
        await site.mouse.move(5, 5);
        await scrollTo(left, top);
        await isOnTheBlockAt(site, at, `scrolled by ${String(left)}, ${String(top)}`);
      }
    });

    test(`stays on what comes under a still pointer as the page scrolls, and the click picks that: ${name}`, async ({ context, page, background, extensionId }) => {
      const { site, form } = await openWithPicker(context, page, background, extensionId, served);
      await site.locator(served.scroller).evaluate((scroller) => { scroller.scrollTo(200, 0); });
      await site.mouse.move(POINTER.x, POINTER.y);
      await expect.poll(async () => (await highlightAt(site, POINTER)).under).toMatch(/^Block/);

      // Read at each frame of the scroll, once its scroll event has run
      const frames = await site.locator(served.scroller).evaluate(async (scroller, { x, y }) => {
        const read: Array<{ under: string; off: number }> = [];
        for (let frame = 0; frame < 30; frame++) {
          scroller.scrollBy(2, 37);
          await new Promise((resolve) => { requestAnimationFrame(resolve); });
          const under = document.elementFromPoint(x, y);
          const box = document.getElementById('mpm-element-highlight');
          if (!under || !box) { continue; }
          const [element, highlight] = [under.getBoundingClientRect(), box.getBoundingClientRect()];
          read.push({
            under: under.className === 'block' ? under.textContent : 'between two',
            off: Math.max(...(['left', 'top', 'right', 'bottom'] as const).map((side) => Math.abs(element[side] - highlight[side]))),
          });
        }
        return read;
      }, POINTER);

      expect(frames).toHaveLength(30);
      expect(new Set(frames.map(({ under }) => under)).size, 'blocks that came under the pointer').toBeGreaterThan(5);
      expect(Math.max(...frames.map(({ off }) => off)), JSON.stringify(frames)).toBeLessThanOrEqual(1);

      // Pressed where the pointer is, with no move before: the element picked is the one highlighted
      const { under } = await highlightAt(site, POINTER);
      expect(under).toMatch(/^Block \d+$/);
      const picked = form.evaluate(() => new Promise<string>((resolve) => {
        chrome.runtime.onMessage.addListener((message: { type?: string; data?: { selector?: string } }) => {
          if (message.type === 'ELEMENT_PICKER_RESULT') { resolve(message.data?.selector ?? ''); }
        });
      }));
      await site.mouse.down();
      await site.mouse.up();
      await expect(site.locator(await picked)).toHaveText(under);
    });
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`on a page scrolled down and sideways, drawn (${colorScheme})`, async ({ context, page, background, extensionId }) => {
      const { site } = await openWithPicker(context, page, background, extensionId, PAGES['a page that scrolls the window']);
      await site.emulateMedia({ colorScheme });
      await site.evaluate(() => { window.scrollTo(300, 1000); });
      await site.mouse.move(POINTER.x, POINTER.y);
      await expect.poll(async () => (await highlightAt(site, POINTER)).off).toBeLessThanOrEqual(1);
      await site.screenshot({ path: `${SCREENSHOT_DIR}/scrolled-${colorScheme}.png` });
    });
  }
});
