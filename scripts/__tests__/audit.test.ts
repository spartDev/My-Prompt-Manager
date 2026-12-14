import { describe, expect, it } from 'vitest';

import { advisoriesOf, auditVerdict, WAIVERS, type Waiver } from '../audit.mjs';

/** Shaped like `npm audit --json`: the vulnerable package carries the advisory, its dependents name it by string. */
const advisory = (id: string, severity: string) => ({
  source: 1,
  name: 'pkg',
  title: `advisory ${id}`,
  url: `https://github.com/advisories/${id}`,
  severity
});

type Vulnerability = { via: unknown[]; nodes?: string[] };
const report = (vulnerabilities: Record<string, Vulnerability>) => ({ vulnerabilities });

/** A fixture advisory, not a real one: the tests of `auditVerdict` do not depend on what `WAIVERS` holds. */
const ID = 'GHSA-test-redos';

const GLOBBER = report({
  globber: { via: [advisory(ID, 'high')], nodes: ['node_modules/globber'] },
  bundler: { via: ['globber', 'walker'], nodes: ['node_modules/bundler'] },
  walker: { via: ['globber'], nodes: ['node_modules/walker'] }
});

const waiver = (id: string, until: string, devOnly?: boolean) => ({ id, reason: 'test', until, devOnly });

/** A package-lock.json where `dev` maps each installation path to whether it is a dev dependency only. */
const lockfile = (dev: Record<string, boolean>) => ({
  packages: Object.fromEntries(Object.entries(dev).map(([node, isDev]) => [node, isDev ? { dev: true } : {}]))
});

describe('advisoriesOf', () => {
  it('lists each advisory once, on the packages that carry it, not on their dependents', () => {
    const both = report({
      picomatch: { via: [advisory('GHSA-aaaa', 'high')], nodes: ['node_modules/picomatch'] },
      'other-picomatch': { via: [advisory('GHSA-aaaa', 'high'), 'picomatch'], nodes: ['node_modules/x/node_modules/picomatch'] },
      vite: { via: ['picomatch'], nodes: ['node_modules/vite'] }
    });

    expect(advisoriesOf(both)).toEqual([
      {
        id: 'GHSA-aaaa',
        title: 'advisory GHSA-aaaa',
        severity: 'high',
        packages: ['picomatch', 'other-picomatch'],
        nodes: ['node_modules/picomatch', 'node_modules/x/node_modules/picomatch']
      }
    ]);
  });

  it('reads a report with no vulnerabilities', () => {
    expect(advisoriesOf({ vulnerabilities: {} })).toEqual([]);
  });
});

describe('auditVerdict', () => {
  it('fails on an advisory of moderate or higher that no waiver names', () => {
    const { blocking, expired } = auditVerdict(GLOBBER, [], '2026-11-17');

    expect(blocking.map((a) => a.id)).toEqual([ID]);
    expect(expired).toEqual([]);
  });

  it('passes when a waiver in date names every advisory', () => {
    const { blocking, expired } = auditVerdict(GLOBBER, [waiver(ID, '2027-02-17')], '2026-11-17');

    expect(blocking).toEqual([]);
    expect(expired).toEqual([]);
  });

  it('still fails on another advisory while one is waived', () => {
    const two = report({
      globber: { via: [advisory(ID, 'high')] },
      lodash: { via: [advisory('GHSA-bbbb', 'moderate')] }
    });

    const { blocking } = auditVerdict(two, [waiver(ID, '2027-02-17')], '2026-11-17');

    expect(blocking.map((a) => a.id)).toEqual(['GHSA-bbbb']);
  });

  it('fails on a waiver past its date, and no longer waives its advisory', () => {
    const { blocking, expired } = auditVerdict(GLOBBER, [waiver(ID, '2027-02-17')], '2027-02-18');

    expect(expired.map((w) => w.id)).toEqual([ID]);
    expect(blocking.map((a) => a.id)).toEqual([ID]);
  });

  it('waives on the last day of the waiver, and does not count it expired', () => {
    expect(auditVerdict(GLOBBER, [waiver(ID, '2027-02-17')], '2027-02-17')).toEqual({ blocking: [], expired: [] });
  });

  it('lets low and info advisories through, as --audit-level=moderate did', () => {
    const low = report({ a: { via: [advisory('GHSA-low', 'low')] }, b: { via: [advisory('GHSA-info', 'info')] } });

    expect(auditVerdict(low, [], '2026-11-17').blocking).toEqual([]);
  });

  it('applies a devOnly waiver while the lockfile marks every installation dev', () => {
    const dev = lockfile({ 'node_modules/globber': true });

    expect(auditVerdict(GLOBBER, [waiver(ID, '2027-02-17', true)], '2026-11-17', dev).blocking).toEqual([]);
  });

  it('blocks a devOnly-waived advisory once a runtime dependency installs the package', () => {
    const runtime = lockfile({ 'node_modules/globber': false });

    const { blocking } = auditVerdict(GLOBBER, [waiver(ID, '2027-02-17', true)], '2026-11-17', runtime);

    expect(blocking.map((a) => a.id)).toEqual([ID]);
  });

  it('blocks a devOnly-waived advisory when one of its installations is not dev', () => {
    const nested = report({
      globber: {
        via: [advisory(ID, 'high')],
        nodes: ['node_modules/globber', 'node_modules/runtime-dep/node_modules/globber']
      }
    });
    const mixed = lockfile({ 'node_modules/globber': true, 'node_modules/runtime-dep/node_modules/globber': false });

    const { blocking } = auditVerdict(nested, [waiver(ID, '2027-02-17', true)], '2026-11-17', mixed);

    expect(blocking.map((a) => a.id)).toEqual([ID]);
  });

  it('blocks a devOnly-waived advisory when the lockfile does not list its installation', () => {
    const { blocking } = auditVerdict(GLOBBER, [waiver(ID, '2027-02-17', true)], '2026-11-17', lockfile({}));

    expect(blocking.map((a) => a.id)).toEqual([ID]);
  });
});

/** The keys of `Waiver`: typecheck fails here when a key is added to `Waiver` or taken out of it. */
const WAIVER_KEYS = Object.keys({ id: true, reason: true, until: true, devOnly: true } satisfies Record<keyof Waiver, true>);

/**
 * What is wrong with a waiver's shape. `auditVerdict` compares `until` to today as a string, so only a real
 * YYYY-MM-DD date expires on its day: '2027-2-17' sorts after '2027-12-31' and would waive all of 2027. A key
 * other than id, reason, until and devOnly is refused too: `devonly: true` leaves `devOnly` unset, so the waiver
 * also covers the advisory where it reaches a runtime dependency. Typecheck sees neither: it reads `audit.d.mts`,
 * not `WAIVERS`.
 */
const problemsOf = (waiver: Record<string, unknown>): string[] => {
  const { id, reason, until, devOnly } = waiver;
  const name = String(id);
  const problems: string[] = [];
  if (typeof id !== 'string' || !/^GHSA(-[0-9a-z]{4}){3}$/.test(id)) {
    problems.push(`id ${name} is not a GHSA id`);
  }
  if (typeof reason !== 'string' || reason.trim() === '') {
    problems.push(`${name} gives no reason`);
  }
  const day = new Date(`${String(until)}T00:00:00Z`);
  if (
    typeof until !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(until) ||
    Number.isNaN(day.getTime()) ||
    day.toISOString().slice(0, 10) !== until
  ) {
    problems.push(`${name} until ${String(until)} is not a YYYY-MM-DD date`);
  }
  if (devOnly !== undefined && typeof devOnly !== 'boolean') {
    problems.push(`${name} devOnly is not a boolean`);
  }
  for (const key of Object.keys(waiver).filter((key) => !WAIVER_KEYS.includes(key))) {
    problems.push(`${name} has the key ${key}, which the audit does not read`);
  }
  return problems;
};

describe('WAIVERS', () => {
  it('names each advisory by its lowercase GHSA id, with a reason, a YYYY-MM-DD until, a boolean devOnly if any, and no other key', () => {
    expect(WAIVERS.flatMap(problemsOf)).toEqual([]);
  });

  it('reads as malformed a waiver whose id, reason, until or devOnly is not of that shape, or that has another key', () => {
    const good = { id: 'GHSA-aaaa-bbbb-cccc', reason: 'no patched release', until: '2027-02-17' };

    expect(problemsOf(good)).toEqual([]);
    expect(problemsOf({ ...good, until: '2027-2-17' })).toHaveLength(1);
    expect(problemsOf({ ...good, until: '2027-02-30' })).toHaveLength(1);
    expect(problemsOf({ ...good, id: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc' })).toHaveLength(1);
    expect(problemsOf({ ...good, reason: ' ' })).toHaveLength(1);
    expect(problemsOf({ ...good, id: 'GHSA-AAAA-BBBB-CCCC' })).toHaveLength(1);
    expect(problemsOf({ ...good, devOnly: true })).toEqual([]);
    expect(problemsOf({ ...good, devOnly: 'yes' })).toHaveLength(1);
    expect(problemsOf({ ...good, devonly: true })).toHaveLength(1);
  });
});
