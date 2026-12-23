// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  awaitingEntries,
  droppedAtGates,
  type Gate,
  gateInterventions,
  type HistoryEvent,
  historyCandidates,
  labelOf,
  main,
  metricsOf,
  optionsOf,
  parisDay,
  parisMidnight,
  reasonOf,
  type Snapshot,
  snapshotsOf,
  type Ticket,
  verdictOf,
  type Window
} from '../factory-metrics';
import type { ApiRequest } from '../telemetry';

/** The reference window of My-Prompt-Manager-xokj: 2026-12-09 to 2026-12-16, midnight in Paris (UTC+1 in December) */
const WINDOW: Window = { since: new Date('2026-12-08T23:00:00Z'), until: new Date('2026-12-15T23:00:00Z') };

const ticket = (id: string, closeReason: string, fields: Partial<Ticket> = {}): Ticket => ({
  id,
  issue_type: 'task',
  status: 'closed',
  labels: [],
  close_reason: closeReason,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-10T10:00:00Z',
  closed_at: '2026-12-10T10:00:00Z',
  ...fields
});

const gate = (id: string, blocks: string, reason: string, fields: Partial<Gate> = {}): Gate => ({
  id,
  await_type: 'human',
  description: `Ad-hoc gate blocking ${blocks}\n\nReason: ${reason}`,
  status: 'open',
  created_at: '2026-12-10T10:00:00Z',
  ...fields
});

/** A commit of a ticket's history, as `bd history --json` gives it: the commit's time in Paris, the ticket's state then */
const commit = (at: string, status: string, notes = ''): Snapshot => ({ CommitDate: at, Issue: { status, notes } });

/** An event of a ticket, as `bd history --events --json` gives it: `old_value` the whole ticket before, as JSON; `new_value` what the change set, as JSON, or a close reason */
const event = (type: string, at: string, before: object | string = '', after: object | string = ''): HistoryEvent => ({
  event_type: type,
  created_at: at,
  old_value: typeof before === 'string' ? before : JSON.stringify(before),
  new_value: typeof after === 'string' ? after : JSON.stringify(after)
});

/** The whole ticket an event's `old_value` holds, the fields the entries read and some they do not */
const whole = (status: string, notes: string) => ({ id: 't', title: 'A ticket', status, notes, priority: 2, issue_type: 'task' });

const NONE = new Set<string>();
const delivered = (t: Ticket, dropped = NONE) => verdictOf(t, dropped).delivered;
const why = (t: Ticket, dropped = NONE) => {
  const verdict = verdictOf(t, dropped);
  return verdict.delivered ? 'delivered' : verdict.why;
};

describe('verdictOf: what counts as a delivery', () => {
  it.each([
    ['PR #840 merged as dd06e9f4 (97/100). A deleted Prompt no longer comes back.'],
    ['PR 550 merged as 3e71284, CI green.'],
    ['PR #621 squash-merged as 9bda0b91; the two Categories are not merged into one.'],
    ['PR #609 was squash-merged as f5407a12 on 2026-11-19.'],
    ['Fixed by #517, merged into main as a95f64f.'],
    ['Squash-merged into main as f5407a12.'],
    ['Merged to main as c2c8ddd on 2026-11-16, CI green.']
  ])('a close reason that states a merged pull request: %s', (reason) => {
    expect(delivered(ticket('a', reason))).toBe(true);
  });

  it.each([
    ['PR #700 closed by the owner: another way was chosen.'],
    ['Reverted: PR #700 broke the build.'],
    ['Won’t fix. See #700 for the discussion.'],
    ['Merged into My-Prompt-Manager-xyz1: one ticket for both findings.'],
    ['Fixed in PR #515: a failed Library read no longer replaces the stored site settings.'],
    ['Done in PR https://github.com/spartDev/My-Prompt-Manager/pull/530, CI green 13/13.'],
    ['a refused save keeps the typed title, content and category (#434)']
  ])('a pull request named, or merged said, without a stated merge or a proof, is no delivery: %s', (reason) => {
    expect(why(ticket('a', reason))).toBe('no merged pull request or proof');
  });

  it.each([
    ['Blocked until PR #737 merged by the owner; nothing merged from this branch.'],
    ['Kept open until PR #737 merged by the owner; nothing merged here.'],
    ['Blocked: PR #737 merged by the owner first; nothing merged here.']
  ])('a pull request the ticket waits on is no stated merge of its own: %s', (reason) => {
    expect(why(ticket('a', reason))).toBe('not merged');
  });

  it('a stated merge after the clause that says the ticket waited still counts', () => {
    expect(delivered(ticket('a', 'Blocked until the owner answered; PR #12 merged as 0123abcd.'))).toBe(true);
  });

  it.each([
    ['2026-11-18 live pass in a dedicated Brave profile. AC3 proven: 35 passed / 0 failed.'],
    ['Implemented src/services/promptAdmission.ts. Proof in the notes.'],
    ['Preuves dans les notes du ticket.'],
    ['togglePinned uses togglePin + writePrompts (typecheck RED before), cross-context test GREEN.']
  ])('a close reason that states a proof, with no pull request: %s', (reason) => {
    expect(delivered(ticket('a', reason))).toBe(true);
  });

  it.each([
    ['Below the bar (owner decision 2026-12-14): a non-blocking finding stays a ticket only if...', 'below the bar'],
    ['Duplicate of My-Prompt-Manager-yizu, filed earlier from the same Codex thread on PR #686.', 'duplicate'],
    ['Duplicate: already fixed by PR #434 (feat/verbatim-prompts-admission).', 'duplicate'],
    ['Superseded by PR #552 (qbi), CI green: recharts is gone.', 'superseded'],
    ['Dropped on the owner’s word: PR #700 is not needed.', 'dropped'],
    ['Declined: the owner keeps the old behavior (PR #701 closed).', 'declined'],
    ['Not a bug on main. The failures came only from the so21 worktree, before #668 fixed the race.', 'not a bug'],
    ['Split, 2026-11-03 triage. Finding 2: done in l75 (PR #484).', 'split'],
    ['Obsolete since PR #600 removed the module.', 'obsolete']
  ])('a close reason that starts with what closed it undone, a pull request named or not: %s', (reason, expected) => {
    expect(why(ticket('a', reason))).toBe(expected);
  });

  it.each([
    ['PR #783 merged as a42a60fe (score 93). ci-failed-log.sh: latest run per workflow (superseded runs dropped).'],
    ['PR #807 merged as 258253a4 (score 90). A rerender right after Create’s action dropped by a sync act.'],
    ['PR #850 merged as f5f7ee3a (93/100). A restore run twice adds no duplicate.'],
    ['PR #840 merged as dd06e9f4. useOptimistic dropped: the next transition commit reverted it.']
  ])('a merged pull request whose reason says what the change dropped, superseded or deduplicated is a delivery: %s', (reason) => {
    expect(delivered(ticket('a', reason))).toBe(true);
  });

  it('a ticket that says it is not a delivery, wherever it says so, even with a merged pull request', () => {
    const reason = 'Scratch dry run for 80ml: walked open, in_review, awaiting_human, closed. Not a delivery (no PR #).';
    expect(why(ticket('a', reason))).toBe('not a delivery');
    expect(why(ticket('b', 'PR #12 merged as 0123abcd; not a delivery: it only reverts #11.'))).toBe('not a delivery');
    expect(why(ticket('c', 'PR #12 merged as 0123abcd: a dry run, not a delivery'))).toBe('not a delivery');
  });

  it.each([
    ['PR #12 merged as 0123abcd; the flaky e2e test is not a delivery blocker.'],
    ['PR #12 merged as 0123abcd. A Store rejection is not a delivery failure.']
  ])('“not a delivery” followed by a noun says something else: %s', (reason) => {
    expect(delivered(ticket('a', reason))).toBe(true);
  });

  it('a pull request closed without being merged', () => {
    expect(why(ticket('a', 'PR #700 closed unmerged: the owner chose another way.'))).toBe('not merged');
    expect(why(ticket('a', 'PR #700 was not merged.'))).toBe('not merged');
    expect(why(ticket('a', 'PR #700 closed without merging.'))).toBe('not merged');
    expect(why(ticket('a', 'Fixed by #700, closed without merge: main had it.'))).toBe('not merged');
  });

  it('a ticket closed with nothing merged, whatever pull request its reason names', () => {
    // rg7f on 2026-12-15: a spike, with no proof word, whose reason names #815 as the bug its models found
    const reason = 'Spike done, nothing merged (AC4). AC1 fast-check: #815 found 7/10 seeds. Recommendation in the notes.';
    expect(why(ticket('a', reason))).toBe('not merged');
  });

  it('a ticket closed with nothing merged, even with a proof word (Alan’s ruling, 2026-12-16)', () => {
    const reason = 'Spike done; nothing merged; proof: the model checker found the race (red then green on the fixture).';
    expect(why(ticket('a', reason))).toBe('not merged');
  });

  it.each([
    ['PR #901 merged as 5678abcd (score 94). A restore keeps two Categories that share an id apart: they are not merged into one.'],
    ['Merged in PR https://github.com/spartDev/My-Prompt-Manager/pull/530; the draft branch stays unmerged.'],
    ['https://github.com/spartDev/My-Prompt-Manager/pull/762 merged by the owner; nothing merged on the old branch.']
  ])('a merged pull request wins over a later word that something else is not merged: %s', (reason) => {
    expect(delivered(ticket('a', reason))).toBe(true);
  });

  it('a ticket labelled declined, whatever its reason', () => {
    expect(why(ticket('a', 'PR #12 merged.', { labels: ['agent:ui', 'declined'] }))).toBe('declined');
  });

  it('an epic, even one whose reason names a merged pull request', () => {
    expect(why(ticket('a', 'All children closed (PRs #509, #511), merged.', { issue_type: 'epic' }))).toBe('an epic');
  });

  it('a ticket the owner dropped at a gate: a clause of the closing gate’s reason starts by saying the held ticket is dropped', () => {
    const closedAs = (blocks: string, closeReason: string) =>
      gate(`gate of ${blocks}`, blocks, 'review round 3: ship or drop', { status: 'closed', closed_at: '2026-12-14T17:58:57Z', close_reason: closeReason });
    const dropped = droppedAtGates([
      closedAs('live', 'Owner 2026-12-14: close the P4 tickets below the bar directly; the ticket this gate held is dropped.'),
      closedAs('first', 'The ticket is dropped: below the bar.'),
      closedAs('colon', 'Owner: this ticket is dropped.'),
      closedAs('sentence', 'Owner asked twice. The ticket is dropped.'),
      closedAs('round', 'Dropped the 4th round: ship it as is.'),
      closedAs('finding', 'Dropped finding (2); ship with fix (1).'),
      closedAs('on', 'Owner: ship; the round-3 finding on this ticket is dropped.'),
      closedAs('not', 'Ticket not dropped: ship it with the fix.'),
      closedAs('test', 'Owner: ship it; the ticket’s flaky e2e test is dropped.'),
      closedAs('coderabbit', 'Owner 2026-12-11: ship it with fix (1); CodeRabbit finding (2) dropped.'),
      closedAs('shipped', 'Owner: ship it, no 4th round.')
    ]);
    expect([...dropped]).toEqual(['live', 'first', 'colon', 'sentence']);
    expect(why(ticket('live', 'Review round 3 ended there.'), dropped)).toBe('dropped at a gate');
  });

  it('a ticket whose own pull request merged, even behind a gate that says dropped', () => {
    const finding = gate('g', 'My-Prompt-Manager-abcd', 'review round 3: ship with the fix, or drop', {
      status: 'closed',
      closed_at: '2026-12-11T12:00:00Z',
      close_reason: 'Owner 2026-12-11: ship it with fix (1); CodeRabbit finding (2) dropped.'
    });
    const shipped = ticket('My-Prompt-Manager-abcd', 'PR #900 merged as 1234abcd (score 93). Proof: unit red on main.');
    expect(delivered(shipped, droppedAtGates([finding]))).toBe(true);
    expect(delivered(ticket('held', 'PR #12 merged as 0123abcd.'), new Set(['held']))).toBe(true);
  });

  it('a ticket closed with neither a merged pull request nor a proof', () => {
    const reason = 'Closed on the owner’s decision of 2026-12-14: polish of internal tooling for a case not seen in practice.';
    expect(why(ticket('a', reason))).toBe('no merged pull request or proof');
    expect(why(ticket('b', ''))).toBe('no merged pull request or proof');
  });
});

describe('labelOf: the missing: label at the start of a reason or a note', () => {
  it.each([
    ['missing: context. The brief did not say which Platform.', 'context'],
    ['missing: verify. No test was red on main.', 'verify'],
    ['missing: permission. TLA+ tools are not installed.', 'permission'],
    ['missing: taste. Two layouts, both fine.', 'taste'],
    ['Missing: Verify — the e2e run is needed.', 'verify'],
    ['Alan: missing: permission. Sign in to the store dashboard.', 'permission'],
    ['  missing:taste, pick one of the three variants', 'taste']
  ])('%s', (text, label) => {
    expect(labelOf(text)).toBe(label);
  });

  it.each([
    ['review round 3: ship with the reviewer’s fix, or drop'],
    ['Product choice: missing: taste is not at the start'],
    ['missing: budget. Not one of the four labels.'],
    ['missing: contextual is another word'],
    ['']
  ])('no label: %s', (text) => {
    expect(labelOf(text)).toBeUndefined();
  });

  it('reads a gate’s reason after Reason:, or its whole description when it has none', () => {
    expect(reasonOf(gate('g', 'x', 'missing: permission. Merge PR #737.'))).toBe('missing: permission. Merge PR #737.');
    expect(reasonOf({ id: 'g', status: 'open', created_at: '2026-12-10T10:00:00Z', description: 'missing: verify. Run live:check.' })).toBe(
      'missing: verify. Run live:check.'
    );
  });
});

describe('gateInterventions: each human gate created in the window', () => {
  it('counts the gates created in the window, its start included and its end left out', () => {
    const gates = [
      gate('before', 'a', 'x', { created_at: '2026-12-08T22:59:59Z' }),
      gate('start', 'a', 'x', { created_at: '2026-12-08T23:00:00Z' }),
      gate('inside', 'a', 'x', { created_at: '2026-12-15T22:59:59Z' }),
      gate('end', 'a', 'x', { created_at: '2026-12-15T23:00:00Z' })
    ];
    expect(gateInterventions(gates, WINDOW).map((intervention) => intervention.id)).toEqual(['start', 'inside']);
  });

  it('counts a gate however it was closed, and leaves out a gate that waits on no person', () => {
    const gates = [
      gate('resolved', 'a', 'x', { status: 'closed', closed_at: '2026-12-11T10:00:00Z', close_reason: 'Owner: ship it.' }),
      gate('timer', 'a', 'x', { await_type: 'timer' }),
      gate('pr', 'a', 'x', { await_type: 'gh:pr' })
    ];
    expect(gateInterventions(gates, WINDOW).map((intervention) => intervention.id)).toEqual(['resolved']);
  });

  it('labels each gate from the start of its reason', () => {
    const gates = [gate('labelled', 'a', 'missing: permission. Outside this repo: yes, or drop it.'), gate('old', 'b', 'Owner: AC5 needs a fresh install.')];
    expect(gateInterventions(gates, WINDOW).map(({ id, label }) => [id, label])).toEqual([
      ['labelled', 'permission'],
      ['old', undefined]
    ]);
  });
});

describe('awaitingEntries: each entry into awaiting_human, from the ticket’s history', () => {
  /** Newest first, as bd history gives it */
  const history = [
    commit('2026-12-15T09:00:00+01:00', 'closed', 'n1\nn2\nn3'),
    commit('2026-12-14T20:00:00+01:00', 'awaiting_human', 'n1\nn2\nn3'),
    commit('2026-12-14T19:00:00+01:00', 'in_progress', 'n1\nn2'),
    commit('2026-12-14T15:00:00+01:00', 'awaiting_human', 'n1\nn2'),
    commit('2026-12-14T12:00:00+01:00', 'awaiting_human', 'n1\nn2'),
    commit('2026-12-14T11:00:00+01:00', 'in_review', 'n1'),
    commit('2026-12-10T09:00:00+01:00', 'open', '')
  ];

  it('counts one entry per stay, not one per commit of the stay, whatever the order of the history', () => {
    const entries = awaitingEntries('t', history, WINDOW);
    expect(entries.map((entry) => entry.at.toISOString())).toEqual(['2026-12-14T11:00:00.000Z', '2026-12-14T19:00:00.000Z']);
    expect(awaitingEntries('t', [...history].reverse(), WINDOW)).toEqual(entries);
  });

  it('counts only the entries in the window', () => {
    const late = { since: new Date('2026-12-14T15:00:00Z'), until: new Date('2026-12-15T23:00:00Z') };
    expect(awaitingEntries('t', history, late).map((entry) => entry.at.toISOString())).toEqual(['2026-12-14T19:00:00.000Z']);
    const early = { since: WINDOW.since, until: new Date('2026-12-14T11:00:00Z') };
    expect(awaitingEntries('t', history, early)).toEqual([]);
  });

  it('counts a ticket created in awaiting_human', () => {
    expect(awaitingEntries('t', [commit('2026-12-12T10:00:00+01:00', 'awaiting_human', 'missing: taste. Pick one.')], WINDOW)).toMatchObject([
      { kind: 'awaiting_human', id: 't', label: 'taste' }
    ]);
  });

  it('labels an entry from the note its commit adds', () => {
    const labelled = [
      commit('2026-12-14T11:00:00+01:00', 'in_review', 'Alan: review round 3/3, Changes requested.'),
      commit(
        '2026-12-14T12:00:00+01:00',
        'awaiting_human',
        'Alan: review round 3/3, Changes requested.\nAlan: missing: verify. Run the e2e suite on the owner’s machine.\nOptions: (a) ship, (b) drop.'
      )
    ];
    expect(awaitingEntries('t', labelled, WINDOW)).toMatchObject([
      { label: 'verify', text: 'Alan: missing: verify. Run the e2e suite on the owner’s machine.\nOptions: (a) ship, (b) drop.' }
    ]);
  });

  it('labels an entry from the first note of the same wait when its own commit adds none', () => {
    const later = [
      commit('2026-12-14T11:00:00+01:00', 'in_review', 'n1'),
      commit('2026-12-14T12:00:00+01:00', 'awaiting_human', 'n1'),
      commit('2026-12-14T12:01:00+01:00', 'awaiting_human', 'n1\nAlan: missing: context. Which Platform?'),
      commit('2026-12-14T13:00:00+01:00', 'awaiting_human', 'n1\nAlan: missing: context. Which Platform?\nAlan: missing: taste. Later note.')
    ];
    expect(awaitingEntries('t', later, WINDOW)).toMatchObject([{ label: 'context', text: 'Alan: missing: context. Which Platform?' }]);
  });

  it('takes no blank line for a note', () => {
    const blank = [
      commit('2026-12-14T11:00:00+01:00', 'in_review', 'n1'),
      commit('2026-12-14T12:00:00+01:00', 'awaiting_human', 'n1\n'),
      commit('2026-12-14T12:01:00+01:00', 'awaiting_human', 'n1\n\nAlan: missing: context. Which Platform?')
    ];
    expect(awaitingEntries('t', blank, WINDOW)).toMatchObject([{ label: 'context', text: 'Alan: missing: context. Which Platform?' }]);
  });

  it('does not count a stay shorter than one minute, a dry run walking the statuses', () => {
    // yxqn on 2026-12-14: awaiting_human at 16:05:38Z, closed at 16:05:40Z
    const stay = (seconds: number) => [
      commit('2026-12-14T16:05:36Z', 'in_integration'),
      commit('2026-12-14T16:05:38Z', 'awaiting_human'),
      commit(new Date(Date.parse('2026-12-14T16:05:38Z') + seconds * 1000).toISOString(), 'closed')
    ];
    expect(awaitingEntries('t', stay(2), WINDOW)).toEqual([]);
    expect(awaitingEntries('t', stay(59), WINDOW)).toEqual([]);
    expect(awaitingEntries('t', stay(60), WINDOW)).toHaveLength(1);
    expect(awaitingEntries('t', stay(60).slice(0, 2), WINDOW)).toHaveLength(1);
    // The stay ends when the status leaves awaiting_human, not at the next change of the wait
    const noted = [...stay(70).slice(0, 2), commit('2026-12-14T16:06:08Z', 'awaiting_human', 'Alan: missing: verify. Run it.'), stay(70)[2] as Snapshot];
    expect(awaitingEntries('t', noted, WINDOW)).toMatchObject([{ at: new Date('2026-12-14T16:05:38Z'), label: 'verify' }]);
  });

  it('leaves an entry unlabelled when its note has no label, or when the wait ends before any note', () => {
    const unlabelled = [commit('2026-12-14T11:00:00+01:00', 'in_review', 'n1'), commit('2026-12-14T12:00:00+01:00', 'awaiting_human', 'n1\nAlan: review round 3/3.')];
    expect(awaitingEntries('t', unlabelled, WINDOW)).toMatchObject([{ label: undefined, text: 'Alan: review round 3/3.' }]);
    const silent = [
      commit('2026-12-14T11:00:00+01:00', 'in_review', 'n1'),
      commit('2026-12-14T12:00:00+01:00', 'awaiting_human', 'n1'),
      commit('2026-12-14T13:00:00+01:00', 'in_progress', 'n1\nmissing: verify. A note after the wait.')
    ];
    expect(awaitingEntries('t', silent, WINDOW)).toMatchObject([{ label: undefined, text: '' }]);
  });

  it('does not count an entry that moves a gate’s question onto the status, the gate closing within ten minutes of it', () => {
    const entry = [commit('2026-12-14T12:29:00+01:00', 'in_progress'), commit('2026-12-14T12:29:22+01:00', 'awaiting_human')];
    const moved = gate('g', 't', 'review round 3: one blocking item left', {
      created_at: '2026-12-07T22:37:28Z',
      status: 'closed',
      closed_at: '2026-12-14T11:29:23Z',
      close_reason: 'Superseded by status awaiting_human on t (owner 2026-12-14); the question is in its notes.'
    });
    expect(awaitingEntries('t', entry, WINDOW, [moved])).toEqual([]);
    expect(awaitingEntries('t', entry, WINDOW, [{ ...moved, closed_at: '2026-12-14T13:29:23Z' }])).toHaveLength(1);
    expect(awaitingEntries('t', entry, WINDOW, [{ ...moved, close_reason: 'Owner: ship it.' }])).toHaveLength(1);
    expect(awaitingEntries('other', entry, WINDOW, [moved])).toHaveLength(1);
  });

  it('counts one question once: an entry within ten minutes of a gate created on the same ticket is that gate’s', () => {
    // 3s3r on 2026-12-15: gate txw5 created at 00:17:33Z, awaiting_human at 00:17:34Z
    const entry = [commit('2026-12-15T01:17:00+01:00', 'in_review'), commit('2026-12-15T01:17:34+01:00', 'awaiting_human', 'Past round 3: gate to the owner.')];
    const asked = gate('txw5', 't', 'Review round 3: Changes requested on the wording only.', { created_at: '2026-12-15T00:17:33Z' });
    expect(awaitingEntries('t', entry, WINDOW, [asked])).toEqual([]);
    expect(awaitingEntries('t', entry, WINDOW, [{ ...asked, created_at: '2026-12-15T00:07:34Z' }])).toEqual([]);
    expect(awaitingEntries('t', entry, WINDOW, [{ ...asked, created_at: '2026-12-15T00:27:34Z' }])).toEqual([]);
    expect(awaitingEntries('t', entry, WINDOW, [{ ...asked, created_at: '2026-12-15T00:07:33Z' }])).toHaveLength(1);
    expect(awaitingEntries('t', entry, WINDOW, [{ ...asked, created_at: '2026-12-15T00:27:35Z' }])).toHaveLength(1);
    expect(awaitingEntries('t', entry, WINDOW, [{ ...asked, await_type: 'timer' }])).toHaveLength(1);
    expect(awaitingEntries('other', entry, WINDOW, [asked])).toHaveLength(1);
  });
});

describe('snapshotsOf: the ticket’s states from its events', () => {
  const A = 'n1\nn2';
  const B = `${A}\nAlan: missing: verify. Run it on the owner’s machine.`;
  const C = `${B}\nAlan: the owner answered.`;
  const D = `${C}\nAlan: missing: taste. Pick one of the two.`;
  const E = `${D}\nAlan: missing: context. Which Platform?`;

  /** Three entries into awaiting_human, the second labelled by a later commit of its wait, the third after a close and a reopening; commits with nothing changed between, as Dolt has */
  const COMMITS = [
    commit('2026-12-14T10:00:00+01:00', 'open'),
    commit('2026-12-14T10:00:05+01:00', 'open', 'n1'),
    commit('2026-12-14T11:00:00+01:00', 'in_progress', 'n1'),
    commit('2026-12-14T11:20:00+01:00', 'in_progress', 'n1'),
    commit('2026-12-14T12:00:00+01:00', 'in_review', A),
    commit('2026-12-14T12:30:00+01:00', 'awaiting_human', B),
    commit('2026-12-14T12:45:00+01:00', 'awaiting_human', B),
    commit('2026-12-14T13:00:00+01:00', 'awaiting_human', C),
    commit('2026-12-14T14:00:00+01:00', 'in_progress', C),
    commit('2026-12-14T15:00:00+01:00', 'awaiting_human', C),
    commit('2026-12-14T15:05:00+01:00', 'awaiting_human', D),
    commit('2026-12-14T16:00:00+01:00', 'closed', D),
    commit('2026-12-14T17:00:00+01:00', 'open', D),
    commit('2026-12-14T17:10:00+01:00', 'awaiting_human', E)
  ].reverse();

  /** The same changes as their events, newest first: a label added in the second of the creation, a close whose value is its reason, a reopening with no value */
  const EVENTS_OF_COMMITS = [
    event('status_changed', '2026-12-14T16:10:00Z', whole('open', D), { notes: E, status: 'awaiting_human' }),
    event('reopened', '2026-12-14T16:00:00Z', whole('closed', D)),
    event('closed', '2026-12-14T15:00:00Z', '', 'PR #12 merged as 0123abcd.'),
    event('updated', '2026-12-14T14:05:00Z', whole('awaiting_human', C), { notes: D }),
    event('status_changed', '2026-12-14T14:00:00Z', whole('in_progress', C), { status: 'awaiting_human' }),
    event('status_changed', '2026-12-14T13:00:00Z', whole('awaiting_human', C), { status: 'in_progress' }),
    event('updated', '2026-12-14T12:00:00Z', whole('awaiting_human', B), { notes: C }),
    event('status_changed', '2026-12-14T11:30:00Z', whole('in_review', A), { notes: B, status: 'awaiting_human' }),
    event('status_changed', '2026-12-14T11:00:00Z', whole('in_progress', 'n1'), { notes: A, status: 'in_review' }),
    event('claimed', '2026-12-14T10:00:00Z', whole('open', 'n1'), { assignee: 'someone', status: 'in_progress' }),
    event('updated', '2026-12-14T09:00:05Z', whole('open', ''), { notes: 'n1' }),
    event('created', '2026-12-14T09:00:00Z'),
    event('label_added', '2026-12-14T09:00:00Z', 'null', 'null')
  ];

  it('gives the same entries as the commit history, labels and notes included', () => {
    const fromCommits = awaitingEntries('t', COMMITS, WINDOW);
    expect(fromCommits.map(({ at, label }) => [at.toISOString(), label])).toEqual([
      ['2026-12-14T11:30:00.000Z', 'verify'],
      ['2026-12-14T14:00:00.000Z', 'taste'],
      ['2026-12-14T16:10:00.000Z', 'context']
    ]);
    expect(awaitingEntries('t', snapshotsOf(EVENTS_OF_COMMITS), WINDOW)).toEqual(fromCommits);
  });

  it('gives at each second of an event the state the commits hold at its end, a close and a reopening included', () => {
    const oldestFirst = [...COMMITS].sort((a, b) => Date.parse(a.CommitDate) - Date.parse(b.CommitDate));
    const atEnd = (second: string) => oldestFirst.filter((one) => Date.parse(one.CommitDate) < Date.parse(second) + 1000).at(-1)?.Issue;
    const snapshots = snapshotsOf(EVENTS_OF_COMMITS);
    expect(snapshots).toHaveLength(12);
    expect(snapshots).toEqual(snapshots.map(({ CommitDate }) => ({ CommitDate, Issue: atEnd(CommitDate) })));
  });

  /** Events in the order bd lists them: newest first, and the events of one second by id, which says nothing of their order */
  const asBdLists = (events: HistoryEvent[]): HistoryEvent[] =>
    [...events].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || (a.id ?? '').localeCompare(b.id ?? ''));
  const withId = (id: string, listed: HistoryEvent): HistoryEvent => ({ ...listed, id });

  it('orders the events of one second by their values, whatever their ids: a claim with a note keeps its note', () => {
    // 3s3r on 2026-12-14: one `bd update --claim --append-notes` wrote `claimed` (91231c1b) then `updated` (ca7fb45c) in one second
    const N0 = 'n1';
    const N1 = `${N0}\nAlan: assigned to dev-infra, round 0.`;
    const N2 = `${N1}\nAlan: missing: taste. Two layouts, pick one.`;
    const claimThenAsk = (claimedId: string, updatedId: string) =>
      asBdLists([
        withId('0a', event('created', '2026-12-14T20:00:00Z')),
        withId(claimedId, event('claimed', '2026-12-14T23:15:18Z', whole('open', N0), { assignee: 'someone', status: 'in_progress' })),
        withId(updatedId, event('updated', '2026-12-14T23:15:18Z', whole('in_progress', N0), { notes: N1 })),
        withId('0b', event('status_changed', '2026-12-14T23:25:18Z', whole('in_progress', N1), { notes: N2, status: 'awaiting_human' }))
      ]);
    for (const [claimedId, updatedId] of [
      ['91231c1b', 'ca7fb45c'],
      ['ddd3a42f', 'a59a57cc']
    ] as const) {
      const snapshots = snapshotsOf(claimThenAsk(claimedId, updatedId));
      expect(snapshots).toEqual([
        commit('2026-12-14T20:00:00Z', 'open', N0),
        commit('2026-12-14T23:15:18Z', 'in_progress', N1),
        commit('2026-12-14T23:25:18Z', 'awaiting_human', N2)
      ]);
      expect(awaitingEntries('t', snapshots, WINDOW)).toMatchObject([{ label: 'taste', text: 'Alan: missing: taste. Two layouts, pick one.' }]);
    }
  });

  it('gives a ticket the state it was created in, from where its first changes start, whatever their ids', () => {
    // etsf on 2026-12-08: created, a dependency and a label the next second, then `claimed` (3661ced7) and a note (6967becf) in one second
    const createdThenClaimed = (claimedId: string, updatedId: string) =>
      asBdLists([
        withId('3f844b9f', event('created', '2026-12-08T05:13:46Z')),
        withId('55f9b47c', event('dependency_added', '2026-12-08T05:13:47Z', '', 'Added dependency: etsf discovered-from uc90')),
        withId('303ec6fe', event('label_added', '2026-12-08T05:13:47Z', 'null', 'null')),
        withId(claimedId, event('claimed', '2026-12-08T05:24:08Z', whole('open', 'n1'), { assignee: 'someone', status: 'in_progress' })),
        withId(updatedId, event('updated', '2026-12-08T05:24:08Z', whole('in_progress', 'n1'), { notes: 'n1\nn2' }))
      ]);
    for (const [claimedId, updatedId] of [
      ['3661ced7', '6967becf'],
      ['6967becf', '3661ced7']
    ] as const) {
      expect(snapshotsOf(createdThenClaimed(claimedId, updatedId))).toEqual([
        commit('2026-12-08T05:13:46Z', 'open', 'n1'),
        commit('2026-12-08T05:13:47Z', 'open', 'n1'),
        commit('2026-12-08T05:24:08Z', 'in_progress', 'n1\nn2')
      ]);
    }
  });

  it('counts a question written and the status set in the same second once, with that question for its note', () => {
    const N0 = 'n1';
    const N1 = `${N0}\nAlan: missing: verify. Run it on the owner’s machine.`;
    const N2 = `${N1}\nAlan: the owner answered.`;
    const askedInOneSecond = (noteId: string, statusId: string) =>
      asBdLists([
        withId('01', event('status_changed', '2026-12-14T11:00:00Z', whole('in_progress', N0), { status: 'in_review' })),
        withId(noteId, event('updated', '2026-12-14T12:00:00Z', whole('in_review', N0), { notes: N1 })),
        withId(statusId, event('status_changed', '2026-12-14T12:00:00Z', whole('in_review', N1), { status: 'awaiting_human' })),
        withId('04', event('updated', '2026-12-14T13:00:00Z', whole('awaiting_human', N1), { notes: N2 })),
        withId('05', event('status_changed', '2026-12-14T14:00:00Z', whole('awaiting_human', N2), { status: 'in_progress' }))
      ]);
    for (const [noteId, statusId] of [
      ['a-note', 'b-status'],
      ['b-note', 'a-status']
    ] as const) {
      expect(awaitingEntries('t', snapshotsOf(askedInOneSecond(noteId, statusId)), WINDOW)).toEqual([
        { kind: 'awaiting_human', id: 't', at: new Date('2026-12-14T12:00:00Z'), label: 'verify', text: 'Alan: missing: verify. Run it on the owner’s machine.' }
      ]);
    }
  });

  it('ends a second that closes the ticket closed, with the note written in it, whatever their ids', () => {
    const closing = (noteId: string, closedId: string) =>
      asBdLists([
        withId('01', event('claimed', '2026-12-14T11:00:00Z', whole('open', 'n1'), { assignee: 'someone', status: 'in_progress' })),
        withId(noteId, event('updated', '2026-12-14T12:00:00Z', whole('in_progress', 'n1'), { notes: 'n1\nn2' })),
        withId(closedId, event('closed', '2026-12-14T12:00:00Z', '', 'PR #12 merged as 0123abcd.'))
      ]);
    for (const [noteId, closedId] of [
      ['a', 'b'],
      ['b', 'a']
    ] as const) {
      expect(snapshotsOf(closing(noteId, closedId)).at(-1)).toEqual(commit('2026-12-14T12:00:00Z', 'closed', 'n1\nn2'));
    }
  });

  it('gives a ticket created in awaiting_human the state the next event found before it', () => {
    const created = [
      event('status_changed', '2026-12-12T12:00:00Z', whole('awaiting_human', 'missing: taste. Pick one.'), { status: 'in_progress' }),
      event('created', '2026-12-12T11:00:00Z')
    ];
    expect(snapshotsOf(created)).toEqual([commit('2026-12-12T11:00:00Z', 'awaiting_human', 'missing: taste. Pick one.'), commit('2026-12-12T12:00:00Z', 'in_progress', 'missing: taste. Pick one.')]);
    expect(awaitingEntries('t', snapshotsOf(created), WINDOW)).toMatchObject([{ at: new Date('2026-12-12T11:00:00Z'), label: 'taste' }]);
  });
});

describe('historyCandidates: the tickets whose history is read', () => {
  it('reads only the tickets changed since the window started and created before it ended', () => {
    const tickets = [
      ticket('untouched', '', { updated_at: '2026-12-08T22:59:59Z' }),
      ticket('changed', '', { updated_at: '2026-12-08T23:00:00Z' }),
      ticket('created after', '', { created_at: '2026-12-15T23:00:00Z', updated_at: '2026-12-16T09:00:00Z' })
    ];
    expect(historyCandidates(tickets, WINDOW).map((candidate) => candidate.id)).toEqual(['changed']);
  });
});

describe('optionsOf: the window', () => {
  const NOW = new Date('2026-12-16T09:58:00Z');
  const windowOf = (argv: string[], now = NOW) => {
    const options = optionsOf(argv, now);
    if (typeof options === 'string') {
      throw new Error(options);
    }
    return [options.window.since.toISOString(), options.window.until.toISOString()];
  };

  it('is the 7 days before today by default, midnight to midnight in Paris', () => {
    expect(windowOf([])).toEqual(['2026-12-08T23:00:00.000Z', '2026-12-15T23:00:00.000Z']);
    // Today is the day in Paris: 00:30 there on the 16th is still the 15th in UTC, 23:30 on the 15th is the 15th in both
    expect(windowOf([], new Date('2026-12-15T23:30:00Z'))).toEqual(['2026-12-08T23:00:00.000Z', '2026-12-15T23:00:00.000Z']);
    expect(windowOf([], new Date('2026-12-15T22:30:00Z'))).toEqual(['2026-12-07T23:00:00.000Z', '2026-12-14T23:00:00.000Z']);
  });

  it('reads a day as its midnight in Paris, in summer time and across the change of hour', () => {
    expect(windowOf(['--since', '2026-12-09', '--until', '2026-12-16'])).toEqual(['2026-12-08T23:00:00.000Z', '2026-12-15T23:00:00.000Z']);
    expect(windowOf(['--since', '2026-07-01', '--until', '2026-07-02'])).toEqual(['2026-06-30T22:00:00.000Z', '2026-07-01T22:00:00.000Z']);
    expect(windowOf(['--since', '2026-03-26'])).toEqual(['2026-03-25T23:00:00.000Z', '2026-04-01T22:00:00.000Z']);
    expect(windowOf(['--until', '2026-10-29'])).toEqual(['2026-10-21T22:00:00.000Z', '2026-10-28T23:00:00.000Z']);
    expect(parisMidnight('2026-03-29').toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(parisMidnight('2026-03-30').toISOString()).toBe('2026-03-29T22:00:00.000Z');
    expect(parisDay(new Date('2026-12-15T23:00:00Z'))).toBe('2026-12-16');
  });

  it('reads a date-time with its zone as given', () => {
    expect(windowOf(['--since', '2026-12-14T12:00:00+01:00', '--until', '2026-12-15T00:00:00Z'])).toEqual([
      '2026-12-14T11:00:00.000Z',
      '2026-12-15T00:00:00.000Z'
    ]);
  });

  it.each([
    [['--since', '2026-12-14T12:00:00'], 'Cannot read the date "2026-12-14T12:00:00".'],
    [['--since', '2026-02-30'], 'Cannot read the date "2026-02-30".'],
    [['--until', '2026-13-01'], 'Cannot read the date "2026-13-01".'],
    [['--since', '2026-12-09T25:00:00Z'], 'Cannot read the date "2026-12-09T25:00:00Z".'],
    [['--since', 'last week'], 'Cannot read the date "last week".'],
    [['--since', '2026-12-16', '--until', '2026-12-09'], 'The window ends before it starts: --since must come before --until.'],
    [['--since', '2026-12-16', '--until', '2026-12-16'], 'The window ends before it starts: --since must come before --until.'],
    [['--since'], 'Cannot read "--since" without a value.'],
    [['--since', '--list'], 'Cannot read "--since" without a value.'],
    [['--days', '7'], 'Cannot read "--days".']
  ])('refuses %j', (argv, message) => {
    expect(optionsOf(argv, NOW)).toBe(message);
  });

  it('takes the session files to read, the folder that holds them, and --list', () => {
    expect(optionsOf(['--telemetry', 'a.jsonl', '--telemetry', 'b.jsonl', '--list', '--telemetry-dir', '/x'], NOW)).toMatchObject({
      telemetryFiles: ['a.jsonl', 'b.jsonl'],
      telemetryDir: '/x',
      list: true
    });
  });
});

const request = (at: string, role: string, effort: string, tokens: Partial<ApiRequest> = {}): ApiRequest => ({
  at,
  session: 's',
  role,
  run: '',
  model: 'claude-opus-5-5',
  effort,
  input: 10,
  output: 90,
  cacheRead: 900,
  cacheWrite: 0,
  costUsd: 1,
  ...tokens
});

/** The history of each ticket, oldest first: `open` entered awaiting_human with a note that has no label */
const HISTORIES = new Map([
  ['open', [commit('2026-12-14T11:00:00+01:00', 'in_review', 'n1'), commit('2026-12-14T12:00:00+01:00', 'awaiting_human', 'n1\nAlan: review round 3/3.')]]
]);

/** The same history as bd history --events gives it, newest first */
const EVENTS = new Map([
  [
    'open',
    [
      event('status_changed', '2026-12-14T11:00:00Z', whole('in_review', 'n1'), { notes: 'n1\nAlan: review round 3/3.', status: 'awaiting_human' }),
      event('status_changed', '2026-12-14T10:00:00Z', whole('open', 'n1'), { status: 'in_review' }),
      event('created', '2026-12-10T09:00:00Z')
    ]
  ]
]);

/** Two deliveries, one ticket below the bar; one gate created with a label and one before the window; one entry into awaiting_human with no label; requests in the window and outside it */
const SOURCES = {
  tickets: [
    ticket('d1', 'PR #1 merged.'),
    ticket('d2', 'PR #2 merged; superseded runs dropped.'),
    ticket('bar', 'Below the bar (owner decision).'),
    ticket('late', 'PR #3 merged.', { closed_at: '2026-12-16T08:00:00Z', updated_at: '2026-12-16T08:00:00Z' }),
    ticket('open', '', { status: 'awaiting_human', closed_at: undefined, close_reason: undefined, updated_at: '2026-12-14T11:00:00Z' })
  ],
  gates: [
    gate('g1', 'd1', 'missing: verify. Run live:check in your browser.', { created_at: '2026-12-11T10:00:00Z' }),
    gate('g0', 'd2', 'Owner: AC5 needs a fresh install.', { created_at: '2026-12-07T10:00:00Z' })
  ],
  histories: HISTORIES,
  requests: [
    request('2026-12-10T10:00:00.000Z', 'reviewer', 'max', { costUsd: 3, cacheRead: 2900 }),
    request('2026-12-11T10:00:00.000Z', 'dev-ui', 'xhigh', { cacheWrite: 500 }),
    request('2026-12-08T22:59:59.999Z', 'main', 'xhigh', { costUsd: 100 }),
    request('2026-12-15T23:00:00.000Z', 'main', 'xhigh', { costUsd: 100 })
  ],
  telemetryFiles: ['/x/2026-12-07T11-46-45-480Z-60923.jsonl']
};

describe('metricsOf: the window’s figures', () => {
  it('counts deliveries, interventions, labels, and the tokens and cost of the window only', () => {
    const metrics = metricsOf(WINDOW, SOURCES);
    expect(metrics.closed).toBe(3);
    expect(metrics.deliveries.map((delivery) => delivery.id)).toEqual(['d1', 'd2']);
    expect(metrics.undelivered.map(({ ticket: { id }, why: reason }) => [id, reason])).toEqual([['bar', 'below the bar']]);
    expect(metrics.interventions.map(({ kind, id, label }) => [kind, id, label])).toEqual([
      ['gate', 'g1', 'verify'],
      ['awaiting_human', 'open', undefined]
    ]);
    expect(metrics.labels).toEqual({ context: 0, verify: 1, permission: 0, taste: 0, none: 1 });
    // input, output, cache reads and cache writes: 10 + 90 + 2,900 for the reviewer, 10 + 90 + 900 + 500 for dev-ui
    expect([metrics.requests, metrics.tokens, metrics.costUsd]).toEqual([2, 4500, 4]);
    expect(metrics.firstRequest).toEqual(new Date('2026-12-10T10:00:00.000Z'));
    expect(metrics.groups.map((group) => [...group.key, group.costUsd])).toEqual([
      ['reviewer', 'claude-opus-5-5', 'max', 3],
      ['dev-ui', 'claude-opus-5-5', 'xhigh', 1]
    ]);
  });

  it('counts only the tickets closed now: a ticket reopened since keeps its close date', () => {
    const reopened = ticket('reopened', 'PR #4 merged.', { status: 'open' });
    const metrics = metricsOf(WINDOW, { ...SOURCES, tickets: [...SOURCES.tickets, reopened] });
    expect([metrics.closed, metrics.deliveries.map((delivery) => delivery.id)]).toEqual([3, ['d1', 'd2']]);
  });

  it('has no first request when no request falls in the window', () => {
    const metrics = metricsOf(WINDOW, { ...SOURCES, requests: SOURCES.requests.filter((one) => one.role === 'main') });
    expect([metrics.requests, metrics.firstRequest]).toEqual([0, undefined]);
  });
});

describe('main', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** A bd that answers from the fixtures, and the commands it was asked */
  const fakeBd = () => {
    const calls: string[][] = [];
    const bd = async (args: string[]): Promise<string> => {
      calls.push(args);
      if (args[0] === 'list') {
        return JSON.stringify(SOURCES.tickets);
      }
      if (args[0] === 'gate') {
        return JSON.stringify(SOURCES.gates);
      }
      return JSON.stringify(EVENTS.get(args[1] ?? '') ?? []);
    };
    return { bd, calls };
  };

  const sessionDir = (): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'factory-metrics-'));
    dirs.push(dir);
    writeFileSync(path.join(dir, '2026-12-07T11-46-45-480Z-60923.jsonl'), `${SOURCES.requests.map((line) => JSON.stringify(line)).join('\n')}\n{"at":"torn`);
    writeFileSync(path.join(dir, 'notes.txt'), 'not a session file');
    return dir;
  };

  it('prints the window’s figures, by role, model and effort, and the line for Alan’s report', async () => {
    const { bd, calls } = fakeBd();
    let out = '';
    let err = '';
    const code = await main(['--telemetry-dir', sessionDir()], {
      bd,
      now: new Date('2026-12-16T09:58:00Z'),
      write: (text) => {
        out += text;
      },
      warn: (text) => {
        err += text;
      }
    });
    expect(code).toBe(0);
    expect(calls).toEqual([
      ['list', '--all', '--brief', '--json', '--limit', '0', '--updated-after', '2026-12-08T22:59:00.000Z'],
      ['gate', 'list', '--all', '--json', '--limit', '0'],
      ['history', 'd1', '--events', '--json'],
      ['history', 'd2', '--events', '--json'],
      ['history', 'bar', '--events', '--json'],
      ['history', 'late', '--events', '--json'],
      ['history', 'open', '--events', '--json']
    ]);
    expect(err).toBe('Reading the history of 5 tickets changed in the window...\n');
    expect(out).toContain('Factory metrics from 2026-12-09 00:00 to 2026-12-16 00:00 (Europe/Paris, the end left out)');
    expect(out).toContain('Deliveries      2 of 3 tickets closed (not delivered: below the bar 1)');
    expect(out).toContain('Interventions   2: 1 gate created, 1 entry into awaiting_human; 1.000 per delivery');
    expect(out).toContain('Labels          context 0, verify 1, permission 0, taste 0; none 1 (50% of the interventions)');
    expect(out).toContain('Tokens          4,500, 0.0 M per delivery');
    expect(out).toContain('Cost            $4.00, $2.00 per delivery');
    // The folder's session files only: notes.txt is not one
    expect(out.split('\n')).toContain(
      'Telemetry       2 API requests in the window, the first at 2026-12-10 11:00, from 2026-12-07T11-46-45-480Z-60923.jsonl'
    );
    expect(out).toMatch(/reviewer\s+claude-opus-5-5\s+max\s+1\s+3,000\s+\$3\.00\s+75%\s+0\.0 M\s+\$1\.50/);
    expect(out.trimEnd().split('\n').at(-1)).toBe(
      '**Interventions par livraison** : 1,000 (2 interventions, 2 livraisons, 2026-12-09 → 2026-12-15) ; par livraison 0,0 M tokens, 2,00 $ ; sans label missing: 50%'
    );
  });

  it('lists each ticket and intervention with --list', async () => {
    const { bd } = fakeBd();
    let out = '';
    await main(['--list', '--telemetry', path.join(sessionDir(), '2026-12-07T11-46-45-480Z-60923.jsonl')], {
      bd,
      now: new Date('2026-12-16T09:58:00Z'),
      write: (text) => {
        out += text;
      },
      warn: () => undefined
    });
    expect(out).toContain('Deliveries (2)\n  d1  PR #1 merged.\n  d2  PR #2 merged; superseded runs dropped.');
    expect(out).toContain('Not delivered (1)\n  bar  below the bar: Below the bar (owner decision).');
    expect(out).toContain(`Interventions (2)\n  2026-12-11 11:00  ${'gate'.padEnd(14)}  g1  verify  missing: verify. Run live:check in your browser.`);
    expect(out).toContain('  2026-12-14 12:00  awaiting_human  open  none  Alan: review round 3/3.');
  });

  it('says when no delivery came, and fails when no session file was found', async () => {
    const bd = async (args: string[]): Promise<string> => (args[0] === 'gate' ? JSON.stringify(SOURCES.gates) : '[]');
    let out = '';
    let err = '';
    const code = await main(['--telemetry-dir', path.join(tmpdir(), 'factory-metrics-none')], {
      bd,
      now: new Date('2026-12-16T09:58:00Z'),
      write: (text) => {
        out += text;
      },
      warn: (text) => {
        err += text;
      }
    });
    expect(code).toBe(1);
    expect(err).toContain('No API request in the window: aucune session lue.\n');
    expect(out).toContain('Deliveries      0 of 0 tickets closed\n');
    expect(out).toContain('Interventions   1: 1 gate created, 0 entries into awaiting_human; - per delivery');
    expect(out).toContain('Tokens          - (no API request in the window)\nCost            - (no API request in the window)\n');
    expect(out.split('\n')).toContain('Telemetry       no API request in the window, from no session file');
    expect(out.trimEnd().split('\n').at(-1)).toBe('**Interventions par livraison** : aucune livraison (1 intervention, 2026-12-09 → 2026-12-15) ; aucune session lue');
  });

  it('says aucune session lue instead of tokens per delivery, and fails, when no request of its session files falls in the window', async () => {
    const { bd } = fakeBd();
    const outside = path.join(sessionDir(), 'outside.jsonl');
    writeFileSync(outside, SOURCES.requests.filter((one) => one.role === 'main').map((line) => JSON.stringify(line)).join('\n'));
    let out = '';
    const code = await main(['--telemetry', outside], {
      bd,
      now: new Date('2026-12-16T09:58:00Z'),
      write: (text) => {
        out += text;
      },
      warn: () => undefined
    });
    expect(code).toBe(1);
    expect(out.split('\n')).toContain('Telemetry       no API request in the window, from outside.jsonl');
    expect(out.trimEnd().split('\n').at(-1)).toBe(
      '**Interventions par livraison** : 1,000 (2 interventions, 2 livraisons, 2026-12-09 → 2026-12-15) ; aucune session lue ; sans label missing: 50%'
    );
  });

  it('prints the help, which says what an intervention is, and reads nothing', async () => {
    let out = '';
    const code = await main(['--help'], {
      bd: () => Promise.reject(new Error('no bd call expected')),
      write: (text) => {
        out += text;
      },
      warn: () => undefined
    });
    expect(code).toBe(0);
    expect(out).toMatch(/^Usage: factory-metrics\.ts/);
    expect(out).toContain('An intervention is one time the owner is needed');
    for (const rule of ['shorter than one minute', 'nothing merged', 'A pull request stated merged', 'aucune session lue']) {
      expect(out.replace(/\s+/g, ' ')).toContain(rule);
    }
  });

  it('refuses a command line it cannot read, with the usage', async () => {
    let err = '';
    const code = await main(['--since', 'yesterday'], {
      bd: async () => '[]',
      write: () => undefined,
      warn: (text) => {
        err += text;
      }
    });
    expect(code).toBe(2);
    expect(err).toMatch(/^Cannot read the date "yesterday"\.\nUsage: factory-metrics\.ts/);
  });
});
