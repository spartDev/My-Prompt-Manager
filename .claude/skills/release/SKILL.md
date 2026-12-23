---
name: release
description: Release a new version of the Chrome extension, from the bump PR to the tag that publishes it.
argument-hint: "[patch | minor | major | X.Y.Z]"
disable-model-invocation: true
---

# Release

A release is two hand-offs: a **bump PR** that the user merges, then an annotated tag on `main` whose push runs `.github/workflows/release.yml` (validation, build and attested zip, GitHub Release, then the Submission of that zip to the Chrome Web Store once the owner approves it). Each step ends on its own criterion; stop at the two hand-offs and wait for the user.

## 1. Read the state

```bash
git status --porcelain
git fetch -q origin --tags
BASE=$(git rev-parse origin/main)
LAST=$(git describe --tags --abbrev=0 "$BASE")
for f in package.json package-lock.json manifest.json; do git show "$BASE:$f" | node -p "JSON.parse(require('fs').readFileSync(0)).version"; done
git log --no-merges --format='%h %s' "$LAST..$BASE"
git log --no-merges --format='%h %s' -E --grep='BREAKING[ -]CHANGE' "$LAST..$BASE"
```

`$BASE` is the `main` the version and the CHANGELOG are built from; steps 5 and 6 check that nothing landed after it. The versions are read at `$BASE`, not in the working tree, so the branch you start from does not matter.

Done when: `git status --porcelain` prints nothing, the three versions are equal to `$LAST` without its `v`, and you hold `$BASE` and a non-empty commit list. An empty list means nothing shipped since `$LAST`: tell the user there is nothing to release and stop. One exception: `$LAST`'s Release is locked and never reached the store (`docs/RELEASE_WORKFLOW.md`, Troubleshooting). Go on with the empty list and release it again as the next version, a patch, its notes carried over as step 7 says for a refused Release. Uncommitted changes go back to the user to commit or set aside before anything else; three unequal versions are a bug to report.

## 2. Pick the version

The argument wins when given. Otherwise read the commit list as conventional commits:

- `!` after the type, or any commit in the breaking-change list → **major**
- any `feat` → **minor**
- anything else (`fix`, `perf`, `refactor`, `docs`, `chore`, `test`, `ci`, `build`) → **patch**

The version is always three integers, `X.Y.Z`. Chrome's `manifest.json` accepts only dot-separated integers, and `release.yml` refuses a suffixed version (`-beta.1`) in its validation, since a pre-release would be locked without its zip (`docs/RELEASE_WORKFLOW.md`, Two kinds of run). A request for a pre-release goes back to the user as out of scope for this skill.

The new version must be three integers, move past `$LAST` and be untagged; this prints `ok` only then:

```bash
V=X.Y.Z
printf '%s\n' "$V" | grep -Eqx '(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)' && [ "$V" != "${LAST#v}" ] && [ "$(printf '%s\n' "${LAST#v}" "$V" | sort -V | tail -1)" = "$V" ] && ! git rev-parse -q --verify "refs/tags/v$V" >/dev/null && echo ok
```

Done when: the check prints `ok`, and the user confirms the version and the grouped change list you showed them. A version that fails the check goes back to the user.

## 3. Write the bump

Branch off `$BASE` as `release/vX.Y.Z`, then:

- **`package.json` and `package-lock.json`**: `npm version X.Y.Z --no-git-tag-version --allow-same-version`. It edits both files in place and installs nothing, which keeps a worktree's symlinked `node_modules` intact; `--allow-same-version` lets the step 5 recovery rerun it when the version did not change.
- **`manifest.json`**: set `"version"` to `X.Y.Z`.
- **`CHANGELOG.md`**: insert the section right under `## [Unreleased]`. The workflow extracts the release notes with an `awk` on the heading `## [X.Y.Z]`, up to the next `## [`, so the heading shape is fixed:

  ```markdown
  ## [X.Y.Z] - YYYY-MM-DD

  ### ✨ Added
  -  <what the user can now do> ([#N](https://github.com/spartDev/My-Prompt-Manager/pull/N))

  ### 🔄 Changed
  ### 🐛 Fixed
  ### 🔒 Security
  ### 📚 Documentation

  [X.Y.Z]: https://github.com/spartDev/My-Prompt-Manager/compare/$LAST...vX.Y.Z
  ```

  The last line defines the heading's link and closes the section, as in every earlier release, so the extracted notes carry it too. Keep only the subsections that have entries. Write each entry in the user's terms and the domain terms of `CONTEXT.md` (Prompt, Library, Category…). The changelog lists every change, technical ones included (`CONTEXT.md`, section Releases), `test`, `ci` and `chore` commits among them; dependency bumps may share one line, and CI-only changes another. The Release notes the user reads are What's new's (`src/whatsNew/releaseNotes.ts`), not this section.
- **`README.md`**: the version badge, the `prompt-library-extension-vX.Y.Z.zip` name, and the `### Version X.Y (Current)` heading of the Roadmap when the minor changes.

Done when: `node -p "[require('./package.json').version, require('./package-lock.json').version, require('./manifest.json').version].join(' ')"` prints `X.Y.Z` three times, and `grep -nF "${LAST#v}" README.md` (`$LAST` from step 1) finds only lines unrelated to the release, such as a dependency that happens to share the number.

## 4. Check

`npm test && npm run lint && npm run lint:changed && npm run typecheck && npm run build`. `npm run build` is enough to prove the bundle: CI's release workflow packages the zip itself. `npm run package` reruns `npm install`, so it stays out of an agent worktree.

Done when: all five pass.

## 5. Open the bump PR

Commit as `chore: bump version to X.Y.Z`, push, and open the PR on `.github/PULL_REQUEST_TEMPLATE.md` with the CHANGELOG section as its summary and a line `Base: <full $BASE SHA>`. Shell variables do not outlive a command, and step 6 runs after the merge, so it reads `BASE` back from that line.

Right before the hand-off, `git fetch -q origin main && git log --no-merges --format='%h %s' "$BASE..origin/main"` must print nothing. Commits there would ship in the release without a CHANGELOG entry. Rebase the bump branch on `origin/main` and set `BASE` to it, then go back through steps 1 to 4 on the new `$LAST..$BASE`: both logs, the version (a breaking footer can now call for a higher bump), every file of step 3 with that version, the checks. In `CHANGELOG.md`, rewrite the section the branch already holds, heading and compare link included, so a single section remains for the version that ships. Commit the result, push, and update the PR's title and `Base:` line before checking this log again.

Done when: the PR's checks are green and that log is empty. **Hand-off: the user merges it, with nothing else merged in between.**

## 6. Tag

After the merge, tag the bump PR's own merge commit, not the tip of `main`: another PR may have landed since, and its changes are not in the CHANGELOG you confirmed.

```bash
SHA=$(gh pr view <bump PR number> --json mergeCommit -q .mergeCommit.oid)
git fetch -q origin main
EXTRA=$(git log --no-merges --format='%h %s' "$BASE..$SHA^1")
if [ -z "$EXTRA" ]; then git tag -a vX.Y.Z -m "Release vX.Y.Z" "$SHA"; else printf '%s\n' "$EXTRA"; fi
```

`EXTRA` lists what reached `main` between `$BASE` and the merge, and the tag exists only when it is empty. Anything it prints would ship unlisted: show the user, and leave the version untagged until they decide.

Confirm with the user before `git push origin vX.Y.Z`: the push publishes the GitHub Release, then submits the Release to the Chrome Web Store once the owner approves the `chrome-webstore` environment. Publication is final: GitHub locks the Release's zip and its tag, and a mistake found later ships as the next version (`docs/RELEASE_WORKFLOW.md`, Immutable releases). A tag run carries the tag as its branch, and GitHub takes a few seconds to register it, so wait for that run before watching it, in the background:

```bash
until RUN=$(gh run list --workflow release.yml --branch vX.Y.Z --limit 1 --json databaseId -q '.[0].databaseId') && [ -n "$RUN" ]; do sleep 5; done
gh run watch "$RUN" --exit-status
```

The run stops at the 🚀 Chrome Web Store Submission job until the owner approves `chrome-webstore` on the run's page (**Review deployments**). Tell the user when it waits; only they can approve it.

Done when: the run is green, `gh release view vX.Y.Z` shows the release with `prompt-library-extension-vX.Y.Z.zip` attached, `gh release verify vX.Y.Z` passes and lists that zip (the Release is immutable), and the Submission job's summary says the version is in Store review. If `gh release verify` fails, follow the Checklist of `docs/RELEASE_WORKFLOW.md`: tell the user when `isImmutable` is `false`, since the setting was most likely off and only they can turn it on, or when the message is `failed to verify attestations`.

## 7. Chrome Web Store

The Submission job uploaded the attested zip and submitted it for Store review through the Chrome Web Store API V2; the Release is published as soon as the Store review approves it. Google's e-mail to the publisher account gives the result. A failed Submission job holds Google's message in its summary: the user fixes the cause, then **Re-run failed jobs** (a rerun for a version already submitted sends nothing). Never **Re-run all jobs** on a tag run: it builds a new zip, and the GitHub Release job fails rather than replace the zip the Release already holds, which nobody can delete once the Release is published. `docs/RELEASE_WORKFLOW.md` has the rules (Rerunning) and the way out (Troubleshooting).

A Release refused at Store review is never submitted again: the fix is the next version, through this skill from step 1, and its CHANGELOG section and What's new notes (`src/whatsNew/releaseNotes.ts`) carry over the refused Release's notes too, since What's new shows only the installed Release's notes.

Done when: the user knows the Release is in Store review, or holds Google's message from a failed Submission.
