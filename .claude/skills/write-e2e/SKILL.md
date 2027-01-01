---
name: write-e2e
description: Write, debug or review a Playwright end-to-end test of the extension, from exploring the built extension in a terminal to proving the test fails without the change. Use when adding or changing a spec of tests/e2e, or when one fails; in French "écris un test e2e", "le test e2e casse", "test end-to-end".
---

# Write an end-to-end test

Run `npx playwright cli`, not a global `playwright-cli`: it is the version `package.json` pins.

## 1. Decide what the test proves

Start from one acceptance criterion of the ticket, in the user's terms, never from the code you just wrote: a test read off the code agrees with its bugs.

Write it in Vitest when jsdom can prove it. An end-to-end test is for what only a real Chrome shows: the built content script in a page, the service worker, permissions, real focus and keyboard, what is drawn.

Search `tests/e2e` for the screen first. A new assertion in an existing test costs nothing; a new test launches a browser, about 4.5 s on CI.

## 2. Read only your part of the docs

`docs/testing/README.md` says which file covers your zone. Those files are long: `grep -n` them for the component, the helper or the Platform, and read the lines you find.

The traps met most:

- import `test` and `expect` from `tests/e2e/fixtures/extension.ts`, not from Playwright: that is what fails a test on an error of the extension;
- seed through the `storage` fixture before you open a page; without it the popup opens on the Welcome;
- reuse the page objects of `tests/e2e/pages/` and the helpers of `tests/e2e/utils/`;
- wait for `animationsDone(page)` before the first action on a sheet that enters, and hover through `tests/e2e/utils/hover.ts`.

## 3. Explore the built extension

```bash
npm run build
npx playwright cli open chrome://extensions
npx playwright cli --raw eval "async () => (await chrome.developerPrivate.getExtensionsInfo())[0].id"
npx playwright cli goto chrome-extension://<id>/src/popup.html
npx playwright cli resize 400 500
npx playwright cli snapshot
```

An empty answer to the third command means `dist/` is missing: build, then open again.

Each action prints its Playwright code, with a role locator to keep in the test. Seed the page with `npx playwright cli eval "() => chrome.storage.local.set({ ... })"`, then `reload`. The side panel is `src/sidepanel.html`, at 320 x 600.

The profile stays in `.playwright-cli/profile` from one session to the next. To start from a first install, close, delete that folder, and open again. End with `npx playwright cli close`.

## 4. Write it

- One behavior per test; its title says what the user gets.
- Assert what the user sees or what is stored, with assertions that wait (`await expect(locator)...`). No `waitForTimeout` to let something happen; one is fair only to show that nothing happens.
- Run a test in light and dark only if it reads what is drawn: a color, a contrast, a focus ring. Where the keyboard goes, what is saved and what is announced do not depend on the theme: loop over `ONE_THEME` (`tests/e2e/utils/themes.ts`), light alone. `E2E_BOTH_THEMES=1` adds their dark screenshots for a pull request.
- Same for the surfaces: the popup and the side panel both, only when the width or the surface changes the result.

## 5. Prove it

Show the test red without the change: run it on `main`'s code, or undo the line of the fix. Say which in the pull request. A test never seen red proves nothing.

```bash
npx playwright test <spec> -g "<title>"
npx playwright test --last-failed
```

Do not start two runs in one checkout: each rebuilds `dist/`.

## 6. When it fails

1. Read the trace: `npx playwright trace open <trace.zip>`, the path is in the output, then `npx playwright trace errors` and `npx playwright trace actions`. For a red pull request, `scripts/ci-failed-log.sh <PR>`.
2. Still unclear: run `npx playwright test <spec> -g "<title>" --debug=cli` in the background. It pauses and prints a session name; `npx playwright cli attach <session>`, then `npx playwright cli -s=<session>` with `step-over`, `pause-at <file>:<line>`, `tab-list` or `snapshot`. The first tab is often blank: `tab-select` the extension's. `resume` at the end, so that no run stays behind.
3. Decide whether the test or the extension is wrong. Never skip the test, loosen its assertion or raise its timeout to get green.

## Done

The test is green, was seen red without the change, and `npm run lint:changed` and `npm run typecheck` pass.
