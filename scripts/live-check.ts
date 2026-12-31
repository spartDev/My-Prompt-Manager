/**
 * npm run live:check: builds the extension, loads it in a signed-in Chromium profile, and checks
 * on the live Platforms what a hand check of a change to src/content would: the Prompt selector
 * opening on // (in an empty field, with a pause between the slashes, which opens Copilot's own /
 * menu at copilot.cloud.microsoft, and inside a draft), the Prompts button on the toolbar once a
 * late composer has rendered, and the button staying put while the user types. It reads
 * button.prompt-library-integrated-icon's data-mpm-placement and data-mpm-anchor, the field's text
 * and the insertion feedback, and prints one PASS or FAIL line per case.
 *
 * Most Platforms need sign-in, so it runs in a persistent profile the maintainer signs into once
 * with --login, or with --cdp in the maintainer's own browser, already signed in. A maintainer
 * chore like composers:capture, not a CI job. Bundled Chromium by default: branded Chrome no longer
 * loads an unpacked extension from the command line.
 *
 *   npm run live:check -- --login                          open each Platform to sign in; close the browser when done
 *   npm run live:check                                     build, then check every Platform
 *   npm run live:check -- --only copilot,perplexity        check some
 *   npm run live:check -- --dist /tmp/old/dist             check another build (an older commit's), without building
 *   npm run live:check -- --stand-in --headless            check the e2e stand-in pages instead of the live sites
 *   npm run live:check -- --cdp http://127.0.0.1:9222      check in a browser started with the build and a debug port (docs/testing/live-check.md)
 *
 * It types only its own text in the field, and empties the field after each case (a line says so when it could not).
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { constants, homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { type BrowserContext, type BrowserType, chromium, type ElementHandle, errors, type JSHandle, type Page, type Worker } from 'playwright';

import { getPlatformByHostname, type PlatformDefinition, SUPPORTED_PLATFORMS } from '../src/config/platforms';
import { IconPlacementController } from '../src/content/core/icon-placement';
import type { EditorFixture, PlatformFixture } from '../tests/e2e/fixtures/platform-pages';

import { editorSelectorsOf, findEditor, redactUrls, startUrlOf } from './capture-composers';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PROFILE = path.join(homedir(), '.my-prompt-manager', 'live-check-profile');

/** The Prompts button the content script adds to a Platform's composer */
const ICON = 'button.prompt-library-integrated-icon';
/** The Prompt selector: a dialog in the extension's shadow root */
const SELECTOR_DIALOG = '#mpm-prompt-selector [role="dialog"]';
/** The insertion feedback, shown above the field after an Insertion or when one fails */
const FEEDBACK = '#mpm-prompt-selector [role="status"]';

export type CaseId = 'slash-empty' | 'slash-menu' | 'slash-inside' | 'late-toolbar' | 'icon-steady';

export const CASES: readonly { id: CaseId; label: string }[] = [
  { id: 'slash-empty', label: '// in an empty field' },
  { id: 'slash-menu', label: '// with a pause (Copilot\'s / menu open)' },
  { id: 'slash-inside', label: '\'Hi //there\'' },
  { id: 'late-toolbar', label: 'icon on the toolbar after a late composer' },
  { id: 'icon-steady', label: 'icon not moving while typing' }
];

/**
 * The stand-in page of tests/e2e/fixtures/platform-pages.ts each Platform is checked on with
 * --stand-in: the rich text editor where the live composer is one
 */
const STAND_INS: Record<string, PlatformFixture | EditorFixture> = {
  claude: 'claude',
  chatgpt: 'chatgpt-editor',
  mistral: 'mistral-editor',
  gemini: 'gemini',
  perplexity: 'perplexity-editor',
  copilot: 'copilot',
  m365copilot: 'm365copilot-editor'
};

export interface LiveCheckOptions {
  only: string[];
  /** The unpacked extension to load; built from this checkout first unless --dist or --no-build */
  dist: string;
  build: boolean;
  profile: string;
  channel: string;
  headless: boolean;
  login: boolean;
  standIn: boolean;
  /** How long to wait for the field, the Prompts button and the Prompt selector, in ms */
  timeout: number;
  /**
   * The debugging URL of a browser the maintainer started with the build (dist) loaded: the cases
   * run in it, signed in as it is, and nothing is built or launched. Null to launch Chromium
   */
  cdp: string | null;
}

/**
 * The options of the Chromium the script launches, refused with --cdp, which launches none, and why
 * each: the run would not be what the maintainer asked for
 */
const NOT_WITH_CDP: ReadonlyMap<string, string> = new Map([
  ['--headless', 'the cases run in your browser as you started it'],
  ['--login', 'sign in to each Platform in your browser itself'],
  ['--profile', 'the cases run in the profile your browser has open'],
  ['--channel', 'the cases run in the browser you started'],
  ['--stand-in', 'its routes would answer your own tabs of the Platforms with the stand-ins: run it in the script\'s Chromium']
]);

export function parseLiveCheckArgs(argv: readonly string[], env: NodeJS.ProcessEnv = {}): LiveCheckOptions {
  const options: LiveCheckOptions = {
    only: [],
    dist: path.join(ROOT, 'dist'),
    build: true,
    profile: env.LIVE_CHECK_PROFILE || DEFAULT_PROFILE,
    channel: 'chromium',
    headless: false,
    login: false,
    standIn: false,
    timeout: 20_000,
    cdp: null
  };
  const flags: string[] = [];
  const value = (index: number, flag: string): string => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`${flag} needs a value`);
    }
    return next;
  };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    flags.push(flag);
    switch (flag) {
      case '--only':
        // Each Platform once: the Interrupted line tells a case's draft by its Platform and case alone
        options.only = [...new Set(value(index, flag).split(',').map((id) => id.trim()).filter(Boolean))];
        index++;
        break;
      case '--dist':
        options.dist = path.resolve(value(index, flag));
        options.build = false;
        index++;
        break;
      case '--profile':
        options.profile = path.resolve(value(index, flag));
        index++;
        break;
      case '--channel':
        options.channel = value(index, flag);
        index++;
        break;
      case '--timeout': {
        const ms = Number(value(index, flag));
        if (!Number.isFinite(ms) || ms <= 0) {
          throw new Error(`${flag} takes milliseconds`);
        }
        options.timeout = ms;
        index++;
        break;
      }
      case '--no-build':
        options.build = false;
        break;
      case '--headless':
        options.headless = true;
        break;
      case '--login':
        options.login = true;
        break;
      case '--stand-in':
        options.standIn = true;
        break;
      case '--cdp': {
        const url = value(index, flag);
        if (!/^(https?|wss?):\/\//.test(url)) {
          throw new Error(`${flag} takes the browser's debugging URL, such as http://127.0.0.1:9222`);
        }
        options.cdp = url;
        index++;
        break;
      }
      default:
        throw new Error(`Unknown option ${flag}`);
    }
  }
  if (options.cdp !== null) {
    const refused = flags.find((flag) => NOT_WITH_CDP.has(flag));
    if (refused !== undefined) {
      throw new Error(`--cdp does not go with ${refused}: ${NOT_WITH_CDP.get(refused) ?? ''}`);
    }
    // The browser loaded the build when it started: a build now would change its files under it
    options.build = false;
  }
  const unknown = options.only.filter((id) => !(id in SUPPORTED_PLATFORMS));
  if (unknown.length > 0) {
    throw new Error(`Unknown platform ${unknown.join(', ')}; one of ${Object.keys(SUPPORTED_PLATFORMS).join(', ')}`);
  }
  return options;
}

/** The field's text without the zero-width characters an editor keeps, a no-break space as a space, whitespace kept */
const withoutInvisibles = (text: string): string => text.replace(/[​-‍﻿]/g, '').replace(/ /g, ' ');

/** The field's text as the user reads it: without the zero-width characters an editor keeps, a no-break space as a space, trimmed */
export const normalizeFieldText = (text: string): string => withoutInvisibles(text).trim();

/** Whether a field holds nothing a user wrote: no text but the zero-width characters an editor keeps. Not trimmed: a draft of spaces or line breaks is still a draft */
export const isEmptyField = (text: string): boolean => withoutInvisibles(text) === '';

/**
 * The field's text, line by line as the user sees it, read in the page: a textarea's value, or a
 * rich-text editor walked in document order, every text node kept, its own and its blocks'. A
 * block (<p>, <div>, <li>…) starts and ends a line, and a <br> ends one: so an empty paragraph,
 * its lone <br> the line, is an empty line, and a <br> that ends a line already ended adds none.
 * An empty editor (<p><br></p>) reads "", three empty paragraphs "\n\n", "My draft<div><br></div>"
 * "My draft\n". Read from the DOM, not textContent, which drops the lines, nor innerText, which
 * depends on layout. Sent to the page as it is: no inner function.
 */
export const fieldTextOf = (element: Element): string => {
  if (element instanceof HTMLTextAreaElement) {
    return element.value;
  }
  const blocks = ['P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE'];
  const lines: string[] = [];
  let line = '';
  // Whether the current line holds anything yet: a block boundary ends it only then
  let open = false;
  // Each node is visited on the way in, and a block again on the way out
  const stack: { node: Node; leaving: boolean }[] = [{ node: element, leaving: false }];
  while (stack.length > 0) {
    const entry = stack.pop();
    if (!entry) {
      break;
    }
    const { node, leaving } = entry;
    const block = node !== element && blocks.includes(node.nodeName);
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue ?? '';
      if (text !== '') {
        line += text;
        open = true;
      }
    } else if (node.nodeName === 'BR') {
      lines.push(line);
      line = '';
      open = false;
    } else if (block && open) {
      lines.push(line);
      line = '';
      open = false;
    }
    if (!leaving && node.nodeType === Node.ELEMENT_NODE && node.nodeName !== 'BR') {
      if (block) {
        stack.push({ node, leaving: true });
      }
      for (let index = node.childNodes.length - 1; index >= 0; index--) {
        stack.push({ node: node.childNodes[index], leaving: false });
      }
    }
  }
  if (open) {
    lines.push(line);
  }
  return lines.join('\n');
};

export interface SlashObservation {
  selectorOpen: boolean;
  /** Null when the editor could not be found: never read as an empty field */
  fieldText: string | null;
  /** The insertion feedback's text, when it shows */
  feedback: string | null;
}

export interface IconState {
  placement: string | null;
  anchor: string | null;
  /** Where the button is on the page */
  x: number;
  y: number;
  /**
   * Where the button is from the element of the chain it was placed against (data-mpm-anchor): the
   * element held from before typing while the chain's selector still finds it in the button's
   * composer, else the first one the selector finds there now. Null when the button is not on the
   * toolbar or no such element is found
   */
  fromAnchor: { x: number; y: number } | null;
  /**
   * Which element fromAnchor is measured from: the one held from before typing, or a new one when
   * the held one no longer matches the selector (Mistral re-renders its controls). Null with fromAnchor
   */
  anchorElement: 'held' | 'new' | null;
  /**
   * The button stands in its chain's relation to that element: right before it, right after it, or
   * its first or last child. Null with fromAnchor
   */
  beside: boolean | null;
  /**
   * The button is in the composer of the field typed in, found from that field as
   * resolveIconPlacement finds it. Null when the button is not on the toolbar or that composer is not found
   */
  inComposer: boolean | null;
}

export interface Verdict {
  pass: boolean;
  detail: string;
}

/** A // case passes when the Prompt selector is open and the field holds what it held before the //, the // gone */
export function judgeSlash(observed: SlashObservation, expectedText: string): Verdict {
  const text = observed.fieldText === null ? null : normalizeFieldText(observed.fieldText);
  const feedback = observed.feedback ? `, feedback "${observed.feedback}"` : '';
  return {
    pass: observed.selectorOpen && text === expectedText,
    detail: `selector ${observed.selectorOpen ? 'open' : 'closed'}, ${text === null ? 'no field found' : `field ${JSON.stringify(text)}`}${feedback}`
  };
}

const describeIcon = (icon: IconState | null): string =>
  (icon ? `placement ${icon.placement ?? 'none'}, anchor ${icon.anchor ?? 'none'}` : 'no Prompts button');

/** What the Platform's chain finds from the editor on the page, as the extension resolves it (resolveIconPlacement) */
export interface ChainProbe {
  /** The chain's composer selector matches an ancestor of the editor */
  composerFound: boolean;
  /** One of the chain's anchors is in that composer */
  anchorFound: boolean;
}

/**
 * Whether the Anchored overlay is the designed end of the Platform's chain on this page: the chain
 * finds an anchor by an English ARIA label (ChatGPT, Mistral, Perplexity), the page says it is in
 * another language, and on the page the chain finds its composer but none of its anchors, where
 * src/config/platforms.ts lets the icon fall to the anchor on the editor. Not on a page that names
 * no language, nor where the chain still resolves (ChatGPT's send-button test id on a French page)
 * or its composer is not found: the overlay there is a regression or a chain that drifted.
 */
export function overlayIsFallback(platform: PlatformDefinition, pageLanguage: string, chain: ChainProbe): boolean {
  const readsLabels = platform.iconPlacement?.anchors.some(({ find }) => /\[aria-label\s*[*^$|~]?=/i.test(find)) ?? false;
  const otherLanguage = pageLanguage.trim() !== '' && !/^en(-|$)/i.test(pageLanguage.trim());
  return readsLabels && otherLanguage && chain.composerFound && !chain.anchorFound;
}

/**
 * The late-composer case passes when the Prompts button ends on the toolbar, or on the Anchored
 * overlay when that is the chain's designed fallback on this page (overlayIsFallback)
 *
 * @param fallbackLanguage - The page's language, given only when the overlay is the fallback there
 */
export function judgeLateToolbar(icon: IconState | null, fallbackLanguage?: string): Verdict {
  if (icon?.placement === 'overlay' && fallbackLanguage !== undefined) {
    return { pass: true, detail: `${describeIcon(icon)} (the fallback of a chain read by English labels, page language ${fallbackLanguage})` };
  }
  return { pass: icon?.placement === 'toolbar', detail: describeIcon(icon) };
}

/** How far the Prompts button may shift while the user types, in px: a subpixel re-layout is not a move */
const STEADY_TOLERANCE = 1;

const distance = (from: { x: number; y: number }, to: { x: number; y: number }): number =>
  Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));

/**
 * The typing case passes when the Prompts button keeps its placement, its anchor and its position.
 * On the toolbar, the button must stay in the composer of the field typed in, and still stand
 * against the element it stood against before typing, held across the typing, at the same distance
 * from it (a button against no element of its anchor before typing fails as such). A Platform may move its own controls as the
 * field gets text, and the button with them: Gemini and Mistral show a send button that pushes
 * their right-aligned group, the button included, 42 and 40 px left (live, 2026-11-18). So a move
 * on the page is not a fail; a button beside another element the anchor selector also finds is.
 * Mistral also turns its voice control's div into the send button's and renders a new voice div
 * between it and the Prompts button: the held element no longer matches the selector. The button
 * must then stand against the element the selector finds now, at the same distance, and the line
 * says the anchor was re-rendered. With no anchor found before or after typing, the position on
 * the page, and the line says when it was not found
 */
export function judgeSteady(before: IconState | null, after: IconState | null): Verdict {
  if (!before || !after) {
    return { pass: false, detail: `${before ? 'Prompts button gone while typing' : 'no Prompts button before typing'}` };
  }
  if (before.placement !== after.placement || before.anchor !== after.anchor) {
    return { pass: false, detail: `${describeIcon(before)} became ${describeIcon(after)}` };
  }
  const onPage = distance(before, after);
  if (after.inComposer === false) {
    return { pass: false, detail: `${describeIcon(after)}, outside the composer of the field typed in (${onPage.toFixed(1)}px on the page)` };
  }
  // Whatever is found after typing: the baseline itself is off
  if (before.fromAnchor && before.beside === false) {
    return { pass: false, detail: `${describeIcon(after)}, not beside its anchor before typing (${onPage.toFixed(1)}px on the page)` };
  }
  if (before.fromAnchor && after.fromAnchor) {
    const reRendered = after.anchorElement === 'new' ? ', its anchor re-rendered' : '';
    if (!after.beside) {
      return { pass: false, detail: `${describeIcon(after)}, no longer beside its anchor${reRendered} (${onPage.toFixed(1)}px on the page)` };
    }
    const moved = distance(before.fromAnchor, after.fromAnchor);
    return {
      pass: moved <= STEADY_TOLERANCE,
      detail: `${describeIcon(after)}, moved ${moved.toFixed(1)}px from its anchor${reRendered} (${onPage.toFixed(1)}px on the page)`
    };
  }
  // A button that kept its place on the page did not move, whatever anchor shows after typing
  const missing = before.fromAnchor ? ' after typing' : after.fromAnchor ? ' before typing' : '';
  const notFound = after.placement === 'toolbar' ? `, anchor not found${missing}, measured on the page` : '';
  return { pass: onPage <= STEADY_TOLERANCE, detail: `${describeIcon(after)}, moved ${onPage.toFixed(1)}px${notFound}` };
}

export interface CaseResult extends Verdict {
  platform: string;
  case: CaseId;
}

/** The report: one PASS or FAIL line per case, columns aligned, then the count */
export function formatReport(results: readonly CaseResult[]): string {
  const labels = new Map(CASES.map(({ id, label }) => [id, label]));
  const platformWidth = Math.max(0, ...results.map(({ platform }) => platform.length));
  const labelWidth = Math.max(0, ...CASES.map(({ label }) => label.length));
  const lines = results.map((result) =>
    `${result.pass ? 'PASS' : 'FAIL'}  ${result.platform.padEnd(platformWidth)}  ${(labels.get(result.case) ?? result.case).padEnd(labelWidth)}  ${result.detail}`);
  const failed = results.filter(({ pass }) => !pass).length;
  return [...lines, `${results.length - failed} passed, ${failed} failed`, ''].join('\n');
}

/** 0 when every case ran and passed */
export const liveCheckExitCode = (results: readonly CaseResult[]): number =>
  (results.length > 0 && results.every(({ pass }) => pass) ? 0 : 1);

// ---- In the browser ----

/**
 * The Platform whose chain places the Prompts button on the page: the one of the host the page is at,
 * as the extension reads it, and not always the one checked. `copilot` opens copilot.microsoft.com,
 * which sends a work account to copilot.cloud.microsoft, a host of `m365copilot`. The one checked at
 * a host of no Platform. Read once the button has settled, past any redirect
 */
const platformServing = (page: Page, checked: PlatformDefinition): PlatformDefinition =>
  getPlatformByHostname(new URL(page.url()).hostname) ?? checked;

/** What the page needs to find the Prompts button and the element of its chain it stands against */
const iconLookup = (platform: PlatformDefinition) => ({
  selector: ICON,
  chain: platform.iconPlacement
    ? { composer: platform.iconPlacement.composer, anchors: platform.iconPlacement.anchors.map(({ find, relation }) => ({ find, relation })) }
    : null
});

/**
 * The element of the chain the Prompts button stands against, held so that the same element is read
 * after typing: in the composer of the field typed in, as resolveIconPlacement finds it, the match
 * the button stands against, else the first. The extension places the button against the first
 * match and leaves it there: one that shows earlier in the form afterwards is not its anchor. A
 * handle to null when the button is not on the toolbar or no match is found. Sent to the page as
 * it is: no inner function
 */
const holdAnchor = (page: Page, platform: PlatformDefinition, editor: ElementHandle<HTMLElement> | null): Promise<JSHandle<Element | null>> =>
  page.evaluateHandle(({ selector, chain, editor: field }) => {
    const icon = document.querySelector(selector);
    const anchor = icon?.getAttribute('data-mpm-anchor') ?? null;
    const link = chain && icon?.getAttribute('data-mpm-placement') === 'toolbar' && anchor !== null ? chain.anchors[Number(anchor)] : undefined;
    const composer = chain && link ? (field ?? icon)?.closest(chain.composer) : null;
    if (!icon || !link || !composer) {
      return null;
    }
    const against = link.relation === 'before' ? icon.nextElementSibling : link.relation === 'after' ? icon.previousElementSibling : icon.parentElement;
    return against && composer.contains(against) && against.matches(link.find) ? against : composer.querySelector(link.find);
  }, { ...iconLookup(platform), editor });

/**
 * The Prompts button, and where it is from the element of its chain it stands against: the held
 * element while the chain's selector still finds it in the composer of the field typed in (of the
 * button, with no field given), else (or with none held) the first one the selector finds there
 * now. Sent to the page as it is: no inner function
 */
const readIcon = (page: Page, platform: PlatformDefinition, held?: JSHandle<Element | null>, editor?: ElementHandle<HTMLElement> | null): Promise<IconState | null> =>
  page.evaluate(({ selector, chain, held: heldElement, editor: field }) => {
    const icon = document.querySelector(selector);
    if (!icon) {
      return null;
    }
    const box = icon.getBoundingClientRect();
    const placement = icon.getAttribute('data-mpm-placement');
    const anchor = icon.getAttribute('data-mpm-anchor');
    const link = chain && placement === 'toolbar' && anchor !== null ? chain.anchors[Number(anchor)] : undefined;
    const composer = chain && link ? (field ?? icon).closest(chain.composer) : null;
    const kept = Boolean(link && composer && heldElement?.isConnected && composer.contains(heldElement) && heldElement.matches(link.find));
    const element = kept ? heldElement : (link ? composer?.querySelector(link.find) : null) ?? null;
    const anchorBox = element?.getBoundingClientRect();
    const relation = link?.relation;
    return {
      placement,
      anchor,
      x: box.x,
      y: box.y,
      fromAnchor: anchorBox ? { x: box.x - anchorBox.x, y: box.y - anchorBox.y } : null,
      anchorElement: element ? (kept ? 'held' as const : 'new' as const) : null,
      beside: element
        ? (relation === 'before' && icon.nextElementSibling === element)
          || (relation === 'after' && element.nextElementSibling === icon)
          || (relation === 'inside-start' && element.firstElementChild === icon)
          || (relation === 'inside-end' && element.lastElementChild === icon)
        : null,
      inComposer: composer ? composer.contains(icon) : null
    };
  }, { ...iconLookup(platform), held: held ?? null, editor: editor ?? null });

/** The editor's text, found again each time: a Platform may replace its editor. Null when there is none */
async function readField(page: Page, platform: PlatformDefinition): Promise<string | null> {
  const editor = await findEditor(page, editorSelectorsOf(platform), 1_000);
  if (!editor) {
    return null;
  }
  const text = await editor.evaluate(fieldTextOf);
  await editor.dispose();
  return text;
}

async function observeSlash(page: Page, platform: PlatformDefinition): Promise<SlashObservation> {
  const feedback = page.locator(FEEDBACK);
  return {
    selectorOpen: await page.locator(SELECTOR_DIALOG).isVisible(),
    fieldText: await readField(page, platform),
    feedback: (await feedback.isVisible()) ? (await feedback.innerText()).trim() : null
  };
}

/** How many editors clickField finds and clicks before it gives up on a Platform that keeps replacing its editor */
export const FIELD_CLICK_ATTEMPTS = 3;

/**
 * Finds the field and clicks it, found again when the Platform replaced it between the lookup and
 * the click: Gemini mounts its editor, then replaces it with a new one some 200 ms later, which a
 * lookup in between finds (seen on 2026-11-18). The click then throws as the element is detached,
 * before any key. Null when no field shows; throws the click's error once FIELD_CLICK_ATTEMPTS
 * editors were replaced, or on any other error. clickTimeout bounds each click, Playwright's own
 * timeout (30 s) when not given.
 */
async function clickField(page: Page, platform: PlatformDefinition, timeout: number, clickTimeout?: number): Promise<ElementHandle<HTMLElement> | null> {
  for (let attempt = 1; ; attempt++) {
    const editor = await findEditor(page, editorSelectorsOf(platform), timeout);
    if (!editor) {
      return null;
    }
    try {
      await editor.click(clickTimeout === undefined ? undefined : { timeout: clickTimeout });
      return editor;
    } catch (err: unknown) {
      await editor.dispose();
      if (attempt >= FIELD_CLICK_ATTEMPTS || !(err instanceof Error && err.message.includes('not attached to the DOM'))) {
        throw err;
      }
    }
  }
}

/**
 * Puts the caret in the field, once the Prompts button shows (the content script is ready). The
 * field is never emptied: a Platform may restore a saved draft, which a case would otherwise
 * delete, and it may do so after the field first shows. So the field is read last, after every
 * wait, just before the case's first key. 'no-field' when there is none, 'draft' when it holds
 * text, left as it was.
 */
async function focusEmptyField(page: Page, platform: PlatformDefinition, timeout: number): Promise<'ready' | 'no-field' | 'draft'> {
  const shown = await findEditor(page, editorSelectorsOf(platform), timeout);
  if (!shown) {
    return 'no-field';
  }
  await shown.dispose();
  await page.locator(ICON).first().waitFor({ state: 'attached', timeout });
  // Found again after the wait, and again when it was replaced before the click
  const editor = await clickField(page, platform, timeout);
  if (!editor) {
    return 'no-field';
  }
  const text = await editor.evaluate(fieldTextOf);
  await editor.dispose();
  return isEmptyField(text) ? 'ready' : 'draft';
}

/** The chain as the extension resolves it from the editor (resolveIconPlacement), read in the page */
async function probeChain(page: Page, platform: PlatformDefinition): Promise<ChainProbe> {
  const chain = platform.iconPlacement;
  const editor = chain ? await findEditor(page, editorSelectorsOf(platform), 1_000) : null;
  if (!chain || !editor) {
    return { composerFound: false, anchorFound: false };
  }
  const probe = await editor.evaluate((element, { composer, anchors }) => {
    const found = element.closest(composer);
    return { composerFound: found !== null, anchorFound: found !== null && anchors.some((find) => found.querySelector(find) !== null) };
  }, { composer: chain.composer, anchors: chain.anchors.map(({ find }) => find) });
  await editor.dispose();
  return probe;
}

/** Waits until the // case reads as it should, or the timeout; the caller judges what it reads then */
async function settleSlash(page: Page, platform: PlatformDefinition, expectedText: string, timeout: number): Promise<SlashObservation> {
  const deadline = Date.now() + timeout;
  let observed = await observeSlash(page, platform);
  while (!judgeSlash(observed, expectedText).pass && Date.now() < deadline) {
    await page.waitForTimeout(250);
    observed = await observeSlash(page, platform);
  }
  return observed;
}

/**
 * Waits for the Prompts button's settled placement: on the toolbar, or still on the Anchored
 * overlay once the timeout, longer than the extension's grace for a late toolbar
 * (IconPlacementController.TOOLBAR_GRACE_MS, 5 s), has passed. A toolbar later still (44 s was
 * seen on copilot.cloud.microsoft) shows in the report as the overlay
 */
async function settlePlacement(page: Page, timeout: number): Promise<void> {
  const wait = Math.max(timeout, IconPlacementController.TOOLBAR_GRACE_MS + 1_000);
  await page.waitForFunction((selector) => document.querySelector(selector)?.getAttribute('data-mpm-placement') === 'toolbar', ICON, { timeout: wait, polling: 250 })
    .catch(() => undefined);
}

/**
 * Whether the field holds only what the case typed: nothing, or exactly one of the texts the case
 * can leave (CaseProgress.owned). Anything else, a draft the Platform restored during the case,
 * spaces, line breaks or slashes included, is not the script's to delete.
 */
export const ownsField = (fieldText: string, owned: readonly string[]): boolean =>
  isEmptyField(fieldText) || owned.includes(withoutInvisibles(fieldText));

/** How a cleanup ended: the field emptied, not emptied (or gone), or left alone as it held text the case did not type */
export type CleanUpResult = 'emptied' | 'not emptied' | 'not ours';

/** How long the cleanup's click on the field may wait, in ms: well within an interrupted run's STOP_DEADLINE_MS */
const CLEANUP_CLICK_TIMEOUT_MS = 5_000;

/**
 * Leaves nothing behind, since a Platform may keep a draft: closes the Prompt selector, waits for
 * it to go (until then the keys reach its search box, not the field), puts the caret back in the
 * field and empties it, only when it holds nothing but what the case typed (ownsField). The field is
 * read after the click and again after Select All, just before the Backspace that deletes. Still
 * lost with no note: a draft restored in the one round trip between that last read and the
 * Backspace, and a draft that is exactly a text the case owns (a lone / during the / menu case).
 */
export async function cleanUp(page: Page, platform: PlatformDefinition, owned: readonly string[]): Promise<CleanUpResult> {
  await page.keyboard.press('Escape');
  await page.locator(SELECTOR_DIALOG).waitFor({ state: 'hidden', timeout: 2_000 }).catch(() => undefined);
  const editor = await clickField(page, platform, 2_000, CLEANUP_CLICK_TIMEOUT_MS);
  if (!editor) {
    // Removed: the keys would go nowhere, and a draft may be kept
    return 'not emptied';
  }
  if (!ownsField(await editor.evaluate(fieldTextOf), owned)) {
    await editor.dispose();
    return 'not ours';
  }
  await page.keyboard.press('ControlOrMeta+A');
  // Nothing between this read and the Backspace but its own round trip: the handle goes after
  if (!ownsField(await editor.evaluate(fieldTextOf), owned)) {
    await editor.dispose();
    return 'not ours';
  }
  await page.keyboard.press('Backspace');
  await editor.dispose();
  const left = await readField(page, platform);
  // Not trimmed: spaces or line breaks left behind are still in the field
  return left !== null && isEmptyField(left) ? 'emptied' : 'not emptied';
}

/**
 * What a case's line adds about its cleanup: a warning when the case typed into a field and that
 * field could not be emptied after (a field gone since included), or held text the case did not
 * type, left as it was; nothing when no key was typed (no field, signed out, the late-composer case)
 */
export const cleanUpNote = (typed: boolean, result: CleanUpResult): string => {
  if (!typed || result === 'emptied') {
    return '';
  }
  return result === 'not ours'
    ? '; field holds text the case did not type, left as it was: check for a draft'
    : '; field NOT emptied after, check for a draft';
};

/**
 * The cleanup note (cleanUpNote) of a case of the Platform an interrupted run cut short, naming its
 * Platform and case: the case's own line is not written, so the run's last line says it
 */
export const interruptedNote = (id: string, caseId: CaseId, note: string): string => {
  const label = CASES.find((known) => known.id === caseId)?.label ?? caseId;
  return note === '' ? '' : `; ${id}, ${label}: ${note.replace(/^; /, '')}`;
};

/** What a case did to its field, read by the cleanup even when the case throws */
export interface CaseProgress {
  /** Set once the caret is in the field, before the first key */
  typed: boolean;
  /** The texts the case can have left in the field so far (CASE_FIELDS): the only ones the cleanup may delete */
  owned: readonly string[];
  /** Set when the run is interrupted (ScriptTabs.stop): the case types no key after it */
  stopped?: boolean;
  /** The keys the case is typing now (typeKeys), which an interrupted run lets end before it cleans up */
  keys?: Promise<void>;
}

/**
 * Types a case's keys: every key a case types goes through here, so an interrupted run waits for
 * the keys under way, and none follows them. Throws, typing nothing, once the run is interrupted
 */
async function typeKeys(progress: CaseProgress, keys: () => Promise<void>): Promise<void> {
  if (progress.stopped) {
    throw new Error('interrupted: no key typed');
  }
  progress.keys = keys();
  try {
    await progress.keys;
  } finally {
    progress.keys = undefined;
  }
}

/**
 * What follows a case: the field emptied when the case typed into it and it holds only the case's
 * text, the Prompt selector only closed when nothing was typed. Returns what the case's line adds
 * (cleanUpNote): said, not hidden, since the maintainer's account may keep the draft
 */
export async function afterCase(page: Page, platform: PlatformDefinition, progress: CaseProgress): Promise<string> {
  if (!progress.typed) {
    await page.keyboard.press('Escape').catch(() => undefined);
    return '';
  }
  return cleanUpNote(true, await cleanUp(page, platform, progress.owned).catch((): CleanUpResult => 'not emptied'));
}

/** Every start of a text but the whole: what typing it leaves when cut short */
const startsOf = (text: string): string[] => Array.from({ length: text.length - 1 }, (_, end) => text.slice(0, end + 1));

/**
 * The texts each typing case can leave in its field, the extension's taking out of the // aside
 * (an empty field is always the case's): once its keys are all typed, and while typing (cut short
 * when the case throws). Copilot's / menu may take a slash, so slash-menu can leave one.
 */
export const CASE_FIELDS: Record<Exclude<CaseId, 'late-toolbar'>, { typed: readonly string[]; typing: readonly string[] }> = {
  'slash-empty': { typed: ['//'], typing: ['/'] },
  'slash-menu': { typed: ['/', '//'], typing: [] },
  'slash-inside': { typed: ['Hi there', 'Hi //there'], typing: [...startsOf('Hi there'), 'Hi /there'] },
  'icon-steady': { typed: ['Hello world'], typing: startsOf('Hello world') }
};

/** A case not run: the field holds a draft, never typed into */
const DRAFT_NOT_RUN: Verdict = { pass: false, detail: 'the field holds a draft: case not run, field left as it was' };

/**
 * Runs one case on its page. The two icon cases read the chain of the Platform the page landed on
 * (platformServing)
 *
 * @param progress - Set to typed, with the case's text, once the caret is in the field, before the
 *   first key: read by the cleanup even when the case throws
 */
export async function runCase(page: Page, platform: PlatformDefinition, id: CaseId, timeout: number, progress: CaseProgress = { typed: false, owned: [] }): Promise<Verdict> {
  if (id === 'late-toolbar') {
    await settlePlacement(page, timeout);
    const serving = platformServing(page, platform);
    const pageLanguage = await page.evaluate(() => document.documentElement.lang);
    const fallback = overlayIsFallback(serving, pageLanguage, await probeChain(page, serving));
    return judgeLateToolbar(await readIcon(page, serving), fallback ? pageLanguage : undefined);
  }
  if (id === 'icon-steady') {
    // Settled first, as the late-composer case waits for it: the case is about typing, not about
    // when a late toolbar arrives. Then a second for the toolbar's own re-renders. Before the field
    // is read, so no wait comes between that read and the first key
    await settlePlacement(page, timeout);
    await page.waitForTimeout(1_000);
  }
  const field = await focusEmptyField(page, platform, timeout);
  if (field === 'no-field') {
    return { pass: false, detail: 'no field (signed out?)' };
  }
  if (field === 'draft') {
    return DRAFT_NOT_RUN;
  }
  if (id === 'icon-steady') {
    return runSteady(page, platformServing(page, platform), progress);
  }
  const fields = CASE_FIELDS[id];
  progress.owned = [...fields.typed, ...fields.typing];
  progress.typed = true;
  // Once every key is typed, a field cut short is not the case's any more
  const allTyped = (): void => {
    progress.owned = fields.typed;
  };
  switch (id) {
    case 'slash-empty':
      await typeKeys(progress, () => page.keyboard.type('//'));
      allTyped();
      return judgeSlash(await settleSlash(page, platform, '', timeout), '');
    case 'slash-menu':
      // The first slash opens Copilot's menu, which then takes the keys typed: the second comes on its own
      await typeKeys(progress, () => page.keyboard.type('/'));
      await page.waitForTimeout(600);
      await typeKeys(progress, () => page.keyboard.type('/'));
      allTyped();
      return judgeSlash(await settleSlash(page, platform, '', timeout), '');
    case 'slash-inside':
      await typeKeys(progress, () => page.keyboard.type('Hi there'));
      // The caret before "there"
      for (let step = 0; step < 'there'.length; step++) {
        await typeKeys(progress, () => page.keyboard.press('ArrowLeft'));
      }
      await typeKeys(progress, () => page.keyboard.type('//'));
      allTyped();
      return judgeSlash(await settleSlash(page, platform, 'Hi there', timeout), 'Hi there');
  }
}

/**
 * icon-steady, once the caret is in the empty field. The element the button stands against is
 * held across the typing: a button then beside another element the anchor selector also finds has
 * moved. The composer is the field's: the one typed in while it is on the page (another editor may
 * show earlier meanwhile), else the one found again (a Platform may replace its editor)
 */
async function runSteady(page: Page, platform: PlatformDefinition, progress: CaseProgress): Promise<Verdict> {
  const editor = await findEditor(page, editorSelectorsOf(platform), 1_000);
  if (!editor) {
    return { pass: false, detail: 'no field (signed out?)' };
  }
  const held = await holdAnchor(page, platform, editor);
  let found: ElementHandle<HTMLElement> | null = null;
  try {
    const before = await readIcon(page, platform, held, editor);
    // The reads above come after the field was found empty: a draft restored meanwhile is not typed into
    if (!isEmptyField(await editor.evaluate(fieldTextOf))) {
      return DRAFT_NOT_RUN;
    }
    const { typed, typing } = CASE_FIELDS['icon-steady'];
    progress.owned = [...typed, ...typing];
    progress.typed = true;
    await typeKeys(progress, () => page.keyboard.type('Hello world', { delay: 50 }));
    // Once every key is typed, a field cut short is not the case's any more
    progress.owned = typed;
    await page.waitForTimeout(500);
    const kept = await editor.evaluate((element) => element.isConnected);
    found = kept ? null : await findEditor(page, editorSelectorsOf(platform), 1_000);
    return judgeSteady(before, await readIcon(page, platform, held, kept ? editor : found));
  } finally {
    await held.dispose();
    await editor.dispose();
    await found?.dispose();
  }
}

/**
 * Sends the page's requests to the network, past any service worker the profile holds for the
 * Platform: a worker answers a navigation before the context's routes see it, so the stand-in
 * would never load. chat.mistral.ai registers one for a signed-in user (its sw.js answers fetches),
 * and a live-check profile signed in there got Mistral's own page instead of the stand-in: no
 * field, no Prompts button (My-Prompt-Manager-h6o). Playwright's `serviceWorkers: 'block'` only
 * stops new registrations, not a worker already installed in the profile. Chromium only, as the script.
 */
export async function bypassServiceWorkers(context: BrowserContext, page: Page): Promise<void> {
  const session = await context.newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.setBypassServiceWorker', { bypass: true });
}

/**
 * Has the tab the script opened for a case (openPage) count as focused and visible, whichever tab
 * of the browser is in front, as Playwright has every tab of a browser it launches: in a browser the
 * script connected to (--cdp, connectBrowser's noDefaults), a tab the maintainer brings in front of
 * it would otherwise be hidden and draw nothing, and the case's first click would wait until it
 * times out. Only that tab: the maintainer's keep their own focus, and requireBuild's manifest tab,
 * which nothing clicks, gets none. Lasts while the tab is open
 */
export async function emulateFocus(context: BrowserContext, page: Page): Promise<void> {
  const session = await context.newCDPSession(page);
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true });
}

/** A case run in a tab of the script's own: what an interrupted run cleans up, and names when it may keep a draft */
interface RunningCase {
  page: Page;
  /** The Platform's id and the case: what an interrupted run's last line names */
  id: string;
  caseId: CaseId;
  progress: CaseProgress;
  /** afterCase, once started: by the case's own end or by an interrupted run, never both */
  cleanUp?: Promise<string>;
  /** What afterCase returned, once it has */
  note?: string;
}

/**
 * The tabs the script opens, and the cases run in them: what an interrupted run cleans up and
 * closes, in a browser the script connected to (--cdp), and the notes its last line gives. Only
 * those tabs: they are kept where the script opens them, not read from the context's page events,
 * which see every tab of the maintainer's browser
 */
export class ScriptTabs {
  /** Aborted once the run is stopping (stop, closeAll) */
  private readonly stopping = new AbortController();
  private readonly pages = new Set<Page>();
  /**
   * The tabs the browser has not given yet, each until it is in pages, or closed when it came once
   * the run was stopping (null)
   */
  private readonly opening = new Set<Promise<Page | null>>();
  /** The closes of tabs no longer in pages that the browser has not ended yet */
  private readonly closing = new Set<Promise<void>>();
  private current: RunningCase | null = null;
  /** Every case begun, in order, the one under way included: what notes reads */
  private readonly begun: RunningCase[] = [];

  /**
   * Aborted as the run starts stopping: a wait that no tab of the script's ends takes it, so that
   * it ends at once too (requireBuild's for the service worker)
   */
  get signal(): AbortSignal {
    return this.stopping.signal;
  }

  /** Opens a tab of the script's own. Refused once the run is stopping, and a tab that comes after is closed */
  async open(context: BrowserContext): Promise<Page> {
    if (this.signal.aborted) {
      throw new Error('interrupted: no tab opened');
    }
    const opening = context.newPage().then(async (page) => {
      this.pages.add(page);
      if (!this.signal.aborted) {
        return page;
      }
      await this.close(page);
      return null;
    });
    this.opening.add(opening);
    try {
      const page = await opening;
      if (!page) {
        throw new Error('interrupted: no tab opened');
      }
      return page;
    } finally {
      this.opening.delete(opening);
    }
  }

  /** Closes a tab of the script's own. Kept in closing until the browser has closed it, or refused to */
  async close(page: Page): Promise<void> {
    this.pages.delete(page);
    const closing = page.close().catch(() => undefined);
    this.closing.add(closing);
    try {
      await closing;
    } finally {
      this.closing.delete(closing);
    }
  }

  /** Records the case about to run in one of these tabs, on the Platform of this id. Refused once the run is stopping */
  begin(page: Page, id: string, caseId: CaseId, progress: CaseProgress): void {
    if (this.signal.aborted) {
      throw new Error('interrupted: case not run');
    }
    this.current = { page, id, caseId, progress };
    this.begun.push(this.current);
  }

  /**
   * Ends the case begun: afterCase once its keys under way are typed, run once whether the case
   * ended or the run was interrupted. Returns what the case's line adds (cleanUpNote)
   */
  async end(): Promise<string> {
    const running = this.current;
    if (!running) {
      return '';
    }
    running.cleanUp ??= (running.progress.keys ?? Promise.resolve()).catch(() => undefined)
      .then(() => afterCase(running.page, SUPPORTED_PLATFORMS[running.id], running.progress))
      .then((note) => {
        running.note = note;
        return note;
      });
    const note = await running.cleanUp;
    if (this.current === running) {
      this.current = null;
    }
    return note;
  }

  /**
   * Stops the run: no tab opens, no case begins and no key is typed after it. The case under way
   * ends as any case does, its field emptied when it holds only what the case typed, then every tab
   * the script opened closes. Returns what the Interrupted line adds (notes)
   *
   * @param reported - The lines of the Platforms checked whole, which the run's last lines give
   */
  async stop(reported: readonly CaseResult[] = []): Promise<string> {
    this.stopping.abort();
    if (this.current) {
      this.current.progress.stopped = true;
    }
    await this.end();
    await this.closeAll();
    return this.notes(reported);
  }

  /**
   * What the Interrupted line adds: the note (cleanUpNote) of each case begun whose line is not in
   * reported, naming its Platform and case (interruptedNote). Those are the cases of the Platform
   * the interruption cut short, whose lines are not written: the one under way, and those that ended
   * before it. A case whose cleanup has not ended, when STOP_DEADLINE_MS comes first, counts as not
   * emptied when it typed: the cleanup may not have reached its field
   */
  notes(reported: readonly CaseResult[]): string {
    const isReported = ({ id, caseId }: RunningCase): boolean => reported.some((line) => line.platform === id && line.case === caseId);
    return this.begun
      .filter((running) => !isReported(running))
      .map(({ id, caseId, progress, note }) => interruptedNote(id, caseId, note ?? cleanUpNote(progress.typed, 'not emptied')))
      .join('');
  }

  /**
   * Closes every tab the script opened, the case's included, whatever its cleanup is doing, and
   * opens none after it: the end of stop(), and what an interrupted run does when its cleanup
   * outlives STOP_DEADLINE_MS. Ends once the browser has closed them all, the closes begun before
   * included (a case's own, the stop's), and the tabs still opening once each has come and been
   * closed (open): until then, a tab may still be open
   */
  async closeAll(): Promise<void> {
    this.stopping.abort();
    const closes = [...this.pages].map((page) => this.close(page));
    await Promise.allSettled([...closes, ...this.closing, ...this.opening]);
  }
}

/**
 * Opens the Platform in a new tab: the live page, or its stand-in served on the Platform's own
 * hostname. A tab whose page fails to load is closed here, since the case never gets it: in a
 * browser the script connected to (--cdp), it would stay open after the run
 */
async function openPage(tabs: ScriptTabs, context: BrowserContext, id: string, platform: PlatformDefinition, options: LiveCheckOptions): Promise<Page> {
  let url = startUrlOf(id, platform);
  if (options.standIn) {
    // Loaded only for a self-check: the stand-ins are the e2e tests' pages
    const { routePlatform } = await import('../tests/e2e/fixtures/platform-pages');
    url = await routePlatform(context, STAND_INS[id]);
  }
  const page = await tabs.open(context);
  try {
    if (options.cdp !== null) {
      await emulateFocus(context, page);
    }
    if (options.standIn) {
      await bypassServiceWorkers(context, page);
    }
    // A Platform may ask before leaving a page with a draft
    page.on('dialog', (dialog) => { void dialog.accept(); });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    return page;
  } catch (err: unknown) {
    await tabs.close(page);
    throw err;
  }
}

/** Each case on a page of its own, freshly loaded, so a case never sees what the one before left */
export async function checkPlatform(context: BrowserContext, id: string, options: LiveCheckOptions, tabs = new ScriptTabs()): Promise<CaseResult[]> {
  const platform = SUPPORTED_PLATFORMS[id];
  const results: CaseResult[] = [];
  for (const { id: caseId } of CASES) {
    let page: Page | undefined;
    const progress: CaseProgress = { typed: false, owned: [] };
    try {
      page = await openPage(tabs, context, id, platform, options);
      tabs.begin(page, id, caseId, progress);
      results.push({ platform: id, case: caseId, ...(await runCase(page, platform, caseId, options.timeout, progress)) });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message.split('\n')[0] : String(err);
      results.push({ platform: id, case: caseId, pass: false, detail: `error: ${redactUrls(message, startUrlOf(id, platform))}` });
    } finally {
      if (page) {
        results[results.length - 1].detail += await tabs.end();
        await tabs.close(page);
      }
    }
  }
  return results;
}

/** The ID Chromium gives an extension from these bytes: the first 32 hex digits of their SHA-256, each written a to p */
export const extensionIdFrom = (bytes: Uint8Array): string =>
  [...createHash('sha256').update(bytes).digest('hex').slice(0, 32)]
    .map((digit) => String.fromCharCode('a'.charCodeAt(0) + Number.parseInt(digit, 16)))
    .join('');

/**
 * A PEM wrapper as Chromium finds it around a manifest's key (Extension::ParsePEMKeyBytes), once the
 * line breaks are out: from -----BEGIN at the start to the first KEY----- after it, then from the
 * last -----END on. The base64 between them is the key
 */
const PEM_WRAPPED = /^-----BEGIN[\s\S]*?KEY-----([\s\S]*)-----END/;

/**
 * Each run of ASCII whitespace that holds a line break: Chromium takes these out of a key that
 * begins with -----BEGIN before it looks for the wrapper (CollapseWhitespaceASCII), so a line break
 * may even split a marker
 */
const LINE_BREAKS = /[\t\n\v\f\r ]*[\n\r][\t\n\v\f\r ]*/g;

/**
 * Base64 as Chromium decodes a manifest's key (base::Base64Decode, strict): A-Z, a-z, 0-9, + and /
 * alone, padded with = to a multiple of 4, and not empty. Node's decoder skips what it cannot read
 * (a space, a base64url character, a missing =), so it gives an ID to a key Chromium refuses
 */
const STRICT_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{4}|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{2}==)$/;

/**
 * The longest key Chromium reads, in UTF-8 bytes of the key once the manifest's JSON is read, its
 * line breaks and any text after -----END included: a line break the file writes as \n counts 1.
 * Chrome for Testing 158 refuses a key one byte longer
 */
const KEY_MAX_BYTES = 102_400;

/**
 * The bytes of a manifest's key, as Chromium reads them: base64, its PEM wrapper stripped first when
 * it has one. Throws, naming the manifest, on a key Chromium refuses: it then loads no extension
 * from the folder, and requireBuild would point at --load-extension rather than at the key
 */
const keyBytesOf = (key: unknown, dist: string): Buffer => {
  const refuse = (why: string): never => {
    throw new Error(`The manifest's key in ${path.join(dist, 'manifest.json')} is one Chromium refuses: ${why}. Chromium then loads no `
      + `extension from ${dist} (Chromium's error: "Value 'key' is missing or invalid."): correct the key or remove it, then build `
      + 'again. Nothing checked.');
  };
  if (typeof key !== 'string') {
    return refuse('it is not a string');
  }
  const bytes = Buffer.byteLength(key);
  if (bytes > KEY_MAX_BYTES) {
    return refuse(`it is ${String(bytes)} bytes long, and Chromium takes ${String(KEY_MAX_BYTES)} at most`);
  }
  const base64 = key.startsWith('-----BEGIN') ? PEM_WRAPPED.exec(key.replace(LINE_BREAKS, ''))?.[1] : key;
  if (base64 === undefined) {
    return refuse('it begins with -----BEGIN, but no KEY----- follows, or no -----END follows that');
  }
  if (!STRICT_BASE64.test(base64)) {
    return refuse('its base64 is not as Chromium decodes it (A-Z, a-z, 0-9, + and / alone, padded with = to a multiple of 4, not empty: '
      + 'no space or tab, and no line break unless the key is wrapped in PEM lines)');
  }
  return Buffer.from(base64, 'base64');
};

/**
 * The ID Chromium gives the build in dist when --load-extension loads it: from the manifest's key
 * when it has one (keyBytesOf), else from the folder's path as the system resolves it, as Chromium
 * does: symbolic links resolved, and each name in its case on disk where the file system ignores
 * case (macOS), not as typed. Throws, naming the folder, when it holds no build, and naming the
 * key when Chromium refuses it
 */
export function extensionIdOf(dist: string): string {
  const manifestPath = path.join(dist, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`No build in ${dist}: run npm run build, then start the browser with it (docs/testing/live-check.md). Nothing checked.`);
  }
  const { key } = JSON.parse(readFileSync(manifestPath, 'utf8')) as { key?: unknown };
  return extensionIdFrom(key === undefined ? Buffer.from(realpathSync.native(dist)) : keyBytesOf(key, dist));
}

/** The browser the cases run in, and how the script lets go of it */
interface BrowserSession {
  context: BrowserContext;
  close: () => Promise<void>;
}

/** The build in a browser the script did not start (--cdp): what requireBuild looks for */
export interface ExpectedBuild {
  dist: string;
  /** The ID Chromium gives it (extensionIdOf) */
  id: string;
  /** The browser's debugging URL */
  url: string;
}

/**
 * Stops the run before any case, naming the build, when the browser at --cdp has not loaded it or
 * its service worker does not start within the timeout. The worker of an extension idle for 30 s is
 * stopped, and only a running one shows: when none shows, the extension's manifest opens in a tab of
 * the script's own, which wakes it (the background listens to chrome.tabs.onUpdated), and the tab
 * closes. Chromium refuses that tab when it has not loaded the extension. The wait for the worker
 * ends at once when the run stops (ScriptTabs.signal), as no tab of the script's holds it
 */
export async function requireBuild(context: BrowserContext, build: ExpectedBuild, timeout: number, tabs = new ScriptTabs()): Promise<Worker> {
  const ofBuild = (worker: Worker): boolean => worker.url().startsWith(`chrome-extension://${build.id}/`);
  const running = context.serviceWorkers().find(ofBuild);
  if (running) {
    return running;
  }
  const started = context.waitForEvent('serviceworker', { predicate: ofBuild, timeout, signal: tabs.signal }).catch(() => undefined);
  const page = await tabs.open(context);
  try {
    const opened = await page.goto(`chrome-extension://${build.id}/manifest.json`).then(() => true, () => false);
    if (!opened) {
      throw new Error(`The browser at ${build.url} has not loaded the build ${build.dist} (extension ${build.id}): start it with `
        + `--disable-extensions-except=${build.dist} --load-extension=${build.dist}, as docs/testing/live-check.md says. Nothing checked.`);
    }
    const worker = (await started) ?? context.serviceWorkers().find(ofBuild);
    if (!worker && tabs.signal.aborted) {
      throw new Error('interrupted: the service worker no longer awaited');
    }
    if (!worker) {
      throw new Error(`The browser at ${build.url} has loaded the build ${build.dist} (extension ${build.id}), but its service worker `
        + `did not start within ${String(timeout / 1000)} s: see the extension's errors on the browser's extensions page. Nothing checked.`);
    }
    return worker;
  } finally {
    await tabs.close(page);
  }
}

/**
 * How long connectOverCDP may take to get into every tab of the browser, in ms: Playwright's own
 * default, given so that the message of a connect that times out states it. Not shorter: the
 * connect sends each tab of the maintainer's browser several commands and waits for every answer,
 * and nothing measured how long a browser of many tabs on a slow machine takes
 */
export const CONNECT_TIMEOUT_MS = 30_000;

/**
 * Connects to the browser the maintainer started (--cdp) and runs in its default context: its
 * profile, signed in. Letting go only disconnects (Playwright's browser.close() on a browser it
 * connected to): the browser and every tab the script did not open stay as they were.
 * noDefaults leaves the browser's own settings to every tab: Playwright's defaults would have each
 * tab of the maintainer's read prefers-color-scheme: light and count as focused and visible, and
 * would send the whole browser's downloads to a temporary folder Playwright deletes as it
 * disconnects. The tabs the script opens for its cases count as focused and visible all the same
 * (emulateFocus, in openPage), as a case's clicks need a tab that draws. Playwright also answers at
 * once every JavaScript dialog no listener takes, in any tab (DialogManager: an alert closed, a
 * confirm() or a prompt() cancelled, a "Leave site?" accepted): a listener on the context that does
 * nothing leaves the maintainer's to the maintainer, once connectOverCDP has returned; one that
 * opens before is answered. One already open when it connects is not, as Chromium does not report
 * it, and its tab answers no command until it closes, nor does the tab of a page stuck in a script:
 * connectOverCDP then times out (CONNECT_TIMEOUT_MS), and the error says to answer the dialog or
 * close that tab, which Chromium does not name. Only a timeout once connected to the browser:
 * Playwright's call log then holds "<ws connected>". One before, at a URL that never answers, goes
 * on as Playwright gave it, its call log naming the step that hung. The script's own tabs answer
 * theirs (openPage).
 * The connect is said on out as it begins, since it may take CONNECT_TIMEOUT_MS
 */
export async function connectBrowser(
  url: string,
  browserType: Pick<BrowserType, 'connectOverCDP'> = chromium,
  out: NodeJS.WritableStream = process.stdout
): Promise<BrowserSession> {
  out.write(`Connecting to ${url}…\n`);
  const browser = await browserType.connectOverCDP(url, { timeout: CONNECT_TIMEOUT_MS, noDefaults: true }).catch((err: unknown) => {
    if (err instanceof errors.TimeoutError && err.message.includes('<ws connected>')) {
      throw new Error(`The browser at ${url} did not let the script into its tabs within ${String(CONNECT_TIMEOUT_MS / 1000)} s: `
        + 'a tab answers nothing while it has a dialog open (an alert, a confirm, a prompt, a "Leave site?") or while its page no longer '
        + 'responds. Answer the dialog in that tab, or close the tab that does not respond, then run the check again. Nothing checked.',
      { cause: err });
    }
    throw err;
  });
  const [context] = browser.contexts() as (BrowserContext | undefined)[];
  if (!context) {
    await browser.close();
    throw new Error(`The browser at ${url} has no profile open. Nothing checked.`);
  }
  context.on('dialog', () => undefined);
  return { context, close: () => browser.close() };
}

/** How long an interrupted run may take to clean up and disconnect before it exits anyway, in ms */
export const STOP_DEADLINE_MS = 15_000;

/** How long, past STOP_DEADLINE_MS, the script's tabs may take to close before the exit, in ms */
export const DEADLINE_CLOSE_MS = 2_000;

/**
 * How long the last lines written at STOP_DEADLINE_MS may wait for the reader of a full pipe
 * before the exit, in ms: process.exit drops what a pipe has not taken yet (on macOS)
 */
export const DEADLINE_WRITE_MS = 1_000;

/** The signals that end a --cdp run: Ctrl-C, a SIGTERM, and the terminal closing (SIGHUP) */
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
type StopSignal = (typeof STOP_SIGNALS)[number];

/**
 * The step of an interrupted run under way at STOP_DEADLINE_MS, which the Interrupted line names:
 * the cleanup (ScriptTabs.stop: the case under way ended, then the script's tabs closed), the run's
 * own step once the cleanup ended (one that neither the closed tabs nor ScriptTabs.signal ended),
 * or the disconnect main began after them (RunStop.disconnect)
 */
export type StopStep = 'cleanup' | 'run' | 'disconnect';

/**
 * How an interrupted run's stop ended: in time, during the connect to the browser (RunStop.connect),
 * before the script had a tab to close, or cut short at STOP_DEADLINE_MS during a step, the script's
 * tabs then closed within DEADLINE_CLOSE_MS or not
 */
export type StopEnd = 'in time' | 'connect' | { outlived: StopStep; tabsClosed: boolean };

const STOP_DEADLINE_S = String(STOP_DEADLINE_MS / 1000);

const OUTLIVED: Record<StopStep, string> = {
  cleanup: `the cleanup took more than ${STOP_DEADLINE_S} s`,
  run: `the cleanup ended, but the run did not stop within ${STOP_DEADLINE_S} s`,
  disconnect: `the disconnect took more than ${STOP_DEADLINE_S} s`
};

const TABS_CLOSED = 'the script\'s tabs are closed';

const stopEndOf = (end: StopEnd): string => {
  if (end === 'in time') {
    return TABS_CLOSED;
  }
  if (end === 'connect') {
    return 'during the connect to the browser, before the script opened a tab: a tab with a dialog open, or whose page no longer responds, '
      + 'may have held it';
  }
  const tabs = end.tabsClosed
    ? TABS_CLOSED
    : `the browser did not close the script's tabs within ${String(DEADLINE_CLOSE_MS / 1000)} s, so they may still be open`;
  return `${OUTLIVED[end.outlived]}; ${tabs}`;
};

/**
 * The last lines of an interrupted run: on stderr the Interrupted line, which ends with the notes
 * of the cases of the Platform the interruption cut short (ScriptTabs.notes), then on stdout the
 * lines of the Platforms checked whole before it
 */
function interruptedLines(results: readonly CaseResult[], note: string, end: StopEnd): { stderr: string; stdout: string } {
  const checked = results.length > 0;
  return {
    stderr: `Interrupted: ${stopEndOf(end)}${note}; ${end === 'connect' ? 'the browser\'s' : 'the other'} tabs stay open. `
      + `${checked ? 'The Platforms checked before:' : 'Nothing checked.'}\n`,
    stdout: checked ? formatReport(results) : ''
  };
}

/** A run interrupted by a signal, once one came: its case cleaned up and its tabs closed (ScriptTabs.stop) */
export interface Interruption {
  /** What the script exits with: 128 plus the signal's number */
  code: number;
  /** What the Interrupted line adds (ScriptTabs.notes), once the script's tabs are closed */
  stopped: Promise<string>;
  /**
   * Writes the run's last lines (interruptedLines) the first time it is called, by main once it has
   * disconnected or at STOP_DEADLINE_MS, and nothing after. Resolves once the streams took them
   */
  report: (note: string, end: StopEnd) => Promise<void>;
}

/** What stopOnSignals and main share: the interruption, once a signal came, and how far main has got */
export interface RunStop {
  current: Interruption | null;
  /**
   * Main's connect to the browser (connectBrowser): calls connecting and gives what it gives. A
   * signal during it ends the run at once, as no tab of the script's is open yet: the Interrupted
   * line written, the script exits, and the connection, if it was made, ends with the process. The
   * promise then never settles, so main goes no further
   */
  connect: <T>(connecting: () => Promise<T>) => Promise<T>;
  /**
   * Main's disconnect: calls close and resolves when it does. From the call on, once the cleanup
   * ended, the disconnect is the step STOP_DEADLINE_MS names (StopStep)
   */
  disconnect: (close: () => Promise<void>) => Promise<void>;
}

/** Where an interrupted run gets its signals, writes, and exits: the process's own, or a test's */
export interface SignalIo {
  signals: { on: (signal: StopSignal, listener: () => void) => unknown };
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  exit: (code: number) => void;
}

const PROCESS_IO: SignalIo = {
  signals: process,
  stdout: process.stdout,
  stderr: process.stderr,
  exit: (code) => { process.exit(code); }
};

const delay = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Writes the text, and resolves once the stream took it or failed to: never rejects */
const written = (stream: NodeJS.WritableStream, text: string): Promise<void> =>
  text === '' ? Promise.resolve() : new Promise((resolve) => { stream.write(text, () => { resolve(); }); });

/**
 * In a browser the script connected to (--cdp), Ctrl-C, a SIGTERM or the terminal closing (SIGHUP)
 * ends the run as a case ends: the case under way cleaned up, every tab the script opened closed
 * (ScriptTabs.stop), the other tabs and the browser left as they are; main then disconnects, writes
 * the run's last lines (Interruption.report) and exits 130 (143 on SIGTERM, 129 on SIGHUP).
 * - The stop starts before anything is written, and a write that fails is ignored on both streams:
 *   behind a pipe (`2>&1 | tee run.log`), the same Ctrl-C ends the reader, and the EPIPE of the
 *   next write would end the script with its tabs open. A terminal that closed fails each write too.
 * - One Ctrl-C can reach the script twice under npm run: the terminal sends it to every process
 *   of the job, and npm passes it on. So a signal during the stop is ignored. package.json
 *   runs the script with node --import tsx, not tsx's CLI: that one passes each signal on again,
 *   and SIGKILLs the script when it does not answer within 30 ms, as two signals at once make it.
 *   The terminal closing sends SIGHUP to every process of the job too: npm, which passes on only
 *   SIGINT and SIGTERM, ends at once, and the script goes on alone.
 * - STOP_DEADLINE_MS bounds the stop, for a browser that no longer answers: the script's tabs are
 *   then closed if the browser lets them within DEADLINE_CLOSE_MS, the run's last lines written,
 *   naming the step that took longer (StopStep) and the cases that may keep a draft
 *   (ScriptTabs.notes), and the script exits.
 * - During the connect (RunStop.connect), which a tab of the browser can hold CONNECT_TIMEOUT_MS,
 *   the script has no tab to close: the Interrupted line says so, and what may hold the connect,
 *   and the script exits at once, its connection to the browser, if made, ending with it. A
 *   signal after that says the script is exiting, as there is no cleanup to go on.
 * A launched Chromium needs none of it: Playwright closes it on SIGINT
 *
 * @param results - The lines of the Platforms checked whole, as main adds them: what the run's last
 *   lines give after the Interrupted line, whose notes it does not repeat
 */
export function stopOnSignals(tabs: ScriptTabs, results: readonly CaseResult[], io: SignalIo = PROCESS_IO): RunStop {
  for (const stream of [io.stdout, io.stderr]) {
    stream.on('error', () => undefined);
  }
  let connecting = false;
  // Set by a signal during the connect: the script then only writes its last lines and exits
  let leftConnect = false;
  let disconnecting = false;
  const interruption: RunStop = {
    current: null,
    connect: async <T>(connect: () => Promise<T>): Promise<T> => {
      connecting = true;
      const settled = await connect().then((value) => ({ value }), (err: unknown) => ({ err }));
      connecting = false;
      if (interruption.current) {
        // The signal's handler exits: neither the session nor the error of a connect it cut short is main's
        return new Promise<T>(() => undefined);
      }
      if ('err' in settled) {
        throw settled.err;
      }
      return settled.value;
    },
    disconnect: (close) => {
      disconnecting = true;
      return close();
    }
  };
  // The first call's writes: a later call waits for them, as the deadline does for main's under way
  let reporting: Promise<void> | null = null;
  const report = (note: string, end: StopEnd): Promise<void> => {
    if (!reporting) {
      const lines = interruptedLines(results, note, end);
      // Both started at once, the Interrupted line first: a stderr that takes nothing holds back no stdout line
      reporting = Promise.all([written(io.stderr, lines.stderr), written(io.stdout, lines.stdout)]).then(() => undefined);
    }
    return reporting;
  };
  for (const signal of STOP_SIGNALS) {
    io.signals.on(signal, () => {
      if (interruption.current) {
        io.stderr.write(leftConnect ? `${signal} again: the script is already exiting\n` : `${signal} again: the cleanup goes on\n`);
        return;
      }
      const code = 128 + constants.signals[signal];
      const stopped = tabs.stop(results);
      if (connecting) {
        leftConnect = true;
        interruption.current = { code, stopped, report };
        io.stderr.write(`\n${signal}: leaving the connect to the browser\n`);
        void (async () => {
          await Promise.race([report(await stopped, 'connect'), delay(DEADLINE_WRITE_MS)]);
          io.exit(code);
        })();
        return;
      }
      let cleanedUp = false;
      void stopped.then(() => { cleanedUp = true; });
      interruption.current = { code, stopped, report };
      setTimeout(() => {
        const outlived: StopStep = !cleanedUp ? 'cleanup' : disconnecting ? 'disconnect' : 'run';
        void (async () => {
          const tabsClosed = await Promise.race([tabs.closeAll().then(() => true), delay(DEADLINE_CLOSE_MS).then(() => false)]);
          await Promise.race([report(tabs.notes(results), { outlived, tabsClosed }), delay(DEADLINE_WRITE_MS)]);
          io.exit(code);
        })();
      }, STOP_DEADLINE_MS).unref();
      io.stderr.write(`\n${signal}: ending the case under way, then closing the script's tabs\n`);
    });
  }
  return interruption;
}

async function launchBrowser(options: LiveCheckOptions): Promise<BrowserSession> {
  mkdirSync(options.profile, { recursive: true });
  const context = await chromium.launchPersistentContext(options.profile, {
    headless: options.headless,
    // Named even when it is chromium: headless, only the full browser loads an extension, not the headless shell
    channel: options.channel,
    args: [`--disable-extensions-except=${options.dist}`, `--load-extension=${options.dist}`],
    viewport: { width: 1280, height: 900 }
  });
  return { context, close: () => context.close() };
}

async function main(): Promise<number> {
  const options = parseLiveCheckArgs(process.argv.slice(2), process.env);
  const ids = options.only.length > 0 ? options.only : Object.keys(SUPPORTED_PLATFORMS);

  if (options.build && !options.login) {
    const build = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
    if (build.status !== 0) {
      process.stderr.write('The build failed: nothing checked.\n');
      return build.status ?? 1;
    }
  }

  // Read before connecting: a folder with no build, or a key Chromium refuses, stops the run before the browser is touched
  const expected = options.cdp === null ? null : { dist: options.dist, id: extensionIdOf(options.dist), url: options.cdp };
  const tabs = new ScriptTabs();
  const results: CaseResult[] = [];
  // Before the connect, which may take CONNECT_TIMEOUT_MS: a signal during it ends the run at once
  const interruption = expected === null ? null : stopOnSignals(tabs, results);
  const session = expected === null || interruption === null
    ? await launchBrowser(options)
    : await interruption.connect(() => connectBrowser(expected.url));
  const { context } = session;
  if (options.login) {
    for (const id of ids) {
      const page = await context.newPage();
      await page.goto(startUrlOf(id, SUPPORTED_PLATFORMS[id])).catch(() => undefined);
    }
    process.stdout.write(`Sign in to each Platform in the browser, then close it. Profile: ${options.profile}\n`);
    await new Promise<void>((done) => { context.on('close', () => { done(); }); });
    return 0;
  }

  try {
    if (expected !== null) {
      await requireBuild(context, expected, options.timeout, tabs);
      process.stdout.write(`The browser at ${expected.url} runs the build ${expected.dist} (extension ${expected.id}). `
        + 'Each case opens a tab of its own and closes it; the other tabs stay open.\n');
    }
    for (const id of ids) {
      const checked = await checkPlatform(context, id, options, tabs);
      // A Platform the interruption cut short is not reported: its last lines read tabs closed under them
      if (!interruption?.current) {
        results.push(...checked);
      }
    }
  } catch (err: unknown) {
    // An error of the tabs closed by the interruption, not of the run
    if (!interruption?.current) {
      throw err;
    }
  } finally {
    await interruption?.current?.stopped;
    await (interruption ? interruption.disconnect(session.close) : session.close());
  }
  if (interruption?.current) {
    const { code, stopped, report } = interruption.current;
    await report(await stopped, 'in time');
    return code;
  }
  process.stdout.write(formatReport(results));
  return liveCheckExitCode(results);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }, (err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 2;
  });
}
