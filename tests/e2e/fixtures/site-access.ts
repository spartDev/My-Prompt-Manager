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
import type { BrowserContext } from '@playwright/test';

/** The part of chrome.developerPrivate this uses: chrome://extensions has it, @types/chrome does not */
interface DeveloperPrivate {
  addHostPermission: (extensionId: string, host: string) => Promise<void>;
}

/** Records each origin of `origins` as one the user allows when the extension asks for it */
export async function allowSiteAccessWhenAsked(context: BrowserContext, extensionId: string, origins: string[]): Promise<void> {
  const extensions = await context.newPage();
  try {
    await extensions.goto('chrome://extensions');
    await extensions.evaluate(async ({ id, hosts }) => {
      const developerPrivate = (chrome as unknown as { developerPrivate: DeveloperPrivate }).developerPrivate;
      for (const host of hosts) {
        await developerPrivate.addHostPermission(id, host);
      }
    }, { id: extensionId, hosts: origins });
  } finally {
    await extensions.close();
  }
}
