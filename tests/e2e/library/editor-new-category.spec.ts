/**
 * E2E: the new Category row of the Prompt editor, on the built extension: where the keyboard goes as the
 * row opens and closes (My-Prompt-Manager-vc2r), and a chip the user picks while the row creates its
 * Category (My-Prompt-Manager-n0fr).
 *
 * - Enter on "New category": the row opens with the keyboard in its name. Escape in the name, Enter on
 *   Cancel (reached with Tab) and a press of the pointer on Cancel: the row closes and "New category",
 *   back in its place, has the keyboard, its ring (`focus-interactive`, 2px, 1px off the chip) whole and
 *   3:1 or more against the surface beside it.
 * - A chip picked with the pointer while the row creates "Reviews" (the write of the Categories held from
 *   an init script of the page): let go, "Reviews" is stored and its chip joins the others unchosen,
 *   while the chip picked stays chosen with the keyboard; Save then writes the Prompt in it.
 * - Escape on Change color, Add and Cancel, each reached with the keyboard (My-Prompt-Manager-oaa2): the
 *   row closes and "New category" has the keyboard, its ring whole and 3:1 or more, the editor still
 *   open with no "Discard changes?". Escape held in the name, then on Add: the row closes, and the
 *   repeats, on "New category", neither ask nor close the editor; let go, the next Escape closes it.
 * - Escape while the row creates "Reviews" (its write held), in its name and on Change color, Add and
 *   Cancel: nothing, the row busy with "Adding…" and the keyboard where it was. Escape held on Add
 *   through the create's end: the chip of "Reviews", chosen, takes the keyboard, and the repeats there
 *   neither ask nor close the editor; let go, the next Escape asks "Discard changes?".
 *
 * In each, the probe of tests/e2e/utils/keyboardProbe.ts, started before the press, never finds the
 * keyboard on the document. It reads after a commit, so it fails a row closed by Cancel or Escape that
 * lands the keyboard nowhere, as on main; a landing in a passive effect after a keypress, as the name's
 * on main, it cannot see: the unit tests of src/components/__tests__/PromptEditor.test.tsx read every
 * commit with `keyboardAtCommits`.
 *
 * Light and dark, in the popup (400 x 500) and a side panel 320 x 600. Screenshots in
 * EDITOR_NEW_CATEGORY_SCREENSHOTS (test-results/editor-new-category when unset):
 * new-category-after-escape-<surface>-<theme>.png, new-category-after-cancel-<surface>-<theme>.png,
 * chip-picked-while-creating-<surface>-<theme>.png, new-category-after-escape-on-cancel-<surface>-<theme>.png,
 * escape-while-adding-<surface>-<theme>.png and escape-held-through-create-<surface>-<theme>.png.
 *
 * The tests that read nothing drawn in the colors of a theme run in light alone (ONE_THEME,
 * tests/e2e/utils/themes.ts), whatever the surfaces above say.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { LibraryPage } from '../pages/LibraryPage';
import { PromptFormPage } from '../pages/PromptFormPage';
import { animationsDone } from '../utils/animations';
import { focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.EDITOR_NEW_CATEGORY_SCREENSHOTS ?? 'test-results/editor-new-category';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

/** focus-interactive, the ring of "New category": a 2px outline, 1px off the chip */
const RING = { width: 2, offset: 1 };

/** What a focus ring needs against the surface beside it (DESIGN_GUIDELINES, Color Contrast) */
const FOCUS_CONTRAST = 3;

const CATEGORIES: Category[] = [
  { id: 'writing', name: 'Writing', color: '#2563EB' },
  { id: 'research', name: 'Research', color: '#0F766E' }
];

const PROMPTS = [createPromptSeed({ id: 'standup', title: 'Standup notes', category: 'Uncategorized' })];

/** What the patch of the page holds: armed or not, the write of the Categories it waits on, and the way to let it go */
interface HeldWrite {
  armed: boolean;
  held: boolean;
  release?: () => void;
}

/** In the page, before its own scripts: once armed, the next write of the Categories waits until the test lets it go */
const holdTheNextCategoriesWrite = (): void => {
  const state: HeldWrite = { armed: false, held: false };
  (window as Window & { __heldWrite?: HeldWrite }).__heldWrite = state;
  const local = chrome.storage.local;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) => {
    if (!state.armed || state.held || !Object.keys(items).includes('categories')) {
      return set(items);
    }
    state.held = true;
    return new Promise((resolve, reject) => {
      state.release = () => { set(items).then(resolve, reject); };
    });
  };
};

const armTheHold = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const state = (window as Window & { __heldWrite?: HeldWrite }).__heldWrite;
    if (state) { state.armed = true; }
  });

const writeHeld = (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.held === true);

const releaseTheHeldWrite = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.release?.(); });

/** Opens the surface in the theme, its writes patched from the first script, then the editor on a new Prompt */
const openEditor = async (page: Page, extensionId: string, surface: (typeof SURFACES)[number], theme: 'light' | 'dark'): Promise<Locator> => {
  await page.addInitScript(holdTheNextCategoriesWrite);
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
  await new LibraryPage(page).clickAddNewPrompt();
  await new PromptFormPage(page).expectCreateMode();
  return page.getByTestId('editor-sheet');
};

/** "New category" with the keyboard, its ring as drawn: whole on its four sides and 3:1 or more against the surface beside it */
const expectNewCategoryWithTheKeyboard = async (page: Page, newCategory: Locator, label: string): Promise<void> => {
  await expect(newCategory).toBeFocused();
  const { opacity, ring, sides, contrast } = await focusedAsDrawn(page);
  test.info().annotations.push({ type: 'ring', description: JSON.stringify({ label, opacity, ring, sides, contrast }) });
  expect.soft(opacity, `${label}: its opacity times its ancestors'`).toBe(1);
  expect.soft({ style: ring.style, width: ring.width, reach: ring.reach }, `${label}: its ring`).toEqual({ style: 'solid', width: RING.width, reach: RING.width + RING.offset });
  for (const side of sides) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
  expect.soft(contrast.lowest, `${label}: its ring ${contrast.ring} against ${contrast.surface}, at its lowest of ${String(contrast.samples)} points`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
};

/** What the page saw of the editor since watchTheEditor: a dialog shown ("Discard changes?"), the sheet leaving or gone */
interface EditorSeen {
  dialog: boolean;
  leaving: boolean;
}

/** In the page, from now on: notes a dialog that shows and the editor sheet that leaves (inert) or is gone, even for a moment */
const watchTheEditor = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen: EditorSeen = { dialog: false, leaving: false };
    (window as Window & { __editorSeen?: EditorSeen }).__editorSeen = seen;
    new MutationObserver(() => {
      if (document.querySelector('[role="dialog"]')) { seen.dialog = true; }
      const sheet = document.querySelector('[data-testid="editor-sheet"]');
      if (sheet === null || sheet.hasAttribute('inert')) { seen.leaving = true; }
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  });

const editorSeen = (page: Page): Promise<EditorSeen | undefined> =>
  page.evaluate(() => (window as Window & { __editorSeen?: EditorSeen }).__editorSeen);

/**
 * Escape's auto-repeat, the key down since a press: two repeats, then the key let go, and long enough
 * for a "Discard changes?" or a closing the repeats would have brought to show
 */
const repeatThenLetGoOfEscape = async (page: Page): Promise<void> => {
  await page.keyboard.down('Escape');
  await page.keyboard.down('Escape');
  await page.keyboard.up('Escape');
  await page.waitForTimeout(500);
};

/** Opens the row from the keyboard (Enter on "New category"), types a name, then presses `keys` from the name */
const openTheRowFromTheKeyboard = async (page: Page, newCategory: Locator, name: Locator, keys: readonly string[]): Promise<void> => {
  await newCategory.focus();
  await page.keyboard.press('Enter');
  await expect(name).toBeFocused();
  await page.keyboard.type('Draft');
  for (const key of keys) {
    await page.keyboard.press(key);
  }
};

const shoot = async (page: Page, name: string): Promise<void> => {
  await animationsDone(page);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

test.describe('The new Category row of the Prompt editor', () => {
  for (const surface of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`opens with the keyboard in its name, and Escape gives it back to "New category", its ring whole and 3:1 or more; never on the document (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        const sheet = await openEditor(page, extensionId, surface, theme);
        const newCategory = sheet.getByRole('button', { name: 'New category', exact: true });
        const name = sheet.getByLabel('New category name', { exact: true });

        await newCategory.focus();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect(name).toBeFocused();
        await expectNeverOnTheDocument(page, 'the new Category name');

        await page.keyboard.type('Draft');
        await watchTheKeyboard(page);
        await page.keyboard.press('Escape');
        await expect(name).toHaveCount(0);
        await expectNeverOnTheDocument(page, 'New category, after Escape');
        await expectNewCategoryWithTheKeyboard(page, newCategory, `New category after Escape (${surface.name}, ${theme})`);
        // Escape closed the row only: the editor stays, with no "Discard changes?"
        await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toHaveCount(0);
        await expect(sheet).toBeVisible();
        await shoot(page, `new-category-after-escape-${surface.name}-${theme}.png`);
      });

      test(`gives the keyboard back to "New category" as Cancel closes the row, pressed from the keyboard or with the pointer, its ring whole and 3:1 or more; never on the document (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        const sheet = await openEditor(page, extensionId, surface, theme);
        const newCategory = sheet.getByRole('button', { name: 'New category', exact: true });
        const name = sheet.getByLabel('New category name', { exact: true });
        const cancel = sheet.getByRole('button', { name: 'Cancel new category', exact: true });

        // Enter on Cancel, reached with Tab from the name (Add, then Cancel)
        await newCategory.click();
        await expect(name).toBeFocused();
        await page.keyboard.type('Draft');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await expect(cancel).toBeFocused();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect(name).toHaveCount(0);
        await expectNeverOnTheDocument(page, 'New category, after Enter on Cancel');
        await expectNewCategoryWithTheKeyboard(page, newCategory, `New category after Enter on Cancel (${surface.name}, ${theme})`);
        await shoot(page, `new-category-after-cancel-${surface.name}-${theme}.png`);

        // A press of the pointer on Cancel
        await newCategory.click();
        await expect(name).toBeFocused();
        await watchTheKeyboard(page);
        await cancel.click();
        await expect(name).toHaveCount(0);
        await expectNeverOnTheDocument(page, 'New category, after a press on Cancel');
        await expectNewCategoryWithTheKeyboard(page, newCategory, `New category after a press on Cancel (${surface.name}, ${theme})`);
        expect((await storage.getCategories()).map((category) => category.name)).not.toContain('Draft');
      });
    }

    for (const theme of ONE_THEME) {
      test(`keeps the chip picked while the row creates its Category: the Category created joins unchosen, the chip picked keeps the keyboard, and Save writes it (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        const sheet = await openEditor(page, extensionId, surface, theme);
        const editor = new PromptFormPage(page);
        await editor.fillTitle('Weekly report');
        await editor.fillContent('Summarize the week in five points.');
        const chips = editor.getCategorySelect();
        const chip = (chipName: string): Locator => chips.getByRole('radio', { name: chipName, exact: true });
        await sheet.getByRole('button', { name: 'New category', exact: true }).click();
        const name = sheet.getByLabel('New category name', { exact: true });
        await expect(name).toBeFocused();
        await page.keyboard.type('Reviews');

        // Enter starts the Category, its write held; Writing picked with the pointer meanwhile
        await armTheHold(page);
        await page.keyboard.press('Enter');
        await expect.poll(() => writeHeld(page)).toBe(true);
        await expect(sheet.getByRole('button', { name: 'Adding…', exact: true })).toBeVisible();
        await chip('Writing').click();
        await expect(chip('Writing')).toHaveAttribute('aria-checked', 'true');
        await expect(chip('Writing')).toBeFocused();

        // Let go: Reviews stored, its chip unchosen; Writing, the user's last choice, still chosen with the keyboard
        await watchTheKeyboard(page);
        await releaseTheHeldWrite(page);
        await expect(chip('Reviews')).toBeVisible();
        await expect(name).toHaveCount(0);
        await expect(chip('Reviews')).toHaveAttribute('aria-checked', 'false');
        await expect(chip('Writing')).toHaveAttribute('aria-checked', 'true');
        await expect(chip('Writing')).toBeFocused();
        await expectNeverOnTheDocument(page, 'the chip picked, Writing');
        expect((await storage.getCategories()).map((category) => category.name)).toContain('Reviews');
        await page.mouse.move(1, 1);
        await shoot(page, `chip-picked-while-creating-${surface.name}-${theme}.png`);

        await editor.getSaveButton().click();
        await expect(page.getByTestId('toast')).toContainText('Prompt created');
        await editor.expectClosed();
        const saved = (await storage.getPrompts()).find((prompt) => prompt.title === 'Weekly report');
        expect(saved?.category).toBe('Writing');
      });
    }

    for (const theme of ['light', 'dark'] as const) {
      // My-Prompt-Manager-oaa2: Escape on any of the row's buttons closes the row, as in its name
      test(`closes with Escape on Change color, Add or Cancel, giving the keyboard back to "New category", its ring whole and 3:1 or more, never on the document; the editor stays, with no "Discard changes?" (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        const sheet = await openEditor(page, extensionId, surface, theme);
        const newCategory = sheet.getByRole('button', { name: 'New category', exact: true });
        const name = sheet.getByLabel('New category name', { exact: true });
        const buttons = [
          { label: 'Change color', button: sheet.getByRole('button', { name: /^Change color/ }), keys: ['Shift+Tab'] },
          { label: 'Add', button: sheet.getByRole('button', { name: 'Add', exact: true }), keys: ['Tab'] },
          { label: 'Cancel', button: sheet.getByRole('button', { name: 'Cancel new category', exact: true }), keys: ['Tab', 'Tab'] }
        ] as const;

        for (const { label, button, keys } of buttons) {
          await openTheRowFromTheKeyboard(page, newCategory, name, keys);
          await expect(button).toBeFocused();
          await watchTheKeyboard(page);
          await page.keyboard.press('Escape');
          await expect(name).toHaveCount(0);
          await expectNeverOnTheDocument(page, `New category, after Escape on ${label}`);
          await expectNewCategoryWithTheKeyboard(page, newCategory, `New category after Escape on ${label} (${surface.name}, ${theme})`);
          // Escape closed the row only: the editor stays, with no "Discard changes?"
          await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toHaveCount(0);
          await expect(sheet).toBeVisible();
          if (label === 'Cancel') {
            await shoot(page, `new-category-after-escape-on-cancel-${surface.name}-${theme}.png`);
          }
        }
        expect((await storage.getCategories()).map((category) => category.name)).not.toContain('Draft');
      });
    }

    for (const theme of ONE_THEME) {
      // My-Prompt-Manager-oaa2: a held Escape closes the row and nothing more (ignoreHeldEscape)
      test(`closes only the row when Escape is held in its name or on Add: the repeats, on "New category", neither ask "Discard changes?" nor close the editor; let go, the next Escape closes it (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        const sheet = await openEditor(page, extensionId, surface, theme);
        const newCategory = sheet.getByRole('button', { name: 'New category', exact: true });
        const name = sheet.getByLabel('New category name', { exact: true });
        const controls = [
          { label: 'the name', control: name, keys: [] },
          { label: 'Add', control: sheet.getByRole('button', { name: 'Add', exact: true }), keys: ['Tab'] }
        ] as const;

        for (const { label, control, keys } of controls) {
          await openTheRowFromTheKeyboard(page, newCategory, name, keys);
          await expect(control).toBeFocused();
          await watchTheEditor(page);
          await page.keyboard.down('Escape');
          await expect(name).toHaveCount(0);
          await expect(newCategory).toBeFocused();
          await repeatThenLetGoOfEscape(page);
          expect(await editorSeen(page), `a "Discard changes?" or the editor leaving, after the repeats of the Escape held on ${label}`).toEqual({ dialog: false, leaving: false });
          await expect(sheet).toBeVisible();
          await expect(newCategory).toBeFocused();
        }

        // Let go, the next Escape is the editor's: with nothing changed, it closes
        await page.keyboard.press('Escape');
        await new PromptFormPage(page).expectClosed();
      });

      // My-Prompt-Manager-oaa2: Escape while the row creates its Category does what the row's busy rule
      // says (Loading State): nothing, from any of its controls, its repeats included until let go
      test(`does nothing on Escape in the name or on Change color, Add or Cancel while the row creates its Category: the row busy with "Adding…", the keyboard where it was; held through the create's end, its repeats neither ask nor close the editor once the chip created has the keyboard, never on the document (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        const sheet = await openEditor(page, extensionId, surface, theme);
        const chips = new PromptFormPage(page).getCategorySelect();
        const name = sheet.getByLabel('New category name', { exact: true });
        const adding = sheet.getByRole('button', { name: 'Adding…', exact: true });
        const discard = page.getByRole('dialog', { name: 'Discard changes?' });
        await sheet.getByRole('button', { name: 'New category', exact: true }).click();
        await expect(name).toBeFocused();
        await page.keyboard.type('Reviews');

        // Enter starts the Category, its write held
        await armTheHold(page);
        await page.keyboard.press('Enter');
        await expect.poll(() => writeHeld(page)).toBe(true);
        await expect(adding).toBeVisible();

        await watchTheEditor(page);
        const controls = [
          { label: 'the name', control: name, keys: [] },
          { label: 'Change color', control: sheet.getByRole('button', { name: /^Change color/ }), keys: ['Shift+Tab'] },
          { label: 'Add', control: adding, keys: ['Tab'] },
          { label: 'Cancel', control: sheet.getByRole('button', { name: 'Cancel new category', exact: true }), keys: ['Tab', 'Tab'] }
        ] as const;
        for (const { label, control, keys } of controls) {
          await name.focus();
          for (const key of keys) {
            await page.keyboard.press(key);
          }
          await expect(control).toBeFocused();
          await page.keyboard.press('Escape');
          await expect(control, `${label}, after Escape while the Category is created`).toBeFocused();
          await expect(name).toHaveValue('Reviews');
          await expect(adding).toBeVisible();
        }
        expect(await writeHeld(page)).toBe(true);
        await page.mouse.move(1, 1);
        await shoot(page, `escape-while-adding-${surface.name}-${theme}.png`);

        // Escape held on Add through the create's end: a repeat while it is created, then the write let go
        await name.focus();
        await page.keyboard.press('Tab');
        await expect(adding).toBeFocused();
        await watchTheKeyboard(page);
        await page.keyboard.down('Escape');
        await page.keyboard.down('Escape');
        await releaseTheHeldWrite(page);
        const reviews = chips.getByRole('radio', { name: 'Reviews', exact: true });
        await expect(reviews).toBeFocused();
        await expect(reviews).toHaveAttribute('aria-checked', 'true');
        await expect(name).toHaveCount(0);
        await repeatThenLetGoOfEscape(page);
        expect(await editorSeen(page), 'a "Discard changes?" or the editor leaving, after Escape while the Category was created and its repeats').toEqual({ dialog: false, leaving: false });
        await expect(discard).toHaveCount(0);
        await expect(sheet).toBeVisible();
        await expect(reviews).toBeFocused();
        await expectNeverOnTheDocument(page, 'the chip of the Category created, Escape held');
        expect((await storage.getCategories()).map((category) => category.name)).toContain('Reviews');
        await shoot(page, `escape-held-through-create-${surface.name}-${theme}.png`);

        // Let go, the next Escape is the editor's: the Category chosen is a change, so it asks
        await page.keyboard.press('Escape');
        await expect(discard).toBeVisible();
      });
    }
  }
});
