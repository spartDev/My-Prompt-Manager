---
name: throughline-retro
description: Read the owner's Throughline dashboard for this project (flow metrics and signals over the beads), and, for Alan only, run the retrospective from it, keeping one pruned memory of lessons. Use before ranking the backlog, before a report to the owner, or when asked how the work is going; in French "regarde le dashboard", "Throughline", "rétro", "comment se passe le travail".
---

# Throughline retrospective

Throughline is the owner's dashboard over this project's beads. Its figures are the reference for how the work flows. When your own count differs, check yours again. When the dashboard looks wrong, tell the owner.

Any session may read the dashboard (section 1). Only Alan, the orchestrating agent of `.claude/agents/alan.md`, runs the retrospective (section 2): it rewrites and forgets memories.

## 1. Read it

The API listens on `127.0.0.1:5179`, whether the owner runs the built app or the development server. The pages are on `localhost:5173` when the development server runs, and on `127.0.0.1:5179` with the built app:
- `/p/my-prompt-manager/kanban`;
- `/p/my-prompt-manager/metrics`;
- `/p/my-prompt-manager/signals`.

The project declares three handoff statuses (`bd config get status.custom`), the kanban's columns between in progress and closed: `in_review` (a reviewer has the ticket), `in_integration` (its pull request is open, for the CI and the bots) and `awaiting_human` (it waits on the owner). They count as work, so their time is part of the cycle time, and the dashboard splits it by status. Alan sets them at each handoff; a status he forgets leaves that time in development.

The server recomputes after every beads write, so a call can take a minute. Allow it up to three minutes before you call it not answering: the Bash tool stops a command after two minutes by default, so pass it `timeout: 200000` for one call, or `400000` for the two chained.

```bash
set -o pipefail
curl -sS --fail-with-body -m 180 'http://127.0.0.1:5179/api/metrics?project=my-prompt-manager&range=30d&timeZone=Europe%2FParis' | jq '{unreadable, tiles}' &&
curl -sS --fail-with-body -m 180 'http://127.0.0.1:5179/api/signals?project=my-prompt-manager&timeZone=Europe%2FParis' | jq '{unreadable, signals}'
```

**When the dashboard could not read the beads**, `unreadable` holds the reason, for example another process holding the Dolt database. The call still answers 200, with tiles at 0 or null and no signals. Those figures are void: wait a minute and read again once. If it is still unreadable, or the call fails, the dashboard is not answering. Say so in your report, rank from beads alone, and change no lesson.

### The tiles

The tiles cover the last 30 days. Each `trend` compares that period with the 30 days before, cut at the same elapsed time.
- **Units**: durations are in milliseconds (divide by 3 600 000 for hours). A trend's `ratio` is the change over the previous value, as a fraction: 0.9 means +90 %. A count tile carries it in `trend.ratio`, a duration tile in `trend.median.ratio` and `trend.p85.ratio`.

| Tile | What it counts |
|---|---|
| `throughput` | Deliveries: tickets other than epics closed because the work is done. A duplicate, a superseded ticket or one labelled `declined` does not count; a ticket dropped without that link or label does. `soundThroughput` counts the deliveries never reopened before their last close and from which no bug was later found. |
| `arrivals` | Tickets created, to compare with throughput: more arrivals than deliveries means open tickets tend to pile up. |
| `wip` | Tickets in a work status, blocked ones included: `current`, and `average`, weighted by time over the period. |
| `leadTime` | From a ticket's creation to its last close: `median` and `p85`. |
| `cycleTime` | Time spent in a work status, blocked time included. |
| `failureRate` | The share of deliveries that a bug was found from: a bug created after the delivery's last close, with a `discovered-from` link to it. Read it only when `significant` is true. |
| `recoveryTime` | The lead time of P0 and P1 bugs. |

### The signals

| `kind` | Names a ticket (`.ticket.id`) | What it means |
|---|---|---|
| `drift` | yes | Its cycle time passed the 85th percentile of the last 90 days' deliveries of its type, or of the whole project when its type has fewer than 10 (`scope`). |
| `longBlockage` | yes | It has been blocked since `since`. |
| `stagnantReady` | yes | It has been ready for more than 14 days, since `since`; editing it does not reset that. |
| `waitingValidation` | yes | It has waited in `awaiting_human` (the owner's decision, test or answer) more than 24 h. |
| `sendBackLoop` | yes | It was sent back to `in_progress` three times or more from a handoff status (`in_review`, `in_integration` or `awaiting_human`): the third Changes requested of the review limit. |
| `unusualWip` | no | `wip` is above `threshold`, the 85th percentile of the last 90 days. |
| `stalledFlow` | no | At least three tickets are ready, and nothing has moved for more than 12 h. |
| `risingStock` | no | Open tickets rose each of the last three weeks. |

**What each signal changes:**
- A ticket signal flags that ticket. Among tickets of the same priority, Alan ranks a flagged one first (`.claude/agents/alan.md`, "The Throughline dashboard"). At ranking time only `stagnantReady` can flag a ready ticket.
- `unusualWip` means a ticket Alan can move goes before a new one; a ticket waiting on the owner (`awaiting_human`) does not hold the loop (`.claude/agents/alan.md`, "The Throughline dashboard").
- `stalledFlow` and `risingStock` go into the retrospective.
- A flagged ticket that waits on the owner goes in the report's "Bloqué" line, with how long it has waited (`since`, for `longBlockage`, `stagnantReady` and `waitingValidation`).

## 2. The retrospective

Alan runs it before each report:

1. Read `bd recall alan-retro`, which prints the memory whole (`bd memories` cuts each one short). It holds the figures of the last retrospective and the lessons still in force, each with the change it made and its exit condition. When it answers `No memory with key`, this is the first retrospective: there is nothing to compare, so today's figures become the baseline, and a lesson is added only for a problem those figures show.
2. Compare the tiles and signals with the figures the memory recorded last time:
   - what moved;
   - which signals appeared or cleared;
   - whether each change moved the figure it aimed at.
3. Run `npm run factory-metrics` in the main checkout, with `run_in_background`: it reads one `bd history --events` per ticket changed in the 7 days before today, about 2.5 minutes on a loaded machine (`--list` shows what it counted). Copy its `**Interventions par livraison**` line into the report, even when it says `aucune session lue` (no session of those days in `.telemetry`; the script then exits 1). In its `Labels` line, the largest `missing:` label names the lever for the Rétro line: `context`, the brief or the docs; `verify`, tests and proofs; `permission`, gates, tools and access; `taste`, variants. While `none` is the largest, name no lever.
4. Prune:
   - drop a lesson whose exit condition is met, or which no longer changes what you do;
   - merge two lessons that say the same thing;
   - add a new lesson only when the figures show a problem no lesson covers. It names the change you make and the figure that will say it worked.
5. Rewrite the whole memory in place:

   `bd remember --key alan-retro "<date and the figures; then each lesson: what it saw, the change, the exit condition>"`

   Never write a dated copy.
6. At the same time, prune Alan's other `alan-*` memories:
   - forget one that is done (`bd forget <key>`): a lesson whose exit condition is met, or a rule now written in `.claude/agents/alan.md`;
   - merge two that overlap into one;
   - never forget nor merge `alan-status`, the handoff to the next session, nor a memory that holds an owner's rule not yet in `.claude/agents/alan.md`.
7. End the report with `**Rétro** : <what moved, the lesson, the change>` in one line. A change that would alter a rule of `.claude/agents/alan.md` (review rounds, merge conditions, the agent limit) goes to the owner as a question instead.
