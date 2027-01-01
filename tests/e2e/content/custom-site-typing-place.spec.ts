/**
 * E2E: where the user types can change with no move to a field beside the one of the `//` (My-Prompt-Manager-qxto)
 *
 * On a Custom site, the page makes a password of the text field itself, or moves the user to a field inside its
 * editor: both are in the path of the key, and the Prompt selector took them for the field of the `//`. The password
 * then showed in clear in its search. A canvas whose text the page writes itself (EditContext) is a field too.
 *
 * What is typed there is there, whole, and the selector stays closed. The letters typed after the `//` come back in
 * the draft, and never in a password. Beside the field: selector-focus-elsewhere.spec.ts.
 */

import type { Page } from '@playwright/test';

import { DEFAULT_CATEGORY } from '../../../src/types';
import { holdLibrary } from '../fixtures/content-script-world';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME, CUSTOM_SITE_URL } from '../fixtures/custom-site-build';
import { expect, test } from '../fixtures/extension';
import { typeAtPace } from '../fixtures/keys-in-a-burst';
import { promptSelector } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';

test.use({ extensionPath: CUSTOM_SITE_EXTENSION_PATH });

const editorWith = (inner: string): string =>
  `<div id="field" contenteditable="true"><p>Hi</p><div contenteditable="false">${inner}</div></div>`;

type PlaceWindow = { __read: () => string };

/** The field of the page, and what moves the user: it keeps, in `__read`, how to read what was typed there */
const PLACES: Record<string, { field: string; move: () => void; typed: string; draft: string }> = {
  'the field itself, a password now': {
    field: '<input id="field" type="text" value="Hi">',
    move: () => {
      const field = document.querySelector('#field') as HTMLInputElement;
      field.type = 'password';
      (window as unknown as PlaceWindow).__read = () => field.value;
    },
    typed: 'Hi pass1word',
    // The letters are not put in it, nor once it shows as text again
    draft: 'Hi pass1word',
  },
  'a password inside the editor': {
    field: editorWith('<input type="password">'),
    move: () => {
      const password = document.querySelector('input') as HTMLInputElement;
      password.focus();
      (window as unknown as PlaceWindow).__read = () => password.value;
    },
    typed: 'pass1word',
    draft: 'Hi ',
  },
  // The editor of the // is no editor by then, and the field inside it is still another one
  'a password inside the editor, which the page locks': {
    field: editorWith('<input type="password">'),
    move: () => {
      const password = document.querySelector('input') as HTMLInputElement;
      (document.querySelector('#field') as HTMLElement).contentEditable = 'false';
      password.focus();
      (window as unknown as PlaceWindow).__read = () => password.value;
    },
    typed: 'pass1word',
    draft: 'Hi ',
  },
  'a text field inside what is no editor any more': {
    field: editorWith('<input>'),
    move: () => {
      const text = document.querySelector('input') as HTMLInputElement;
      text.focus();
      document.querySelector('#field')?.removeAttribute('contenteditable');
      (window as unknown as PlaceWindow).__read = () => text.value;
    },
    typed: 'pass1word',
    draft: 'Hi ',
  },
  'a password in a closed shadow root inside the editor': {
    field: editorWith('<div id="host"></div>'),
    move: () => {
      const password = document.createElement('input');
      password.type = 'password';
      document.querySelector('#host')?.attachShadow({ mode: 'closed' }).append(password);
      password.focus();
      (window as unknown as PlaceWindow).__read = () => password.value;
    },
    typed: 'pass1word',
    draft: 'Hi ',
  },
  'a password in a frame inside the editor': {
    field: editorWith('<iframe></iframe>'),
    move: () => {
      const inside = document.querySelector('iframe')?.contentDocument as Document;
      inside.body.innerHTML = '<input type="password">';
      const password = inside.querySelector('input') as HTMLInputElement;
      password.focus();
      (window as unknown as PlaceWindow).__read = () => password.value;
    },
    typed: 'pass1word',
    draft: 'Hi ',
  },
  'a canvas whose text the page writes itself': {
    field: '<textarea id="field">Hi</textarea><canvas tabindex="0" height="40"></canvas>',
    move: () => {
      const canvas = document.querySelector('canvas') as HTMLCanvasElement;
      const text = new (window as unknown as { EditContext: new () => { text: string } }).EditContext();
      Object.assign(canvas, { editContext: text });
      canvas.focus();
      (window as unknown as PlaceWindow).__read = () => text.text;
    },
    typed: 'pass1word',
    draft: 'Hi ',
  },
};

const fieldText = (page: Page) => page.locator('#field').evaluate((field) => {
  const text = 'value' in field ? String(field.value) : field.querySelector('p')?.textContent ?? '';
  return text.replace(/\u00a0/g, ' ');
});

test.describe('What the user types once the page has changed where it goes is there, not in the Prompt selector', () => {
  // With no letter after the //, no key has dropped the opening when the Library comes
  const openings = [['', 0], ['su', 0], ['su', 3]] as const;
  for (const [name, { field, move, typed, draft }] of Object.entries(PLACES)) {
    for (const [letters, keys] of openings) {
      test(`"//${letters}", then ${name}, the Library after ${String(keys)} keys`, async ({ context, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: [createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this.', category: DEFAULT_CATEGORY })] });
        await storage.seed({
          promptLibrarySettings: {
            enabledSites: [],
            customSites: [{ hostname: CUSTOM_SITE_HOSTNAME, displayName: 'Team notes', enabled: true, dateAdded: 1, positioning: { mode: 'custom', placement: 'after', selector: '#field' } }],
          },
        });
        const page = await context.newPage();
        await page.route(CUSTOM_SITE_URL, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: `<!DOCTYPE html><title>Team notes</title>${field}` }));
        await page.goto(CUSTOM_SITE_URL);
        await expect(page.locator('.prompt-library-icon-base')).toBeVisible();
        const readLibrary = await holdLibrary(page, extensionId);
        const cdp = await context.newCDPSession(page);
        await page.locator('#field').evaluate((element) => {
          (element as HTMLElement).focus();
          const text = element.querySelector('p');
          if (text) { document.getSelection()?.selectAllChildren(text); document.getSelection()?.collapseToEnd(); } else { (element as HTMLInputElement).setSelectionRange(2, 2); }
        });
        await typeAtPace(cdp, ' //', 30);
        await expect.poll(() => fieldText(page)).toBe('Hi ');
        await typeAtPace(cdp, letters, 10);

        await page.evaluate(move);
        await typeAtPace(cdp, 'pass1word'.slice(0, keys), 20);
        await readLibrary();
        await page.waitForTimeout(150);
        await typeAtPace(cdp, 'pass1word'.slice(keys), 20);

        await expect(promptSelector(page)).toBeHidden();
        expect(await page.evaluate(() => (window as unknown as PlaceWindow).__read())).toBe(typed);

        // The user is back in the draft
        await page.evaluate(() => {
          (document.activeElement as HTMLElement).blur();
          const back = document.querySelector('#field') as HTMLElement;
          if (back instanceof HTMLInputElement) { back.type = 'text'; } else if (!('value' in back)) { back.contentEditable = 'true'; }
          back.focus();
        });
        expect(await fieldText(page)).toBe(draft === typed ? draft : `${draft}${letters}`);
        await expect(promptSelector(page)).toBeHidden();
      });
    }
  }
});
