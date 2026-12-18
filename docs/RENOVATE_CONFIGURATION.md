# Renovate

`renovate.json` is the reference for every value: schedule, limits, priorities, groups, automerge, release ages. This page keeps only what the file cannot say: why some rules exist, and how to check a change.

## Check a change to renovate.json

```bash
npm run lint:renovate
```

It runs Renovate's `renovate-config-validator --strict` on `renovate.json` as a repository config, from a pinned Renovate version, through `npx`: nothing is added to `package.json` dependencies. Exit 0 means valid; an unknown or deprecated option (`matchPackagePatterns`, `stabilityDays`…) exits 1. The first run downloads Renovate (about 3 minutes), later runs take about 3 seconds. The lines `RE2 not usable` and the `re2` stack trace are noise: Renovate falls back to `RegExp`. Renovate needs Node `^24.11`; a newer Node prints an `EBADENGINE` warning and still works.

The Renovate version is pinned by hand in the `lint:renovate` script of `package.json` (Renovate does not update `npx` arguments), and that is the only place that pins it: the dry run below reads it from there. Bump it when the validator rejects an option that the current Renovate docs list. At any bump, minor or patch included, check with the new version's preset resolver (`resolveConfigPresets`, `lib/config/presets/index.ts`) that the five presets of `extends` still set no automerge, then update the version the header of `src/test/guardrails/renovateAutomerge.test.ts` names: the test pins that list of presets but cannot resolve it. A new major also fails that test, which reads `packageRules` as the major of its `MODELLED_RENOVATE_MAJOR` does: read the new major's `lib/util/package-rules/` (`index.ts` and the matchers) and `lib/util/string-match.ts`, update the test where they changed, then that constant.

### See which PRs would automerge

A valid config can still automerge the wrong PR. A dry run on a copy of the repo shows each branch Renovate would open and whether it automerges. Run it from the repository root. It sets the version comments of the copy back to the .0 patch (`# v7.0.1` to `# v7.0.0`) so that updates exist:

```bash
(
  ver=$(node -p "require('./package.json').scripts['lint:renovate'].match(/renovate@([0-9][0-9A-Za-z.+-]*)/)[1]") || exit
  dir=$(mktemp -d) || exit
  trap 'rm -rf "$dir"' EXIT
  trap 'exit 130' INT TERM
  mkdir -p "$dir/.github" && cp -R .github/workflows "$dir/.github/" && cp renovate.json "$dir/"
  perl -pi -e 's/(# v\d+\.\d+\.)[1-9]\d*$/${1}0/' "$dir"/.github/workflows/*.yml
  cd "$dir"
  RENOVATE_PLATFORM=local RENOVATE_DRY_RUN=lookup RENOVATE_GITHUB_COM_TOKEN=$(gh auth token) LOG_LEVEL=trace LOG_FORMAT=json \
    npx -y --package "renovate@${ver:?}" renovate > renovate.log || echo "renovate exited $?"
  jq -cR 'fromjson? | select(.msg == "generateBranchConfig") | {branch: .config[0].branchName, automerge: (.config | all(.automerge)), files: (.config | map(.packageFile) | unique)}' renovate.log
)
```

Each line is one branch, so one PR. Renovate automerges a branch only when every update in it automerges (`all(.automerge)` is its rule). The copy keeps the edited version comments out of the checkout. It holds only `.github/workflows` and `renovate.json`, so the run checks the GitHub Actions rules and the disabled `renovate-config` npm rule (without it, the run lists `renovate/npm-12.x` and `renovate/pin-dependencies` for `renovate.json`'s `constraints.npm`); the other npm rules see no `package.json` and produce no branch. The token lets it look up action tags on GitHub; Renovate redacts it from the log. On a Node newer than `^24.11` it logs `Unsupported node environment` and exits 1 after a complete run: the block prints `renovate exited 1` and still lists the branches. The trace log weighs about 400 MB: the `trap` deletes `$dir` with it when the subshell ends, whether Renovate succeeds or fails, and an unreadable pin stops it before the copy. To test a major, add a line before `perl` that sets one comment back a major version (`# v7.0.1` to `# v6.0.0`).

## Why the rules exist

- **Groups**: packages that must move together (React and its types, Vite and its plugins, Vitest and its coverage, Tailwind and PostCSS) share a group so that one PR carries a consistent set.
- **`vite ecosystem (major)` group**: `@vitejs/plugin-react` follows Vite's major (6.x needs `vite ^8`), so neither can be installed alone. Their majors land in one PR.
- **Majors need approval and a human merge**: a major PR opens only once ticked in the Dependency Dashboard issue (`dependencyDashboardApproval`), so majors land when someone has time to read the migration guide, and it never automerges, GitHub Actions majors included. One exception to the ticking: Renovate's `vulnerabilityAlerts` default sets `dependencyDashboardApproval: false`, so a security fix that exists only in a new major opens its PR without being ticked; it still never automerges. The GitHub Actions automerge rule leaves majors out: its `matchUpdateTypes` lists only `minor`, `patch`, `pin`, `pinDigest` and `digest`, and not `bump`, which Renovate also matches for a major that is a bump. No order of the rules therefore automerges an action major, as #466 was. Majors come last in PR priority, except `@types/chrome`'s, which keep the higher priority of the `chrome types` rule: the priority rule of majors leaves `@types/chrome` out, so the order of the two rules does not decide it.
- **`constraints.npm: ^11` and the disabled `renovate-config` npm rule**: npm 12 breaks lockfile updates (npm/cli#9800, `EALLOWREMOTE`). The disabled rule keeps Renovate from bumping its own constraint. Remove both together, see beads `My-Prompt-Manager-67o`.
- **`lexical`, `@lexical/*` and `@preact/signals-core` are disabled**: the Perplexity and Microsoft 365 Copilot e2e stand-ins serve their CommonJS production build from `node_modules`, at the version perplexity.ai serves (0.41.0). Lexical 0.53 moved its files to `dist/` as ES modules and added `@lexical/internal`, which broke the fixture (PR #606). To move, follow `docs/testing/e2e.md` (bump the pins together, adapt `LEXICAL_SCRIPTS`), then remove the rule.
- **Automerge**: only devDependency patches and the minor, patch, pin and digest updates of GitHub Actions outside `release.yml`. Runtime dependencies, `@types/chrome` and `@crxjs/vite-plugin` change what runs in the extension and get a human merge. So do husky and lint-staged, the Git hooks: they run only on a developer's machine, as CI skips husky (`scripts/prepare.mjs`), so no check of their PR runs them. An action's rollback and its replacement get a human merge as well: a withdrawn release and another action's code are worth reading before they run in CI. A rollback (to an older release when the current one is gone from the registry, should `rollbackPrs` be turned on: it is off by default and here) joins `renovate/github-actions`, or `renovate/github-actions-release` in `release.yml`, and holds that PR for the human merge. A replacement (another action in its place) never joins a group branch in Renovate: it opens its own PR, `renovate/<action>-replacement` (`renovate/actions-checkout-replacement`), which every workflow's replacement of that action shares, `release.yml`'s included, and which is merged by hand. Renovate applies `packageRules` in order and a later rule wins, so an `automerge: false` rule loses once moved above an `automerge: true` rule that matches the same update. Each automerge rule therefore leaves out what must not automerge (`!@types/chrome` in `matchPackageNames`, `!.github/workflows/release.yml` in `matchFileNames`, only the update types it means in `matchUpdateTypes`) rather than count on a later `automerge: false`, and so do the rules that set a PR priority or a group (the priority of majors leaves out `@types/chrome`, the `github actions` group leaves out `release.yml`). `src/test/guardrails/renovateAutomerge.test.ts` moves each rule to every position and fails if a sampled update's automerge, PR priority or group changes, and checks the PR priority and group of the majors and of the GitHub Actions updates in and outside `release.yml`. It reads `renovate.json` alone, not its presets, so it also fails when `extends` gains a preset: one can set automerge where the test does not look (`:automergePatch` sets `patch: { automerge: true }`, which automerges every patch, runtime dependencies included). For the same reason it throws on a rule that holds `extends`, `group` or an update-type object (`patch`, `major`…): put `automerge`, `prPriority` and `groupName` in the rule itself.
- **`release.yml` gets a human merge**: its store jobs run with a Google identity that can publish to the Chrome Web Store, and the owner's approval of the `chrome-webstore` environment trusts `main`'s code (`docs/GITHUB_ENVIRONMENTS.md`). `main` requires no approving review, so an automerged bump would put a new release of `actions/checkout`, `actions/setup-node`, `actions/download-artifact` or `google-github-actions/auth` in those jobs unread: #242, #406 and #466 were merged that way. The GitHub Actions rules leave the file out (`!.github/workflows/release.yml` in `matchFileNames`) and the `github actions (release.yml)` rule matches it and sets `automerge: false`, whatever their order. It also gives the file its own group, because Renovate automerges a branch only when every update in it automerges: in the shared `github actions` group, one `release.yml` update would hold every other workflow's bump for review. A patch or minor bump of an action that `release.yml` and other workflows use therefore opens two PRs: `renovate/github-actions`, automerged, and `renovate/github-actions-release`, merged by hand. A major bump of that action opens `renovate/major-github-actions` and `renovate/major-github-actions-release` instead, each once ticked in the Dependency Dashboard, and both are merged by hand.
- **`minimumReleaseAge`**: a release must be some days old before Renovate proposes it, so a broken or yanked release is caught upstream first (longer for `react` and `react-dom`). A security fix skips both the wait and the schedule: Renovate's `vulnerabilityAlerts` default sets `minimumReleaseAge: null` and `schedule: []`, and forces them over every rule.

## How a Renovate PR merges

Renovate PRs pass the same gate as any PR: `✅ Quality Gate Summary`, the only required check of `main` (`.github/workflows/README.md`). Automerge waits for it. An unresolved review thread (Codex included) also blocks the merge, even on a green, automerge PR.

The CI `Security & Dependencies` job runs `node scripts/audit.mjs` on the whole tree: `npm audit`, failing on an advisory of moderate severity or higher unless the script waives it (`.github/workflows/README.md`, Security audit). A new transitive advisory therefore fails every Renovate PR at once: fix it on `main`, not PR by PR.

## Resources

- [Configuration options](https://docs.renovatebot.com/configuration-options/)
- [Config validation](https://docs.renovatebot.com/config-validation/)
