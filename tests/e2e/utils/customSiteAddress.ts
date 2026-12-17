/**
 * The Website URL field of Add a custom site (src/components/settings/AddCustomSiteForm.tsx), and the
 * race of its autofill with Playwright's `fill()` (My-Prompt-Manager-497j).
 *
 * Settings reads the active tab with `chrome.tabs.query` (usePickerWindow), and the form fills its empty
 * address field with that tab's address: in a test, the extension page's own address. The read is
 * async. `fill()` selects the field's text, then inserts the address in a second step; under load the
 * read lands between the two, and the field ends one of two ways. The tab's address is in the field as
 * the insert lands, and the address typed goes after it: `chrome-extension://<id>/src/popup.htmlchat.example.com`.
 * Or the insert lands first, and the form's fill, decided in a render before it, is applied after it:
 * React 19 leaves the tab's address alone, and the address typed is lost.
 */

import type { Locator, Page } from '@playwright/test';

import { expect } from '../fixtures/extension';

/**
 * How long `fillAddress` fills the field again. `toPass` has no time limit of its own (Playwright 1.65),
 * so a field that never holds the address, the form filling it after every fill, ran to the test's
 * timeout: 60 s, 2 min with CI's retry (My-Prompt-Manager-pyvt)
 */
const FILL_ADDRESS_TIMEOUT_MS = 10_000;

/** The window property `autofillTheAddressMidFill` sets once the page's active-tab read is answered and held */
const ACTIVE_TAB_READ_HELD = '__activeTabReadHeld';

/**
 * Types `address` in the Website URL field, then fills it again until the field holds `address` alone,
 * for FILL_ADDRESS_TIMEOUT_MS at most. Once the field holds text, the form no longer fills it, so a second
 * fill is the last one needed. Use it, not a plain `fill()`, for every address typed in that field.
 */
export const fillAddress = async (field: Locator, address: string): Promise<void> => {
  await expect(async () => {
    await field.fill(address);
    await expect(field).toHaveValue(address, { timeout: 1000 });
  }).toPass({ timeout: FILL_ADDRESS_TIMEOUT_MS });
};

/** In the page: the hold and the autofill of `autofillTheAddressMidFill`; `readHeld`, ACTIVE_TAB_READ_HELD */
const autofillMidFill = (readHeld: string): void => {
  let activeTabUrl = '';
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => { release = resolve; });

  const query = chrome.tabs.query.bind(chrome.tabs) as (queryInfo: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>;
  Object.defineProperty(chrome.tabs, 'query', {
    configurable: true,
    value: async (queryInfo: chrome.tabs.QueryInfo) => {
      const tabs = await query(queryInfo);
      if (queryInfo.active === true && queryInfo.currentWindow === true) {
        activeTabUrl = tabs[0]?.url ?? '';
        if (activeTabUrl) {
          (window as unknown as Record<string, boolean>)[readHeld] = true;
        }
        await released;
      }
      return tabs;
    },
  });

  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  const autofillOnce = (event: Event) => {
    const field = event.target;
    if (!(field instanceof HTMLInputElement) || field.id !== 'website-url' || field.value !== '' || !activeTabUrl) {
      return;
    }
    document.removeEventListener('beforeinput', autofillOnce, true);
    setValue?.call(field, activeTabUrl);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    release();
  };
  document.addEventListener('beforeinput', autofillOnce, true);
};

/**
 * Makes the race happen at the first fill of the Website URL field (`#website-url`) made once the page's
 * active tab is read, every time. Call it before the page opens, and wait for `activeTabReadHeld` before
 * that fill. It proves that `fillAddress` holds where a plain `fill()` does not (customSiteAddress.spec.ts).
 *
 * The page's `chrome.tabs.query({ active: true, currentWindow: true })` is held, so the field is still
 * empty when the fill selects its text. As the fill's insert starts (its `beforeinput`), the active
 * tab's address is written into the field as a person's typing is, which the form takes through its
 * `onChange`: what the form's autofill does when the read lands there. Then the read is answered, and
 * the form, finding the field filled, leaves it. Releasing the read alone at that moment is not
 * enough: Chrome runs the insert before the renders that bring the address in, so the race would
 * only happen under load. Until that fill, every active-tab read of the page waits, Pick Element's and
 * a test's own `page.evaluate` too.
 */
export const autofillTheAddressMidFill = async (page: Page): Promise<void> => {
  await page.addInitScript(autofillMidFill, ACTIVE_TAB_READ_HELD);
};

/**
 * Resolves once the page's active-tab read has answered and `autofillTheAddressMidFill` holds it. Settings
 * reads the tab as it opens, and the injection needs the tab's address: a fill made before the read
 * answers is not raced at all, so a plain `fill()` fails for the wrong reason, and `fillAddress` passes
 * having proven nothing (My-Prompt-Manager-pyvt)
 */
export const activeTabReadHeld = async (page: Page): Promise<void> => {
  await page.waitForFunction(
    (readHeld) => (window as unknown as Record<string, boolean | undefined>)[readHeld] === true,
    ACTIVE_TAB_READ_HELD,
    { timeout: 10_000 }
  );
};
