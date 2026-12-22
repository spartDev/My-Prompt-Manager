import type { BrowserContext, Locator, Page } from '@playwright/test';

import { expect } from './extension';
import { enterKeys, promptRow, promptSelector } from './platform-pages';

/**
 * What a user does around an Insertion since My-Prompt-Manager-q9j.3, as one flow that runs on any
 * page the content script is on (a Platform's stand-in page or a custom site): open the Prompt
 * selector by typing `//`, insert, undo, and be told when the Prompt could not be inserted. Since
 * My-Prompt-Manager-7k4 the Prompt goes where the caret is, and the text around it stays.
 */

const host = (page: Page) => page.locator('#mpm-prompt-selector');

/** The confirmation shown above the input field after an Insertion. */
export const insertionPill = (page: Page) => host(page).getByRole('status');

/** Its Undo button. */
export const undoButton = (page: Page) => insertionPill(page).getByRole('button', { name: 'Undo' });

/** The sweep drawn over the input field after an Insertion. */
export const insertionSweep = (page: Page) => host(page).locator('.mpm-sweep');

/** When a confirmation of an Insertion was put in the selector's shadow root, and taken out of it */
export interface PillTimes {
  shownAt: number;
  hiddenAt?: number;
}

/**
 * Notes, on the page's own clock (tests/e2e/utils/pageClock.ts), when each confirmation pill (`role="status"`)
 * is put in the selector's open shadow root and when it is taken out: `window.__pillTimes`, in order. The
 * content script's timers run in the same page, on the same clock. It watches the shadow host there is,
 * and any the content script adds later. Run once per document: a second run leaves the first watching.
 */
const watchPills = (): void => {
  const scope = window as unknown as { __pillTimes?: PillTimes[] };
  if (scope.__pillTimes) {
    return;
  }
  const times: PillTimes[] = [];
  scope.__pillTimes = times;
  const watch = (root: ShadowRoot) => {
    let shown: Element | null = null;
    new MutationObserver(() => {
      const now = performance.now();
      const pill = root.querySelector('[role="status"]');
      if (shown !== null && pill !== shown) {
        times[times.length - 1].hiddenAt = now;
        shown = null;
      }
      if (pill !== null && shown === null) {
        times.push({ shownAt: now });
        shown = pill;
      }
    }).observe(root, { childList: true, subtree: true });
  };
  const current = document.getElementById('mpm-prompt-selector');
  if (current?.shadowRoot) {
    watch(current.shadowRoot);
  }
  new MutationObserver((records) => {
    for (const node of records.flatMap((record) => [...record.addedNodes])) {
      if (node instanceof HTMLElement && node.id === 'mpm-prompt-selector' && node.shadowRoot) {
        watch(node.shadowRoot);
      }
    }
  }).observe(document, { childList: true, subtree: true });
};

/**
 * Starts noting the confirmation pills (`pillTimes`). On a context, from the first script of every page it
 * opens next; on a page already open, from now on, in its current document and the next ones.
 */
export async function notePillTimes(target: BrowserContext | Page): Promise<void> {
  await target.addInitScript(watchPills);
  if (!('pages' in target)) {
    await target.evaluate(watchPills);
  }
}

/** The confirmation pills noted since `notePillTimes`, in order */
export const pillTimes = (page: Page): Promise<PillTimes[]> =>
  page.evaluate(() => (window as unknown as { __pillTimes?: PillTimes[] }).__pillTimes ?? []);

/** The plain text the input field holds: the value of a textarea, the text of a contenteditable. */
export const fieldText = (field: Locator) =>
  field.evaluate((element) =>
    element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : (element.textContent ?? '')
  );

/** Whether the caret is in the field, after its last character, with nothing selected. */
export const caretAtEnd = (field: Locator) =>
  field.evaluate((element) => {
    if (element instanceof HTMLTextAreaElement) {
      return element.selectionStart === element.value.length && element.selectionEnd === element.value.length;
    }
    const selection = document.getSelection();
    if (!selection?.isCollapsed || !selection.focusNode || !element.contains(selection.focusNode)) {
      return false;
    }
    const range = document.createRange();
    range.setStart(element, 0);
    range.setEnd(selection.focusNode, selection.focusOffset);
    return range.toString().length === (element.textContent ?? '').length;
  });

export interface InsertionFlow {
  /** The input field of the page. */
  field: Locator;
  /** A Prompt without Variables that the selector lists. */
  prompt: { id: string; title: string; content: string };
  /** How many times the Prompt has been inserted, as the Library has it now. */
  usageCount: () => Promise<number>;
}

/**
 * Runs the whole flow and asserts each step. The field must be empty and the Prompt selector
 * closed when it starts; it ends with a failed Insertion, so the page has replaced the field.
 */
export async function expectInsertionFlow(page: Page, { field, prompt, usageCount }: InsertionFlow): Promise<void> {
  const selector = promptSelector(page);
  const pill = insertionPill(page);
  const usesBefore = await usageCount();
  const draft = 'Draft https:// ';

  // The // of a URL opens nothing, and stays in the field
  await field.click();
  await page.keyboard.type('Draft https://');
  await page.waitForTimeout(400);
  await expect(selector).toBeHidden();
  expect(await fieldText(field)).toBe('Draft https://');

  // // after a space opens the selector: the two characters go, the text before them stays
  await page.keyboard.type(' //');
  await expect(selector).toBeVisible();
  await expect.poll(() => fieldText(field)).toBe(draft);

  // Escape closes; // at the very start of an empty field opens too
  await page.keyboard.press('Escape');
  await expect(selector).toBeHidden();
  await expect(field).toBeFocused();
  expect(await fieldText(field)).toBe(draft);

  // Open again by //, choose the Prompt
  await page.keyboard.type('//');
  await expect(selector).toBeVisible();
  await expect.poll(() => fieldText(field)).toBe(draft);
  await promptRow(page, prompt.id).click();

  // The selector closes first, then the text arrives after the draft, where the caret was. The
  // focus is in the field with the caret after the Prompt, and the confirmation names the Prompt
  // and offers Undo
  await expect(selector).toBeHidden();
  await expect.poll(() => fieldText(field)).toBe(draft + prompt.content);
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute('data-kind', 'inserted');
  await expect(pill).toContainText(`Inserted “${prompt.title}”`);
  await expect(undoButton(page)).toBeVisible();
  await expect(field).toBeFocused();
  expect(await caretAtEnd(field)).toBe(true);
  await expect(insertionSweep(page)).toHaveCount(1);
  await expect(insertionSweep(page)).toHaveCSS('animation-duration', '1.1s');
  await expect.poll(usageCount).toBe(usesBefore + 1);

  // Undo puts back exactly the text the field held before, and does not uncount the use
  await undoButton(page).click();
  await expect(pill).toBeHidden();
  await expect.poll(() => fieldText(field)).toBe(draft);
  await expect(field).toBeFocused();
  expect(await caretAtEnd(field)).toBe(true);
  expect(await usageCount()).toBe(usesBefore + 1);

  // Insert again; the confirmation leaves as soon as the user types
  await page.keyboard.type('//');
  await expect(selector).toBeVisible();
  await promptRow(page, prompt.id).click();
  await expect(pill).toBeVisible();
  await expect.poll(() => fieldText(field)).toBe(draft + prompt.content);
  await page.keyboard.type('!');
  await expect(pill).toBeHidden();
  expect(await fieldText(field)).toBe(`${draft}${prompt.content}!`);
  await expect.poll(usageCount).toBe(usesBefore + 2);

  // A failed Insertion: the page replaces its input field while the selector closes (a Platform
  // re-rendering its composer). The user is told, with no Undo and no sweep, and no use is counted
  await page.keyboard.type(' //');
  await expect(selector).toBeVisible();
  await field.evaluate((element) => {
    document.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.id === 'mpm-prompt-selector') {
        element.replaceWith(element.cloneNode(true));
      }
    }, { capture: true, once: true });
  });
  await promptRow(page, prompt.id).click();
  await expect(selector).toBeHidden();
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute('data-kind', 'failed');
  await expect(pill).toHaveText(`Couldn't insert “${prompt.title}”`);
  await expect(undoButton(page)).toHaveCount(0);
  await expect(insertionSweep(page)).toHaveCount(0);
  await page.waitForTimeout(400);
  expect(await usageCount()).toBe(usesBefore + 2);
}

/**
 * Takes the focus from the input field to the confirmation's Undo button as a user who has only
 * the keyboard does: one Tab, pressed in the field while the confirmation shows, whatever the
 * page has after the field.
 */
export async function tabToUndo(page: Page): Promise<void> {
  await page.keyboard.press('Tab');
  await expect(undoButton(page)).toBeFocused();
}

/**
 * Notes, on the page's own clock, the next time the focus goes into the selector's shadow root:
 * `window.__selectorFocusedAt`. A focusin there reaches the document with the shadow host as its target.
 */
async function noteSelectorFocus(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scope = window as unknown as { __selectorFocusedAt?: number };
    scope.__selectorFocusedAt = undefined;
    const note = (event: FocusEvent): void => {
      if (event.target instanceof HTMLElement && event.target.id === 'mpm-prompt-selector') {
        scope.__selectorFocusedAt = performance.now();
        document.removeEventListener('focusin', note, true);
      }
    };
    document.addEventListener('focusin', note, true);
  });
}

/** How many controls a real page can have after its input field: Gemini had 95 on 2026-11-11. */
const CONTROLS_AFTER_FIELD = 30;

/**
 * Adds focusable controls to the page, after its input field in the tab order and before the
 * selector's shadow host, which stays last in body.
 */
async function addControlsAfterField(page: Page): Promise<void> {
  await page.evaluate((count) => {
    const controls = document.createElement('nav');
    controls.id = 'controls-after-field';
    for (let index = 1; index <= count; index++) {
      const control = document.createElement('button');
      control.type = 'button';
      control.textContent = `Chat ${String(index)}`;
      controls.append(control);
    }
    document.body.append(controls);
  }, CONTROLS_AFTER_FIELD);
}

export interface KeyboardInsertionFlow {
  /** The input field of the page, empty, and the first control Tab reaches. */
  field: Locator;
  /** The first Prompt the selector lists, without Variables. */
  prompt: { id: string; content: string };
}

/**
 * An Insertion and its Undo with no pointer at all, on any page the content script is on and that
 * counts its Enter keys (ENTER_COUNTER): Tab to the input field, a draft, `//`, Enter on the first
 * Prompt, then Tab to Undo and Enter. The page has 30 more controls after the field, as a real one
 * does, and Undo is still one Tab away. No Enter reaches the page, which would send the message.
 */
export async function expectKeyboardInsertionFlow(page: Page, { field, prompt }: KeyboardInsertionFlow): Promise<void> {
  const selector = promptSelector(page);
  const pill = insertionPill(page);
  const draft = 'Keep this  text ';
  const insert = async (): Promise<void> => {
    await page.keyboard.type('//');
    await expect(selector).toBeVisible();
    await expect(promptRow(page, prompt.id)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(selector).toBeHidden();
    await expect.poll(() => fieldText(field)).toBe(draft + prompt.content);
    await expect(pill).toBeVisible();
  };
  await addControlsAfterField(page);
  await notePillTimes(page);

  // Tab from the top of the page reaches the input field, which holds text before the Insertion
  await page.keyboard.press('Tab');
  await expect(field).toBeFocused();
  await page.keyboard.type(draft);
  const before = await fieldText(field);
  expect(before).toBe(draft);

  // // then Enter: the first Prompt of the list is inserted
  await insert();
  expect(await enterKeys(page)).toBe(0);

  // Tab in the field goes straight to Undo, past the page's own controls, within the 2.8s the
  // confirmation stays; Shift+Tab comes back to the field, and the confirmation is still there.
  // From the moment the pill is put in the shadow root to Undo's focusin, both noted in the page on its own
  // clock (a span of Date.now() in the test can be fooled by a step of the system clock, My-Prompt-Manager-f6wk)
  await noteSelectorFocus(page);
  await tabToUndo(page);
  const undoReachedAt = await page.evaluate(() => (window as unknown as { __selectorFocusedAt?: number }).__selectorFocusedAt);
  const shown = (await pillTimes(page)).at(-1);
  expect(shown, 'the pill noted').toBeDefined();
  expect(undoReachedAt, 'the focus on Undo noted').toBeDefined();
  expect((undoReachedAt ?? Number.POSITIVE_INFINITY) - (shown?.shownAt ?? 0), 'from the pill put in to Undo reached by Tab, in ms').toBeLessThan(2800);
  await page.keyboard.press('Shift+Tab');
  await expect(field).toBeFocused();
  await expect(pill).toBeVisible();

  // Enter presses Undo: the field takes back its text and the focus
  await tabToUndo(page);
  await page.keyboard.press('Enter');
  await expect(pill).toBeHidden();
  await expect.poll(() => fieldText(field)).toBe(before);
  await expect(field).toBeFocused();
  expect(await enterKeys(page)).toBe(0);

  // Once the confirmation has left, Tab is the page's again: it goes to the control after the field
  await insert();
  await expect(pill).toBeHidden({ timeout: 5000 });
  await expect(field).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(field).not.toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.id)).not.toBe('mpm-prompt-selector');
  expect(await fieldText(field)).toBe(draft + prompt.content);
  expect(await enterKeys(page)).toBe(0);
}
