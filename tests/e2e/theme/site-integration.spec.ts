/**
 * E2E: the AI sites group of Settings on the color tokens (My-Prompt-Manager-el4.5.3, My-Prompt-Manager-7kd)
 *
 * One row per site in one card: logo, name, domain and switch. A site switched off keeps its logo, greyed
 * and dimmed. Custom sites follow the Platforms, with Export and Remove in a ⋯ menu; the last row adds one.
 * The Add a custom site form refuses a scheme typed without its colon, and reads http: and https: with no
 * slash as Chrome does (My-Prompt-Manager-igta), and refuses a host with a space, which Chromium reads as
 * %20 (My-Prompt-Manager-497j). Its error is an alert that describes the field, which it
 * marks invalid (My-Prompt-Manager-v4yo). An import that works gives the keyboard to the switch of the site
 * imported (My-Prompt-Manager-sd84); the import's preview lets the keyboard scroll its content, and scrolls
 * itself where the view is too short for its header and footer (My-Prompt-Manager-wy8f). A site of its
 * hostname added while it is open is warned of, and never replaced unwarned (My-Prompt-Manager-uml4), a
 * code's name with Hidden characters and its hostname with capitals included (My-Prompt-Manager-w52f).
 * Also captures light/dark screenshots as visual proof (test-results/site-integration/).
 */

import type { Locator, Page } from '@playwright/test';

import type { CustomSite } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { allowSiteAccessWhenAsked, giveAccessToSites, giveSiteAccess } from '../fixtures/site-access';
import { fillAddress } from '../utils/customSiteAddress';
import { animationsDone, focusRingOf, RING_TOLERANCE, ringSides } from '../utils/focusRing';
import { readWhileHovering } from '../utils/hover';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = 'test-results/site-integration';
const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const ERROR_BORDER = 'rgb(220, 38, 38)';

const EXPECTED = {
  light: {
    app: 'rgb(244, 241, 250)', card: 'rgb(255, 255, 255)', border: 'rgb(236, 230, 245)', divider: 'rgb(240, 235, 248)', muted: 'rgb(241, 237, 248)',
    primary: 'rgb(29, 21, 48)', secondary: 'rgb(92, 83, 112)', tertiary: 'rgb(111, 103, 135)', success: 'rgb(6, 95, 70)',
    accentSubtle: 'rgb(241, 235, 253)', accentText: 'rgb(91, 33, 182)', accentBorder: 'rgb(196, 181, 253)', dangerText: 'rgb(153, 27, 27)',
    raised: 'rgb(248, 246, 252)', strong: 'rgb(220, 212, 234)', faint: 'rgb(181, 173, 200)', accent: 'rgb(109, 40, 217)',
    subtle: 'rgb(244, 241, 250)', input: 'rgb(143, 135, 165)', dangerSubtle: 'rgb(253, 236, 236)', dangerBorder: 'rgb(246, 207, 207)',
    backdrop: 'rgba(42, 33, 64, 0.45)'
  },
  dark: {
    app: 'rgb(18, 14, 27)', card: 'rgb(35, 28, 52)', border: 'rgb(53, 44, 76)', divider: 'rgb(47, 39, 68)', muted: 'rgb(46, 38, 69)',
    primary: 'rgb(241, 237, 249)', secondary: 'rgb(188, 179, 208)', tertiary: 'rgb(163, 154, 187)', success: 'rgb(110, 231, 183)',
    accentSubtle: 'rgb(47, 35, 80)', accentText: 'rgb(196, 181, 253)', accentBorder: 'rgb(109, 79, 196)', dangerText: 'rgb(252, 165, 165)',
    raised: 'rgb(27, 21, 40)', strong: 'rgb(65, 55, 90)', faint: 'rgb(125, 116, 149)', accent: 'rgb(132, 75, 242)',
    subtle: 'rgb(43, 35, 64)', input: 'rgb(118, 108, 142)', dangerSubtle: 'rgb(58, 21, 24)', dangerBorder: 'rgb(94, 34, 40)',
    backdrop: 'rgba(7, 5, 12, 0.7)'
  }
} as const;

const customSites: CustomSite[] = [
  {
    hostname: 'notion.so',
    displayName: 'Notion',
    enabled: true,
    dateAdded: 1_760_000_000_000,
    positioning: { mode: 'custom', selector: '#composer', placement: 'after', offset: { x: 4, y: 0 }, zIndex: 1000, description: 'Next to the send button' }
  },
  { hostname: 'wiki.example.com', displayName: 'Wiki interne', enabled: false, dateAdded: 1_760_000_100_000 }
];

interface SiteSettings {
  enabledSites?: string[];
  customSites?: CustomSite[];
}

/**
 * The Platforms turned on in the stored Site settings. Seeded as the list of the Platforms that were
 * on, as a release before the Platform choices stored it, they are stored back as the Platform choices
 * that list stands for, one for each Platform, on the first change (My-Prompt-Manager-dx8).
 */
const platformsTurnedOn = async (storage: ExtensionStorage): Promise<string[]> => {
  const { promptLibrarySettings } = await storage.get<{ promptLibrarySettings?: { platformChoices?: Record<string, boolean> } }>('promptLibrarySettings');
  return Object.entries(promptLibrarySettings?.platformChoices ?? {}).filter(([, on]) => on).map(([hostname]) => hostname).sort();
};

/** The popup is 400 x 500; the side panel is at least 320 px wide (docs/DESIGN_GUIDELINES.md) */
const SURFACES = {
  popup: { width: 400, height: 500 },
  sidepanel: { width: 320, height: 700 }
} as const;

const openSiteIntegration = async (
  page: Page,
  storage: ExtensionStorage,
  extensionId: string,
  theme: 'light' | 'dark',
  sites: SiteSettings = {},
  surface: keyof typeof SURFACES = 'popup'
) => {
  await seedLibrary(storage, { settings: { theme } });
  await storage.seed({ promptLibrarySettings: { enabledSites: sites.enabledSites ?? ['chatgpt.com'], customSites: sites.customSites ?? [] } });
  await giveAccessToSites(page.context(), extensionId, sites.customSites ?? []);
  await page.setViewportSize(SURFACES[surface]);
  await page.goto(`chrome-extension://${extensionId}/src/${surface}.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
  await page.getByTestId('tab-settings').click();
  const section = page.getByRole('region', { name: 'AI sites' });
  await expect(section).toBeVisible();
  return section;
};

const openAddMethod = async (section: Locator, method: 'Manual Configuration' | 'Import Configuration') => {
  await section.getByRole('button', { name: /Add a custom site/ }).click();
  // The chooser opens under the mouse: move it off, or the first option shows its hover
  await section.page().mouse.move(0, 0);
  return section.getByRole('button', { name: new RegExp(method) });
};

const siteRow = (section: Locator, name: string) => section.getByTestId('site-row').filter({ has: section.page().getByRole('switch', { name, exact: true }) });

/** Fails when part of the element sticks out of the card, where the card's edge or the viewport clips it */
const expectInside = async (element: Locator, card: Locator) => {
  const [inner, outer] = await Promise.all([element.boundingBox(), card.boundingBox()]);
  expect(inner, 'element box').not.toBeNull();
  expect(outer, 'card box').not.toBeNull();
  if (!inner || !outer) {return;}
  expect(inner.x, 'left edge').toBeGreaterThanOrEqual(outer.x);
  expect(inner.x + inner.width, 'right edge').toBeLessThanOrEqual(outer.x + outer.width);
};

/**
 * Notes each chrome.permissions.request of the page in `window.__permissionRequests`, and answers no
 * without asking Chrome: Playwright cannot answer Chrome's prompt, and these tests read what was asked
 */
const recordPermissionRequests = (page: Page) =>
  page.addInitScript(() => {
    const asked: string[][] = [];
    (window as unknown as { __permissionRequests: string[][] }).__permissionRequests = asked;
    Object.defineProperty(chrome.permissions, 'request', {
      configurable: true,
      value: (permissions: chrome.permissions.Permissions) => {
        asked.push(permissions.origins ?? []);
        return Promise.resolve(false);
      }
    });
  });

/** Refuses every write to the clipboard, as Chrome does when the page may not write to it */
const refuseTheClipboard = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'))
    });
  });

const permissionRequests = (page: Page): Promise<string[][]> =>
  page.evaluate(() => (window as unknown as { __permissionRequests: string[][] }).__permissionRequests);

interface HeldPermissions {
  __permissionRequests: string[][];
  __answerPermission: (granted: boolean) => void;
}

/**
 * Notes each chrome.permissions.request of the page in `window.__permissionRequests` and holds it, as
 * Chrome's prompt waits for the person, until the test answers it with `answerPermission`
 */
const holdPermissionRequests = (page: Page) =>
  page.addInitScript(() => {
    const asked: string[][] = [];
    const answers: ((granted: boolean) => void)[] = [];
    const held = window as unknown as HeldPermissions;
    held.__permissionRequests = asked;
    held.__answerPermission = (granted) => { answers.shift()?.(granted); };
    Object.defineProperty(chrome.permissions, 'request', {
      configurable: true,
      value: (permissions: chrome.permissions.Permissions) => {
        asked.push(permissions.origins ?? []);
        return new Promise<boolean>((resolve) => { answers.push(resolve); });
      }
    });
  });

/**
 * Answers the oldest request `holdPermissionRequests` holds. A grant is the page's alone: the service
 * worker, told of it, finds Chrome holds none, and leaves the open tabs as they are
 */
const answerPermission = (page: Page, granted: boolean) =>
  page.evaluate((answer) => { (window as unknown as HeldPermissions).__answerPermission(answer); }, granted);

/** Enter and Space as Chrome's DevTools protocol describes a key, to send it as the keyboard does */
const PROTOCOL_KEYS = {
  ' ': { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32, text: ' ' },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' }
} as const;

/**
 * Two auto-repeats of `held`, then its keyup, with no keydown before: the key pressed on Chrome's
 * permission prompt, which had the keyboard, so the page never heard it go down, and still held as the
 * page has the keyboard back. On macOS Chrome's dialog buttons press on Space's keydown, so the prompt
 * closes with the key down. `page.keyboard.down` would send a fresh press first; the protocol sends the
 * repeats alone, as trusted events a button acts on
 */
const repeatsOfAKeyPressedOnThePrompt = async (page: Page, held: keyof typeof PROTOCOL_KEYS) => {
  const cdp = await page.context().newCDPSession(page);
  const { text, ...keyOf } = PROTOCOL_KEYS[held];
  for (const _repeat of [1, 2]) {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', autoRepeat: true, text, unmodifiedText: text, ...keyOf });
  }
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...keyOf });
  await cdp.detach();
};

/**
 * Opens chat.example.com in a tab of its own, after the extension's page: the active tab of the window,
 * the page Pick Element starts on, as the page beside the side panel is. The test goes on in the
 * extension's page behind it, which Playwright drives in the background. Chrome can grant its origin,
 * and has not yet. The extension's page, the active tab without it, is one Chrome cannot grant, and
 * Pick Element asks nothing there (My-Prompt-Manager-ovxt)
 */
const openTheSiteBeside = async (page: Page) => {
  const context = page.context();
  await context.route('https://chat.example.com/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><html><head><title>Chat Example</title></head><body><textarea></textarea></body></html>' });
  });
  const site = await context.newPage();
  await site.goto('https://chat.example.com/');
};

/**
 * The opacity of `locator`'s element times every ancestor's: under 1, it is drawn dimmed. Read once the
 * page's finite animations have ended: Settings still sliding in (`animate-section-forward`, which fades
 * from 0) is not a dimmed control (My-Prompt-Manager-ppxx)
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

/** Whether `locator` is under the pointer, and its fill there once its own transitions have ended */
const fillUnderThePointer = (locator: Locator) => () =>
  locator.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
    return { hovered: element.matches(':hover'), fill: getComputedStyle(element).backgroundColor };
  });

/** Resolves after two animation frames of the page: whatever its next rendering update does has been done */
const afterTwoFrames = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(); }); }); }));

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
 * Marks the element of `locator`, so that a later read can tell the same element from a new one: a
 * screen reader announces an alert as it enters the page, not the same one left in place
 */
const markAsSeen = (locator: Locator) => locator.evaluate((element) => { element.setAttribute('data-seen', ''); });

/** From now on, notes the text of each alert that shows in `dialog`, even for one commit; the function returned reads them */
const watchTheAlertsOf = async (dialog: Locator): Promise<() => Promise<string[]>> => {
  await dialog.evaluate((element) => {
    const noted: string[] = [];
    (window as unknown as { __alerts: string[] }).__alerts = noted;
    new MutationObserver(() => {
      noted.push(...[...element.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent));
    }).observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ['role'] });
  });
  return () => dialog.page().evaluate(() => (window as unknown as { __alerts: string[] }).__alerts);
};

/** Chrome's own accessibility tree, the one a screen reader reads: its nodes of a role, not ignored */
const chromeAccessibilityNodes = async (page: Page, role: string) => {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as {
    nodes: {
      ignored: boolean;
      role?: { value?: string };
      name?: { value?: string };
      description?: { value?: string };
      properties?: { name: string; value: { value?: unknown } }[];
    }[];
  };
  await cdp.detach();
  return nodes
    .filter((node) => !node.ignored && node.role?.value === role)
    .map((node) => ({
      name: String(node.name?.value ?? ''),
      description: String(node.description?.value ?? ''),
      properties: Object.fromEntries((node.properties ?? []).map((property) => [property.name, property.value.value]))
    }));
};

/**
 * The node of Chrome's own accessibility tree for the one element `selector` finds: its role and live
 * properties, where several alerts can be in the page at once (a failure's Notification is one too)
 */
const chromeAccessibilityNodeOf = async (page: Page, selector: string) => {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    expect(nodeId, `an element for ${selector}`).toBeGreaterThan(0);
    const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    const [node] = nodes;
    return {
      ignored: node.ignored,
      role: String(node.role?.value ?? ''),
      properties: Object.fromEntries((node.properties ?? []).map((property) => [property.name, property.value.value as unknown]))
    };
  } finally {
    await cdp.detach();
  }
};

const storedCustomSites = async (storage: ExtensionStorage, only: { enabled?: boolean } = {}): Promise<string[]> =>
  ((await storage.get<{ promptLibrarySettings?: { customSites?: CustomSite[] } }>('promptLibrarySettings')).promptLibrarySettings?.customSites ?? [])
    .filter(site => only.enabled === undefined || site.enabled === only.enabled)
    .map(site => site.hostname);

/**
 * The configuration code of { hostname: 'custom-site.example', displayName: 'Local chat' }, as
 * ConfigurationEncoder.encode writes it: the code tests/e2e/content/custom-site-http.spec.ts imports
 */
const LOCAL_CHAT_CODE =
  'N4IgbiBcIIwHQAYQBoQAsogMYFcDOALgPYC2AtHgJYECmcNAHgIYkAOANjSiAHaYAyRLE3YACLGiYFuWTACYAzABMA7HIAcCACwqYCLACMAZiq0gAvkA';

/**
 * The configuration code of { hostname: 'custom-site.example', displayName: 'Tom & Jerry <3' }, its
 * button after #composer with the description 'Q&A <beta>', as ConfigurationEncoder.encode writes it
 * (My-Prompt-Manager-13zv)
 */
const TYPED_TEXT_CODE =
  'N4IgbiBcIIwHQAYQBoQAsogMYFcDOALgPYC2AtHgJYECmcNAHgIYkAOANjSiAHaYAqpAAQAyIQCkaAJykBPIQB4AzN1ZRQHTEwBmtKdzyYAxFlKsieadwAmmAIoiAgooBGNAkwB8IAL6osmACs2gBsABwATGEA7GFhTEraYdZxvkA';

/**
 * The configuration code of { hostname: 'CUSTOM-SITE.example', displayName: U+202E 'Team' U+200B ' chat' }, its
 * button after #composer with the description 'By the' U+200B ' composer', as Release 2.0.1 writes one: this
 * Release cleans what it exports (My-Prompt-Manager-w52f)
 */
const HIDDEN_CHARACTERS_CODE =
  'N4IgbiBcIIwHQAYQBoQAsogMIFUDKAKgPICyAtHgJIECicApgB4CGAtgA4A29KIAdpkB0BAXptA0AQACAMZpmAF17sooAM6YAxFID2HLSvoAnRZ0zMAZnMO8AJpgBCATwly09Sdt36jAX1RTMAKz0AEyhoQDMCAHBCAj04WYg3kA';

/**
 * The two ways a previewed code is imported: Replace & Import, for Notion's own code, which the clipboard
 * refused and left in the import field (`refuseTheClipboard`); Import Configuration, for Local chat's,
 * a site not added yet. With the Site settings each needs, and the origins each asks Chrome for
 */
const IMPORTS = {
  'Replace & Import': { slug: 'replace', sites: { customSites: customSites.slice(0, 1) }, origins: ['https://notion.so/*', 'http://notion.so/*'] },
  'Import Configuration': { slug: 'import', sites: {}, origins: ['https://custom-site.example/*', 'http://custom-site.example/*'] }
} as const;

/** Pastes `code` in the import drawer, opened by hand, and opens its preview */
const previewTheCode = async (section: Locator, code: string) => {
  const page = section.page();
  await (await openAddMethod(section, 'Import Configuration')).click();
  const drawer = page.locator('#custom-site-import-drawer');
  await drawer.getByLabel('Encoded configuration string').fill(code);
  await drawer.getByRole('button', { name: 'Preview Configuration' }).click();
  await page.mouse.move(0, 0);
  const dialog = page.getByRole('dialog', { name: 'Review Configuration' });
  await expect(dialog).toBeVisible();
  return dialog;
};

/** The other surface saves a custom site of the hostname the two codes above name */
const addTheirSiteElsewhere = (storage: ExtensionStorage) =>
  storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [{ hostname: 'custom-site.example', displayName: 'Added meanwhile', enabled: true, dateAdded: 1_760_000_000_000 }] } });

/** Brings the code `confirm` imports into the import drawer, and opens its preview */
const openThePreview = async (section: Locator, confirm: keyof typeof IMPORTS) => {
  const page = section.page();
  const drawer = page.locator('#custom-site-import-drawer');
  const code = drawer.getByLabel('Encoded configuration string');
  if (confirm === 'Replace & Import') {
    await siteRow(section, 'Notion').getByRole('button', { name: 'More actions for Notion' }).click();
    await page.getByRole('menuitem', { name: 'Export configuration' }).click();
  } else {
    await (await openAddMethod(section, 'Import Configuration')).click();
    await code.fill(LOCAL_CHAT_CODE);
  }
  await expect(code).not.toHaveValue('');
  await drawer.getByRole('button', { name: 'Preview Configuration' }).click();
  // The click leaves the pointer where the modal then puts its buttons: move it off
  await page.mouse.move(0, 0);
  const dialog = page.getByRole('dialog', { name: 'Review Configuration' });
  await expect(dialog).toBeVisible();
  return { drawer, code, dialog };
};

/**
 * Whether a person sees `locator`: the element on top at its middle is it or inside it, not a layer
 * drawn over it, and it is wholly within the viewport. A Notification or an alert of the page under the
 * import's preview answers false (My-Prompt-Manager-xcyv)
 */
const seenOnScreen = (locator: Locator) =>
  locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return {
      onTop: hit !== null && (hit === element || element.contains(hit)),
      inView: box.top >= 0 && box.left >= 0 && box.bottom <= window.innerHeight && box.right <= window.innerWidth
    };
  });

/** Whether the element of `locator` lies whole inside the box of `scroller`, where that one shows what it scrolls */
const wholeInViewOf = async (locator: Locator, scroller: Locator): Promise<boolean> => {
  const [inner, outer] = await Promise.all([locator.boundingBox(), scroller.boundingBox()]);
  if (!inner || !outer) {return false;}
  return inner.y >= outer.y && inner.y + inner.height <= outer.y + outer.height;
};

/**
 * The scroll of `scroller` once it has stopped moving: a key scrolls smoothly, over several frames. Read
 * when five frames in a row find it in place
 */
const settledScrollTop = (scroller: Locator): Promise<number> =>
  scroller.evaluate((element) => new Promise<number>((resolve) => {
    let last = element.scrollTop;
    let still = 0;
    const frame = (): void => {
      still = element.scrollTop === last ? still + 1 : 0;
      last = element.scrollTop;
      if (still >= 5) {
        resolve(last);
        return;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));

/** The color painted behind an element: its own background, else the first opaque one above it */
const backdropOf = (locator: Locator) =>
  locator.evaluate((element, transparent) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      if (color !== transparent) {return color;}
    }
    return transparent;
  }, TRANSPARENT);

test.describe('Site integration Settings on the tokens', () => {
  for (const theme of ONE_THEME) {
    // My-Prompt-Manager-76r.2: a switch is one change, saved at once; a save storage refuses is said
    test(`a Platform switch is saved at once, and one that cannot be saved goes back and says so (${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
      extensionErrors.allow('Failed to save the Site settings', 'the test makes every write of chrome.storage reject, then turns a switch');
      const section = await openSiteIntegration(page, storage, extensionId, theme);
      const claude = section.getByRole('switch', { name: 'Claude', exact: true });
      const chatgpt = section.getByRole('switch', { name: 'ChatGPT', exact: true });

      await claude.click();
      await expect(claude).toBeChecked();
      await expect.poll(() => platformsTurnedOn(storage)).toEqual(['chatgpt.com', 'claude.ai']);

      // Storage refuses every write from now on, as it does when the quota is reached
      await page.evaluate(() => {
        chrome.storage.local.set = () => Promise.reject(new Error('QUOTA_BYTES quota exceeded'));
      });
      await chatgpt.click();

      const notification = page.getByRole('alert').filter({ hasText: "Couldn't save the setting" });
      await expect(notification).toBeVisible();
      await expect(chatgpt).toBeChecked();
      expect(await platformsTurnedOn(storage)).toEqual(['chatgpt.com', 'claude.ai']);
      // The screenshot waits for the Notification to finish coming in, with the pointer off the switch
      await page.mouse.move(0, 0);
      await notification.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
      await page.screenshot({ path: `${SCREENSHOT_DIR}/save-failed-${theme}.png` });
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    const colors = EXPECTED[theme];

    test(`the Platforms are rows of one card on bg-app, one switched off shows its logo greyed and dimmed (${theme})`, async ({ page, storage, extensionId }) => {
      const section = await openSiteIntegration(page, storage, extensionId, theme);

      await expect(section.getByRole('heading', { level: 2, name: 'AI sites' })).toHaveCSS('color', colors.secondary);
      const card = section.locator('> div').first();
      await expect(card).toHaveCSS('background-color', colors.card);
      await expect(card).toHaveCSS('border-top-color', colors.border);
      expect(await backdropOf(card.locator('..'))).toBe(colors.app);
      await expect(section.getByTestId('site-row')).toHaveCount(6);
      // In the order of Atelier 1C, Copilot showing the M365 domain its switch also turns on. The names
      // of the rows, not those of the hosts to grant under Copilot's (host-grant-switches.spec.ts)
      await expect(section.getByTestId('site-row').locator('span[id]:not([data-testid="host-grants"] *)')).toHaveText(['Claude', 'ChatGPT', 'Google Gemini', 'Mistral AI', 'Perplexity', 'Microsoft Copilot']);
      // The row's domains are the manifest's: copilot.com and copilot.cloud.microsoft, the hosts to grant,
      // sit under "Allow in Chrome", each with its own switch (host-grant-switches.spec.ts)
      await expect(section.getByText('copilot.microsoft.com · m365.cloud.microsoft', { exact: true })).toBeVisible();

      const chatgpt = siteRow(section, 'ChatGPT');
      await expect(chatgpt.getByText('chatgpt.com', { exact: true })).toHaveCSS('color', colors.tertiary);
      await expect(chatgpt.getByRole('switch')).toHaveCSS('background-color', colors.accent);
      await expect(chatgpt.getByTestId('site-logo')).toHaveCSS('opacity', '1');
      await expect(chatgpt.getByTestId('site-logo')).toHaveCSS('width', '30px');

      const claude = siteRow(section, 'Claude');
      await expect(claude.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
      await expect(claude.getByRole('switch')).toHaveCSS('background-color', colors.input);
      const logo = claude.getByTestId('site-logo');
      await expect(logo).toHaveCSS('filter', 'grayscale(1)');
      await expect(logo).toHaveCSS('opacity', '0.5');

      await claude.getByRole('switch').click();
      await expect(logo).toHaveCSS('opacity', '1');
      await expect.poll(async () => (await platformsTurnedOn(storage)).includes('claude.ai')).toBe(true);

      await card.evaluate(element => { element.scrollIntoView({ block: 'start' }); });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/site-list-${theme}.png` });
    });

    test(`a custom site is a row after the Platforms, with Export and Remove in its menu, and the last row adds one (${theme})`, async ({ page, storage, extensionId }) => {
      const section = await openSiteIntegration(page, storage, extensionId, theme, { customSites });

      const notion = siteRow(section, 'Notion');
      await expect(notion.getByText('notion.so', { exact: true })).toHaveCSS('color', colors.tertiary);
      await expect(notion.getByTestId('site-logo')).toHaveCSS('background-color', colors.accentSubtle);
      await expect(notion.getByTestId('site-logo')).toHaveCSS('color', colors.accentText);
      await expect(siteRow(section, 'Wiki interne').getByTestId('site-logo')).toHaveCSS('opacity', '0.5');

      const addSite = section.getByRole('button', { name: /Add a custom site/ });
      await expect(addSite).toHaveCSS('color', colors.accentText);
      await expect(addSite).toBeEnabled();

      await notion.getByRole('button', { name: 'More actions for Notion' }).click();
      await expect(page.getByRole('menuitem', { name: 'Export configuration' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Remove' })).toHaveCSS('color', colors.dangerText);
      await addSite.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SCREENSHOT_DIR}/custom-sites-${theme}.png` });

      await page.getByRole('menuitem', { name: 'Remove' }).click();
      await expect(siteRow(section, 'Notion')).toHaveCount(0);
      await expect.poll(async () => ((await storage.get<{ promptLibrarySettings?: { customSites?: CustomSite[] } }>('promptLibrarySettings')).promptLibrarySettings?.customSites ?? []).map(site => site.hostname)).toEqual(['wiki.example.com']);
    });

    test(`Add a custom site is turned off, and says why, while the current site is already integrated (${theme})`, async ({ page, storage, extensionId }) => {
      // The active tab is at a custom site already added
      await openTheSiteBeside(page);
      const section = await openSiteIntegration(page, storage, extensionId, theme, {
        customSites: [{ hostname: 'chat.example.com', displayName: 'Chat', enabled: true, dateAdded: 1_760_000_000_000 }]
      });

      const addSite = section.getByRole('button', { name: /Add a custom site/ });
      await expect(addSite).toBeDisabled();
      await expect(addSite).toHaveCSS('color', colors.tertiary);
      await expect(addSite.getByText('Current site (chat.example.com) is already integrated')).toBeVisible();
    });

    test(`adding a site goes through a dashed chooser to a form of cards with fields on bg-subtle and an error in danger (${theme})`, async ({ page, storage, extensionId }) => {
      const section = await openSiteIntegration(page, storage, extensionId, theme);
      const manual = await openAddMethod(section, 'Manual Configuration');

      const chooser = section.getByText('Choose a method to continue').locator('..');
      await expect(chooser).toHaveCSS('background-color', colors.raised);
      await expect(chooser).toHaveCSS('border-top-color', colors.strong);
      await expect(manual).toHaveCSS('background-color', colors.card);
      await expect(manual).toHaveCSS('border-top-color', colors.border);
      await expect(manual.locator('span').first()).toHaveCSS('background-color', colors.accentSubtle);
      await expect(manual.locator('span').first()).toHaveCSS('color', colors.accentText);
      await expect(section.getByRole('button', { name: 'Cancel' })).toHaveCSS('color', colors.secondary);
      await chooser.evaluate(panel => { panel.scrollIntoView({ block: 'center' }); });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/add-method-${theme}.png` });

      await manual.click();
      const form = section.getByText('Configure your custom site integration').locator('../..');
      await expect(form).toHaveCSS('background-color', colors.raised);
      await expect(form).toHaveCSS('border-top-color', colors.strong);
      const basics = section.getByRole('heading', { name: 'Basic Information' });
      await expect(basics).toHaveCSS('color', colors.secondary);
      await expect(basics.locator('..')).toHaveCSS('background-color', colors.card);
      await expect(basics.locator('..')).toHaveCSS('border-top-color', colors.border);

      const url = section.getByLabel('Website URL *');
      // The keyboard the tile had, in the accent (My-Prompt-Manager-nzbl); at rest, the input outline
      await expect(url).toBeFocused();
      await expect(url).toHaveCSS('border-top-color', colors.accent);
      await url.blur();
      await expect(url).toHaveCSS('background-color', colors.subtle);
      await expect(url).toHaveCSS('border-top-color', colors.input);
      await expect(url).toHaveCSS('color', colors.primary);
      await expect(section.getByText('Website URL *')).toHaveCSS('color', colors.secondary);

      const pick = section.getByRole('button', { name: 'Pick Element' });
      await expect(pick).toHaveCSS('background-color', colors.card);
      await expect(pick).toHaveCSS('border-top-color', colors.strong);
      await expect(pick).toHaveCSS('color', colors.secondary);
      await expect(section.getByRole('button', { name: 'Add Site' })).toHaveCSS('background-color', colors.accent);

      await fillAddress(url, 'chatgpt.com');
      await section.getByRole('button', { name: 'Add Site' }).click();
      await expect(section.getByText('This site is already added')).toHaveCSS('color', colors.dangerText);
      await expect(url).toHaveCSS('border-top-color', ERROR_BORDER);

      await form.evaluate(panel => { panel.scrollIntoView({ block: 'start' }); });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-form-${theme}.png` });
    });

    // My-Prompt-Manager-igta: https//chat.example.com was read as https://https//chat.example.com, so
    // Chrome was asked for https://https/* and the site "https" was added and turned on
    for (const surface of ['popup', 'sidepanel'] as const) {
      test(`a scheme typed without its colon is refused with the form's error, Chrome asked nothing (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        await recordPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();

        const url = section.getByLabel('Website URL *');
        await fillAddress(url, 'https//chat.example.com');
        await section.getByRole('button', { name: 'Add Site', exact: true }).click();

        const error = section.getByText('Please enter a valid URL', { exact: true });
        await expect(error).toBeVisible();
        await expect(error).toHaveCSS('color', colors.dangerText);
        await expect(url).toHaveCSS('border-top-color', ERROR_BORDER);
        await expect(url).toHaveValue('https//chat.example.com');
        await expect(section.getByRole('button', { name: 'Add Site', exact: true })).toBeEnabled();
        expect(await permissionRequests(page)).toEqual([]);
        expect(await storedCustomSites(storage)).toEqual([]);

        await url.evaluate(field => { field.scrollIntoView({ block: 'center' }); });
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/scheme-without-colon-${surface}-${theme}.png` });
      });
    }
  }

  for (const theme of ONE_THEME) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      // My-Prompt-Manager-v4yo: the error was a plain paragraph, so a screen reader heard nothing after a
      // refused Add Site, and the field was not marked invalid
      test(`a refused address marks the field invalid, described by the error, which is an alert (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();

        const url = section.getByLabel('Website URL *');
        await fillAddress(url, 'https//chat.example.com');
        await expect(url).not.toHaveAttribute('aria-invalid');
        await expect(url).not.toHaveAttribute('aria-describedby');
        await expect(section.getByRole('alert')).toHaveCount(0);

        await section.getByRole('button', { name: 'Add Site', exact: true }).click();

        // The field marked invalid, and the error beside Add Site, in view with it (My-Prompt-Manager-nzbl)
        await expect(url).toMatchAriaSnapshot('- textbox "Website URL *" [invalid]: https//chat.example.com');
        await expect(section.getByRole('button', { name: 'Add Site', exact: true }).locator('..')).toMatchAriaSnapshot(`
          - alert:
            - paragraph: Please enter a valid URL
          - button "Add Site"
        `);
        await expect(url).toHaveAttribute('aria-invalid', 'true');
        await expect(url).toHaveAccessibleDescription('Please enter a valid URL');

        // As Chrome gives it to a screen reader: the field invalid and described by the error, which is
        // read out at once as it shows (an alert is assertive)
        const [field, ...others] = (await chromeAccessibilityNodes(page, 'textbox')).filter((node) => node.name === 'Website URL *');
        expect(others).toEqual([]);
        expect(field).toMatchObject({ description: 'Please enter a valid URL', properties: { invalid: 'true' } });
        const alerts = await chromeAccessibilityNodes(page, 'alert');
        expect(alerts).toHaveLength(1);
        expect(alerts[0].properties).toMatchObject({ live: 'assertive' });

        // Corrected, the address is no longer refused: nothing is marked
        await fillAddress(url, 'chat.example.com');
        await expect(url).not.toHaveAttribute('aria-invalid');
        await expect(url).not.toHaveAttribute('aria-describedby');
        await expect(section.getByRole('alert')).toHaveCount(0);
      });
    }
  }

  for (const theme of ['light', 'dark'] as const) {
    const colors = EXPECTED[theme];
    for (const surface of ['popup', 'sidepanel'] as const) {
      // My-Prompt-Manager-klsg: Add Site was disabled while Chrome asked for the permission, and Chrome
      // takes the keyboard from a disabled button: pressed with Enter, then refused, it left the keyboard
      // on the page. It follows the Loading State, Cancel and Pick Element waiting with it
      test(`Add Site pressed with Enter keeps the keyboard while Chrome asks, aria-disabled at full strength, Cancel and Pick Element waiting; refused, the idle Add Site keeps it (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        await holdPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();

        const url = section.getByLabel('Website URL *');
        await fillAddress(url, 'chat.example.com');
        const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
        const busy = section.getByRole('button', { name: 'Adding Site...', exact: true });
        const cancel = section.getByRole('button', { name: 'Cancel', exact: true });
        const pick = section.getByRole('button', { name: 'Pick Element', exact: true });
        await addSite.evaluate((button) => { button.scrollIntoView({ block: 'center' }); });
        await addSite.focus();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');

        // Chrome's prompt is open: the test holds it. Read once the busy state is drawn: Chrome moves the
        // keyboard off a disabled button as it next updates the rendering, not as it is disabled
        await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*']]);
        await expect(busy).toBeVisible();
        await afterTwoFrames(page);
        await expect(busy).toBeFocused();
        await expectNeverOnTheDocument(page, '"Adding Site..."');
        await expect(busy).toHaveAttribute('aria-disabled', 'true');
        expect(await busy.evaluate((button) => (button as HTMLButtonElement).disabled), 'Add Site disabled').toBe(false);
        await expect(busy.locator('.animate-spin')).toBeVisible();
        expect(await opacityDown(busy), 'Add Site busy: its opacity times its ancestors\'').toBe(1);
        await expect(busy).toHaveCSS('cursor', 'wait');
        await expect(busy).toHaveCSS('background-color', colors.accent);
        for (const waiting of [cancel, pick]) {
          await expect(waiting).toHaveAttribute('aria-disabled', 'true');
          expect(await waiting.evaluate((button) => (button as HTMLButtonElement).disabled)).toBe(false);
          expect(await opacityDown(waiting)).toBe(1);
          await expect(waiting).toHaveCSS('cursor', 'wait');
        }
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-busy-${surface}-${theme}.png` });

        // No hover change, and a press or Enter asks Chrome nothing more; Cancel, reached with Tab, waits
        // too: Enter on it leaves the form open, the keyboard on it
        await readWhileHovering(busy, fillUnderThePointer(busy)).toEqual({ hovered: true, fill: colors.accent });
        await pressWithThePointer(busy);
        await pressWithThePointer(cancel);
        await expect(cancel).toBeFocused();
        await busy.focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Tab');
        await expect(cancel).toBeFocused();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Shift+Tab');
        await expect(busy).toBeFocused();
        expect(await permissionRequests(page)).toHaveLength(1);

        await answerPermission(page, false);

        // Refused: the reason beside Add Site (My-Prompt-Manager-rifi), the idle Add Site with the
        // keyboard, nothing added
        await expect(section.getByRole('alert')).toHaveText('Permission denied. Cannot add custom site without permission.');
        await expect(addSite).toBeFocused();
        await expect(addSite).not.toHaveAttribute('aria-disabled');
        await expect(addSite.locator('.animate-spin')).toHaveCount(0);
        await expect(url).toHaveAttribute('aria-invalid', 'true');
        for (const waiting of [cancel, pick]) {
          await expect(waiting).not.toHaveAttribute('aria-disabled');
        }
        await expectNeverOnTheDocument(page, 'Add Site, refused');
        expect(await storedCustomSites(storage)).toEqual([]);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-refused-${surface}-${theme}.png` });
        // The address Chrome refused, still marked, while Add Site keeps the keyboard below (whether it
        // stays marked is the owner's to decide, My-Prompt-Manager-phat)
        await url.evaluate((field) => { field.scrollIntoView({ block: 'center' }); });
        await expect(addSite).toBeFocused();
        await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-refused-address-${surface}-${theme}.png` });
      });

      // My-Prompt-Manager-rifi: in the popup, the reason Chrome refused showed under the address, while the
      // keyboard stayed on Add Site at the bottom of the form: with Add Site in the middle of the view, the
      // address and its reason were scrolled out above it; with Add Site at the bottom edge, where Tab
      // brings it, the reason pushed it out below. A sighted user saw nothing happen. It shows beside Add
      // Site, both in view
      for (const [where, block] of [['the middle', 'center'], ['the bottom edge', 'end']] as const) {
        test(`Chrome refuses: the reason is in view beside Add Site, which keeps the keyboard, pressed at ${where} of the view (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
          await recordPermissionRequests(page);
          const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
          await (await openAddMethod(section, 'Manual Configuration')).click();

          await fillAddress(section.getByLabel('Website URL *'), 'chat.example.com');
          const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
          await addSite.evaluate((button, at) => { button.scrollIntoView({ block: at }); }, block);
          await addSite.focus();
          await page.keyboard.press('Enter');

          const reason = section.getByRole('alert');
          await expect(reason).toHaveText('Permission denied. Cannot add custom site without permission.');
          await expect(addSite).toBeFocused();

          // Both drawn within what the Section's scroll box shows
          const view = page.locator('[data-scroll-container]').filter({ has: section });
          const [shown, reasonBox, addSiteBox] = await Promise.all([view.boundingBox(), reason.boundingBox(), addSite.boundingBox()]);
          expect(shown, 'the scroll box').not.toBeNull();
          expect(reasonBox, 'the reason').not.toBeNull();
          expect(addSiteBox, 'Add Site').not.toBeNull();
          if (!shown || !reasonBox || !addSiteBox) {return;}
          for (const [what, box] of [['the reason', reasonBox], ['Add Site', addSiteBox]] as const) {
            expect(box.y, `${what}'s top`).toBeGreaterThanOrEqual(shown.y);
            expect(box.y + box.height, `${what}'s bottom`).toBeLessThanOrEqual(shown.y + shown.height);
          }

          // In the danger box, describing Add Site; Chrome asked once
          await expect(reason.locator('p')).toHaveCSS('color', colors.dangerText);
          await expect(reason).toHaveCSS('background-color', colors.dangerSubtle);
          await expect(addSite).toHaveAccessibleDescription('Permission denied. Cannot add custom site without permission.');
          expect(await permissionRequests(page)).toEqual([['https://chat.example.com/*']]);
          await page.mouse.move(0, 0);
          await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-refused-in-view-${block}-${surface}-${theme}.png` });
        });
      }

      // My-Prompt-Manager-0qbx: a save that failed said "Please enter a valid URL", and in the extension
      // the form closed at once, the address lost. It waits for the save, and keeps the address
      test(`a site Chrome grants that storage cannot save: the reason beside Add Site names the failure, the address kept and not marked, the keyboard on Add Site (${surface}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Failed to save the Site settings', 'the test makes every write of chrome.storage reject once Chrome grants the site');
        await holdPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();

        const url = section.getByLabel('Website URL *');
        await fillAddress(url, 'chat.example.com');
        const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
        await addSite.evaluate((button) => { button.scrollIntoView({ block: 'center' }); });
        await addSite.focus();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*']]);

        // Storage refuses every write from now on, as it does when the quota is reached
        await page.evaluate(() => {
          chrome.storage.local.set = () => Promise.reject(new Error('QUOTA_BYTES quota exceeded'));
        });
        await answerPermission(page, true);

        await expect(section.getByRole('alert')).toHaveText("Couldn't save the site. Please try again.");
        // The page's one alert: no Notification with it (My-Prompt-Manager-2vqm). Counted once, now: a
        // Notification leaves by itself, so an assertion that retries would pass on the two
        expect(await page.getByRole('alert').allTextContents()).toEqual(["Couldn't save the site. Please try again."]);
        await expect(addSite).toBeFocused();
        await expect(addSite).toHaveAccessibleDescription("Couldn't save the site. Please try again.");
        await expect(url).toHaveValue('chat.example.com');
        await expect(url).not.toHaveAttribute('aria-invalid');
        await expect(url).not.toHaveAttribute('aria-describedby');
        await expect(url).toHaveCSS('border-top-color', colors.input);
        await expectNeverOnTheDocument(page, 'Add Site, its site not saved');
        expect(await storedCustomSites(storage)).toEqual([]);
        await page.mouse.move(0, 0);
        await animationsDone(page);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-save-failed-${surface}-${theme}.png` });
      });

      // My-Prompt-Manager-hwzy: a permission Chrome granted closed the form, and the keyboard it had fell to
      // the page. It goes to the switch of the site added, as the new Category row of the Prompt editor
      // gives it to the chip of the Category it created
      test(`Chrome grants: the form closes once the site is saved, and the keyboard goes to the switch of the site added, never on the document (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        await holdPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();

        await fillAddress(section.getByLabel('Website URL *'), 'chat.example.com');
        await section.getByLabel('Display Name').fill('Chat Example');
        const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
        await addSite.evaluate((button) => { button.scrollIntoView({ block: 'center' }); });
        await addSite.focus();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*']]);

        await answerPermission(page, true);

        const added = section.getByRole('switch', { name: 'Chat Example', exact: true });
        await expect(added).toBeFocused();
        await expect(added).toHaveAttribute('aria-checked', 'true');
        await expect(section.getByRole('button', { name: 'Add Site', exact: true })).toHaveCount(0);
        await expect(section.getByRole('button', { name: 'Adding Site...', exact: true })).toHaveCount(0);
        await expectNeverOnTheDocument(page, 'the switch of the site added');
        // Its ring drawn, as for any keyboard focus: in the accent once its fade in has ended
        expect(await added.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
        expect(await storedCustomSites(storage)).toEqual(['chat.example.com']);
        await page.mouse.move(0, 0);
        await animationsDone(page);
        await expect(added).toHaveCSS('outline-style', 'solid');
        await expect(added).toHaveCSS('outline-width', '2px');
        await expect(added).toHaveCSS('outline-color', colors.accent);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-granted-${surface}-${theme}.png` });
      });
    }
  }

  for (const theme of ONE_THEME) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      // PR #815 review: an Enter held on Add Site went on repeating once the switch of the site added had
      // the keyboard, and its repeats pressed that switch, saving the site off
      test(`Enter held on Add Site: its repeats press nothing once the switch of the site added has the keyboard, the site stays on; a fresh Enter turns it off (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        await holdPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();

        await fillAddress(section.getByLabel('Website URL *'), 'chat.example.com');
        await section.getByLabel('Display Name').fill('Chat Example');
        const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
        await addSite.evaluate((button) => { button.scrollIntoView({ block: 'center' }); });
        await addSite.focus();
        await page.keyboard.down('Enter');
        await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*']]);
        await answerPermission(page, true);
        const added = section.getByRole('switch', { name: 'Chat Example', exact: true });
        await expect(added).toBeFocused();

        // The key's auto-repeat, on the switch now, then the key let go
        await page.keyboard.down('Enter');
        await page.keyboard.down('Enter');
        await page.keyboard.up('Enter');
        // Long enough for a save the repeats would have started to be made
        await page.waitForTimeout(500);

        await expect(added).toHaveAttribute('aria-checked', 'true');
        await expect(added).toBeFocused();
        expect(await storedCustomSites(storage, { enabled: true })).toEqual(['chat.example.com']);

        await page.keyboard.press('Enter');

        await expect(added).toHaveAttribute('aria-checked', 'false');
        await expect.poll(() => storedCustomSites(storage, { enabled: true })).toEqual([]);
      });

      // A button presses on Space's keyup when a keydown of it, a repeat too, was not prevented: a Space
      // pressed on the busy "Adding Site..." and held as the form went armed the switch of the site added
      // with its repeats, and the key let go saved the site off (My-Prompt-Manager-sd84, as vx3b for Remove)
      test(`Space pressed on the busy Adding Site... and held as the form goes: its repeats arm nothing on the switch of the site added, and the key let go leaves the site on (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        await holdPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();

        await fillAddress(section.getByLabel('Website URL *'), 'chat.example.com');
        await section.getByLabel('Display Name').fill('Chat Example');
        const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
        await addSite.evaluate((button) => { button.scrollIntoView({ block: 'center' }); });
        await addSite.focus();
        await page.keyboard.press('Enter');
        await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*']]);
        await expect(section.getByRole('button', { name: 'Adding Site...', exact: true })).toBeFocused();

        // Space down on the busy button, held while Chrome grants the site and it is saved
        await page.keyboard.down(' ');
        await answerPermission(page, true);
        const added = section.getByRole('switch', { name: 'Chat Example', exact: true });
        await expect(added).toBeFocused();

        // The key's auto-repeat, on the switch now, then the key let go
        await page.keyboard.down(' ');
        await page.keyboard.down(' ');
        await page.keyboard.up(' ');
        // Long enough for a save the key let go would have started to be made
        await page.waitForTimeout(500);

        await expect(added).toHaveAttribute('aria-checked', 'true');
        await expect(added).toBeFocused();
        expect(await storedCustomSites(storage, { enabled: true })).toEqual(['chat.example.com']);
      });

      // Review of My-Prompt-Manager-xjcn, round 1: Chrome's prompt answered with a key the page never heard
      // go down, still held as the switch of the site added takes the keyboard. With the guards turned on
      // only for a key the page heard, a Space's repeats armed the switch and its keyup saved the site off.
      // The guard waits for the next key the page hears, and turns on at a repeat of its own. The switch
      // ignores an Enter's repeats itself (ignoreRepeatedEnter): Enter is covered all the same
      for (const held of [' ', 'Enter'] as const) {
        const keyName = held === ' ' ? 'Space' : 'Enter';

        test(`${keyName} that answered Chrome's prompt, held unheard as the switch of the site added takes the keyboard: its repeats and its keyup press nothing, the site stays on; a fresh ${keyName} turns it off (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
          await holdPermissionRequests(page);
          const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
          await (await openAddMethod(section, 'Manual Configuration')).click();

          await fillAddress(section.getByLabel('Website URL *'), 'chat.example.com');
          await section.getByLabel('Display Name').fill('Chat Example');
          const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
          await addSite.evaluate((button) => { button.scrollIntoView({ block: 'center' }); });
          await addSite.focus();
          await page.keyboard.press('Enter');
          await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*']]);

          // Allow, pressed on Chrome's prompt with the key: the page hears nothing of it
          await answerPermission(page, true);
          const added = section.getByRole('switch', { name: 'Chat Example', exact: true });
          await expect(added).toBeFocused();

          await repeatsOfAKeyPressedOnThePrompt(page, held);
          // Long enough for a save the repeats or the key let go would have started to be made
          await page.waitForTimeout(500);

          await expect(added).toHaveAttribute('aria-checked', 'true');
          await expect(added).toBeFocused();
          expect(await storedCustomSites(storage, { enabled: true })).toEqual(['chat.example.com']);
          await page.mouse.move(0, 0);
          await animationsDone(page);
          await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-prompt-${keyName.toLowerCase()}-held-${surface}-${theme}.png` });

          // The guard ended with the key let go: a fresh press goes through
          await page.keyboard.press(held);
          await expect(added).toHaveAttribute('aria-checked', 'false');
          await expect.poll(() => storedCustomSites(storage, { enabled: true })).toEqual([]);
        });
      }
    }
  }

  for (const theme of ['light', 'dark'] as const) {
    const colors = EXPECTED[theme];
    for (const surface of ['popup', 'sidepanel'] as const) {
      // My-Prompt-Manager-tsut: while Add Site waited for Chrome, 'Add a custom site' took the form away and
      // a new form could ask Chrome again, and the fields stayed editable though the site added is what
      // they held at the press
      test(`while Chrome asks, 'Add a custom site' waits with Add Site and the fields are readOnly, each keeping the keyboard, a press or a key doing nothing (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        await holdPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();

        const url = section.getByLabel('Website URL *');
        const name = section.getByLabel('Display Name');
        await fillAddress(url, 'chat.example.com');
        await name.fill('Chat Example');
        const row = section.getByRole('button', { name: /Add a custom site/ });
        const busy = section.getByRole('button', { name: 'Adding Site...', exact: true });
        const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
        await addSite.evaluate((button) => { button.scrollIntoView({ block: 'center' }); });
        await addSite.focus();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*']]);
        await expect(busy).toBeVisible();

        // Back from "Adding Site..." with the keyboard: Pick Element, the name, the address, then the row
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Shift+Tab');
        await expect(name).toBeFocused();
        await expect(name).toHaveAttribute('readonly');
        await page.keyboard.type('x');
        await expect(name).toHaveValue('Chat Example');
        await page.keyboard.press('Shift+Tab');
        await expect(url).toBeFocused();
        await expect(url).toHaveAttribute('readonly');
        await page.keyboard.type('x');
        await expect(url).toHaveValue('chat.example.com');
        await page.keyboard.press('Shift+Tab');
        await expect(row).toBeFocused();
        await expect(row).toHaveAttribute('aria-disabled', 'true');
        expect(await row.evaluate((button) => (button as HTMLButtonElement).disabled), 'the row disabled').toBe(false);
        expect(await opacityDown(row), 'the row: its opacity times its ancestors\'').toBe(1);
        await expect(row).toHaveCSS('cursor', 'wait');
        await expect(row).toHaveCSS('color', colors.accentText);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-waiting-row-${surface}-${theme}.png` });

        // No hover change, and Enter or a press opens nothing: the form stays, Chrome asked once
        await readWhileHovering(row, fillUnderThePointer(row)).toEqual({ hovered: true, fill: TRANSPARENT });
        await page.keyboard.press('Enter');
        await pressWithThePointer(row);
        await expect(row).toBeFocused();
        await expect(section.getByText('Choose a method to continue')).toHaveCount(0);
        await expect(busy).toBeVisible();
        await expectNeverOnTheDocument(page, "'Add a custom site', waiting");
        expect(await permissionRequests(page)).toHaveLength(1);

        // Refused: the row and the fields are free again
        await answerPermission(page, false);
        await expect(section.getByRole('alert')).toHaveText('Permission denied. Cannot add custom site without permission.');
        await expect(row).not.toHaveAttribute('aria-disabled');
        await expect(url).not.toHaveAttribute('readonly');
        await expect(name).not.toHaveAttribute('readonly');
        expect(await storedCustomSites(storage)).toEqual([]);
      });

      // My-Prompt-Manager-hwzy: "Picking..." was disabled, and Chrome takes the keyboard from a disabled
      // button, so Enter on Pick Element left it on the page. It follows the Loading State, as Add Site does
      test(`Pick Element pressed with Enter keeps the keyboard while it picks, "Picking..." aria-disabled at full strength; refused, the idle Pick Element keeps it (${surface}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Failed to start element picker', "the test answers no to Chrome's permission prompt, so the picker does not start");
        await holdPermissionRequests(page);
        await openTheSiteBeside(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();

        const pick = section.getByRole('button', { name: 'Pick Element', exact: true });
        const picking = section.getByRole('button', { name: 'Picking...', exact: true });
        await pick.evaluate((button) => { button.scrollIntoView({ block: 'center' }); });
        await pick.focus();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');

        // Chrome's prompt for the site's origin is open: the test holds it
        await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*']]);
        await expect(picking).toBeVisible();
        await afterTwoFrames(page);
        await expect(picking).toBeFocused();
        await expectNeverOnTheDocument(page, '"Picking..."');
        await expect(picking).toHaveAttribute('aria-disabled', 'true');
        expect(await picking.evaluate((button) => (button as HTMLButtonElement).disabled), 'Pick Element disabled').toBe(false);
        await expect(picking.locator('.animate-spin')).toBeVisible();
        expect(await opacityDown(picking), '"Picking...": its opacity times its ancestors\'').toBe(1);
        await expect(picking).toHaveCSS('cursor', 'wait');
        await expect(picking).toHaveCSS('color', colors.secondary);
        await expect(picking).toHaveCSS('background-color', colors.card);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/pick-element-busy-${surface}-${theme}.png` });

        // No hover change, and Enter or a press asks Chrome nothing more
        await readWhileHovering(picking, fillUnderThePointer(picking)).toEqual({ hovered: true, fill: colors.card });
        await page.keyboard.press('Enter');
        await pressWithThePointer(picking);
        await expect(picking).toBeFocused();
        expect(await permissionRequests(page)).toHaveLength(1);

        await answerPermission(page, false);

        // Refused: the reason, an alert, and the idle Pick Element with the keyboard
        await expect(section.getByRole('alert')).toHaveText('Permission denied. Please grant access to use the element picker on this site.');
        await expect(pick).toBeFocused();
        await expect(pick).not.toHaveAttribute('aria-disabled');
        await expect(pick.locator('.animate-spin')).toHaveCount(0);
        await expectNeverOnTheDocument(page, 'Pick Element, refused');
      });
    }
  }

  for (const theme of ONE_THEME) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      // My-Prompt-Manager-b5qn: the error was a plain paragraph, so a screen reader heard nothing when the
      // Element picker could not start. It describes Pick Element, which takes no entry and so is never
      // marked invalid
      test(`the Pick Element error is an alert that describes Pick Element, and a second failure a new alert (${surface}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Failed to start element picker', "the test answers no to Chrome's permission prompt, twice, so the picker does not start");
        await recordPermissionRequests(page);
        await openTheSiteBeside(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();

        const pick = section.getByRole('button', { name: 'Pick Element', exact: true });
        await expect(pick).not.toHaveAttribute('aria-describedby');
        await expect(section.getByRole('alert')).toHaveCount(0);

        // Chrome refuses the site's origin (the test answers no), so the picker does not start
        await pick.click();
        await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*']]);
        const refused = 'Permission denied. Please grant access to use the element picker on this site.';
        const card = section.getByRole('heading', { name: 'Custom Positioning' }).locator('../..');
        await expect(card).toMatchAriaSnapshot(`
          - heading "Custom Positioning" [level=5]
          - button "Pick Element"
          - paragraph
          - alert:
            - paragraph: ${refused}
        `);
        await expect(pick).toHaveAccessibleDescription(refused);
        await expect(pick).not.toHaveAttribute('aria-invalid');

        // As Chrome gives it to a screen reader: Pick Element described by the error, not invalid, and the
        // error an alert, read out at once as it shows
        const [button, ...others] = (await chromeAccessibilityNodes(page, 'button')).filter((node) => node.name === 'Pick Element');
        expect(others).toEqual([]);
        expect(button.description).toBe(refused);
        expect(button.properties.invalid ?? 'false').toBe('false');
        const alerts = await chromeAccessibilityNodes(page, 'alert');
        expect(alerts).toHaveLength(1);
        expect(alerts[0].properties).toMatchObject({ live: 'assertive' });
        await card.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/pick-element-error-${surface}-${theme}.png` });

        // Pressed again and refused again: a new alert, so it is read out again
        await markAsSeen(section.getByRole('alert'));
        await pick.click();
        await expect.poll(async () => (await permissionRequests(page)).length).toBe(2);
        await expect(section.locator('[role="alert"][data-seen]')).toHaveCount(0);
        await expect(section.getByRole('alert')).toHaveCount(1);
        await expect(section.getByRole('alert')).toHaveText(refused);
        await expect(pick).toHaveAccessibleDescription(refused);
      });
    }
  }

  for (const theme of ['light', 'dark'] as const) {
    const colors = EXPECTED[theme];
    for (const surface of ['popup', 'sidepanel'] as const) {
      // My-Prompt-Manager-ovxt: on a page Chrome lets no extension into, Pick Element asked Chrome for its
      // origin, which Chrome cannot grant, and said "Permission denied. Please grant access...". It says
      // why, asking Chrome nothing, in the alert that describes Pick Element, and logs no error
      test(`on a page Chrome keeps extensions out of, Pick Element says so in its alert and asks Chrome nothing (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        await recordPermissionRequests(page);
        // No other tab: the active tab is this extension page, chrome-extension://, where no extension is let in
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();
        expect(await page.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true })).map((tab) => tab.url))).toEqual([page.url()]);

        const pick = section.getByRole('button', { name: 'Pick Element', exact: true });
        await pick.evaluate((button) => { button.scrollIntoView({ block: 'center' }); });
        await pick.focus();
        await page.keyboard.press('Enter');

        const outOfReach = 'Pick Element works on websites only: Chrome keeps extensions out of chrome:// pages, extension pages and the Chrome Web Store. Close My Prompt Manager, go to the site you want to add, then open My Prompt Manager there and try again.';
        const reason = section.getByRole('alert');
        await expect(reason).toHaveText(outOfReach);
        await expect(reason).not.toContainText('Permission denied');
        expect(await permissionRequests(page)).toEqual([]);
        await expect(pick).toHaveAccessibleDescription(outOfReach);
        await expect(pick).not.toHaveAttribute('aria-invalid');
        await expect(pick).not.toHaveAttribute('aria-disabled');
        await expect(pick).toBeFocused();

        // Pick Element's danger box, on the tokens, inside its card at 320 px too
        await expect(reason).toHaveCSS('background-color', colors.dangerSubtle);
        await expect(reason).toHaveCSS('border-top-color', colors.dangerBorder);
        await expect(reason.locator('p')).toHaveCSS('color', colors.dangerText);
        const card = section.getByRole('heading', { name: 'Custom Positioning' }).locator('../..');
        await expectInside(reason, card);
        const [alert, ...more] = await chromeAccessibilityNodes(page, 'alert');
        expect(more).toEqual([]);
        expect(alert.properties).toMatchObject({ live: 'assertive' });

        await card.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/pick-element-out-of-reach-${surface}-${theme}.png` });
      });
    }
  }

  for (const theme of ONE_THEME) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      test(`a refused configuration code marks the field invalid, described by the error, which is an alert, and a second refusal a new alert (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Import Configuration')).click();

        const drawer = page.locator('#custom-site-import-drawer');
        const code = drawer.getByLabel('Encoded configuration string');
        await code.fill('not-a-configuration-code');
        await expect(code).not.toHaveAttribute('aria-invalid');
        await expect(code).not.toHaveAttribute('aria-describedby');
        await expect(drawer.getByRole('alert')).toHaveCount(0);

        const preview = drawer.getByRole('button', { name: 'Preview Configuration' });
        await preview.click();
        const invalid = 'Invalid configuration code. Please check the value and try again.';
        // The code's card: its heading, Clear, the field and the error under it
        await expect(code.locator('..')).toMatchAriaSnapshot(`
          - heading "Configuration Code" [level=5]
          - button "Clear"
          - textbox "Encoded configuration string" [invalid]:
            - text: not-a-configuration-code
          - alert:
            - paragraph: ${invalid}
        `);
        await expect(code).toHaveAttribute('aria-invalid', 'true');
        await expect(code).toHaveAccessibleDescription(invalid);

        // As Chrome gives it to a screen reader: the field invalid and described by the error, which is an
        // alert, read out at once as it shows. The failure's Notification is an alert of its own
        const [field, ...others] = (await chromeAccessibilityNodes(page, 'textbox')).filter((node) => node.name === 'Encoded configuration string');
        expect(others).toEqual([]);
        expect(field).toMatchObject({ description: invalid, properties: { invalid: 'true' } });
        expect(await chromeAccessibilityNodeOf(page, '#custom-site-import-drawer [role="alert"]')).toMatchObject({ ignored: false, role: 'alert', properties: { live: 'assertive' } });
        await code.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/import-error-${surface}-${theme}.png` });

        // Pressed again on the same code: a new alert, so it is read out again
        await markAsSeen(drawer.getByRole('alert'));
        await preview.click();
        await expect(drawer.locator('[role="alert"][data-seen]')).toHaveCount(0);
        await expect(drawer.getByRole('alert')).toHaveCount(1);
        await expect(drawer.getByRole('alert')).toHaveText(invalid);
        await expect(code).toHaveAccessibleDescription(invalid);

        // Changed, the code is no longer refused: nothing is marked
        await code.fill('another-code');
        await expect(code).not.toHaveAttribute('aria-invalid');
        await expect(code).not.toHaveAttribute('aria-describedby');
        await expect(drawer.getByRole('alert')).toHaveCount(0);
      });
    }
  }

  for (const theme of ['light', 'dark'] as const) {
    const colors = EXPECTED[theme];
    for (const surface of ['popup', 'sidepanel'] as const) {
      test(`an export the clipboard refuses leaves its code in the import field, said by a polite status in the accent colors, never an alert, the field neither invalid nor described (${surface}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Failed to copy text to clipboard', 'the test refuses the clipboard, so the export cannot copy its code');
        await refuseTheClipboard(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, { customSites: customSites.slice(0, 1) }, surface);
        await siteRow(section, 'Notion').getByRole('button', { name: 'More actions for Notion' }).click();
        await page.getByRole('menuitem', { name: 'Export configuration' }).click();

        const drawer = page.locator('#custom-site-import-drawer');
        const code = drawer.getByLabel('Encoded configuration string');
        const information = 'Clipboard access was blocked. The configuration code is now in the import field for manual copying.';
        const status = drawer.getByRole('status');
        await expect(status).toHaveText(information);
        await expect(code).not.toHaveValue('');
        await expect(drawer.getByRole('alert')).toHaveCount(0);
        await expect(code).not.toHaveAttribute('aria-invalid');
        await expect(code).not.toHaveAttribute('aria-describedby');
        // The code's card: its heading, Clear, the field and the information under it
        await expect(code.locator('..')).toMatchAriaSnapshot(`
          - heading "Configuration Code" [level=5]
          - button "Clear"
          - textbox "Encoded configuration string"
          - status:
            - paragraph: ${information}
        `);

        // As Chrome gives it to a screen reader: a polite status, read when the reader is idle; the field
        // neither invalid nor described. The copy that failed has its own Notification
        const [field, ...others] = (await chromeAccessibilityNodes(page, 'textbox')).filter((node) => node.name === 'Encoded configuration string');
        expect(others).toEqual([]);
        expect(field.description).toBe('');
        expect(field.properties.invalid ?? 'false').toBe('false');
        expect(await chromeAccessibilityNodeOf(page, '#custom-site-import-drawer [role="status"]')).toMatchObject({ ignored: false, role: 'status', properties: { live: 'polite' } });

        // Information, in the accent colors of docs/DESIGN_GUIDELINES.md: not the danger box of an error
        await expect(status).toHaveCSS('background-color', colors.accentSubtle);
        await expect(status).toHaveCSS('border-top-color', colors.accentBorder);
        await expect(status.getByText(information)).toHaveCSS('color', colors.accentText);
        await status.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/export-fallback-${surface}-${theme}.png` });

        // Changed, the code is no longer the one exported: the information goes, and nothing is marked
        await code.fill('another-code');
        await expect(drawer.getByRole('status')).toHaveCount(0);
        await expect(drawer.getByRole('alert')).toHaveCount(0);
        await expect(code).not.toHaveAttribute('aria-invalid');
      });
    }
  }

  for (const theme of ONE_THEME) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      // The field is marked only for a refusal of the code itself: a valid code whose import Chrome
      // then refuses is an alert that marks nothing (My-Prompt-Manager-b5qn, review round 1). The alert
      // is the preview's, beside the button it describes; the drawer under the preview has none
      // (My-Prompt-Manager-xcyv)
      test(`a valid code whose import Chrome refuses after Preview: an alert in the preview, the field neither invalid nor described (${surface}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Failed to copy text to clipboard', 'the test refuses the clipboard, so the export leaves its code in the field');
        // The clipboard refused, the export leaves a valid code in the field; Chrome answers no
        await refuseTheClipboard(page);
        await recordPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, { customSites: customSites.slice(0, 1) }, surface);
        const { drawer, code, dialog } = await openThePreview(section, 'Replace & Import');

        await dialog.getByRole('button', { name: 'Replace & Import' }).click();
        const refused = 'Permission denied. Please allow access to the site and try again.';
        await expect(dialog.getByRole('alert')).toHaveText(refused);
        await expect(drawer.getByRole('alert')).toHaveCount(0);
        expect(await permissionRequests(page)).toEqual([['https://notion.so/*', 'http://notion.so/*']]);
        await expect(code).not.toHaveAttribute('aria-invalid');
        await expect(code).not.toHaveAttribute('aria-describedby');
        // As Chrome gives it to a screen reader: an alert, read out at once as it shows
        expect(await chromeAccessibilityNodeOf(page, '[role="dialog"] [role="alert"]')).toMatchObject({ ignored: false, role: 'alert', properties: { live: 'assertive' } });

        // The preview closed takes its reason with it: the field neither invalid nor described, and no alert
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(code.locator('..')).toMatchAriaSnapshot(`
          - heading "Configuration Code" [level=5]
          - button "Clear"
          - textbox "Encoded configuration string"
        `);
        await expect(drawer.getByRole('alert')).toHaveCount(0);
        const [field, ...others] = (await chromeAccessibilityNodes(page, 'textbox')).filter((node) => node.name === 'Encoded configuration string');
        expect(others).toEqual([]);
        expect(field.description).toBe('');
        expect(field.properties.invalid ?? 'false').toBe('false');
      });
    }
  }

  for (const theme of ['light', 'dark'] as const) {
    const colors = EXPECTED[theme];
    for (const surface of ['popup', 'sidepanel'] as const) {
      // My-Prompt-Manager-d24h: Replace & Import and Cancel were disabled while Chrome asked, and Chrome
      // takes the keyboard from a disabled button: two frames after Enter it was on the page, and stayed
      // there after the refusal. My-Prompt-Manager-xcyv: the refusal then showed in the drawer and in a
      // Notification, both painted under the preview, so a sighted user saw no reason
      for (const confirm of ['Replace & Import', 'Import Configuration'] as const) {
        const { slug, sites, origins } = IMPORTS[confirm];

        test(`${confirm} pressed with Enter keeps the keyboard while Chrome asks, aria-disabled at full strength, Cancel and Close waiting; refused, the reason is seen in the preview beside the idle ${confirm}, which keeps it (${surface}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
          if (confirm === 'Replace & Import') {
            extensionErrors.allow('Failed to copy text to clipboard', 'the test refuses the clipboard, so the export it previews leaves its code in the field');
          }
          await holdPermissionRequests(page);
          await refuseTheClipboard(page);
          const section = await openSiteIntegration(page, storage, extensionId, theme, sites, surface);
          const { drawer, dialog } = await openThePreview(section, confirm);
          const idle = dialog.getByRole('button', { name: confirm, exact: true });
          const busy = dialog.getByRole('button', { name: 'Importing...', exact: true });
          const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
          const close = dialog.getByRole('button', { name: 'Close preview', exact: true });
          await idle.focus();
          await watchTheKeyboard(page);
          await page.keyboard.press('Enter');

          // Chrome's prompt is open: the test holds it. Read once the busy state is drawn: Chrome moves the
          // keyboard off a disabled button as it next updates the rendering, not as it is disabled
          await expect.poll(() => permissionRequests(page)).toEqual([origins]);
          await expect(busy).toBeVisible();
          await afterTwoFrames(page);
          await expect(busy).toBeFocused();
          await expectNeverOnTheDocument(page, `"Importing..." (${confirm})`);
          await expect(busy).toHaveAttribute('aria-disabled', 'true');
          expect(await busy.evaluate((button) => (button as HTMLButtonElement).disabled), `${confirm} disabled`).toBe(false);
          await expect(busy.locator('.animate-spin')).toBeVisible();
          expect(await opacityDown(busy), `${confirm} busy: its opacity times its ancestors'`).toBe(1);
          await expect(busy).toHaveCSS('cursor', 'wait');
          await expect(busy).toHaveCSS('background-color', colors.accent);
          for (const waiting of [cancel, close]) {
            await expect(waiting).toHaveAttribute('aria-disabled', 'true');
            expect(await waiting.evaluate((button) => (button as HTMLButtonElement).disabled)).toBe(false);
            expect(await opacityDown(waiting)).toBe(1);
            await expect(waiting).toHaveCSS('cursor', 'wait');
          }
          await page.mouse.move(0, 0);
          await page.screenshot({ path: `${SCREENSHOT_DIR}/import-busy-${slug}-${surface}-${theme}.png` });

          // No hover change, and a press, Enter or Escape asks Chrome nothing more and closes nothing
          await readWhileHovering(busy, fillUnderThePointer(busy)).toEqual({ hovered: true, fill: colors.accent });
          await pressWithThePointer(busy);
          await pressWithThePointer(cancel);
          await pressWithThePointer(close);
          await busy.focus();
          await page.keyboard.press('Enter');
          await page.keyboard.press('Escape');
          await expect(dialog).toBeVisible();
          await expect(busy).toBeFocused();
          expect(await permissionRequests(page)).toHaveLength(1);

          await answerPermission(page, false);

          // Refused: the reason beside the idle button, which keeps the keyboard, and the configuration
          // kept for another try
          const refused = 'Permission denied. Please allow access to the site and try again.';
          const reason = dialog.getByRole('alert');
          await expect(reason).toHaveText(refused);
          await expect(idle).toBeFocused();
          await expect(idle).not.toHaveAttribute('aria-disabled');
          await expect(idle.locator('.animate-spin')).toHaveCount(0);
          await expect(idle).toHaveAccessibleDescription(refused);
          await expect(cancel).not.toHaveAttribute('aria-disabled');
          await expectNeverOnTheDocument(page, `${confirm}, refused`);
          // Seen: on top where it is drawn, and within the viewport, with the button it describes
          expect(await seenOnScreen(reason.locator('p')), 'the reason').toEqual({ onTop: true, inView: true });
          expect(await seenOnScreen(idle), confirm).toEqual({ onTop: true, inView: true });
          await expect(reason.locator('p')).toHaveCSS('color', colors.dangerText);
          await expect(reason).toHaveCSS('background-color', colors.dangerSubtle);
          await expect(reason).toHaveCSS('border-top-color', colors.dangerBorder);
          // The import's one alert: none in the drawer under it, no Notification of its own
          await expect(drawer.getByRole('alert')).toHaveCount(0);
          await expect(page.getByRole('alert').filter({ hasText: "Couldn't import configuration" })).toHaveCount(0);
          expect(await storedCustomSites(storage)).toEqual(confirm === 'Replace & Import' ? ['notion.so'] : []);
          await page.mouse.move(0, 0);
          await page.screenshot({ path: `${SCREENSHOT_DIR}/import-refused-${slug}-${surface}-${theme}.png` });
        });
      }
    }
  }

  for (const theme of ONE_THEME) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      // My-Prompt-Manager-xcyv: a save that failed said so in a Notification and in the drawer, under the
      // preview; with Notifications off it said nothing at all. The reason shows in the preview whatever
      // the setting, the preview and the configuration kept for another try
      for (const notifications of ['on', 'off'] as const) {
        test(`a site Chrome grants that storage cannot save, Notifications ${notifications}: the reason is seen in the preview beside the idle Replace & Import, which keeps the keyboard, and the previous site is kept (${surface}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
          extensionErrors.allow('Failed to copy text to clipboard', 'the test refuses the clipboard, so the export it previews leaves its code in the field');
          extensionErrors.allow('Failed to save the Site settings', 'the test makes every write of chrome.storage reject once Chrome grants the site');
          extensionErrors.allow('Failed to import configuration', 'the same refused save, as the import reports it');
          const { origins } = IMPORTS['Replace & Import'];
          await holdPermissionRequests(page);
          await refuseTheClipboard(page);
          await storage.seed({ toast_settings: { enabled: notifications === 'on' } });
          const section = await openSiteIntegration(page, storage, extensionId, theme, IMPORTS['Replace & Import'].sites, surface);
          const { drawer, dialog } = await openThePreview(section, 'Replace & Import');
          const replace = dialog.getByRole('button', { name: 'Replace & Import', exact: true });
          await replace.focus();
          await watchTheKeyboard(page);
          await page.keyboard.press('Enter');
          await expect.poll(() => permissionRequests(page)).toEqual([origins]);

          // Storage refuses every write from now on, as it does when the quota is reached
          await page.evaluate(() => {
            chrome.storage.local.set = () => Promise.reject(new Error('QUOTA_BYTES quota exceeded'));
          });
          await answerPermission(page, true);

          const failed = 'Failed to import configuration. Please try again.';
          const reason = dialog.getByRole('alert');
          await expect(reason).toHaveText(failed);
          await expect(replace).toBeFocused();
          await expect(replace).toHaveAccessibleDescription(failed);
          await expectNeverOnTheDocument(page, 'Replace & Import, its site not saved');
          expect(await seenOnScreen(reason.locator('p')), 'the reason').toEqual({ onTop: true, inView: true });
          expect(await seenOnScreen(replace), 'Replace & Import').toEqual({ onTop: true, inView: true });
          // Heard once, Notifications on or off: none in the drawer, no Notification of the import's nor of
          // Settings' for the save (My-Prompt-Manager-2vqm). Read once, now: a Notification leaves by itself,
          // so an assertion that retries would pass once it had. The export's own, of the clipboard, may still
          // be there with Notifications on
          await expect(drawer.getByRole('alert')).toHaveCount(0);
          expect((await page.getByRole('alert').allTextContents()).filter((text) => /couldn't save|couldn't import|failed to import/i.test(text))).toEqual(['Failed to import configuration. Please try again.']);
          expect(await storedCustomSites(storage)).toEqual(['notion.so']);
          await expect(section.getByRole('switch', { name: 'Notion', exact: true })).toHaveCount(1);
          await page.mouse.move(0, 0);
          await page.screenshot({ path: `${SCREENSHOT_DIR}/import-save-failed-notifications-${notifications}-${surface}-${theme}.png` });
        });
      }

      // My-Prompt-Manager-uml4: whether the site exists was read once, at Preview. A site of that hostname
      // saved since was replaced by "Import Configuration", with no warning
      test(`a site of the same hostname added while the preview is open: the warning, an alert, is scrolled into view, and a press begun before it asks Chrome nothing; the next one, on Replace & Import, does (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        await holdPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        // Its positioning makes the content taller than its room
        const dialog = await previewTheCode(section, TYPED_TEXT_CODE);
        await animationsDone(page);
        const button = dialog.getByRole('button', { name: 'Import Configuration', exact: true });
        const box = await button.boundingBox();
        expect(box, 'the button').not.toBeNull();
        if (!box) {return;}
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();

        await addTheirSiteElsewhere(storage);

        const replace = dialog.getByRole('button', { name: 'Replace & Import', exact: true });
        await expect(replace).toBeFocused();
        const warning = dialog.getByRole('alert');
        await expect(warning).toContainText('A custom site named Added meanwhile already exists for this hostname.');
        expect(await wholeInViewOf(warning, dialog.getByRole('region', { name: 'Configuration details' })), 'the warning').toBe(true);
        expect(await seenOnScreen(warning), 'the warning').toEqual({ onTop: true, inView: true });
        // As Chrome gives it to a screen reader: an alert, read out at once as it shows
        expect(await chromeAccessibilityNodeOf(page, '[role="dialog"] [role="alert"]')).toMatchObject({ ignored: false, role: 'alert', properties: { live: 'assertive' } });

        await page.mouse.up();
        await afterTwoFrames(page);
        expect(await permissionRequests(page), 'after the press begun on Import Configuration').toEqual([]);
        await expect(replace).toBeFocused();
        await page.mouse.move(0, 0);
        await animationsDone(page);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/preview-late-warning-${surface}-${theme}.png` });

        await pressWithThePointer(replace);
        await expect.poll(() => permissionRequests(page)).toEqual([['https://custom-site.example/*', 'http://custom-site.example/*']]);
      });

      test(`a site of the same hostname added while Chrome asks for Import Configuration: the grant replaces nothing and says so, the warning in view, the keyboard on Replace & Import, which then replaces it (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        await holdPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        const dialog = await previewTheCode(section, TYPED_TEXT_CODE);
        await dialog.getByRole('button', { name: 'Import Configuration', exact: true }).focus();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect.poll(() => permissionRequests(page)).toHaveLength(1);
        // Refused while Chrome asks: it takes nothing from the Enter below (review round 2)
        await page.keyboard.press(' ');

        await addTheirSiteElsewhere(storage);
        const warning = dialog.getByRole('alert').filter({ hasText: 'Existing Configuration' });
        await expect(warning).toBeVisible();
        await answerPermission(page, true);

        const added = 'A custom site for this hostname was added meanwhile. Nothing was saved.';
        const replace = dialog.getByRole('button', { name: 'Replace & Import', exact: true });
        await expect(replace).toHaveAccessibleDescription(added);
        await expect(replace).toBeFocused();
        await expectNeverOnTheDocument(page, 'Replace & Import, the site added meanwhile');
        expect(await seenOnScreen(dialog.getByText(added, { exact: true })), 'the reason').toEqual({ onTop: true, inView: true });
        // The reason takes room from the content: the warning is back in view with it
        expect(await wholeInViewOf(warning, dialog.getByRole('region', { name: 'Configuration details' })), 'the warning').toBe(true);
        const names = async () => ((await storage.get<{ promptLibrarySettings: { customSites: CustomSite[] } }>('promptLibrarySettings')).promptLibrarySettings.customSites).map((site) => site.displayName);
        expect(await names()).toEqual(['Added meanwhile']);
        await animationsDone(page);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/import-site-added-meanwhile-${surface}-${theme}.png` });

        await page.keyboard.press('Enter');
        await expect.poll(() => permissionRequests(page)).toHaveLength(2);
        await answerPermission(page, true);
        await expect(dialog).toHaveCount(0);
        expect(await names()).toEqual(['Tom & Jerry <3']);
      });

      // My-Prompt-Manager-uml4 with My-Prompt-Manager-w52f: the site is met at its hostname as cleaned, and the
      // name stored once it is replaced is the one the preview shows
      test(`a code whose name holds Hidden characters and whose hostname has capitals, a site of that hostname added while Chrome asks: the preview shows the cleaned name and warns, and Replace & Import stores that name (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
        await holdPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        const dialog = await previewTheCode(section, HIDDEN_CHARACTERS_CODE);
        const names = async () => ((await storage.get<{ promptLibrarySettings: { customSites: CustomSite[] } }>('promptLibrarySettings')).promptLibrarySettings.customSites).map((site) => [site.hostname, site.displayName, site.positioning?.description]);
        // Its own text, which toHaveText would read without U+200B
        expect(await dialog.getByText('Display Name', { exact: true }).locator('xpath=following-sibling::*[1]').textContent()).toBe('Team chat');
        await dialog.getByRole('button', { name: 'Import Configuration', exact: true }).press('Enter');
        await expect.poll(() => permissionRequests(page)).toEqual([['https://custom-site.example/*', 'http://custom-site.example/*']]);

        await addTheirSiteElsewhere(storage);
        await answerPermission(page, true);

        const replace = dialog.getByRole('button', { name: 'Replace & Import', exact: true });
        await expect(replace).toHaveAccessibleDescription('A custom site for this hostname was added meanwhile. Nothing was saved.');
        await expect(dialog.getByRole('alert').filter({ hasText: 'Existing Configuration' })).toContainText('A custom site named Added meanwhile already exists for this hostname.');
        expect(await names()).toEqual([['custom-site.example', 'Added meanwhile', undefined]]);
        await page.mouse.move(0, 0);
        await animationsDone(page);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/import-cleaned-name-added-meanwhile-${surface}-${theme}.png` });

        await replace.press('Enter');
        await expect.poll(() => permissionRequests(page)).toHaveLength(2);
        await answerPermission(page, true);
        await expect(dialog).toHaveCount(0);
        await expect(section.getByRole('switch', { name: 'Team chat', exact: true })).toBeVisible();
        expect(await names()).toEqual([['custom-site.example', 'Team chat', 'By the composer']]);
      });

      // My-Prompt-Manager-uml4, review round 1: Add Site's grant replaced the site the other surface had added
      // while Chrome asked, its picked place included, and said nothing
      test(`a site of the same hostname added while Chrome asks for Add Site: the grant leaves it as it was, its picked place too, and says so beside Add Site, which keeps the keyboard, the address marked (${surface}, ${theme})`, async ({ context, page, storage, extensionId }) => {
        // The access the other surface was given
        await giveSiteAccess(context, extensionId, ['https://chat.example.com/*']);
        await holdPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Manual Configuration')).click();
        const url = section.getByLabel('Website URL *');
        await fillAddress(url, 'chat.example.com');
        await section.getByLabel('Display Name').fill('Mine');
        const addSite = section.getByRole('button', { name: /^(Add Site|Adding Site\.\.\.)$/ });
        await addSite.focus();
        await page.keyboard.press('Enter');
        await expect.poll(() => permissionRequests(page)).toHaveLength(1);

        const theirs = { hostname: 'chat.example.com', displayName: 'Added meanwhile', enabled: true, dateAdded: 1_760_000_000_000, positioning: { mode: 'custom', selector: '#composer', placement: 'after' } };
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [theirs] } });
        await answerPermission(page, true);

        const added = 'A custom site for this hostname was added meanwhile. Nothing was saved.';
        const reason = section.getByRole('alert');
        await expect(reason).toHaveText(added);
        await expect(addSite).toHaveAccessibleName('Add Site');
        await expect(addSite).toHaveAccessibleDescription(added);
        await expect(addSite).toBeFocused();
        await expect(url).toHaveAttribute('aria-invalid', 'true');
        expect(await seenOnScreen(reason), 'the reason').toEqual({ onTop: true, inView: true });
        expect((await storage.get<{ promptLibrarySettings: { customSites: unknown[] } }>('promptLibrarySettings')).promptLibrarySettings.customSites).toEqual([theirs]);
        await expect(section.getByRole('switch', { name: 'Added meanwhile', exact: true })).toHaveCount(1);
        await animationsDone(page);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-added-meanwhile-${surface}-${theme}.png` });
      });

      // My-Prompt-Manager-13zv: a configuration code gave its text back as HTML, "Tom &amp; Jerry &lt;3",
      // which the preview showed, then the list and storage once the site was imported
      test(`a code's display name and description show as typed in the preview, and the site is listed and stored so once imported (${surface}, ${theme})`, async ({ context, page, storage, extensionId }) => {
        await allowSiteAccessWhenAsked(context, extensionId, [...IMPORTS['Import Configuration'].origins]);
        const section = await openSiteIntegration(page, storage, extensionId, theme, {}, surface);
        await (await openAddMethod(section, 'Import Configuration')).click();
        const drawer = page.locator('#custom-site-import-drawer');
        await drawer.getByLabel('Encoded configuration string').fill(TYPED_TEXT_CODE);
        await drawer.getByRole('button', { name: 'Preview Configuration' }).click();
        await page.mouse.move(0, 0);
        const dialog = page.getByRole('dialog', { name: 'Review Configuration' });

        await expect(dialog.getByText('Tom & Jerry <3', { exact: true })).toBeVisible();
        await expect(dialog.getByText('Q&A <beta>', { exact: true })).toBeVisible();
        await animationsDone(page);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/import-typed-text-${surface}-${theme}.png` });

        await dialog.getByRole('button', { name: 'Import Configuration', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(section.getByRole('switch', { name: 'Tom & Jerry <3', exact: true })).toBeVisible();
        const { promptLibrarySettings } = await storage.get<{ promptLibrarySettings?: { customSites?: CustomSite[] } }>('promptLibrarySettings');
        expect(promptLibrarySettings?.customSites?.map((site) => [site.displayName, site.positioning?.description])).toEqual([['Tom & Jerry <3', 'Q&A <beta>']]);
      });
    }
  }

  for (const theme of ['light', 'dark'] as const) {
    const colors = EXPECTED[theme];
    for (const surface of ['popup', 'sidepanel'] as const) {
      // My-Prompt-Manager-sd84: an import that worked closed the drawer and the preview, and the keyboard
      // the preview had fell to the document: Preview Configuration, which opened the preview and would
      // take it back, went with the drawer. It goes to the switch of the site imported, as Add Site gives it
      // to the switch of the site added (My-Prompt-Manager-hwzy), and the repeats of an Enter held on the
      // import press nothing there: they would save the site off
      for (const confirm of ['Replace & Import', 'Import Configuration'] as const) {
        const { slug, sites, origins } = IMPORTS[confirm];
        const { name, hostname } = confirm === 'Replace & Import'
          ? { name: 'Notion', hostname: 'notion.so' }
          : { name: 'Local chat', hostname: 'custom-site.example' };

        test(`${confirm} pressed with Enter and held: the drawer and the preview close once the site is saved, the switch of the site imported takes the keyboard, never on the document, and the repeats press nothing there (${surface}, ${theme})`, async ({ context, page, storage, extensionId, extensionErrors }) => {
          if (confirm === 'Replace & Import') {
            extensionErrors.allow('Failed to copy text to clipboard', 'the test refuses the clipboard, so the export it imports leaves its code in the field');
          }
          await refuseTheClipboard(page);
          await allowSiteAccessWhenAsked(context, extensionId, [...origins]);
          const section = await openSiteIntegration(page, storage, extensionId, theme, sites, surface);
          const { drawer, dialog } = await openThePreview(section, confirm);
          await dialog.getByRole('button', { name: confirm, exact: true }).focus();
          await watchTheKeyboard(page);
          const alerts = await watchTheAlertsOf(dialog);

          await page.keyboard.down('Enter');

          const imported = section.getByRole('switch', { name, exact: true });
          await expect(imported).toBeFocused();
          await expect(dialog).toHaveCount(0);
          await expect(drawer).toHaveCount(0);
          await expect(imported).toHaveAttribute('aria-checked', 'true');
          await expectNeverOnTheDocument(page, `the switch of the site imported (${confirm})`);
          // The site the import saves shows from storage before the preview closes: never warned of as one
          // added meanwhile (My-Prompt-Manager-uml4)
          expect(await alerts(), 'the alerts of the preview').toEqual([]);
          expect(await storedCustomSites(storage, { enabled: true })).toEqual([hostname]);

          // The key's auto-repeat, on the switch now, then the key let go
          await page.keyboard.down('Enter');
          await page.keyboard.down('Enter');
          await page.keyboard.up('Enter');
          // Long enough for a save the repeats would have started to be made
          await page.waitForTimeout(500);
          await expect(imported).toHaveAttribute('aria-checked', 'true');
          await expect(imported).toBeFocused();
          expect(await storedCustomSites(storage, { enabled: true })).toEqual([hostname]);

          // Its ring drawn, as for any keyboard focus: in the accent once its fade in has ended
          expect(await imported.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
          await page.mouse.move(0, 0);
          await animationsDone(page);
          await expect(imported).toHaveCSS('outline-style', 'solid');
          await expect(imported).toHaveCSS('outline-width', '2px');
          await expect(imported).toHaveCSS('outline-color', colors.accent);
          await page.screenshot({ path: `${SCREENSHOT_DIR}/import-landing-${slug}-${surface}-${theme}.png` });

          // A fresh Enter goes through
          await page.keyboard.press('Enter');
          await expect(imported).toHaveAttribute('aria-checked', 'false');
          await expect.poll(() => storedCustomSites(storage, { enabled: true })).toEqual([]);
        });
      }
    }
  }

  for (const theme of ONE_THEME) {
    for (const surface of ['popup', 'sidepanel'] as const) {
      // Review of My-Prompt-Manager-xjcn, round 1: the import's landing, as Add Site's above. Chrome's prompt
      // answered with a key the page never heard go down, still held as the switch of the site imported
      // takes the keyboard: its repeats and its keyup press nothing
      for (const held of [' ', 'Enter'] as const) {
        const keyName = held === ' ' ? 'Space' : 'Enter';
        const { sites, origins } = IMPORTS['Import Configuration'];

        test(`${keyName} that answered Chrome's prompt for Import Configuration, held unheard as the switch of the site imported takes the keyboard: its repeats and its keyup press nothing, the site stays on; a fresh ${keyName} turns it off (${surface}, ${theme})`, async ({ page, storage, extensionId }) => {
          await holdPermissionRequests(page);
          const section = await openSiteIntegration(page, storage, extensionId, theme, sites, surface);
          const { drawer, dialog } = await openThePreview(section, 'Import Configuration');
          await dialog.getByRole('button', { name: 'Import Configuration', exact: true }).focus();
          await page.keyboard.press('Enter');
          await expect.poll(() => permissionRequests(page)).toEqual([origins]);

          // Allow, pressed on Chrome's prompt with the key: the page hears nothing of it
          await answerPermission(page, true);
          const imported = section.getByRole('switch', { name: 'Local chat', exact: true });
          await expect(imported).toBeFocused();
          await expect(dialog).toHaveCount(0);
          await expect(drawer).toHaveCount(0);

          await repeatsOfAKeyPressedOnThePrompt(page, held);
          // Long enough for a save the repeats or the key let go would have started to be made
          await page.waitForTimeout(500);

          await expect(imported).toHaveAttribute('aria-checked', 'true');
          await expect(imported).toBeFocused();
          expect(await storedCustomSites(storage, { enabled: true })).toEqual(['custom-site.example']);
          await page.mouse.move(0, 0);
          await animationsDone(page);
          await page.screenshot({ path: `${SCREENSHOT_DIR}/import-prompt-${keyName.toLowerCase()}-held-${surface}-${theme}.png` });

          // The guard ended with the key let go: a fresh press goes through
          await page.keyboard.press(held);
          await expect(imported).toHaveAttribute('aria-checked', 'false');
          await expect.poll(() => storedCustomSites(storage, { enabled: true })).toEqual([]);
        });
      }
    }
  }

  for (const theme of ['light', 'dark'] as const) {
    const colors = EXPECTED[theme];
    for (const surface of ['popup', 'sidepanel'] as const) {
      // My-Prompt-Manager-wy8f: with the reason of a failed import shown, the preview's content is about
      // 196 px tall in the popup, and the Existing Configuration warning lies out of view at its bottom.
      // Tab reached only Close, Cancel and Replace & Import, and ArrowDown, PageDown and End left the
      // content unscrolled. It takes the keyboard itself, as What's new's body does, and its keys scroll
      test(`with a reason shown, Tab reaches the preview's content, which draws its ring, and its keys scroll the Existing Configuration warning into view (${surface}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Failed to copy text to clipboard', 'the test refuses the clipboard, so the export it previews leaves its code in the field');
        await refuseTheClipboard(page);
        await recordPermissionRequests(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, IMPORTS['Replace & Import'].sites, surface);
        const { dialog } = await openThePreview(section, 'Replace & Import');
        const replace = dialog.getByRole('button', { name: 'Replace & Import', exact: true });
        await replace.focus();
        await page.keyboard.press('Enter');
        await expect(dialog.getByRole('alert')).toHaveText('Permission denied. Please allow access to the site and try again.');
        await expect(replace).toBeFocused();

        const content = dialog.getByRole('region', { name: 'Configuration details' });
        const warning = dialog.getByText('Existing Configuration', { exact: true }).locator('../..');
        expect(await wholeInViewOf(warning, content), 'the warning, before the keyboard reaches the content').toBe(false);

        await page.keyboard.press('Shift+Tab');
        await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(content).toBeFocused();
        expect(await content.evaluate((element) => element.matches(':focus-visible'))).toBe(true);

        const scrollTop = () => content.evaluate((element) => element.scrollTop);
        await page.keyboard.press('ArrowDown');
        await expect.poll(scrollTop, 'the content scrolled by ArrowDown').toBeGreaterThan(0);
        const afterArrow = await settledScrollTop(content);
        await page.keyboard.press('PageDown');
        await expect.poll(scrollTop, 'the content scrolled on by Page Down').toBeGreaterThan(afterArrow);
        // Pressed between the last frame of Page Down's scroll and its scrollend, End is dropped by Chrome, and
        // the content stays where Page Down left it: once in 60 runs of this test on a slowed CPU, with no wait
        await settledScrollTop(content);
        await page.keyboard.press('End');
        await expect.poll(() => wholeInViewOf(warning, content), 'the warning, after End').toBe(true);
        expect(await seenOnScreen(warning), 'the warning').toEqual({ onTop: true, inView: true });
        await expect(content).toBeFocused();

        // Its ring: 2px solid in the accent, drawn inside it on bg-raised, whole once the scroll has ended
        await page.mouse.move(0, 0);
        await animationsDone(page);
        await expect(content).toHaveCSS('outline-style', 'solid');
        await expect(content).toHaveCSS('outline-width', '2px');
        await expect(content).toHaveCSS('outline-offset', '-2px');
        await expect(content).toHaveCSS('outline-color', colors.accent);
        const ring = await focusRingOf(content);
        const sides = await ringSides(page, ring);
        test.info().annotations.push({ type: 'focus ring', description: JSON.stringify({ ring, sides }) });
        for (const side of sides) {
          expect.soft(side.worst, `the content's ring, its ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
        }
        await page.screenshot({ path: `${SCREENSHOT_DIR}/preview-scrolled-to-warning-${surface}-${theme}.png` });
      });
    }

    test(`the import drawer is a dashed panel with the code field on a card, and a bad code shows a danger box (${theme})`, async ({ page, storage, extensionId }) => {
      const section = await openSiteIntegration(page, storage, extensionId, theme);
      await (await openAddMethod(section, 'Import Configuration')).click();

      const drawer = page.locator('#custom-site-import-drawer');
      await expect(drawer).toHaveCSS('background-color', colors.raised);
      await expect(drawer).toHaveCSS('border-top-style', 'dashed');
      await expect(drawer).toHaveCSS('border-top-color', colors.strong);
      await expect(drawer.getByRole('heading', { name: 'Import Configuration' })).toHaveCSS('color', colors.primary);
      await expect(drawer.getByText('Reuse an existing setup by pasting a configuration code')).toHaveCSS('color', colors.tertiary);

      const codeCard = drawer.getByRole('heading', { name: 'Configuration Code' }).locator('../..');
      await expect(codeCard).toHaveCSS('background-color', colors.card);
      await expect(codeCard).toHaveCSS('border-top-color', colors.border);
      const code = drawer.getByLabel('Encoded configuration string');
      // The keyboard the tile had, in the accent (My-Prompt-Manager-nzbl); at rest, the input outline
      await expect(code).toBeFocused();
      await expect(code).toHaveCSS('border-top-color', colors.accent);
      await code.blur();
      await expect(code).toHaveCSS('background-color', colors.subtle);
      await expect(code).toHaveCSS('border-top-color', colors.input);
      await expect(code).toHaveCSS('color', colors.primary);
      await expect(drawer.getByRole('button', { name: 'Preview Configuration' })).toHaveCSS('background-color', colors.accent);

      await code.fill('not-a-configuration-code');
      await drawer.getByRole('button', { name: 'Clear' }).waitFor();
      await expect(drawer.getByRole('button', { name: 'Clear' })).toHaveCSS('color', colors.tertiary);
      await drawer.getByRole('button', { name: 'Preview Configuration' }).click();
      const error = drawer.getByText('Invalid configuration code. Please check the value and try again.');
      await expect(error).toHaveCSS('color', colors.dangerText);
      await expect(error.locator('..')).toHaveCSS('background-color', colors.dangerSubtle);
      await expect(error.locator('..')).toHaveCSS('border-top-color', colors.dangerBorder);

      await error.evaluate(box => { box.scrollIntoView({ block: 'center' }); });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/import-drawer-${theme}.png` });
    });
  }

  for (const theme of ONE_THEME) {
    // My-Prompt-Manager-wy8f: the preview's panel clipped what overflowed it. In a side panel 320 px wide
    // and 300 px high, with a reason shown, the header and the footer are taller than the view, the content
    // shrunk to its padding: Cancel lay past the bottom of the view, and nothing scrolled to it. The panel
    // scrolls itself, as a fallback
    test(`in a side panel 320 x 300, with a reason shown, the preview scrolls to Cancel, then whole and on top, which a press closes (${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
      extensionErrors.allow('Failed to copy text to clipboard', 'the test refuses the clipboard, so the export it previews leaves its code in the field');
      await refuseTheClipboard(page);
      await recordPermissionRequests(page);
      const section = await openSiteIntegration(page, storage, extensionId, theme, IMPORTS['Replace & Import'].sites, 'sidepanel');
      await page.setViewportSize({ width: 320, height: 300 });
      const { dialog } = await openThePreview(section, 'Replace & Import');
      const replace = dialog.getByRole('button', { name: 'Replace & Import', exact: true });
      await replace.focus();
      await page.keyboard.press('Enter');
      const reason = dialog.getByRole('alert');
      await expect(reason).toHaveText('Permission denied. Please allow access to the site and try again.');
      const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
      expect((await seenOnScreen(cancel)).inView, 'Cancel, before any scroll').toBe(false);

      // The wheel over the footer, where the pointer finds the reason
      const box = await reason.boundingBox();
      expect(box, 'the reason box').not.toBeNull();
      if (!box) {return;}
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 400);

      await expect.poll(() => seenOnScreen(cancel), 'Cancel, after the wheel').toEqual({ onTop: true, inView: true });
      await page.mouse.move(0, 0);
      await animationsDone(page);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/preview-short-cancel-whole-sidepanel-${theme}.png` });

      // Back up, the header is whole again: Close is on top and in view
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, -400);
      await expect.poll(() => seenOnScreen(dialog.getByRole('button', { name: 'Close preview', exact: true })), 'Close, back up').toEqual({ onTop: true, inView: true });

      await page.mouse.wheel(0, 400);
      await expect.poll(() => seenOnScreen(cancel), 'Cancel, down again').toEqual({ onTop: true, inView: true });
      await pressWithThePointer(cancel);
      await expect(dialog).toHaveCount(0);
    });
  }

  // My-Prompt-Manager-igta: http: and https: need no slash, as Chrome's own URL parser reads them
  test('http:chat.example.com and https:chat.example.com ask Chrome for that host, over that scheme', async ({ page, storage, extensionId }) => {
    await recordPermissionRequests(page);
    const section = await openSiteIntegration(page, storage, extensionId, 'light');
    await (await openAddMethod(section, 'Manual Configuration')).click();

    const url = section.getByLabel('Website URL *');
    const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
    const denied = section.getByText('Permission denied. Cannot add custom site without permission.', { exact: true });
    for (const address of ['http:chat.example.com', 'https:chat.example.com']) {
      await fillAddress(url, address);
      await expect(denied).toHaveCount(0);
      await addSite.click();
      // The test's answer to the request is no: this reads what was asked, the add is custom-site-http.spec.ts's
      await expect(denied).toBeVisible();
    }
    expect(await permissionRequests(page)).toEqual([['http://chat.example.com/*'], ['https://chat.example.com/*']]);
    expect(await storedCustomSites(storage)).toEqual([]);
  });

  // My-Prompt-Manager-497j: Chromium's URL parser reads a space in a host as %20, where Node's throws, so
  // the unit tests never reach the form's character rule (HOSTNAME_CHARACTERS) with one: it alone refuses
  // these addresses here
  test('an address with a space in its host is refused with the form\'s error, Chrome asked nothing', async ({ page, storage, extensionId }) => {
    await recordPermissionRequests(page);
    const section = await openSiteIntegration(page, storage, extensionId, 'light');
    await (await openAddMethod(section, 'Manual Configuration')).click();

    const url = section.getByLabel('Website URL *');
    const addSite = section.getByRole('button', { name: 'Add Site', exact: true });
    const rows = [
      { address: 'exa mple.com', read: 'https://exa mple.com', hostname: 'exa%20mple.com' },
      { address: 'https //chat.example.com', read: 'https://https //chat.example.com', hostname: 'https%20' }
    ];
    for (const { address, read, hostname } of rows) {
      // As the form reads it: an address with no scheme is https
      expect(await page.evaluate((typed) => new URL(typed).hostname, read), `Chromium's hostname of ${read}`).toBe(hostname);

      await fillAddress(url, address);
      await expect(url).not.toHaveAttribute('aria-invalid');
      await addSite.click();
      await expect(section.getByRole('alert')).toHaveText('Please enter a valid URL');
      await expect(url).toHaveAttribute('aria-invalid', 'true');
      await expect(url).toHaveValue(address);
    }
    expect(await permissionRequests(page)).toEqual([]);
    expect(await storedCustomSites(storage)).toEqual([]);
  });

  // My-Prompt-Manager-d24h, its notes: while Add Site waits for Chrome, an export the clipboard refuses
  // swaps the form for the import drawer, with the code. Its preview's Replace & Import asked Chrome a
  // second time while the first request was open, and Chrome's grant of Add Site's site closed the drawer
  // and the preview, clearing the code the user was copying by hand
  // My-Prompt-Manager-2vqm: at full strength, with the busy Add Site gone, Replace & Import looked as if it
  // ignored the press. A status beside it says why
  for (const [surface, theme] of [['popup', 'light'], ['popup', 'dark'], ['sidepanel', 'light'], ['sidepanel', 'dark']] as const) {
    test(`while Add Site waits for Chrome, the preview of an export the clipboard refused waits with it and says why, and Add Site's grant leaves the drawer, its code and the preview (${surface}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
      extensionErrors.allow('Failed to copy text to clipboard', 'the test refuses the clipboard, so the export leaves its code in the import field');
      await holdPermissionRequests(page);
      await refuseTheClipboard(page);
      const section = await openSiteIntegration(page, storage, extensionId, theme, { customSites: customSites.slice(0, 1) }, surface);
      await (await openAddMethod(section, 'Manual Configuration')).click();
      await fillAddress(section.getByLabel('Website URL *'), 'chat.example.com');
      await section.getByLabel('Display Name').fill('Chat Example');
      await section.getByRole('button', { name: 'Add Site', exact: true }).click();
      await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*']]);
      await expect(section.getByRole('button', { name: 'Adding Site...', exact: true })).toBeVisible();

      const { code, dialog } = await openThePreview(section, 'Replace & Import');
      const exported = await code.inputValue();
      const replace = dialog.getByRole('button', { name: 'Replace & Import', exact: true });

      // Waiting with Add Site: aria-disabled at full strength, no spinner; a press or Enter asks Chrome nothing
      await expect(replace).toHaveAttribute('aria-disabled', 'true');
      expect(await replace.evaluate((button) => (button as HTMLButtonElement).disabled)).toBe(false);
      expect(await opacityDown(replace)).toBe(1);
      await expect(replace).toHaveCSS('cursor', 'wait');
      await expect(replace.locator('.animate-spin')).toHaveCount(0);
      const why = 'Chrome is asking for another permission. Answer it first.';
      const status = dialog.getByRole('status');
      await expect(status).toHaveText(why);
      await expect(replace).toHaveAccessibleDescription(why);
      await expect(status).toHaveCSS('color', EXPECTED[theme].secondary);
      expect(await seenOnScreen(status), 'the status').toEqual({ onTop: true, inView: true });
      await pressWithThePointer(replace);
      await replace.focus();
      await page.keyboard.press('Enter');
      expect(await permissionRequests(page)).toHaveLength(1);
      await page.mouse.move(0, 0);
      await animationsDone(page);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/import-waits-for-add-site-${surface}-${theme}.png` });

      // A side panel 300 px high (My-Prompt-Manager-wy8f): the footer, which never shrinks, shows the status and
      // Replace & Import whole at once, and the preview scrolls to Cancel
      if (surface === 'sidepanel') {
        await page.setViewportSize({ width: 320, height: 300 });
        const panel = dialog.locator('> div').last();
        const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
        expect(await wholeInViewOf(status, panel), 'the status, 300 px high').toBe(true);
        expect(await wholeInViewOf(replace, panel), 'Replace & Import, 300 px high').toBe(true);
        const box = await status.boundingBox();
        expect(box, 'the status box').not.toBeNull();
        if (!box) {return;}
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, 400);
        await expect.poll(() => wholeInViewOf(cancel, panel), 'Cancel, after the wheel').toBe(true);
        expect(await wholeInViewOf(status, panel), 'the status, after the wheel').toBe(true);
        await page.mouse.move(0, 0);
        await animationsDone(page);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/import-waits-for-add-site-short-${surface}-${theme}.png` });
        await page.setViewportSize(SURFACES[surface]);
      }

      // Chrome grants Add Site's site: saved, and the drawer, its code and the preview stay
      await answerPermission(page, true);
      await expect.poll(() => storedCustomSites(storage)).toEqual(['notion.so', 'chat.example.com']);
      await expect(section.getByRole('switch', { name: 'Chat Example', exact: true })).toHaveCount(1);
      await expect(dialog).toBeVisible();
      await expect(code).toHaveValue(exported);
      await expect(replace).not.toHaveAttribute('aria-disabled');
      await expect(status).toHaveCount(0);
      await expect(replace).toBeFocused();

      // Free: Replace & Import asks Chrome for its own site
      await page.keyboard.press('Enter');
      await expect.poll(() => permissionRequests(page)).toEqual([['https://chat.example.com/*'], ['https://notion.so/*', 'http://notion.so/*']]);
      await answerPermission(page, false);
      await expect(dialog.getByRole('alert')).toHaveText('Permission denied. Please allow access to the site and try again.');
    });
  }

  // My-Prompt-Manager-uml4, review round 2: with Add Site's form gone, swapped for the import drawer, its refusal
  // is a Notification. The form's words, cut at 400 px to "A custom site for this ...", named no site there
  for (const [surface, width] of [['popup', 400], ['sidepanel', 400], ['sidepanel', 320]] as const) {
    for (const theme of ONE_THEME) {
      test(`a site of the same hostname added while Chrome asks for Add Site, its form gone: one Notification says so and names the site, whole (${surface}, ${width} px, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Failed to copy text to clipboard', 'the test refuses the clipboard, so the export swaps the form for the import drawer');
        await holdPermissionRequests(page);
        await refuseTheClipboard(page);
        const section = await openSiteIntegration(page, storage, extensionId, theme, { customSites: customSites.slice(0, 1) }, surface);
        await page.setViewportSize({ width, height: SURFACES[surface].height });
        await (await openAddMethod(section, 'Manual Configuration')).click();
        await fillAddress(section.getByLabel('Website URL *'), 'chat.example.com');
        await section.getByLabel('Display Name').fill('Mine');
        await section.getByRole('button', { name: 'Add Site', exact: true }).click();
        await expect.poll(() => permissionRequests(page)).toHaveLength(1);
        const { dialog } = await openThePreview(section, 'Replace & Import');
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        // The refused export's own Notification, gone first
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('toast')).toHaveCount(0);

        const stored = [customSites[0], { hostname: 'chat.example.com', displayName: 'Added meanwhile', enabled: true, dateAdded: 1_760_000_000_000 }];
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: stored } });
        await answerPermission(page, true);

        const notification = page.getByRole('alert');
        await expect(notification).toHaveCount(1);
        await expect(notification.getByTestId('toast-message')).toHaveText('Site already added');
        await expect(notification.getByTestId('toast-sub')).toHaveText('chat.example.com');
        await animationsDone(page);
        for (const part of ['toast-message', 'toast-sub']) {
          const { needs, has } = await notification.getByTestId(part).evaluate((element) => ({ needs: element.scrollWidth, has: element.clientWidth }));
          expect(needs, `${part} cut`).toBeLessThanOrEqual(has);
        }
        expect(await seenOnScreen(notification), 'the Notification').toEqual({ onTop: true, inView: true });
        expect((await storage.get<{ promptLibrarySettings: { customSites: unknown[] } }>('promptLibrarySettings')).promptLibrarySettings.customSites).toEqual(stored);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-added-meanwhile-form-gone-${surface}-${width}-${theme}.png` });
      });
    }
  }

  // Copilot 5027372205 on PR #936: with the site's permission already granted, Chrome answers with no prompt and
  // the save fails about 7 ms after the press, while the form shows its reason at 300 ms. Settings left in
  // between, nothing said that the site was not saved
  test('Add Site\'s site cannot be saved, and Settings is left before the form shows why: one Notification says so, on the Library', async ({ context, page, storage, extensionId, extensionErrors }) => {
    extensionErrors.allow('Failed to save the Site settings', 'the test makes every write of chrome.storage reject');
    await allowSiteAccessWhenAsked(context, extensionId, ['https://chat.example.com/*']);
    const section = await openSiteIntegration(page, storage, extensionId, 'light');
    await (await openAddMethod(section, 'Manual Configuration')).click();
    await fillAddress(section.getByLabel('Website URL *'), 'chat.example.com');

    // The two presses in the page, the second as soon as the save has been refused: from the test, they are
    // further apart than the hold on a loaded computer
    const left = await page.evaluate(async () => {
      const refused = new Promise<void>((resolve) => {
        chrome.storage.local.set = () => { setTimeout(resolve, 50); return Promise.reject(new Error('QUOTA_BYTES quota exceeded')); };
      });
      const pressed = performance.now();
      Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'Add Site')?.click();
      await refused;
      const reasonShown = document.querySelector('[role="alert"]') !== null;
      document.querySelector<HTMLElement>('[data-testid="tab-library"]')?.click();
      return { reasonShown, after: performance.now() - pressed };
    });
    expect(left.reasonShown, `Settings left ${left.after.toFixed(0)} ms after the press`).toBe(false);

    await expect(section).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveText("Couldn't save the setting");
    expect(await storedCustomSites(storage)).toEqual([]);
  });

  // My-Prompt-Manager-uml4, review round 1: a press that ended with no click was taken for the one a later
  // click made, so that click, on Replace & Import, did nothing. element.click(), as assistive technology
  // presses a button: Chrome hears no key and no pointer before it
  for (const [ended, before] of [
    ['Tab past the button and back', async (page: Page) => { await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); }],
    ['the pointer pressed on the button and let go outside', async (page: Page, button: Locator) => {
      const box = await button.boundingBox();
      if (!box) { throw new Error('The button is not on the screen'); }
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(2, 2);
      await page.mouse.up();
    }]
  ] as const) {
    test(`${ended}, then a site of the same hostname added: the first click with no press asks Chrome`, async ({ page, storage, extensionId }) => {
      await holdPermissionRequests(page);
      const section = await openSiteIntegration(page, storage, extensionId, 'light');
      const dialog = await previewTheCode(section, TYPED_TEXT_CODE);
      const button = dialog.getByRole('button', { name: /^(Import Configuration|Replace & Import)$/ });
      await button.focus();
      await before(page, button);
      expect(await permissionRequests(page)).toEqual([]);

      await addTheirSiteElsewhere(storage);
      await expect(button).toHaveAccessibleName('Replace & Import');
      await button.evaluate((element) => { (element as HTMLElement).click(); });

      await expect.poll(() => permissionRequests(page)).toHaveLength(1);
    });
  }

  test('Space down on Import Configuration, a site of the same hostname added, Space let go on Replace & Import: Chrome is asked nothing; a fresh Space asks', async ({ page, storage, extensionId }) => {
    await holdPermissionRequests(page);
    const section = await openSiteIntegration(page, storage, extensionId, 'light');
    const dialog = await previewTheCode(section, TYPED_TEXT_CODE);
    const button = dialog.getByRole('button', { name: /^(Import Configuration|Replace & Import)$/ });
    await button.focus();
    await page.keyboard.down(' ');
    await addTheirSiteElsewhere(storage);
    await expect(button).toHaveAccessibleName('Replace & Import');
    await page.keyboard.down(' ');
    await page.keyboard.up(' ');
    await afterTwoFrames(page);
    expect(await permissionRequests(page)).toEqual([]);

    await page.keyboard.press(' ');
    await expect.poll(() => permissionRequests(page)).toHaveLength(1);
  });

  // My-Prompt-Manager-2vqm, review round 1: the keyboard goes to Close as the preview opens and back to
  // Preview Configuration as it closes, so a held Enter opened the preview 16 times in a second
  test('Enter held on Preview Configuration opens the preview once; held on Cancel, it closes it once', async ({ page, storage, extensionId }) => {
    const section = await openSiteIntegration(page, storage, extensionId, 'light');
    const dialog = await previewTheCode(section, TYPED_TEXT_CODE);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    const preview = section.getByRole('button', { name: 'Preview Configuration', exact: true });
    await expect(preview).toBeFocused();
    await page.evaluate(() => {
      const seen = { opened: 0, there: false };
      (window as unknown as { __previews: typeof seen }).__previews = seen;
      new MutationObserver(() => {
        const there = document.querySelector('[role="dialog"]') !== null;
        seen.opened += there && !seen.there ? 1 : 0;
        seen.there = there;
      }).observe(document.body, { childList: true, subtree: true });
    });
    const opened = () => page.evaluate(() => (window as unknown as { __previews: { opened: number } }).__previews.opened);
    const hold = async () => {
      for (let down = 0; down < 20; down += 1) {
        await page.keyboard.down('Enter');
        await page.waitForTimeout(33);
      }
      await page.keyboard.up('Enter');
    };

    await hold();
    await expect(dialog.getByRole('button', { name: 'Close preview' })).toBeFocused();
    expect(await opened()).toBe(1);

    await dialog.getByRole('button', { name: 'Cancel', exact: true }).focus();
    await hold();
    await expect(dialog).toHaveCount(0);
    await expect(preview).toBeFocused();
    expect(await opened()).toBe(1);

    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
  });

  test('in a 320 px side panel, a custom site row and the Add Custom Site form stay inside their cards', async ({ page, storage, extensionId }) => {
    const section = await openSiteIntegration(page, storage, extensionId, 'light', { customSites }, 'sidepanel');

    const notion = siteRow(section, 'Notion');
    for (const control of [notion.getByRole('button', { name: 'More actions for Notion' }), notion.getByRole('switch')]) {
      await expectInside(control, notion);
    }

    await section.getByRole('button', { name: /Add a custom site/ }).click();
    await page.mouse.move(0, 0);
    const chooser = section.getByText('Choose a method to continue').locator('..');
    for (const method of [/Manual Configuration/, /Import Configuration/]) {
      await expectInside(section.getByRole('button', { name: method }), chooser);
    }

    await section.getByRole('button', { name: /Manual Configuration/ }).click();
    const basics = section.getByRole('heading', { name: 'Basic Information' }).locator('..');
    await expectInside(section.getByLabel('Website URL *'), basics);
    await expectInside(section.getByLabel('Display Name'), basics);
    const positioning = section.getByRole('heading', { name: 'Custom Positioning' }).locator('../..');
    await expectInside(section.getByRole('heading', { name: 'Custom Positioning' }), positioning);
    await expectInside(section.getByRole('button', { name: 'Pick Element' }), positioning);
    await positioning.evaluate(card => { card.scrollIntoView({ block: 'center' }); });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/add-site-form-sidepanel-light.png` });
  });

  test.describe('through the clipboard', () => {
    // A headed run shares the system clipboard, so these never run alongside each other
    test.describe.configure({ mode: 'default' });

    for (const theme of ['light', 'dark'] as const) {
      const colors = EXPECTED[theme];

      test(`the configuration preview opens on bg-backdrop, with its cards on bg-raised and a duplicate in danger (${theme})`, async ({ page, storage, extensionId }) => {
        const section = await openSiteIntegration(page, storage, extensionId, theme, { customSites: customSites.slice(0, 1) });

        // Export Notion, then import its code back: the preview reports it as a duplicate
        await siteRow(section, 'Notion').getByRole('button', { name: 'More actions for Notion' }).click();
        await page.getByRole('menuitem', { name: 'Export configuration' }).click();
        await expect(page.getByText('Configuration copied', { exact: true })).toBeVisible();
        await section.getByRole('button', { name: /Add a custom site/ }).click();
        await page.mouse.move(0, 0);
        await section.getByRole('button', { name: /Import Configuration/ }).click();
        await section.getByLabel('Encoded configuration string').focus();
        await page.keyboard.press('ControlOrMeta+V');
        await section.getByRole('button', { name: 'Preview Configuration' }).click();
        // The click leaves the pointer where the modal then puts Replace & Import: move it off, so the
        // button reads its resting color and not its hover
        await page.mouse.move(0, 0);

        const dialog = page.getByRole('dialog', { name: 'Review Configuration' });
        await expect(dialog.locator('> div').first()).toHaveCSS('background-color', colors.backdrop);
        const panel = dialog.locator('> div').last();
        await expect(panel).toHaveCSS('background-color', colors.raised);
        await expect(panel).toHaveCSS('border-top-color', colors.border);
        await expect(panel.locator('> div').first()).toHaveCSS('background-color', colors.card);
        await expect(dialog.getByRole('heading', { name: 'Review Configuration' })).toHaveCSS('color', colors.primary);
        await expect(dialog.getByRole('button', { name: 'Close preview' })).toHaveCSS('color', colors.tertiary);

        const siteInformation = dialog.getByRole('heading', { name: 'Site Information' });
        await expect(siteInformation).toHaveCSS('color', colors.secondary);
        await expect(siteInformation.locator('..')).toHaveCSS('background-color', colors.card);
        await expect(siteInformation.locator('..')).toHaveCSS('border-top-color', colors.border);
        await expect(dialog.getByText('Hostname', { exact: true })).toHaveCSS('color', colors.tertiary);
        await expect(dialog.getByText('notion.so', { exact: true })).toHaveCSS('color', colors.primary);

        const duplicate = dialog.getByText(/already exists for this hostname/);
        await expect(duplicate).toHaveCSS('color', colors.dangerText);
        await expect(duplicate.locator('..')).toHaveCSS('background-color', colors.dangerSubtle);
        await expect(duplicate.locator('..')).toHaveCSS('border-top-color', colors.dangerBorder);

        const cancel = dialog.getByRole('button', { name: 'Cancel' });
        await expect(cancel).toHaveCSS('background-color', colors.card);
        await expect(cancel).toHaveCSS('border-top-color', colors.strong);
        await expect(cancel).toHaveCSS('color', colors.secondary);
        await expect(dialog.getByRole('button', { name: 'Replace & Import' })).toHaveCSS('background-color', colors.accent);

        // A modal: the keyboard starts on Close and wraps over the content, Cancel and Replace & Import;
        // Escape gives it back to Preview Configuration (My-Prompt-Manager-xaz, My-Prompt-Manager-wy8f)
        const close = dialog.getByRole('button', { name: 'Close preview' });
        const replace = dialog.getByRole('button', { name: 'Replace & Import' });
        await expect(close).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(dialog.getByRole('region', { name: 'Configuration details' })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(cancel).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(replace).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(close).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(replace).toBeFocused();

        await duplicate.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${SCREENSHOT_DIR}/configuration-preview-${theme}.png` });

        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(section.getByRole('button', { name: 'Preview Configuration' })).toBeFocused();
      });
    }
  });
});
