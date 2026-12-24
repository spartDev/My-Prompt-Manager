/**
 * Chrome's prompt for an optional host permission, answered Allow ahead of time (My-Prompt-Manager-v3hk).
 *
 * Playwright can neither show nor answer the prompt `chrome.permissions.request` opens: an
 * unanswered request stays pending. chrome://extensions can record a host as allowed by the user
 * (`chrome.developerPrivate.addHostPermission`). That grants nothing yet, `chrome.permissions.contains`
 * stays false, but a later `chrome.permissions.request` for that host resolves true with no prompt.
 * A spec that allows both schemes of a host therefore sees the extension granted exactly the origins
 * it asks for, as when a person accepts the prompt, and none it does not ask for.
 */
import { type BrowserContext, expect } from '@playwright/test';

import type { CustomSite } from '../../../src/types';

/** The part of chrome.developerPrivate this uses: chrome://extensions has it, @types/chrome does not */
interface DeveloperPrivate {
  addHostPermission: (extensionId: string, host: string) => Promise<void>;
  removeHostPermission: (extensionId: string, host: string) => Promise<void>;
}

/** Runs `act` on the hosts given, in a page of chrome://extensions */
async function inExtensionsPage(context: BrowserContext, extensionId: string, act: keyof DeveloperPrivate, hosts: string[]): Promise<void> {
  const extensions = await context.newPage();
  try {
    await extensions.goto('chrome://extensions');
    await extensions.evaluate(async ({ id, call, origins }) => {
      const developerPrivate = (chrome as unknown as { developerPrivate: DeveloperPrivate }).developerPrivate;
      for (const origin of origins) {
        await developerPrivate[call](id, origin);
      }
    }, { id: extensionId, call: act, origins: hosts });
  } finally {
    await extensions.close();
  }
}

/** Records each origin of `origins` as one the user allows when the extension asks for it */
export async function allowSiteAccessWhenAsked(context: BrowserContext, extensionId: string, origins: string[]): Promise<void> {
  await inExtensionsPage(context, extensionId, 'addHostPermission', origins);
}

/** Has Chrome grant these origins, as after the user's Allow: asked from a page of the extension opened for it, then closed */
export async function giveSiteAccess(context: BrowserContext, extensionId: string, origins: string[]): Promise<void> {
  await allowSiteAccessWhenAsked(context, extensionId, origins);
  const page = await context.newPage();
  try {
    await page.goto(`chrome-extension://${extensionId}/manifest.json`);
    expect(await page.evaluate((asked) => chrome.permissions.request({ origins: asked }), origins), 'Chrome grants the origins').toBe(true);
  } finally {
    await page.close();
  }
}

/**
 * Has Chrome grant the access each of these Custom sites that is on was given when the user added it: the row, in
 * Settings, of a site stored without it says that its access is off, with a switch of its own (My-Prompt-Manager-tr4z)
 */
export async function giveAccessToSites(context: BrowserContext, extensionId: string, sites: readonly CustomSite[]): Promise<void> {
  const origins = sites.filter(({ enabled }) => enabled).map(({ hostname }) => `https://${hostname}/*`);
  if (origins.length > 0) {
    await giveSiteAccess(context, extensionId, origins);
  }
}

/** Takes the access to a site back, as the person does in the extension's page of chrome://extensions */
export async function removeSiteAccess(context: BrowserContext, extensionId: string, origin: string): Promise<void> {
  await inExtensionsPage(context, extensionId, 'removeHostPermission', [origin]);
}
