/**
 * "Does not crash", checked in every e2e test (My-Prompt-Manager-ubff), as Bombadil's default
 * properties check it: an uncaught exception, an unhandled rejection or a console.error on the
 * extension's own pages (the popup, the side panel and Analytics; the Welcome and What's new are
 * screens of the first two) or in its service worker fails the test at its end, with the list.
 *
 * The `extensionErrors` fixture of fixtures/extension.ts holds one guard per test and watches every
 * context `launchExtensionContext` launches, the `context` fixture's and a relaunch alike. A test
 * that provokes an error on purpose (every read of the Prompts refused, a save past the quota, a file
 * that is not a backup) names it with `extensionErrors.allow(message, why)`; an allowance no error
 * matches fails the test too, so none outlives the error it was written for, unless the test failed
 * first: an error the test never reached is no sign the allowance is stale.
 *
 * Out of scope: the content script, which runs in the Platform's page and shares its console with the
 * page's own scripts (the content specs that need it listen there themselves).
 */
import type { BrowserContext, ConsoleMessage, WebError, Worker } from '@playwright/test';

/** An error met on one of the extension's pages or in its service worker */
export interface ExtensionError {
  /** The page's file (popup.html, sidepanel.html, analytics.html), or "the service worker" */
  where: string;
  /** An uncaught exception and an unhandled rejection reach Playwright alike, as an uncaught error */
  kind: 'uncaught error' | 'console.error';
  /** What `allow` matches: the error's name and message, or the whole text of the console line */
  message: string;
  /**
   * Where it came from, for the report: "from" its first stack frames (for a `Logger.error` line, those
   * of the error it carries), or "logged at" its file and line
   */
  origin: string;
  /** The error a console line carries in an object, as `Logger.error` logs it: its name and message */
  cause?: string;
}

export interface ReportOptions {
  /**
   * The test failed before its end: the errors met are reported, the allowances no error matched are
   * not, since the test may have stopped before the step that provokes theirs
   */
  testFailed?: boolean;
}

export interface ExtensionErrors {
  /**
   * Declares an error this test provokes on purpose: any error whose message contains `message`
   * (or matches it, a RegExp) passes. `why` says what the test does to provoke it. The test fails
   * if no error matches it. Refuses a pattern that would pass every error (a blank string, a RegExp
   * an empty message matches) and a RegExp with the g or y flag, whose test() starts where its last
   * match ended.
   */
  allow: (message: string | RegExp, why: string) => void;
  /** Watches a context the test launched without `launchExtensionContext` */
  watch: (context: BrowserContext) => void;
  /** The errors met so far, allowed or not */
  errors: () => ExtensionError[];
  /** Waits until the error each console line met so far carries is read (`cause`) */
  settled: () => Promise<void>;
  /** What the test fails with at its end, or undefined when it passes */
  report: (options?: ReportOptions) => string | undefined;
}

const EXTENSION_ORIGIN = 'chrome-extension://';

/** The mark the service worker's forwarder puts before an uncaught error it writes to the console */
const UNCAUGHT_MARK = '[e2e: uncaught in the service worker]';

const STACK_FRAMES = 3;

/** The longest line of a message the report shows: a console line can hold a whole stack or object */
const SHOWN_LENGTH = 300;

/** popup.html for chrome-extension://<id>/src/popup.html?x, or undefined for a page not the extension's */
const extensionFile = (url: string): string | undefined => {
  if (!url.startsWith(EXTENSION_ORIGIN)) {
    return undefined;
  }
  const file = new URL(url).pathname.split('/').pop();
  return file === undefined || file === '' ? url : file;
};

/**
 * A place in a script as the report shows it: the file's name, then its line and column in words.
 * Playwright reads a line of the guard's error that ends in file:line:column as a frame of the
 * guard's own stack, and would show it again under the report
 */
const placeOf = (url: string, line: string, column?: string): string =>
  `${url.split('/').pop() ?? url} line ${line}${column === undefined ? '' : ` col ${column}`}`;

/** A frame of a stack, its "at" taken off and its place in words */
const shortFrame = (frame: string): string => {
  const location = /\(?([^\s()]+):(\d+):(\d+)\)?$/.exec(frame);
  if (location === null) {
    return frame;
  }
  const [whole, url = '', line = '', column] = location;
  const fn = frame.slice(0, frame.length - whole.length).trim();
  return `${fn === '' ? '' : `${fn} `}in ${placeOf(url, line, column)}`;
};

/** "from" the first frames of a stack, the latest first */
const fromFrames = (stack: string | undefined): string => {
  const frames = (stack ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .slice(0, STACK_FRAMES)
    .map((line) => shortFrame(line.slice('at '.length)));
  return frames.length === 0 ? '' : `from ${frames.join(' < ')}`;
};

const firstLine = (text: string): string => {
  const [line = ''] = text.split('\n');
  return line.length > SHOWN_LENGTH ? `${line.slice(0, SHOWN_LENGTH)}…` : line;
};

/** The `error` field of one of the arguments, as `Logger.error` passes it: its name and message, and its stack */
const carriedError = (values: unknown[]): { description: string; stack?: string } | undefined => {
  for (const value of values) {
    const error = (value as { error?: { name?: unknown; message?: unknown; stack?: unknown } } | null)?.error;
    if (typeof error === 'object' && error !== null && typeof error.message === 'string') {
      return {
        description: `${typeof error.name === 'string' ? error.name : 'Error'}: ${error.message}`,
        stack: typeof error.stack === 'string' ? error.stack : undefined,
      };
    }
  }
  return undefined;
};

const describePattern = (pattern: string | RegExp): string => (typeof pattern === 'string' ? JSON.stringify(pattern) : String(pattern));

/** Why `allow` refuses a pattern, or undefined when it takes it */
const refusal = (pattern: string | RegExp): string | undefined => {
  if (typeof pattern === 'string') {
    return pattern.trim() === '' ? 'a blank message is in every error, so it would let them all pass' : undefined;
  }
  if (pattern.global || pattern.sticky) {
    return "a RegExp with the g or y flag starts each test() where its last match ended, so it misses the errors after one; drop the flag";
  }
  return pattern.test('') ? 'a RegExp an empty message matches would let every error pass' : undefined;
};

/**
 * Makes the service worker write each uncaught error and unhandled rejection to the console, marked,
 * where the context's console listener reads it: Playwright reports a page's uncaught errors, not a
 * service worker's. It runs once the worker is up, so an error of its first run, before this, is not
 * seen; a worker Chrome restarts is a new one, given the forwarder again.
 */
const forwardServiceWorkerErrors = async (worker: Worker): Promise<void> => {
  await worker.evaluate((mark) => {
    const scope = self as typeof globalThis & { mpmE2eForwardsErrors?: boolean };
    if (scope.mpmE2eForwardsErrors === true) {
      return;
    }
    scope.mpmE2eForwardsErrors = true;
    const describe = (value: unknown): string => {
      if (value instanceof Error) {
        return `${value.name}: ${value.message}\n${value.stack ?? ''}`;
      }
      return String(value);
    };
    self.addEventListener('error', (event: ErrorEvent) => {
      console.error(mark, describe(event.error ?? event.message));
    });
    self.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
      console.error(mark, describe(event.reason));
    });
  }, UNCAUGHT_MARK);
};

export const createExtensionErrorGuard = (): ExtensionErrors => {
  const met: ExtensionError[] = [];
  const allowances: { pattern: string | RegExp; why: string }[] = [];
  const watched = new WeakSet<BrowserContext>();
  const reading = new Set<Promise<void>>();

  const matches = (pattern: string | RegExp, error: ExtensionError): boolean =>
    typeof pattern === 'string' ? error.message.includes(pattern) : pattern.test(error.message);

  const onWebError = (webError: WebError): void => {
    const where = extensionFile(webError.page()?.url() ?? '');
    if (where === undefined) {
      return;
    }
    const error = webError.error();
    met.push({ where, kind: 'uncaught error', message: `${error.name}: ${error.message}`, origin: fromFrames(error.stack) });
  };

  /** Reads the arguments of a console line while its page is open, for the error one of them carries */
  const readCause = (message: ConsoleMessage, entry: ExtensionError): void => {
    const read = Promise.all(message.args().map((arg) => arg.jsonValue() as Promise<unknown>))
      .then((values) => {
        const carried = carriedError(values);
        entry.cause = carried?.description;
        // Logger.error logs from its own bundle: the error it carries says where the failure came from
        const thrownFrom = fromFrames(carried?.stack);
        if (thrownFrom !== '') {
          entry.origin = thrownFrom;
        }
      })
      // A page closed first leaves the line as its text gives it
      .catch(() => undefined)
      .finally(() => {
        reading.delete(read);
      });
    reading.add(read);
  };

  const onConsole = (message: ConsoleMessage): void => {
    if (message.type() !== 'error') {
      return;
    }
    const worker = message.worker();
    const source = worker ?? message.page();
    const file = source === null ? undefined : extensionFile(source.url());
    if (file === undefined) {
      return;
    }
    const where = worker === null ? file : 'the service worker';
    const text = message.text();
    if (worker !== null && text.startsWith(UNCAUGHT_MARK)) {
      const described = text.slice(UNCAUGHT_MARK.length).trim();
      met.push({ where, kind: 'uncaught error', message: firstLine(described), origin: fromFrames(described) });
      return;
    }
    const { url, line } = message.location();
    const stack = fromFrames(text);
    const entry: ExtensionError = {
      where,
      kind: 'console.error',
      message: text,
      origin: stack !== '' ? stack : url === '' ? '' : `logged at ${placeOf(url, String(line + 1))}`,
    };
    met.push(entry);
    readCause(message, entry);
  };

  const onServiceWorker = (worker: Worker): void => {
    if (worker.url().startsWith(EXTENSION_ORIGIN)) {
      // A worker closed or restarted before the forwarder lands leaves nothing to forward
      forwardServiceWorkerErrors(worker).catch(() => undefined);
    }
  };

  return {
    allow: (pattern, why) => {
      const refused = refusal(pattern);
      if (refused !== undefined) {
        throw new Error(`extensionErrors.allow(${describePattern(pattern)}) refused: ${refused}`);
      }
      if (why.trim() === '') {
        throw new Error(`extensionErrors.allow(${describePattern(pattern)}) needs a why: what the test does to provoke the error`);
      }
      allowances.push({ pattern, why });
    },

    watch: (context) => {
      if (watched.has(context)) {
        return;
      }
      watched.add(context);
      context.on('weberror', onWebError);
      context.on('console', onConsole);
      context.on('serviceworker', onServiceWorker);
      for (const worker of context.serviceWorkers()) {
        onServiceWorker(worker);
      }
    },

    errors: () => [...met],

    settled: async () => {
      await Promise.all(reading);
    },

    report: ({ testFailed = false } = {}) => {
      const unexpected = met.filter((error) => !allowances.some(({ pattern }) => matches(pattern, error)));
      const unused = testFailed ? [] : allowances.filter(({ pattern }) => !met.some((error) => matches(pattern, error)));
      if (unexpected.length === 0 && unused.length === 0) {
        return undefined;
      }
      const lines: string[] = [];
      if (unexpected.length > 0) {
        lines.push(
          `The extension met ${String(unexpected.length)} error${unexpected.length === 1 ? '' : 's'} no allowance of this test names. ` +
            'A test that provokes one on purpose declares it: extensionErrors.allow(<its message>, <why>).'
        );
        unexpected.forEach((error, index) => {
          lines.push(`  ${String(index + 1)}. ${error.where}, ${error.kind}: ${firstLine(error.message)}`);
          if (error.cause !== undefined) {
            lines.push(`     error: ${firstLine(error.cause)}`);
          }
          if (error.origin !== '') {
            lines.push(`     ${error.origin}`);
          }
        });
      }
      for (const { pattern, why } of unused) {
        lines.push(`No error matched the allowance ${describePattern(pattern)} (${why}): the test no longer provokes it, remove the allowance.`);
      }
      return lines.join('\n');
    },
  };
};
