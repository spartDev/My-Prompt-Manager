import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type Duplex, PassThrough, Writable } from 'node:stream';

import { type BrowserContext, type BrowserType, type ConnectOverCDPOptions, chromium, errors, type Page, type Worker } from 'playwright';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SUPPORTED_PLATFORMS } from '../../src/config/platforms';
import {
  afterCase,
  CASE_FIELDS,
  CASES,
  type CaseResult,
  CONNECT_TIMEOUT_MS,
  checkPlatform,
  cleanUp,
  cleanUpNote,
  connectBrowser,
  DEADLINE_CLOSE_MS,
  DEADLINE_WRITE_MS,
  extensionIdFrom,
  extensionIdOf,
  FIELD_CLICK_ATTEMPTS,
  fieldTextOf,
  formatReport,
  interruptedNote,
  judgeLateToolbar,
  judgeSlash,
  judgeSteady,
  liveCheckExitCode,
  normalizeFieldText,
  overlayIsFallback,
  ownsField,
  parseLiveCheckArgs,
  requireBuild,
  runCase,
  ScriptTabs,
  STOP_DEADLINE_MS,
  stopOnSignals
} from '../live-check';

const ROOT = path.resolve(__dirname, '../..');

describe('parseLiveCheckArgs', () => {
  it('builds this checkout and checks every Platform in the signed-in Chromium profile by default', () => {
    const options = parseLiveCheckArgs([], {});

    expect(options).toMatchObject({ only: [], build: true, channel: 'chromium', headless: false, login: false, standIn: false, cdp: null });
    expect(options.dist).toBe(path.join(ROOT, 'dist'));
    expect(options.profile).toMatch(/live-check-profile$/);
  });

  it('checks another build without building, and reads the rest', () => {
    const options = parseLiveCheckArgs(
      ['--only', 'copilot,perplexity', '--dist', '/tmp/old/dist', '--headless', '--stand-in', '--timeout', '8000'],
      { LIVE_CHECK_PROFILE: '/tmp/profile' }
    );

    expect(options).toMatchObject({
      only: ['copilot', 'perplexity'],
      dist: '/tmp/old/dist',
      build: false,
      profile: '/tmp/profile',
      headless: true,
      standIn: true,
      timeout: 8000
    });
  });

  it('checks a Platform named twice in --only once, where it is first named', () => {
    expect(parseLiveCheckArgs(['--only', 'perplexity,claude, perplexity'], {}).only).toEqual(['perplexity', 'claude']);
  });

  it.each([
    [['--only', 'bard'], 'Unknown platform bard'],
    [['--dist'], '--dist needs a value'],
    [['--timeout', '0'], '--timeout takes milliseconds'],
    [['--fast'], 'Unknown option --fast']
  ])('refuses %j', (argv, message) => {
    expect(() => parseLiveCheckArgs(argv, {})).toThrow(message);
  });
});

describe('parseLiveCheckArgs --cdp', () => {
  const CDP = 'http://127.0.0.1:9222';

  it('checks in the browser at the URL, never building: it loaded the build when it started', () => {
    expect(parseLiveCheckArgs(['--cdp', CDP, '--no-build'], {})).toMatchObject({ cdp: CDP, build: false });
    expect(parseLiveCheckArgs(['--cdp', CDP], {})).toMatchObject({ cdp: CDP, build: false, dist: path.join(ROOT, 'dist') });
  });

  it('reads the build the browser loaded from --dist, and the options of the run itself', () => {
    const options = parseLiveCheckArgs(['--only', 'claude,perplexity', '--cdp', 'ws://127.0.0.1:9222/devtools/browser/abc', '--dist', '/tmp/old/dist', '--timeout', '8000'], {});

    expect(options).toMatchObject({
      cdp: 'ws://127.0.0.1:9222/devtools/browser/abc',
      only: ['claude', 'perplexity'],
      dist: '/tmp/old/dist',
      build: false,
      timeout: 8000
    });
  });

  it('takes the environment\'s profile without refusing: only an option on the command line is refused', () => {
    expect(parseLiveCheckArgs(['--cdp', CDP], { LIVE_CHECK_PROFILE: '/tmp/profile' })).toMatchObject({ cdp: CDP });
  });

  it.each([
    [['--cdp', CDP, '--headless'], '--cdp does not go with --headless: the cases run in your browser as you started it'],
    [['--headless', '--cdp', CDP], '--cdp does not go with --headless'],
    [['--cdp', CDP, '--login'], '--cdp does not go with --login: sign in to each Platform in your browser itself'],
    [['--login', '--cdp', CDP], '--cdp does not go with --login'],
    [['--cdp', CDP, '--profile', '/tmp/profile'], '--cdp does not go with --profile'],
    [['--cdp', CDP, '--channel', 'chrome'], '--cdp does not go with --channel'],
    [['--cdp', CDP, '--stand-in'], '--cdp does not go with --stand-in: its routes would answer your own tabs of the Platforms with the stand-ins'],
    [['--cdp'], '--cdp needs a value'],
    [['--cdp', '--headless'], '--cdp needs a value'],
    [['--cdp', '9222'], '--cdp takes the browser\'s debugging URL, such as http://127.0.0.1:9222']
  ])('refuses %j', (argv, message) => {
    expect(() => parseLiveCheckArgs(argv, {})).toThrow(message);
  });
});

describe('extensionIdFrom', () => {
  it('writes the first 32 hex digits of the SHA-256 a to p, as Chromium does (its id_util test: "test")', () => {
    expect(extensionIdFrom(Buffer.from('test'))).toBe('jpignaibiiemhngfjkcpokkamffknabf');
  });
});

describe('extensionIdOf', () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'live-check-dist-'));
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  const build = (manifest: Record<string, unknown>): string => {
    const dist = path.join(folder, 'dist');
    mkdirSync(dist);
    writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'My Prompt Manager', ...manifest }));
    return dist;
  };

  it('gives the ID of the folder\'s real path, the same through a symbolic link', () => {
    const dist = build({});
    const link = path.join(folder, 'link');
    symlinkSync(dist, link);

    expect(extensionIdOf(dist)).toBe(extensionIdFrom(Buffer.from(realpathSync.native(dist))));
    expect(extensionIdOf(link)).toBe(extensionIdOf(dist));
    expect(extensionIdOf(dist)).toMatch(/^[a-p]{32}$/);
  });

  // Chromium reads the folder's name in its case on disk: on macOS, --dist .../other-dist names the
  // folder Other-Dist, and the browser that loaded it gives it the ID of Other-Dist
  it('gives the ID of each name in its case on disk, not as typed, where the file system ignores case', (context) => {
    const dist = path.join(folder, 'Other-Dist');
    mkdirSync(dist);
    writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'My Prompt Manager' }));
    const typed = path.join(folder, 'other-dist');
    if (!existsSync(typed)) {
      context.skip();
    }

    expect(extensionIdOf(typed)).toBe(extensionIdOf(dist));
    expect(extensionIdOf(typed)).toBe(extensionIdFrom(Buffer.from(path.join(realpathSync.native(folder), 'Other-Dist'))));
  });

  it('gives the ID of the manifest\'s key when it has one, wherever the folder is', () => {
    const key = Buffer.from('a public key').toString('base64');

    expect(extensionIdOf(build({ key }))).toBe(extensionIdFrom(Buffer.from('a public key')));
  });

  // A throwaway RSA public key (its SubjectPublicKeyInfo, base64), made for this test, and the ID
  // Chrome for Testing 158 gave an unpacked extension whose manifest held it as its key, bare,
  // wrapped in PEM lines, those lines indented, and with a line break inside the BEGIN marker
  // alike: Chromium first takes out each run of whitespace that holds a line break, spaces and tabs
  // around it included, then strips the PEM header and footer
  const KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAygVAWKQde4W6QCPCAbjJI86whxBOFTCCWSbEJZmurlNG16Cs5ycNSD5Ou/xfN1E/IQqF8KqH'
    + '+xLsQwmxMdGg08u8s9XcVQSvZMDsOUXKxAlrH/DMS7jzCScz4yi+LS9lZn720kTWEaJ2j+RDzW8i6VzTvqs7OQFb7XmOueAcUhusgkn11lnKBe9ImOMCZZGW3OGu8xyG'
    + 'cE7VH/3QKIkFFpcT2v0cVAgqLoXcND0+GWmAr8EDyWL7j2uAymrKXDPam6dWI72cJWeeALrLZffiiQLavz1S62efzABcdqL7ad7uk6YeM9f7h7aipLrpbMEuczEkbmQn'
    + 'x0LwXAoN8++2AwIDAQAB';
  const CHROMIUM_ID = 'ifabknjaajoobcgfbgnliljhgaahjnjc';
  const LINES = KEY.match(/.{1,64}/g) ?? [];

  it.each([
    ['bare', KEY],
    ['wrapped in PEM lines', ['-----BEGIN PUBLIC KEY-----', ...LINES, '-----END PUBLIC KEY-----', ''].join('\n')],
    ['in PEM lines whose BEGIN marker a line break splits', ['-----BEGIN PUBLIC KEY', '-----', ...LINES, '-----END PUBLIC KEY-----', ''].join('\n')],
    ['in PEM lines whose BEGIN marker a space, a tab and a line break split', ['-----BEGIN PUBLIC KEY \t', '-----', ...LINES, '-----END PUBLIC KEY-----', ''].join('\n')],
    ['in PEM lines that end with spaces and tabs', ['-----BEGIN PUBLIC KEY-----  ', ...LINES.map((line) => `${line} \t`), '-----END PUBLIC KEY-----'].join('\r\n')],
    ['in PEM lines indented by two spaces', ['-----BEGIN PUBLIC KEY-----', ...LINES.map((line) => `  ${line}`), '-----END PUBLIC KEY-----', ''].join('\n')],
    ['in PEM lines indented by a tab', ['-----BEGIN PUBLIC KEY-----', ...LINES.map((line) => `\t${line}`), '-----END PUBLIC KEY-----', ''].join('\n')]
  ])('gives the ID Chromium gives a manifest\'s key %s', (_form, key) => {
    expect(extensionIdOf(build({ key }))).toBe(CHROMIUM_ID);
  });

  /** What extensionIdOf throws for the build in dist: the key's error, or 'no error' */
  const errorOf = (dist: string): string => {
    try {
      extensionIdOf(dist);
      return 'no error';
    } catch (err: unknown) {
      return err instanceof Error ? err.message : String(err);
    }
  };

  // Chromium's base64 is strict: none of these loads in Chrome for Testing 158 ("Value 'key' is
  // missing or invalid."), so the browser at --cdp would hold no build, and the run would wrongly
  // point at --load-extension
  it('stops before the browser is touched, naming the key, when Chromium refuses it: a space each side of the base64', () => {
    const dist = build({ key: `-----BEGIN PUBLIC KEY----- ${KEY} -----END PUBLIC KEY-----` });

    const message = errorOf(dist);

    expect(message).toBe(`The manifest's key in ${path.join(dist, 'manifest.json')} is one Chromium refuses: its base64 is not as Chromium `
      + 'decodes it (A-Z, a-z, 0-9, + and / alone, padded with = to a multiple of 4, not empty: no space or tab, and no line break unless '
      + `the key is wrapped in PEM lines). Chromium then loads no extension from ${dist} (Chromium's error: "Value 'key' is missing `
      + 'or invalid."): correct the key or remove it, then build again. Nothing checked.');
    expect(message).not.toContain('--load-extension');
  });

  const BASE64 = 'its base64 is not as Chromium decodes it';
  const NO_WRAPPER = 'it begins with -----BEGIN, but no KEY----- follows, or no -----END follows that';
  const NOT_A_STRING = 'it is not a string';
  /** KEY in PEM lines, this text inside its first line, after 10 characters */
  const pemWithInside = (inside: string): string =>
    ['-----BEGIN PUBLIC KEY-----', `${KEY.slice(0, 10)}${inside}${KEY.slice(10, 64)}`, ...LINES.slice(1), '-----END PUBLIC KEY-----'].join('\n');

  it.each([
    ['a space inside a line of PEM', pemWithInside(' '), BASE64],
    ['a tab inside a line of PEM', pemWithInside('\t'), BASE64],
    ['a no-break space inside a line of PEM', pemWithInside(' '), BASE64],
    ['bare, a line break at its end', `${KEY}\n`, BASE64],
    ['bare, a space before it', ` ${KEY}`, BASE64],
    ['bare, in base64url', KEY.replaceAll('+', '-').replaceAll('/', '_'), BASE64],
    ['bare, not padded to a multiple of 4', 'YQ', BASE64],
    ['bare, = before its end', 'YQ==YQ==', BASE64],
    ['empty', '', BASE64],
    ['in PEM lines around nothing', '-----BEGIN PUBLIC KEY----------END PUBLIC KEY-----', BASE64],
    ['in PEM lines whose BEGIN is lowercase', ['-----begin PUBLIC KEY-----', ...LINES, '-----END PUBLIC KEY-----'].join('\n'), BASE64],
    ['in PEM lines with no END', ['-----BEGIN PUBLIC KEY-----', ...LINES].join('\n'), NO_WRAPPER],
    ['in PEM lines whose END comes before KEY-----', '-----BEGIN -----END KEY-----', NO_WRAPPER],
    ['a number', 42, NOT_A_STRING],
    ['null', null, NOT_A_STRING]
  ])('stops, naming the key, on a key Chromium refuses: %s', (_form, key, why) => {
    const dist = build({ key });

    const message = errorOf(dist);

    expect(message).toContain(`The manifest's key in ${path.join(dist, 'manifest.json')} is one Chromium refuses: ${why}`);
    expect(message).toContain(`Chromium then loads no extension from ${dist}`);
  });

  // The limit counts the UTF-8 bytes of the key once the JSON is read, line breaks and the text
  // after -----END included: a line break the file writes as \n is 1 byte (Chrome for Testing 158
  // loaded 102400 bytes, refused 102401). build() writes each line break as \n
  const pemOfBytes = (bytes: number, after: string): string => {
    const base64 = Buffer.alloc(76_725, 7).toString('base64');
    const key = `-----BEGIN PUBLIC KEY-----${base64}-----END PUBLIC KEY-----`;
    return key + 'x'.repeat(bytes - key.length - Buffer.byteLength(after)) + after;
  };

  it.each([
    ['102400 bytes', pemOfBytes(102_400, ''), true],
    ['102400 bytes, the last a line break the file writes as \\n (2 characters there)', pemOfBytes(102_400, '\n'), true],
    ['102400 characters, one of them é: 102401 bytes', pemOfBytes(102_401, 'é'), false],
    ['102401 bytes, the last a line break', pemOfBytes(102_401, '\n'), false]
  ])('reads a key up to 102400 bytes long, as Chromium does: %s', (_form, key, read) => {
    const dist = build({ key });

    if (read) {
      expect(extensionIdOf(dist)).toBe(extensionIdFrom(Buffer.alloc(76_725, 7)));
    } else {
      expect(errorOf(dist)).toContain(`is one Chromium refuses: it is 102401 bytes long, and Chromium takes 102400 at most.`);
    }
  });

  it('names the folder when it holds no build', () => {
    expect(() => extensionIdOf(folder)).toThrow(`No build in ${folder}: run npm run build, then start the browser with it`);
  });
});

/**
 * A browser connected over CDP, with no browser: the service workers running, and those that
 * start when a tab opens a page of an extension it loaded. A page of an extension it did not load
 * is refused, as Chromium refuses it (net::ERR_BLOCKED_BY_CLIENT). A wait for a worker ends at its
 * timeout, or at once when its signal aborts, as Playwright's waitForEvent does
 */
function fakeBrowser({ running = [], loaded, wakes = [] }: { running?: string[]; loaded: string[]; wakes?: string[] }) {
  const worker = (url: string) => ({ url: () => url }) as unknown as Worker;
  const workers = running.map(worker);
  let waiting: { predicate: (worker: Worker) => boolean; resolve: (worker: Worker) => void } | undefined;
  const page = {
    goto: vi.fn((url: string) => {
      if (!loaded.some((id) => url.startsWith(`chrome-extension://${id}/`))) {
        return Promise.reject(new Error(`page.goto: net::ERR_BLOCKED_BY_CLIENT at ${url}`));
      }
      for (const woken of wakes.map(worker)) {
        workers.push(woken);
        if (waiting?.predicate(woken)) {
          waiting.resolve(woken);
        }
      }
      return Promise.resolve(null);
    }),
    close: vi.fn(() => Promise.resolve())
  };
  const context = {
    serviceWorkers: () => [...workers],
    waitForEvent: (_event: string, { predicate, timeout, signal }: { predicate: (worker: Worker) => boolean; timeout: number; signal?: AbortSignal }) =>
      new Promise<Worker>((resolve, reject) => {
        waiting = { predicate, resolve };
        const timer = setTimeout(() => { reject(new Error(`Timeout ${String(timeout)}ms exceeded while waiting for event "serviceworker"`)); }, timeout);
        const abort = () => {
          clearTimeout(timer);
          reject(new Error('The operation was aborted.'));
        };
        if (signal?.aborted) {
          abort();
        }
        signal?.addEventListener('abort', abort, { once: true });
      }),
    newPage: vi.fn(() => Promise.resolve(page))
  } as unknown as BrowserContext;
  return { context, page };
}

describe('checkPlatform', () => {
  it('closes the tab of each case whose page fails to load, so none is left in a browser it connected to', async () => {
    const pages: { close: ReturnType<typeof vi.fn> }[] = [];
    const context = {
      newPage: vi.fn(() => {
        const page = {
          on: vi.fn(),
          goto: () => Promise.reject(new Error('page.goto: net::ERR_ABORTED at https://copilot.microsoft.com/\nCall log:')),
          close: vi.fn(() => Promise.resolve())
        };
        pages.push(page);
        return Promise.resolve(page);
      }),
      newCDPSession: () => Promise.resolve({ send: () => Promise.resolve({}) })
    } as unknown as BrowserContext;

    const results = await checkPlatform(context, 'copilot', parseLiveCheckArgs(['--cdp', 'http://127.0.0.1:9222'], {}));

    expect(results.map(({ detail }) => detail)).toEqual(CASES.map(() => 'error: page.goto: net::ERR_ABORTED at https://copilot.microsoft.com/'));
    expect(pages).toHaveLength(CASES.length);
    for (const page of pages) {
      expect(page.close).toHaveBeenCalled();
    }
  });

  /**
   * A browser whose tabs fail to load, each numbered as it opens: events keeps, in order, each
   * command sent to a tab over a CDP session of its own and each load begun in it
   */
  const browserOfTabs = (events: string[]) => {
    let opened = 0;
    return {
      newPage: vi.fn(() => {
        const tab = ++opened;
        return Promise.resolve({
          tab,
          on: vi.fn(),
          goto: () => {
            events.push(`tab ${String(tab)}: load`);
            return Promise.reject(new Error('page.goto: net::ERR_ABORTED'));
          },
          close: vi.fn(() => Promise.resolve())
        });
      }),
      newCDPSession: (page: { tab: number }) => Promise.resolve({
        send: (method: string, params: object) => {
          events.push(`tab ${String(page.tab)}: ${method} ${JSON.stringify(params)}`);
          return Promise.resolve({});
        }
      })
    } as unknown as BrowserContext;
  };

  // connectBrowser's noDefaults leaves each tab its own focus: one of the maintainer's brought in
  // front would hide the case's tab, and its first click would wait until it times out
  it('has each case\'s tab count as focused and visible before it loads, in a browser it connected to', async () => {
    const events: string[] = [];

    await checkPlatform(browserOfTabs(events), 'copilot', parseLiveCheckArgs(['--cdp', 'http://127.0.0.1:9222'], {}));

    expect(events).toEqual(CASES.flatMap((_case, index) => [
      `tab ${String(index + 1)}: Emulation.setFocusEmulationEnabled {"enabled":true}`,
      `tab ${String(index + 1)}: load`
    ]));
  });

  it('leaves the focus of the tabs to Playwright in the Chromium it launches, which has every tab count as focused', async () => {
    const events: string[] = [];

    await checkPlatform(browserOfTabs(events), 'copilot', parseLiveCheckArgs(['--no-build'], {}));

    expect(events).toEqual(CASES.map((_case, index) => `tab ${String(index + 1)}: load`));
  });
});

describe('ScriptTabs: an interrupted run (--cdp)', () => {
  /**
   * A browser whose new tabs are fake pages: the first a case's page (fakePage) whose typing waits
   * until the test lets it go, the others blank. It also holds a tab of the maintainer's, which the
   * script never opened
   */
  function browserWithCase(text = '') {
    const casePage = fakePage({ editor: true, text });
    const events: string[] = [];
    let letKeysGo = (): void => undefined;
    const keysHeld = new Promise<void>((resolve) => { letKeysGo = resolve; });
    const type = casePage.page.keyboard.type.bind(casePage.page.keyboard);
    casePage.page.keyboard.type = vi.fn(async (typed: string) => {
      events.push(`typing ${typed}`);
      await keysHeld;
      await type(typed);
      events.push(`typed ${typed}`);
    });
    const caseTab = Object.assign(casePage.page, { close: vi.fn(() => Promise.resolve()) });
    const blankTab = () => ({ close: vi.fn(() => Promise.resolve()) }) as unknown as Page;
    const maintainersTab = blankTab();
    const opened: Page[] = [];
    const context = {
      pages: () => [maintainersTab, ...opened],
      newPage: vi.fn(() => {
        const page = opened.length === 0 ? caseTab : blankTab();
        opened.push(page);
        return Promise.resolve(page);
      })
    } as unknown as BrowserContext;
    return { context, casePage, caseTab, maintainersTab, opened, events, letKeysGo };
  }

  it('lets the keys under way end, empties the field of what the case typed, then closes every tab the script opened and no other', async () => {
    const { context, casePage, maintainersTab, opened, events, letKeysGo } = browserWithCase();
    const tabs = new ScriptTabs();
    const caseTab = await tabs.open(context);
    const manifestTab = await tabs.open(context);
    const progress = { typed: false, owned: [] as readonly string[] };
    tabs.begin(caseTab, 'chatgpt', 'slash-empty', progress);
    const running = runCase(caseTab, SUPPORTED_PLATFORMS.chatgpt, 'slash-empty', 10, progress).catch((err: unknown) => err);
    await vi.waitFor(() => { expect(events).toEqual(['typing //']); });

    const stopping = tabs.stop();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    // Not a key while the case's own are under way
    expect(casePage.keys).toEqual([]);
    letKeysGo();

    await expect(stopping).resolves.toBe('');
    expect(events).toEqual(['typing //', 'typed //']);
    expect(casePage.keys).toEqual(['Escape', 'ControlOrMeta+A', 'Backspace']);
    expect(casePage.field()).toBe('');
    expect(opened).toEqual([caseTab, manifestTab]);
    expect(caseTab.close).toHaveBeenCalled();
    expect(manifestTab.close).toHaveBeenCalled();
    expect(maintainersTab.close).not.toHaveBeenCalled();
    await running;
  });

  it('leaves the field as it was when it holds text the case did not type, and says so, naming the Platform and the case', async () => {
    const { context, casePage, letKeysGo } = browserWithCase('Mon brouillon');
    letKeysGo();
    const tabs = new ScriptTabs();
    const page = await tabs.open(context);
    tabs.begin(page, 'chatgpt', 'slash-empty', { typed: true, owned: CASE_FIELDS['slash-empty'].typed });

    await expect(tabs.stop()).resolves.toBe('; chatgpt, // in an empty field: field holds text the case did not type, left as it was: check for a draft');
    expect(casePage.field()).toBe('Mon brouillon');
  });

  it('names the Platform and the case whose field it could not empty: the draft is in that Platform\'s field', () => {
    expect(interruptedNote('perplexity', 'slash-inside', cleanUpNote(true, 'not emptied')))
      .toBe('; perplexity, \'Hi //there\': field NOT emptied after, check for a draft');
    expect(interruptedNote('perplexity', 'icon-steady', cleanUpNote(true, 'emptied'))).toBe('');
  });

  it('closes every tab it opened, the case\'s included, without waiting for the case\'s cleanup, and opens none after', async () => {
    const { context, caseTab, maintainersTab } = browserWithCase();
    const tabs = new ScriptTabs();
    const page = await tabs.open(context);
    const manifestTab = await tabs.open(context);
    // Keys that never end: the cleanup waits for them
    tabs.begin(page, 'chatgpt', 'slash-empty', { typed: true, owned: [], keys: new Promise<void>(() => undefined) });
    void tabs.stop();

    await tabs.closeAll();

    expect(caseTab.close).toHaveBeenCalled();
    expect(manifestTab.close).toHaveBeenCalled();
    expect(maintainersTab.close).not.toHaveBeenCalled();
    await expect(tabs.open(context)).rejects.toThrow('interrupted: no tab opened');
  });

  it('aborts its signal as the stop begins, and refuses a tab or a case from then on, while the case\'s cleanup has not ended', async () => {
    const { context } = browserWithCase();
    const tabs = new ScriptTabs();
    const page = await tabs.open(context);
    // Keys that never end: the cleanup waits for them
    tabs.begin(page, 'chatgpt', 'slash-empty', { typed: true, owned: [], keys: new Promise<void>(() => undefined) });
    let stopped = false;

    void tabs.stop().then(() => { stopped = true; });

    expect(tabs.signal.aborted).toBe(true);
    await expect(tabs.open(context)).rejects.toThrow('interrupted: no tab opened');
    expect(() => { tabs.begin(page, 'chatgpt', 'icon-steady', { typed: false, owned: [] }); }).toThrow('interrupted: case not run');
    expect(stopped).toBe(false);
  });

  it('aborts its signal at closeAll, called alone, and opens no tab after', async () => {
    const { context, caseTab } = browserWithCase();
    const tabs = new ScriptTabs();
    await tabs.open(context);

    await tabs.closeAll();

    expect(tabs.signal.aborted).toBe(true);
    expect(caseTab.close).toHaveBeenCalled();
    await expect(tabs.open(context)).rejects.toThrow('interrupted: no tab opened');
  });

  it('types no key of the case after it, and opens no tab and begins no case', async () => {
    const { context, casePage, letKeysGo } = browserWithCase();
    letKeysGo();
    const tabs = new ScriptTabs();
    const page = await tabs.open(context);
    const progress = { typed: false, owned: [] as readonly string[] };
    tabs.begin(page, 'chatgpt', 'slash-inside', progress);

    await tabs.stop();

    await expect(runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'slash-inside', 10, progress)).rejects.toThrow('interrupted: no key typed');
    expect(casePage.page.keyboard.type).not.toHaveBeenCalled();
    await expect(tabs.open(context)).rejects.toThrow('interrupted: no tab opened');
    expect(() => { tabs.begin(page, 'chatgpt', 'slash-inside', progress); }).toThrow('interrupted: case not run');
  });

  it('cleans up once when the case ends as the run is interrupted', async () => {
    const { context, casePage, letKeysGo } = browserWithCase('//');
    letKeysGo();
    const tabs = new ScriptTabs();
    const page = await tabs.open(context);
    tabs.begin(page, 'chatgpt', 'slash-empty', { typed: true, owned: CASE_FIELDS['slash-empty'].typed });

    await expect(Promise.all([tabs.end(), tabs.stop()])).resolves.toEqual(['', '']);
    expect(casePage.keys).toEqual(['Escape', 'ControlOrMeta+A', 'Backspace']);
  });

  it('closes a tab still opening when the run stops', async () => {
    let open = (_page: Page): void => undefined;
    const late = { close: vi.fn(() => Promise.resolve()) } as unknown as Page;
    const context = { newPage: () => new Promise<Page>((resolve) => { open = resolve; }) } as unknown as BrowserContext;
    const tabs = new ScriptTabs();
    const opening = tabs.open(context);

    const stopping = tabs.stop();
    open(late);

    await expect(opening).rejects.toThrow('interrupted: no tab opened');
    await stopping;
    expect(late.close).toHaveBeenCalled();
  });

  it('ends the stop only once the browser has closed a tab it gave after the stop began', async () => {
    let open = (_page: Page): void => undefined;
    let closeEnds = (): void => undefined;
    const late = { close: vi.fn(() => new Promise<void>((resolve) => { closeEnds = resolve; })) } as unknown as Page;
    const context = { newPage: () => new Promise<Page>((resolve) => { open = resolve; }) } as unknown as BrowserContext;
    const tabs = new ScriptTabs();
    const opening = tabs.open(context).catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
    let stopped = false;
    void tabs.stop().then(() => { stopped = true; });

    open(late);
    await vi.waitFor(() => { expect(late.close).toHaveBeenCalledTimes(1); });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(stopped).toBe(false);

    closeEnds();
    await vi.waitFor(() => { expect(stopped).toBe(true); });
    await expect(opening).resolves.toBe('interrupted: no tab opened');
  });
});

describe('stopOnSignals: Ctrl-C, a SIGTERM or the terminal closing during a --cdp run', () => {
  afterEach(() => { vi.useRealTimers(); });

  const writeError = (code: 'EPIPE' | 'EIO') => Object.assign(new Error(`write ${code}`), { code });
  const epipe = () => writeError('EPIPE');
  /**
   * A stream whose reader is gone, each write failing: a pipe, as `2>&1 | tee run.log` once the same
   * Ctrl-C ended tee (EPIPE), or a terminal that closed (EIO)
   */
  const brokenPipe = (onWrite: (text: string) => void = () => undefined, code: 'EPIPE' | 'EIO' = 'EPIPE') => new Writable({
    write(chunk: Buffer, _encoding, callback) {
      onWrite(chunk.toString());
      callback(writeError(code));
    }
  });

  /** A stream that keeps each write in the run's events, as `stderr: …` or `stdout: …` */
  const recorded = (name: 'stdout' | 'stderr', events: string[]) => new Writable({
    write(chunk: Buffer, _encoding, callback) {
      events.push(`${name}: ${chunk.toString()}`);
      callback();
    }
  });

  /** A Platform the run checked whole before the interruption */
  const CHECKED: CaseResult[] = [{ platform: 'claude', case: 'slash-empty', pass: true, detail: 'selector open, field ""' }];

  /**
   * The script's tab, with a case under way in it: icon-steady on Perplexity, cut short while typing
   * `Hello world`, its field holding `Hel`. Its keys end at once, or never, as in a frozen tab; the
   * tab's close says so in events (a browser that answers) or never ends
   */
  async function caseCutShort(events: string[] = [], { keysEnd = true, answers = true } = {}) {
    const casePage = fakePage({ editor: true, text: 'Hel' });
    const tab = Object.assign(casePage.page, {
      close: vi.fn(() => {
        events.push('tab closed');
        return answers ? Promise.resolve() : new Promise<void>(() => undefined);
      })
    });
    const tabs = new ScriptTabs();
    const page = await tabs.open({ newPage: () => Promise.resolve(tab) } as unknown as BrowserContext);
    const { typed, typing } = CASE_FIELDS['icon-steady'];
    const progress = { typed: true, owned: [...typed, ...typing], keys: keysEnd ? Promise.resolve() : new Promise<void>(() => undefined) };
    tabs.begin(page, 'perplexity', 'icon-steady', progress);
    return { tabs, tab, field: casePage.field };
  }

  const FROZEN_NOTE = '; perplexity, icon not moving while typing: field NOT emptied after, check for a draft';

  /** The script's tabs: one it opened, whose close says so in events (a browser that answers) or never ends */
  async function scriptTabs(events: string[] = [], { answers = true } = {}) {
    const tab = {
      close: vi.fn(() => {
        events.push('tab closed');
        return answers ? Promise.resolve() : new Promise<void>(() => undefined);
      })
    } as unknown as Page;
    const tabs = new ScriptTabs();
    const page = await tabs.open({ newPage: () => Promise.resolve(tab) } as unknown as BrowserContext);
    return { tabs, tab, page };
  }

  /** Options of a --cdp run whose cases wait 10 ms at most */
  const CDP_RUN = parseLiveCheckArgs(['--cdp', 'http://127.0.0.1:9222', '--timeout', '10'], {});

  /** The tab of 'Hi //there' among the tabs of a Platform's pass: the third case */
  const HI_THERE_TAB = 3;

  /**
   * A browser whose tabs fail to load, but those numbered in hiThereTabs (the first pass's
   * HI_THERE_TAB by default): Perplexity's 'Hi //there', each in a page of its own. There the extension opens the
   * Prompt selector on the // and takes it out, so the case passes with the field reading
   * `Hi there`, and the Backspace of the case's cleanup leaves a line break, as an editor may: the
   * cleanup ends 'not emptied'. onTab is called as the browser opens each tab, numbered from 1, and
   * as it closes one. fields reads the field of each 'Hi //there' page, in the order they opened
   */
  function browserLeavingDraft(onTab: (event: 'open' | 'close', tab: number) => void = () => undefined, hiThereTabs: readonly number[] = [HI_THERE_TAB]) {
    const fields: (() => string)[] = [];
    const hiTherePage = () => {
      const hiThere = fakePage({ editor: true, backspaceLeaves: '\n' });
      let selectorOpen = false;
      const type = hiThere.page.keyboard.type.bind(hiThere.page.keyboard);
      hiThere.page.keyboard.type = vi.fn((typed: string) => {
        selectorOpen ||= typed === '//';
        return selectorOpen ? Promise.resolve() : type(typed);
      });
      const locator = hiThere.page.locator.bind(hiThere.page);
      hiThere.page.locator = ((selector: string) => Object.assign(locator(selector), {
        isVisible: () => Promise.resolve(selectorOpen && selector.endsWith('[role="dialog"]'))
      })) as Page['locator'];
      fields.push(hiThere.field);
      return Object.assign(hiThere.page, { goto: () => Promise.resolve(null) });
    };
    const tab = (number: number, page: object) => Object.assign(page, {
      on: vi.fn(),
      close: vi.fn(() => {
        onTab('close', number);
        return Promise.resolve();
      })
    });
    let opened = 0;
    const context = {
      newPage: vi.fn(() => {
        opened++;
        onTab('open', opened);
        return Promise.resolve(tab(opened, hiThereTabs.includes(opened)
          ? hiTherePage()
          : { goto: () => Promise.reject(new Error('page.goto: net::ERR_ABORTED')) }));
      }),
      newCDPSession: () => Promise.resolve({ send: () => Promise.resolve({}) })
    } as unknown as BrowserContext;
    return { context, fields };
  }

  const HI_THERE_NOTE = '; perplexity, \'Hi //there\': field NOT emptied after, check for a draft';

  it.each([
    ['as the tab of \'Hi //there\' closes', 'close', 3],
    ['as the next case\'s tab opens', 'open', 4]
  ] as const)('names in the Interrupted line a case of the Platform cut short whose field may keep a draft, the signal coming between two cases %s', async (_when, event, at) => {
    const events: string[] = [];
    const signals = new EventEmitter();
    const tabs = new ScriptTabs();
    const interruption = stopOnSignals(tabs, CHECKED, { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit: vi.fn() });
    const { context, fields } = browserLeavingDraft((tabEvent, tab) => {
      if (tabEvent === event && tab === at) {
        signals.emit('SIGINT');
      }
    });

    const checked = await checkPlatform(context, 'perplexity', CDP_RUN, tabs);
    // As main: the Platform cut short is not reported, its lines dropped
    const { stopped, report } = interruption.current ?? expect.unreachable('no interruption');
    await report(await stopped, 'in time');

    expect(checked[2]).toMatchObject({ case: 'slash-inside', pass: true, detail: `selector open, field "Hi there"${cleanUpNote(true, 'not emptied')}` });
    expect(fields.map((field) => field())).toEqual(['\n']);
    expect(events.slice(1)).toEqual([
      `stderr: Interrupted: the script's tabs are closed${HI_THERE_NOTE}; the other tabs stay open. The Platforms checked before:\n`,
      `stdout: ${formatReport(CHECKED)}`
    ]);
  });

  it('names at the deadline a case of the Platform cut short whose field may keep a draft, and that the disconnect outlived the cleanup', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const signals = new EventEmitter();
    const tabs = new ScriptTabs();
    const exit = vi.fn();
    const interruption = stopOnSignals(tabs, CHECKED, { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit });
    const { context } = browserLeavingDraft((tabEvent, tab) => {
      if (tabEvent === 'close' && tab === 3) {
        signals.emit('SIGTERM');
      }
    });

    await checkPlatform(context, 'perplexity', CDP_RUN, tabs);
    // As main once the cleanup ended: a disconnect that never ends
    await interruption.current?.stopped;
    void interruption.disconnect(() => new Promise<void>(() => undefined));
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS);
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(143); });

    expect(events.slice(1)).toEqual([
      `stderr: Interrupted: the disconnect took more than 15 s; the script's tabs are closed${HI_THERE_NOTE}; the other tabs stay open. The Platforms checked before:\n`,
      `stdout: ${formatReport(CHECKED)}`
    ]);
  });

  it('does not repeat in the Interrupted line the note of a Platform checked whole: its own line says it', async () => {
    const events: string[] = [];
    const signals = new EventEmitter();
    const tabs = new ScriptTabs();
    const results: CaseResult[] = [];
    const interruption = stopOnSignals(tabs, results, { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit: vi.fn() });
    // Perplexity's five tabs, then Claude's first, as the signal comes
    const { context } = browserLeavingDraft((tabEvent, tab) => {
      if (tabEvent === 'open' && tab === CASES.length + 1) {
        signals.emit('SIGINT');
      }
    });

    // As main: each Platform checked whole is reported
    for (const id of ['perplexity', 'claude']) {
      const checked = await checkPlatform(context, id, CDP_RUN, tabs);
      if (!interruption.current) {
        results.push(...checked);
      }
    }
    const { stopped, report } = interruption.current ?? expect.unreachable('no interruption');
    await report(await stopped, 'in time');

    expect(results.map(({ platform }) => platform)).toEqual(CASES.map(() => 'perplexity'));
    expect(results[2].detail).toContain(cleanUpNote(true, 'not emptied'));
    expect(events.slice(1)).toEqual([
      'stderr: Interrupted: the script\'s tabs are closed; the other tabs stay open. The Platforms checked before:\n',
      `stdout: ${formatReport(results)}`
    ]);
  });

  it.each([
    ['as its \'Hi //there\' tab closes', HI_THERE_TAB],
    ['as its last tab closes', CASES.length]
  ] as const)('names once each draft the run left when --only names Perplexity twice, the signal coming in the last pass %s', async (_when, tabOfPass) => {
    const events: string[] = [];
    const signals = new EventEmitter();
    const tabs = new ScriptTabs();
    const results: CaseResult[] = [];
    const interruption = stopOnSignals(tabs, results, { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit: vi.fn() });
    const options = parseLiveCheckArgs(['--cdp', 'http://127.0.0.1:9222', '--only', 'perplexity,perplexity', '--timeout', '10'], {});
    const tabsBeforeLastPass = (options.only.length - 1) * CASES.length;
    const { context, fields } = browserLeavingDraft((tabEvent, tab) => {
      if (tabEvent === 'close' && tab === tabsBeforeLastPass + tabOfPass) {
        signals.emit('SIGINT');
      }
    }, options.only.map((_id, pass) => pass * CASES.length + HI_THERE_TAB));

    // As main: a pass over each Platform --only names, each checked whole reported
    for (const id of options.only) {
      const checked = await checkPlatform(context, id, options, tabs);
      if (!interruption.current) {
        results.push(...checked);
      }
    }
    const { stopped, report } = interruption.current ?? expect.unreachable('no interruption');
    await report(await stopped, 'in time');

    // Each field left holding a draft is named once: in its case's line, or in the Interrupted line
    const drafts = fields.filter((field) => field() !== '').length;
    const named = events.join('').split('field NOT emptied after, check for a draft').length - 1;
    expect(drafts).toBeGreaterThan(0);
    expect(named).toBe(drafts);
  });

  it('starts the stop before it writes, and closes the script\'s tabs when stdout and stderr are pipes whose reader is gone', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const { tabs, tab } = await scriptTabs(events);
    const stop = tabs.stop.bind(tabs);
    vi.spyOn(tabs, 'stop').mockImplementation(() => {
      events.push('stop');
      return stop();
    });
    const signals = new EventEmitter();
    const stdout = brokenPipe();
    const stderr = brokenPipe((text) => { events.push(`write ${text.trim().split(':')[0]}`); });
    const stderrClosed = new Promise((resolve) => { stderr.on('close', resolve); });
    const exit = vi.fn();
    const interruption = stopOnSignals(tabs, [], { signals, stdout, stderr, exit });

    // The terminal's Ctrl-C, then npm's
    signals.emit('SIGINT');
    signals.emit('SIGINT');
    await expect(interruption.current?.stopped).resolves.toBe('');
    // The write's EPIPE comes on a later tick, then the stream closes: an error nobody handled would end the script first
    await stderrClosed;

    expect(events.slice(0, 2)).toEqual(['stop', 'write SIGINT']);
    expect(events).toContain('tab closed');
    expect(tabs.stop).toHaveBeenCalledTimes(1);
    expect(tab.close).toHaveBeenCalledTimes(1);
    // What main writes next fails the same way, on either stream: not the script's end either
    expect(() => stdout.emit('error', epipe())).not.toThrow();
    expect(() => stderr.emit('error', epipe())).not.toThrow();
    expect(exit).not.toHaveBeenCalled();
  });

  it('ends the run on SIGHUP, as when the terminal closes: the field emptied, the tab closed, exit 129, the writes to the gone terminal ignored', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const { tabs, tab, field } = await caseCutShort(events);
    const signals = new EventEmitter();
    const stdout = brokenPipe(() => undefined, 'EIO');
    const stderr = brokenPipe((text) => { events.push(`write ${text.trim().split(':')[0]}`); }, 'EIO');
    const stderrClosed = new Promise((resolve) => { stderr.on('close', resolve); });
    const exit = vi.fn();
    const interruption = stopOnSignals(tabs, [], { signals, stdout, stderr, exit });

    signals.emit('SIGHUP');
    expect(interruption.current?.code).toBe(129);
    await expect(interruption.current?.stopped).resolves.toBe('');
    await stderrClosed;

    expect(events).toEqual(['write SIGHUP', 'tab closed']);
    expect(field()).toBe('');
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(() => stdout.emit('error', writeError('EIO'))).not.toThrow();
    expect(exit).not.toHaveBeenCalled();
  });

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129]
  ] as const)('closes the script\'s tabs at the deadline when the cleanup does not end, then exits on %s with %i', async (signal, code) => {
    vi.useFakeTimers();
    const { tabs, tab } = await caseCutShort([], { keysEnd: false });
    const signals = new EventEmitter();
    const exit = vi.fn();
    stopOnSignals(tabs, [], { signals, stdout: new PassThrough(), stderr: new PassThrough(), exit });

    signals.emit(signal);
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS - 1);
    expect(tab.close).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(tab.close).toHaveBeenCalled();
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(code); });
  });

  it('writes at the deadline, before it exits, the Interrupted line with the case\'s note, then the lines of the Platforms checked whole', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    // A frozen tab: the keys under way never end, and the cleanup waits for them
    const { tabs, field } = await caseCutShort(events, { keysEnd: false });
    const signals = new EventEmitter();
    const exit = vi.fn((code: number) => { events.push(`exit ${String(code)}`); });
    stopOnSignals(tabs, CHECKED, { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit });

    signals.emit('SIGINT');
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS);
    await vi.waitFor(() => { expect(exit).toHaveBeenCalled(); });

    expect(events).toEqual([
      'stderr: \nSIGINT: ending the case under way, then closing the script\'s tabs\n',
      'tab closed',
      `stderr: Interrupted: the cleanup took more than 15 s; the script's tabs are closed${FROZEN_NOTE}; the other tabs stay open. The Platforms checked before:\n`,
      `stdout: ${formatReport(CHECKED)}`,
      'exit 130'
    ]);
    expect(field()).toBe('Hel');
  });

  it('says at the deadline that the script\'s tabs may still be open when the browser did not close them within DEADLINE_CLOSE_MS, and exits', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const { tabs, tab } = await caseCutShort([], { keysEnd: false, answers: false });
    const signals = new EventEmitter();
    const exit = vi.fn();
    stopOnSignals(tabs, [], { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit });

    signals.emit('SIGINT');
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS + DEADLINE_CLOSE_MS - 1);
    expect(tab.close).toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(130); });
    expect(events.slice(1)).toEqual([
      'stderr: Interrupted: the cleanup took more than 15 s; the browser did not close the script\'s tabs within 2 s, so they may still be open'
        + `${FROZEN_NOTE}; the other tabs stay open. Nothing checked.\n`
    ]);
  });

  it('says at the deadline what the case\'s own cleanup found once it ended (a field emptied: no note), and that the disconnect is what outlived it', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const { tabs } = await caseCutShort();
    const signals = new EventEmitter();
    const exit = vi.fn();
    const interruption = stopOnSignals(tabs, CHECKED, { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit });

    signals.emit('SIGTERM');
    // The field emptied and the tab closed: main then begins a disconnect that never ends
    await expect(interruption.current?.stopped).resolves.toBe('');
    const close = vi.fn(() => new Promise<void>(() => undefined));
    void interruption.disconnect(close);
    expect(close).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS);
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(143); });

    expect(events.slice(1)).toEqual([
      'stderr: Interrupted: the disconnect took more than 15 s; the script\'s tabs are closed; the other tabs stay open. The Platforms checked before:\n',
      `stdout: ${formatReport(CHECKED)}`
    ]);
  });

  it('says at the deadline that the run did not stop when the cleanup ended and main has not begun to disconnect', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    // No case under way: main waits on a step that neither the closed tabs nor the stop's signal end
    const { tabs, tab } = await scriptTabs(events);
    const signals = new EventEmitter();
    const exit = vi.fn();
    const interruption = stopOnSignals(tabs, [], { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit });

    signals.emit('SIGINT');
    await expect(interruption.current?.stopped).resolves.toBe('');
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS);
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(130); });

    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(events.slice(2)).toEqual([
      'stderr: Interrupted: the cleanup ended, but the run did not stop within 15 s; the script\'s tabs are closed; the other tabs stay open. Nothing checked.\n'
    ]);
  });

  it('writes the run\'s last lines once: none at the deadline when main has written them', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const { tabs } = await caseCutShort();
    const signals = new EventEmitter();
    const exit = vi.fn();
    const interruption = stopOnSignals(tabs, CHECKED, { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit });

    signals.emit('SIGINT');
    const { stopped, report } = interruption.current ?? expect.unreachable('no interruption');
    // As main does once it has disconnected
    await report(await stopped, 'in time');
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS);
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(130); });

    expect(events.slice(1)).toEqual([
      'stderr: Interrupted: the script\'s tabs are closed; the other tabs stay open. The Platforms checked before:\n',
      `stdout: ${formatReport(CHECKED)}`
    ]);
  });

  it('exits DEADLINE_WRITE_MS after it wrote its last lines at the deadline, when the reader of a full pipe does not take them', async () => {
    vi.useFakeTimers();
    const { tabs } = await caseCutShort([], { keysEnd: false });
    const signals = new EventEmitter();
    // Each write waits for a reader that never reads
    const stalled = () => new Writable({ write: () => undefined });
    const exit = vi.fn();
    stopOnSignals(tabs, CHECKED, { signals, stdout: stalled(), stderr: stalled(), exit });

    signals.emit('SIGINT');
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS + DEADLINE_WRITE_MS - 1);
    expect(exit).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(exit).toHaveBeenCalledWith(130);
  });

  it.each([
    ['the stop\'s own', false],
    ['the case\'s own, begun once the case ended', true]
  ] as const)('says at the deadline that the script\'s tabs may still be open while the close of a tab has not ended: %s', async (_origin, closedByCase) => {
    vi.useFakeTimers();
    const events: string[] = [];
    // The keys end and the field is emptied, but the browser never closes the tab
    const { tabs, tab } = await caseCutShort([], { answers: false });
    if (closedByCase) {
      // As checkPlatform ends a case: its cleanup, then its tab's close
      await tabs.end();
      void tabs.close(tab);
    }
    const signals = new EventEmitter();
    const exit = vi.fn();
    stopOnSignals(tabs, [], { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit });

    signals.emit('SIGINT');
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS + DEADLINE_CLOSE_MS);
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(130); });

    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(events.slice(1)).toEqual([
      'stderr: Interrupted: the cleanup took more than 15 s; the browser did not close the script\'s tabs within 2 s, so they may still be open; '
        + 'the other tabs stay open. Nothing checked.\n'
    ]);
  });

  it('writes the lines of the Platforms checked whole to stdout at the deadline while stderr takes nothing, the Interrupted line first', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const { tabs } = await caseCutShort([], { keysEnd: false });
    const signals = new EventEmitter();
    // A stderr whose reader never reads: each write is kept, and none ends
    const stderr = { on: () => stderr, write: (text: string) => { events.push(`stderr: ${text}`); return false; } } as unknown as NodeJS.WritableStream;
    const exit = vi.fn((code: number) => { events.push(`exit ${String(code)}`); });
    stopOnSignals(tabs, CHECKED, { signals, stdout: recorded('stdout', events), stderr, exit });

    signals.emit('SIGINT');
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS + DEADLINE_WRITE_MS);
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(130); });

    expect(events.slice(1)).toEqual([
      `stderr: Interrupted: the cleanup took more than 15 s; the script's tabs are closed${FROZEN_NOTE}; the other tabs stay open. The Platforms checked before:\n`,
      `stdout: ${formatReport(CHECKED)}`,
      'exit 130'
    ]);
  });

  it('waits at the deadline, DEADLINE_CLOSE_MS at most, for a tab still opening: says it may still be open, and closes it once it opens', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    let answer = (_page: Page): void => undefined;
    const late = { close: vi.fn(() => Promise.resolve()) } as unknown as Page;
    // A browser that gives the new tab only after the deadline
    const context = { newPage: () => new Promise<Page>((resolve) => { answer = resolve; }) } as unknown as BrowserContext;
    const tabs = new ScriptTabs();
    const opened = tabs.open(context).then(() => 'opened', (err: unknown) => (err instanceof Error ? err.message : String(err)));
    const signals = new EventEmitter();
    const exit = vi.fn();
    stopOnSignals(tabs, [], { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit });

    signals.emit('SIGINT');
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS + DEADLINE_CLOSE_MS - 1);
    expect(exit).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(130); });
    expect(events.slice(1)).toEqual([
      'stderr: Interrupted: the cleanup took more than 15 s; the browser did not close the script\'s tabs within 2 s, so they may still be open; '
        + 'the other tabs stay open. Nothing checked.\n'
    ]);

    // The tab comes at last: closed, never given to a case
    answer(late);
    await expect(opened).resolves.toBe('interrupted: no tab opened');
    expect(late.close).toHaveBeenCalledTimes(1);
  });

  it('says at the deadline that the script\'s tabs may still be open when a tab given after it is closed, but the browser never ends that close', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    let answer = (_page: Page): void => undefined;
    const late = { close: vi.fn(() => new Promise<void>(() => undefined)) } as unknown as Page;
    const context = { newPage: () => new Promise<Page>((resolve) => { answer = resolve; }) } as unknown as BrowserContext;
    const tabs = new ScriptTabs();
    // Never settles: the tab's close never ends
    void tabs.open(context).catch(() => undefined);
    const signals = new EventEmitter();
    const exit = vi.fn();
    stopOnSignals(tabs, [], { signals, stdout: recorded('stdout', events), stderr: recorded('stderr', events), exit });

    signals.emit('SIGINT');
    // The browser gives the tab within DEADLINE_CLOSE_MS: the script closes it, and the close never ends
    await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS + 500);
    answer(late);
    await vi.advanceTimersByTimeAsync(DEADLINE_CLOSE_MS);
    await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(130); });

    expect(late.close).toHaveBeenCalledTimes(1);
    expect(events.slice(1)).toEqual([
      'stderr: Interrupted: the cleanup took more than 15 s; the browser did not close the script\'s tabs within 2 s, so they may still be open; '
        + 'the other tabs stay open. Nothing checked.\n'
    ]);
  });

  describe('during the connect, before the script has a tab', () => {
    const CDP = 'http://127.0.0.1:9222';
    /** The Interrupted line of a run stopped during the connect: it names what may have held it */
    const CONNECT_INTERRUPTED = 'Interrupted: during the connect to the browser, before the script opened a tab: a tab with a dialog open, or '
      + 'whose page no longer responds, may have held it; the browser\'s tabs stay open. Nothing checked.\n';
    /** A browser connectOverCDP gives: its default context, and its close (the disconnect) */
    const connectedBrowser = () => {
      const browser = {
        contexts: () => [{ on: vi.fn() }],
        close: vi.fn(() => Promise.resolve())
      };
      return browser;
    };
    const asBrowserType = (connectOverCDP: () => Promise<unknown>) => ({ connectOverCDP }) as unknown as Pick<BrowserType, 'connectOverCDP'>;

    // A dialog open in a tab, or a page that no longer responds, holds the connect CONNECT_TIMEOUT_MS
    it('ends the run at once on Ctrl-C while a tab holds the connect: the Interrupted line names the connect, exit 130', async () => {
      const events: string[] = [];
      const signals = new EventEmitter();
      const exit = vi.fn();
      const stdout = recorded('stdout', events);
      const run = stopOnSignals(new ScriptTabs(), [], { signals, stdout, stderr: recorded('stderr', events), exit });
      const held = new Promise<never>(() => undefined);
      let settled = false;

      void run.connect(() => connectBrowser(CDP, asBrowserType(() => held), stdout)).finally(() => { settled = true; });
      signals.emit('SIGINT');
      await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(130); });

      expect(events).toEqual([
        `stdout: Connecting to ${CDP}…\n`,
        'stderr: \nSIGINT: leaving the connect to the browser\n',
        `stderr: ${CONNECT_INTERRUPTED}`
      ]);
      expect(exit).toHaveBeenCalledTimes(1);
      expect(settled).toBe(false);
    });

    it('does not give main the browser or the error of a connect that ends after the signal: the script exits', async () => {
      const signals = new EventEmitter();
      const exit = vi.fn();
      const run = stopOnSignals(new ScriptTabs(), [], { signals, stdout: new PassThrough(), stderr: new PassThrough(), exit });
      const connects: ((browser: unknown) => void)[] = [];
      const fails: ((err: Error) => void)[] = [];
      const outcomes: string[] = [];

      void run.connect(() => connectBrowser(CDP, asBrowserType(() => new Promise((resolve) => { connects.push(resolve); })), new PassThrough()))
        .then(() => outcomes.push('session'), () => outcomes.push('error'));
      void run.connect(() => connectBrowser(CDP, asBrowserType(() => new Promise((_resolve, reject) => { fails.push(reject); })), new PassThrough()))
        .then(() => outcomes.push('session'), () => outcomes.push('error'));
      signals.emit('SIGTERM');
      connects[0](connectedBrowser());
      fails[0](new errors.TimeoutError('browserType.connectOverCDP: Timeout 30000ms exceeded.'));
      await vi.waitFor(() => { expect(exit).toHaveBeenCalledWith(143); });
      await new Promise((resolve) => { setTimeout(resolve, 10); });

      expect(outcomes).toEqual([]);
    });

    it('gives main the browser of a connect that ended before any signal, and a later signal ends the run as it does once connected', async () => {
      const events: string[] = [];
      const signals = new EventEmitter();
      const exit = vi.fn();
      const { tabs } = await scriptTabs(events);
      const run = stopOnSignals(tabs, [], { signals, stdout: new PassThrough(), stderr: recorded('stderr', events), exit });
      const browser = connectedBrowser();

      const session = await run.connect(() => connectBrowser(CDP, asBrowserType(() => Promise.resolve(browser)), new PassThrough()));
      signals.emit('SIGINT');
      signals.emit('SIGINT');
      const { stopped, report } = run.current ?? expect.unreachable('no interruption');
      await run.disconnect(session.close);
      await report(await stopped, 'in time');

      expect(browser.close).toHaveBeenCalled();
      expect(events).toEqual([
        'stderr: \nSIGINT: ending the case under way, then closing the script\'s tabs\n',
        'stderr: SIGINT again: the cleanup goes on\n',
        'tab closed',
        'stderr: Interrupted: the script\'s tabs are closed; the other tabs stay open. Nothing checked.\n'
      ]);
      expect(exit).not.toHaveBeenCalled();
    });

    // Under npm run one Ctrl-C can come twice, and behind `tee -i` stderr may take each line slowly
    it('says on a second Ctrl-C during the connect that the script is exiting, as it has no cleanup to go on', async () => {
      const events: string[] = [];
      const signals = new EventEmitter();
      const exit = vi.fn();
      const slowStderr = new Writable({
        write(chunk: Buffer, _encoding, callback) {
          events.push(`stderr: ${chunk.toString()}`);
          setTimeout(callback, 200);
        }
      });
      const run = stopOnSignals(new ScriptTabs(), [], { signals, stdout: new PassThrough(), stderr: slowStderr, exit });

      void run.connect(() => new Promise<never>(() => undefined));
      signals.emit('SIGINT');
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      signals.emit('SIGINT');
      // stderr takes each line 200 ms, so the third lands at about 405 ms: the test takes 436-642 ms at load 26-57
      await vi.waitFor(() => { expect(events).toHaveLength(3); }, { timeout: 2_000 });

      expect(events).toEqual([
        'stderr: \nSIGINT: leaving the connect to the browser\n',
        `stderr: ${CONNECT_INTERRUPTED}`,
        'stderr: SIGINT again: the script is already exiting\n'
      ]);
      expect(exit).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(130);
    });

    it('passes on the error of a connect that failed before any signal', async () => {
      const run = stopOnSignals(new ScriptTabs(), [], { signals: new EventEmitter(), stdout: new PassThrough(), stderr: new PassThrough(), exit: vi.fn() });
      const refused = new Error('browserType.connectOverCDP: connect ECONNREFUSED 127.0.0.1:9222');

      await expect(run.connect(() => connectBrowser(CDP, asBrowserType(() => Promise.reject(refused)), new PassThrough()))).rejects.toBe(refused);
    });
  });
});

describe('requireBuild', () => {
  const ID = 'aiiidacdpkppkbjapekobmhpkbnoghmi';
  const OTHER = 'abcdefghijklmnopabcdefghijklmnop';
  const BUILD = { dist: '/checkout/dist', id: ID, url: 'http://127.0.0.1:9222' };

  it('takes the service worker of the build that runs, opening no tab', async () => {
    const { context } = fakeBrowser({ running: [`chrome-extension://${OTHER}/background.js`, `chrome-extension://${ID}/service-worker-loader.js`], loaded: [OTHER, ID] });

    const worker = await requireBuild(context, BUILD, 10);

    expect(worker.url()).toBe(`chrome-extension://${ID}/service-worker-loader.js`);
    expect(context.newPage).not.toHaveBeenCalled();
  });

  it('wakes a stopped worker with the build\'s manifest in a tab of its own, then closes that tab', async () => {
    const { context, page } = fakeBrowser({ loaded: [ID], wakes: [`chrome-extension://${ID}/service-worker-loader.js`] });

    const worker = await requireBuild(context, BUILD, 10);

    expect(worker.url()).toBe(`chrome-extension://${ID}/service-worker-loader.js`);
    expect(page.goto).toHaveBeenCalledWith(`chrome-extension://${ID}/manifest.json`);
    expect(page.close).toHaveBeenCalled();
  });

  it('stops, naming the build and how to load it, when the browser has not loaded it: another extension\'s worker is not it', async () => {
    const { context, page } = fakeBrowser({ running: [`chrome-extension://${OTHER}/service-worker-loader.js`], loaded: [OTHER] });

    await expect(requireBuild(context, BUILD, 10)).rejects.toThrow(
      `The browser at http://127.0.0.1:9222 has not loaded the build /checkout/dist (extension ${ID}): start it with `
      + '--disable-extensions-except=/checkout/dist --load-extension=/checkout/dist, as docs/testing/live-check.md says. Nothing checked.'
    );
    expect(page.close).toHaveBeenCalled();
  });

  it('stops, naming the build, when it is loaded but its service worker does not start', async () => {
    const { context, page } = fakeBrowser({ loaded: [ID] });

    await expect(requireBuild(context, BUILD, 10)).rejects.toThrow(
      `The browser at http://127.0.0.1:9222 has loaded the build /checkout/dist (extension ${ID}), but its service worker did not start within 0.01 s`
    );
    expect(page.close).toHaveBeenCalled();
  });

  // Ctrl-C while the worker does not start: the wait no longer runs on to --timeout (20 s by
  // default), past STOP_DEADLINE_MS, whose line would then say the run did not stop
  it('ends its wait for the service worker at once when the run stops, the manifest\'s tab closed', async () => {
    vi.useFakeTimers();
    try {
      const { context, page } = fakeBrowser({ loaded: [ID] });
      const tabs = new ScriptTabs();
      let ended: string | undefined;
      void requireBuild(context, BUILD, 20_000, tabs).then(
        () => { ended = 'a worker'; },
        (err: unknown) => { ended = err instanceof Error ? err.message : String(err); }
      );
      // The manifest's tab opened: the wait for the worker is under way
      await vi.advanceTimersByTimeAsync(0);
      expect(page.goto).toHaveBeenCalledWith(`chrome-extension://${ID}/manifest.json`);

      await tabs.stop();
      await vi.advanceTimersByTimeAsync(0);

      expect(ended).toBe('interrupted: the service worker no longer awaited');
      expect(page.close).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('connectBrowser', () => {
  const CDP = 'http://127.0.0.1:9222';
  /** Playwright's call log of a connect, one line per step it reached (as Chrome for Testing 158 gave them) */
  const callLog = (...steps: string[]): string =>
    ['browserType.connectOverCDP: Timeout 30000ms exceeded.', 'Call log:', ...steps.map((step) => `  - ${step}`)].join('\n');
  const PREPARING = '<ws preparing> retrieving websocket url from http://127.0.0.1:9222';
  const CONNECTING = '<ws connecting> ws://127.0.0.1:9222/devtools/browser/abc';
  const CONNECTED = '<ws connected> ws://127.0.0.1:9222/devtools/browser/abc';
  const connectFailing = (err: Error) => vi.fn(() => Promise.reject(err));

  it('says it connects, naming the URL, before the connect begins: it may take CONNECT_TIMEOUT_MS', async () => {
    const written: string[] = [];
    const out = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        written.push(chunk.toString());
        callback();
      }
    });
    let writtenAtConnect: string[] = [];
    const refused = new Error('browserType.connectOverCDP: connect ECONNREFUSED 127.0.0.1:9222');
    const connectOverCDP = vi.fn(() => {
      writtenAtConnect = [...written];
      return Promise.reject(refused);
    });

    await expect(connectBrowser(CDP, { connectOverCDP } as unknown as Pick<BrowserType, 'connectOverCDP'>, out)).rejects.toBe(refused);

    expect(writtenAtConnect).toEqual(['Connecting to http://127.0.0.1:9222…\n']);
    expect(written).toEqual(writtenAtConnect);
  });

  // A dialog already open in a tab of the browser, which Chromium does not report, or a page stuck
  // in a script: every command to that tab waits, Page.enable included, so connectOverCDP never
  // gets through to the tabs, once connected to the browser (Chrome for Testing 158, headed and headless)
  it('says that a tab with a dialog open or a page that does not respond holds the connect, and what to do, when the connect times out once connected to the browser', async () => {
    const timeout = new errors.TimeoutError(callLog(PREPARING, CONNECTING, CONNECTED));
    const connectOverCDP = connectFailing(timeout);

    const connecting = connectBrowser(CDP, { connectOverCDP } as unknown as Pick<BrowserType, 'connectOverCDP'>, new PassThrough());

    await expect(connecting).rejects.toThrow(
      'The browser at http://127.0.0.1:9222 did not let the script into its tabs within 30 s: a tab answers nothing while it has a dialog '
      + 'open (an alert, a confirm, a prompt, a "Leave site?") or while its page no longer responds. Answer the dialog in that tab, or close '
      + 'the tab that does not respond, then run the check again. Nothing checked.'
    );
    await expect(connecting).rejects.not.toThrow('Timeout 30000ms exceeded');
    await expect(connecting).rejects.toMatchObject({ cause: timeout });
    expect(connectOverCDP).toHaveBeenCalledWith(CDP, { timeout: CONNECT_TIMEOUT_MS, noDefaults: true });
    expect(CONNECT_TIMEOUT_MS).toBe(30_000);
  });

  // No tab was reached: a port that accepts the connection and never answers (a frozen browser, a
  // wrong endpoint). Playwright's call log names the step that hung, so its error goes on as it is
  it.each([
    ['its debugging URL never answers', [PREPARING]],
    ['its WebSocket never opens', [PREPARING, CONNECTING]]
  ])('passes on as it is a connect that times out before it is connected to the browser: %s', async (_when, steps) => {
    const timeout = new errors.TimeoutError(callLog(...steps));

    await expect(connectBrowser(CDP, { connectOverCDP: connectFailing(timeout) } as unknown as Pick<BrowserType, 'connectOverCDP'>, new PassThrough()))
      .rejects.toBe(timeout);
  });

  it('passes on any other error of the connect as it is: one that names no dialog', async () => {
    const refused = new Error('browserType.connectOverCDP: connect ECONNREFUSED 127.0.0.1:9222');

    await expect(connectBrowser(CDP, { connectOverCDP: connectFailing(refused) } as unknown as Pick<BrowserType, 'connectOverCDP'>, new PassThrough()))
      .rejects.toBe(refused);
  });

  // Playwright's defaults would have each of the maintainer's tabs read prefers-color-scheme: light
  // and count as focused and visible, and would send every download to a folder Playwright deletes
  // as it disconnects (Chrome for Testing 158, measured with and without noDefaults)
  it('connects with noDefaults, leaving the browser its own color scheme, focus and downloads, and the dialogs to the maintainer', async () => {
    const context = { on: vi.fn() };
    const browser = { contexts: () => [context], close: vi.fn(() => Promise.resolve()) };
    const connectOverCDP = vi.fn(() => Promise.resolve(browser));

    const session = await connectBrowser(CDP, { connectOverCDP } as unknown as Pick<BrowserType, 'connectOverCDP'>, new PassThrough());

    expect(connectOverCDP).toHaveBeenCalledWith(CDP, { timeout: CONNECT_TIMEOUT_MS, noDefaults: true });
    expect(session.context).toBe(context);
    expect(context.on).toHaveBeenCalledWith('dialog', expect.any(Function));
    await session.close();
    expect(browser.close).toHaveBeenCalled();
  });

  // An endpoint that opens the WebSocket, then closes it (code 1001, going away): Playwright 1.65
  // rejects at once, not with a timeout, its call log holding "<ws connected>" all the same
  it('passes on as it is an error of the connect that is no timeout, even once connected to the browser', async () => {
    const closed = new Error(['browserType.connectOverCDP: Target page, context or browser has been closed', 'Call log:',
      ...[PREPARING, CONNECTING, CONNECTED, '<ws disconnected> ws://127.0.0.1:9222/devtools/browser/abc code=1001 reason='].map((step) => `  - ${step}`)]
      .join('\n'));

    await expect(connectBrowser(CDP, { connectOverCDP: connectFailing(closed) } as unknown as Pick<BrowserType, 'connectOverCDP'>, new PassThrough()))
      .rejects.toBe(closed);
  });

  describe('over the real Playwright, at an endpoint on this computer that stands in for a browser', () => {
    /** How long the real connectOverCDP waits here, in ms, rather than CONNECT_TIMEOUT_MS */
    const SHORT_TIMEOUT_MS = 1_000;
    const shortChromium = {
      connectOverCDP: (endpoint: string, options?: ConnectOverCDPOptions) => chromium.connectOverCDP(endpoint, { ...options, timeout: SHORT_TIMEOUT_MS })
    } as unknown as Pick<BrowserType, 'connectOverCDP'>;
    let server: Server;
    let url: string;
    const sockets = new Set<Duplex>();

    /**
     * Answers /json/version as a browser does, and opens the WebSocket it names (the handshake
     * alone): then, silent, it never answers a command, as a browser whose tab holds a dialog
     * leaves Playwright's own unanswered; else it closes the WebSocket (1001, going away) once the
     * first command comes: closed before it, Playwright 1.65 may miss the close and wait for its timeout
     */
    const serve = async (mode: 'silent' | 'closing'): Promise<void> => {
      server = createServer((_request, response) => {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ Browser: 'Stand-in/1.0', webSocketDebuggerUrl: `${url.replace('http', 'ws')}/devtools/browser/stand-in` }));
      });
      server.on('upgrade', (request: IncomingMessage, socket: Duplex) => {
        sockets.add(socket);
        const accept = createHash('sha1').update(`${String(request.headers['sec-websocket-key'])}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        if (mode === 'closing') {
          socket.once('data', () => { socket.end(Buffer.from([0x88, 0x02, 0x03, 0xe9])); });
        }
      });
      await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
      url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    };

    afterEach(async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      sockets.clear();
      await new Promise((resolve) => { server.close(resolve); });
    });

    // What the rewrite reads is Playwright's own call log, not one these tests write: a Playwright
    // that no longer logs "<ws connected>" as the WebSocket opens fails here
    it('says what to do when the connect times out once the WebSocket is open', async () => {
      await serve('silent');

      const err: unknown = await connectBrowser(url, shortChromium, new PassThrough()).then(() => 'connected', (reason: unknown) => reason);

      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toBe(`The browser at ${url} did not let the script into its tabs within 30 s: a tab answers nothing while it `
        + 'has a dialog open (an alert, a confirm, a prompt, a "Leave site?") or while its page no longer responds. Answer the dialog in that tab, '
        + 'or close the tab that does not respond, then run the check again. Nothing checked.');
      const { cause } = err as Error;
      expect(cause).toBeInstanceOf(errors.TimeoutError);
      expect((cause as Error).message).toContain(`Timeout ${String(SHORT_TIMEOUT_MS)}ms exceeded`);
      expect((cause as Error).message).toContain('<ws connected>');
    });

    it('passes on as it is the error of a WebSocket closed once open, which is no timeout', async () => {
      await serve('closing');

      const err: unknown = await connectBrowser(url, shortChromium, new PassThrough()).then(() => 'connected', (reason: unknown) => reason);

      expect(err).not.toBeInstanceOf(errors.TimeoutError);
      expect((err as Error).message).toContain('browserType.connectOverCDP: Target page, context or browser has been closed');
      expect((err as Error).message).toContain('<ws connected>');
      expect((err as Error).message).not.toContain('did not let the script into its tabs');
    });
  });
});

describe('normalizeFieldText', () => {
  it('reads the field as the user does: no zero-width characters, a no-break space as a space, trimmed', () => {
    expect(normalizeFieldText('​‌\n')).toBe('');
    expect(normalizeFieldText('Hi there​')).toBe('Hi there');
  });
});

describe('judgeSlash', () => {
  it('passes when the Prompt selector is open and the // is gone, the draft kept', () => {
    expect(judgeSlash({ selectorOpen: true, fieldText: 'Hi there​', feedback: null }, 'Hi there'))
      .toEqual({ pass: true, detail: 'selector open, field "Hi there"' });
  });

  it.each([
    ['the selector stayed closed', { selectorOpen: false, fieldText: '//', feedback: null }, 'selector closed, field "//"'],
    ['the editor put the // back', { selectorOpen: true, fieldText: '//', feedback: null }, 'selector open, field "//"'],
    ['the draft was lost', { selectorOpen: true, fieldText: '', feedback: 'Could not insert' }, 'selector open, field "", feedback "Could not insert"']
  ])('fails when %s, and says what it read', (_case, observed, detail) => {
    expect(judgeSlash(observed, observed.fieldText === '' ? 'Hi there' : '')).toEqual({ pass: false, detail });
  });
});

describe('judgeSlash with no field', () => {
  it('fails when the editor cannot be found, even where an empty field is expected', () => {
    expect(judgeSlash({ selectorOpen: true, fieldText: null, feedback: null }, ''))
      .toEqual({ pass: false, detail: 'selector open, no field found' });
  });
});

describe('judgeLateToolbar', () => {
  /** The Prompts button at (0, 0) with this placement and anchor, measured from no element: the judge reads only those two */
  const iconState = (placement: string, anchor: string | null) =>
    ({ placement, anchor, x: 0, y: 0, fromAnchor: null, anchorElement: null, beside: null, inComposer: null });

  it('passes when the Prompts button ends on the toolbar', () => {
    expect(judgeLateToolbar(iconState('toolbar', '0'))).toEqual({ pass: true, detail: 'placement toolbar, anchor 0' });
  });

  it('fails on the Anchored overlay, and with no Prompts button', () => {
    expect(judgeLateToolbar(iconState('overlay', null))).toEqual({ pass: false, detail: 'placement overlay, anchor none' });
    expect(judgeLateToolbar(null)).toEqual({ pass: false, detail: 'no Prompts button' });
  });

  it('passes on the Anchored overlay when it is the designed fallback, and says so', () => {
    expect(judgeLateToolbar(iconState('overlay', null), 'fr'))
      .toEqual({ pass: true, detail: 'placement overlay, anchor none (the fallback of a chain read by English labels, page language fr)' });
    expect(judgeLateToolbar(null, 'fr')).toEqual({ pass: false, detail: 'no Prompts button' });
  });
});

describe('overlayIsFallback', () => {
  // What the chain finds on the page: its composer, and none of its anchors in it
  const unresolved = { composerFound: true, anchorFound: false };

  it('holds for a chain that reads English ARIA labels and finds no anchor, on a page in another language', () => {
    expect(overlayIsFallback(SUPPORTED_PLATFORMS.chatgpt, 'fr-FR', unresolved)).toBe(true);
    expect(overlayIsFallback(SUPPORTED_PLATFORMS.mistral, 'de', unresolved)).toBe(true);
    expect(overlayIsFallback(SUPPORTED_PLATFORMS.perplexity, 'fr-FR', unresolved)).toBe(true);
  });

  it.each([
    ['an English page', SUPPORTED_PLATFORMS.chatgpt, 'en-US', unresolved],
    ['a page that names no language', SUPPORTED_PLATFORMS.mistral, '', unresolved],
    ['a chain read by test ids and classes only', SUPPORTED_PLATFORMS.m365copilot, 'fr', unresolved],
    ['a chain read by test ids and classes only', SUPPORTED_PLATFORMS.claude, 'fr', unresolved],
    // ChatGPT's send-button test id on a French page: the chain resolves, so an overlay is a regression
    ['a chain that still finds an anchor on the page', SUPPORTED_PLATFORMS.chatgpt, 'fr-FR', { composerFound: true, anchorFound: true }],
    ['a composer the chain does not find', SUPPORTED_PLATFORMS.chatgpt, 'fr-FR', { composerFound: false, anchorFound: false }]
  ])('does not hold for %s', (_case, platform, lang, chain) => {
    expect(overlayIsFallback(platform, lang, chain)).toBe(false);
  });
});

describe('cleanUp', () => {
  it('reports the field not emptied when its editor cannot be found again', async () => {
    const page = {
      keyboard: { press: vi.fn(() => Promise.resolve()) },
      locator: () => ({ waitFor: () => Promise.resolve() }),
      waitForFunction: () => Promise.reject(new Error('Timeout 2000ms exceeded'))
    } as unknown as Page;

    await expect(cleanUp(page, SUPPORTED_PLATFORMS.claude, [])).resolves.toBe('not emptied');
  });
});

/**
 * A page for the case runner with no browser: an editor found or not, each key recorded, and
 * typing that throws when asked. The field keeps what is typed and Backspace empties it. It holds
 * text from the start, or gets a draft restored by the Platform later: while the script waits for
 * the Prompts button, during a pause, or while the case types (put before the case's text), or
 * while icon-steady reads where the button is before typing
 */
function fakePage({ editor, typeThrows = false, text = '', restore, backspaceLeaves = '', replacedBeforeClick = 0 }: {
  editor: boolean;
  typeThrows?: boolean;
  text?: string;
  restore?: { draft: string; on: 'icon' | 'pause' | 'type' | 'click' | 'selectAll' | 'baseline' };
  /** What the field still holds after Backspace: an editor may keep spaces or line breaks */
  backspaceLeaves?: string;
  /** How many clicks find their editor replaced by the Platform, as Gemini replaces its editor once it first shows */
  replacedBeforeClick?: number;
}) {
  const keys: string[] = [];
  let field = text;
  const restoreOn = (when: 'icon' | 'pause' | 'click' | 'selectAll' | 'baseline') => {
    if (restore?.on === when) {
      field = restore.draft;
    }
    return Promise.resolve();
  };
  const clicks = { detached: 0, attached: 0 };
  const element = {
    click: () => {
      if (clicks.detached < replacedBeforeClick) {
        clicks.detached++;
        return Promise.reject(new Error('elementHandle.click: Element is not attached to the DOM'));
      }
      clicks.attached++;
      return restoreOn('click');
    },
    dispose: () => Promise.resolve(),
    evaluate: () => Promise.resolve(field)
  };
  const waitForFunction = vi.fn(() => (editor ? Promise.resolve({ asElement: () => element }) : Promise.reject(new Error('Timeout exceeded'))));
  const page = {
    url: () => 'about:blank',
    keyboard: {
      press: vi.fn((key: string) => {
        keys.push(key);
        if (key === 'Backspace') {
          field = backspaceLeaves;
        }
        return key === 'ControlOrMeta+A' ? restoreOn('selectAll') : Promise.resolve();
      }),
      type: vi.fn((typed: string) => {
        if (typeThrows) {
          return Promise.reject(new Error('Target page closed'));
        }
        field = restore?.on === 'type' ? `${restore.draft} ${field}${typed}` : `${field}${typed}`;
        return Promise.resolve();
      })
    },
    locator: () => ({ waitFor: () => Promise.resolve(), isVisible: () => Promise.resolve(false), first: () => ({ waitFor: () => restoreOn('icon') }) }),
    evaluate: () => Promise.resolve(null),
    evaluateHandle: () => restoreOn('baseline').then(() => ({ dispose: () => Promise.resolve() })),
    waitForTimeout: vi.fn(() => restoreOn('pause')),
    waitForFunction
  } as unknown as Page;
  return { page, keys, waitForFunction, clicks, field: () => field };
}

describe('runCase progress', () => {
  it('leaves typed false when no field shows, so nothing is cleaned up or warned about', async () => {
    const { page } = fakePage({ editor: false });
    const progress = { typed: false, owned: [] as readonly string[] };

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.claude, 'slash-empty', 10, progress);

    expect(verdict).toEqual({ pass: false, detail: 'no field (signed out?)' });
    expect(progress.typed).toBe(false);
  });

  it('sets typed before the first key, so it holds when the case throws while typing', async () => {
    const { page } = fakePage({ editor: true, typeThrows: true });
    const progress = { typed: false, owned: [] as readonly string[] };

    await expect(runCase(page, SUPPORTED_PLATFORMS.claude, 'slash-empty', 10, progress)).rejects.toThrow('Target page closed');
    expect(progress.typed).toBe(true);
  });

  it.each([
    ['slash-empty', ['//', '/']],
    ['slash-menu', ['/', '//']],
    ['slash-inside', ['Hi there', 'Hi //there', 'H', 'Hi', 'Hi ', 'Hi t', 'Hi th', 'Hi the', 'Hi ther', 'Hi /there']],
    ['icon-steady', ['Hello world', 'H', 'He', 'Hel', 'Hell', 'Hello', 'Hello ', 'Hello w', 'Hello wo', 'Hello wor', 'Hello worl']]
  ] as const)('records before its first key what %s can leave in the field, cut short included: the only text its cleanup may delete', async (caseId, owned) => {
    const { page } = fakePage({ editor: true, typeThrows: true });
    const progress = { typed: false, owned: [] as readonly string[] };

    await expect(runCase(page, SUPPORTED_PLATFORMS.chatgpt, caseId, 10, progress)).rejects.toThrow('Target page closed');
    expect(progress.typed).toBe(true);
    expect([...progress.owned].sort()).toEqual([...owned].sort());
  });

  it.each([
    ['slash-empty', ['//']],
    ['slash-inside', ['Hi there', 'Hi //there']],
    ['icon-steady', ['Hello world']]
  ] as const)('keeps only what %s leaves once every key is typed: a field cut short is not its any more', async (caseId, owned) => {
    const { page } = fakePage({ editor: true });
    const progress = { typed: false, owned: [] as readonly string[] };

    await runCase(page, SUPPORTED_PLATFORMS.chatgpt, caseId, 10, progress);

    expect(progress).toEqual({ typed: true, owned });
  });

  it.each(['', '​', '﻿'])('runs on an empty field, the zero-width characters an editor keeps included (%j)', async (text) => {
    const { page } = fakePage({ editor: true, text });
    const progress = { typed: false, owned: [] as readonly string[] };

    await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10, progress);

    expect(progress.typed).toBe(true);
  });

  it.each(CASES.filter(({ id }) => id !== 'late-toolbar').flatMap(({ id }) => [[id, 'My saved draft​'], [id, '  \n  '], [id, '\n\n'], [id, '\n'], [id, '/']]))(
    'does not run %s on a field that holds a draft (%j), and leaves the field as it was',
    async (caseId, text) => {
      const { page, keys } = fakePage({ editor: true, text });
      const progress = { typed: false, owned: [] as readonly string[] };

      const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, caseId, 10, progress);

      expect(verdict).toEqual({ pass: false, detail: 'the field holds a draft: case not run, field left as it was' });
      expect(progress.typed).toBe(false);
      expect(keys).toEqual([]);
      expect(page.keyboard.type).not.toHaveBeenCalled();
    }
  );

  const typingCases = CASES.filter(({ id }) => id !== 'late-toolbar').map(({ id }) => id);
  it.each([
    ...typingCases.map((caseId) => [caseId, 'icon'] as const),
    ['icon-steady', 'pause'] as const
  ])(
    'does not run %s when the Platform restores a draft after the field shows (while waiting for the %s)',
    async (caseId, on) => {
      const { page, keys } = fakePage({ editor: true, restore: { draft: 'Mon brouillon', on } });
      const progress = { typed: false, owned: [] as readonly string[] };

      const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, caseId, 10, progress);

      expect(verdict).toEqual({ pass: false, detail: 'the field holds a draft: case not run, field left as it was' });
      expect(progress.typed).toBe(false);
      expect(keys).toEqual([]);
      expect(page.keyboard.type).not.toHaveBeenCalled();
    }
  );
});

describe('runCase on a field the Platform replaces before the click', () => {
  it('finds the field again and runs the case when the editor it found was replaced before its click', async () => {
    const { page, keys, clicks } = fakePage({ editor: true, replacedBeforeClick: 1 });
    const progress = { typed: false, owned: [] as readonly string[] };

    await runCase(page, SUPPORTED_PLATFORMS.gemini, 'slash-empty', 10, progress);

    expect(clicks).toEqual({ detached: 1, attached: 1 });
    expect(progress.typed).toBe(true);
    expect(page.keyboard.type).toHaveBeenCalledWith('//');
    expect(keys).toEqual([]);
  });

  it('still leaves a draft as it was in the editor found again', async () => {
    const { page, keys } = fakePage({ editor: true, replacedBeforeClick: 1, text: 'Mon brouillon' });
    const progress = { typed: false, owned: [] as readonly string[] };

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.gemini, 'slash-empty', 10, progress);

    expect(verdict).toEqual({ pass: false, detail: 'the field holds a draft: case not run, field left as it was' });
    expect(progress.typed).toBe(false);
    expect(keys).toEqual([]);
    expect(page.keyboard.type).not.toHaveBeenCalled();
  });

  it(`gives up after ${FIELD_CLICK_ATTEMPTS} replaced editors, with nothing typed`, async () => {
    const { page, clicks } = fakePage({ editor: true, replacedBeforeClick: FIELD_CLICK_ATTEMPTS });
    const progress = { typed: false, owned: [] as readonly string[] };

    await expect(runCase(page, SUPPORTED_PLATFORMS.gemini, 'slash-empty', 10, progress)).rejects.toThrow('Element is not attached to the DOM');
    expect(clicks).toEqual({ detached: FIELD_CLICK_ATTEMPTS, attached: 0 });
    expect(progress.typed).toBe(false);
    expect(page.keyboard.type).not.toHaveBeenCalled();
  });

  it('finds the field again in the cleanup when the editor it found was replaced before its click', async () => {
    const { page, keys, clicks, field } = fakePage({ editor: true, replacedBeforeClick: 1, text: '//' });

    await expect(cleanUp(page, SUPPORTED_PLATFORMS.gemini, ['//'])).resolves.toBe('emptied');
    expect(clicks).toEqual({ detached: 1, attached: 1 });
    expect(keys).toEqual(['Escape', 'ControlOrMeta+A', 'Backspace']);
    expect(field()).toBe('');
  });
});

/**
 * A page for the case runner backed by the test's own DOM: the page evaluates against `document`,
 * the editor handle against the editor element, so the chain is read as the browser would read it.
 * A handle the page returns stands for its value when sent back to the page, as Playwright's does.
 * The editor is the first one in the page, found again at each lookup.
 *
 * @param onType - What the Platform does to its DOM while the case types
 * @param url - Where the page landed: at a host of no Platform, unless said
 */
function domPage(html: string, lang: string, onType?: () => void, url = 'about:blank') {
  document.documentElement.lang = lang;
  document.body.innerHTML = html;
  const handles = new Map<object, unknown>();
  const editorHandle = (editor: HTMLElement) => {
    const handle = {
      click: () => Promise.resolve(),
      dispose: () => Promise.resolve(),
      evaluate: (fn: (element: HTMLElement, arg: unknown) => unknown, arg: unknown) => Promise.resolve(fn(editor, arg))
    };
    handles.set(handle, editor);
    return handle;
  };
  const findEditorNow = () => {
    const editor = document.querySelector<HTMLElement>('textarea, [contenteditable="true"]');
    return editor ? Promise.resolve({ asElement: () => editorHandle(editor) }) : Promise.reject(new Error('Timeout exceeded'));
  };
  const unwrap = (arg: unknown): unknown =>
    (arg && typeof arg === 'object' && !Array.isArray(arg)
      ? Object.fromEntries(Object.entries(arg).map(([key, value]) => [key, typeof value === 'object' && value !== null && handles.has(value) ? handles.get(value) : value]))
      : arg);
  return {
    url: () => url,
    evaluate: (fn: (arg: unknown) => unknown, arg: unknown) => Promise.resolve(fn(unwrap(arg))),
    evaluateHandle: (fn: (arg: unknown) => unknown, arg: unknown) => {
      const jsHandle = { dispose: () => Promise.resolve() };
      handles.set(jsHandle, fn(unwrap(arg)));
      return Promise.resolve(jsHandle);
    },
    waitForFunction: findEditorNow,
    keyboard: { press: () => Promise.resolve(), type: () => { onType?.(); return Promise.resolve(); } },
    locator: () => ({ waitFor: () => Promise.resolve(), first: () => ({ waitFor: () => Promise.resolve() }) }),
    waitForTimeout: () => Promise.resolve()
  } as unknown as Page;
}

describe('fieldTextOf', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const editorWith = (html: string): HTMLElement => {
    document.body.innerHTML = `<div contenteditable="true">${html}</div>`;
    return document.querySelector<HTMLElement>('[contenteditable]') as HTMLElement;
  };

  it.each([
    ['an empty editor (ProseMirror, Lexical, Quill: one paragraph and its <br>)', '<p><br></p>', ''],
    ['an empty ProseMirror paragraph and its trailing break', '<p><br class="ProseMirror-trailingBreak"></p>', ''],
    ['a draft of three blank lines', '<p><br></p><p><br></p><p><br></p>', '\n\n'],
    ['a draft of spaces', '<p>   </p>', '   '],
    ['one line', '<p>Hi there</p>', 'Hi there'],
    ['a Lexical line, its text in a span', '<p dir="ltr"><span data-lexical-text="true">Hi there</span></p>', 'Hi there'],
    ['two lines', '<p>Hi</p><p>there</p>', 'Hi\nthere'],
    ['a line broken inside its paragraph', '<p>Hi<br>there</p>', 'Hi\nthere'],
    ['paragraphs in a wrapper', '<div><p>Hi</p><p><br></p></div>', 'Hi\n'],
    ['text with no block', 'Hi there', 'Hi there'],
    ['text before a block', 'My saved draft<div>//</div>', 'My saved draft\n//'],
    ['text before an empty block', 'My saved draft<div><br></div>', 'My saved draft\n'],
    ['text between blocks', '<p>Hi</p>there<p>again</p>', 'Hi\nthere\nagain'],
    ['text after a block', '<p>Hi</p>there', 'Hi\nthere'],
    ['a line of its own broken twice', '<p>Hi<br><br></p>', 'Hi\n'],
    ['Lexical lines of <br> alone', '<p><br><br><br></p>', '\n\n']
  ])('reads %s line by line', (_case, html, text) => {
    expect(fieldTextOf(editorWith(html))).toBe(text);
  });

  it('reads a textarea by its value, a line break included', () => {
    document.body.innerHTML = '<textarea></textarea>';
    const textarea = document.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '\n';

    expect(fieldTextOf(textarea)).toBe('\n');
  });
});

describe('runCase reads a rich-text field line by line', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each(CASES.filter(({ id }) => id !== 'late-toolbar').map(({ id }) => id))('does not run %s on an editor holding a draft of blank lines', async (caseId) => {
    const page = domPage('<form><div contenteditable="true"><p><br></p><p><br></p><p><br></p></div></form>', 'en');
    const progress = { typed: false, owned: [] as readonly string[] };

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, caseId, 10, progress);

    expect(verdict).toEqual({ pass: false, detail: 'the field holds a draft: case not run, field left as it was' });
    expect(progress.typed).toBe(false);
  });

  it.each([
    ['text before a block holding the //', 'My saved draft<div>//</div>'],
    ['text alone, outside any block', 'saved draft']
  ])('leaves after the case a draft of %s, and says so', async (_case, html) => {
    const page = domPage(`<form><div contenteditable="true">${html}</div></form>`, 'en');

    await expect(afterCase(page, SUPPORTED_PLATFORMS.chatgpt, { typed: true, owned: CASE_FIELDS['slash-empty'].typed }))
      .resolves.toBe('; field holds text the case did not type, left as it was: check for a draft');
    expect(document.querySelector('[contenteditable]')?.innerHTML).toBe(html);
  });

  it.each(['My saved draft<div><br></div>', 'saved draft'])('does not run a case on an editor holding %j', async (html) => {
    const page = domPage(`<form><div contenteditable="true">${html}</div></form>`, 'en');
    const progress = { typed: false, owned: [] as readonly string[] };

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'slash-empty', 10, progress);

    expect(verdict).toEqual({ pass: false, detail: 'the field holds a draft: case not run, field left as it was' });
    expect(progress.typed).toBe(false);
  });

  it('leaves after the case a draft of blank lines the Platform restored during it, and says so', async () => {
    const page = domPage('<form><div contenteditable="true"><p><br></p><p><br></p><p>//</p></div></form>', 'en');

    await expect(afterCase(page, SUPPORTED_PLATFORMS.chatgpt, { typed: true, owned: CASE_FIELDS['slash-empty'].typed }))
      .resolves.toBe('; field holds text the case did not type, left as it was: check for a draft');
    expect(document.querySelector('[contenteditable]')?.innerHTML).toBe('<p><br></p><p><br></p><p>//</p>');
  });

  it('runs on an empty editor: its lone paragraph and <br> are not a draft', async () => {
    const page = domPage('<form><div contenteditable="true"><p><br></p></div></form>', 'en');
    const progress = { typed: false, owned: [] as readonly string[] };

    await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10, progress);

    expect(progress.typed).toBe(true);
  });
});

describe('runCase icon-steady holds the anchor across the typing', () => {
  const toolbarIcon = '<button class="prompt-library-integrated-icon" data-mpm-placement="toolbar" data-mpm-anchor="0">P</button>';
  const icon = () => document.querySelector('.prompt-library-integrated-icon') as HTMLElement;
  const button = (label: string): HTMLButtonElement => {
    const element = document.createElement('button');
    element.setAttribute('aria-label', label);
    return element;
  };

  afterEach(() => {
    document.body.innerHTML = '';
  });

  // ChatGPT's chain finds the dictate button first: one shows earlier in the form while typing
  const chatgpt = `<form><textarea></textarea><div id="tools"></div><div>${toolbarIcon}<button aria-label="Dictate">m</button></div></form>`;

  it('fails when the button is re-placed beside another element the anchor selector finds', async () => {
    const page = domPage(chatgpt, 'en', () => {
      const other = button('Dictate');
      document.querySelector('#tools')?.append(other);
      other.before(icon());
    });

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10);

    expect(verdict).toEqual({ pass: false, detail: 'placement toolbar, anchor 0, no longer beside its anchor (0.0px on the page)' });
  });

  it('passes when another element the anchor selector finds shows, the button still beside its own', async () => {
    const page = domPage(chatgpt, 'en', () => {
      document.querySelector('#tools')?.append(button('Dictate'));
    });

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10);

    expect(verdict).toEqual({ pass: true, detail: 'placement toolbar, anchor 0, moved 0.0px from its anchor (0.0px on the page)' });
  });

  // Mistral, live 2026-11-18: once the field has text, the voice control's div holds the send
  // button instead, and a new voice div shows between the Prompts button and it
  const mistral = `<form><textarea></textarea>${toolbarIcon}<div id="voice"><button aria-label="Voice Mode">v</button></div></form>`;
  const sendButtonShows = (newVoice: 'before' | 'after') => () => {
    const old = document.querySelector('#voice') as HTMLElement;
    old.replaceChildren(button('Send'));
    const voice = document.createElement('div');
    voice.append(button('Voice Mode'));
    old[newVoice](voice);
  };

  it('passes on Mistral, the button beside the voice control the Platform rendered anew, and says so', async () => {
    const page = domPage(mistral, 'en', sendButtonShows('before'));

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.mistral, 'icon-steady', 10);

    expect(verdict).toEqual({ pass: true, detail: 'placement toolbar, anchor 0, moved 0.0px from its anchor, its anchor re-rendered (0.0px on the page)' });
  });

  it('fails on Mistral when the new voice control is not the one beside the button', async () => {
    const page = domPage(mistral, 'en', sendButtonShows('after'));

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.mistral, 'icon-steady', 10);

    expect(verdict).toEqual({ pass: false, detail: 'placement toolbar, anchor 0, no longer beside its anchor, its anchor re-rendered (0.0px on the page)' });
  });

  it('says when the anchor is not found and the button is measured on the page', async () => {
    const page = domPage(`<form><textarea></textarea>${toolbarIcon}</form>`, 'en');

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10);

    expect(verdict).toEqual({ pass: true, detail: 'placement toolbar, anchor 0, moved 0.0px, anchor not found, measured on the page' });
  });

  // The extension places the button against the first match and leaves it there while it stays on
  // the page: a match that shows earlier in the form afterwards is not the button's anchor
  it('holds the element the button stands against, not an earlier one the anchor selector also finds', async () => {
    const page = domPage('<form><textarea></textarea><div><button aria-label="Dictate">early</button></div>'
      + `<div>${toolbarIcon}<button aria-label="Dictate">m</button></div></form>`, 'en');

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10);

    expect(verdict).toEqual({ pass: true, detail: 'placement toolbar, anchor 0, moved 0.0px from its anchor (0.0px on the page)' });
  });

  it('fails, and says so, when the button stands against no element the anchor selector finds before typing', async () => {
    const page = domPage(`<form><textarea></textarea>${toolbarIcon}<span></span><button aria-label="Dictate">m</button></form>`, 'en');

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10);

    expect(verdict).toEqual({ pass: false, detail: 'placement toolbar, anchor 0, not beside its anchor before typing (0.0px on the page)' });
  });

  it('fails when the button moves to another composer than the field typed in', async () => {
    const page = domPage(`<form><textarea></textarea>${toolbarIcon}<button aria-label="Dictate">m</button></form>`
      + '<form id="other"><textarea></textarea><button aria-label="Dictate">m</button></form>', 'en', () => {
      document.querySelector('#other button')?.before(icon());
    });

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10);

    expect(verdict).toEqual({ pass: false, detail: 'placement toolbar, anchor 0, outside the composer of the field typed in (0.0px on the page)' });
  });

  it('keeps the field typed in while it is on the page, though another editor shows earlier in it', async () => {
    const page = domPage(`<form><textarea></textarea>${toolbarIcon}<button aria-label="Dictate">m</button></form>`, 'en', () => {
      document.body.insertAdjacentHTML('afterbegin', '<form><textarea></textarea></form>');
    });

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10);

    expect(verdict).toEqual({ pass: true, detail: 'placement toolbar, anchor 0, moved 0.0px from its anchor (0.0px on the page)' });
  });

  // copilot.microsoft.com sends a work account to copilot.cloud.microsoft, a host of m365copilot: the
  // chain of copilot finds no composer there
  it.each([
    ['of the host the page landed on', 'https://copilot.cloud.microsoft/home', ' from its anchor (0.0px on the page)'],
    ['of the Platform checked, at a host of none', 'about:blank', ', anchor not found, measured on the page']
  ])('reads the chain %s', async (_which, url, measured) => {
    const page = domPage('<div><div><span><span contenteditable="true" data-lexical-editor="true"></span></span></div>'
      + `<div><button>+</button><input type="file"></div><div><div>${toolbarIcon}<button>m</button></div></div></div>`, 'en', undefined, url);

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.copilot, 'icon-steady', 10);

    expect(verdict).toEqual({ pass: true, detail: `placement toolbar, anchor 0, moved 0.0px${measured}` });
  });
});

describe('runCase late-toolbar reads the chain in the page', () => {
  const overlayIcon = '<button class="prompt-library-integrated-icon" data-mpm-placement="overlay">P</button>';

  afterEach(() => {
    document.body.innerHTML = '';
    document.documentElement.lang = '';
  });

  it('fails on the overlay of a French page whose form still holds the send button, an anchor of the chain', async () => {
    const page = domPage(`<form><textarea data-testid="chat-input"></textarea><button data-testid="send-button">Envoyer</button></form>${overlayIcon}`, 'fr');

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'late-toolbar', 10);

    expect(verdict.pass).toBe(false);
  });

  it('passes on the overlay of a French page whose form holds none of the anchors: the designed fallback', async () => {
    const page = domPage(`<form><textarea data-testid="chat-input"></textarea><button aria-label="Dicter">m</button></form>${overlayIcon}`, 'fr');

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'late-toolbar', 10);

    expect(verdict.pass).toBe(true);
    expect(verdict.detail).toContain('the fallback of a chain read by English labels, page language fr');
  });

  it('fails on the overlay of a French page whose editor is in no form or fieldset: the composer drifted', async () => {
    const page = domPage(`<div><textarea data-testid="chat-input"></textarea><button aria-label="Dicter">m</button></div>${overlayIcon}`, 'fr');

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'late-toolbar', 10);

    expect(verdict.pass).toBe(false);
  });
});

describe('afterCase', () => {
  const NOT_OURS = '; field holds text the case did not type, left as it was: check for a draft';

  it('only closes the selector when nothing was typed: no cleanup, no warning', async () => {
    const { page, keys, waitForFunction } = fakePage({ editor: false });

    await expect(afterCase(page, SUPPORTED_PLATFORMS.claude, { typed: false, owned: [] as readonly string[] })).resolves.toBe('');
    expect(keys).toEqual(['Escape']);
    expect(waitForFunction).not.toHaveBeenCalled();
  });

  it('warns when the case typed and its field is gone after', async () => {
    const { page } = fakePage({ editor: false });

    await expect(afterCase(page, SUPPORTED_PLATFORMS.claude, { typed: true, owned: [] })).resolves.toBe('; field NOT emptied after, check for a draft');
  });

  it('says nothing when the case typed and the field was emptied', async () => {
    const { page } = fakePage({ editor: true });

    await expect(afterCase(page, SUPPORTED_PLATFORMS.claude, { typed: true, owned: [] })).resolves.toBe('');
  });

  it('gives up on a field it cannot click well before an interrupted run\'s deadline, and warns', async () => {
    vi.useFakeTimers();
    try {
      const { page, waitForFunction } = fakePage({ editor: true, text: '//' });
      // As Playwright's click: waits for the element until its timeout, 30 s when none is given
      const unclickable = {
        click: (options?: { timeout?: number }) => new Promise<void>((_resolve, reject) => {
          setTimeout(() => { reject(new Error('elementHandle.click: Timeout exceeded')); }, options?.timeout ?? 30_000);
        }),
        dispose: () => Promise.resolve(),
        evaluate: () => Promise.resolve('//')
      };
      waitForFunction.mockImplementation(() => Promise.resolve({ asElement: () => unclickable }));
      let note: string | undefined;
      void afterCase(page, SUPPORTED_PLATFORMS.chatgpt, { typed: true, owned: CASE_FIELDS['slash-empty'].typed }).then((value) => { note = value; });

      await vi.advanceTimersByTimeAsync(STOP_DEADLINE_MS - 1);

      expect(note).toBe('; field NOT emptied after, check for a draft');
    } finally {
      vi.useRealTimers();
    }
  });

  it('empties a field that holds only what the case typed, its // included', async () => {
    const { page, keys, field } = fakePage({ editor: true, text: 'Hi //there​' });

    await expect(afterCase(page, SUPPORTED_PLATFORMS.claude, { typed: true, owned: CASE_FIELDS['slash-inside'].typed })).resolves.toBe('');
    expect(keys).toContain('Backspace');
    expect(field()).toBe('');
  });

  it('reads the field after putting the caret in it: a draft restored on that click is kept', async () => {
    const { page, keys, field } = fakePage({ editor: true, text: 'Hi //there', restore: { draft: 'Mon brouillon Hi //there', on: 'click' } });

    await expect(afterCase(page, SUPPORTED_PLATFORMS.claude, { typed: true, owned: CASE_FIELDS['slash-inside'].typed })).resolves.toBe(NOT_OURS);
    expect(keys).toEqual(['Escape']);
    expect(field()).toBe('Mon brouillon Hi //there');
  });

  it('leaves a field that holds text the case did not type, and says so', async () => {
    const { page, keys, field } = fakePage({ editor: true, text: 'Mon brouillon Hi //there' });

    await expect(afterCase(page, SUPPORTED_PLATFORMS.claude, { typed: true, owned: CASE_FIELDS['slash-inside'].typed })).resolves.toBe(NOT_OURS);
    expect(keys).toEqual(['Escape']);
    expect(field()).toBe('Mon brouillon Hi //there');
  });

  it('keeps a draft the Platform restores while the case types: the case runs, the draft stays', async () => {
    const { page, keys, field } = fakePage({ editor: true, restore: { draft: 'Mon brouillon', on: 'type' } });
    const progress = { typed: false, owned: [] as readonly string[] };

    await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10, progress);

    expect(progress).toEqual({ typed: true, owned: ['Hello world'] });
    await expect(afterCase(page, SUPPORTED_PLATFORMS.chatgpt, progress)).resolves.toBe(NOT_OURS);
    expect(keys).toEqual(['Escape']);
    expect(field()).toBe('Mon brouillon Hello world');
  });

  it('types nothing in a draft the Platform restores while icon-steady reads where the button is before typing', async () => {
    const { page, field } = fakePage({ editor: true, restore: { draft: 'Mon brouillon', on: 'baseline' } });
    const progress = { typed: false, owned: [] as readonly string[] };

    const verdict = await runCase(page, SUPPORTED_PLATFORMS.chatgpt, 'icon-steady', 10, progress);

    expect(verdict).toEqual({ pass: false, detail: 'the field holds a draft: case not run, field left as it was' });
    expect(page.keyboard.type).not.toHaveBeenCalled();
    expect(progress.typed).toBe(false);
    expect(field()).toBe('Mon brouillon');
  });

  it('reads the field again after Select All: a draft restored then is kept, nothing deleted', async () => {
    const { page, keys, field } = fakePage({ editor: true, text: 'Hi //there', restore: { draft: 'Mon brouillon Hi //there', on: 'selectAll' } });

    await expect(afterCase(page, SUPPORTED_PLATFORMS.claude, { typed: true, owned: CASE_FIELDS['slash-inside'].typed })).resolves.toBe(NOT_OURS);
    expect(keys).toEqual(['Escape', 'ControlOrMeta+A']);
    expect(field()).toBe('Mon brouillon Hi //there');
  });

  it.each([
    ['more slashes than the case types', '//////'],
    ['one slash, which a finished // case cannot leave', '/']
  ])('leaves a field of %s after a // case that typed all its keys', async (_case, text) => {
    const { page, keys, field } = fakePage({ editor: true, text });

    await expect(afterCase(page, SUPPORTED_PLATFORMS.claude, { typed: true, owned: CASE_FIELDS['slash-empty'].typed })).resolves.toBe(NOT_OURS);
    expect(keys).toEqual(['Escape']);
    expect(field()).toBe(text);
  });

  it.each([' ', '\n', ' \n '])('warns when the field still holds %j after the Backspace', async (left) => {
    const { page } = fakePage({ editor: true, text: '//', backspaceLeaves: left });

    await expect(afterCase(page, SUPPORTED_PLATFORMS.claude, { typed: true, owned: CASE_FIELDS['slash-empty'].typed }))
      .resolves.toBe('; field NOT emptied after, check for a draft');
  });

  it('empties what a case cut short typed', async () => {
    const { page, field } = fakePage({ editor: true, text: 'Hello' });
    const { typed, typing } = CASE_FIELDS['icon-steady'];

    await expect(afterCase(page, SUPPORTED_PLATFORMS.claude, { typed: true, owned: [...typed, ...typing] })).resolves.toBe('');
    expect(field()).toBe('');
  });
});

describe('ownsField', () => {
  const slashInside = CASE_FIELDS['slash-inside'].typed;

  it.each([
    ['an empty field', '', []],
    ['the zero-width characters an editor keeps', '​﻿', []],
    ['the // left behind', '//', CASE_FIELDS['slash-empty'].typed],
    ['the case text with the // inside it', 'Hi //there', slashInside],
    ['the case text once the // is taken out, and a zero-width space', 'Hi there​', slashInside],
    ['the case text and the Platform\'s non-breaking space', 'Hello world', CASE_FIELDS['icon-steady'].typed]
  ] as const)('is true for %s', (_case, fieldText, owned) => {
    expect(ownsField(fieldText, owned)).toBe(true);
  });

  it.each([
    ['a draft and nothing typed', 'Mon brouillon', CASE_FIELDS['slash-empty'].typed],
    ['a draft before the case text', 'Mon brouillon Hello world', CASE_FIELDS['icon-steady'].typed],
    ['the case text cut short, once every key is typed', 'Hello', CASE_FIELDS['icon-steady'].typed],
    ['a draft of spaces', '   ', CASE_FIELDS['slash-empty'].typed],
    ['a draft of one line break', '\n', CASE_FIELDS['slash-empty'].typed],
    ['a draft of line breaks before the case text', '\n\nHi there', slashInside],
    ['more slashes than the case types', '//////', CASE_FIELDS['slash-empty'].typed],
    ['the // moved', 'Hi there//', slashInside]
  ] as const)('is false for %s', (_case, fieldText, owned) => {
    expect(ownsField(fieldText, owned)).toBe(false);
  });
});

describe('cleanUpNote', () => {
  it('warns when the case typed into a field it could not empty after, a field gone included', () => {
    expect(cleanUpNote(true, 'not emptied')).toBe('; field NOT emptied after, check for a draft');
  });

  it('warns when the field held text the case did not type, left as it was', () => {
    expect(cleanUpNote(true, 'not ours')).toBe('; field holds text the case did not type, left as it was: check for a draft');
  });

  it.each([
    ['nothing was typed (no field, signed out, or the late-composer case)', false, 'not emptied'],
    ['the field was emptied', true, 'emptied']
  ] as const)('says nothing when %s', (_case, typed, result) => {
    expect(cleanUpNote(typed, result)).toBe('');
  });
});

describe('judgeSteady', () => {
  /** At (x, y) on the page, no anchor found: on the toolbar by default */
  const at = (x: number, y: number, placement = 'toolbar', anchor = '0') =>
    ({ placement, anchor, x, y, fromAnchor: null, anchorElement: null, beside: null, inComposer: placement === 'toolbar' ? true : null });
  /** On the toolbar, at (x, y) on the page, (dx, dy) from the element it was placed against */
  const beside = (x: number, y: number, dx: number, dy: number, anchorElement: 'held' | 'new' = 'held', next = true) =>
    ({ placement: 'toolbar', anchor: '0', x, y, fromAnchor: { x: dx, y: dy }, anchorElement, beside: next, inComposer: true });

  it('passes when the Prompts button keeps its place on the overlay, a subpixel re-layout aside', () => {
    expect(judgeSteady(at(10, 20, 'overlay', 'none'), at(10.5, 20, 'overlay', 'none'))).toEqual({ pass: true, detail: 'placement overlay, anchor none, moved 0.5px' });
  });

  // Gemini and Mistral, live 2026-11-18: the send button the Platform shows once the field has text
  // pushes its whole right-aligned group, the Prompts button and the Platform's own controls, 42 and 40 px left
  it('passes when the button moves on the page with its anchor, the same distance from it', () => {
    expect(judgeSteady(beside(1022, 434, -36, 0), beside(980, 434, -36, 0))).toEqual({
      pass: true,
      detail: 'placement toolbar, anchor 0, moved 0.0px from its anchor (42.0px on the page)'
    });
  });

  it('passes beside an anchor the Platform rendered anew, and says so', () => {
    expect(judgeSteady(beside(854, 434, -109, 0), beside(814, 434, -109, 0, 'new'))).toEqual({
      pass: true,
      detail: 'placement toolbar, anchor 0, moved 0.0px from its anchor, its anchor re-rendered (40.0px on the page)'
    });
  });

  it('fails when the button moves away from its anchor', () => {
    expect(judgeSteady(beside(1022, 434, -36, 0), beside(980, 434, -78, 0))).toEqual({
      pass: false,
      detail: 'placement toolbar, anchor 0, moved 42.0px from its anchor (42.0px on the page)'
    });
  });

  it('fails when the button no longer stands against its anchor, even the same distance from it', () => {
    expect(judgeSteady(beside(1022, 434, -36, 0), beside(980, 434, -36, 0, 'held', false))).toEqual({
      pass: false,
      detail: 'placement toolbar, anchor 0, no longer beside its anchor (42.0px on the page)'
    });
  });

  it('fails when the button stood against no anchor before typing, though none is found after', () => {
    expect(judgeSteady(beside(1022, 434, -36, 0, 'held', false), at(1022, 434))).toEqual({
      pass: false,
      detail: 'placement toolbar, anchor 0, not beside its anchor before typing (0.0px on the page)'
    });
  });

  it.each([
    ['on either side', at(1022, 434), at(1022.5, 434), true, 'placement toolbar, anchor 0, moved 0.5px, anchor not found, measured on the page'],
    ['after typing', beside(1022, 434, -36, 0), at(980, 434), false, 'placement toolbar, anchor 0, moved 42.0px, anchor not found after typing, measured on the page'],
    ['before typing', at(1022, 434), beside(1022, 434, -36, 0), true, 'placement toolbar, anchor 0, moved 0.0px, anchor not found before typing, measured on the page']
  ])('measures on the page when the anchor is not found %s, and says so', (_case, before, after, pass, detail) => {
    expect(judgeSteady(before, after)).toEqual({ pass, detail });
  });

  it.each([
    ['it moved', at(10, 20, 'overlay', 'none'), at(40, 20, 'overlay', 'none'), 'placement overlay, anchor none, moved 30.0px'],
    ['it changed anchor', at(10, 20), at(10, 20, 'toolbar', '1'), 'placement toolbar, anchor 0 became placement toolbar, anchor 1'],
    ['it went to the overlay', at(10, 20), at(10, 20, 'overlay', 'none'), 'placement toolbar, anchor 0 became placement overlay, anchor none'],
    ['it went away', at(10, 20), null, 'Prompts button gone while typing'],
    ['there was none', null, null, 'no Prompts button before typing']
  ])('fails when %s', (_case, before, after, detail) => {
    expect(judgeSteady(before, after)).toEqual({ pass: false, detail });
  });
});

describe('formatReport', () => {
  it('prints one PASS or FAIL line per case, columns aligned, then the count', () => {
    const results: CaseResult[] = [
      { platform: 'copilot', case: 'slash-menu', pass: false, detail: 'selector closed, field "//"' },
      { platform: 'perplexity', case: 'slash-empty', pass: true, detail: 'selector open, field ""' }
    ];

    const lines = formatReport(results).trimEnd().split('\n');

    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^FAIL {2}copilot {5}\/\/ with a pause \(Copilot's \/ menu open\) +selector closed, field "\/\/"$/);
    expect(lines[1]).toMatch(/^PASS {2}perplexity {2}\/\/ in an empty field +selector open, field ""$/);
    expect(lines[0].indexOf('selector')).toBe(lines[1].indexOf('selector'));
    expect(lines[2]).toBe('1 passed, 1 failed');
  });

  it('names the five cases of the ticket', () => {
    expect(CASES.map(({ id }) => id)).toEqual(['slash-empty', 'slash-menu', 'slash-inside', 'late-toolbar', 'icon-steady']);
  });
});

describe('liveCheckExitCode', () => {
  const result = (pass: boolean): CaseResult => ({ platform: 'claude', case: 'slash-empty', pass, detail: '' });

  it('succeeds only when every case ran and passed', () => {
    expect(liveCheckExitCode([result(true), result(true)])).toBe(0);
    expect(liveCheckExitCode([result(true), result(false)])).toBe(1);
    expect(liveCheckExitCode([])).toBe(1);
  });
});
