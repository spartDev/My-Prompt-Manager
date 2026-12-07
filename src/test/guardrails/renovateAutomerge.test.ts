// @vitest-environment node
/**
 * Which Renovate updates automerge does not depend on the order of the packageRules of renovate.json
 * (ticket My-Prompt-Manager-up97). Renovate applies, in order, every rule that matches an update, and
 * a later rule wins: an `automerge: false` rule placed before an `automerge: true` rule that also
 * matches loses. A GitHub Actions major automerged that way (#466). Each `automerge: true` rule
 * therefore leaves out what must not automerge (majors, release.yml, @types/chrome,
 * @crxjs/vite-plugin, the Git hooks) instead of counting on a later `automerge: false`. This test
 * gives a sample of updates the automerge docs/RENOVATE_CONFIGURATION.md states, then moves each rule
 * to every position and checks that no update's automerge changes.
 *
 * `automergeOf` reads the rules as Renovate 44 does (lib/util/package-rules/index.ts,
 * lib/util/string-match.ts): a rule matches an update when each match option it sets matches; a list
 * matches when one of its patterns without `!` matches, if it has any, and none of its `!` patterns
 * does; a pattern is `*`, a `/regex/`, a name or a `name/**` glob, names and globs ignoring case. Any
 * other match option or glob throws: read as matching nothing, it would let an `automerge: false`
 * rule hide an automerge that Renovate gives.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');

interface PackageRule {
  description?: string;
  automerge?: boolean;
  [option: string]: unknown;
}

interface Update {
  name: string;
  manager: string;
  datasource: string;
  depType: string;
  /** the packageName and the depName: they are equal for npm and GitHub Actions */
  packageName: string;
  updateType: string;
  packageFile: string;
}

/** The field of an update that each match option reads */
const MATCH_OPTIONS: Record<string, (update: Update) => string> = {
  matchManagers: (update) => update.manager,
  matchDatasources: (update) => update.datasource,
  matchDepTypes: (update) => update.depType,
  matchDepNames: (update) => update.packageName,
  matchPackageNames: (update) => update.packageName,
  matchUpdateTypes: (update) => update.updateType,
  matchFileNames: (update) => update.packageFile
};

/** Glob syntax beyond a name; `@(` and the other extglobs contain `(` */
const GLOB_SYNTAX = /[*?[\]{}()]/;

function matchesPattern(input: string, pattern: string): boolean {
  if (pattern === '*') {
    return true;
  }
  const regex = /^\/(.+)\/(i?)$/.exec(pattern);
  if (regex) {
    return new RegExp(regex[1], regex[2]).test(input);
  }
  const name = input.toLowerCase();
  const glob = pattern.toLowerCase();
  if (!GLOB_SYNTAX.test(glob)) {
    return name === glob;
  }
  if (glob.endsWith('/**') && !GLOB_SYNTAX.test(glob.slice(0, -3))) {
    return name.startsWith(glob.slice(0, -2));
  }
  throw new Error(`automergeOf cannot read the glob ${pattern}: teach matchesPattern how Renovate's minimatch reads it`);
}

function matchesList(input: string, patterns: string[]): boolean {
  if (patterns.length === 0) {
    return false;
  }
  const positive = patterns.filter((pattern) => !pattern.startsWith('!'));
  const negative = patterns.filter((pattern) => pattern.startsWith('!')).map((pattern) => pattern.slice(1));
  if (positive.length > 0 && !positive.some((pattern) => matchesPattern(input, pattern))) {
    return false;
  }
  return !negative.some((pattern) => matchesPattern(input, pattern));
}

function matchesRule(rule: PackageRule, update: Update): boolean {
  return Object.entries(rule)
    .filter(([option]) => option.startsWith('match') || option.startsWith('exclude'))
    .every(([option, patterns]) => {
      const field = MATCH_OPTIONS[option];
      if (!field || !Array.isArray(patterns)) {
        throw new Error(`automergeOf cannot read ${option}: ${JSON.stringify(patterns)}: add it to MATCH_OPTIONS as Renovate reads it`);
      }
      return matchesList(field(update), patterns as string[]);
    });
}

/** Renovate's automerge for the update: the last matching rule that sets automerge wins, false by default */
function automergeOf(rules: readonly PackageRule[], update: Update): boolean {
  let automerge = false;
  for (const rule of rules) {
    if (matchesRule(rule, update) && typeof rule.automerge === 'boolean') {
      automerge = rule.automerge;
    }
  }
  return automerge;
}

function action(updateType: string, workflow: string): Update {
  return {
    name: `GitHub Actions ${updateType} in ${workflow}`,
    manager: 'github-actions',
    datasource: 'github-tags',
    depType: 'action',
    packageName: 'actions/checkout',
    updateType,
    packageFile: `.github/workflows/${workflow}`
  };
}

function npm(packageName: string, depType: string, updateType: string): Update {
  return { name: `${packageName} ${updateType} (${depType})`, manager: 'npm', datasource: 'npm', depType, packageName, updateType, packageFile: 'package.json' };
}

/** Each update with the automerge docs/RENOVATE_CONFIGURATION.md gives it */
const EXPECTED: ReadonlyArray<readonly [Update, boolean]> = [
  [action('minor', 'pr-checks.yml'), true],
  [action('patch', 'pr-checks.yml'), true],
  [action('digest', 'pr-checks.yml'), true],
  [action('pinDigest', 'pr-checks.yml'), true],
  [action('major', 'pr-checks.yml'), false],
  [action('minor', 'release.yml'), false],
  [action('digest', 'release.yml'), false],
  [action('major', 'release.yml'), false],
  [npm('vitest', 'devDependencies', 'patch'), true],
  [npm('vitest', 'devDependencies', 'minor'), false],
  [npm('vitest', 'devDependencies', 'major'), false],
  [npm('@types/chrome', 'devDependencies', 'patch'), false],
  [npm('@crxjs/vite-plugin', 'devDependencies', 'patch'), false],
  [npm('husky', 'devDependencies', 'patch'), false],
  [npm('lint-staged', 'devDependencies', 'patch'), false],
  [npm('dompurify', 'dependencies', 'patch'), false],
  [npm('react', 'dependencies', 'patch'), false]
];

function moved(rules: readonly PackageRule[], from: number, to: number): PackageRule[] {
  const order = rules.filter((_, index) => index !== from);
  order.splice(to, 0, rules[from]);
  return order;
}

/** Each rule whose move changes an update's automerge: `packageRules[i] (description) moved to positions: update` */
function orderDependences(rules: readonly PackageRule[]): string[] {
  return rules.flatMap((rule, from) =>
    EXPECTED.flatMap(([update]) => {
      const inPlace = automergeOf(rules, update);
      const positions = rules.map((_, to) => to).filter((to) => automergeOf(moved(rules, from, to), update) !== inPlace);
      return positions.length > 0
        ? [`packageRules[${from}] (${rule.description?.slice(0, 50) ?? 'no description'}) moved to ${positions.join(', ')}: ${update.name}`]
        : [];
    })
  );
}

/** renovate.json's automerge rules before ticket up97, in their order: each automerge: false won only by coming later */
const BEFORE_UP97: PackageRule[] = [
  { description: 'devDependency patches', matchDepTypes: ['devDependencies'], matchUpdateTypes: ['patch'], automerge: true },
  { description: 'GitHub Actions', matchManagers: ['github-actions'], automerge: true },
  { description: 'majors', matchUpdateTypes: ['major'], automerge: false },
  { description: 'release.yml', matchFileNames: ['.github/workflows/release.yml'], automerge: false },
  { description: 'Git hooks', matchPackageNames: ['husky', 'lint-staged'], automerge: false },
  { description: '@types/chrome', matchPackageNames: ['@types/chrome'], automerge: false },
  { description: '@crxjs/vite-plugin', matchPackageNames: ['@crxjs/vite-plugin'], automerge: false }
];

describe('renovate.json automerge does not depend on the order of its packageRules (ticket My-Prompt-Manager-up97, #466)', () => {
  const renovate = JSON.parse(readFileSync(path.join(ROOT, 'renovate.json'), 'utf8')) as { packageRules: PackageRule[] };
  const rules = renovate.packageRules;

  it('sets automerge only in its top-level packageRules, the only ones automergeOf reads', () => {
    const { packageRules: _read, ...rest } = renovate;
    expect(JSON.stringify(rest)).not.toContain('"automerge"');
  });

  it('samples updates of files that exist', () => {
    expect(EXPECTED.map(([update]) => update.packageFile).filter((file) => !existsSync(path.join(ROOT, file)))).toEqual([]);
  });

  it('gives each sampled update the automerge docs/RENOVATE_CONFIGURATION.md states', () => {
    expect(EXPECTED.filter(([update, expected]) => automergeOf(rules, update) !== expected).map(([update]) => update.name)).toEqual([]);
  });

  it('gives each sampled update the same automerge wherever any one rule is moved', () => {
    expect(
      orderDependences(rules),
      'An automerge: true rule must leave out what must not automerge (!name in matchPackageNames, !path in matchFileNames, the update types in matchUpdateTypes), not count on a later automerge: false'
    ).toEqual([]);
  });

  it('finds the order dependences of the rules before up97: majors, release.yml, the Git hooks, @types/chrome, @crxjs/vite-plugin', () => {
    expect(EXPECTED.filter(([update, expected]) => automergeOf(BEFORE_UP97, update) !== expected)).toEqual([]);

    const found = orderDependences(BEFORE_UP97);
    for (const [index, update] of [
      [2, 'GitHub Actions major in pr-checks.yml'],
      [3, 'GitHub Actions minor in release.yml'],
      [4, 'husky patch (devDependencies)'],
      [5, '@types/chrome patch (devDependencies)'],
      [6, '@crxjs/vite-plugin patch (devDependencies)']
    ] as const) {
      expect(found.filter((line) => line.startsWith(`packageRules[${index}] `) && line.endsWith(`: ${update}`))).toHaveLength(1);
    }
  });
});
