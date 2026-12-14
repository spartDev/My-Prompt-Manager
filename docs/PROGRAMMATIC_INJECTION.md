# Programmatic Content Script Injection

How the content script reaches a tab: what `manifest.json` grants, when the service worker injects the script itself (`ContentScriptInjector` in `src/background/background.ts`), and how a Custom site gets its host permission. Before this design the manifest held `<all_urls>` in `host_permissions` and in the content script's `matches`. Now it holds the Platforms' hosts, and the extension asks for any other site at run time.

## The manifest

- `host_permissions` and the `matches` of the one content script list the same seven hosts: claude.ai, chatgpt.com, gemini.google.com, www.perplexity.ai, chat.mistral.ai, copilot.microsoft.com and m365.cloud.microsoft. Chrome injects `src/content/index.ts` into them at `document_idle`, in the top frame only (`all_frames: false`). The seven Platforms of `src/config/platforms.ts` are on by default.
- `permissions`: `storage`, `activeTab`, `tabs`, `sidePanel`, `scripting`.
- `optional_host_permissions`: `https://*/*` and `http://*/*`. A Custom site's origin is requested from these at run time.
- `web_accessible_resources`, for `https://*/*` and `http://*/*`, lists by name pattern the chunks the content script imports. Chrome serves a chunk to a Custom site's page only if it is listed there, while crxjs lists every chunk for the Platforms' hosts itself. `npm run build` checks the list: `postbuild` runs `scripts/custom-site-chunks.mjs`, which fails on a chunk no pattern matches. `tests/e2e/content/custom-site-chunks.spec.ts` asks Chrome for each chunk.

**The hosts and permissions are pinned.** `src/test/guardrails/manifestHosts.test.ts` holds `host_permissions`, the `matches` and `permissions` equal to those of 1.9.0, the Release on the Chrome Web Store. If an update adds a host, or a permission that shows a warning, Chrome disables the extension for every user until each one accepts the change (ticket My-Prompt-Manager-totf). A change to these lists therefore needs the owner's decision. A new host is reached through the optional host permission the user grants, as ticket My-Prompt-Manager-j74b, still open, plans for copilot.cloud.microsoft.

## ContentScriptInjector

The service worker holds one `ContentScriptInjector`, named `injector`. It tracks tabs in `injectedTabs` (a `Set<number>`) and the injections in progress in `injectionPromises` (a `Map<number, Promise<void>>`).

### What calls it

- `chrome.tabs.onUpdated`, with `status: 'complete'` and a URL: `injectIfNeeded(tabId)`. `chrome.tabs.onRemoved` calls `cleanup(tabId)`, which forgets the tab.
- `chrome.runtime.onInstalled`, at an install and at an update: `injectIntoOpenTabs` (see [Site settings](#site-settings)).
- `chrome.action.onClicked`: `forceInjectContentScript(tab.id)`. Chrome fires this event only in side panel mode, the default, where `updateActionBehavior` sets the action's popup to `""`. A second `onClicked` listener opens the side panel. In popup mode Chrome opens the popup instead, and the click injects nothing.
- A `REQUEST_INJECTION` message: `forceInjectContentScript`. `handleRequestInjection` answers `success: true` once the call returns, even when the injection failed, because `forceInjectContentScript` reports a failure in its result instead of throwing.
- The Element picker: `forceInjectContentScript`, when the tab has no content script yet.

### What `injectIfNeeded` checks, in order

1. A second call for a tab that is already being injected gets the pending promise (`injectionPromises`).
2. A tab in `injectedTabs` is trusted on a Platform. On a Custom site, the page marker is read again, since a reload clears it.
3. `isRestrictedUrl` skips `chrome://`, `chrome-extension://`, `moz-extension://`, `edge-extension://`, `about:`, `data:`, `file://` and `ftp://` pages.
4. `shouldInjectForSite` checks the host permission first: `hasPermissionForHostname` asks `chrome.permissions.contains` for `https://<host>/*`, then `http://<host>/*`. Then it checks the Site settings: `isHostnameEnabled(await readSiteSettings(), hostname)` of `src/services/siteSettings.ts`, the same rule the content script applies when it starts.
5. `injectContentScript` checks the permission again and throws `No permission to inject into <host>` without it. It probes the tab (`canInjectIntoTab`), and when the probe fails (a restricted URL, a tab still loading, or a test script Chrome refuses) throws its own message, `Cannot inject into tab <id> for <host> - tab access denied`, not one of Chrome's. It reads the page marker (`isContentScriptInjected`), and only then runs `chrome.scripting.executeScript` with the loader file. The marker is `window.__promptLibraryInjected`, which `src/content/index.ts` sets. When the marker is missing, `isContentScriptInjected` also removes the icons and Prompt selectors an earlier injection left behind.

`_injectIfNeededInternal` swallows every failure. `forceInjectContentScript` skips steps 1, 2 and 4: it forgets the tab and calls `injectContentScript`, so the permission check, the probe and the marker still apply, and the probe's `canInjectIntoTab` refuses a restricted URL as step 3 does. It returns `{ success, error }`.

Whatever the caller, the click included, `injectContentScript` requires the host permission that `chrome.permissions.contains` reports for the tab's hostname, on either scheme (`hasPermissionForHostname`, ticket My-Prompt-Manager-qsy6). Chrome itself runs a script only in a page whose own origin is granted, scheme included: `https://<host>/*` does not reach `http://<host>/`. So a Custom site is granted the scheme of its address (ticket My-Prompt-Manager-v3hk, see [Host permission for a Custom site](#host-permission-for-a-custom-site)). The click therefore injects on a Platform, or on a page of a Custom site whose origin the user granted. Elsewhere it fails with the permission error, or at the probe on a page of a scheme the site was not granted, unless activeTab, while the manifest declares it, lets the click reach that tab.

### Site settings

The service worker decides whether a tab gets the content script from the Site settings, read with
`readSiteSettings()` and `isHostnameEnabled()` of `src/services/siteSettings.ts`, the same rule the
content script applies when it starts. The content script then follows the key in storage
(`onSiteSettingsChanged()`): it starts on its site when a change turns the site on, stops when one
turns it off, and starts over when the Custom site of its hostname changes. No surface sends the tabs
a message for it.

That needs a content script in the tab. A Platform's tabs get one from the manifest when they load,
on or off. A tab left open across an extension update while its Platform was off keeps only the old
script, which no longer receives storage changes. It gets a fresh one from a click on the extension
icon in side panel mode, or from an icon placement repair pick. Chrome runs the manifest's content
scripts only in pages loaded after the extension, so at a first install and at an update the service
worker injects one into each open tab of a site that is on (`injectIntoOpenTabs`, from
`chrome.runtime.onInstalled`): a chat open before the install answers `//` without a reload, as the
Welcome tells a new user it will.

Adding a Custom site asks the service worker to inject into its open tabs (`REQUEST_INJECTION` from
`AddCustomSiteForm`). Importing a site configuration does not, so its open tabs get the script on
their next page load. A Custom site that was off when its tab loaded has no script unless one was
injected since: in side panel mode (the default) a click on the extension icon injects one into its
tab, and so does the Element picker. Turning its switch back on injects nothing into a tab whose
origin was granted already: such a tab with no content script starts on the next page load. A tab
whose origin the switch-on gets granted is injected at once (`REQUEST_INJECTION` from
`requestOpenTabOrigins`, see [Host permission for a Custom site](#host-permission-for-a-custom-site)).

## Host permission for a Custom site

Each request goes through `src/hooks/useSitePermissions.ts`. `requestPermissionForOrigin` calls `chrome.permissions.request` and returns `false` on a refusal. After a grant it sends `REQUEST_PERMISSION`: the service worker requests the origins again, records them under `grantedPermissions` in `chrome.storage.local` (nothing reads that list), and runs `injectIfNeeded` on the matching tabs. That request of the service worker passes only within the user activation of the click that started it, 5 s: when the person answers Chrome's prompt later, it fails with "This function must be called during a user gesture", and injects nothing (follow-up My-Prompt-Manager-uyew). The grant stands, so the form and the switch-on ask for their tabs' injection themselves, with `REQUEST_INJECTION`, which needs no user activation.

**The scheme rule** (ticket My-Prompt-Manager-v3hk). Chrome grants a host per scheme, and runs the content script only in a page whose own origin is granted, so each request names the scheme the site is used on:

- An address asks for its own scheme and hostname, with every port and path: `http://localhost:3000/chat` asks for `http://localhost/*` (`originPatternOf`). Never the port: `hasPermissionForHostname` asks for `http://<host>/*`, which means every port, and a grant of `http://<host>:3000/*` alone does not contain it, so the page would get no Prompts button. A Custom site is stored by hostname and applies to every port of it.
- A hostname with no address, as a configuration code names it, asks for `https://<host>/*` and `http://<host>/*` in one request (`hostnameOriginPatterns`). Chrome's prompt names the host alone, the same for one scheme or both.

Before this rule the form and the import asked for `https://<host>/*` whatever the address, so a site served over `http` (a chat UI on `localhost` or a LAN host) never got its Prompts button on load.

- **Adding a site** (`src/components/settings/AddCustomSiteForm.tsx`) requests the origin of the address typed. An address that starts with `http:` or `https:`, slashes or not (`http:example.com`, as Chrome reads it), or with another scheme and a slash or a backslash, in any case (`Http://`, `FTP://`, the typos `https:/` and `http:\\`, and `chat.example.com:/x`, whose scheme is `chat.example.com` for Chrome too), is read with it, and the form refuses any scheme but `http` and `https` with "Please enter a valid URL"; one that does not, such as `httpbin.org`, `localhost:3000` or `sms:123`, is `https`. The form gives the same refusal to an address whose hostname is `http` or `https`, a trailing dot dropped (`https.//example.com`, its colon typed as `.`, would be the site `https.`), as a scheme typed without its colon makes (`https//example.com` would be the site `https`), with or without a scheme of its own (a pasted `http://https://example.com` has the hostname `https` too); to an address with no scheme of its own, as a typo has, whose hostname is another common scheme's name, `ftp`, `ws`, `wss` or `file`, a trailing dot dropped (`ftp//example.com` would be the site `ftp`), while with a scheme such a host is a site (`https://ws/chat`, or `https://ws./`, Samoa's top-level domain); and to one whose hostname holds a character other than letters, digits, `-`, `.` and `_`, a bracketed IPv6 address aside, as a colon typed as `;` or `,` makes (`https;//example.com`). While Chrome asks, and while the site is saved, Add Site is busy and keeps the keyboard, and "Add a custom site", Cancel and Pick Element wait with it: a press on any of them does nothing, so none asks Chrome again (Loading State in `docs/DESIGN_GUIDELINES.md`, My-Prompt-Manager-klsg, My-Prompt-Manager-tsut). That holds for these four alone, and only while Settings stays open: the busy state, held by `SiteIntegrationSection`, leaves with Settings, and nothing else waits for an open request. So other ways can still ask Chrome a second time, and are open: Import Configuration or Replace & Import, after an export that falls back to the import field swaps the form for the import drawer (My-Prompt-Manager-d24h); and Settings left and opened again while Add Site waits, Add Site pressed while Pick Element's start or a Custom site's switch waits for Chrome, Pick Element pressed while a switch waits, or a switch turned on while Add Site or Pick Element's start waits, a switch asking Chrome when one of its site's open tabs has an origin Chrome has not granted (My-Prompt-Manager-nzbl). When Chrome refuses the permission, the form shows "Permission denied. Cannot add custom site without permission." beside Add Site no sooner than 300 ms after the press, and saves nothing. Granted, the form waits for `SettingsView` to save the site: a save that fails shows "Couldn't save the site. Please try again." there, the form open with the address (My-Prompt-Manager-0qbx). Once the site is saved, it sends `REQUEST_INJECTION` for each open tab of the hostname.
- **Importing a configuration** (`handleConfirmImport` in `src/components/settings/SiteIntegrationSection.tsx`) requests both schemes of the code's hostname. That is a wider grant than the `https` alone it asked for before, for every imported site, served over `http` or not: a configuration code carries a hostname and no scheme, and asking for `https` alone left an `http` site without its button. On a refusal it shows "Permission denied. Please allow access to the site and try again."
- **Turning a Custom site on** (`handleCustomSiteToggle` in `SiteIntegrationSection.tsx`, then `requestOpenTabOrigins`), once the change is saved, requests the origin of each open tab of its hostname that is not granted yet. It requests nothing when there is none; when the save failed, which leaves the site off; or when another surface removed the site before the change had the Site settings lock, which leaves nothing to turn on (My-Prompt-Manager-yizu). `SettingsView`'s `changeSettings` resolves with the Site settings as the change saved them, or null when it failed, and the switch asks only when they hold the site as on (`enabledCustomSite`). After a grant it sends `REQUEST_INJECTION` for each of those tabs, so the page gets its Prompts button with no reload however late the person answers Chrome's prompt. A site added before the scheme rule holds `https` alone even for an `http` address: with its page open, turning its switch off and on again asks for that page's origin. The same goes the other way: a site added by its `http` address, with one of its `https` pages open, or one whose `https` access was removed in chrome://extensions, asks for `https://<host>/*`.
- **The Element picker** (`src/hooks/usePickerWindow.ts`) checks, then requests, `<protocol>//<host>/*` for a tab outside `BUILT_IN_ORIGINS`. That list holds claude.ai, chatgpt.com, www.perplexity.ai and chat.mistral.ai; the other three Platforms pass the check through the manifest's grant. On a refusal it throws "Permission denied. Please grant access to use the element picker on this site.", which the form shows as an alert that describes Pick Element (My-Prompt-Manager-b5qn).
- **An icon placement repair pick** (`src/hooks/useIconPlacementRepairs.ts`) asks for no permission: it starts the picker on a Platform's tab.

Nothing watches for a permission the user revokes in Chrome: each injection asks `chrome.permissions.contains` again.

## The loader file

`injectContentScript` runs the loader the manifest names, the first file of its first content script (crxjs writes it as `assets/index.ts-loader-<hash>.js`). `getContentScriptFilename` fetches that file first. When the fetch fails it logs a warning and throws `STALE_BUILD_ERROR`, which asks the user to reload the extension in `chrome://extensions`.

Chrome reads the manifest once, when it loads the extension. A rebuild writes the loader under a
new hashed name, so until the extension is reloaded the manifest names a file that is gone; the
error asks for that reload (`tests/e2e/content/picker-stale-build.spec.ts`).

## Errors

`classifyInjectionError` sorts a failure by its message. `injectContentScript` logs by type, then rethrows every type:

| Type | The message holds | `injectContentScript` |
|---|---|---|
| `orphaned_tab` | `tab access denied`, within 10 s of the service worker's start (`ORPHANED_TAB_DETECTION_WINDOW_MS`) | logs nothing; adds the tab to `orphanedTabs` |
| `permission` | `No permission to inject into` | logs nothing |
| `tab_access_denied` | `tab access denied`, after those 10 s | `Logger.warn` |
| `network` | `interrupted by user` | logs nothing |
| `tab_closed` | `No tab with id` (the tab closed during the injection) | logs nothing |
| `security` | `violates CSP` | `Logger.error` |
| `unknown` | anything else, `STALE_BUILD_ERROR` included | `Logger.error` |

`forceInjectContentScript` classifies the error again for its `error` text. For `permission`, `orphaned_tab`, `tab_access_denied` and `tab_closed` it returns a message of its own and logs nothing more. For the other types it returns the error's message and logs it with `Logger.error`, so a `network` failure is logged once, and a `security` or `unknown` one twice.

## Tests

- `src/background/__tests__/background.injector.test.ts`: injection with and without the permission, restricted URLs, a Custom site on, off or malformed, `cleanup`, and the error classification.
- `src/background/__tests__/background.update.test.ts`: the injection into open tabs at an install and at an update, a Platform the user turned off left out, and a tab that already has the script left as it is.
- `src/test/guardrails/manifestHosts.test.ts`: the pinned hosts and permissions.
- `src/components/settings/__tests__/AddCustomSiteForm.test.tsx`: the permission request when a Custom site is added, its scheme and hostname for each kind of address, its scheme read in any case, an address of another scheme refused, an address whose hostname is a scheme's name or holds a character no hostname has refused, the URL error announced as an alert, with the field marked invalid and described by it, the permission's refusal, held 300 ms from the press while Add Site stays busy, `aria-disabled` and never `disabled`, with Cancel and Pick Element waiting and the fields `readOnly`, its reason beside Add Site, a save that fails after the grant named as such, the address not marked, and the Pick Element error as an alert that describes Pick Element, with "Picking..." `aria-disabled` and never `disabled`.
- `src/hooks/__tests__/useSitePermissions.test.ts` and `src/components/settings/__tests__/SiteIntegrationSection.test.tsx`: the scheme rule, the import's request for both schemes, and the request when a Custom site is turned on, with the injection into its tabs once granted and no request after a save that failed; "Add a custom site" waiting while Add Site waits, a press on it asking Chrome nothing, and the keyboard on the switch of the site added once the form closes. `src/components/__tests__/SettingsView.test.tsx`: that request waits for the save, and a failed save makes none, nor a site another surface removed before the change had the Site settings lock; a site added by hand that cannot be saved keeps the form open with its address, and one saved closes it with the keyboard on its switch; a configuration code whose Replace & Import cannot be saved keeps the preview open and never says "Configuration imported": the Notification "Couldn't import configuration" (its sub "Please try again.") and "Failed to import configuration. Please try again." in the import drawer both show under the preview, which stays open over them, and a screen reader announces both, as alerts (My-Prompt-Manager-xcyv).
- On the built extension: `tests/e2e/content/injection.spec.ts` (the manifest's content script on the Platforms' stand-ins), `tests/e2e/content/custom-site-chunks.spec.ts`, `tests/e2e/content/picker-stale-build.spec.ts`, and `tests/e2e/content/custom-site-http.spec.ts`: a Custom site served over `http` on port 3000, added by its address and from a configuration code, gets its Prompts button on load, and one granted `https` alone gets it with no reload when turned on with its page open, Chrome answering at once or 8 s after the click. The request is made less than 5 s after the trusted click on the switch, within the user activation it gives (the test notes the click's time: Playwright's own calls into the page lend it user activation too, so `navigator.userActivation.isActive` alone would hold for a later request). With the 8 s answer the page has no user activation left when the answer comes, so the service worker's re-request after `REQUEST_PERMISSION` cannot pass, and the button comes from `REQUEST_INJECTION`. Playwright cannot answer Chrome's permission prompt: `allowSiteAccessWhenAsked` of `tests/e2e/fixtures/site-access.ts` allows the host's origins ahead of time from chrome://extensions, so Chrome grants exactly the origins the extension asks for, with no prompt.
- `tests/e2e/theme/site-integration.spec.ts`, on the built extension: `https//chat.example.com` refused in the popup and in the side panel, with the form's error, Chrome asked nothing and nothing saved, and the field marked invalid and described by the error, which Chrome gives a screen reader as an assertive alert; Add Site pressed with Enter while Chrome's prompt is held, the keyboard kept on it, never on the document, and on the idle Add Site once Chrome refuses, the reason in view beside it; "Add a custom site" and the fields waiting meanwhile, Chrome asked once; once granted, the keyboard on the switch of the site added; a site Chrome grants that storage cannot save, the form kept open with the address; Pick Element pressed with Enter, "Picking..." keeping the keyboard; the Pick Element error, Chrome refusing this page's origin, as an alert that describes Pick Element, and a second refusal a new alert; and, in the popup, `http:chat.example.com` and `https:chat.example.com`, with no slash, asking Chrome for that host over that scheme.

No test covers the `onUpdated` and `onClicked` listeners, or the guard against concurrent injections.
