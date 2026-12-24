import type { BrowserContext, Page } from '@playwright/test';

import { expect } from './extension';
import { ENTER_COUNTER, promptsButton } from './platform-pages';

/**
 * ChatGPT while it loads: a <textarea> stands in the composer for 1 to 2.6 s, then the page puts its
 * editor there, a contenteditable, and carries the text over (read live on 2026-12-23,
 * My-Prompt-Manager-0c6i, My-Prompt-Manager-p7a4). A stand-in for the moments of that exchange, which
 * the live page chooses and a test cannot: when it happens, whether the focus and the text come with it.
 *
 * On the live page none of the slashes typed in the <textarea> reached a listener of the document,
 * though they were written: `stopsKeys` stands for that.
 */
export interface Exchange {
  /**
   * When the page puts its editor in place: as the first or the second slash is written, in the same
   * task, or so many milliseconds after the second. Without it, when the test calls `exchangeField`.
   */
  when?: 'first slash' | 'second slash' | number;
  /** The editor has the text and the caret so many milliseconds after it shows, not at once */
  textAfter?: number;
  /** The caret in the editor: where it was in the field (the default), at its start, or nowhere, the focus lost */
  caret?: 'kept' | 'start' | 'lost';
  /** The page gives its editor the focus whatever had it: the Prompt selector too */
  takesFocus?: boolean;
  /** The page leaves the <textarea> in place, hidden, beside its editor */
  keepsOld?: boolean;
  /** The page is busy for so many milliseconds as it puts its editor in place: the keys pressed meanwhile wait, and come one right after the other */
  busy?: number;
  /** The page's window stops the keys typed in the <textarea> before the document hears them */
  stopsKeys?: boolean;
  /** The editor comes with this draft in place of the text of the field */
  restores?: string;
  /** Another field of the page, showing from the start, holds this text */
  beside?: string;
}

/** The field the page shows: the <textarea>, then the editor. Not the other one (`beside`). */
export const FIELD = '.field:visible';

const pageOf = (exchange: Exchange): string => /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>ChatGPT</title>
    <style>
      body { font-family: sans-serif; margin: 24px; }
      .field { display: block; width: 480px; min-height: 120px; padding: 8px; border: 1px solid #ccc; white-space: pre-wrap; }
    </style>
  </head>
  <body>
    <main>
      <form>
        <fieldset>
          <div><textarea class="field" name="prompt-textarea" placeholder="Ask anything"></textarea></div>
          <div data-e2e="toolbar"><button type="button" aria-label="Dictate">Mic</button><button type="button" aria-label="Start Voice">Voice</button></div>
        </fieldset>
      </form>
      ${exchange.beside === undefined ? '' : `<textarea id="beside">${exchange.beside}</textarea>`}
    </main>${ENTER_COUNTER}
    <script>
      const exchange = ${JSON.stringify(exchange)};
      document.execCommand('defaultParagraphSeparator', false, 'p');
      let field = document.querySelector('.field');
      let exchanged = false;

      const textOf = (element) => element instanceof HTMLTextAreaElement ? element.value : element.textContent;
      const caretOf = (element) => {
        if (element instanceof HTMLTextAreaElement) { return element.selectionStart; }
        const selection = getSelection();
        return selection.focusNode && element.contains(selection.focusNode) ? selection.focusOffset : element.textContent.length;
      };

      window.__exchangeField = () => {
        const old = field;
        const text = exchange.restores ?? textOf(old);
        const at = exchange.caret === 'start' ? 0 : (exchange.restores ?? '').length || caretOf(old);
        const focused = exchange.caret !== 'lost' && (exchange.takesFocus || document.activeElement === old);
        const editor = document.createElement('div');
        editor.className = 'field ProseMirror';
        editor.contentEditable = 'true';
        editor.setAttribute('role', 'textbox');
        editor.innerHTML = '<p><br></p>';
        const carry = () => {
          const paragraph = document.createElement('p');
          paragraph.append(text === '' ? document.createElement('br') : text);
          editor.replaceChildren(paragraph);
          if (focused) {
            editor.focus();
            getSelection().collapse(text === '' ? paragraph : paragraph.firstChild, text === '' ? 0 : at);
          }
        };
        if (exchange.keepsOld) { old.style.display = 'none'; old.after(editor); } else { old.replaceWith(editor); }
        field = editor;
        if (focused) { editor.focus(); }
        if (exchange.textAfter) { setTimeout(carry, exchange.textAfter); } else { carry(); }
        for (const start = performance.now(); performance.now() - start < (exchange.busy ?? 0);) { /* busy */ }
      };

      document.addEventListener('input', (event) => {
        const slashes = event.data === '/' ? textOf(event.target).split('/').length - 1 : 0;
        const wanted = exchange.when === undefined ? 0 : exchange.when === 'first slash' ? 1 : 2;
        if (exchanged || slashes === 0 || slashes !== wanted) { return; }
        exchanged = true;
        if (typeof exchange.when === 'number') { setTimeout(window.__exchangeField, exchange.when); } else { window.__exchangeField(); }
      });

      if (exchange.stopsKeys) {
        // The page hears its own input event (above) from the window: it stops there for everyone else
        for (const type of ['keydown', 'beforeinput', 'input']) {
          window.addEventListener(type, (event) => {
            if (!(event.target instanceof HTMLTextAreaElement)) { return; }
            event.stopPropagation();
            if (type === 'input' && event.data === '/' && event.target.value.split('/').length === 3 && !exchanged) {
              exchanged = true;
              setTimeout(window.__exchangeField, exchange.when);
            }
          }, true);
        }
      }
    </script>
  </body>
</html>
`;

/** Opens the stand-in at ChatGPT's address, the caret in its <textarea> once the Prompts button shows. */
export async function openExchangePage(context: BrowserContext, exchange: Exchange): Promise<Page> {
  const page = await context.newPage();
  await page.route('https://chatgpt.com/**', async (route) => {
    await (route.request().resourceType() === 'document'
      ? route.fulfill({ status: 200, contentType: 'text/html', body: pageOf(exchange) })
      : route.abort());
  });
  await page.goto('https://chatgpt.com/', { waitUntil: 'domcontentloaded' });
  await expect(promptsButton(page)).toHaveCount(1);
  await page.locator(FIELD).click();
  return page;
}

/** Has the page put its editor in place now, or another one in place of that one. */
export const exchangeField = (page: Page) => page.evaluate(() => { (window as unknown as { __exchangeField: () => void }).__exchangeField(); });
