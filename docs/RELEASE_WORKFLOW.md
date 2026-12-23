# Release workflow

How a Release goes from a tag to the Chrome Web Store, through `.github/workflows/release.yml`. Preparing the Release (the version in `package.json`, `package-lock.json` and `manifest.json`, the CHANGELOG section, the bump PR, the tag) is the `release` skill: `.claude/skills/release/SKILL.md`. The one-time Google Cloud, Developer Dashboard and GitHub setup is [`GITHUB_ENVIRONMENTS.md`](GITHUB_ENVIRONMENTS.md).

Terms (`CONTEXT.md`, section Releases): a **Submission** is a Release sent to the Chrome Web Store, waiting for its **Store review**; its **Publication** is the moment the store starts installing it and offering it as an update.

## Two kinds of run

| | Tag push `vX.Y.Z` | Manual run (the rehearsal) |
| --- | --- | --- |
| Version | the tag's; `package.json` must say the same | `package.json`'s |
| Validation, build, attested zip, Release notes | yes | yes |
| GitHub Release, with the zip attached | yes | no |
| The zip and the tag locked, once that Release is published ([Immutable releases](#immutable-releases)) | yes | no: it publishes no Release |
| Submission to the Chrome Web Store | yes, after the owner approves `chrome-webstore`; a tag with a suffix fails validation | never |
| Store status call (read-only) | no | yes, on `main` only, after the owner approves `chrome-webstore` |

**A version is three integers, `X.Y.Z`.** Release Validation refuses any other (🔍 Version Consistency Check), on a tag run and on a rehearsal, before anything is built or published. Keep that check: without it, the run of a tag with `-alpha`, `-beta` or `-rc` makes a pre-release GitHub Release, which the pinned `softprops/action-gh-release` publishes **before** it uploads the zip. The Release is locked from that moment ([Immutable releases](#immutable-releases)): it can never receive its zip, and its tag name is burned. Any other suffix would publish the Release with its zip, then fail at the Submission, since Chrome's manifest version takes integers only. What to do with a refused tag: [Troubleshooting](#troubleshooting).

Tag runs go one at a time (concurrency group `release-process`): a run waiting for the owner's approval holds the next one, and GitHub keeps only the latest of the tag runs waiting behind it. A rehearsal runs in its own group, `release-rehearsal`, so it never holds or replaces a tag run.

## The jobs

```text
🔍 Release Validation (validate-release)        version, npm run lint, npm run test:coverage, audit
├── 🏗️ Release Build (build-release)            npm run build, the zip, its attestation
│   ├── 🏷️ GitHub Release (create-github-release)       tag push only
│   │   └── 🚀 Chrome Web Store Submission (chrome-web-store-submission)
│   │                                           tag push without a suffix; chrome-webstore
│   └── 🔎 Chrome Web Store Status (chrome-web-store-status)
│                                               manual run on main; chrome-webstore, read-only
└── 📝 Release Notes (release-notes)            the version's section of CHANGELOG.md
📊 Release Summary (release-summary)            always; fails when a job failed or was cancelled
```

The GitHub Release also waits for the Release Notes job. Only Release Build (for its attestation) and the two store jobs hold `id-token: write`. Two jobs write to the repository: Release Build its attestation (`attestations: write`), and the GitHub Release job the Release and its zip (`contents: write`).

## The zip

One file, `prompt-library-extension-vX.Y.Z.zip`: the contents of `dist/`, with `manifest.json` at its root as the store requires, zipped from Release Build's own `npm run build` (no `npm install`, no second build). That file is:

- attested by `actions/attest-build-provenance`;
- the artifact `chrome-extension-release-vX.Y.Z` of the run (90 days);
- attached to the GitHub Release under its own name, once: the GitHub Release job fails rather than put another zip in its place (see Rerunning), and GitHub refuses any change to it once the Release is published ([Immutable releases](#immutable-releases));
- uploaded to the store. Each store job first checks that its copy has the SHA-256 Release Build computed.

To check a Release's zip:

```bash
gh release download vX.Y.Z --repo spartDev/My-Prompt-Manager --pattern 'prompt-library-extension-v*.zip'
unzip -Z1 prompt-library-extension-vX.Y.Z.zip | grep -x manifest.json
gh attestation verify prompt-library-extension-vX.Y.Z.zip --repo spartDev/My-Prompt-Manager --signer-workflow spartDev/My-Prompt-Manager/.github/workflows/release.yml
gh release verify vX.Y.Z --repo spartDev/My-Prompt-Manager
gh release verify-asset vX.Y.Z prompt-library-extension-vX.Y.Z.zip --repo spartDev/My-Prompt-Manager
```

`gh attestation verify` proves that this repository's `release.yml` built the zip; without `--signer-workflow` it proves only that some workflow of the repository did. The two `gh release` commands prove that the Release is immutable and that the zip is the one it was published with; they fail for v2.0.1 and earlier, which have no release attestation.

`npm run package` makes a zip of the same name locally; it reinstalls and rebuilds first, so the workflow does not use it.

## Immutable releases

The repository has GitHub's [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) on (**Settings**, **General**, **Releases**, **Enable release immutability**; admin only). `gh api repos/spartDev/My-Prompt-Manager/immutable-releases` answers `"enabled":true`. So nobody can swap the GitHub Release's zip, while the Submission waits for approval or later.

The lock takes effect when a Release is **published**; a draft is never locked:

| | Draft | Published |
| --- | --- | --- |
| Add, replace or delete an asset | yes | no |
| Move or delete the tag | yes | no, while the Release exists |
| Edit the title and the notes, or the pre-release and "Latest" marks | yes | yes |
| Delete the Release | yes | yes, but its tag name can never be used again |

- **The run needs nothing special.** The GitHub Release job creates the Release as a draft, attaches the zip, then publishes it, all in one step. When that step fails or is cut off, it can leave the draft behind, and Re-run failed jobs takes it up again. Only a pre-release would be published first, without its zip, which is why Release Validation refuses a version with a suffix ([Two kinds of run](#two-kinds-of-run)). Leave the tag's Release to the run: one published by hand without the zip can never receive it.
- **Never delete a published Release.** Its version is then lost: the tag name is burned, even if the tag is deleted too, and a rerun cannot publish that Release again. Wrong notes are fixed in place, with `gh release edit vX.Y.Z --notes-file <file>`; anything else is fixed by the next version.
- **Publication adds a release attestation**: the tag, its commit and the digest of each asset, signed by GitHub. `gh release verify` and `gh release verify-asset` check it ([The zip](#the-zip)).
- **v2.0.1 and earlier are not covered.** Only a Release published after the setting was turned on is locked: the assets and tags of the older ones can still be changed, so leave them alone.
- **Turning the setting off unlocks nothing**: a Release published while it was on stays immutable.

`gh release view vX.Y.Z --json isDraft,isImmutable` says which column a Release is in.

## The Submission

After the GitHub Release, the Submission job waits for the owner to approve the `chrome-webstore` environment (the run's page, **Review deployments**). Then it:

1. trades the job's GitHub OIDC token for a Google access token with the `chromewebstore` scope (`google-github-actions/auth`, Workload Identity Federation: no store secret in GitHub);
2. runs `node scripts/chrome-web-store.mjs submit`, which calls the [Chrome Web Store API V2](https://developer.chrome.com/docs/webstore/using-api) directly:
   - **check**: `fetchStatus`, and the rules below;
   - **upload**: the zip to the `upload` URI;
   - **poll**: while the upload is in progress (`IN_PROGRESS`, which the reference also spells `UPLOAD_IN_PROGRESS`), `fetchStatus` every 10 s, up to 30 times;
   - **publish**: with `publishType` `DEFAULT_PUBLISH`, so the Release is published as soon as the Store review approves it;
   - **status**: `fetchStatus` again, into the job summary.

The job ends at the Submission. The Store review result arrives by Google's e-mail to the publisher account; on approval the Publication happens with no further step.

What the check decides, from the store's answer:

| The store reports | The job |
| --- | --- |
| this version published | sends nothing, ends green |
| this version submitted, in Store review or approved and staged | sends nothing, ends green |
| another version in Store review or staged | fails and says so; it never cancels a Submission |
| a published version higher than the zip's | fails, uploads nothing |
| a refused or cancelled Submission of this version or a higher one | fails, uploads nothing |
| an earlier upload still in progress, or a last upload in a state other than `SUCCEEDED`, `FAILED` or `NOT_FOUND` | fails, uploads nothing |
| no published version, a published revision in a state other than `PUBLISHED` or `PUBLISHED_TO_TESTERS`, or anything else the API reference does not describe | fails, uploads nothing |
| a published version lower than the zip's, nothing pending | uploads and submits |

Every failure is red, with Google's message verbatim in the job summary. The access token never appears in a log line or the summary.

The store publishes with the visibility last published from the Developer Dashboard. After a visibility change in the Dashboard, publish once by hand there before the next tag.

## The rehearsal

```bash
gh workflow run release.yml --repo spartDev/My-Prompt-Manager --ref main
```

(or Actions, **🚀 Release & Chrome Web Store**, **Run workflow**). It takes its version from `package.json`, so it never names another Release, and runs the validation, the build and the attested zip, and the Release notes extraction. On `main` it also runs the status job: approve `chrome-webstore`, and its log and the summary show the published version and what a Submission of this zip would do. It creates and changes no GitHub Release, and submits nothing. Approve its status job as you would a Submission: it asks for a read-only token, but it holds the same Google identity, which can publish.

On another branch the status job is skipped (the environment admits `main` and tags `v*` only) and everything else runs: that is how a change to `release.yml` is tried before it merges.

## Rerunning

On a tag run, only **Re-run failed jobs**, never **Re-run all jobs**. Re-run all jobs builds a new zip (zip stores the files' times) and attests it, while the GitHub Release and the store may already hold the first one. The GitHub Release job's first step, **🔒 Check the Release holds no other zip**, lists the Releases and fails before anything changes unless, across the tag's Releases (drafts included), no asset is named or labelled as the zip (softprops' own rule for an existing asset), or exactly one is, under the zip's own name, with this run's digest (the SHA-256 GitHub computed at its upload). A failed listing fails it too. Once the Release is published, a Re-run all jobs cannot be repaired by deleting the first zip: Troubleshooting says what is left to do.

- **A failed run from a cause outside the tagged commit** (a GitHub or Google outage, a rate limit, a Google Cloud setting or the Developer Dashboard link fixed since, another version's Store review): fix the cause, then **Re-run failed jobs**. A rerun of the Submission for a version already submitted or published sends nothing and ends green; a rerun of the GitHub Release keeps the zip the Release already holds, publishes the Release if it is still a draft, and touches only the title and notes of a published one, which stay editable.
- **A failed run caused by the tagged commit** (lint, the tests or the audit in Release Validation, or `release.yml` itself): a rerun runs the same commit and fails again, since GitHub reruns use the original event's `GITHUB_SHA` and `GITHUB_REF`; a fix merged to `main` never reaches it. Fix it on `main`, then release the fix as the next version, with a new tag (the `release` skill from step 1), and carry over this version's notes as for [a refused Release](#a-release-refused-at-store-review).
- **The publish call failed after the upload succeeded**: the upload is a draft in the Developer Dashboard. A rerun uploads the zip again; if the store refuses that, submit the draft from the Dashboard's **Package** tab.
- **Another version is in Store review**: wait for its result, or cancel it in the Developer Dashboard, then rerun. The workflow never cancels a Submission.

## A Release refused at Store review

It is never submitted again. Fix it, then release the fix as the next version, with a new tag. That version's CHANGELOG section and its What's new notes (`src/whatsNew/releaseNotes.ts`) carry over the refused Release's notes as well as its own: What's new shows only the installed Release's notes (`src/whatsNew/decide.ts`), and no user ever installed the refused one.

## Troubleshooting

| Failure | Fix |
| --- | --- |
| `... is not three integers (X.Y.Z)` | the tag, or `package.json` on a rehearsal, has a suffix or another form ([Two kinds of run](#two-kinds-of-run)). Validation stopped the run before anything was published, so the tag is not locked. Delete it on GitHub **and** locally: `git push origin :refs/tags/<tag>`, then `git tag -d <tag>`. With only the remote one gone, `git describe` still answers the refused tag, and the `release` skill takes it for the last version. If the version files hold that version too, put them right in a pull request first. Then tag again, as step 6 of the skill does |
| `Version mismatch between package.json (A) and release (B)` | the tag and `package.json` differ: tag the bump's merge commit, as the `release` skill does. The run stopped before the GitHub Release, so the tag is not locked: it can still be deleted and pushed again |
| lint or tests fail in Release Validation | run `npm run lint` and `npm test` locally on the tagged commit; a rerun runs that same commit, so a fix ships as the next version (Rerunning) |
| `Manifest version (A) doesn't match release (B)` | `manifest.json` was not bumped with `package.json` |
| `... has no manifest.json at its root` | the zip step changed: it must zip the contents of `dist/`, not the folder |
| 🔎 Chrome Web Store Status or 🚀 Chrome Web Store Submission fails before its first step, refused by the `chrome-webstore` environment (no run of this repository has been refused yet, so GitHub's message is not quoted) | the environment does not admit the run's branch or tag: run the check of [`GITHUB_ENVIRONMENTS.md`](GITHUB_ENVIRONMENTS.md), step 8, follow its remedy, then Re-run failed jobs |
| `Repository variables not set: ...` | [`GITHUB_ENVIRONMENTS.md`](GITHUB_ENVIRONMENTS.md), step 9 |
| 🔑 Authenticate to Google Cloud fails | [`GITHUB_ENVIRONMENTS.md`](GITHUB_ENVIRONMENTS.md), Troubleshooting |
| the store refuses a call | the job summary holds Google's message verbatim; for an HTTP 403 `Permission denied on resource 'publishers/<publisher>/items/<item>' (or it might not exist).`, [`GITHUB_ENVIRONMENTS.md`](GITHUB_ENVIRONMENTS.md), Troubleshooting |
| `The GitHub Release of vX.Y.Z already holds another prompt-library-extension-vX.Y.Z.zip` | open the Releases page, which shows drafts to the owner, and see whether the tag's Release is a draft or published ([Immutable releases](#immutable-releases)).<br><br>**A draft only**: the run stopped before the publication, and nothing is locked. Delete the asset in the way, then Re-run failed jobs: an empty zip of that name (state `starter`), left by an upload that was cut off; an asset of another name labelled as the zip (the Release page shows a label in place of the file name); or, after a Re-run all jobs, the first run's zip.<br><br>**A published Release and a leftover draft**: delete the draft, then Re-run failed jobs. Delete it on the Releases page: `gh release delete vX.Y.Z` finds a Release by its tag and can take the published one. If the same message comes back, read the next case.<br><br>**A published Release only**: its assets cannot be deleted or replaced, so no rerun of this run can pass. Usually the tag run was rerun with Re-run all jobs, and the Release keeps the first run's zip. If the first run's Submission submitted it, nothing is left to redo. If that Submission uploaded it but its publish call failed, the zip is a draft in the Developer Dashboard: submit it from the Dashboard's **Package** tab. If it uploaded nothing, release the next version, even if no commit landed since (`release` skill, step 1), with this version's notes carried over as for [a refused Release](#a-release-refused-at-store-review); or download the Release's zip, check it with the commands of [The zip](#the-zip), then upload it and submit it from the Dashboard's **Package** tab. If the Release holds no zip under its own name, only an asset labelled as it, release the next version, this version's notes carried over in the same way |
| `Cannot change assets of immutable release <id>` or `Cannot upload asset ... to an immutable release` in 🏷️ Create GitHub Release | the tag's Release was published by hand without the zip, before the run reached it, and can never receive it: release the next version, even if no commit landed since (`release` skill, step 1), with this version's notes carried over as for [a refused Release](#a-release-refused-at-store-review) |
| `Could not list the GitHub Releases, so whether vX.Y.Z already holds a ... is unknown` | a GitHub API call failed (an outage, a rate limit); nothing was changed: Re-run failed jobs |

## Checklist

- [ ] The bump PR is merged, its checks green (`release` skill, steps 1 to 5).
- [ ] The tag is the bump's merge commit, pushed (`release` skill, step 6).
- [ ] The run's GitHub Release holds `prompt-library-extension-vX.Y.Z.zip`.
- [ ] `gh release verify vX.Y.Z` passes and lists that zip: the Release is immutable. If it fails, run `gh release view vX.Y.Z --json isImmutable`. `true` and the message is `no attestations for tag ...`: try again a little later. `true` and the message is `failed to verify attestations ...`: do not retry, report it to the owner, since GitHub's attestation was found but not verified. `false`: the setting was most likely off at the publication. That Release stays unlocked, but the Submission is not affected, since the store job checks its own copy of the zip; the owner turns the setting on again before the next tag ([Immutable releases](#immutable-releases)).
- [ ] The owner approved `chrome-webstore`; the Submission job is green and its summary says the version is in Store review.
- [ ] Google's e-mail reports the Store review; on approval the Developer Dashboard shows the version published.
