/**
 * E2E: a user repairs the icon placement of a Platform whose toolbar changed (My-Prompt-Manager-tuh.3,
 * design §6), in the real extension: content script, service worker and Settings.
 *
 * A stand-in for claude.ai, served by route interception, renders Claude's toolbar with its test
 * ids renamed, as a redesign would: the anchor chain finds nothing and the icon falls to the
 * Anchored overlay. The Claude row in Settings then says so and offers Place the icon, which opens
 * the Element picker on the Claude tab; a click on the send button stores it as Claude's override
 * and the icon moves before it. When the page renders the toolbar with the test ids the chain
 * knows (a release fixed the chain), the icon goes back to its anchor and the override is dropped.
 * Place the icon, reached with the keyboard, draws its focus ring whole and 3:1 or more against the
 * warning notice it sits on, read back from the pixels (My-Prompt-Manager-t4c9), in the popup and a
 * 320px side panel. A pick 2.0.1 stored whose selector matches a hidden button before the one shown puts the
 * icon by the one shown (My-Prompt-Manager-891m). Place again, on a toolbar the icon already stands in, puts it by
 * the button clicked, told from its neighbours by a label with an address or a card number, a class made of a
 * token, an ordinary label or nothing (My-Prompt-Manager-j6ge). Screenshots of the Settings row light and dark (test-results/icon-placement-repair/),
 * row-overlay-focused-<surface>-<theme>.png with the ring.
 */

import type { BrowserContext, Locator, Page } from '@playwright/test';

import type { IconPlacementRepairs } from '../../../src/services/iconPlacementRepairs';
import { withoutWritten } from '../../../src/test/helpers/icon-placement-repairs';
import { type CustomSitePositioning, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = 'test-results/icon-placement-repair';
const ICON_ROOT = '[data-prompt-library-icon]';
const SEND = '[data-e2e="send"]';

const EXPECTED = {
  light: { warningSubtle: 'rgb(254, 243, 199)', warningSubtlePixel: '#FEF3C7', warningBorder: 'rgb(245, 223, 166)', warningText: 'rgb(146, 64, 14)', card: 'rgb(255, 255, 255)', secondary: 'rgb(92, 83, 112)' },
  dark: { warningSubtle: 'rgb(48, 37, 14)', warningSubtlePixel: '#30250E', warningBorder: 'rgb(90, 69, 21)', warningText: 'rgb(252, 211, 77)', card: 'rgb(35, 28, 52)', secondary: 'rgb(188, 179, 208)' }
} as const;

/** What a focus indicator needs against the colors beside it (WCAG 1.4.11, the project's rule for every ring) */
const FOCUS_CONTRAST = 3;

/** focus-secondary: a 2px outline, 1px off the button */
const RING = { width: 2, offset: 1 };

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

/**
 * Claude's composer (tests/fixtures/composers/claude.html), its toolbar rendered from a template
 * with a prefix on the test ids the chain anchors on: 'renamed-' is the redesign, '' the original.
 */
const claudePage = /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Claude</title>
    <style>
      body { font-family: sans-serif; margin: 0; padding: 32px; background: #faf9f5; }
      .composer { width: 560px; padding: 12px; border: 1px solid #cbd2d9; border-radius: 12px; }
      .ProseMirror { min-height: 96px; padding: 8px; outline: none; }
      .toolbar { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
      .toolbar button { height: 32px; min-width: 32px; border: none; background: #ece9e1; border-radius: 8px; }
    </style>
  </head>
  <body>
    <div class="composer">
      <div class="ProseMirror" contenteditable="true" role="textbox" data-testid="chat-input" aria-label="Write your prompt to Claude"></div>
      <div id="toolbar-slot"></div>
    </div>
    <script>
      window.renderToolbar = (prefix) => {
        document.getElementById('toolbar-slot').innerHTML =
          '<div class="toolbar">' +
          '<button type="button" data-testid="' + prefix + 'chat-input-attach" aria-label="Add files"></button>' +
          '<div data-testid="' + prefix + 'composer-dictate"><button type="button" aria-label="Dictate"></button></div>' +
          '<button type="button" data-e2e="send" data-testid="chat-input-send" aria-label="Send message">' +
          '<svg width="18" height="18" viewBox="0 0 20 20"><path d="M10 3l6 14H4z" fill="currentColor"/></svg></button>' +
          '</div>';
      };
      // ?original: a tab on the variant of the UI the chain knows
      window.renderToolbar(new URLSearchParams(location.search).has('original') ? '' : 'renamed-');
    </script>
  </body>
</html>`;

const openClaude = async (context: BrowserContext, url = 'https://claude.ai/new', body = claudePage): Promise<Page> => {
  await context.route('https://claude.ai/**', async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.fulfill({ status: 200, contentType: 'text/html', body });
    } else {
      await route.abort();
    }
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
};

/** The repairs stored, without the write count of each entry: these tests are about what a repair holds */
const repairsOf = async (storage: ExtensionStorage): Promise<IconPlacementRepairs> =>
  withoutWritten((await storage.get<{ iconPlacementRepairs?: IconPlacementRepairs }>('iconPlacementRepairs')).iconPlacementRepairs ?? {});

const claudeRow = (settings: Page): Locator =>
  settings.getByTestId('site-row').filter({ has: settings.getByRole('switch', { name: 'Claude', exact: true }) });

const screenshotRow = async (row: Locator, name: string): Promise<void> => {
  await row.scrollIntoViewIfNeeded();
  await row.page().mouse.move(0, 0);
  // The button clicked keeps the focus, and its ring, once the window has the focus back
  await row.page().evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); });
  await row.screenshot({ path: `${SCREENSHOT_DIR}/${name}.png`, animations: 'disabled' });
};

test.describe('Repairing the icon placement of a Platform from Settings', () => {
  for (const theme of ['light', 'dark'] as const) {
    const colors = EXPECTED[theme];

    test(`PROOF: the toolbar changed, the row offers Place the icon, the pick places it, and the fixed chain drops the pick (${theme})`, async ({
      context,
      storage,
      extensionId
    }) => {
      await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme, interfaceMode: 'popup' } });
      await storage.seed({ promptLibrarySettings: { enabledSites: ['claude.ai'], customSites: [] } });

      // 1. The redesign: no anchor of the chain is found, the icon is on the Anchored overlay
      const claude = await openClaude(context);
      const icon = claude.locator(ICON_ROOT);
      await expect(icon).toHaveAttribute('data-mpm-placement', 'overlay');
      await expect.poll(() => repairsOf(storage)).toEqual({ 'claude.ai': { status: 'overlay' } });

      // 2. Settings says so on the Claude row
      const settings = await context.newPage();
      await settings.setViewportSize({ width: 400, height: 600 });
      await settings.goto(`chrome-extension://${extensionId}/src/popup.html`);
      await settings.getByTestId('tab-settings').click();
      const row = claudeRow(settings);
      const notice = row.getByTestId('site-placement');
      await expect(notice).toHaveAttribute('data-status', 'overlay');
      await expect(notice).toContainText("Claude's toolbar changed: the icon sits in the corner of the input field.");
      const banner = notice.locator('> div');
      await expect(banner).toHaveCSS('background-color', colors.warningSubtle);
      await expect(banner).toHaveCSS('border-top-color', colors.warningBorder);
      await expect(notice.locator('p')).toHaveCSS('color', colors.warningText);
      const place = row.getByRole('button', { name: 'Place the icon' });
      await expect(place).toHaveCSS('background-color', colors.card);
      await expect(place).toHaveCSS('color', colors.secondary);
      await expect(place).toHaveCSS('height', '34px');
      await screenshotRow(row, `row-overlay-${theme}`);

      // 3. Place the icon: the picker opens on the Claude tab; the user clicks the send button's icon
      await place.click();
      await claude.bringToFront();
      const sendBox = await claude.locator(SEND).boundingBox();
      expect(sendBox).toBeTruthy();
      if (!sendBox) {
        return;
      }
      await expect(claude.locator('#mpm-element-picker-overlay')).toHaveCount(1);
      // The picker highlights what is under the pointer, then takes it on click
      await claude.mouse.move(sendBox.x + sendBox.width / 2, sendBox.y + sendBox.height / 2);
      await claude.mouse.click(sendBox.x + sendBox.width / 2, sendBox.y + sendBox.height / 2);

      // The service worker stores the pick; the icon moves before the send button, in the toolbar
      await expect(icon).toHaveAttribute('data-mpm-placement', 'override');
      await expect.poll(() => claude.locator(ICON_ROOT).evaluate((element) => element.nextElementSibling?.getAttribute('data-e2e'))).toBe('send');
      await expect.poll(async () => (await repairsOf(storage))['claude.ai']?.status).toBe('override');
      expect((await repairsOf(storage))['claude.ai']?.override).toMatchObject({ mode: 'custom', placement: 'before' });
      await claude.screenshot({ path: `${SCREENSHOT_DIR}/claude-override-${theme}.png`, clip: { x: 0, y: 0, width: 640, height: 240 } });

      // The row follows: the icon sits where the user placed it
      await settings.bringToFront();
      await expect(notice).toHaveAttribute('data-status', 'override');
      await expect(notice).toContainText('The icon sits where you placed it');
      await expect(row.getByRole('button', { name: 'Place again' })).toBeVisible();
      await screenshotRow(row, `row-override-${theme}`);

      // 4. A release fixed the chain: the toolbar renders with the test ids it knows
      await claude.evaluate(() => { (window as Window & { renderToolbar?: (prefix: string) => void }).renderToolbar?.(''); });
      await expect(icon).toHaveAttribute('data-mpm-placement', 'toolbar');
      await expect(icon).toHaveAttribute('data-mpm-anchor', '0');
      await expect.poll(() => repairsOf(storage)).toEqual({});
      await expect(notice).toHaveCount(0);
    });

    for (const surface of SURFACES) {
      test(`Place the icon, reached with the keyboard, draws its ring whole and 3:1 or more on the warning notice (${surface.name}, ${theme})`, async ({
        page,
        storage,
        extensionId
      }) => {
        await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme } });
        // Claude's Toolbar was not found: the icon is on the Anchored overlay, as the content script reports it
        await storage.seed({
          promptLibrarySettings: { enabledSites: ['claude.ai'], customSites: [] },
          iconPlacementRepairs: { 'claude.ai': { status: 'overlay' } }
        });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        await page.getByTestId('tab-settings').click();
        const row = claudeRow(page);
        const notice = row.getByTestId('site-placement');
        await expect(notice).toHaveAttribute('data-status', 'overlay');
        await expect(notice.locator('> div')).toHaveCSS('background-color', colors.warningSubtle);
        const place = row.getByRole('button', { name: 'Place the icon' });

        // Away from the edges of the scroll box, then a keyboard user's Tab from Claude's switch
        await place.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await row.getByRole('switch', { name: 'Claude', exact: true }).focus();
        await page.keyboard.press('Tab');
        await expect(place).toBeFocused();
        expect(await place.evaluate((element) => element.matches(':focus-visible')), 'focused by the keyboard').toBe(true);

        // Measured first, as the focused element, then shot with its ring
        const label = `Place the icon (${surface.name}, ${theme})`;
        const { ring, sides, contrast } = await focusedAsDrawn(page);
        test.info().annotations.push({ type: 'focus ring', description: JSON.stringify({ label, ring, sides, contrast }) });
        await row.screenshot({ path: `${SCREENSHOT_DIR}/row-overlay-focused-${surface.name}-${theme}.png`, animations: 'disabled' });

        expect.soft({ style: ring.style, width: ring.width, reach: ring.reach }, `${label}: its ring`).toEqual({ style: 'solid', width: RING.width, reach: RING.width + RING.offset });
        expect.soft(contrast.surface, `${label}: the surface beside its ring is the notice's`).toBe(colors.warningSubtlePixel);
        expect.soft(contrast.lowest, `${label}: its ring ${contrast.ring} against ${contrast.surface}, at its lowest of ${String(contrast.samples)} points`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
        for (const side of sides) {
          expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
        }
      });
    }
  }

  // Its selector is `body` since #639: the icon went before <body>, at 0,0, and pushed the page down
  test("a click on the page's bare body places nothing, says why, and leaves the picker open for the button", async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'popup' } });
    await storage.seed({ promptLibrarySettings: { enabledSites: ['claude.ai'], customSites: [] } });
    const claude = await openClaude(context);
    const icon = claude.locator(ICON_ROOT);
    await expect(icon).toHaveAttribute('data-mpm-placement', 'overlay');
    const before = await icon.boundingBox();
    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/src/popup.html`);
    await settings.getByTestId('tab-settings').click();
    await claudeRow(settings).getByRole('button', { name: 'Place the icon' }).click();
    await claude.bringToFront();
    const overlay = claude.locator('#mpm-element-picker-overlay');
    await expect(overlay).toHaveCount(1);

    // Below the composer: html, then the body's own padding
    for (const [tag, at] of [['html', { x: 900, y: 600 }], ['body', { x: 900, y: 10 }]] as const) {
      await claude.mouse.move(at.x, at.y);
      expect(await claude.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.localName, at)).toBe(tag);
      await expect(claude.locator('#mpm-element-info')).toContainText('It is the whole page');
      await claude.mouse.click(at.x, at.y);
      const warning = claude.locator('#mpm-security-warning');
      await expect(warning).toHaveText('Cannot select this element: It is the whole page. Click the chat box, or a button beside it.');
      await claude.screenshot({ path: `${SCREENSHOT_DIR}/claude-whole-page-refused-${tag}.png` });
      await expect(warning).toHaveCount(0, { timeout: 5000 });
      await expect(overlay).toHaveCount(1);
    }
    expect((await repairsOf(storage))['claude.ai']).toEqual({ status: 'overlay' });
    await expect(icon).toHaveAttribute('data-mpm-placement', 'overlay');
    expect(await icon.boundingBox()).toEqual(before);

    // The same picker still takes the send button
    const send = await claude.locator(SEND).boundingBox();
    expect(send).toBeTruthy();
    if (!send) {
      return;
    }
    await claude.mouse.move(send.x + send.width / 2, send.y + send.height / 2);
    await claude.mouse.click(send.x + send.width / 2, send.y + send.height / 2);
    await expect(icon).toHaveAttribute('data-mpm-placement', 'override');
    await expect(overlay).toHaveCount(0);
  });

  // My-Prompt-Manager-891m: the icon went into the folded comment, and showed nowhere
  test('a pick 2.0.1 stored puts the icon by the button the page shows, not into a hidden toolbar with the same id before it', async ({ context, storage }) => {
    await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });
    // As 2.0.1 stores it for "More" of the third comment below, its first button
    const override: CustomSitePositioning = {
      mode: 'custom',
      placement: 'before',
      selector: '#toolbar > span:nth-of-type(1) > button',
      fingerprint: {
        primary: { ariaLabel: 'More' },
        secondary: { tagName: 'button', type: 'button' },
        content: {},
        context: { parentTagName: 'span', siblingCount: 1, siblingIndex: 0, depth: 5 },
        attributes: { 'aria-pressed': 'false' },
        meta: { generatedAt: 1_760_000_000_000, url: 'https://claude.ai/new', confidence: 'high' }
      }
    };
    await storage.seed({
      promptLibrarySettings: { enabledSites: ['claude.ai'], customSites: [] },
      iconPlacementRepairs: { 'claude.ai': { status: 'override', override } }
    });
    const claude = await openClaude(context);
    // The second comment is folded. In the first, 2.0.1 took the second button, which fits the pick as well
    await claude.evaluate(() => {
      const comment = (attributes: string, pressed: boolean[]) => `<section ${attributes}><div id="toolbar" style="display: flex">${
        pressed.map((value) => `<span><button type="button" aria-label="More" aria-pressed="${String(value)}" style="width: 32px; height: 32px"></button></span>`).join('')
      }</div></section>`;
      document.body.insertAdjacentHTML('beforeend', comment('', [true, false]) + comment('style="display: none"', [false, true]) + comment('data-e2e="picked"', [false, true]));
    });

    const icon = claude.locator(ICON_ROOT);
    await expect(icon).toHaveAttribute('data-mpm-placement', 'override');
    await expect(claude.locator(`[data-e2e="picked"] span:nth-of-type(1) > ${ICON_ROOT} + button`)).toHaveCount(1);
    await expect(icon).toBeInViewport({ ratio: 1 });
  });

  // My-Prompt-Manager-j6ge: the pick counted the Prompts button, which stood in the toolbar already, and went by the next button
  const TOOLS: Record<string, (place: number) => string> = {
    'an e-mail address in its label': (place) => `aria-label="Send to ${[['ana', 'bo', 'cleo', 'dan'][place], 'example.org'].join('@')}"`,
    'a card number in its label': (place) => `aria-label="Pay with ${['4111', '1111', '1111', ['1111', '1129', '1137', '1145'][place]].join(' ')}"`,
    'a class made of a token': (place) => `class="${['a8f3c2e1', 'b7d94e0'].join('')}${String(place)}"`,
    'an ordinary label': (place) => `aria-label="Tool ${String(place)}"`,
    'nothing of its own': () => ''
  };
  for (const [name, attributes] of Object.entries(TOOLS)) {
    test(`Place again puts the icon by the button clicked, one of four with ${name}`, async ({ context, storage, extensionId }) => {
      await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });
      await storage.seed({ promptLibrarySettings: { enabledSites: ['claude.ai'], customSites: [] } });
      const tools = [0, 1, 2, 3].map((place) => `<button type="button" ${attributes(place)}>x</button>`).join('');
      // The stand-in up to its script, which would draw the toolbar over this one
      const page = `${claudePage.slice(0, claudePage.indexOf('<script>'))}</body></html>`;
      const claude = await openClaude(context, undefined, page.replace('<div id="toolbar-slot"></div>', `<div class="toolbar">${tools}</div>`));
      const icon = claude.locator(ICON_ROOT);
      await expect(icon).toHaveAttribute('data-mpm-placement', 'overlay');
      const settings = await context.newPage();
      await settings.goto(`chrome-extension://${extensionId}/src/popup.html`);
      await settings.getByTestId('tab-settings').click();

      /** Clicks this one of the toolbar's own buttons in the Element picker */
      const pick = async (start: string, place: number) => {
        await settings.bringToFront();
        await claudeRow(settings).getByRole('button', { name: start }).click();
        await claude.bringToFront();
        const overlay = claude.locator('#mpm-element-picker-overlay');
        await expect(overlay).toHaveCount(1);
        const box = await claude.locator(`.toolbar > button:not(${ICON_ROOT})`).nth(place).boundingBox();
        if (!box) {
          throw new Error('The button to pick has no box');
        }
        await claude.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await claude.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect(overlay).toHaveCount(0);
      };
      /** Where the icon stands: before which of the toolbar's own buttons */
      const stands = () => icon.evaluate((element) =>
        Array.from(document.querySelectorAll('.toolbar > button')).filter((button) => button !== element).indexOf(element.nextElementSibling as Element));

      const storedSelector = async () => (await repairsOf(storage))['claude.ai']?.override?.selector;

      await pick('Place the icon', 0);
      await expect(icon).toHaveAttribute('data-mpm-placement', 'override');
      expect(await stands()).toBe(0);
      const first = await storedSelector();

      await pick('Place again', 2);
      await expect.poll(storedSelector, 'the new pick is stored').not.toBe(first);
      await expect.poll(stands, 'at once').toBe(2);

      await claude.reload();
      await expect(icon).toHaveAttribute('data-mpm-placement', 'override');
      expect(await stands(), 'at the next visit').toBe(2);
    });
  }

  test('a pick holds while another tab of the Platform shows the toolbar the chain knows', async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });
    await storage.seed({ promptLibrarySettings: { enabledSites: ['claude.ai'], customSites: [] } });

    // A tab still on the variant of the UI the chain knows, then one where the toolbar changed. The
    // latter is the first tab of the window, the one Place the icon picks in when none is in front.
    const claude = await context.newPage();
    const other = await openClaude(context, 'https://claude.ai/new?original');
    await expect(other.locator(ICON_ROOT)).toHaveAttribute('data-mpm-placement', 'toolbar');
    await claude.goto('https://claude.ai/new', { waitUntil: 'domcontentloaded' });
    const icon = claude.locator(ICON_ROOT);
    await expect(icon).toHaveAttribute('data-mpm-placement', 'overlay');
    await expect.poll(() => repairsOf(storage)).toEqual({ 'claude.ai': { status: 'overlay' } });

    const settings = await context.newPage();
    await settings.goto(`chrome-extension://${extensionId}/src/popup.html`);
    await settings.getByTestId('tab-settings').click();
    await claudeRow(settings).getByRole('button', { name: 'Place the icon' }).click();
    await claude.bringToFront();
    await expect(claude.locator('#mpm-element-picker-overlay')).toHaveCount(1);
    const sendBox = await claude.locator(SEND).boundingBox();
    expect(sendBox).toBeTruthy();
    if (!sendBox) {
      return;
    }
    await claude.mouse.move(sendBox.x + sendBox.width / 2, sendBox.y + sendBox.height / 2);
    await claude.mouse.click(sendBox.x + sendBox.width / 2, sendBox.y + sendBox.height / 2);

    // The pick is placed and kept: the other tab, whose icon is in its toolbar, does not drop it
    await expect(icon).toHaveAttribute('data-mpm-placement', 'override');
    await expect.poll(async () => (await repairsOf(storage))['claude.ai']?.status).toBe('override');
    await claude.waitForTimeout(500);
    expect((await repairsOf(storage))['claude.ai']).toMatchObject({ status: 'override', override: { mode: 'custom', placement: 'before' } });
    await expect(other.locator(ICON_ROOT)).toHaveAttribute('data-mpm-placement', 'toolbar');

    // The other tab re-renders its toolbar, once then twice, and places the icon in it each time:
    // the service worker already counts its Toolbar, and keeps the pick the first tab needs
    for (const placement of [1, 2]) {
      const before = await other.locator(ICON_ROOT).elementHandle();
      await other.evaluate(() => { (window as Window & { renderToolbar?: (prefix: string) => void }).renderToolbar?.(''); });
      await expect.poll(() => before?.evaluate((element) => element.isConnected), { message: `placement ${placement} of the other tab` }).toBe(false);
      await expect(other.locator(ICON_ROOT)).toHaveAttribute('data-mpm-placement', 'toolbar');
      await claude.waitForTimeout(500);
      expect((await repairsOf(storage))['claude.ai']).toMatchObject({ status: 'override', override: { mode: 'custom', placement: 'before' } });
      await expect(icon).toHaveAttribute('data-mpm-placement', 'override');
    }

    // The other tab reloads: a page load on a Platform with a repair reports its placement, here its
    // Toolbar, and the service worker keeps the pick the first tab still needs
    await other.reload({ waitUntil: 'domcontentloaded' });
    await expect(other.locator(ICON_ROOT)).toHaveAttribute('data-mpm-placement', 'toolbar');
    await claude.waitForTimeout(500);
    expect((await repairsOf(storage))['claude.ai']).toMatchObject({ status: 'override', override: { mode: 'custom', placement: 'before' } });
    await expect(icon).toHaveAttribute('data-mpm-placement', 'override');

    await settings.bringToFront();
    await expect(claudeRow(settings).getByTestId('site-placement')).toHaveAttribute('data-status', 'override');
    await expect(claudeRow(settings).getByRole('button', { name: 'Place again' })).toBeVisible();
  });
});
