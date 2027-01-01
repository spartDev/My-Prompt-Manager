/**
 * E2E: busy buttons that keep the keyboard (My-Prompt-Manager-tg6l), on the built extension: Import in
 * Settings while a Backup is restored, a starter Category of the empty Categories while it is created,
 * the radios of Settings' "Open in" while the mode chosen is saved (My-Prompt-Manager-njhs), and the
 * Category sheet's Create, Save and Delete while the Category is created, saved or deleted
 * (My-Prompt-Manager-f4r4), and a switch of Settings' AI sites while its change saves
 * (My-Prompt-Manager-6bvn). chrome.storage.local is patched from the page's first script: once the
 * test names a key, the next write of it (`prompts` for Import, `categories` for a starter and the
 * sheet, `interfaceMode` for "Open in", `promptLibrarySettings` for a switch) waits until the test lets
 * it go, so the busy state lasts as long as the test reads it.
 *
 * While it waits, the control follows the Loading State of docs/DESIGN_GUIDELINES.md: the spinner and
 * its busy name, aria-disabled and never disabled, the keyboard on it, the busy cursor and no hover
 * change (nor, for the sheet's buttons, a press change), drawn at full strength (its opacity and every
 * ancestor's 1), its focus ring whole and at least 3:1 against the surface beside it, both read back
 * from the pixels; a press meanwhile does nothing. Let go, the import, the creation, the save or the
 * deletion ends as it does unheld. The control is measured as the page's focused element before its
 * busy state is asserted, so a build that dims it reports its ratio. Refused, as Chrome refuses a
 * write, the save of "Open in" frees the control with its Notification and the mode storage holds
 * (My-Prompt-Manager-y563).
 *
 * While the sheet's Save runs, Cancel and Close wait with it (My-Prompt-Manager-shn5): aria-disabled and
 * never disabled, the keyboard kept on them at full strength, their rings whole and 3:1 or more, the busy
 * cursor, no hover or press change, and in forced colors their label and border in GrayText; the
 * backdrop takes the busy cursor; a press on any of them does nothing. Refused, the save frees them,
 * and Cancel closes the sheet.
 *
 * While the Prompt editor saves (My-Prompt-Manager-9lfg; `prompts` held), Save shows the spinner and
 * "Saving…" and keeps the keyboard at full strength, its ring whole and 3:1 or more, with no hover or
 * press change; Cancel waits with it the same way, and in forced colors both draw their label in
 * GrayText, as every Category chip draws its label and its border, the chosen one included; the title, the text and the Category chips keep the keyboard too, the fields read-only and
 * the chips aria-disabled, none of them dimmed. The header keeps "Saving…" within it, clear of the
 * heading, at 320 px too. A press, Enter, Cmd+S or Escape does nothing; let go, the Prompt is saved.
 * Cmd+S on Keep both (My-Prompt-Manager-l5g8) gives the keyboard to "Saving…" as "This looks familiar"
 * leaves, never to the document; a new Category row opened before the save (My-Prompt-Manager-dhv0)
 * waits with the editor, its name read-only and its buttons aria-disabled, and creates no Category.
 * While that row creates its Category (My-Prompt-Manager-3c3i; `categories` held), Add shows the
 * spinner and "Adding…" and the row keeps the keyboard the same way, none dimmed; let go, the chip of
 * the Category created takes the keyboard, never on the document. A save started while that create
 * runs (My-Prompt-Manager-i5wa) waits for it, then saves the Prompt in the Category created.
 *
 * Space on Claude's switch in Settings' AI sites, its write held (My-Prompt-Manager-6bvn): the switch
 * shows the spinner in its knob, aria-disabled and never disabled, keeps the keyboard at full strength,
 * its ring whole and 3:1 or more, never on the document; the other switches and "Open in" stay free;
 * Space or a press does nothing; let go, Claude is on and the keyboard still on it. Its screenshot is
 * switch-busy-<surface>-<theme>.png. An Enter held on it (popup, light) turns it on once: its repeats,
 * once the save has ended, change nothing, and a fresh Enter turns it off.
 *
 * Enter on Clear History in Analytics' Clear history dialog, its write of the usage history held
 * (My-Prompt-Manager-bvm1): "Clearing..." with the spinner keeps the keyboard at full strength, its ring
 * whole and 3:1 or more, never on the document; Cancel waits with it the same way, the backdrop's cursor
 * busy; both keep their widths, "Clearing..." fitting its button at 320 px too; a press, Enter, Escape or
 * a click of the backdrop leaves the dialog open; in forced colors both
 * draw their label in GrayText; let go, the history is cleared, and the Analytics content takes the keyboard
 * (My-Prompt-Manager-dwg7). Its screenshots are
 * clear-history-busy-<surface>-<theme>.png and clear-history-busy-forced-colors-<surface>-<theme>.png.
 *
 * Light and dark, in the popup (400 x 500) and a side panel 320 x 600. Screenshots in
 * BUSY_BUTTONS_SCREENSHOTS (test-results/busy-buttons when unset): import-busy-<surface>-<theme>.png,
 * starter-busy-<surface>-<theme>.png, open-in-busy-<surface>-<theme>.png,
 * open-in-failed-<surface>-<theme>.png, sheet-create-busy-<surface>-<theme>.png,
 * sheet-save-busy-<surface>-<theme>.png, sheet-delete-busy-<surface>-<theme>.png,
 * sheet-cancel-busy-<surface>-<theme>.png and sheet-cancel-busy-forced-colors-<surface>-<theme>.png, and
 * editor-save-busy-<surface>-<theme>.png, editor-save-busy-forced-colors-<surface>-<theme>.png,
 * editor-keep-both-save-busy-<surface>-<theme>.png, editor-new-category-busy-<surface>-<theme>.png,
 * editor-new-category-adding-<surface>-<theme>.png, editor-new-category-created-<surface>-<theme>.png and
 * editor-new-category-adding-save-busy-<surface>-<theme>.png.
 *
 * The tests that read nothing drawn in the colors of a theme run in light alone (ONE_THEME,
 * tests/e2e/utils/themes.ts), whatever the surfaces above say.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { AnalyticsPage } from '../pages/AnalyticsPage';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { LibraryPage } from '../pages/LibraryPage';
import { PromptFormPage } from '../pages/PromptFormPage';
import { animationsDone, type DrawnFocus, focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { emulateForcedColors, systemColors } from '../utils/forcedColors';
import { readWhileHovering } from '../utils/hover';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createPromptSeed, createUsageEventSeed, seedLibrary, seedUsageHistory } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.BUSY_BUTTONS_SCREENSHOTS ?? 'test-results/busy-buttons';

/**
 * What a focus ring needs against the surface beside it, on every control that draws one (DESIGN_GUIDELINES,
 * Color Contrast): WCAG 1.4.11's rule on an active control, the project's own on a busy one, which 1.4.11
 * exempts as inactive
 */
const FOCUS_CONTRAST = 3;

/** focus-secondary (Import) and focus-interactive (a starter, a radio): a 2px outline, 1px off the control */
const RING = { width: 2, offset: 1 };

/** focus-primary (the sheet's Create and Save, the editor's Save) and focus-danger (the sheet's Delete): a 2px outline, 2px off the button */
const SHEET_RING = { width: 2, offset: 2 };

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

/**
 * Import's fill, a starter's border, the label of a radio not chosen (text-tertiary) and the fill of
 * the sheet's Create and Save (bg-accent), which a hover or a press must not change while busy
 */
const COLORS = {
  light: { card: 'rgb(255, 255, 255)', border: 'rgb(236, 230, 245)', tertiary: 'rgb(111, 103, 135)', accent: 'rgb(109, 40, 217)' },
  dark: { card: 'rgb(35, 28, 52)', border: 'rgb(53, 44, 76)', tertiary: 'rgb(163, 154, 187)', accent: 'rgb(132, 75, 242)' }
} as const;

/** The sheet's Delete has no fill of its own, under the pointer or not */
const NO_FILL = 'rgba(0, 0, 0, 0)';

/** The fill of Clear History in Analytics' Clear history dialog (bg-danger), the same in both themes, which a hover must not change while busy */
const DANGER = 'rgb(220, 38, 38)';

/** Three uses of PROMPTS in the last days: Analytics shows them, and Clear history under them */
const USES = [1, 2, 3].map((daysAgo, index) =>
  createUsageEventSeed({ promptId: index === 0 ? 'summarize' : 'standup', timestamp: Date.now() - daysAgo * 24 * 60 * 60 * 1000, platform: 'claude' })
);

/** Two Categories of the user: one is created beside them, saved or deleted in the sheet */
const CATEGORIES: Category[] = [
  { id: 'writing', name: 'Writing', color: '#2563EB' },
  { id: 'research', name: 'Research', color: '#0F766E' }
];

const PROMPTS = [
  createPromptSeed({ id: 'standup', title: 'Standup notes', category: 'Uncategorized' }),
  createPromptSeed({ id: 'summarize', title: 'Summarize', category: 'Uncategorized' })
];
/**
 * A Prompt of the Library, and a text 87% like it: typed in the editor, it brings "This looks familiar"
 * with Keep both once typing pauses (My-Prompt-Manager-l5g8)
 */
const ARTICLE = createPromptSeed({ id: 'article', title: 'Summarize an article', content: 'Summarize this article in three bullets.', category: 'Uncategorized' });
const FAMILIAR_TEXT = 'Summarize this article in three bullets. Extra';

const BACKUP = {
  version: '1.0',
  prompts: [createPromptSeed({ id: 'restored', title: 'Restored prompt', category: 'Uncategorized' })],
  categories: []
};

/**
 * What the patch of the page records: the key whose next write waits, its writes, and the ways to end
 * the held one: let it go, or refuse it, as Chrome refuses a write, with nothing written
 */
interface HeldWrite {
  key: string | null;
  writes: number;
  held: boolean;
  release?: () => void;
  refuse?: () => void;
}

/** In the page, before its own scripts: once `key` is named, its next write waits for the test; every other goes through */
const holdTheNextWrite = (): void => {
  const state: HeldWrite = { key: null, writes: 0, held: false };
  (window as Window & { __heldWrite?: HeldWrite }).__heldWrite = state;
  const local = chrome.storage.local;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) => {
    if (state.key === null || !Object.keys(items).includes(state.key)) {
      return set(items);
    }
    state.writes += 1;
    if (state.held) {
      return set(items);
    }
    state.held = true;
    return new Promise((resolve, reject) => {
      state.release = () => { set(items).then(resolve, reject); };
      state.refuse = () => { reject(new Error('The write was refused')); };
    });
  };
};

const holdNextWriteOf = (page: Page, key: 'prompts' | 'categories' | 'interfaceMode' | 'promptLibrarySettings' | 'usageHistory'): Promise<void> =>
  page.evaluate((name) => {
    const state = (window as Window & { __heldWrite?: HeldWrite }).__heldWrite;
    if (state) {
      state.key = name;
    }
  }, key);

const heldWrites = (page: Page): Promise<{ writes: number; held: boolean } | undefined> =>
  page.evaluate(() => {
    const state = (window as Window & { __heldWrite?: HeldWrite }).__heldWrite;
    return state && { writes: state.writes, held: state.held };
  });

const releaseTheHeldWrite = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.release?.(); });

const refuseTheHeldWrite = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.refuse?.(); });

const open = async (page: Page, extensionId: string, surface: (typeof SURFACES)[number], theme: 'light' | 'dark'): Promise<void> => {
  await page.addInitScript(holdTheNextWrite);
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
};

/** The control with the keyboard, as drawn (`focusedAsDrawn`), noted in the test's `busy` annotation */
const measureFocused = async (page: Page, label: string): Promise<DrawnFocus> => {
  const measured = await focusedAsDrawn(page);
  test.info().annotations.push({ type: 'busy', description: JSON.stringify({ label, ...measured }) });
  return measured;
};

/** The Loading State at full strength: opacity 1, the busy cursor, a ring whole and at least 3:1 */
const expectFullStrength = (measured: DrawnFocus, label: string, drawn: { width: number; offset: number } = RING): void => {
  const { opacity, cursor, ring, sides, contrast } = measured;
  expect.soft(opacity, `${label}: its opacity times its ancestors'`).toBe(1);
  expect.soft(contrast.lowest, `${label}: its ring ${contrast.ring} against ${contrast.surface}, at its lowest of ${String(contrast.samples)} points`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
  expect.soft({ style: ring.style, width: ring.width, reach: ring.reach }, `${label}: its ring`).toEqual({ style: 'solid', width: drawn.width, reach: drawn.width + drawn.offset });
  for (const side of sides) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
  expect.soft(cursor, `${label}: its cursor`).toBe('wait');
};

/**
 * A press of the pointer on the middle of `locator`, as a person makes it. Playwright's click() waits
 * for a button to be enabled, and takes an aria-disabled one for disabled
 */
const pressWithThePointer = async (locator: Locator): Promise<void> => {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('The control to press is not on the screen');
  }
  await locator.page().mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};

/**
 * Whether `locator` is under the pointer, and its color `property` there once its own transitions have
 * ended: a hover change read mid-transition could still be near the color at rest
 */
const underThePointer = (locator: Locator, property: 'background-color' | 'border-top-color' | 'color') => () =>
  locator.evaluate(async (element, name) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
    return { hovered: element.matches(':hover'), color: getComputedStyle(element).getPropertyValue(name) };
  }, property);

/**
 * `locator` held down by the pointer, as drawn once its own transitions have ended: whether it is
 * `:active`, its scale and its fill. A press change read mid-transition could still be near the rest
 */
const whilePressed = async (locator: Locator): Promise<{ active: boolean; scale: string; fill: string }> => {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('The control to press is not on the screen');
  }
  const mouse = locator.page().mouse;
  await mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await mouse.down();
  try {
    return await locator.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
      const style = getComputedStyle(element);
      return { active: element.matches(':active'), scale: style.scale, fill: style.backgroundColor };
    });
  } finally {
    await mouse.up();
  }
};

/**
 * How far, in CSS pixels to a tenth, each of the sheet's footer buttons reaches past the sheet's
 * content box (its border box less its padding), where the name and the swatches line up: 0 within
 * it. A busy name must not push a button past it, at 320 px too
 */
const pastTheContentBox = async (view: CategoryManagerPage, buttons: Record<string, Locator>): Promise<Record<string, number>> => {
  const content = await view.getSheet().evaluate((sheet) => {
    const style = getComputedStyle(sheet);
    const box = sheet.getBoundingClientRect();
    return { left: box.left + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.paddingRight) };
  });
  const past: Record<string, number> = {};
  for (const [name, button] of Object.entries(buttons)) {
    const box = await button.boundingBox();
    if (!box) {
      throw new Error(`${name} is not on the screen`);
    }
    past[name] = Math.round(Math.max(0, content.left - box.x, box.x + box.width - content.right) * 10) / 10;
  }
  return past;
};

/**
 * How far, in CSS pixels to a tenth, each part of the editor's header (Cancel, the heading, Save)
 * reaches over the next one or past the header's content box: 0 when none does. "Saving…" and its
 * spinner must not push Save over the heading or out of the header, at 320 px too. Also how far the
 * heading's center is from the header's, negative to the left
 */
const editorHeaderOverlaps = (sheet: Locator): Promise<Record<string, number>> =>
  sheet.locator('header').evaluate((header) => {
    const style = getComputedStyle(header);
    const box = header.getBoundingClientRect();
    const left = box.left + parseFloat(style.paddingLeft);
    const right = box.right - parseFloat(style.paddingRight);
    const [cancel, heading, save] = Array.from(header.children).map((child) => child.getBoundingClientRect());
    const tenth = (value: number): number => Math.round(value * 10) / 10;
    const past = (value: number): number => tenth(Math.max(0, value));
    return {
      'Cancel past the left': past(left - cancel.left),
      'Cancel over the heading': past(cancel.right - heading.left),
      'the heading over Save': past(heading.right - save.left),
      'Save past the right': past(save.right - right),
      'heading off center': tenth((heading.left + heading.right - box.left - box.right) / 2)
    };
  });

/**
 * The opacity of `locator`'s element times every ancestor's: under 1, it is drawn dimmed. Read once the
 * page's finite animations have ended, as `focusedAsDrawn` reads it: an entrance still running (the new
 * Category row pops in from opacity 0 in 400 ms) is not a dimmed control (My-Prompt-Manager-ppxx)
 */
const opacityDown = async (locator: Locator): Promise<number> => {
  await animationsDone(locator.page());
  return locator.evaluate((element) => {
    let product = 1;
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      product *= Number(getComputedStyle(node).opacity);
    }
    return product;
  });
};

test.describe('Busy buttons that keep the keyboard', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`Import while it restores a Backup (${surface.name}, ${theme}): the spinner, aria-disabled, the keyboard on it at full strength, its ring whole and 3:1 or more; a press does nothing; then the Backup restored`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, settings: { theme } });
        await open(page, extensionId, surface, theme);
        await page.getByTestId('tab-settings').click();
        await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
        let fileChoosers = 0;
        page.on('filechooser', () => { fileChoosers += 1; });

        // A keyboard user on Import, Enter, then the Backup chosen
        const importButton = page.getByRole('button', { name: 'Import', exact: true });
        await importButton.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await importButton.focus();
        await holdNextWriteOf(page, 'prompts');
        const chooser = page.waitForEvent('filechooser');
        await page.keyboard.press('Enter');
        await (await chooser).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(BACKUP)) });
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        // Measured first, as the focused element: a dimmed build reports its ratio here
        const measured = await measureFocused(page, `Import busy (${surface.name}, ${theme})`);
        const busy = page.getByRole('button', { name: 'Importing...' });
        await expect(busy).toBeFocused();
        await expect(busy).toHaveAttribute('aria-disabled', 'true');
        expect(await busy.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(busy.locator('.animate-spin')).toBeVisible();
        expectFullStrength(measured, `Import busy (${surface.name}, ${theme})`);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `import-busy-${surface.name}-${theme}.png`) });

        // No hover change, and a press does nothing: no file chooser, no other write, the keyboard kept
        await readWhileHovering(busy, underThePointer(busy, 'background-color')).toEqual({ hovered: true, color: COLORS[theme].card });
        await pressWithThePointer(busy);
        await page.keyboard.press('Enter');
        await expect(busy).toBeFocused();
        expect(fileChoosers).toBe(1);
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });
        expect(await storage.getPrompts()).toHaveLength(PROMPTS.length);

        await releaseTheHeldWrite(page);

        await expect(page.getByRole('status').filter({ hasText: 'Backup imported' })).toBeVisible();
        await expect(importButton).toBeFocused();
        await expect(importButton).not.toHaveAttribute('aria-disabled');
        expect(await storage.getPrompts()).toHaveLength(PROMPTS.length + 1);
        expect(fileChoosers).toBe(1);
      });

      test(`a starter Category while it is created (${surface.name}, ${theme}): the spinner, aria-disabled, the keyboard on it at full strength, its ring whole and 3:1 or more; a press on it or another does nothing; then the list`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await open(page, extensionId, surface, theme);
        await page.getByTestId('tab-categories').click();
        const empty = page.getByTestId('categories-empty');
        await expect(empty).toBeVisible();

        // A keyboard user on Work, Enter
        const work = empty.getByRole('button', { name: 'Create category Work' });
        await work.focus();
        await holdNextWriteOf(page, 'categories');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        const measured = await measureFocused(page, `Work busy (${surface.name}, ${theme})`);
        const busy = empty.getByRole('button', { name: 'Creating category Work...' });
        await expect(busy).toBeFocused();
        await expect(busy).toHaveAttribute('aria-disabled', 'true');
        expect(await busy.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(busy.locator('.animate-spin')).toBeVisible();
        expectFullStrength(measured, `Work busy (${surface.name}, ${theme})`);
        // The other starters wait too, at full strength
        const writing = empty.getByRole('button', { name: 'Create category Writing' });
        await expect(writing).toHaveAttribute('aria-disabled', 'true');
        await expect(writing).toHaveCSS('opacity', '1');
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `starter-busy-${surface.name}-${theme}.png`) });

        // No hover change, and a press does nothing: no second Category written, the keyboard kept
        await readWhileHovering(busy, underThePointer(busy, 'border-top-color')).toEqual({ hovered: true, color: COLORS[theme].border });
        await pressWithThePointer(busy);
        await page.keyboard.press('Enter');
        await pressWithThePointer(writing);
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });
        // The keyboard reaches the busy starter: Writing, then Shift+Tab
        await page.keyboard.press('Shift+Tab');
        await expect(busy).toBeFocused();

        await releaseTheHeldWrite(page);

        await expect(page.getByTestId('category-row')).toHaveCount(2);
        await expect(page.getByRole('button', { name: 'Add category' })).toBeFocused();
        expect((await storage.getCategories()).map((category) => category.name).sort()).toEqual(['Uncategorized', 'Work']);
        expect((await heldWrites(page))?.writes).toBe(1);
      });

      test(`"Open in" while the mode chosen is saved (${surface.name}, ${theme}): the spinner, every radio aria-disabled and at full strength, the keyboard on the one moved to, its ring whole and 3:1 or more; a press or an arrow does nothing; then the mode saved, locked a while, then free`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await open(page, extensionId, surface, theme);
        await page.getByTestId('tab-settings').click();
        await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

        // A keyboard user on Popup, the mode chosen, ArrowRight: the keyboard and the choice move to Side panel
        const modes = page.getByRole('radiogroup', { name: 'Open in' });
        const popup = modes.getByRole('radio', { name: 'Popup' });
        const sidePanel = modes.getByRole('radio', { name: 'Side panel' });
        await expect(popup).toHaveAttribute('aria-checked', 'true');
        await popup.focus();
        await holdNextWriteOf(page, 'interfaceMode');
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        // Measured first, as the focused element: a dimmed build reports its ratio here
        const label = `Side panel busy (${surface.name}, ${theme})`;
        const measured = await measureFocused(page, label);
        await expect(sidePanel).toBeFocused();
        await expect(modes).toHaveAttribute('aria-disabled', 'true');
        await expect(page.getByTestId('interface-mode-spinner')).toBeVisible();
        expectFullStrength(measured, label);
        // Every radio waits, at full strength, none dimmed
        for (const [name, radio] of [['Popup', popup], ['Side panel', sidePanel]] as const) {
          await expect(radio, name).toHaveAttribute('aria-disabled', 'true');
          expect(await radio.evaluate((element) => (element as HTMLButtonElement).disabled), name).toBe(false);
          expect.soft(await opacityDown(radio), `${name} (${surface.name}, ${theme}): its opacity times its ancestors'`).toBe(1);
          await expect.soft(radio, name).toHaveCSS('cursor', 'wait');
        }
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `open-in-busy-${surface.name}-${theme}.png`) });

        // No hover change, and an arrow or a press does nothing: no other write, the keyboard kept until the pointer takes it
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Home');
        await expect(sidePanel).toBeFocused();
        await readWhileHovering(sidePanel, underThePointer(sidePanel, 'color')).toEqual({ hovered: true, color: COLORS[theme].tertiary });
        await pressWithThePointer(sidePanel);
        await expect(sidePanel).toBeFocused();
        await pressWithThePointer(popup);
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });
        await expect(popup).toHaveAttribute('aria-checked', 'true');

        await releaseTheHeldWrite(page);

        // Saved: Side panel chosen, the control still locked a while, the spinner beside it, every radio at full strength
        await expect(sidePanel).toHaveAttribute('aria-checked', 'true');
        expect(await modes.getAttribute('aria-disabled'), `"Open in" locked after the save (${surface.name}, ${theme})`).toBe('true');
        for (const [name, radio] of [['Popup', popup], ['Side panel', sidePanel]] as const) {
          expect.soft(await opacityDown(radio), `${name} locked after the save (${surface.name}, ${theme}): its opacity times its ancestors'`).toBe(1);
        }
        await expect(page.getByTestId('interface-mode-spinner')).toBeVisible();
        await expect.poll(async () => (await storage.get<{ interfaceMode?: string }>('interfaceMode')).interfaceMode).toBe('sidepanel');

        // Then free: the radios take the pointer cursor back
        await expect(modes).not.toHaveAttribute('aria-disabled', { timeout: 10_000 });
        await expect(sidePanel).not.toHaveAttribute('aria-disabled');
        await expect(sidePanel).toHaveCSS('cursor', 'pointer');
        expect((await heldWrites(page))?.writes).toBe(1);
      });
    }
  }

  for (const theme of ONE_THEME) {
    for (const surface of SURFACES) {
      test(`"Open in" when the mode chosen is not saved (${surface.name}, ${theme}): the control free again, the keyboard still in it, the Notification whole, the choice storage holds; then the next choice saved`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Failed to save interface mode', 'the test refuses the held write of the mode, as Chrome refuses a write');
        await seedLibrary(storage, { settings: { theme } });
        await open(page, extensionId, surface, theme);
        await page.getByTestId('tab-settings').click();
        await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

        // A keyboard user on Popup, the mode chosen, ArrowRight: Side panel is saved, and Chrome refuses the write
        const modes = page.getByRole('radiogroup', { name: 'Open in' });
        const popup = modes.getByRole('radio', { name: 'Popup' });
        const sidePanel = modes.getByRole('radio', { name: 'Side panel' });
        const spinner = page.getByTestId('interface-mode-spinner');
        await expect(popup).toHaveAttribute('aria-checked', 'true');
        await popup.focus();
        await holdNextWriteOf(page, 'interfaceMode');
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);
        await expect(modes).toHaveAttribute('aria-disabled', 'true');
        await expect(spinner).toBeVisible();

        await refuseTheHeldWrite(page);

        // The Notification says so, its message whole, with the name of the control
        const notification = page.getByRole('alert');
        await expect(notification).toBeVisible();
        await expect(notification.getByTestId('toast-message')).toHaveText("Couldn't save the setting");
        await expect(notification.getByTestId('toast-sub')).toHaveText('Open in');
        // Measured once its entrance has ended: the message whole; how much of the sub the room leaves, noted
        await notification.evaluate(async (element) => {
          await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined)));
        });
        const widths = (testId: string) => notification.getByTestId(testId).evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
        const message = await widths('toast-message');
        const sub = await widths('toast-sub');
        test.info().annotations.push({ type: 'notification', description: JSON.stringify({ surface: surface.name, theme, message, sub }) });
        expect.soft(message.scroll, `the message cut (${surface.name}, ${theme}): ${JSON.stringify(message)}`).toBeLessThanOrEqual(message.client);
        // Free with it: the group and every radio, the spinner gone, the pointer cursor back
        await expect(modes).not.toHaveAttribute('aria-disabled');
        for (const [name, radio] of [['Popup', popup], ['Side panel', sidePanel]] as const) {
          await expect(radio, name).not.toHaveAttribute('aria-disabled');
          await expect(radio, name).toHaveCSS('cursor', 'pointer');
        }
        await expect(spinner).toBeHidden();
        // The choice storage holds, Popup, and the keyboard still on the radio it moved to
        await expect(popup).toHaveAttribute('aria-checked', 'true');
        await expect(sidePanel).toHaveAttribute('aria-checked', 'false');
        await expect(sidePanel).toBeFocused();
        expect((await storage.get<{ interfaceMode?: string }>('interfaceMode')).interfaceMode).toBe('popup');
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `open-in-failed-${surface.name}-${theme}.png`) });

        // The next choice is taken, and saved: Space on Side panel
        await page.keyboard.press('Space');
        await expect(sidePanel).toHaveAttribute('aria-checked', 'true');
        await expect.poll(async () => (await storage.get<{ interfaceMode?: string }>('interfaceMode')).interfaceMode).toBe('sidepanel');
        expect((await heldWrites(page))?.writes).toBe(2);
      });
    }
  }

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      // My-Prompt-Manager-6bvn: every switch of AI sites was disabled while any change saved, and Space on
      // one left the keyboard on the document
      test(`a switch of AI sites while its change saves (${surface.name}, ${theme}): the spinner in its knob, aria-disabled and never disabled, the keyboard on it at full strength, its ring whole and 3:1 or more, never on the document; Space or a press does nothing; the other switches and "Open in" free; then saved`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [] } });
        await open(page, extensionId, surface, theme);
        await page.getByTestId('tab-settings').click();
        await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

        const claude = page.getByRole('switch', { name: 'Claude', exact: true });
        const chatGpt = page.getByRole('switch', { name: 'ChatGPT', exact: true });
        const debugMode = page.getByRole('switch', { name: 'Debug mode', exact: true });
        const modes = page.getByRole('radiogroup', { name: 'Open in' });
        const spinner = claude.getByTestId('switch-spinner');
        await expect(claude).toHaveAttribute('aria-checked', 'false');

        // A keyboard user on Claude's switch, off: Space turns it on, its write held
        await claude.focus();
        await holdNextWriteOf(page, 'promptLibrarySettings');
        await watchTheKeyboard(page);
        await page.keyboard.press('Space');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        // Measured first, as the focused element: a build that takes the keyboard off it fails here
        const label = `Claude's switch busy (${surface.name}, ${theme})`;
        const measured = await measureFocused(page, label);
        await expect(claude).toBeFocused();
        await expect(claude).toHaveAttribute('aria-disabled', 'true');
        expect(await claude.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(spinner).toBeVisible();
        // Still as storage has it, until its change is saved
        await expect(claude).toHaveAttribute('aria-checked', 'false');
        expectFullStrength(measured, label);
        // The others free: no other switch waits, nor "Open in"
        for (const [name, free] of [['ChatGPT', chatGpt], ['Debug mode', debugMode]] as const) {
          await expect(free, name).not.toHaveAttribute('aria-disabled');
          await expect(free, name).toBeEnabled();
          expect.soft(await opacityDown(free), `${name} (${surface.name}, ${theme}): its opacity times its ancestors'`).toBe(1);
        }
        await expect(modes).not.toHaveAttribute('aria-disabled');
        await claude.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `switch-busy-${surface.name}-${theme}.png`) });

        // Space again, or a press: the switch stays busy, the keyboard on it
        await page.keyboard.press('Space');
        await pressWithThePointer(claude);
        await expect(claude).toBeFocused();
        await expect(claude).toHaveAttribute('aria-disabled', 'true');
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        await releaseTheHeldWrite(page);

        // Saved: on, free again, the spinner gone, the keyboard still on it
        await expect(claude).toHaveAttribute('aria-checked', 'true');
        await expect(claude).not.toHaveAttribute('aria-disabled');
        await expect(spinner).toBeHidden();
        await expect(claude).toHaveCSS('cursor', 'pointer');
        await expect(claude).toBeFocused();
        await expectNeverOnTheDocument(page, "Claude's switch");
        await expect.poll(async () => {
          const stored = await storage.get<{ promptLibrarySettings?: { enabledSites?: string[] } }>('promptLibrarySettings');
          return stored.promptLibrarySettings?.enabledSites?.includes('claude.ai');
        }).toBe(true);
      });

      test(`Create in the Category sheet while the Category is created (${surface.name}, ${theme}): the spinner and "Creating...", aria-disabled, the keyboard on it at full strength, its ring whole and 3:1 or more, no hover or press change; a press does nothing; then the Category`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme);
        const view = new CategoryManagerPage(page);
        await view.openFromLibrary();
        await view.openCreateSheet();
        await view.fillSheetName('Travel');

        // A keyboard user on Create, Enter
        const sheet = view.getSheet();
        await sheet.getByRole('button', { name: 'Create', exact: true }).focus();
        await holdNextWriteOf(page, 'categories');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        // Measured first, as the focused element: a dimmed build reports its ratio here
        const label = `Create busy (${surface.name}, ${theme})`;
        const measured = await measureFocused(page, label);
        const busy = sheet.getByRole('button', { name: 'Creating...', exact: true });
        await expect(busy).toBeFocused();
        await expect(busy).toHaveAttribute('aria-disabled', 'true');
        expect(await busy.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(busy.locator('.animate-spin')).toBeVisible();
        expectFullStrength(measured, label, SHEET_RING);
        // Its busy name and Cancel stay within the sheet's content box, at 320 px too
        await expect.poll(() => pastTheContentBox(view, { Cancel: sheet.getByRole('button', { name: 'Cancel', exact: true }), 'Creating...': busy }), `${label}: px past the sheet's content box`)
          .toEqual({ Cancel: 0, 'Creating...': 0 });
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `sheet-create-busy-${surface.name}-${theme}.png`) });

        // No hover or press change, and a press does nothing: no second write, the keyboard kept
        await readWhileHovering(busy, underThePointer(busy, 'background-color')).toEqual({ hovered: true, color: COLORS[theme].accent });
        expect(await whilePressed(busy), `${label}: pressed`).toEqual({ active: true, scale: 'none', fill: COLORS[theme].accent });
        await pressWithThePointer(busy);
        await page.keyboard.press('Enter');
        await expect(busy).toBeFocused();
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        await releaseTheHeldWrite(page);

        await view.expectSheetClosed();
        await view.expectCategoryExists('Travel');
        await expect(page.getByRole('button', { name: 'Add category', exact: true })).toBeFocused();
        expect((await heldWrites(page))?.writes).toBe(1);
      });

      test(`Save in the Category sheet while the Category is saved (${surface.name}, ${theme}): the spinner and "Saving...", aria-disabled, the keyboard on it at full strength, its ring whole and 3:1 or more, no hover or press change, Delete waiting with it; a press does nothing; then the Category saved`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme);
        const view = new CategoryManagerPage(page);
        await view.openFromLibrary();
        await view.openEditSheet('Writing');
        await view.fillSheetName('Writing notes');

        // A keyboard user on Save, Enter
        const sheet = view.getSheet();
        await sheet.getByRole('button', { name: 'Save', exact: true }).focus();
        await holdNextWriteOf(page, 'categories');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        const label = `Save busy (${surface.name}, ${theme})`;
        const measured = await measureFocused(page, label);
        const busy = sheet.getByRole('button', { name: 'Saving...', exact: true });
        await expect(busy).toBeFocused();
        await expect(busy).toHaveAttribute('aria-disabled', 'true');
        expect(await busy.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(busy.locator('.animate-spin')).toBeVisible();
        expectFullStrength(measured, label, SHEET_RING);
        // Delete waits with it, at full strength, with no spinner
        const remove = sheet.getByRole('button', { name: 'Delete', exact: true });
        await expect(remove).toHaveAttribute('aria-disabled', 'true');
        expect.soft(await opacityDown(remove), `Delete waiting (${surface.name}, ${theme}): its opacity times its ancestors'`).toBe(1);
        await expect.soft(remove).toHaveCSS('cursor', 'wait');
        await expect(remove.locator('.animate-spin')).toHaveCount(0);
        // Its busy name and the buttons beside it stay within the sheet's content box, at 320 px too
        await expect.poll(() => pastTheContentBox(view, { Delete: remove, Cancel: sheet.getByRole('button', { name: 'Cancel', exact: true }), 'Saving...': busy }), `${label}: px past the sheet's content box`)
          .toEqual({ Delete: 0, Cancel: 0, 'Saving...': 0 });
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `sheet-save-busy-${surface.name}-${theme}.png`) });

        // No hover or press change, and a press on it or on Delete does nothing: no other write, the keyboard kept
        await readWhileHovering(busy, underThePointer(busy, 'background-color')).toEqual({ hovered: true, color: COLORS[theme].accent });
        expect(await whilePressed(busy), `${label}: pressed`).toEqual({ active: true, scale: 'none', fill: COLORS[theme].accent });
        await pressWithThePointer(busy);
        await page.keyboard.press('Enter');
        await expect(busy).toBeFocused();
        await pressWithThePointer(remove);
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        await releaseTheHeldWrite(page);

        await view.expectSheetClosed();
        await view.expectCategoryExists('Writing notes');
        await expect(view.getEditButton('Writing notes')).toBeFocused();
        expect((await storage.getCategories()).map((category) => category.name).sort()).toEqual(['Research', 'Uncategorized', 'Writing notes']);
        expect((await heldWrites(page))?.writes).toBe(1);
      });

      test(`Delete in the Category sheet while the Category is deleted (${surface.name}, ${theme}): the spinner and "Deleting...", aria-disabled, the keyboard on it at full strength, its ring whole and 3:1 or more, no hover or press change, Save waiting with it; a press does nothing; then the Category deleted`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme);
        const view = new CategoryManagerPage(page);
        await view.openFromLibrary();
        await view.openEditSheet('Writing');

        // A keyboard user on Delete, Enter: the Notifications are on, so it deletes at once
        const sheet = view.getSheet();
        await sheet.getByRole('button', { name: 'Delete', exact: true }).focus();
        await holdNextWriteOf(page, 'categories');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        const label = `Delete busy (${surface.name}, ${theme})`;
        const measured = await measureFocused(page, label);
        const busy = sheet.getByRole('button', { name: 'Deleting...', exact: true });
        await expect(busy).toBeFocused();
        await expect(busy).toHaveAttribute('aria-disabled', 'true');
        expect(await busy.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(busy.locator('.animate-spin')).toBeVisible();
        expectFullStrength(measured, label, SHEET_RING);
        // Save waits with it, in its full colors, with no spinner
        const save = sheet.getByRole('button', { name: 'Save', exact: true });
        await expect(save).toHaveAttribute('aria-disabled', 'true');
        expect.soft(await opacityDown(save), `Save waiting (${surface.name}, ${theme}): its opacity times its ancestors'`).toBe(1);
        await expect.soft(save).toHaveCSS('cursor', 'wait');
        await expect.soft(save).toHaveCSS('background-color', COLORS[theme].accent);
        await expect(save.locator('.animate-spin')).toHaveCount(0);
        // Its busy name and the buttons beside it stay within the sheet's content box, at 320 px too
        await expect.poll(() => pastTheContentBox(view, { 'Deleting...': busy, Cancel: sheet.getByRole('button', { name: 'Cancel', exact: true }), Save: save }), `${label}: px past the sheet's content box`)
          .toEqual({ 'Deleting...': 0, Cancel: 0, Save: 0 });
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `sheet-delete-busy-${surface.name}-${theme}.png`) });

        // No hover or press change, and a press on it or on Save does nothing: no other write, the keyboard kept
        await readWhileHovering(busy, underThePointer(busy, 'background-color')).toEqual({ hovered: true, color: NO_FILL });
        expect(await whilePressed(busy), `${label}: pressed`).toEqual({ active: true, scale: 'none', fill: NO_FILL });
        await pressWithThePointer(busy);
        await page.keyboard.press('Enter');
        await expect(busy).toBeFocused();
        await pressWithThePointer(save);
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        await releaseTheHeldWrite(page);

        await view.expectSheetClosed();
        await view.expectNotification('Category deleted', 'Writing');
        await view.expectCategoryNotExists('Writing');
        await expect(view.getEditButton('Research')).toBeFocused();
        expect((await storage.getCategories()).map((category) => category.name).sort()).toEqual(['Research', 'Uncategorized']);
        expect((await heldWrites(page))?.writes).toBe(1);
      });

      test(`Cancel, Close and the backdrop of the Category sheet while the Category is saved (${surface.name}, ${theme}): Cancel and Close aria-disabled, the keyboard on them at full strength, their rings whole and 3:1 or more, the busy cursor, no hover or press change, in GrayText in forced colors; the backdrop's cursor busy too; a press does nothing; refused, they are free again and Cancel closes the sheet`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme);
        const view = new CategoryManagerPage(page);
        await view.openFromLibrary();
        await view.openEditSheet('Writing');
        await view.fillSheetName('Writing notes');

        // A keyboard user on Save, Enter, then Shift+Tab to Cancel while the Category is saved
        const sheet = view.getSheet();
        const cancel = sheet.getByRole('button', { name: 'Cancel', exact: true });
        const close = sheet.getByRole('button', { name: 'Close', exact: true });
        const backdrop = view.getSheetBackdrop();
        await sheet.getByRole('button', { name: 'Save', exact: true }).focus();
        await holdNextWriteOf(page, 'categories');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);
        await expect(sheet.getByRole('button', { name: 'Saving...', exact: true })).toBeFocused();
        await page.keyboard.press('Shift+Tab');

        // Each measured first, as the focused element: a dimmed build reports its ratio here
        const cancelLabel = `Cancel waiting (${surface.name}, ${theme})`;
        const cancelMeasured = await measureFocused(page, cancelLabel);
        await expect(cancel).toBeFocused();
        expectFullStrength(cancelMeasured, cancelLabel);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `sheet-cancel-busy-${surface.name}-${theme}.png`) });
        await close.focus();
        const closeLabel = `Close waiting (${surface.name}, ${theme})`;
        const closeMeasured = await measureFocused(page, closeLabel);
        expectFullStrength(closeMeasured, closeLabel);
        for (const [name, dismissal] of [['Cancel', cancel], ['Close', close]] as const) {
          await expect(dismissal, name).toHaveAttribute('aria-disabled', 'true');
          expect(await dismissal.evaluate((element) => (element as HTMLButtonElement).disabled), name).toBe(false);
          await expect(dismissal.locator('.animate-spin'), name).toHaveCount(0);
        }

        // No hover or press change on either, the backdrop's cursor busy, and a press on any of them does nothing
        for (const [name, dismissal] of [['Cancel', cancel], ['Close', close]] as const) {
          await readWhileHovering(dismissal, underThePointer(dismissal, 'background-color')).toEqual({ hovered: true, color: COLORS[theme].card });
          expect(await whilePressed(dismissal), `${name} waiting (${surface.name}, ${theme}): pressed`).toEqual({ active: true, scale: 'none', fill: COLORS[theme].card });
        }
        await expect(backdrop).toHaveCSS('cursor', 'wait');
        // Near its top-left corner, clear of the panel and of the Notification at the top center
        const backdropBox = await backdrop.boundingBox();
        if (!backdropBox) {
          throw new Error('The backdrop is not on the screen');
        }
        await page.mouse.click(backdropBox.x + 8, backdropBox.y + 8);
        // The keyboard kept: Enter on each does nothing
        await close.focus();
        await page.keyboard.press('Enter');
        await expect(close).toBeFocused();
        await cancel.focus();
        await page.keyboard.press('Enter');
        await expect(cancel).toBeFocused();
        await expect(sheet).toHaveClass(/animate-category-sheet-in/);
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        // In forced colors, Cancel and Close draw their label and border in GrayText, as a disabled button
        await emulateForcedColors(page, theme);
        const { grayText } = await systemColors(page);
        for (const [name, dismissal] of [['Cancel', cancel], ['Close', close]] as const) {
          await expect.soft(dismissal, `${name} in forced colors (${surface.name}, ${theme})`).toHaveCSS('color', grayText);
          await expect.soft(dismissal, `${name}'s border in forced colors (${surface.name}, ${theme})`).toHaveCSS('border-top-color', grayText);
        }
        // The color transitions still run there: shot once they have ended (Saving...'s lasts 200 ms)
        await animationsDone(page);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `sheet-cancel-busy-forced-colors-${surface.name}-${theme}.png`) });
        await page.emulateMedia({ forcedColors: 'none' });

        await refuseTheHeldWrite(page);

        // Refused: the reason under the name with the idle Save, Cancel and Close free again, the keyboard still on Cancel
        await expect(sheet.getByRole('alert')).toBeVisible();
        await expect(sheet.getByRole('button', { name: 'Save', exact: true })).not.toHaveAttribute('aria-disabled');
        for (const [name, dismissal] of [['Cancel', cancel], ['Close', close]] as const) {
          await expect(dismissal, name).not.toHaveAttribute('aria-disabled');
          await expect(dismissal, name).not.toHaveCSS('cursor', 'wait');
        }
        await expect(backdrop).not.toHaveCSS('cursor', 'wait');
        await expect(cancel).toBeFocused();
        await page.keyboard.press('Enter');

        await view.expectSheetClosed();
        await expect(view.getEditButton('Writing')).toBeFocused();
        expect((await storage.getCategories()).map((category) => category.name).sort()).toEqual(['Research', 'Uncategorized', 'Writing']);
        expect((await heldWrites(page))?.writes).toBe(1);
      });

      test(`Clear History in Analytics' Clear history dialog while the usage history is cleared (${surface.name}, ${theme}): the spinner and "Clearing...", aria-disabled, the keyboard on it at full strength, its ring whole and 3:1 or more, never on the document, no hover change; Cancel waiting with it the same way, in GrayText in forced colors, the backdrop's cursor busy; a press, Enter, Escape or a click of the backdrop does nothing; then the history cleared`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, settings: { theme } });
        await seedUsageHistory(storage, USES);
        await open(page, extensionId, surface, theme);
        const analytics = new AnalyticsPage(page);
        await analytics.navigateToAnalyticsTab();

        // A keyboard user on Clear history, Enter, then Tab from Cancel to Clear History and Enter
        const opener = analytics.getClearHistoryButton();
        await opener.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await opener.focus();
        await page.keyboard.press('Enter');
        const dialog = analytics.getClearHistoryModal();
        const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
        const backdrop = page.getByTestId('modal-backdrop');
        await expect(cancel).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(dialog.getByRole('button', { name: 'Clear History', exact: true })).toBeFocused();
        /** The width of each of the dialog's buttons, to a tenth of a CSS pixel */
        const widths = (): Promise<number[]> =>
          dialog.evaluate((panel) => Array.from(panel.querySelectorAll('button')).map((button) => Math.round(button.getBoundingClientRect().width * 10) / 10));
        const idleWidths = await widths();
        await holdNextWriteOf(page, 'usageHistory');
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        // Measured first, as the focused element: a dimmed build reports its ratio here
        const label = `Clear History busy (${surface.name}, ${theme})`;
        const measured = await measureFocused(page, label);
        const busy = dialog.getByRole('button', { name: 'Clearing...', exact: true });
        await expect(busy).toBeFocused();
        await expect(busy).toHaveAttribute('aria-disabled', 'true');
        expect(await busy.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(busy.locator('.animate-spin')).toBeVisible();
        expectFullStrength(measured, label, SHEET_RING);
        // Cancel waits with it, at full strength, with no spinner; the backdrop's cursor busy too
        await expect(cancel).toHaveAttribute('aria-disabled', 'true');
        expect(await cancel.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        expect.soft(await opacityDown(cancel), `Cancel waiting (${surface.name}, ${theme}): its opacity times its ancestors'`).toBe(1);
        await expect.soft(cancel).toHaveCSS('cursor', 'wait');
        await expect(cancel.locator('.animate-spin')).toHaveCount(0);
        await expect(backdrop).toHaveCSS('cursor', 'wait');
        // "Clearing..." and its spinner fit their button, both buttons keep their widths and stay in the
        // panel's content box, at 320 px too
        expect(await widths(), `${label}: the widths of Cancel and Clearing..., as before the press`).toEqual(idleWidths);
        const fit = await dialog.evaluate((panel) => {
          const style = getComputedStyle(panel);
          const box = panel.getBoundingClientRect();
          const [left, right] = [box.left + parseFloat(style.paddingLeft), box.right - parseFloat(style.paddingRight)];
          return Array.from(panel.querySelectorAll('button')).map((button) => {
            const edge = button.getBoundingClientRect();
            return {
              name: button.textContent,
              width: Math.round(edge.width * 10) / 10,
              overflow: button.scrollWidth - button.clientWidth,
              past: Math.round(Math.max(0, left - edge.left, edge.right - right) * 10) / 10
            };
          });
        });
        test.info().annotations.push({ type: 'clear-history-fit', description: JSON.stringify({ label, idleWidths, fit }) });
        expect(fit.map(({ name, overflow, past }) => ({ name, overflow, past })), `${label}: overflow within each button, px past the panel's content box`)
          .toEqual([{ name: 'Cancel', overflow: 0, past: 0 }, { name: 'Clearing...', overflow: 0, past: 0 }]);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `clear-history-busy-${surface.name}-${theme}.png`) });

        // No hover change, and a press or Enter does nothing: no second write, the keyboard kept
        await readWhileHovering(busy, underThePointer(busy, 'background-color')).toEqual({ hovered: true, color: DANGER });
        await pressWithThePointer(busy);
        await page.keyboard.press('Enter');
        await expect(busy).toBeFocused();

        // Shift+Tab to Cancel, which keeps the keyboard at full strength; a press, Enter or Escape leaves the dialog open
        await page.keyboard.press('Shift+Tab');
        const cancelLabel = `Cancel waiting (${surface.name}, ${theme})`;
        const cancelMeasured = await measureFocused(page, cancelLabel);
        await expect(cancel).toBeFocused();
        expectFullStrength(cancelMeasured, cancelLabel);
        await readWhileHovering(cancel, underThePointer(cancel, 'background-color')).toEqual({ hovered: true, color: COLORS[theme].card });
        await pressWithThePointer(cancel);
        await page.keyboard.press('Enter');
        await page.keyboard.press('Escape');
        await expect(cancel).toBeFocused();
        await expect(dialog).toBeVisible();
        // From Enter on Clear History to here, the keyboard was never on the document
        await expectNeverOnTheDocument(page, 'Clearing... and Cancel while the history is cleared');

        // A click of the backdrop, near its top-left corner, clear of the panel, leaves the dialog open
        const backdropBox = await backdrop.boundingBox();
        if (!backdropBox) {
          throw new Error('The backdrop is not on the screen');
        }
        await page.mouse.click(backdropBox.x + 8, backdropBox.y + 8);
        await expect(dialog).toBeVisible();
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        // In forced colors, Clearing... and Cancel draw their label in GrayText, and Cancel its border, as a disabled button
        await emulateForcedColors(page, theme);
        const { grayText } = await systemColors(page);
        await expect.soft(busy, `Clearing... in forced colors (${surface.name}, ${theme})`).toHaveCSS('color', grayText);
        await expect.soft(cancel, `Cancel in forced colors (${surface.name}, ${theme})`).toHaveCSS('color', grayText);
        await expect.soft(cancel, `Cancel's border in forced colors (${surface.name}, ${theme})`).toHaveCSS('border-top-color', grayText);
        await animationsDone(page);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `clear-history-busy-forced-colors-${surface.name}-${theme}.png`) });
        await page.emulateMedia({ forcedColors: 'none' });

        await releaseTheHeldWrite(page);

        // Cleared: the dialog closes on the empty Analytics, the history empty in storage
        await expect(dialog).toBeHidden();
        await expect(page.getByTestId('stats-empty')).toBeVisible();
        expect(await storage.get<{ usageHistory: unknown[] }>('usageHistory')).toEqual({ usageHistory: [] });
        expect((await heldWrites(page))?.writes).toBe(1);
        // Clear history gone with the history, the Analytics content takes the keyboard, from the body where the
        // backdrop's click left it (My-Prompt-Manager-dwg7; analytics-clear-history.spec.ts holds it from the dialog)
        await expect(page.getByRole('main', { name: 'Analytics' })).toBeFocused();
      });

      test(`Save in the Prompt editor while the Prompt is saved (${surface.name}, ${theme}): the spinner and "Saving…", aria-disabled, the keyboard on it at full strength, its ring whole and 3:1 or more, no hover or press change; Cancel, the fields and the Category chips wait with it, keeping the keyboard, none dimmed; a press, Enter, Cmd+S or Escape does nothing; then the Prompt saved`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme);
        await new LibraryPage(page).clickAddNewPrompt();
        const sheet = page.getByTestId('editor-sheet');
        const editor = new PromptFormPage(page);
        await editor.expectCreateMode();
        await editor.fillTitle('Weekly report');
        await editor.fillContent('Summarize the week in five points.');

        // A keyboard user on Save, Enter
        const save = editor.getSaveButton();
        await save.focus();
        await holdNextWriteOf(page, 'prompts');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        // Measured first, as the focused element: a dimmed build reports its ratio here
        const label = `Editor Save busy (${surface.name}, ${theme})`;
        const measured = await measureFocused(page, label);
        const busy = sheet.getByRole('button', { name: 'Saving…', exact: true });
        await expect(busy).toBeFocused();
        await expect(busy).toHaveAttribute('aria-disabled', 'true');
        expect(await busy.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(busy.locator('.animate-spin')).toBeVisible();
        expectFullStrength(measured, label, SHEET_RING);
        // "Saving…" and its spinner stay within the header, clear of the heading, at 320 px too. There the
        // busy Save is wider than its third of the header, so the heading moves left to make room: noted
        const header = await editorHeaderOverlaps(sheet);
        test.info().annotations.push({ type: 'editor-header', description: JSON.stringify({ surface: surface.name, theme, ...header }) });
        const { 'heading off center': _offCenter, ...overlaps } = header;
        expect.soft(overlaps, `${label}: px over the next part or past the header`)
          .toEqual({ 'Cancel past the left': 0, 'Cancel over the heading': 0, 'the heading over Save': 0, 'Save past the right': 0 });
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `editor-save-busy-${surface.name}-${theme}.png`) });

        // No hover or press change, and a press, Enter or Cmd+S saves nothing more: the keyboard kept
        await readWhileHovering(busy, underThePointer(busy, 'background-color')).toEqual({ hovered: true, color: COLORS[theme].accent });
        expect(await whilePressed(busy), `${label}: pressed`).toEqual({ active: true, scale: 'none', fill: COLORS[theme].accent });
        await pressWithThePointer(busy);
        await busy.focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('ControlOrMeta+s');
        await expect(busy).toBeFocused();
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        // Cancel waits with it, reached from Save with Shift+Tab: Enter on it or Escape neither leaves nor asks
        await page.keyboard.press('Shift+Tab');
        const cancel = sheet.getByRole('button', { name: 'Cancel', exact: true });
        const cancelLabel = `Editor Cancel waiting (${surface.name}, ${theme})`;
        const cancelMeasured = await measureFocused(page, cancelLabel);
        await expect(cancel).toBeFocused();
        expectFullStrength(cancelMeasured, cancelLabel);
        await expect(cancel).toHaveAttribute('aria-disabled', 'true');
        expect(await cancel.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(cancel.locator('.animate-spin')).toHaveCount(0);
        await readWhileHovering(cancel, underThePointer(cancel, 'background-color')).toEqual({ hovered: true, color: NO_FILL });
        expect(await whilePressed(cancel), `${cancelLabel}: pressed`).toEqual({ active: true, scale: 'none', fill: NO_FILL });
        await cancel.focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Escape');
        await expect(cancel).toBeFocused();
        await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toHaveCount(0);

        // The fields keep the keyboard, read-only and never disabled, at full strength: typing changes nothing
        for (const [name, field] of [['Title', editor.getTitleInput()], ['Content', page.getByLabel('Content', { exact: true })]] as const) {
          await field.focus();
          await expect(field, name).toBeFocused();
          await expect(field, name).toHaveAttribute('readonly', '');
          expect(await field.evaluate((element) => (element as HTMLInputElement).disabled), name).toBe(false);
          expect.soft(await opacityDown(field), `${name} (${surface.name}, ${theme}): its opacity times its ancestors'`).toBe(1);
          await page.keyboard.type('x');
          await expect(field, name).toBeFocused();
        }
        await expect(editor.getTitleInput()).toHaveValue('Weekly report');
        await expect(page.getByLabel('Content', { exact: true })).toHaveValue('Summarize the week in five points.');

        // The Category chips wait, aria-disabled and at full strength: an arrow keeps the keyboard and the choice
        const chips = editor.getCategorySelect();
        const chosen = chips.getByRole('radio', { name: 'Uncategorized', exact: true });
        await expect(chips).toHaveAttribute('aria-disabled', 'true');
        await chosen.focus();
        await page.keyboard.press('ArrowRight');
        await expect(chosen).toBeFocused();
        await expect(chosen).toHaveAttribute('aria-checked', 'true');
        for (const radio of await chips.getByRole('radio').all()) {
          await expect(radio).toHaveAttribute('aria-disabled', 'true');
          expect(await radio.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
          expect.soft(await opacityDown(radio), `a Category chip (${surface.name}, ${theme}): its opacity times its ancestors'`).toBe(1);
          await expect.soft(radio).toHaveCSS('cursor', 'wait');
        }

        // In forced colors, Save and Cancel draw their label in GrayText, as a disabled button, and every
        // Category chip its label and its border, the chosen one included, whose border is its Category's
        // color outside forced colors; the keyboard back on Save
        await busy.focus();
        await emulateForcedColors(page, theme);
        const { grayText } = await systemColors(page);
        // The color transitions still run there: read and shot once they have ended (Save's lasts 300 ms)
        await animationsDone(page);
        for (const [name, control] of [['Saving…', busy], ['Cancel', cancel]] as const) {
          await expect.soft(control, `${name} in forced colors (${surface.name}, ${theme})`).toHaveCSS('color', grayText);
        }
        for (const radio of await chips.getByRole('radio').all()) {
          const name = `the chip ${await radio.getAttribute('title') ?? ''}${await radio.getAttribute('aria-checked') === 'true' ? ', chosen,' : ''} in forced colors (${surface.name}, ${theme})`;
          await expect.soft(radio, name).toHaveCSS('color', grayText);
          await expect.soft(radio, `${name}: its border`).toHaveCSS('border-top-color', grayText);
        }
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `editor-save-busy-forced-colors-${surface.name}-${theme}.png`) });
        await page.emulateMedia({ forcedColors: 'none' });
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        await releaseTheHeldWrite(page);

        // Saved, then the editor leaves with its Notification, the Prompt in storage
        await expect(page.getByTestId('toast')).toContainText('Prompt created');
        await editor.expectClosed();
        expect((await storage.getPrompts()).map((prompt) => prompt.title)).toContain('Weekly report');
        expect((await heldWrites(page))?.writes).toBe(1);
      });

      test(`Cmd+S on Keep both in the Prompt editor (${surface.name}, ${theme}): "This looks familiar" leaves as the save starts and the keyboard goes to the busy Save, its ring whole and 3:1 or more, never on the document; then the Prompt saved`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: [...PROMPTS, ARTICLE], categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme);
        await new LibraryPage(page).clickAddNewPrompt();
        const sheet = page.getByTestId('editor-sheet');
        const editor = new PromptFormPage(page);
        await editor.expectCreateMode();
        await editor.fillContent(FAMILIAR_TEXT);
        const callout = sheet.getByRole('region', { name: 'This looks familiar' });
        const keepBoth = callout.getByRole('button', { name: 'Keep both', exact: true });
        await expect(keepBoth).toBeVisible();

        // A keyboard user on Keep both, Cmd+S: the keyboard is read at every frame and change of the document from the press
        await keepBoth.focus();
        await holdNextWriteOf(page, 'prompts');
        await watchTheKeyboard(page);
        await page.keyboard.press('ControlOrMeta+s');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        // Measured first, as the focused element
        const label = `Editor Save busy from Keep both (${surface.name}, ${theme})`;
        const measured = await measureFocused(page, label);
        const busy = sheet.getByRole('button', { name: 'Saving…', exact: true });
        await expect(busy).toBeFocused();
        await expect(callout).toHaveCount(0);
        expectFullStrength(measured, label, SHEET_RING);
        await expectNeverOnTheDocument(page, 'the busy Save');
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `editor-keep-both-save-busy-${surface.name}-${theme}.png`) });
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        await releaseTheHeldWrite(page);

        // Saved, then the editor leaves with its Notification, the Prompt in storage as typed
        await expect(page.getByTestId('toast')).toContainText('Prompt created');
        await editor.expectClosed();
        expect((await storage.getPrompts()).map((prompt) => prompt.content)).toContain(FAMILIAR_TEXT);
        expect((await heldWrites(page))?.writes).toBe(1);
      });

      test(`a new Category row open in the Prompt editor while the Prompt is saved (${surface.name}, ${theme}): the name read-only with the keyboard, Change color, Add and Cancel aria-disabled at full strength, their rings whole and 3:1 or more, the busy cursor, no hover change, in GrayText in forced colors; Enter, typing, a press or Escape creates no Category and leaves the row open; then the Prompt saved in the Category chosen`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme);
        await new LibraryPage(page).clickAddNewPrompt();
        const sheet = page.getByTestId('editor-sheet');
        const editor = new PromptFormPage(page);
        await editor.expectCreateMode();
        await editor.fillTitle('Weekly report');
        await editor.fillContent('Summarize the week in five points.');
        await sheet.getByRole('button', { name: 'New category', exact: true }).click();
        const name = sheet.getByLabel('New category name', { exact: true });
        await expect(name).toBeFocused();
        await page.keyboard.type('Reviews');
        const changeColor = sheet.getByRole('button', { name: /^Change color/ });
        const colorLabel = await changeColor.getAttribute('aria-label');

        // Cmd+S from the name: the save starts with the Category chosen, and the name keeps the keyboard
        await holdNextWriteOf(page, 'prompts');
        await page.keyboard.press('ControlOrMeta+s');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);
        await expect(sheet.getByRole('button', { name: 'Saving…', exact: true })).toBeVisible();
        await expect(name).toBeFocused();
        await expect(name).toHaveAttribute('readonly', '');
        expect(await name.evaluate((element) => (element as HTMLInputElement).disabled)).toBe(false);
        expect.soft(await opacityDown(name), `the new Category's name (${surface.name}, ${theme}): its opacity times its ancestors'`).toBe(1);

        // Enter creates no Category, and typing changes nothing
        await page.keyboard.press('Enter');
        await page.keyboard.type('x');
        await expect(name).toHaveValue('Reviews');
        await expect(name).toBeFocused();

        // The row's buttons wait, reached from the name with Tab (Add, then Cancel) and Shift+Tab (Change color)
        const add = sheet.getByRole('button', { name: 'Add', exact: true });
        const cancelNew = sheet.getByRole('button', { name: 'Cancel new category', exact: true });
        const rowButtons = [
          { title: 'Add', button: add, key: 'Tab', ring: SHEET_RING, fill: COLORS[theme].accent },
          { title: 'Cancel new category', button: cancelNew, key: 'Tab', ring: RING, fill: NO_FILL },
          { title: 'Change color', button: changeColor, key: 'Shift+Tab', ring: RING, fill: NO_FILL }
        ] as const;
        for (const { title, button, key, ring, fill } of rowButtons) {
          if (key === 'Shift+Tab') {
            await name.focus();
          }
          await page.keyboard.press(key);
          const buttonLabel = `${title} waiting (${surface.name}, ${theme})`;
          const buttonMeasured = await measureFocused(page, buttonLabel);
          await expect(button).toBeFocused();
          expectFullStrength(buttonMeasured, buttonLabel, ring);
          if (title === 'Add') {
            await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `editor-new-category-busy-${surface.name}-${theme}.png`) });
          }
          await expect(button).toHaveAttribute('aria-disabled', 'true');
          expect(await button.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
          // Enter on it, and a press, do nothing: the keyboard stays on it
          await page.keyboard.press('Enter');
          await expect(button).toBeFocused();
          await readWhileHovering(button, underThePointer(button, 'background-color')).toEqual({ hovered: true, color: fill });
          await pressWithThePointer(button);
          await expect(name).toBeVisible();
        }
        await expect(changeColor).toHaveAttribute('aria-label', colorLabel ?? '');

        // Escape in the name leaves the row open, and asks nothing
        await name.focus();
        await page.keyboard.press('Escape');
        await expect(name).toBeFocused();
        await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toHaveCount(0);

        // In forced colors, the row's buttons draw their label and border in GrayText, as a disabled button
        await emulateForcedColors(page, theme);
        const { grayText } = await systemColors(page);
        await animationsDone(page);
        for (const { title, button } of rowButtons) {
          await expect.soft(button, `${title} in forced colors (${surface.name}, ${theme})`).toHaveCSS('color', grayText);
        }
        await page.emulateMedia({ forcedColors: 'none' });
        expect((await storage.getCategories()).map((category) => category.name)).not.toContain('Reviews');
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        await releaseTheHeldWrite(page);

        // Saved in the Category chosen at the press, and no Category created
        await expect(page.getByTestId('toast')).toContainText('Prompt created');
        await editor.expectClosed();
        const saved = (await storage.getPrompts()).find((prompt) => prompt.title === 'Weekly report');
        expect(saved?.category).toBe('Uncategorized');
        expect((await storage.getCategories()).map((category) => category.name)).not.toContain('Reviews');
        expect((await heldWrites(page))?.writes).toBe(1);
      });

      test(`Add in the Prompt editor's new Category row while the Category is created (${surface.name}, ${theme}): the spinner and "Adding…", aria-disabled, the keyboard kept in the row at full strength, its ring whole and 3:1 or more, the busy cursor, no hover or press change; the name read-only, Change color and Cancel waiting, in GrayText in forced colors; Enter, typing, a press or Escape does nothing; then the Category created, its chip chosen with the keyboard, never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme);
        await new LibraryPage(page).clickAddNewPrompt();
        const sheet = page.getByTestId('editor-sheet');
        const editor = new PromptFormPage(page);
        await editor.expectCreateMode();
        await sheet.getByRole('button', { name: 'New category', exact: true }).click();
        const name = sheet.getByLabel('New category name', { exact: true });
        await expect(name).toBeFocused();
        await page.keyboard.type('Reviews');
        const changeColor = sheet.getByRole('button', { name: /^Change color/ });
        const colorLabel = await changeColor.getAttribute('aria-label');

        // Enter in the name, the Category's write held: the keyboard is read at every frame and change of the document from the press
        await holdNextWriteOf(page, 'categories');
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);

        // The name keeps the keyboard, read-only and never disabled, at full strength: Enter, typing and Escape change nothing
        await expect(name).toBeFocused();
        await expect(name).toHaveAttribute('readonly', '');
        expect(await name.evaluate((element) => (element as HTMLInputElement).disabled)).toBe(false);
        expect.soft(await opacityDown(name), `the new Category's name (${surface.name}, ${theme}): its opacity times its ancestors'`).toBe(1);
        await page.keyboard.press('Enter');
        await page.keyboard.type('x');
        await page.keyboard.press('Escape');
        await expect(name).toHaveValue('Reviews');
        await expect(name).toBeFocused();
        await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toHaveCount(0);

        // Add, reached with Tab: busy, measured first as the focused element, so a dimmed build reports its ratio
        await page.keyboard.press('Tab');
        const label = `New category Add busy (${surface.name}, ${theme})`;
        const measured = await measureFocused(page, label);
        const busy = sheet.getByRole('button', { name: 'Adding…', exact: true });
        await expect(busy).toBeFocused();
        await expect(busy).toHaveAttribute('aria-disabled', 'true');
        expect(await busy.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(busy.locator('.animate-spin')).toBeVisible();
        expectFullStrength(measured, label, SHEET_RING);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `editor-new-category-adding-${surface.name}-${theme}.png`) });

        // No hover or press change, and Enter or a press adds nothing more: the keyboard kept
        await readWhileHovering(busy, underThePointer(busy, 'background-color')).toEqual({ hovered: true, color: COLORS[theme].accent });
        expect(await whilePressed(busy), `${label}: pressed`).toEqual({ active: true, scale: 'none', fill: COLORS[theme].accent });
        await pressWithThePointer(busy);
        await busy.focus();
        await page.keyboard.press('Enter');
        await expect(busy).toBeFocused();

        // Cancel (Tab from Add) and Change color (Shift+Tab from the name) wait with it
        const cancelNew = sheet.getByRole('button', { name: 'Cancel new category', exact: true });
        const waiting = [
          { title: 'Cancel new category', button: cancelNew, from: busy, key: 'Tab' },
          { title: 'Change color', button: changeColor, from: name, key: 'Shift+Tab' }
        ] as const;
        for (const { title, button, from, key } of waiting) {
          await from.focus();
          await page.keyboard.press(key);
          const buttonLabel = `${title} waiting for the Category (${surface.name}, ${theme})`;
          const buttonMeasured = await measureFocused(page, buttonLabel);
          await expect(button).toBeFocused();
          expectFullStrength(buttonMeasured, buttonLabel);
          await expect(button).toHaveAttribute('aria-disabled', 'true');
          expect(await button.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
          await expect(button.locator('.animate-spin')).toHaveCount(0);
          await page.keyboard.press('Enter');
          await expect(button).toBeFocused();
          await readWhileHovering(button, underThePointer(button, 'background-color')).toEqual({ hovered: true, color: NO_FILL });
          await pressWithThePointer(button);
          await expect(name).toBeVisible();
        }
        await expect(changeColor).toHaveAttribute('aria-label', colorLabel ?? '');

        // In forced colors, Add, Cancel and Change color draw their label in GrayText, as a disabled button
        await emulateForcedColors(page, theme);
        const { grayText } = await systemColors(page);
        await animationsDone(page);
        for (const [title, button] of [['Adding…', busy], ['Cancel new category', cancelNew], ['Change color', changeColor]] as const) {
          await expect.soft(button, `${title} in forced colors (${surface.name}, ${theme})`).toHaveCSS('color', grayText);
        }
        await page.emulateMedia({ forcedColors: 'none' });
        expect((await storage.getCategories()).map((category) => category.name)).not.toContain('Reviews');
        expect(await heldWrites(page)).toEqual({ writes: 1, held: true });

        // Let go, the keyboard back in the name with Tab from Change color: the row closes and the chip of
        // the Category created, chosen, takes the keyboard, its ring drawn as for any keyboard focus
        await changeColor.focus();
        await page.keyboard.press('Tab');
        await expect(name).toBeFocused();
        await releaseTheHeldWrite(page);
        const reviews = editor.getCategorySelect().getByRole('radio', { name: 'Reviews', exact: true });
        await expect(reviews).toBeFocused();
        await expect(reviews).toHaveAttribute('aria-checked', 'true');
        await expect(name).toHaveCount(0);
        expect(await reviews.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
        await expectNeverOnTheDocument(page, 'the chip of the Category created');
        // Shot once the chips' color transitions and the Notification's entrance have ended
        await animationsDone(page);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `editor-new-category-created-${surface.name}-${theme}.png`) });
        expect((await storage.getCategories()).map((category) => category.name)).toContain('Reviews');
        expect((await heldWrites(page))?.writes).toBe(1);
      });

      test(`a new Category being created when Save is pressed in the Prompt editor (${surface.name}, ${theme}): the save waits for it, "Saving…" with Add busy at full strength, its ring whole and 3:1 or more, nothing written; then the Prompt saved in the Category created`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme);
        await new LibraryPage(page).clickAddNewPrompt();
        const sheet = page.getByTestId('editor-sheet');
        const editor = new PromptFormPage(page);
        await editor.expectCreateMode();
        await editor.fillTitle('Weekly report');
        await editor.fillContent('Summarize the week in five points.');
        await sheet.getByRole('button', { name: 'New category', exact: true }).click();
        const name = sheet.getByLabel('New category name', { exact: true });
        await expect(name).toBeFocused();
        await page.keyboard.type('Reviews');

        // Enter starts the Category, its write held; Save pressed with the pointer meanwhile starts the save
        await holdNextWriteOf(page, 'categories');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);
        await pressWithThePointer(editor.getSaveButton());
        const saving = sheet.getByRole('button', { name: 'Saving…', exact: true });
        await expect(saving).toBeVisible();
        await expect(saving).toBeFocused();

        // Add, busy with the save, keeps its look: reached with Tab from the name, measured first as the focused element
        await name.focus();
        await page.keyboard.press('Tab');
        const label = `New category Add busy during the save (${surface.name}, ${theme})`;
        const measured = await measureFocused(page, label);
        const busy = sheet.getByRole('button', { name: 'Adding…', exact: true });
        await expect(busy).toBeFocused();
        await expect(busy).toHaveAttribute('aria-disabled', 'true');
        expect(await busy.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        await expect(busy.locator('.animate-spin')).toBeVisible();
        expectFullStrength(measured, label, SHEET_RING);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `editor-new-category-adding-save-busy-${surface.name}-${theme}.png`) });

        // The save waits for the Category: the chip chosen still the one at the press, no Prompt written
        await expect(editor.getCategorySelect().getByRole('radio', { name: 'Uncategorized', exact: true })).toHaveAttribute('aria-checked', 'true');
        await expect(saving).toBeVisible();
        expect((await storage.getPrompts()).map((prompt) => prompt.title)).not.toContain('Weekly report');

        await releaseTheHeldWrite(page);

        // Let go: the editor leaves with its Notification, the Prompt saved in the Category created
        await expect(page.getByTestId('toast')).toContainText('Prompt created');
        await editor.expectClosed();
        const saved = (await storage.getPrompts()).find((prompt) => prompt.title === 'Weekly report');
        expect(saved?.category).toBe('Reviews');
        expect((await storage.getCategories()).map((category) => category.name)).toContain('Reviews');
        expect((await heldWrites(page))?.writes).toBe(1);
      });
    }
  }

  // My-Prompt-Manager-6bvn: a busy switch is never disabled, so it keeps the keyboard, and the repeats of
  // the Enter that toggled it would toggle it again each time its save ends. One surface is enough: the
  // guard is the switch's own keydown
  test('an Enter held on a switch of AI sites toggles it once: its repeats, after the save, change nothing; a fresh Enter toggles again (popup, light)', async ({ page, storage, extensionId }) => {
    await seedLibrary(storage, { settings: { theme: 'light' } });
    await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [] } });
    await open(page, extensionId, SURFACES[0], 'light');
    await page.getByTestId('tab-settings').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

    const claude = page.getByRole('switch', { name: 'Claude', exact: true });
    const chatGpt = page.getByRole('switch', { name: 'ChatGPT', exact: true });
    await expect(claude).toHaveAttribute('aria-checked', 'false');

    // Enter down on Claude's switch, off: it turns on, its write held, then let go: saved, the switch free
    // with the key still down
    await claude.focus();
    await holdNextWriteOf(page, 'promptLibrarySettings');
    await page.keyboard.down('Enter');
    await expect.poll(async () => (await heldWrites(page))?.held).toBe(true);
    await releaseTheHeldWrite(page);
    await expect(claude).toHaveAttribute('aria-checked', 'true');
    await expect(claude).not.toHaveAttribute('aria-disabled');

    // The key's repeats, Claude free, as an Enter held past its save sends them (repeat: true)
    for (let repeat = 0; repeat < 4; repeat++) {
      await page.keyboard.down('Enter');
    }
    await page.keyboard.up('Enter');

    // A change after them, ChatGPT's, saved under the Site settings lock after any change a repeat made:
    // once it is saved, every write the repeats made is counted
    await chatGpt.click();
    await expect(chatGpt).toHaveAttribute('aria-checked', 'false');
    await expect(chatGpt).not.toHaveAttribute('aria-disabled');
    expect(await heldWrites(page)).toEqual({ writes: 2, held: true });
    await expect(claude).toHaveAttribute('aria-checked', 'true');

    // A fresh Enter, the key let go, toggles it again
    await claude.focus();
    await page.keyboard.press('Enter');
    await expect(claude).toHaveAttribute('aria-checked', 'false');
    await expect(claude).not.toHaveAttribute('aria-disabled');
    await expect(claude).toBeFocused();
    expect((await heldWrites(page))?.writes).toBe(3);
  });
});
