import type { BrowserContext, Page } from '@playwright/test';

import { expect } from './extension';
import { ENTER_COUNTER, promptsButton } from './platform-pages';

/** The field a stand-in page shows */
export const FIELD = '.field:visible';

/** An empty editor as ChatGPT's (tests/fixtures/composers/chatgpt.html), or one that holds `text` */
export const editorHtml = (text = ''): string =>
  `<div class="field ProseMirror" contenteditable="true" role="textbox">${text === '' ? '<p><br></p>' : `<p>${text}</p>`}</div>`;

/** A composer around `field`, with the Toolbar the Prompts button goes in */
const composerPage = (field: string, script: string): string => /* html */ `
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Chat</title>
    <style>
      body { font-family: sans-serif; margin: 24px; }
      .field { display: block; width: 480px; min-height: 60px; padding: 8px; border: 1px solid #ccc; white-space: pre-wrap; }
    </style>
  </head>
  <body>
    <main>
      <form>
        <fieldset>
          <div id="composer">${field}</div>
          <div><button type="button" aria-label="Dictate">Mic</button><button type="button" aria-label="Start Voice">Voice</button></div>
        </fieldset>
      </form>
    </main>${ENTER_COUNTER}
    <script>${script}</script>
  </body>
</html>
`;

/** Serves a page with `field` in its composer at `url`, and opens it with the caret in that field, once the Prompts button shows. */
export async function openComposer(context: BrowserContext, url: string, field: string, script = ''): Promise<Page> {
  const page = await context.newPage();
  await page.route(`${new URL(url).origin}/**`, async (route) => {
    await (route.request().resourceType() === 'document'
      ? route.fulfill({ status: 200, contentType: 'text/html', body: composerPage(field, script) })
      : route.abort());
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await expect(promptsButton(page)).toHaveCount(1);
  await page.locator(FIELD).click();
  return page;
}

export interface Loading {
  /** When the editor comes: in the task that writes the second slash, or so many milliseconds after. Without it, when the test calls `exchangeField`. */
  after?: 'same task' | number;
  /** The text the <textarea> holds as the page opens */
  draft?: string;
  /** The page gives its editor the focus again, so many milliseconds after it came */
  focusAt?: number[];
  /** The page does not mark its <textarea> with `data-has-text` */
  unmarked?: true;
}

/**
 * ChatGPT as it loads. Its composer shows a <textarea>, and a handler of the page on `window`, in the
 * capture phase, calls stopPropagation() on what the user does there, the seven events below among
 * others; it marks the field with `data-has-text`. The page then puts its editor in that place, with
 * the text, and with the focus and the caret once the <textarea> has had them, wherever the focus is now.
 */
const loadingScript = (loading: Loading): string => /* js */ `
  const loading = ${JSON.stringify(loading)};
  let armed = loading.after !== undefined;
  let stop;
  let hadFocus = false;

  const mark = (field) => { if (!loading.unmarked) { field.dataset.hasText = String(field.value.trim() !== ''); } };
  const load = (field) => {
    stop?.abort();
    stop = new AbortController();
    mark(field);
    field.addEventListener('focus', () => { hadFocus = true; });
    for (const type of ['keydown', 'beforeinput', 'input', 'paste', 'compositionstart', 'pointerdown', 'click']) {
      window.addEventListener(type, (event) => {
        if (event.target !== field) { return; }
        event.stopPropagation();
        if (type !== 'input') { return; }
        mark(field);
        if (armed && field.value.includes('//')) {
          armed = false;
          if (loading.after === 'same task') { window.__exchange(); } else { setTimeout(window.__exchange, loading.after); }
        }
      }, { capture: true, signal: stop.signal });
    }
  };

  /** What React does when it does not keep the <textarea> the server sent: another one, with the same text */
  window.__exchangeTextarea = () => {
    const old = document.querySelector('.field');
    const next = old.cloneNode();
    next.value = old.value;
    const focused = document.activeElement === old;
    old.replaceWith(next);
    next.setSelectionRange(old.selectionStart, old.selectionEnd);
    if (focused) { next.focus(); }
    load(next);
  };

  /** Puts the editor in the place of the <textarea>, or 'instead', at 'address' when there is one */
  window.__exchange = (instead, address) => {
    const old = document.querySelector('.field');
    if (address) { history.pushState(null, '', address); }
    stop.abort();
    if (instead) { old.outerHTML = instead; return; }
    const editor = document.createElement('div');
    editor.className = 'field ProseMirror';
    editor.contentEditable = 'true';
    editor.setAttribute('role', 'textbox');
    for (const line of old.value.split('\\n')) {
      const paragraph = document.createElement('p');
      paragraph.append(line === '' ? document.createElement('br') : line);
      editor.append(paragraph);
    }
    old.replaceWith(editor);
    if (hadFocus) {
      editor.focus();
      const lines = old.value.slice(0, old.selectionStart).split('\\n');
      const paragraph = editor.children[lines.length - 1];
      getSelection().collapse(paragraph.firstChild instanceof Text ? paragraph.firstChild : paragraph, lines.at(-1).length);
    }
    for (const ms of loading.focusAt ?? []) { setTimeout(() => { editor.focus(); }, ms); }
  };

  load(document.querySelector('.field'));
`;

/** Opens ChatGPT's stand-in while it loads, the caret in its <textarea>. */
export const openLoadingPage = (context: BrowserContext, loading: Loading = {}): Promise<Page> =>
  openComposer(context, 'https://chatgpt.com/', `<textarea class="field" placeholder="Ask anything" rows="1">${loading.draft ?? ''}</textarea>`, loadingScript(loading));

type Exchanges = { __exchange: (instead?: string, address?: string) => void; __exchangeTextarea: () => void };

/** The page puts its editor in the place of its <textarea> now; or `instead`, some HTML, and at `address`, another conversation. */
export const exchangeField = (page: Page, { instead, address }: { instead?: string; address?: string } = {}): Promise<void> =>
  page.evaluate(([html, to]) => { (window as unknown as Exchanges).__exchange(html, to); }, [instead, address] as const);

/** The page puts another <textarea> in the place of the first */
export const exchangeTextarea = (page: Page): Promise<void> => page.evaluate(() => { (window as unknown as Exchanges).__exchangeTextarea(); });
