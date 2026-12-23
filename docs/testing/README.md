# Testing Guide

How the tests are set up and run, and the gotchas the config files do not explain.

---

## Two suites

| Suite | Runner | Where | Command |
|-------|--------|-------|---------|
| Unit and component | Vitest + React Testing Library | `__tests__/` folders next to the code under `src/`, plus `src/test/` | `npm test` |
| End-to-end | Playwright, Chromium with the built extension loaded | `tests/e2e/` | `npm run test:e2e` |

Other commands: `npm run test:coverage` (what CI runs, with the coverage threshold), `npm run test:ui`, `npx vitest <path>` for one file. "Done means green" in `AGENTS.md` lists the checks a change must pass.

## Which file to read

Read this index, then only the file of your ticket's zone.

| File | Read it when you |
|------|------------------|
| [unit.md](unit.md) | write or run a Vitest test: what `npm run typecheck` checks, the test environment, what `src/test/setup.ts` gives every test, the helpers, time and load |
| [property-tests.md](property-tests.md) | write a property-based test (fast-check), or replay one from its seed |
| [guardrails.md](guardrails.md) | change a guardrail test, or a file one reads (the docs' paths, Admission, the launch state, Notification durations, the manifest, Renovate, raw colors, tokens and contrast, the ViewHeader scroll container, the files Tailwind scans for `src/popup.css` (its `@import` and `@source`, or a `content` added to `tailwind.config.js`), modal dialogs, the `typecheck` script, its tsconfigs and the test files the runners collect) |
| [e2e.md](e2e.md) | write or run any Playwright test: the harness, the extension-errors guard, the Platform stand-in pages of the content tests, hover (`readWhileHovering`), the Website URL field of a custom site (`fillAddress`), a span compared with a timer (`performance.now()`), a time limit for every `toPass()`, Linux fonts, accessibility, Notifications, layout, the Welcome's motion, visual and measures |
| [e2e-focus-rings.md](e2e-focus-rings.md) | assert a focus ring as drawn, or emulate forced colors; read it with e2e.md |
| [e2e-keyboard.md](e2e-keyboard.md) | assert where the keyboard goes after Try again, Undo, Keep both, a closed editor, a moved card, a Notification's room opening or a resize across 360px, as a Dropdown menu opens and closes, and with a key held or Tab in it; read it with e2e.md |
| [e2e-locks.md](e2e-locks.md) | hold a write in a Playwright test: busy buttons, Share while busy, a deletion or an Undo while its write runs; read it with e2e.md |
| [e2e-storage.md](e2e-storage.md) | test stored data end to end: shared ids, Backups, Import, the quota, a read that fails; read it with e2e.md |
| [live-check.md](live-check.md) | change `src/content`: `npm run live:check` on the live Platforms, and `--cdp` in your own signed-in browser |
| [welcome-by-hand.md](welcome-by-hand.md) | check the Welcome by hand: a test install, an update, Debug mode, the twelve scenarios |
| [ci.md](ci.md) | read what CI runs, or a red pull request (`scripts/ci-failed-log.sh`) |
