/**
 * The guard of fixtures/extension-errors.ts (My-Prompt-Manager-ubff): an uncaught exception, an
 * unhandled rejection or a console.error on the extension's pages or in its service worker fails
 * the test, with its message.
 *
 * Each error here is thrown by the test, from a handler it adds in the page, as the app's own
 * handlers run there. The tests of what the guard reports read `extensionErrors.report()`, the text
 * the test fails with at its end, then allow the error so that this test passes. The tests marked
 * `test.fail()` leave it unallowed: each passes only if the guard fails it at its end.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { Locator, Page, Worker } from '@playwright/test';

import { DEFAULT_EXTENSION_PATH, expect, launchExtensionContext, test, waitForBackgroundTarget } from '../fixtures/extension';
import { createExtensionErrorGuard, type ExtensionErrors } from '../fixtures/extension-errors';

const SURFACES = [
  { name: 'popup', file: 'popup.html' },
  { name: 'side panel', file: 'sidepanel.html' },
] as const;

/** What the test does in a handler it adds to the page */
const PROVOCATIONS = ['a thrown error', 'a rejected promise', 'a console.error'] as const;

type Provocation = (typeof PROVOCATIONS)[number];

/** The empty Library's button, on a page the `page` fixture opened: a button that stays once shown */
const writeFirstPrompt = (page: Page): Locator => page.getByRole('button', { name: 'Write your first prompt' });

/** Adds a handler that does `kind` with `text` to the click of `button`, once it shows, then clicks it */
const pressWith = async (button: Locator, kind: Provocation, text: string): Promise<void> => {
  await expect(button).toBeVisible();
  await button.evaluate(
    (element, { kind: chosen, text: message }) => {
      const handlers: Record<Provocation, () => void> = {
        'a thrown error': () => {
          throw new Error(message);
        },
        'a rejected promise': () => {
          void Promise.reject(new Error(message));
        },
        'a console.error': () => {
          console.error(message);
        },
      };
      element.addEventListener('click', handlers[chosen]);
    },
    { kind, text }
  );
  await button.click();
};

/** Waits until the guard has met an error whose message contains `text` */
const waitForError = async (extensionErrors: ExtensionErrors, text: string): Promise<void> => {
  await expect.poll(() => extensionErrors.errors().map((error) => error.message)).toContainEqual(expect.stringContaining(text));
};

test.describe('The guard against errors on the extension pages', () => {
  for (const surface of SURFACES) {
    for (const kind of PROVOCATIONS) {
      test(`${kind} in a ${surface.name} handler fails the test with its message`, async ({ page, extensionId, extensionErrors }) => {
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}`);
        const text = `${kind} in a ${surface.name} handler, thrown by the test`;

        await pressWith(writeFirstPrompt(page), kind, text);
        await waitForError(extensionErrors, text);

        const report = extensionErrors.report();
        expect(report).toContain(text);
        expect(report).toContain(surface.file);
        expect(report).toContain(kind === 'a console.error' ? 'console.error' : 'uncaught error');

        extensionErrors.allow(text, 'this test provokes it to read what the guard reports');
        expect(extensionErrors.report()).toBeUndefined();
      });
    }
  }

  test('an error on the Analytics page fails the test with its message', async ({ page, extensionId, extensionErrors }) => {
    await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
    const text = 'a console.error on Analytics, written by the test';
    await page.evaluate((message) => {
      console.error(message);
    }, text);
    await waitForError(extensionErrors, text);

    expect(extensionErrors.report()).toContain(`analytics.html, console.error: ${text}`);
    extensionErrors.allow(text, 'this test writes it to read what the guard reports');
  });

  for (const kind of PROVOCATIONS) {
    test(`${kind} in the service worker fails the test with its message`, async ({ background, extensionErrors }) => {
      const text = `${kind} in the service worker, from the test`;
      await (background as Worker).evaluate(
        ({ kind: chosen, text: message }) => {
          // On a later task, as an event listener of the worker runs: an error the evaluate does not catch
          setTimeout(() => {
            if (chosen === 'a thrown error') {
              throw new Error(message);
            }
            if (chosen === 'a rejected promise') {
              void Promise.reject(new Error(message));
              return;
            }
            console.error(message);
          }, 0);
        },
        { kind, text }
      );
      await waitForError(extensionErrors, text);

      const report = extensionErrors.report();
      expect(report).toContain(`the service worker, ${kind === 'a console.error' ? 'console.error' : 'uncaught error'}: `);
      expect(report).toContain(text);
      extensionErrors.allow(text, 'this test provokes it to read what the guard reports');
    });
  }

  test('a context the test launches itself, on a fresh profile, is watched too', async ({ extensionErrors }) => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'mpm-extension-errors-'));
    const context = await launchExtensionContext(profile, DEFAULT_EXTENSION_PATH);
    try {
      const extensionId = new URL((await waitForBackgroundTarget(context)).url()).host;
      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
      const text = 'a thrown error in the popup of a context the test launched, thrown by the test';
      await page.evaluate((message) => {
        setTimeout(() => {
          throw new Error(message);
        }, 0);
      }, text);
      await waitForError(extensionErrors, text);
      expect(extensionErrors.report()).toContain(`popup.html, uncaught error: Error: ${text}`);
      extensionErrors.allow(text, 'this test throws it to check that a context it launches is watched');
    } finally {
      await context.close();
      await fs.rm(profile, { recursive: true, force: true });
    }
  });

  test('a Logger.error line is placed where the error it carries was thrown, not where the Logger logs it', async ({ page, extensionId, extensionErrors }) => {
    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
    const text = 'A save refused by the test';
    // As Logger.error logs: its tag, its message, then the error's name, message and stack in an object
    await page.evaluate((message) => {
      const refuseTheSave = (): Error => new Error('Write refused by the test');
      const error = refuseTheSave();
      console.error('[MyPromptManager]', message, { level: 'ERROR', message, error: { name: error.name, message: error.message, stack: error.stack } });
    }, text);
    await waitForError(extensionErrors, text);
    await extensionErrors.settled();

    const [logged] = extensionErrors.errors();
    expect(logged?.cause).toBe('Error: Write refused by the test');
    expect(logged?.origin).toMatch(/^from refuseTheSave /);
    expect(extensionErrors.report()).toContain('     error: Error: Write refused by the test\n     from refuseTheSave ');
    extensionErrors.allow(text, 'this test logs it as Logger.error does, to read where the guard places it');
  });

  test('an error the test allows, by its message and why, lets it pass', async ({ page, extensionId, extensionErrors }) => {
    extensionErrors.allow(/^Error: Storage read refused by the test$/, 'the test refuses the read on purpose');
    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
    await pressWith(writeFirstPrompt(page), 'a thrown error', 'Storage read refused by the test');
    await waitForError(extensionErrors, 'Storage read refused by the test');
    expect(extensionErrors.report()).toBeUndefined();
  });

  test('an allowance needs a why', () => {
    expect(() => {
      createExtensionErrorGuard().allow('anything', ' ');
    }).toThrow('needs a why');
  });

  test('an allowance refuses a blank message, which every error contains, and a RegExp an empty message matches', () => {
    const guard = createExtensionErrorGuard();
    for (const pattern of ['', '   ', /.*/, /(?:)/]) {
      expect(() => {
        guard.allow(pattern, 'the test provokes an error');
      }).toThrow('refused: ');
    }
    expect(() => {
      guard.allow('', 'the test provokes an error');
    }).toThrow('extensionErrors.allow("") refused: a blank message is in every error, so it would let them all pass');
  });

  test('an allowance refuses a RegExp with the g or y flag, which test() would start where its last match ended', () => {
    const guard = createExtensionErrorGuard();
    for (const pattern of [/Import failed/g, /Import failed/y]) {
      expect(() => {
        guard.allow(pattern, 'the test imports a file that is not a backup');
      }).toThrow(`extensionErrors.allow(${String(pattern)}) refused: a RegExp with the g or y flag`);
    }
  });

  test('a test that failed before its end is told its errors, not the allowances it never reached', async ({ context, page, extensionId, extensionErrors }) => {
    // A guard of its own on this test's context, given an allowance the test never uses
    const guard = createExtensionErrorGuard();
    guard.watch(context);
    guard.allow('Error Loading Data', 'the test refuses the read of the Prompts, a step after the one it failed at');
    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
    const text = 'a console.error before the test failed, written by the test';
    await page.evaluate((message) => {
      console.error(message);
    }, text);
    await expect.poll(() => guard.errors().map((error) => error.message)).toEqual([text]);

    const failed = guard.report({ testFailed: true });
    expect(failed).toContain(`popup.html, console.error: ${text}`);
    expect(failed).not.toContain('Error Loading Data');
    expect(guard.report()).toContain('No error matched the allowance "Error Loading Data"');
    extensionErrors.allow(text, 'this test writes it to read what a second guard reports');
  });

  test('an allowance no error matches is reported', () => {
    // A guard of its own: this test's guard would fail it for the allowance it leaves unused
    const guard = createExtensionErrorGuard();
    guard.allow('Error Loading Data', 'the test refuses the read of the Prompts');

    expect(guard.report()).toBe(
      'No error matched the allowance "Error Loading Data" (the test refuses the read of the Prompts): the test no longer provokes it, remove the allowance.'
    );
  });
});

test.describe('The guard fails the test at its end', () => {
  // Each test below passes only if the guard fails it: Playwright reports "expected to fail" otherwise.
  // A test.fail() passes on any failure, so each waits for its error through Playwright's own events,
  // never through the guard: with no guard, its body passes and the test is red
  test('a thrown error in a popup handler, not allowed', async ({ page, extensionId }) => {
    test.fail();
    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
    const thrown = page.waitForEvent('pageerror');
    await pressWith(writeFirstPrompt(page), 'a thrown error', 'a thrown error the guard must fail the test with');
    await thrown;
  });

  test('a rejected promise in a side panel handler, not allowed', async ({ page, extensionId }) => {
    test.fail();
    await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    const rejected = page.waitForEvent('pageerror');
    await pressWith(writeFirstPrompt(page), 'a rejected promise', 'a rejection the guard must fail the test with');
    await rejected;
  });

  test('a console.error in the service worker, not allowed', async ({ context, background }) => {
    test.fail();
    const text = 'a console.error the guard must fail the test with';
    const logged = context.waitForEvent('console', { predicate: (message) => message.text() === text });
    await (background as Worker).evaluate((message) => {
      console.error(message);
    }, text);
    await logged;
  });

  test('an allowance no error matches', ({ extensionErrors }) => {
    test.fail();
    extensionErrors.allow('an error this test never provokes', 'the allowance must be used');
  });
});
