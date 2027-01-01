/**
 * The hosts to grant (tickets My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b): copilot.com, where
 * copilot.microsoft.com now redirects (HTTP 301, seen on 2026-11-25), a host of Copilot; and
 * copilot.cloud.microsoft, where a work account lands from m365.cloud.microsoft and
 * copilot.microsoft.com, a host of Microsoft 365 Copilot. The manifest lists neither, so an update
 * disables no one (src/test/guardrails/manifestHosts.test.ts): the extension runs on each once the
 * user grants it, through the optional host permission, and stops when the grant is revoked.
 *
 * Playwright cannot accept Chrome's permission prompt: the grants come from the test-only build of
 * fixtures/hosts-to-grant-build.ts, as utils/hostGrants.ts says.
 *
 * - Before the grant, on dist/ as built: Chrome holds no grant, the page gets no Prompts button,
 *   and a // typed there stays in the field.
 * - Granted while its page is open: the page gets the content script with no reload, the Prompts
 *   button shows in its toolbar, // opens the Prompt selector, and a Prompt is inserted.
 * - Revoked with the call Settings makes, on dist/ as built holding an optional grant: the open
 *   Prompt selector and the Prompts button go, and a // typed there stays.
 * - Withheld while its page is open, as Chrome's site access "On click" or the toggle in
 *   chrome://extensions does: Chrome then never settles a script the service worker runs in that
 *   tab, so the service worker tells the content script before anything else. The Prompts button
 *   goes, a // typed there stays, and the button comes back when the host is granted again, with no
 *   reload.
 * - Granted while Copilot is off: the page open there gets the Prompts button and // as the Microsoft
 *   Copilot switch is turned on, with no reload, and one button still after off and on again
 *   (My-Prompt-Manager-ot6c).
 * - Granted, revoked, while a dialog (alert()) holds one tab there, which then answers nothing: the
 *   other host's tab and a second tab at the same host follow within seconds, and the held tab ends,
 *   once its dialog closes, on the grant Chrome holds then.
 * - Held by a dialog as Pick Element starts there: once Chrome has granted the page, the switches that ask
 *   Chrome wait for it no longer, and Settings left frees every control at once, not after 15 s.
 *
 * Each host runs on the stand-in of its Platform's composer (fixtures/platform-pages.ts): Copilot's
 * textarea, and the Lexical editor read at copilot.cloud.microsoft with Copilot's own slash menu.
 * Screenshots, light and dark, in test-results/hosts-to-grant/.
 *
 * The tests that read nothing drawn in the colors of a theme run in light alone (ONE_THEME,
 * tests/e2e/utils/themes.ts), whatever the surfaces above say.
 */
import type { BrowserContext, Dialog, Page } from '@playwright/test';

import { type CustomSite, DEFAULT_CATEGORY } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { HOSTS_TO_GRANT_EXTENSION_PATH } from '../fixtures/hosts-to-grant-build';
import { insertionPill } from '../fixtures/insertion-flow';
import { type EditorFixture, openPlatform, PLATFORM_FIELD, type PlatformFixture, promptRow, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { isGranted, launchWithOptionalGrant, revokeAsSettingsDoes, setHostGrant } from '../utils/hostGrants';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = 'test-results/hosts-to-grant';

const REVIEW = createPromptSeed({
  id: 'review',
  title: 'Review a pull request',
  content: 'Review this pull request as a senior engineer, and end with a one-line verdict.',
  category: DEFAULT_CATEGORY,
});

interface HostToGrant {
  hostname: string;
  /** The stand-in of its Platform's composer, served at this host */
  composer: PlatformFixture | EditorFixture;
  /** A host of the same Platform the manifest lists, where the content script runs on its own */
  manifestHost: string;
}

const HOSTS: readonly HostToGrant[] = [
  { hostname: 'copilot.com', composer: 'copilot', manifestHost: 'copilot.microsoft.com' },
  { hostname: 'copilot.cloud.microsoft', composer: 'm365copilot-editor', manifestHost: 'm365.cloud.microsoft' },
];

const openAt = (context: BrowserContext, host: HostToGrant, hostname: string): Promise<Page> =>
  openPlatform(context, host.composer, { url: `https://${hostname}/` });

/**
 * What the composer holds: the textarea's value, or the text of the Lexical editor, less the hidden
 * zero-width marks Copilot's slash menu puts in the paragraph while it is open
 */
const composerText = (page: Page, host: HostToGrant): Promise<string> =>
  host.composer === 'copilot'
    ? page.locator(PLATFORM_FIELD.copilot).inputValue()
    : page.locator('[data-lexical-editor] [data-lexical-text]:not([aria-hidden])').allTextContents().then((parts) => parts.join(''));

/**
 * Proves the content script is not in a page opened first: the same composer, opened after it at
 * a host of the manifest, gets its Prompts button, and by then the content script would have run
 * in the page opened first too.
 */
async function expectNothingRuns(context: BrowserContext, host: HostToGrant, page: Page): Promise<void> {
  const reference = await openAt(context, host, host.manifestHost);
  await expect(promptsButton(reference)).toHaveCount(1, { timeout: 30_000 });
  await reference.close();
  await expect(promptsButton(page)).toHaveCount(0);
}

/** Types // at the end of the composer: it stays, and no Prompt selector opens */
async function expectSlashesStay(page: Page, host: HostToGrant, before: string): Promise<void> {
  await page.locator(PLATFORM_FIELD[host.composer]).click();
  await page.keyboard.press('End');
  await page.keyboard.type('//');
  await page.waitForTimeout(400);
  await expect.poll(() => composerText(page, host), { message: 'the // stays where it was typed' }).toBe(`${before}//`);
  await expect(page.locator('#mpm-prompt-selector')).toHaveCount(0);
}

/** Opens an alert() in a page: until it closes, the page runs no script and answers no message */
async function holdWithDialog(page: Page): Promise<Dialog> {
  const opened = page.waitForEvent('dialog');
  await page.evaluate(() => { setTimeout(() => { alert('Still there?'); }, 0); });
  return opened;
}

/** Dark screenshots are of a dark page, beside the extension's dark theme */
const darkenPage = (page: Page) =>
  page.addStyleTag({ content: 'html { color-scheme: dark; } body { background: #16181d; color: #e4e7eb; } .field { background: #1f2329; color: #e4e7eb; border-color: #3e4c59; }' });

test.describe('Before the grant, as built', () => {
  for (const host of HOSTS) {
    test(`${host.hostname}: Chrome holds no grant, no Prompts button, and a // typed there stays`, async ({ context, storage }) => {
      await seedLibrary(storage, { prompts: [REVIEW] });
      expect(await isGranted(context, host.hostname)).toBe(false);

      const page = await openAt(context, host, host.hostname);
      await page.waitForLoadState('load');
      await expectNothingRuns(context, host, page);

      await expectSlashesStay(page, host, '');
      await expect(promptsButton(page)).toHaveCount(0);
    });
  }
});

test.describe('Granted while its page is open', () => {
  test.use({ extensionPath: HOSTS_TO_GRANT_EXTENSION_PATH });

  for (const host of HOSTS) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${host.hostname} (${theme}): the page gets the Prompts button in its toolbar, // opens the Prompt selector, and a Prompt is inserted`, async ({
        context,
        storage,
        extensionId,
      }) => {
        test.setTimeout(120_000);
        await seedLibrary(storage, { prompts: [REVIEW], settings: { theme } });
        // The test build holds the grant from its install: take it back while no tab is open there
        await setHostGrant(context, extensionId, host.hostname, false);

        const page = await openAt(context, host, host.hostname);
        await page.waitForLoadState('load');
        if (theme === 'dark') {
          await darkenPage(page);
        }
        await page.setViewportSize({ width: 900, height: 600 });
        const field = page.locator(PLATFORM_FIELD[host.composer]);
        const text = () => composerText(page, host);
        await expectNothingRuns(context, host, page);

        // Granted: the tab already open gets the content script, with no reload
        await setHostGrant(context, extensionId, host.hostname, true);
        const button = promptsButton(page);
        await expect(button).toHaveAttribute('data-mpm-placement', 'toolbar', { timeout: 30_000 });
        await expect(button).toHaveClass(theme === 'dark' ? /dark-theme/ : /^(?!.*dark-theme)/);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/${host.hostname}-granted-${theme}.png`, animations: 'disabled' });

        // // opens the Prompt selector, and goes
        await field.click();
        await page.keyboard.type('//');
        const selector = promptSelector(page);
        await expect(selector).toBeVisible({ timeout: 30_000 });
        await expect(page.locator('#mpm-prompt-selector')).toHaveAttribute('data-theme', theme);
        await expect.poll(text, { message: 'the // is gone' }).toBe('');
        await page.screenshot({ path: `${SCREENSHOT_DIR}/${host.hostname}-selector-${theme}.png`, animations: 'disabled' });

        // Insertion: the Prompt, once, as stored
        await promptRow(page, REVIEW.id).click();
        await expect(selector).toBeHidden();
        await expect.poll(text, { message: 'the Prompt, once' }).toBe(REVIEW.content);
        await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
      });
    }
  }
});

test.describe('Withheld while its page is open', () => {
  test.use({ extensionPath: HOSTS_TO_GRANT_EXTENSION_PATH });

  for (const host of HOSTS) {
    for (const theme of ONE_THEME) {
      test(`${host.hostname} (${theme}): the Prompts button goes, and comes back when the host is granted again`, async ({
        context,
        storage,
        extensionId,
      }) => {
        test.setTimeout(120_000);
        await seedLibrary(storage, { prompts: [REVIEW], settings: { theme } });
        // The test build holds the grant from its install: the page gets the content script
        const page = await openAt(context, host, host.hostname);
        if (theme === 'dark') {
          await darkenPage(page);
        }
        await page.setViewportSize({ width: 900, height: 600 });
        const button = promptsButton(page);
        await expect(button).toHaveAttribute('data-mpm-placement', 'toolbar', { timeout: 30_000 });

        await setHostGrant(context, extensionId, host.hostname, false);

        await expect(button).toHaveCount(0);
        await expectSlashesStay(page, host, '');
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/${host.hostname}-withheld-${theme}.png`, animations: 'disabled' });

        // Granted again: the content script the withhold stopped starts again, with no reload
        await setHostGrant(context, extensionId, host.hostname, true);
        await expect(button).toHaveAttribute('data-mpm-placement', 'toolbar', { timeout: 30_000 });
      });
    }
  }
});

test.describe('Held by a dialog', () => {
  test.use({ extensionPath: HOSTS_TO_GRANT_EXTENSION_PATH });

  /** The service worker waits 2 s for a page (PAGE_PROBE_TIMEOUT_MS); the dialog stays open far longer */
  const FOLLOWED = { timeout: 10_000 };
  const [personal, work] = HOSTS;

  /** A tab at copilot.com with the content script, its page held */
  const openHeld = async (context: BrowserContext): Promise<{ held: Page; dialog: Dialog }> => {
    const held = await openAt(context, personal, personal.hostname);
    await expect(promptsButton(held)).toHaveCount(1, { timeout: 30_000 });
    return { held, dialog: await holdWithDialog(held) };
  };

  /** // typed in the empty composer opens the Prompt selector, once */
  const expectSlashesOpen = async (page: Page, host: HostToGrant): Promise<void> => {
    await page.locator(PLATFORM_FIELD[host.composer]).click();
    await page.keyboard.type('//');
    await expect(promptSelector(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#mpm-prompt-selector')).toHaveCount(1);
  };

  test('copilot.com held, copilot.cloud.microsoft revoked: its open tab loses the Prompts button and //', async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { prompts: [REVIEW] });
    const { dialog } = await openHeld(context);
    const other = await openAt(context, work, work.hostname);
    await expect(promptsButton(other)).toHaveCount(1, { timeout: 30_000 });

    // Two passes: the second waits for the first, held by the tab at copilot.com
    await setHostGrant(context, extensionId, personal.hostname, false);
    await setHostGrant(context, extensionId, work.hostname, false);

    await expect(promptsButton(other)).toHaveCount(0, FOLLOWED);
    await expectSlashesStay(other, work, '');
    await dialog.accept();
  });

  test('copilot.com held, copilot.cloud.microsoft granted: its open tab gets the Prompts button and //', async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { prompts: [REVIEW] });
    await setHostGrant(context, extensionId, work.hostname, false);
    const { dialog } = await openHeld(context);
    const other = await openAt(context, work, work.hostname);
    await other.waitForLoadState('load');
    await expectNothingRuns(context, work, other);

    await setHostGrant(context, extensionId, work.hostname, true);

    await expect(promptsButton(other)).toHaveCount(1, FOLLOWED);
    await expectSlashesOpen(other, work);
    await dialog.accept();
  });

  for (const { changes, ends } of [
    { changes: [false, true], ends: 'granted' },
    { changes: [false, true, false], ends: 'revoked' },
  ]) {
    test(`one tab at copilot.com held, its host revoked and granted in turn, ${ends} last: a second tab there follows each, and the held one ends ${ends} once its dialog closes`, async ({ context, storage, extensionId }) => {
      test.setTimeout(120_000);
      await seedLibrary(storage, { prompts: [REVIEW] });
      const { held, dialog } = await openHeld(context);
      const second = await openAt(context, personal, personal.hostname);
      await expect(promptsButton(second)).toHaveCount(1, { timeout: 30_000 });

      for (const granted of changes) {
        await setHostGrant(context, extensionId, personal.hostname, granted);
        await expect(promptsButton(second)).toHaveCount(granted ? 1 : 0, FOLLOWED);
      }

      // The held page heard nothing yet: it hears each change now, in turn
      await dialog.accept();
      if (ends === 'granted') {
        await held.waitForTimeout(1_000);
        await expect(promptsButton(held)).toHaveCount(1, FOLLOWED);
        await expectSlashesOpen(held, personal);
      } else {
        await expect(promptsButton(held)).toHaveCount(0, FOLLOWED);
        await expectSlashesStay(held, personal, '');
        await held.waitForTimeout(1_000);
        await expect(promptsButton(held)).toHaveCount(0);
        await expectSlashesStay(second, personal, '');
      }
    });
  }
});

test.describe('Granted, from Settings in the side panel', () => {
  test.use({ extensionPath: HOSTS_TO_GRANT_EXTENSION_PATH });

  const openSettings = async (page: Page, extensionId: string): Promise<void> => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    await page.getByTestId('tab-settings').click();
  };

  for (const host of HOSTS) {
    for (const theme of ONE_THEME) {
      test(`${host.hostname} (${theme}): open since before the Microsoft Copilot switch was turned on, the page gets the Prompts button and // with no reload; off then on again, one button`, async ({ context, page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: [REVIEW], settings: { theme } });
        await storage.seed({ promptLibrarySettings: { platformChoices: { 'copilot.microsoft.com': false }, customSites: [] } });
        const chat = await openAt(context, host, host.hostname);
        await chat.waitForLoadState('load');
        if (theme === 'dark') {
          await darkenPage(chat);
        }
        await chat.setViewportSize({ width: 900, height: 600 });
        await openSettings(page, extensionId);
        const copilot = page.getByRole('switch', { name: 'Microsoft Copilot', exact: true });
        await expect(copilot).toHaveAttribute('aria-checked', 'false');
        // Chrome's grant stands while Copilot is off
        await expect(page.getByRole('switch', { name: host.hostname, exact: true })).toHaveAttribute('aria-checked', 'true');
        await expect(promptsButton(chat)).toHaveCount(0);

        await copilot.click();
        await expect(copilot).toHaveAttribute('aria-checked', 'true');
        await expect(promptsButton(chat)).toHaveAttribute('data-mpm-placement', 'toolbar', { timeout: 30_000 });
        await expect(promptsButton(chat)).toHaveClass(theme === 'dark' ? /dark-theme/ : /^(?!.*dark-theme)/);

        // The content script in the page follows the switch from now on: the one asked for again adds no second
        await copilot.click();
        await expect(copilot).toHaveAttribute('aria-checked', 'false');
        await expect(promptsButton(chat)).toHaveCount(0);
        await copilot.click();
        await expect(copilot).toHaveAttribute('aria-checked', 'true');
        await expect(promptsButton(chat)).toHaveAttribute('data-mpm-placement', 'toolbar', { timeout: 30_000 });
        await page.waitForTimeout(1_000);
        await expect(promptsButton(chat)).toHaveCount(1);

        await chat.bringToFront();
        await chat.locator(PLATFORM_FIELD[host.composer]).click();
        await chat.keyboard.type('//');
        await expect(promptSelector(chat)).toBeVisible({ timeout: 30_000 });
        await expect(chat.locator('#mpm-prompt-selector')).toHaveCount(1);
        await expect.poll(() => composerText(chat, host), { message: 'the // is gone' }).toBe('');
        await chat.screenshot({ path: `${SCREENSHOT_DIR}/${host.hostname}-copilot-turned-on-${theme}.png`, animations: 'disabled' });
      });
    }
  }

  test('copilot.com held by a dialog as Pick Element starts there: the switches that ask Chrome are free meanwhile, and Settings left frees the form at once', async ({ context, page, storage, extensionId }) => {
    /** A switch, a button or a row freed for good reason comes within this; the page is waited for 15 s */
    const SOON = { timeout: 5_000 };
    const [host] = HOSTS;
    const ollama: CustomSite = { hostname: 'ollama.lan', displayName: 'Ollama', enabled: false, dateAdded: 1_760_000_000_000 };
    await seedLibrary(storage, { prompts: [REVIEW], settings: { theme: 'light', interfaceMode: 'sidepanel' } });
    await storage.seed({ promptLibrarySettings: { platformChoices: {}, customSites: [ollama] } });
    await setHostGrant(context, extensionId, 'copilot.cloud.microsoft', false);
    await openSettings(page, extensionId);
    const section = page.getByRole('region', { name: 'AI sites' });
    const openForm = async (): Promise<void> => {
      await section.getByRole('button', { name: /Add a custom site/ }).click();
      await section.getByRole('button', { name: /Manual Configuration/ }).click();
    };
    // The form opened first: at copilot.com, a site the extension works on, no form opens. Its tab opened
    // since is the active one, which Pick Element picks on from the side panel
    await openForm();
    const chat = await openAt(context, host, host.hostname);
    await expect(promptsButton(chat)).toHaveAttribute('data-mpm-placement', 'toolbar', { timeout: 30_000 });
    const dialog = await holdWithDialog(chat);

    await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
    await expect(section.getByRole('button', { name: 'Picking...', exact: true })).toBeVisible();
    // Off, each would ask Chrome: the page's request is over, though the page has not answered
    const wouldAsk = [
      section.getByRole('switch', { name: 'Ollama', exact: true }),
      section.getByRole('switch', { name: 'copilot.cloud.microsoft', exact: true })
    ];
    for (const control of wouldAsk) {
      await expect(control).toHaveAttribute('aria-checked', 'false');
      await expect(control).not.toHaveAttribute('aria-disabled', SOON);
    }
    // The form waits for its own picker
    await expect(section.getByRole('button', { name: 'Add Site', exact: true })).toHaveAttribute('aria-disabled', 'true');

    await page.getByTestId('tab-library').click();
    await page.getByTestId('tab-settings').click();
    // Another tab than copilot.com, where a form opens
    await page.bringToFront();
    await expect(section.getByRole('button', { name: /Add a custom site/ })).toBeEnabled(SOON);
    await expect(section.getByRole('button', { name: /Add a custom site/ })).not.toHaveAttribute('aria-disabled', SOON);
    await openForm();
    for (const name of ['Pick Element', 'Add Site', 'Cancel']) {
      await expect(section.getByRole('button', { name, exact: true })).not.toHaveAttribute('aria-disabled', SOON);
    }
    for (const control of wouldAsk) {
      await expect(control).not.toHaveAttribute('aria-disabled', SOON);
    }

    // The page answers at last: the pick given up starts nothing on it
    await dialog.accept();
    await chat.waitForTimeout(1_000);
    await expect(chat.locator('#mpm-element-picker-overlay')).toHaveCount(0);
  });
});

test.describe('Revoked with the call Settings makes', () => {
  for (const host of HOSTS) {
    for (const theme of ONE_THEME) {
      test(`${host.hostname} (${theme}): the open Prompt selector and the Prompts button go, and // opens nothing`, async () => {
        test.setTimeout(180_000);
        const install = await launchWithOptionalGrant();
        try {
          const { context, worker, storage } = install;
          // dist/ as built: the host is no host of the manifest, and Chrome holds its grant as an optional one
          expect(await worker.evaluate(() => chrome.runtime.getManifest().host_permissions)).not.toContain(`https://${host.hostname}/*`);
          expect(await isGranted(context, host.hostname)).toBe(true);
          await seedLibrary(storage, { prompts: [REVIEW], settings: { theme } });

          const page = await openAt(context, host, host.hostname);
          if (theme === 'dark') {
            await darkenPage(page);
          }
          await page.setViewportSize({ width: 900, height: 600 });
          const button = promptsButton(page);
          await expect(button).toHaveAttribute('data-mpm-placement', 'toolbar', { timeout: 30_000 });

          // An Insertion, then the Prompt selector open from the Prompts button when the grant goes
          await page.locator(PLATFORM_FIELD[host.composer]).click();
          await page.keyboard.type('//');
          await expect(promptSelector(page)).toBeVisible({ timeout: 30_000 });
          await promptRow(page, REVIEW.id).click();
          await expect.poll(() => composerText(page, host), { message: 'the Prompt, once' }).toBe(REVIEW.content);
          await expect(insertionPill(page)).toBeHidden({ timeout: 15_000 });
          await button.click();
          await expect(promptSelector(page)).toBeVisible();

          await revokeAsSettingsDoes(worker, host.hostname);

          await expect(button).toHaveCount(0);
          await expect(page.locator('#mpm-prompt-selector')).toHaveCount(0);
          await expectSlashesStay(page, host, REVIEW.content);
          await page.mouse.move(0, 0);
          await page.screenshot({ path: `${SCREENSHOT_DIR}/${host.hostname}-revoked-${theme}.png`, animations: 'disabled' });
          // Still nothing a moment later: no restart behind the user's back
          await page.waitForTimeout(1_000);
          await expect(button).toHaveCount(0);
        } finally {
          await install.close();
        }
      });
    }
  }
});
