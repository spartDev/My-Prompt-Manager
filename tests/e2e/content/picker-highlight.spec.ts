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
 *
 * A container that scrolls inside a shadow root tells the page nothing: the highlight stays, and the user's
 * click moves it to what is under the pointer rather than pick what has scrolled away. What the page changes
 * as the mouse is pressed, a menu it opens say, is no such change: the element highlighted is picked.
 */
import type { BrowserContext, Page, Worker } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { listenForPick, openWithPicker as openPageWithPicker } from '../fixtures/picker-window';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { edgeAsDrawn } from '../utils/forcedColors';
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

/** The page, or its body, in pixels of its own: the overlay in the body, and the highlight in it, are too */
const SCALED = {
  'a body with a zoom': 'body { zoom: 1.25; }',
  'a page with a zoom': 'html { zoom: 1.25; }',
  'a body with a scale': 'body { transform: scale(0.8); transform-origin: 0 0; }',
  'a page with a scale': 'html { transform: scale(0.8); transform-origin: 0 0; }',
  'a body scaled sideways only': 'body { transform: scaleX(0.8); transform-origin: 0 0; }',
  // What is as high as the body then has no height to read the scale from, or one that offsetHeight rounds
  'a body of no height with a scale': 'body { height: 0; transform: scale(0.8); transform-origin: 0 0; }',
  'a low body with a scale': 'body { height: 20.4px; transform: scale(0.8); transform-origin: 0 0; }',
};

/** What a site gives its divs, as the overlay and the highlight are, that would hide, cut or move the highlight */
const PAGE_DIVS = [
  'div { overflow: hidden; }',
  'body > div { contain: content; }',
  'div { clip-path: inset(0); }',
  'div { mask: linear-gradient(#000, #000); }',
  // In per cent of the overlay
  'div { max-width: 100%; max-height: 100%; }',
  'div { width: 100% !important; }',
  // offsetWidth, which the scale is read from, rounds it
  'div { min-width: 100.4px; }',
];

/** The blocks scroll in a shadow root of the site's own element, which holds them */
const IN_A_SHADOW_ROOT = { css: RESET, body: `<block-list><template shadowrootmode="open"><div style="position: absolute; inset: 40px; overflow: auto"><slot></slot></div></template>${content}</block-list>` };

/**
 * A button, highlighted, whose page puts something else under the pointer as the mouse is pressed: each as
 * a common library does it
 */
const PLUS = '#plus { position: absolute; left: 300px; top: 200px; width: 60px; height: 40px; }';
const onPress = (event: 'pointerdown' | 'mousedown', change: string) => `<script>{
  const plus = document.getElementById('plus');
  plus.addEventListener('${event}', () => { ${change} });
}</script>`;
/** A button, and a form whose fields have the names of what the picker reads of it at a press */
const PRESSED = {
  button: '<button id="plus">+</button>',
  'form with fields named as what the DOM answers of it': `<form id="plus">${['isConnected', 'checkVisibility', 'getBoundingClientRect', 'localName'].map((name) => `<input type="hidden" name="${name}">`).join('')}</form>`,
};
const covering = "const cover = document.createElement('div'); cover.style.cssText = 'position: absolute; inset: 0'";
const LIST = '#list { position: fixed; left: 200px; top: 100px; width: 300px; height: 300px; overflow: auto; background: #eee; } #list div { height: 40px; }';
const openList = "const list = document.createElement('div'); list.id = 'list'; list.innerHTML = '<div>Option</div>'.repeat(40); document.body.append(list); list.scrollTop = 400";
const CHANGED_ON_PRESS = {
  // Radix DropdownMenu: its menu opens on pointerdown, and the page takes no pointer while it is open
  'opens a menu that takes the pointer from it': { css: '', body: `<button id="plus">+</button>${onPress('pointerdown', "document.body.style.pointerEvents = document.body.style.pointerEvents ? '' : 'none';")}` },
  // MUI Select: a backdrop over the window
  'puts a backdrop over itself': { css: '', body: `<div id="plus" role="combobox">Model</div>${onPress('mousedown', `${covering}; document.body.append(cover);`)}` },
  'draws a ripple in the button': { css: '', body: `<button id="plus">+</button>${onPress('mousedown', `${covering}; plus.append(cover); setTimeout(() => { cover.remove(); }, 600);`)}` },
  'puts a backdrop over itself, a form with fields named as what the DOM answers of it': { css: '', body: `${PRESSED['form with fields named as what the DOM answers of it']}${onPress('pointerdown', `${covering}; document.body.append(cover);`)}` },
  // Before any element of the page hears the press: a library that listens on the document
  'opens a menu from the document': { css: '', body: `<button id="plus">+</button><script>document.addEventListener('pointerdown', () => { ${covering}; document.body.append(cover); }, true);</script>` },
  // Radix Select, MUI Select: the list opens over the button, and scrolls to its option
  'opens over itself a list that scrolls to its option': { css: LIST, body: `<button id="plus">+</button>${onPress('pointerdown', openList)}` },
  'opens beside itself a list that scrolls to its option, and takes the pointer from it': { css: `${LIST} #list { left: 600px; pointer-events: auto; }`, body: `<button id="plus">+</button>${onPress('pointerdown', `document.body.style.pointerEvents = 'none'; ${openList}`)}` },
  // The chat scrolls by itself as a reply comes in, beside the button
  'opens a menu while a reply scrolls the chat': { css: LIST, body: `<button id="plus">+</button><div style="position: absolute; left: 700px; width: 200px; height: 300px; overflow: auto" id="chat"><div style="height: 9000px"></div></div>
    <script>setInterval(() => { document.getElementById('chat').scrollTop += 2; }, 20);</script>${onPress('pointerdown', `${covering}; document.body.append(cover);`)}` },
  "covers itself, and says that it scrolls, by an event of its script": { css: '', body: `<button id="plus">+</button>${onPress('pointerdown', `${covering}; document.body.append(cover); document.dispatchEvent(new Event('scroll'));`)}` },
  // Under the pointer at its edge no more, until some time after the release
  'shrinks the button': { css: '#plus { transition: transform 0.2s; } #plus:active { transform: scale(0.8); }', body: '<button id="plus">+</button>' },
};

const servedPage = ({ css, body }: { css: string; body: string }) => `<!DOCTYPE html><html><head><title>Chat</title><style>
  :root { color-scheme: light dark; } body { margin: 0; } ${css} .block { position: absolute; left: 700px; width: 300px; height: 90px; }
</style></head><body>${body}</body></html>`;

const openWithPicker = (context: BrowserContext, opener: Page, background: Page | Worker, extensionId: string, served: { css: string; body: string }) =>
  openPageWithPicker(context, opener, background, extensionId, { url: SITE_URL, html: servedPage(served) });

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

/** The picture of the middle of each edge of the block under the point, 3 px into it */
const edgesAt = async (site: Page, at: { x: number; y: number }) => {
  const { left, top, right, bottom } = await site.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getBoundingClientRect().toJSON() as DOMRect, at);
  const [x, y] = [(left + right) / 2 - 10, (top + bottom) / 2 - 10];
  const strips = {
    left: { x: left, y, width: 3, height: 20 }, right: { x: right - 3, y, width: 3, height: 20 },
    top: { x, y: top, width: 20, height: 3 }, bottom: { x, y: bottom - 3, width: 20, height: 3 },
  };
  const pictures: Record<string, string> = {};
  for (const [edge, clip] of Object.entries(strips)) { pictures[edge] = (await site.screenshot({ clip })).toString('base64'); }
  return pictures;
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
      const picked = await listenForPick(form);
      await site.mouse.down();
      await site.mouse.up();
      await expect(site.locator(await picked())).toHaveText(under);
    });
  }

  for (const [name, css] of Object.entries(SCALED)) {
    test(`is on the element under the pointer: ${name}`, async ({ context, page, background, extensionId }) => {
      const { site } = await openWithPicker(context, page, background, extensionId, { css: `${RESET} ${css}`, body: content });
      for (const [left, top] of [[0, 0], [300, 1000]]) {
        const at = await site.evaluate(([x, y]) => {
          window.scrollTo(x, y);
          const shown = Array.from(document.querySelectorAll('.block'), (block) => block.getBoundingClientRect())
            .find((rect) => rect.top > 150 && rect.left >= 0 && rect.left + 40 < window.innerWidth);
          if (!shown) { throw new Error('no block in the window'); }
          return { x: shown.left + 30, y: shown.top + 30 };
        }, [left, top]);
        await isOnTheBlockAt(site, at, `scrolled by ${String(left)}, ${String(top)}`);
      }
    });
  }

  // Read on the picture: where a box is says nothing of what is drawn of it
  for (const css of PAGE_DIVS) {
    test(`is drawn on the four edges of the element, on a page with ${css}`, async ({ context, page, background, extensionId }) => {
      const { site } = await openWithPicker(context, page, background, extensionId, { css: `${RESET} body .block { left: 500px; } ${css}`, body: content });
      // Away from the window's right edge, which a scrollbar can cover
      const at = { x: 600, y: 330 };
      await site.mouse.move(at.x, at.y);
      await expect(site.locator('#mpm-element-info')).toContainText('button');
      // The glide has ended
      await site.waitForFunction(() => document.getElementById('mpm-element-highlight')?.getAnimations().length === 0);
      expect((await highlightAt(site, at)).off).toBeLessThanOrEqual(1);
      const highlighted = await edgesAt(site, at);

      await site.locator('#mpm-element-highlight').evaluate((highlight) => { highlight.style.setProperty('visibility', 'hidden', 'important'); });
      await expect.poll(() => site.locator('#mpm-element-highlight').evaluate((highlight) => getComputedStyle(highlight).visibility)).toBe('hidden');
      const without = await edgesAt(site, at);

      expect(await edgesAt(site, at), 'the page with no highlight, unchanged between two pictures').toEqual(without);
      expect(Object.keys(without).filter((edge) => highlighted[edge] !== without[edge])).toEqual(['left', 'right', 'top', 'bottom']);
    });
  }

  // The system's text color, white in a dark contrast theme, would not show on this page, which stays white
  test('is purple in forced colors, on a page that keeps its own colors in them', async ({ context, page, background, extensionId }) => {
    const { site } = await openWithPicker(context, page, background, extensionId, {
      css: `${RESET} :root { forced-color-adjust: none; background: #fff; } body .block { left: 500px; border: 0; background: #fff; }`, body: content,
    });
    await site.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
    const forced = await site.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('span'));
      probe.style.cssText = 'forced-color-adjust: auto; color: rgb(1, 2, 3)';
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    });
    expect(forced, 'a color of an element that takes the forced ones').toBe('rgb(255, 255, 255)');
    await isOnTheBlockAt(site, { x: 600, y: 330 }, 'in forced colors');

    const edges = await edgeAsDrawn(site, site.locator('#mpm-element-highlight'), { color: 'rgb(124, 58, 237)', surface: 'rgb(255, 255, 255)' });

    // Its border is 2 px wide
    for (const { side, least } of edges) { expect(least, side).toBeGreaterThan(1.9); }
  });

  /** The pointer on a block, then the shadow root's container scrolled: another block is under it */
  const scrolledInAShadowRoot = async (site: Page) => {
    const scrollBy = (left: number, top: number) => site.locator('block-list').evaluate((list, [x, y]) => { list.shadowRoot?.querySelector('div')?.scrollBy(x, y); }, [left, top]);
    await scrollBy(260, 0);
    await isOnTheBlockAt(site, POINTER, 'before the scroll');
    const { under: highlighted } = await highlightAt(site, POINTER);
    await scrollBy(0, 1040);
    const { under } = await highlightAt(site, POINTER);
    expect(under).toMatch(/^Block \d+$/);
    expect(under).not.toBe(highlighted);
    return under;
  };

  test('a click after a scroll in a shadow root picks nothing, and moves the highlight to what is under the pointer; the next click picks that', async ({ context, page, background, extensionId }) => {
    const { site, form } = await openWithPicker(context, page, background, extensionId, IN_A_SHADOW_ROOT);
    const under = await scrolledInAShadowRoot(site);
    const picked = await listenForPick(form);

    await site.mouse.down();
    await site.mouse.up();

    await expect.poll(async () => (await highlightAt(site, POINTER)).off).toBeLessThanOrEqual(1);
    await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1);
    await site.mouse.down();
    await site.mouse.up();
    await expect(site.locator(await picked())).toHaveText(under);
  });

  for (const button of ['right', 'middle'] as const) {
    test(`a ${button} button pressed after a scroll in a shadow root moves the highlight too, and the next click picks that`, async ({ context, page, background, extensionId }) => {
      const { site, form } = await openWithPicker(context, page, background, extensionId, IN_A_SHADOW_ROOT);
      const under = await scrolledInAShadowRoot(site);
      const picked = await listenForPick(form);

      await site.mouse.down({ button });
      await site.mouse.up({ button });
      await expect.poll(async () => (await highlightAt(site, POINTER)).off).toBeLessThanOrEqual(1);
      await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1);
      await site.mouse.down();
      await site.mouse.up();

      await expect(site.locator(await picked())).toHaveText(under);
    });
  }

  /** The page's scroll events come with its next frames */
  const afterItsScrolls = (site: Page) => site.evaluate(async () => {
    for (let frame = 0; frame < 6; frame++) { await new Promise((resolve) => { requestAnimationFrame(resolve); }); }
  });
  const underAt = (site: Page, at: { x: number; y: number }) => site.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, at);

  for (const [name, served] of Object.entries(CHANGED_ON_PRESS)) {
    // A hand moves the mouse a little between the press and the release (My-Prompt-Manager-34hd)
    for (const [mouse, moved] of [['stays still', 0], ['moves by a pixel while pressed', 1]] as const) {
      test(`the first click picks the element highlighted, though the page ${name} as it is pressed: the mouse ${mouse}`, async ({ context, page, background, extensionId }) => {
        const { site, form } = await openWithPicker(context, page, background, extensionId, { css: `${RESET} ${PLUS} ${served.css}`, body: served.body });
        const at = { x: 302, y: 220 };
        const picked = await listenForPick(form);
        await site.mouse.move(at.x, at.y);
        expect(await underAt(site, at)).toBe('plus');

        await site.mouse.down();
        await expect.poll(() => underAt(site, at), { message: 'what the page puts under the pointer' }).not.toBe('plus');
        await afterItsScrolls(site);
        if (moved > 0) { await site.mouse.move(at.x + moved, at.y); }
        await site.mouse.up();

        await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(0);
        expect(await picked()).toBe('#plus');
      });
    }
  }

  test('a pen pressed and still picks the element highlighted too, though the page opens over it a list that scrolls to its option', async ({ context, page, background, extensionId }) => {
    const { css, body } = CHANGED_ON_PRESS['opens over itself a list that scrolls to its option'];
    const { site, form } = await openWithPicker(context, page, background, extensionId, { css: `${RESET} ${PLUS} ${css}`, body });
    const at = { x: 302, y: 220 };
    const picked = await listenForPick(form);
    const cdp = await context.newCDPSession(site);
    const pen = (type: 'mouseMoved' | 'mousePressed' | 'mouseReleased') =>
      cdp.send('Input.dispatchMouseEvent', { type, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen', ...at });
    await pen('mouseMoved');

    await pen('mousePressed');
    await expect.poll(() => underAt(site, at)).not.toBe('plus');
    await afterItsScrolls(site);
    await pen('mouseReleased');

    expect(await picked()).toBe('#plus');
  });

  // A chat box that hides its placeholder as it is pressed: the user sees the chat box from then on
  for (const [hidden, what] of [
    ['display: none', 'hint'], ['visibility: hidden', 'hint'], ['opacity: 0; pointer-events: none', 'hint'], ['opacity: 0; pointer-events: none', 'wrapper'],
    ['height: 0; overflow: hidden', 'hint'], ['width: 0; overflow: hidden', 'hint'],
  ] as const) {
    test(`a mouse that moves by a pixel while pressed picks the chat box, once the placeholder pressed is hidden (${hidden}, on the ${what})`, async ({ context, page, background, extensionId }) => {
      const { site, form } = await openWithPicker(context, page, background, extensionId, {
        css: `${RESET} #composer, #hint { position: absolute; left: 250px; top: 200px; width: 300px; height: 60px; }`,
        body: `<div id="composer" contenteditable="true"></div><div id="wrapper"><span id="hint">Ask anything</span></div>
          <script>document.getElementById('hint').addEventListener('mousedown', () => { document.getElementById('${what}').style.cssText = '${hidden}'; });</script>`,
      });
      const picked = await listenForPick(form);
      await site.mouse.move(302, 215);
      expect(await underAt(site, { x: 302, y: 215 })).toBe('hint');

      await site.mouse.down();
      await site.mouse.move(303, 215);
      await site.mouse.up();

      expect(await picked()).toBe('#composer');
    });
  }

  // The press ends with its release: the mouse then still, what scrolls under it is highlighted, as before any press
  for (const [name, button, under] of [['a click the picker refuses', 'left', '<input type="password" class="block" style="top: 1300px">'], ['a right button', 'right', '']] as const) {
    test(`the highlight follows the page that scrolls under the mouse, still since ${name}`, async ({ context, page, background, extensionId }) => {
      const { site, form } = await openWithPicker(context, page, background, extensionId, { css: RESET, body: `<div style="position: relative; width: 3000px; height: 4000px">${blocks}${under}</div>` });
      const picked = await listenForPick(form);
      await site.evaluate(() => { window.scrollTo(300, 1000); });
      const at = { x: POINTER.x, y: 330 };
      await site.mouse.move(at.x, at.y);
      await site.mouse.down({ button });
      await site.mouse.up({ button });
      await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1);

      await site.evaluate(() => { window.scrollBy(0, 300); });
      await afterItsScrolls(site);

      expect((await highlightAt(site, at)).under).toBe('Block 16');
      expect((await highlightAt(site, at)).off).toBeLessThanOrEqual(1);
      await site.mouse.down();
      await site.mouse.up();
      await expect(site.locator(await picked())).toHaveText('Block 16');
    });
  }

  for (const [name, html] of Object.entries(PRESSED)) test(`the first click picks a ${name} the page has drawn again, with a new node, under the pointer`, async ({ context, page, background, extensionId }) => {
    const { site, form } = await openWithPicker(context, page, background, extensionId, { css: `${RESET} ${PLUS}`, body: `<div id="row">${html}</div>` });
    const picked = await listenForPick(form);
    await site.mouse.move(330, 220);
    await site.locator('#row').evaluate((row, again) => { row.innerHTML = again; }, html);

    await site.mouse.down();
    await site.mouse.up();

    await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(0);
    expect(await picked()).toBe('#plus');
  });

  test('a refused click again and again where the warning box shows is refused each time: the box is not picked', async ({ context, page, background, extensionId }) => {
    const middle = { x: 500, y: 300 };
    const { site } = await openWithPicker(context, page, background, extensionId, { css: RESET, body: '<input type="password" style="position: absolute; left: 400px; top: 250px; width: 200px; height: 100px">' });
    // Each refusal the picker logs in the page: the box itself leaves after three seconds
    const refusals = () => site.evaluate(() => (JSON.parse(sessionStorage.getItem('element-picker-audit') ?? '[]') as Array<{ action?: string }>).filter(({ action }) => action === 'blocked_selection').length);
    await site.mouse.move(middle.x, middle.y);
    for (let click = 1; click <= 3; click++) {
      await site.mouse.down();
      await site.mouse.up();
      expect(await refusals()).toBe(click);
    }
    await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1);
  });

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
