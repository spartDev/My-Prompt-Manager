// @vitest-environment node
/**
 * The hosts of manifest.json stay those of 1.9.0, and its API permissions are 1.9.0's less
 * `activeTab`. Chrome counts a host the installed version did not have, in host_permissions or in a
 * content script's matches, as a permission increase: an update from the Chrome Web Store then
 * disables the extension for every user, until each one accepts the new permission in a dialog that
 * also offers Remove, which deletes their Library. A new API permission that shows a warning, such as
 * "history", does the same. One without a warning does not, but `permissions` is pinned whole, so that
 * the owner decides each one. A removal never disables the extension: the update takes nothing the
 * user has to accept.
 * Proven on 2026-11-20 with packed 1.9.0 and 2.0.0 builds (ticket My-Prompt-Manager-totf), which is
 * why 2.0.0 left copilot.cloud.microsoft out (ticket My-Prompt-Manager-j74b brings it back through
 * the optional host permission the user grants).
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');

/** host_permissions and the content script matches of manifest.json at v1.9.0, which v2.0.0 and v2.0.1 keep */
const HOSTS_OF_1_9_0 = [
  'https://claude.ai/*',
  'https://chatgpt.com/*',
  'https://gemini.google.com/*',
  'https://www.perplexity.ai/*',
  'https://chat.mistral.ai/*',
  'https://copilot.microsoft.com/*',
  'https://m365.cloud.microsoft/*'
];

/**
 * permissions of manifest.json: the five of v1.9.0, v2.0.0 and v2.0.1 less `activeTab`, which the owner
 * dropped on 2026-12-07 (ticket My-Prompt-Manager-79h7). Every injection, the toolbar click's
 * included, first checks the host permission of the tab's site, which the hosts above grant at
 * install: tests/e2e/content/toolbar-click-injection.spec.ts shows the click adding the Prompts button
 * without activeTab. Only the click on the http page of a Custom site granted https alone is lost with
 * it: a site added by an address or a configuration code with v2.0.1 or earlier, or one added since by an
 * address typed with no scheme, which is read as https. Since ticket My-Prompt-Manager-v3hk, a site whose
 * address starts with http://, or that comes from a configuration code, is asked for http. Dropping
 * activeTab costs nothing on update: a removal never disables the extension, while an addition disables
 * it when it shows a warning, as every host does.
 */
const PERMISSIONS_WITHOUT_ACTIVE_TAB = ['storage', 'tabs', 'sidePanel', 'scripting'];

const NEEDS_THE_OWNER =
  'A host or an API permission added here disables the extension on update for every user until they accept it (ticket My-Prompt-Manager-totf). ' +
  'Changing these lists needs the owner\'s decision: ask before you change them, and update HOSTS_OF_1_9_0 or PERMISSIONS_WITHOUT_ACTIVE_TAB only once they have decided';

describe('manifest.json hosts and permissions: a new one disables the extension on update for every user (ticket My-Prompt-Manager-totf)', () => {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')) as {
    permissions: string[];
    host_permissions: string[];
    content_scripts: Array<{ matches: string[] }>;
  };
  const sorted = (values: readonly string[]) => [...values].sort();

  it('host_permissions equals 1.9.0\'s', () => {
    expect(sorted(manifest.host_permissions), NEEDS_THE_OWNER).toEqual(sorted(HOSTS_OF_1_9_0));
  });

  it('each content script matches 1.9.0\'s hosts', () => {
    expect(manifest.content_scripts.length, NEEDS_THE_OWNER).toBeGreaterThan(0);
    for (const script of manifest.content_scripts) {
      expect(sorted(script.matches), NEEDS_THE_OWNER).toEqual(sorted(HOSTS_OF_1_9_0));
    }
  });

  it('permissions equals 1.9.0\'s less activeTab', () => {
    expect(sorted(manifest.permissions), NEEDS_THE_OWNER).toEqual(sorted(PERMISSIONS_WITHOUT_ACTIVE_TAB));
  });
});
