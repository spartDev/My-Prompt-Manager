// @vitest-environment node
/**
 * Which Renovate updates automerge, and the PR priority and group each update gets, do not depend on the
 * order of the packageRules of renovate.json (tickets My-Prompt-Manager-up97 and My-Prompt-Manager-xadi).
 * Renovate applies, in order, every rule that matches an update, and a later rule wins: an
 * `automerge: false` rule placed before an `automerge: true` rule that also matches loses. A GitHub
 * Actions major automerged that way (#466). Each rule therefore leaves out what another rule gives
 * another value (majors, release.yml, @types/chrome, @crxjs/vite-plugin, the Git hooks) instead of
 * counting on coming later. This test gives a sample of updates the automerge
 * docs/RENOVATE_CONFIGURATION.md states, and the PR priority and group of a few of them, then moves each
 * rule to every position and checks that no update's automerge, prPriority or groupName changes.
 *
 * `settingsOf` reads the rules as the Renovate major of MODELLED_RENOVATE_MAJOR does
 * (lib/util/package-rules/index.ts and its matchers, lib/util/string-match.ts), and a test fails when
 * package.json pins another major. A rule matches an update when each match option it sets matches. An
 * option matches when one of the values it reads matches its list: matchUpdateTypes reads the update
 * type and, for a bump, `bump` too, so a major that is a bump matches `bump` and `!major`;
 * matchFileNames reads the package file and each lock file. A list matches when one of its patterns
 * without `!` matches, if it has any, and none of its `!` patterns does; a pattern is `*`, a `/regex/`,
 * a name or a `name/**` glob, names and globs ignoring case. Any other match option or glob throws, and
 * so does `!*`, which Renovate's minimatch reads as leaving out only the names without a slash: read
 * otherwise, it would let an `automerge: false` rule hide an automerge that Renovate gives. A rule that
 * holds `extends`, `group` or an update-type object (`patch`, `major`…) throws too: Renovate resolves
 * or merges them apart from the rule's own settings, where settingsOf does not look, and each can set
 * automerge (`patch: { automerge: true }` automerges the patches the rule matches).
 *
 * Only renovate.json itself is read, not the presets of `extends`. Today's five set no automerge, in a
 * rule or elsewhere, and none of their rules sets prPriority (Renovate 44.197.1's resolver;
 * docs/RENOVATE_CONFIGURATION.md says to check again at each bump of the pin); their rules come before
 * these, so no move here reorders them. A test pins the list: a preset can set automerge where this
 * test does not look, as `:automergePatch` does with `patch: { automerge: true }`, which automerges
 * every patch, runtime dependencies included.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');

/** The Renovate major whose reading of packageRules `settingsOf` models */
const MODELLED_RENOVATE_MAJOR = '44';

/** The presets of renovate.json, which set no automerge */
const PRESETS = ['config:recommended', 'helpers:pinGitHubActionDigests', ':semanticCommits', ':pinAllExceptPeerDependencies', 'abandonments:recommended'];

/** The settings whose value must not depend on the order of the rules */
const SETTINGS = ['automerge', 'prPriority', 'groupName'] as const;

/** The keys of a rule that Renovate resolves or merges apart from its settings: a preset, the group object, the update-type objects */
const UNREAD_KEYS = ['extends', 'group', 'major', 'minor', 'patch', 'pin', 'pinDigest', 'digest', 'rollback', 'replacement', 'lockFileMaintenance'];

type Setting = (typeof SETTINGS)[number];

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
  /** Renovate matches a bump (a range raised, rangeStrategy bump) as `bump` as well as its update type */
  isBump: boolean;
  packageFile: string;
  lockFiles: string[];
}

/** The values of an update that each match option reads: the option matches when one of them matches its list */
const MATCH_OPTIONS: Record<string, (update: Update) => string[]> = {
  matchManagers: (update) => [update.manager],
  matchDatasources: (update) => [update.datasource],
  matchDepTypes: (update) => [update.depType],
  matchDepNames: (update) => [update.packageName],
  matchPackageNames: (update) => [update.packageName],
  matchUpdateTypes: (update) => (update.isBump ? [update.updateType, 'bump'] : [update.updateType]),
  matchFileNames: (update) => [update.packageFile, ...update.lockFiles]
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
  throw new Error(`settingsOf cannot read the glob ${pattern}: teach matchesPattern how Renovate's minimatch reads it`);
}

function matchesList(input: string, patterns: string[]): boolean {
  if (patterns.length === 0) {
    return false;
  }
  const positive = patterns.filter((pattern) => !pattern.startsWith('!'));
  const negative = patterns.filter((pattern) => pattern.startsWith('!')).map((pattern) => pattern.slice(1));
  if (negative.includes('*')) {
    throw new Error(`settingsOf cannot read !* in ${JSON.stringify(patterns)}: Renovate's minimatch reads it as leaving out only the names without a slash, not every name`);
  }
  if (positive.length > 0 && !positive.some((pattern) => matchesPattern(input, pattern))) {
    return false;
  }
  return !negative.some((pattern) => matchesPattern(input, pattern));
}

function matchesRule(rule: PackageRule, update: Update): boolean {
  const unread = UNREAD_KEYS.filter((key) => key in rule);
  if (unread.length > 0) {
    throw new Error(
      `settingsOf cannot read ${unread.join(', ')} in the rule "${rule.description ?? 'no description'}": Renovate resolves or merges it apart from the rule's settings, and it can set automerge (patch: { automerge: true } automerges the patches the rule matches). Set automerge, prPriority and groupName in the rule itself`
    );
  }
  return Object.entries(rule)
    .filter(([option]) => option.startsWith('match') || option.startsWith('exclude'))
    .every(([option, patterns]) => {
      const values = MATCH_OPTIONS[option];
      if (!values || !Array.isArray(patterns)) {
        throw new Error(`settingsOf cannot read ${option}: ${JSON.stringify(patterns)}: add it to MATCH_OPTIONS as Renovate reads it`);
      }
      return values(update).some((value) => matchesList(value, patterns as string[]));
    });
}

/** Each setting Renovate gives the update: the value of the last matching rule that sets it, if one does */
function settingsOf(rules: readonly PackageRule[], update: Update): Partial<Record<Setting, unknown>> {
  const settings: Partial<Record<Setting, unknown>> = {};
  for (const rule of rules) {
    if (matchesRule(rule, update)) {
      for (const setting of SETTINGS) {
        if (setting in rule) {
          settings[setting] = rule[setting];
        }
      }
    }
  }
  return settings;
}

/** Renovate's automerge for the update, false by default */
function automergeOf(rules: readonly PackageRule[], update: Update): boolean {
  return settingsOf(rules, update).automerge === true;
}

function action(updateType: string, workflow: string, isBump = false): Update {
  return {
    name: `GitHub Actions ${updateType}${isBump ? ' bump' : ''} in ${workflow}`,
    manager: 'github-actions',
    datasource: 'github-tags',
    depType: 'action',
    packageName: 'actions/checkout',
    updateType,
    isBump,
    packageFile: `.github/workflows/${workflow}`,
    lockFiles: []
  };
}

function npm(packageName: string, depType: string, updateType: string): Update {
  return {
    name: `${packageName} ${updateType} (${depType})`,
    manager: 'npm',
    datasource: 'npm',
    depType,
    packageName,
    updateType,
    isBump: false,
    packageFile: 'package.json',
    lockFiles: ['package-lock.json']
  };
}

/** Each update with the automerge docs/RENOVATE_CONFIGURATION.md gives it */
const EXPECTED: ReadonlyArray<readonly [Update, boolean]> = [
  [action('minor', 'pr-checks.yml'), true],
  [action('patch', 'pr-checks.yml'), true],
  [action('digest', 'pr-checks.yml'), true],
  [action('pinDigest', 'pr-checks.yml'), true],
  [action('pin', 'pr-checks.yml'), true],
  [action('major', 'pr-checks.yml'), false],
  [action('major', 'pr-checks.yml', true), false],
  [action('rollback', 'pr-checks.yml'), false],
  [action('replacement', 'pr-checks.yml'), false],
  [action('minor', 'release.yml'), false],
  [action('digest', 'release.yml'), false],
  [action('major', 'release.yml'), false],
  [npm('vitest', 'devDependencies', 'patch'), true],
  [npm('vitest', 'devDependencies', 'minor'), false],
  [npm('vitest', 'devDependencies', 'major'), false],
  [npm('@types/chrome', 'devDependencies', 'patch'), false],
  [npm('@types/chrome', 'devDependencies', 'major'), false],
  [npm('@crxjs/vite-plugin', 'devDependencies', 'patch'), false],
  [npm('husky', 'devDependencies', 'patch'), false],
  [npm('lint-staged', 'devDependencies', 'patch'), false],
  [npm('dompurify', 'dependencies', 'patch'), false],
  [npm('react', 'dependencies', 'patch'), false]
];

/**
 * The PR priority and group of a few sampled updates, as docs/RENOVATE_CONFIGURATION.md describes them:
 * majors come last but @types/chrome's, and release.yml's updates have their own group, so its PRs
 * (renovate/github-actions-release, renovate/major-github-actions-release) are apart from the others'.
 * A value deleted or changed fails here, not only one that depends on the order.
 */
const EXPECTED_SETTINGS: ReadonlyArray<readonly [Update, Partial<Record<Setting, unknown>>]> = [
  [npm('@types/chrome', 'devDependencies', 'major'), { prPriority: 5, groupName: 'chrome types' }],
  [npm('vitest', 'devDependencies', 'major'), { prPriority: -1 }],
  [action('major', 'pr-checks.yml'), { prPriority: -1, groupName: 'github actions' }],
  [action('minor', 'pr-checks.yml'), { groupName: 'github actions' }],
  [action('minor', 'release.yml'), { groupName: 'github actions (release.yml)' }],
  [action('major', 'release.yml'), { prPriority: -1, groupName: 'github actions (release.yml)' }]
];

function moved(rules: readonly PackageRule[], from: number, to: number): PackageRule[] {
  const order = rules.filter((_, index) => index !== from);
  order.splice(to, 0, rules[from]);
  return order;
}

/** Each setting of an update that a rule's move changes: `packageRules[i] (description) moved to positions: setting of update` */
function orderDependences(rules: readonly PackageRule[]): string[] {
  return rules.flatMap((rule, from) =>
    EXPECTED.flatMap(([update]) => {
      const inPlace = settingsOf(rules, update);
      const orders = rules.map((_, to) => [to, settingsOf(moved(rules, from, to), update)] as const);
      return SETTINGS.flatMap((setting) => {
        const positions = orders.filter(([, settings]) => settings[setting] !== inPlace[setting]).map(([to]) => to);
        return positions.length > 0
          ? [`packageRules[${from}] (${rule.description?.slice(0, 50) ?? 'no description'}) moved to ${positions.join(', ')}: ${setting} of ${update.name}`]
          : [];
      });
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

describe('renovate.json automerge, PR priority and groups do not depend on the order of its packageRules (tickets My-Prompt-Manager-up97 and -xadi, #466)', () => {
  const renovate = JSON.parse(readFileSync(path.join(ROOT, 'renovate.json'), 'utf8')) as { extends: string[]; packageRules: PackageRule[] };
  const rules = renovate.packageRules;

  it(`reads packageRules as the Renovate major package.json pins, ${MODELLED_RENOVATE_MAJOR}`, () => {
    const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string | undefined> };
    const pinned = /renovate@(\d+)/.exec(scripts['lint:renovate'] ?? '')?.[1];
    expect(pinned, 'The lint:renovate script of package.json pins renovate@<version>, which docs/RENOVATE_CONFIGURATION.md reads').toBeDefined();
    expect(
      pinned,
      `package.json pins Renovate ${pinned}, and this test reads packageRules as Renovate ${MODELLED_RENOVATE_MAJOR} does: read Renovate ${pinned}'s lib/util/package-rules/ (index.ts and the matchers) and lib/util/string-match.ts, update MATCH_OPTIONS, matchesRule and settingsOf where they changed, check with its preset resolver that PRESETS still set no automerge (to do at any bump, see docs/RENOVATE_CONFIGURATION.md), then set MODELLED_RENOVATE_MAJOR`
    ).toBe(MODELLED_RENOVATE_MAJOR);
  });

  it('extends only the presets that set no automerge', () => {
    expect(
      renovate.extends,
      "A preset can set automerge where this test does not look (:automergePatch sets patch: { automerge: true }, which automerges every patch, runtime dependencies included): check what a new preset sets with Renovate's resolver, then add it to PRESETS"
    ).toEqual(PRESETS);
  });

  it('sets automerge, prPriority and groupName only in its top-level packageRules, the only ones settingsOf reads', () => {
    const { packageRules: _read, ...rest } = renovate;
    const json = JSON.stringify(rest);
    expect(SETTINGS.filter((setting) => json.includes(`"${setting}"`))).toEqual([]);
  });

  it('samples updates of files that exist', () => {
    const files = EXPECTED.flatMap(([update]) => [update.packageFile, ...update.lockFiles]);
    expect(files.filter((file) => !existsSync(path.join(ROOT, file)))).toEqual([]);
  });

  it('gives each sampled update the automerge docs/RENOVATE_CONFIGURATION.md states', () => {
    expect(EXPECTED.filter(([update, expected]) => automergeOf(rules, update) !== expected).map(([update]) => update.name)).toEqual([]);
  });

  it('gives the @types/chrome majors, the other majors and the GitHub Actions updates in and outside release.yml their PR priority and group', () => {
    const wrong = EXPECTED_SETTINGS.flatMap(([update, expected]) => {
      const settings = settingsOf(rules, update);
      return (Object.keys(expected) as Setting[])
        .filter((setting) => settings[setting] !== expected[setting])
        .map((setting) => `${setting} of ${update.name}: ${JSON.stringify(settings[setting])}, not ${JSON.stringify(expected[setting])}`);
    });
    expect(wrong).toEqual([]);
  });

  it('gives each sampled update the same automerge, prPriority and groupName wherever any one rule is moved', () => {
    expect(
      orderDependences(rules),
      'A rule must leave out what another rule gives another value (!name in matchPackageNames, !path in matchFileNames, only the update types it means in matchUpdateTypes), not count on coming later'
    ).toEqual([]);
  });

  it('finds the order dependences of the rules before up97: majors, release.yml, the Git hooks, @types/chrome, @crxjs/vite-plugin', () => {
    // in place, they gave the documented automerge but to the rollbacks and replacements of actions, which automerged until ticket xadi
    expect(EXPECTED.filter(([update, expected]) => automergeOf(BEFORE_UP97, update) !== expected).map(([update]) => update.name)).toEqual([
      'GitHub Actions rollback in pr-checks.yml',
      'GitHub Actions replacement in pr-checks.yml'
    ]);

    const found = orderDependences(BEFORE_UP97);
    for (const [index, update] of [
      [2, 'GitHub Actions major in pr-checks.yml'],
      [3, 'GitHub Actions minor in release.yml'],
      [4, 'husky patch (devDependencies)'],
      [5, '@types/chrome patch (devDependencies)'],
      [6, '@crxjs/vite-plugin patch (devDependencies)']
    ] as const) {
      expect(found.filter((line) => line.startsWith(`packageRules[${index}] `) && line.endsWith(`: automerge of ${update}`))).toHaveLength(1);
    }
  });
});
