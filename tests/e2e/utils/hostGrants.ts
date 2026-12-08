/**
 * The grant of a host to grant (copilot.com, copilot.cloud.microsoft) in the e2e, on the test-only
 * build of tests/e2e/fixtures/hosts-to-grant-build.ts, which says why Chrome's prompt is not used.
 *
 * - setHostGrant gives the grant or takes it back as the extension's page in chrome://extensions
 *   does. Taking it back there withholds the host, as Chrome's site access "On click" does.
 * - launchWithOptionalGrant installs the test build, then updates it in place to dist/: Chrome keeps
 *   the grants as optional ones, as after the user's grant from Settings, and the extension runs
 *   with the manifest as built. revokeAsSettingsDoes then takes one back with the call Settings makes.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { BrowserContext, Page, Worker } from '@playwright/test';

import { copyDistWithManifest, type TestBuildManifest } from '../fixtures/dist-copy';
import { createStorageController, type ExtensionStorage, expect, launchExtensionContext, waitForBackgroundTarget, waitForFirstInstallRecords } from '../fixtures/extension';
import { updateExtensionInPlace } from '../fixtures/extension-update';
import { grantOrigin, HOSTS_TO_GRANT_EXTENSION_PATH } from '../fixtures/hosts-to-grant-build';

/** Whether Chrome holds the grant of a host, read by the service worker */
export const isGranted = async (context: BrowserContext, hostname: string): Promise<boolean> => {
  const background = (await waitForBackgroundTarget(context)) as Worker;
  return background.evaluate((origin) => chrome.permissions.contains({ origins: [origin] }), grantOrigin(hostname));
};

interface DeveloperPrivate {
  addHostPermission: (extensionId: string, host: string, callback: () => void) => void;
  removeHostPermission: (extensionId: string, host: string, callback: () => void) => void;
}

/** The extension's page in chrome://extensions, opened once per context */
const extensionPages = new WeakMap<BrowserContext, Page>();

const extensionPage = async (context: BrowserContext, extensionId: string): Promise<Page> => {
  const open = extensionPages.get(context);
  if (open && !open.isClosed()) {
    return open;
  }
  const page = await context.newPage();
  await page.goto(`chrome://extensions/?id=${extensionId}`);
  extensionPages.set(context, page);
  return page;
};

/**
 * Gives a host its grant, or takes it back, as the extension's page in chrome://extensions does, on
 * the test build loaded as is, then waits until Chrome holds the grant as asked. The service worker
 * hears it through chrome.permissions.onAdded or onRemoved.
 *
 * Taking it back withholds the host, as Chrome's site access "On click" does: Chrome then never
 * settles chrome.scripting.executeScript in a tab at the host (probes of 2026-12-07, Chrome for
 * Testing 158: still pending after 3 s, in a tab open as the host was withheld and in one opened
 * after). Chrome tells the service worker (onRemoved) before it holds the tab's scripts, so the pass
 * that follows a withhold usually reads the tab in time. Whatever the timing, the service worker
 * tells the content script before it runs any script in the tab, and gives up on a probe after
 * PAGE_PROBE_TIMEOUT_MS (src/background/background.ts), so the test "Withheld while its page is
 * open" takes the grant back with a tab open. revokeAsSettingsDoes revokes with the call Settings makes.
 */
export async function setHostGrant(context: BrowserContext, extensionId: string, hostname: string, granted: boolean): Promise<void> {
  const page = await extensionPage(context, extensionId);
  const failure = await page.evaluate(({ id, origin, add }) => new Promise<string | null>((resolve) => {
    const api = (chrome as unknown as { developerPrivate: DeveloperPrivate }).developerPrivate;
    const done = (): void => { resolve(chrome.runtime.lastError?.message ?? null); };
    if (add) {
      api.addHostPermission(id, origin, done);
    } else {
      api.removeHostPermission(id, origin, done);
    }
  }), { id: extensionId, origin: grantOrigin(hostname), add: granted });
  expect(failure, `chrome://extensions ${granted ? 'grants' : 'revokes'} ${hostname}`).toBeNull();
  await expect.poll(() => isGranted(context, hostname), { message: `Chrome holds the grant of ${hostname}: ${String(granted)}` }).toBe(granted);
}

/** A browser whose extension runs dist/ as built and holds the grant of every host to grant as an optional one */
export interface OptionalGrantInstall {
  context: BrowserContext;
  extensionId: string;
  /** The service worker of dist/ */
  worker: Worker;
  storage: ExtensionStorage;
  /** Closes the browser and deletes its profile and its copy of the extension */
  close: () => Promise<void>;
}

/** The next patch version: the update in place goes to a version the service worker can be told by */
const nextPatch = (version: string): string => {
  const [major, minor, patch] = version.split('.').map(Number);
  return `${String(major)}.${String(minor)}.${String(patch + 1)}`;
};

/**
 * Installs the test build, where Chrome grants every host to grant at install, then updates it in
 * place to dist/ at the next patch version (updateExtensionInPlace): dist/'s manifest does not list
 * them, and Chrome keeps each grant under `optional_host_permissions`, as after the user's grant
 * from Settings. On a profile and a copy of the extension of its own.
 */
export async function launchWithOptionalGrant(): Promise<OptionalGrantInstall> {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'playwright-hosts-to-grant-profile-'));
  const extensionPath = await fs.mkdtemp(path.join(os.tmpdir(), 'playwright-hosts-to-grant-extension-'));
  let version = '';
  copyDistWithManifest(HOSTS_TO_GRANT_EXTENSION_PATH, extensionPath, (manifest: TestBuildManifest) => {
    version = manifest.version;
    return manifest;
  });
  const context = await launchExtensionContext(profile, extensionPath);
  const close = async (): Promise<void> => {
    await context.close();
    await fs.rm(profile, { recursive: true, force: true });
    await fs.rm(extensionPath, { recursive: true, force: true });
  };
  try {
    const installed = (await waitForBackgroundTarget(context)) as Worker;
    const extensionId = new URL(installed.url()).host;
    // The first install's records land before the update, not over the test's seed
    await waitForFirstInstallRecords(createStorageController(installed));
    const worker = await updateExtensionInPlace(context, extensionId, extensionPath, nextPatch(version));
    return { context, extensionId, worker, storage: createStorageController(worker), close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Takes the grant of a host back with the call Settings makes (revokeHostGrant of src/services/hostGrants.ts) */
export async function revokeAsSettingsDoes(worker: Worker, hostname: string): Promise<void> {
  expect(await worker.evaluate((origin) => chrome.permissions.remove({ origins: [origin] }), grantOrigin(hostname)), `Chrome removes the grant of ${hostname}`).toBe(true);
  expect(await worker.evaluate((origin) => chrome.permissions.contains({ origins: [origin] }), grantOrigin(hostname))).toBe(false);
}
