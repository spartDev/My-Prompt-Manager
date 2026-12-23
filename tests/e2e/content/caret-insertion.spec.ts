/**
 * E2E: an Insertion puts the Prompt where the caret is (My-Prompt-Manager-7k4; CONTEXT.md, Insertion)
 *
 * Runs the built extension's content script on the stand-in page of each of the seven Platforms,
 * on the stand-ins of the rich text editors four of them have live (ProseMirror on ChatGPT and
 * Mistral, Lexical on Perplexity and on Microsoft 365 Copilot's composer of copilot.cloud.microsoft,
 * served at m365.cloud.microsoft as 2.0.0 does not run there), and on
 * the composer M365 Copilot had at m365.cloud.microsoft. On each, with a real caret in a real browser:
 * - the Prompt goes where the caret is, and the text before and after it stays;
 * - the caret ends right after the Prompt;
 * - selected text is replaced by the Prompt;
 * - Undo puts back the text the field held.
 * On four of them, a page that selects everything when its field takes the focus changes none of it.
 * A textarea the user cannot type in takes no Prompt, on ChatGPT, Copilot and Mistral: the failure is
 * said and no use is counted; as soon as the page unlocks it, the Prompt goes where the caret was.
 * The selector is opened by typing `//` and from the Prompts button: either way the focus leaves
 * the field while the user chooses, and the Prompt still goes where the caret was.
 */

import type { Page } from '@playwright/test';

import { DEFAULT_CATEGORY } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { fieldText, insertionPill, undoButton } from '../fixtures/insertion-flow';
import { ALL_FIXTURES, choosePrompt, expectSelectorOpen, openPlatform, PLATFORM_FIELD, promptRow, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const ROLE = { id: 'role', title: 'Reviewer role', content: 'as a senior reviewer, ' };

/** The plain text between the start of the field and the caret, or null when text is selected or the caret is elsewhere. */
const textBeforeCaret = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => {
    if (element instanceof HTMLTextAreaElement) {
      return element.selectionStart === element.selectionEnd ? element.value.slice(0, element.selectionStart) : null;
    }
    const selection = document.getSelection();
    if (!selection?.isCollapsed || !selection.focusNode || !element.contains(selection.focusNode)) {
      return null;
    }
    const range = document.createRange();
    range.setStart(element, 0);
    range.setEnd(selection.focusNode, selection.focusOffset);
    return range.toString();
  });

test.describe('An Insertion puts the Prompt where the caret is', () => {
  for (const fixture of ALL_FIXTURES) {
    test(`${fixture}: the text before and after the caret stays, a selection is replaced, Undo puts the draft back`, async ({ context, storage }) => {
      await seedLibrary(storage, { prompts: [createPromptSeed({ category: DEFAULT_CATEGORY, ...ROLE })] });
      const page = await openPlatform(context, fixture);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await expect(promptsButton(page)).toHaveCount(1);
      const selector = PLATFORM_FIELD[fixture];
      const field = page.locator(selector);
      const pill = insertionPill(page);

      // A draft, and the caret put back inside it: between "Review " and "this diff"
      await field.click();
      await page.keyboard.type('Review this diff');
      for (let index = 0; index < 'this diff'.length; index++) {
        await page.keyboard.press('ArrowLeft');
      }
      expect(await textBeforeCaret(page, selector)).toBe('Review ');

      // Opened by typing //: the Prompt goes where the caret is, and the caret ends after it
      await page.keyboard.type('//');
      await expectSelectorOpen(page);
      await expect.poll(() => fieldText(field)).toBe('Review this diff');
      await promptRow(page, ROLE.id).click();
      await expect(promptSelector(page)).toBeHidden();
      await expect.poll(() => fieldText(field), { message: 'the Prompt between the text before and the text after' })
        .toBe(`Review ${ROLE.content}this diff`);
      await expect(pill).toHaveAttribute('data-kind', 'inserted');
      await expect(field).toBeFocused();
      expect(await textBeforeCaret(page, selector)).toBe(`Review ${ROLE.content}`);

      // Undo puts back the text the field held
      await undoButton(page).click();
      await expect(pill).toBeHidden();
      await expect.poll(() => fieldText(field), { message: 'the draft, after Undo' }).toBe('Review this diff');
      await expect(field).toBeFocused();

      // Opened from the Prompts button, with "diff" selected: the Prompt takes its place
      for (let index = 0; index < 'diff'.length; index++) {
        await page.keyboard.press('Shift+ArrowLeft');
      }
      await choosePrompt(page, ROLE.id);
      await expect.poll(() => fieldText(field), { message: 'the Prompt in place of the selected text' })
        .toBe(`Review this ${ROLE.content}`);
      await undoButton(page).click();
      await expect.poll(() => fieldText(field)).toBe('Review this diff');

      // Opened from the Prompts button, the caret at the very start: the Prompt goes before the
      // draft, and what the user types next goes right after the Prompt
      for (let index = 0; index < 'Review this diff'.length; index++) {
        await page.keyboard.press('ArrowLeft');
      }
      expect(await textBeforeCaret(page, selector)).toBe('');
      await choosePrompt(page, ROLE.id);
      await expect.poll(() => fieldText(field), { message: 'the Prompt before the draft' })
        .toBe(`${ROLE.content}Review this diff`);
      await expect(field).toBeFocused();
      await page.keyboard.type('please ');
      expect(await fieldText(field)).toBe(`${ROLE.content}please Review this diff`);

      expect(errors).toEqual([]);
    });
  }

  // Pull request #841: the page's focus handler moved the selection before the strategy read it, and
  // the Prompt replaced the draft. One field of each way in: Claude and Gemini, which wait between
  // the focus and the text, the editing command, and Lexical's paste
  for (const fixture of ['claude', 'gemini', 'chatgpt-editor', 'perplexity-editor'] as const) {
    test(`${fixture}: a page that selects everything on focus keeps the text around the caret`, async ({ context, storage }) => {
      await seedLibrary(storage, { prompts: [createPromptSeed({ category: DEFAULT_CATEGORY, ...ROLE })] });
      const page = await openPlatform(context, fixture);
      await expect(promptsButton(page)).toHaveCount(1);
      const selector = PLATFORM_FIELD[fixture];
      const field = page.locator(selector);
      await field.click();
      await page.keyboard.type('Review this diff');
      for (let index = 0; index < 'this diff'.length; index++) {
        await page.keyboard.press('ArrowLeft');
      }
      await field.evaluate((element) => {
        element.addEventListener('focus', () => { document.getSelection()?.selectAllChildren(element); });
      });

      await choosePrompt(page, ROLE.id);

      await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
      await expect.poll(() => fieldText(field)).toBe(`Review ${ROLE.content}this diff`);
      expect(await textBeforeCaret(page, selector)).toBe(`Review ${ROLE.content}`);

      // Again from the // typed in the field, over the draft Undo put back
      await undoButton(page).click();
      await expect.poll(() => fieldText(field)).toBe('Review this diff');
      for (let index = 0; index < 'this diff'.length; index++) {
        await page.keyboard.press('ArrowLeft');
      }
      await page.keyboard.type('//');
      await expectSelectorOpen(page);
      await promptRow(page, ROLE.id).click();
      await expect.poll(() => fieldText(field)).toBe(`Review ${ROLE.content}this diff`);
    });
  }

  // My-Prompt-Manager-guts: such a textarea took the Prompt, and a use was counted
  const LOCKS: { fixture: 'chatgpt' | 'copilot' | 'mistral'; state: string; set: (field: HTMLElement | SVGElement, locked: boolean) => void }[] = [
    { fixture: 'chatgpt', state: 'disabled', set: (field, locked) => { (field as HTMLTextAreaElement).disabled = locked; } },
    { fixture: 'copilot', state: 'read-only', set: (field, locked) => { (field as HTMLTextAreaElement).readOnly = locked; } },
    { fixture: 'mistral', state: 'in a disabled <fieldset>', set: (field, locked) => { (field.closest('fieldset') as HTMLFieldSetElement).disabled = locked; } },
  ];
  for (const { fixture, state, set } of LOCKS) {
    test(`${fixture}: a textarea ${state} takes no Prompt, and takes it at its caret once the page unlocks it`, async ({ context, storage }) => {
      await seedLibrary(storage, { prompts: [createPromptSeed({ category: DEFAULT_CATEGORY, ...ROLE })] });
      const page = await openPlatform(context, fixture);
      if (fixture === 'mistral') {
        // Its live composer is an editor; MistralStrategy takes a textarea too
        await page.locator(PLATFORM_FIELD.mistral).evaluate((editor) => {
          const fieldset = document.createElement('fieldset');
          fieldset.innerHTML = '<textarea class="field" placeholder="Ask le chat"></textarea>';
          editor.replaceWith(fieldset);
        });
      }
      await expect(promptsButton(page)).toHaveCount(1);
      const field = page.locator(`textarea${PLATFORM_FIELD[fixture]}`);
      const pill = insertionPill(page);
      const usageCount = async () => (await storage.getPrompts()).find(({ id }) => id === ROLE.id)?.usageCount ?? 0;
      await field.click();
      await page.keyboard.type('Review this diff');
      for (let index = 0; index < 'this diff'.length; index++) {
        await page.keyboard.press('ArrowLeft');
      }

      await field.evaluate(set, true);
      await choosePrompt(page, ROLE.id);
      await expect(pill).toHaveAttribute('data-kind', 'failed');
      await expect(pill).toHaveText(`Couldn't insert “${ROLE.title}”`);
      expect(await fieldText(field)).toBe('Review this diff');
      // A failed Insertion counts no use: the report of one has landed well within this wait
      await page.waitForTimeout(400);
      expect(await usageCount()).toBe(0);

      await field.evaluate(set, false);
      await choosePrompt(page, ROLE.id);
      await expect(pill).toHaveAttribute('data-kind', 'inserted');
      expect(await fieldText(field)).toBe(`Review ${ROLE.content}this diff`);
      await expect(field).toBeFocused();
      await expect.poll(usageCount).toBe(1);
    });
  }
});
