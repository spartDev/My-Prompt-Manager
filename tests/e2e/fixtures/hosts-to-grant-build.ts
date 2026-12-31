/**
 * The test-only build the specs of the hosts to grant load (tickets My-Prompt-Manager-1c88 and
 * My-Prompt-Manager-j74b), and the grant and revoke the user gives there.
 *
 * copilot.com (Copilot) and copilot.cloud.microsoft (Microsoft 365 Copilot) are hosts to grant: the
 * user grants each from the Site settings, through the optional host permission
 * (`optional_host_permissions` in manifest.json, src/services/hostGrants.ts). Chrome grants that only
 * through its permission prompt, which Playwright can neither show nor accept.
 *
 * So the global setup copies dist/ to dist-e2e-hosts-to-grant/ and adds both hosts to the copy's
 * `host_permissions`, as custom-site-build.ts does for its test origin: Chrome grants them when it
 * loads the copy. tests/e2e/utils/hostGrants.ts then takes a grant away and gives it back as
 * chrome://extensions does (setHostGrant), or updates the copy in place to dist/, where Chrome keeps
 * each grant as an optional one, as after the user's grant from Settings (launchWithOptionalGrant).
 * Everything after that (the service worker's injection, HOST_GRANT_CHANGED, GET_HOST_GRANT, the
 * content script) runs as built. Only that one manifest field differs from dist/.
 *
 * dist/ itself holds no grant there: the spec that proves nothing runs before the grant loads it.
 */
import path from 'node:path';

import { allHostsToGrant } from '../../../src/config/platforms';
import { copyDistWithManifest } from './dist-copy';

export const HOSTS_TO_GRANT_EXTENSION_PATH = path.resolve(process.cwd(), 'dist-e2e-hosts-to-grant');

/** The origin the extension asks Chrome for, as grantOrigin of src/services/hostGrants.ts */
export const grantOrigin = (hostname: string): string => `https://${hostname}/*`;

/** Copies the build in `dist` to HOSTS_TO_GRANT_EXTENSION_PATH, with every host to grant in its host_permissions */
export function buildHostsToGrantExtension(dist: string): void {
  copyDistWithManifest(dist, HOSTS_TO_GRANT_EXTENSION_PATH, (manifest) => ({
    ...manifest,
    host_permissions: [...(manifest.host_permissions ?? []), ...allHostsToGrant().map(grantOrigin)]
  }));
}
