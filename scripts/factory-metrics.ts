/**
 * npm run factory-metrics: the two numbers that judge a change to how Alan works (epic
 * My-Prompt-Manager-xokj), over a window: the owner's interventions per delivery, and the tokens and
 * estimated cost per delivery, by role, model and effort. It also counts the `missing:` label each
 * intervention starts with, which names what the owner was asked for.
 *
 *   npm run factory-metrics                                          the 7 days before today
 *   npm run factory-metrics -- --since 2026-12-09 --until 2026-12-16  any window
 *   npm run factory-metrics -- --telemetry <file.jsonl>               these session files only
 *   npm run factory-metrics -- --list                                 each ticket and intervention, to check by hand
 *
 * A date alone is midnight in Europe/Paris, and --until is left out of the window. The script only
 * reads: `bd list`, `bd gate list`, `bd history <id> --events` of each ticket updated in the window
 * (four at a time: 267 tickets in 2.5 minutes at a load of 40 to 70), and every session file
 * `npm run alan` keeps in .telemetry, which it reads from --telemetry-dir, TELEMETRY_DIR, or the
 * .telemetry of this checkout: a worktree has none, so name the main checkout's there. bd dates the
 * events to the second and lists those of one second by id, which says nothing of their order: the
 * script orders them by their values and keeps the ticket's state at the end of each second, so a
 * note written in the same second as an entry is that entry's. The entries' times match those of
 * the ticket's commits (`bd history <id>`, 1.7 GB of JSON for the 267 tickets of a week): on
 * 2026-12-16 they agreed on every one of those tickets.
 *
 * The rules, each pinned by scripts/__tests__/factory-metrics.test.ts:
 * - A delivery is a ticket other than an epic, closed in the window, whose close reason states a merge
 *   (`PR #12 merged`, `PR 12 was squash-merged`, `/pull/12 merged`, `Merged in PR`, `merged into main`)
 *   or a proof (`proof`, `proven`, `preuve`, red then green). A pull request named (`#12`, `Fixed in PR
 *   #12`) or `merged` alone (`Merged into <ticket>`) states neither, and nor does a merge the ticket
 *   waits on (`Blocked until PR #737 merged`: `until` or `blocked` earlier in its clause). It is not
 *   one when its close reason starts with what closed it undone (`Below the bar`, `Duplicate`,
 *   `Superseded`, `Dropped`, `Declined`, `Not a bug`, `Split`, `Obsolete`), or says `not a delivery`
 *   (ending its phrase: `not a delivery blocker` is not that), or that nothing was merged (`not
 *   merged`, `nothing merged`, `unmerged`, `without merging`), a proof word or not; nor when it
 *   carries the `declined` label, or the owner dropped it at a gate (a clause of the closing gate's
 *   reason starts with `the ticket (this gate held) is dropped`; a round or a finding dropped is not
 *   the ticket). A stated merge wins over a gate's drop and over a `not merged` about something
 *   else. Only the start of the reason counts for the undone words: a merged pull request's reason
 *   that says what the change dropped or superseded is still a delivery.
 * - An intervention is one time the owner is needed: a gate of type human created in the window, or
 *   an entry into `awaiting_human` in the window (a second after which its status is `awaiting_human`
 *   when it was not before). A stay shorter than one minute is none: a dry run walking the statuses.
 *   One question counts once: an entry within ten minutes of a gate of the same ticket being created,
 *   or being closed with a reason that names `awaiting_human` (its question moved onto the status),
 *   is that gate's intervention.
 * - Its label is the `missing: context | verify | permission | taste` at the start of the gate's
 *   reason, or of the note written with the entry (the lines added in the entry's second, or in the
 *   first later change of the same wait that adds any; a blank line is none), after a speaker's
 *   `Alan:`. An intervention without one, as every one before 2026-12-16 is, counts as unlabelled.
 * - Tokens are those of the API requests made in the window: input, output, cache reads and cache
 *   writes; the cost is Claude Code's estimate at API prices. With no request in the window, the
 *   report says `aucune session lue` instead, and the script exits 1.
 */

import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { type ApiRequest, type Group, groupBy, readRequests, TELEMETRY_DIR } from './telemetry';

const USAGE = `Usage: factory-metrics.ts [--since <date>] [--until <date>] [--telemetry <file.jsonl> ...] [--telemetry-dir <dir>] [--list]

Interventions per delivery, and tokens and estimated cost per delivery, over a window: the 7 days
before today by default. A date is YYYY-MM-DD (midnight in Europe/Paris) or a date-time with its zone
(2026-12-09T00:00:00+01:00); --until is left out of the window. --list shows each ticket and
intervention counted.

An intervention is one time the owner is needed: a human gate created, or a ticket entering
awaiting_human. One question counts once: an entry within ten minutes of a gate of the same ticket
is that gate's. A stay in awaiting_human shorter than one minute, a dry run, is none.

A delivery is a ticket other than an epic, closed with a merge stated ("PR #12 merged", "merged into
main") or a proof word, and not as below the bar, a duplicate, superseded, dropped (at a gate too) or
declined, nor with nothing merged, a proof word or not. A pull request named ("#12") or "merged"
alone is no stated merge. A pull request stated merged wins over a gate's drop and over a later
"not merged".

With no API request in the window, the report says "aucune session lue" instead of the tokens per
delivery, and the exit code is 1. The header of scripts/factory-metrics.ts gives every rule.
`;

/** A ticket as `bd list --json --brief` gives it, the fields these metrics read */
export type Ticket = {
  id: string;
  issue_type: string;
  status: string;
  labels?: string[];
  close_reason?: string;
  closed_at?: string;
  created_at: string;
  updated_at: string;
};

/** A gate as `bd gate list --all --json` gives it */
export type Gate = {
  id: string;
  await_type?: string;
  description?: string;
  status: string;
  created_at: string;
  closed_at?: string;
  close_reason?: string;
};

/** A state of a ticket, in the shape of a commit of `bd history <id> --json`, which `snapshotsOf` also gives from its events */
export type Snapshot = { CommitDate: string; Issue: { status: string; notes?: string } };

/**
 * One event of a ticket as `bd history <id> --events --json` gives it: `old_value` holds the whole
 * ticket before a change, as JSON; `new_value` the fields the change set. A `closed` event holds no
 * ticket, and its close reason for `new_value`; `created`, label and dependency events hold none either.
 */
export type HistoryEvent = { id?: string; event_type: string; created_at: string; old_value?: string | null; new_value?: string | null };

/** From `since`, included, to `until`, left out */
export type Window = { since: Date; until: Date };

export const LABELS = ['context', 'verify', 'permission', 'taste'] as const;
export type Label = (typeof LABELS)[number];

export type Intervention = {
  kind: 'gate' | 'awaiting_human';
  /** The gate, or the ticket that entered `awaiting_human` */
  id: string;
  at: Date;
  label: Label | undefined;
  /** The gate's reason, or the note written with the entry */
  text: string;
};

const AWAITING = 'awaiting_human';
const TIME_ZONE = 'Europe/Paris';

const within = (at: Date, { since, until }: Window): boolean => at.getTime() >= since.getTime() && at.getTime() < until.getTime();

/** A YYYY-MM-DD that names a day of the calendar: Date takes 2026-02-30 for March 2nd, and 2026-13-01 for no date */
const isDay = (text: string): boolean => {
  const day = new Date(`${text}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(day.getTime()) && day.toISOString().startsWith(text);
};

/** The day `instant` falls on in Paris, as YYYY-MM-DD */
export function parisDay(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

/** How far Paris is ahead of UTC at `instant`, in milliseconds */
function parisOffset(instant: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric'
    })
      .formatToParts(instant)
      .map((part) => [part.type, Number(part.value)])
  );
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(instant / 1000) * 1000;
}

/** Midnight in Paris at the start of `day` (YYYY-MM-DD), summer time or not: midnight is never in a change of hour there */
export function parisMidnight(day: string): Date {
  const asUtc = Date.parse(`${day}T00:00:00Z`);
  return new Date(asUtc - parisOffset(asUtc - parisOffset(asUtc)));
}

const addDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** A --since or --until: a day is its midnight in Paris; a date-time must carry its zone */
function instantOf(text: string): Date | undefined {
  if (isDay(text)) {
    return parisMidnight(text);
  }
  const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(text) ? new Date(text) : undefined;
  return zoned !== undefined && Number.isFinite(zoned.getTime()) ? zoned : undefined;
}

export type Options = { window: Window; telemetryFiles: string[]; telemetryDir: string | undefined; list: boolean };

/**
 * The command line, or why it cannot be read. With neither date, the window is the 7 days before
 * the day `now` falls on in Paris, midnight to midnight. With --since alone, it ends at midnight 7
 * days after the day it starts on; with --until alone, it starts at midnight 7 days before the day
 * it ends on.
 */
export function optionsOf(argv: string[], now: Date): Options | string {
  const values: Record<string, string[]> = {};
  let list = false;
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index] ?? '';
    if (name === '--list') {
      list = true;
      continue;
    }
    const value = argv[index + 1];
    if (!['--since', '--until', '--telemetry', '--telemetry-dir'].includes(name) || value === undefined || value.startsWith('--')) {
      return `Cannot read ${JSON.stringify(name)}${value === undefined || value.startsWith('--') ? ' without a value' : ''}.`;
    }
    values[name] = [...(values[name] ?? []), value];
    index += 1;
  }
  const [since, until] = ['--since', '--until'].map((name) => values[name]?.at(-1));
  const instants = [since, until].map((text) => (text === undefined ? undefined : instantOf(text)));
  const wrong = [since, until].find((text, index) => text !== undefined && instants[index] === undefined);
  if (wrong !== undefined) {
    return `Cannot read the date ${JSON.stringify(wrong)}.`;
  }
  const end = instants[1] ?? (instants[0] === undefined ? parisMidnight(parisDay(now)) : parisMidnight(addDays(parisDay(instants[0]), 7)));
  const start = instants[0] ?? parisMidnight(addDays(parisDay(end), -7));
  if (start.getTime() >= end.getTime()) {
    return 'The window ends before it starts: --since must come before --until.';
  }
  return { window: { since: start, until: end }, telemetryFiles: values['--telemetry'] ?? [], telemetryDir: values['--telemetry-dir']?.at(-1), list };
}

/** What a close reason starts with when it closed the ticket with its work undone */
const UNDONE = /^\W*(below the bar|duplicate|superseded|dropped|declined|not a bug|split|obsolete)\b/i;
/** What says, anywhere in a close reason, that nothing was merged */
const NOT_MERGED = /\b(?:not|nothing) merged\b|\bunmerged\b|\bwithout merg(?:e|ing)\b/i;
/**
 * A merge stated: `PR #12 merged`, `PR #12 was squash-merged`, `/pull/12 merged`, `Merged in PR …`,
 * `merged into main`; not in a clause that says the ticket waits on it (`Blocked until PR #737 merged`)
 */
const STATED_MERGED =
  /(?<!\b(?:until|blocked)\b[^.;\n]*)(?:(?:\bPR\s*#?\d+|\/pull\/\d+)\s+(?:was\s+)?(?:squash-)?merged\b|\bmerged in PR\b|\bmerged (?:into|to) main\b)/i;
/** A proof stated in the close reason */
const PROOF = /\bproofs?\b|\bproven\b|\bpreuves?\b|\bred\b[^.\n]*\bgreen\b/i;
/** `not a delivery` ending its phrase: `not a delivery blocker` says something else */
const NOT_A_DELIVERY = /\bnot a delivery\b(?![ \t]*\p{L})/iu;

/** The ticket a gate blocks, which its description names when Alan creates it */
export const heldBy = (gate: Gate): string | undefined => /\bblocking\s+([\w.-]+)/.exec(gate.description ?? '')?.[1];

/**
 * A gate's close reason that drops the ticket it held: a clause of it starts by saying so (`the ticket
 * this gate held is dropped`). A round, a finding or a test dropped as the ticket ships is not.
 */
const DROPS_ITS_TICKET = /(?:^|[:;.]\s*)(?:the|this) ticket(?: this gate held)? is dropped\b/i;

/** The tickets the owner dropped at a gate: the gate that held them closed with a reason that says so */
export const droppedAtGates = (gates: Gate[]): Set<string> =>
  new Set(
    gates.flatMap((gate) => {
      const held = heldBy(gate);
      return held !== undefined && DROPS_ITS_TICKET.test(gate.close_reason ?? '') ? [held] : [];
    })
  );

/** Whether a closed ticket is a delivery, and when it is not, why: the rules of the header */
export function verdictOf(ticket: Ticket, dropped: Set<string>): { delivered: true } | { delivered: false; why: string } {
  const reason = (ticket.close_reason ?? '').trim();
  const merged = STATED_MERGED.test(reason);
  const why =
    (ticket.issue_type === 'epic' && 'an epic') ||
    ((ticket.labels ?? []).includes('declined') && 'declined') ||
    (!merged && dropped.has(ticket.id) && 'dropped at a gate') ||
    UNDONE.exec(reason)?.[1]?.toLowerCase() ||
    (NOT_A_DELIVERY.test(reason) && 'not a delivery') ||
    (!merged && NOT_MERGED.test(reason) && 'not merged') ||
    (!merged && !PROOF.test(reason) && 'no merged pull request or proof');
  return why ? { delivered: false, why } : { delivered: true };
}

/** A `missing:` label at the start of `text`, after a speaker's `Alan:` */
export function labelOf(text: string): Label | undefined {
  const label = /^\s*(?:\p{L}[\p{L}\d_-]*:\s*)?missing:\s*(context|verify|permission|taste)\b/iu.exec(text)?.[1]?.toLowerCase();
  return LABELS.find((known) => known === label);
}

/** What a gate asks: the text after `Reason:` in its description, or the whole description */
export const reasonOf = (gate: Gate): string => (/^Reason:[ \t]*(.*)$/ms.exec(gate.description ?? '')?.[1] ?? gate.description ?? '').trim();

/** A gate that waits on a person, not on a timer or a pull request */
const isHuman = (gate: Gate): boolean => (gate.await_type ?? 'human') === 'human';

/** The human gates created in the window */
export function gateInterventions(gates: Gate[], window: Window): Intervention[] {
  return gates
    .filter((gate) => isHuman(gate) && within(new Date(gate.created_at), window))
    .map((gate) => {
      const text = reasonOf(gate);
      return { kind: 'gate', id: gate.id, at: new Date(gate.created_at), label: labelOf(text), text };
    });
}

/** The lines of `after` that `before` does not have, in order */
function addedLines(before: string, after: string): string[] {
  const kept = new Set(before.split('\n'));
  return after.split('\n').filter((line) => line.trim() !== '' && !kept.has(line));
}

/** The note written with the entry at `index`: the lines its commit adds, or those of the first later commit of the same wait that adds any */
function noteOf(snapshots: Snapshot[], index: number): string {
  for (let at = index; snapshots[at]?.Issue.status === AWAITING; at += 1) {
    const added = addedLines(snapshots[at - 1]?.Issue.notes ?? '', snapshots[at]?.Issue.notes ?? '');
    if (added.length > 0) {
      return added.join('\n');
    }
  }
  return '';
}

/** How close in time an entry into `awaiting_human` and a gate of the same ticket must be for both to be one question to the owner */
const SAME_QUESTION_MS = 10 * 60_000;

/** When a gate of `ticket` asked its question: each human gate's creation, and the closing of one whose reason moves its question onto `awaiting_human` */
const questionTimes = (ticket: string, gates: Gate[]): number[] =>
  gates
    .filter((gate) => heldBy(gate) === ticket && isHuman(gate))
    .flatMap((gate) => [
      Date.parse(gate.created_at),
      ...(gate.closed_at !== undefined && /awaiting_human/.test(gate.close_reason ?? '') ? [Date.parse(gate.closed_at)] : [])
    ]);

/** A stay in `awaiting_human` shorter than this is a dry run walking the statuses, not a question to the owner */
const SHORTEST_STAY_MS = 60_000;

/** The entries of `ticket` into `awaiting_human` in the window, from its history, but the short stays and those that ask a gate's question again */
export function awaitingEntries(ticket: string, history: Snapshot[], window: Window, gates: Gate[] = []): Intervention[] {
  const snapshots = [...history].sort((a, b) => Date.parse(a.CommitDate) - Date.parse(b.CommitDate));
  const asked = questionTimes(ticket, gates);
  return snapshots.flatMap((snapshot, index): Intervention[] => {
    const at = new Date(snapshot.CommitDate);
    if (snapshot.Issue.status !== AWAITING || snapshots[index - 1]?.Issue.status === AWAITING || !within(at, window)) {
      return [];
    }
    const left = snapshots.slice(index).find((later) => later.Issue.status !== AWAITING);
    if (left !== undefined && Date.parse(left.CommitDate) - at.getTime() < SHORTEST_STAY_MS) {
      return [];
    }
    if (asked.some((time) => Math.abs(time - at.getTime()) <= SAME_QUESTION_MS)) {
      return [];
    }
    const text = noteOf(snapshots, index);
    return [{ kind: 'awaiting_human', id: ticket, at, label: labelOf(text), text }];
  });
}

/** The status and notes an event's value holds as JSON, none when it holds none (a close reason, an empty value) */
function fieldsOf(value: string | null | undefined): { status?: string; notes?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value ?? '');
  } catch {
    return {};
  }
  const fields = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  const text = (field: unknown): string | undefined => (typeof field === 'string' ? field : undefined);
  return { status: text(fields.status), notes: text(fields.notes) };
}

/** The status an event sets without writing it in `new_value` */
const STATUS_OF_EVENT: Record<string, string> = { closed: 'closed', reopened: 'open' };

type State = { status: string; notes: string };
type Change = { before: State; after: State };

/** What an event changed: the ticket before it, from its old value, and after, with the fields it set; none when it holds no ticket */
function changeOf(event: HistoryEvent): Change | undefined {
  const old = fieldsOf(event.old_value);
  if (old.status === undefined) {
    return undefined;
  }
  const set = fieldsOf(event.new_value);
  const before = { status: old.status, notes: old.notes ?? '' };
  return { before, after: { status: set.status ?? STATUS_OF_EVENT[event.event_type] ?? before.status, notes: set.notes ?? before.notes } };
}

const keyOf = (state: State): string => JSON.stringify([state.status, state.notes]);

/**
 * Where the changes of one second start and end, whatever order bd lists them in: each starts where
 * another ended, so the state that more changes leave than reach is the start, the one that more
 * reach than leave the end. Changes that come back to where they started end where the ticket was.
 */
function spanOf(changes: Change[], previous: State | undefined): { start: State; end: State } | undefined {
  const first = changes[0];
  if (first === undefined) {
    return undefined;
  }
  const balance = new Map<string, { state: State; leaving: number }>();
  const add = (state: State, leaving: number): void => {
    balance.set(keyOf(state), { state, leaving: (balance.get(keyOf(state))?.leaving ?? 0) + leaving });
  };
  for (const { before, after } of changes) {
    add(before, 1);
    add(after, -1);
  }
  const states = [...balance.values()];
  const start = states.find(({ leaving }) => leaving > 0)?.state ?? previous ?? first.before;
  return { start, end: states.find(({ leaving }) => leaving < 0)?.state ?? start };
}

/**
 * The state of a ticket at the end of each second of its events, oldest first, for `awaitingEntries`.
 * bd dates the events to the second and lists the events of one second by id, which says nothing of
 * their order: `spanOf` finds it in their values. A close holds no ticket: it ends its second closed,
 * with the notes the second ends with. The seconds before the first change that holds the ticket
 * (its creation, a label) have the state that change starts from.
 */
export function snapshotsOf(events: HistoryEvent[]): Snapshot[] {
  const seconds = new Map<string, HistoryEvent[]>();
  for (const event of events) {
    seconds.set(event.created_at, [...(seconds.get(event.created_at) ?? []), event]);
  }
  const states: Array<{ at: string; state: State | undefined }> = [];
  for (const [at, group] of [...seconds].sort(([a], [b]) => Date.parse(a) - Date.parse(b))) {
    const previous = states.at(-1)?.state;
    const changes = group.map(changeOf);
    const span = spanOf(
      changes.flatMap((change) => change ?? []),
      previous
    );
    if (span !== undefined && previous === undefined) {
      for (const earlier of states) {
        earlier.state = span.start;
      }
    }
    const end = span?.end ?? previous;
    const closedAs = group.map((event, index) => (changes[index] === undefined ? STATUS_OF_EVENT[event.event_type] : undefined)).find(Boolean);
    states.push({ at, state: closedAs === undefined ? end : { status: closedAs, notes: end?.notes ?? '' } });
  }
  return states.map(({ at, state }) => ({ CommitDate: at, Issue: { status: state?.status ?? '', notes: state?.notes ?? '' } }));
}

/** The tickets whose history can hold an entry in the window: changed since it started, created before it ended */
export const historyCandidates = (tickets: Ticket[], window: Window): Ticket[] =>
  tickets.filter((ticket) => Date.parse(ticket.updated_at) >= window.since.getTime() && Date.parse(ticket.created_at) < window.until.getTime());

const tokensOf = (totals: Pick<ApiRequest, 'input' | 'output' | 'cacheRead' | 'cacheWrite'>): number =>
  totals.input + totals.output + totals.cacheRead + totals.cacheWrite;

export type Metrics = {
  window: Window;
  closed: number;
  deliveries: Ticket[];
  undelivered: Array<{ ticket: Ticket; why: string }>;
  interventions: Intervention[];
  labels: Record<Label | 'none', number>;
  requests: number;
  /** When the window's first request was made: a late one says the session files cover only part of the window */
  firstRequest: Date | undefined;
  tokens: number;
  costUsd: number;
  /** By role, model and effort, the most expensive first */
  groups: Group[];
  telemetryFiles: string[];
};

export type Sources = {
  tickets: Ticket[];
  gates: Gate[];
  /** The states of each ticket `historyCandidates` names, by id */
  histories: Map<string, Snapshot[]>;
  requests: ApiRequest[];
  telemetryFiles: string[];
};

/** The metrics of the window, from what beads and the session files hold */
export function metricsOf(window: Window, sources: Sources): Metrics {
  const closed = sources.tickets.filter((ticket) => ticket.closed_at !== undefined && ticket.status === 'closed' && within(new Date(ticket.closed_at), window));
  const dropped = droppedAtGates(sources.gates);
  const verdicts = closed.map((ticket) => ({ ticket, verdict: verdictOf(ticket, dropped) }));
  const interventions = [
    ...gateInterventions(sources.gates, window),
    ...[...sources.histories].flatMap(([id, history]) => awaitingEntries(id, history, window, sources.gates))
  ].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  const requests = sources.requests.filter((request) => within(new Date(request.at), window));
  return {
    window,
    closed: closed.length,
    deliveries: verdicts.flatMap(({ ticket, verdict }) => (verdict.delivered ? [ticket] : [])),
    undelivered: verdicts.flatMap(({ ticket, verdict }) => (verdict.delivered ? [] : [{ ticket, why: verdict.why }])),
    interventions,
    labels: Object.fromEntries(
      [...LABELS, 'none' as const].map((label) => [label, interventions.filter((intervention) => (intervention.label ?? 'none') === label).length])
    ) as Record<Label | 'none', number>,
    requests: requests.length,
    firstRequest: requests.reduce<Date | undefined>((first, request) => {
      const at = new Date(request.at);
      return first === undefined || at < first ? at : first;
    }, undefined),
    tokens: requests.reduce((sum, request) => sum + tokensOf(request), 0),
    costUsd: requests.reduce((sum, request) => sum + request.costUsd, 0),
    groups: groupBy(requests, (request) => [request.role, request.model, request.effort]),
    telemetryFiles: sources.telemetryFiles
  };
}

const count = (value: number): string => value.toLocaleString('en-US');
const dollars = (value: number): string => `$${value.toFixed(2)}`;
const millions = (value: number): string => `${(value / 1e6).toFixed(1)} M`;
const percent = (part: number, whole: number): string => `${whole > 0 ? Math.round((part / whole) * 100) : 0}%`;
/** A quotient, or a dash when there is nothing to divide by */
const per = (value: number, deliveries: number, format: (value: number) => string): string => (deliveries > 0 ? format(value / deliveries) : '-');

const stamp = (at: Date): string =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(at);

/** Rows as aligned columns: the first `labels` columns flush left, the others flush right */
function table(rows: string[][], labels: number): string {
  const widths = rows.reduce<number[]>((all, row) => row.map((cell, column) => Math.max(all[column] ?? 0, cell.length)), []);
  return rows
    .map((row) =>
      row
        .map((cell, column) => (column < labels ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0)))
        .join('  ')
        .trimEnd()
    )
    .join('\n');
}

const tally = (whys: string[]): string =>
  [...new Set(whys)]
    .map((why) => [why, whys.filter((other) => other === why).length] as const)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([why, times]) => `${why} ${times}`)
    .join(', ');

const oneLine = (text: string, width: number): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > width ? `${line.slice(0, width - 1)}…` : line;
};

/** The French line of Alan's report: interventions per delivery first, then the tokens and the cost per delivery */
export function reportLine(metrics: Metrics): string {
  const delivered = metrics.deliveries.length;
  const interventions = metrics.interventions.length;
  const french = (value: number, digits: number): string => value.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const several = (times: number, noun: string): string => `${times} ${noun}${times > 1 ? 's' : ''}`;
  const days = `${parisDay(metrics.window.since)} → ${parisDay(new Date(metrics.window.until.getTime() - 1))}`;
  const unread = metrics.requests === 0 ? 'aucune session lue' : undefined;
  if (delivered === 0) {
    return `**Interventions par livraison** : aucune livraison (${several(interventions, 'intervention')}, ${days})${unread === undefined ? '' : ` ; ${unread}`}`;
  }
  const tokens = unread ?? `par livraison ${french(metrics.tokens / delivered / 1e6, 1)} M tokens, ${french(metrics.costUsd / delivered, 2)} $`;
  return `**Interventions par livraison** : ${french(interventions / delivered, 3)} (${several(interventions, 'intervention')}, ${several(delivered, 'livraison')}, ${days}) ; ${tokens} ; sans label missing: ${percent(metrics.labels.none, interventions)}`;
}

/** The report: the window, deliveries, interventions and their labels, tokens and cost, then by role, model and effort, and the line for Alan's report */
export function formatMetrics(metrics: Metrics, list = false): string {
  const delivered = metrics.deliveries.length;
  const gates = metrics.interventions.filter((intervention) => intervention.kind === 'gate').length;
  const entries = metrics.interventions.length - gates;
  const files = metrics.telemetryFiles.length === 0 ? 'no session file' : metrics.telemetryFiles.map((file) => path.basename(file)).join(', ');
  const rows = metrics.groups.map((group) => [
    ...group.key.map((label) => label || '-'),
    count(group.requests),
    count(tokensOf(group)),
    dollars(group.costUsd),
    percent(group.costUsd, metrics.costUsd),
    per(tokensOf(group), delivered, millions),
    per(group.costUsd, delivered, dollars)
  ]);
  const lines = [
    `Factory metrics from ${stamp(metrics.window.since)} to ${stamp(metrics.window.until)} (${TIME_ZONE}, the end left out)`,
    '',
    `Deliveries      ${count(delivered)} of ${count(metrics.closed)} tickets closed${metrics.undelivered.length > 0 ? ` (not delivered: ${tally(metrics.undelivered.map(({ why }) => why))})` : ''}`,
    `Interventions   ${count(metrics.interventions.length)}: ${count(gates)} gate${gates === 1 ? '' : 's'} created, ${count(entries)} entr${entries === 1 ? 'y' : 'ies'} into awaiting_human; ${per(metrics.interventions.length, delivered, (value) => value.toFixed(3))} per delivery`,
    `Labels          ${[...LABELS].map((label) => `${label} ${metrics.labels[label]}`).join(', ')}; none ${metrics.labels.none} (${percent(metrics.labels.none, metrics.interventions.length)} of the interventions)`,
    ...(metrics.firstRequest === undefined
      ? ['Tokens          - (no API request in the window)', 'Cost            - (no API request in the window)']
      : [
          `Tokens          ${count(metrics.tokens)}, ${per(metrics.tokens, delivered, millions)} per delivery`,
          `Cost            ${dollars(metrics.costUsd)}, ${per(metrics.costUsd, delivered, dollars)} per delivery (Claude Code's estimate at API prices)`
        ]),
    `Telemetry       ${metrics.firstRequest === undefined ? 'no API request in the window' : `${count(metrics.requests)} API requests in the window, the first at ${stamp(metrics.firstRequest)}`}, from ${files}`
  ];
  const groups =
    rows.length > 0
      ? ['', 'By role, model and effort', table([['role', 'model', 'effort', 'requests', 'tokens', 'cost', 'share', 'tokens/delivery', 'cost/delivery'], ...rows], 3)]
      : [];
  const details = list
    ? [
        '',
        `Deliveries (${delivered})`,
        ...metrics.deliveries.map((ticket) => `  ${ticket.id}  ${oneLine(ticket.close_reason ?? '', 100)}`),
        '',
        `Not delivered (${metrics.undelivered.length})`,
        ...metrics.undelivered.map(({ ticket, why }) => `  ${ticket.id}  ${why}: ${oneLine(ticket.close_reason ?? '', 80)}`),
        '',
        `Interventions (${metrics.interventions.length})`,
        ...metrics.interventions.map(
          (intervention) =>
            `  ${stamp(intervention.at)}  ${intervention.kind.padEnd(AWAITING.length)}  ${intervention.id}  ${intervention.label ?? 'none'}  ${oneLine(intervention.text, 80)}`
        )
      ]
    : [];
  return `${[...lines, ...groups, ...details, '', reportLine(metrics)].join('\n')}\n`;
}

/** Runs `bd` with `args` and resolves with what it printed */
export type Bd = (args: string[]) => Promise<string>;

/** Past execFile's 1 MB: each event holds the whole ticket before it, and je37's 63 events came to 2.4 MB on 2026-12-16 */
const BD_OUTPUT_LIMIT = 64 * 1024 * 1024;

const runBd: Bd = (args) =>
  new Promise((resolve, reject) => {
    execFile('bd', args, { encoding: 'utf8', maxBuffer: BD_OUTPUT_LIMIT }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`bd ${args.join(' ')} failed: ${stderr.trim() || error.message}`));
        return;
      }
      resolve(stdout);
    });
  });

/** Runs `task` on each item, `width` at a time, and resolves with the results in the items' order */
async function inTurns<T, R>(items: T[], width: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
  return results;
}

const jsonArray = <T>(text: string): T[] => {
  const value: unknown = JSON.parse(text);
  return Array.isArray(value) ? (value as T[]) : [];
};

/** The session files of a directory, oldest first */
const sessionFiles = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.jsonl'))
        .sort()
        .map((name) => path.join(dir, name))
    : [];

/** What `main` reads and where it writes, unless a test says otherwise */
export type MainOptions = {
  bd?: Bd;
  now?: Date;
  write?: (text: string) => void;
  warn?: (text: string) => void;
};

/** The command line: reads beads and the session files, then prints the metrics. Resolves with the exit code. */
export async function main(argv: string[], options: MainOptions = {}): Promise<number> {
  const { bd = runBd, now = new Date(), write = (text) => process.stdout.write(text), warn = (text) => process.stderr.write(text) } = options;
  if (argv.includes('--help') || argv.includes('-h')) {
    write(USAGE);
    return 0;
  }
  const parsed = optionsOf(argv, now);
  if (typeof parsed === 'string') {
    warn(`${parsed}\n${USAGE}`);
    return 2;
  }
  const { window } = parsed;
  const changedSince = new Date(window.since.getTime() - 60_000).toISOString();
  const [tickets, gates] = await Promise.all([
    bd(['list', '--all', '--brief', '--json', '--limit', '0', '--updated-after', changedSince]).then((text) => jsonArray<Ticket>(text)),
    bd(['gate', 'list', '--all', '--json', '--limit', '0']).then((text) => jsonArray<Gate>(text))
  ]);
  const candidates = historyCandidates(tickets, window);
  warn(`Reading the history of ${candidates.length} ticket${candidates.length === 1 ? '' : 's'} changed in the window...\n`);
  const histories = await inTurns(
    candidates,
    4,
    async (ticket) => [ticket.id, snapshotsOf(jsonArray<HistoryEvent>(await bd(['history', ticket.id, '--events', '--json'])))] as const
  );
  const telemetryFiles = parsed.telemetryFiles.length > 0 ? parsed.telemetryFiles : sessionFiles(parsed.telemetryDir ?? TELEMETRY_DIR);
  const metrics = metricsOf(window, { tickets, gates, histories: new Map(histories), requests: readRequests(telemetryFiles), telemetryFiles });
  write(formatMetrics(metrics, parsed.list));
  if (metrics.requests === 0) {
    warn('No API request in the window: aucune session lue.\n');
    return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    }
  );
}
