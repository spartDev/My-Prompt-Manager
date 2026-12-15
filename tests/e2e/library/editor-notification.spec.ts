/**
 * E2E: the Notification over the Prompt editor lies over none of its controls (My-Prompt-Manager-apyz).
 *
 * A Notification floated at the top of the screen, in the band of the editor's bar: Cancel at the left,
 * the heading in the middle, Save at the right. In a side panel 320px wide, "Category created" with the
 * name of a Category made from the editor's new-Category row covered the heading and Cancel for as long
 * as it showed, the pill moved left off the side panel's close button, which the editor does not have:
 * a press of the pointer on Cancel reached the pill. At 360px it covered Cancel too, and in the popup
 * the heading and Cancel. The editor now makes room for the Notification under its bar, as the
 * Welcome does under its header, and its form gives way below.
 *
 * In the popup (400 x 500) and a side panel 320 and 360px wide (x 600), light and dark: the editor on a
 * new Prompt, a Category created from its row with a name of 28 characters, its Notification at rest
 * (the entrance ended) and held under the pointer, which holds its time. While it shows:
 * - elementFromPoint at Cancel's centre is Cancel, and at Save's centre Save;
 * - the heading is visible, every pixel of its box (hit tested every 2px) reaching it, none the pill;
 * - no pixel of any control of the editor (its buttons, fields, chips) reaches the pill, the title field
 *   and the new chip included: the pill was moved off the bar, not onto something else;
 * - the pill is under the bar, 16px or more from each side;
 * then a press of the pointer at Cancel's centre, the Notification still on screen, asks "Discard
 * changes?" (the new Category's chip is chosen, a change).
 *
 * Screenshots and the measures beside them, `editor-notification-<surface>-<theme>.png` and `.json`, in
 * EDITOR_NOTIFICATION_SCREENSHOTS (test-results/editor-notification when unset).
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { LibraryPage } from '../pages/LibraryPage';
import { PromptFormPage } from '../pages/PromptFormPage';
import { readWhileHovering } from '../utils/hover';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = process.env.EDITOR_NOTIFICATION_SCREENSHOTS ?? 'test-results/editor-notification';

const SURFACES = [
  { name: 'popup-400', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 },
  { name: 'sidepanel-360', file: 'sidepanel', width: 360, height: 600 }
] as const;

/** The room a Notification leaves on each side of the screen */
const NOTIFICATION_EDGE = 16;

/** A Category name of 28 characters: its Notification as wide as a floating pill's room at 320 and 360px */
const CATEGORY_NAME = 'Customer research interviews';

const CATEGORIES: Category[] = [
  { id: 'writing', name: 'Writing', color: '#2563EB' },
  { id: 'research', name: 'Research', color: '#0F766E' }
];

const PROMPTS = [createPromptSeed({ id: 'standup', title: 'Standup notes', category: 'Uncategorized' })];

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Drawn {
  pill: Box;
  bar: Box;
  cancel: Box & { atCentre: string };
  save: Box & { atCentre: string };
  heading: Box & { visible: boolean; pixels: number; onHeading: number; onPill: number };
  /** Every control of the editor with a pixel that reaches the pill */
  covered: { control: string; pixels: number; onPill: number }[];
  viewport: { width: number; height: number };
}

/** The editor and its Notification as drawn, each box hit tested with elementFromPoint, which reads the page as painted */
const readTheEditor = (page: Page): Promise<Drawn> =>
  page.evaluate(() => {
    const boxOf = (element: Element): Box => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const pill = document.querySelector('[data-testid="toast"]');
    const sheet = document.querySelector('[data-testid="editor-sheet"]');
    const bar = sheet?.querySelector('header');
    if (!pill || !sheet || !bar) {
      throw new Error('No Notification, editor or bar on screen');
    }
    const named = (element: Element): string =>
      `${element.tagName.toLowerCase()} "${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 40)}"`;
    const hit = (x: number, y: number): Element | null => document.elementFromPoint(x, y);
    const buttons = Array.from(bar.querySelectorAll('button'));
    const cancel = buttons.find((button) => button.textContent?.trim() === 'Cancel');
    const save = buttons.at(-1);
    const heading = bar.querySelector('h1');
    if (!cancel || !save || !heading) {
      throw new Error('The bar lacks Cancel, Save or its heading');
    }
    const centreHit = (element: Element): string => {
      const box = element.getBoundingClientRect();
      const at = hit(box.left + box.width / 2, box.top + box.height / 2);
      if (at === null) { return 'nothing'; }
      if (element.contains(at)) { return named(element); }
      return pill.contains(at) ? 'the Notification' : named(at);
    };
    /** Each pixel of the box, every 2px, from its first whole pixel: those that reach `element` and those that reach the pill */
    const sample = (element: Element): { pixels: number; onElement: number; onPill: number } => {
      const box = element.getBoundingClientRect();
      let pixels = 0;
      let onElement = 0;
      let onPill = 0;
      for (let x = Math.ceil(box.left) + 0.5; x < box.right; x += 2) {
        for (let y = Math.ceil(box.top) + 0.5; y < box.bottom; y += 2) {
          pixels += 1;
          const at = hit(x, y);
          if (at !== null && element.contains(at)) { onElement += 1; }
          if (at !== null && pill.contains(at)) { onPill += 1; }
        }
      }
      return { pixels, onElement, onPill };
    };
    const headingHits = sample(heading);
    // Only a control whose box meets the pill's can have a pixel under it: the others are not hit tested,
    // so the reading ends well within the Notification's 2.7s
    const pillBox = pill.getBoundingClientRect();
    const meetsThePill = (control: Element): boolean => {
      const box = control.getBoundingClientRect();
      return box.width > 0 && box.right > pillBox.left && box.left < pillBox.right && box.bottom > pillBox.top && box.top < pillBox.bottom;
    };
    const controls = Array.from(sheet.querySelectorAll('button, input, textarea, select, a[href], [role="radio"]'))
      .filter((control) => !pill.contains(control) && meetsThePill(control));
    const covered = controls
      .map((control) => ({ control: named(control), ...sample(control) }))
      .filter((control) => control.onPill > 0)
      .map(({ control, pixels, onPill }) => ({ control, pixels, onPill }));
    return {
      pill: boxOf(pill),
      bar: boxOf(bar),
      cancel: { ...boxOf(cancel), atCentre: centreHit(cancel) },
      save: { ...boxOf(save), atCentre: centreHit(save) },
      heading: { ...boxOf(heading), visible: heading.checkVisibility({ opacityProperty: true, visibilityProperty: true }), pixels: headingHits.pixels, onHeading: headingHits.onElement, onPill: headingHits.onPill },
      covered,
      viewport: { width: window.innerWidth, height: window.innerHeight }
    };
  });

/**
 * The editor as drawn, read with the pointer on the Notification, which holds its time (a hover off
 * the controls read), once the pill's entrance (toast-in, and its round's pop) has ended
 */
const readTheEditorWhileHeld = async (page: Page, pill: Locator): Promise<Drawn> => {
  let drawn: Drawn | null = null;
  await readWhileHovering(pill, async () => {
    await pill.evaluate(async (element) => {
      await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined)));
    });
    drawn = await readTheEditor(page);
    return true;
  }).toBe(true);
  if (!drawn) {
    throw new Error('The editor was not read');
  }
  return drawn;
};

const keepEvidence = async (page: Page, name: string, drawn: Drawn): Promise<void> => {
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  await fs.writeFile(path.join(SCREENSHOT_DIR, `${name}.json`), `${JSON.stringify(drawn, null, 2)}\n`);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`) });
};

test.describe('The Notification over the Prompt editor: none of its controls under it (My-Prompt-Manager-apyz)', () => {
  for (const surface of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`"Category created" leaves Cancel, the heading and Save free, and Cancel takes a press of the pointer while it shows (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        if (theme === 'dark') {
          await expect(page.locator('html')).toHaveClass(/\bdark\b/);
        } else {
          await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
        }
        await new LibraryPage(page).clickAddNewPrompt();
        await new PromptFormPage(page).expectCreateMode();
        const sheet = page.getByTestId('editor-sheet');

        await sheet.getByRole('button', { name: 'New category', exact: true }).click();
        await expect(sheet.getByLabel('New category name', { exact: true })).toBeFocused();
        await page.keyboard.type(CATEGORY_NAME);
        await page.keyboard.press('Enter');
        const notification = page.getByTestId('toast');
        await expect(notification.getByText('Category created', { exact: true })).toBeVisible();
        await expect(sheet.getByRole('radio', { name: CATEGORY_NAME, exact: true })).toHaveAttribute('aria-checked', 'true');
        // Read, and shot, with the pointer on the Notification: its time held, it is on screen throughout
        const drawn = await readTheEditorWhileHeld(page, notification);
        await keepEvidence(page, `editor-notification-${surface.name}-${theme}`, drawn);

        expect.soft(drawn.cancel.atCentre, 'what Cancel\'s centre reaches').toBe('button "Cancel"');
        expect.soft(drawn.save.atCentre, 'what Save\'s centre reaches').toBe('button "Save"');
        expect.soft(drawn.heading.visible, 'the heading, visible').toBe(true);
        expect.soft(drawn.heading.onPill, 'pixels of the heading under the Notification').toBe(0);
        expect.soft(drawn.heading.onHeading, 'pixels of the heading that reach it').toBe(drawn.heading.pixels);
        expect.soft(drawn.covered, 'the editor\'s controls with a pixel under the Notification').toEqual([]);
        expect.soft(drawn.pill.top, 'the Notification under the bar').toBeGreaterThanOrEqual(drawn.bar.bottom);
        expect.soft(drawn.pill.left, 'its room on the left').toBeGreaterThanOrEqual(NOTIFICATION_EDGE);
        expect.soft(drawn.pill.right, 'its room on the right').toBeLessThanOrEqual(drawn.viewport.width - NOTIFICATION_EDGE);

        // A press of the pointer at Cancel's centre, the Notification still on screen (the pointer leaving it
        // gives back the time it had left, about 2s), reaches Cancel: the chip of the new Category is
        // chosen, so Cancel asks first
        await expect(notification).toBeVisible();
        await page.mouse.click((drawn.cancel.left + drawn.cancel.right) / 2, (drawn.cancel.top + drawn.cancel.bottom) / 2);
        await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toBeVisible();
        await expect(notification, 'the Notification, still on screen as Cancel asks').toBeVisible();
      });
    }
  }
});
