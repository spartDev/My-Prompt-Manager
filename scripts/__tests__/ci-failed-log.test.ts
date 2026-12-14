import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(__dirname, '..', 'ci-failed-log.sh');

/**
 * macOS's own bash is 3.2, the oldest the script must run under; elsewhere the bash on PATH. CI_FAILED_LOG_BASH names
 * another, a bash 5 for instance: `CI_FAILED_LOG_BASH=/opt/homebrew/bin/bash npx vitest run scripts/__tests__/ci-failed-log.test.ts`.
 */
const BASH = process.env.CI_FAILED_LOG_BASH || (process.platform === 'darwin' && existsSync('/bin/bash') ? '/bin/bash' : 'bash');

/**
 * A run of the script starts bash, jq, awk and the fake gh, itself bash, find and jq, once per call: a test took 0.4 to
 * 0.6 s at loads of 40 to 60 on 10 cores (2026-12-13). A run past SCRIPT_LIMIT_MS, about 100 times that, is taken for
 * hung: spawnSync holds the worker, so Vitest cannot stop the script, the run's own limit does. A test runs the script
 * once; Vitest's limit comes after it.
 */
const SCRIPT_LIMIT_MS = 60_000;

const WORKSPACE = '/home/runner/work/My-Prompt-Manager/My-Prompt-Manager';
const REPO = 'https://github.com/spartDev/My-Prompt-Manager';
const SEP = ' › ';
const ESC = '\u001b';

/** A job log as the REST endpoint serves it: a byte order mark, then a timestamp on every line. */
const jobLog = (lines: string[]) => `﻿${lines.map((line, i) => `2026-11-21T12:03:${String(10 + (i % 50)).padStart(2, '0')}.8784980Z ${line}`).join('\n')}\n`;

const step = (command: string, output: string[]) => [`##[group]Run ${command}`, `${ESC}[36;1m${command}${ESC}[0m`, 'shell: /usr/bin/bash -e {0}', '##[endgroup]', ...output];

const SETUP = ["Current runner version: '2.338.2'", '##[group]Operating System', 'Ubuntu', '##[endgroup]'];

const header = (n: number, file: string, title: string) => `  ${n}) [chromium-extension]${SEP}${file}${SEP}${title} `;
const entry = (file: string, title: string) => `    [chromium-extension]${SEP}${file}${SEP}${title} `;

const attachment = (dir: string) => [
  '',
  '    attachment #1: screenshot (image/png) ────────',
  `    test-results/${dir}/test-failed-1.png`,
  '    ────────────',
  '',
  `    Error Context: test-results/${dir}/error-context.md`,
  '',
];

const ENOENT = [
  `    Error: ENOENT: no such file or directory, open '${WORKSPACE}/node_modules/lexical/Lexical.prod.js'`,
  '',
  '       at fixtures/platform-pages.ts:499',
  '',
  '      497 |',
  '    > 499 |   const source = fs.readFileSync(path.resolve(process.cwd(), "node_modules", file), "utf8");',
  '          |                     ^',
  `        at readModuleScript (${WORKSPACE}/tests/e2e/fixtures/platform-pages.ts:499:21)`,
  '',
  '    Error: page.goto: Target page, context or browser has been closed',
  '    Call log:',
  '      - navigating to "https://www.perplexity.ai/", waiting until "domcontentloaded"',
  '',
  '',
  '       at fixtures/platform-pages.ts:542',
  '',
  '    > 542 |   await page.goto(url, { waitUntil: "domcontentloaded" });',
  `        at openPlatform (${WORKSPACE}/tests/e2e/fixtures/platform-pages.ts:542:14)`,
];

const TO_HAVE_CSS = [
  '    Error: expect(locator).toHaveCSS(expected) failed',
  '',
  "    Locator:  locator('.prompt-library-icon-base')",
  '    Expected: "rgb(109, 40, 217) solid 2px"',
  '    Received: "2px solid rgb(109, 40, 217)"',
  '    Timeout:  10000ms',
  '',
  '    Call log:',
  '      - Expect "toHaveCSS" with timeout 10000ms',
  '        24 × locator resolved to <button tabindex="0">',
  '           - unexpected value "2px solid rgb(109, 40, 217)"',
  '',
  '',
  "    > 265 |       await expect(icon).toHaveCSS('outline', 'solid');",
  '          |                          ^',
  `        at ${WORKSPACE}/tests/e2e/content/custom-site.spec.ts:265:26`,
];

const CARET = ['tests/e2e/content/caret-insertion.spec.ts:45:5', 'An Insertion puts the Prompt where the caret is › perplexity-editor: Undo puts the draft back'] as const;
const CSS = ['tests/e2e/content/custom-site.spec.ts:232:5', 'Content script on a custom site › PROOF: keeps its focus ring (light)'] as const;
const FLAKY = ['tests/e2e/library/search.spec.ts:12:3', 'Search › finds a Prompt by its title'] as const;

/** The End-to-End job of a run whose Playwright suite failed: two failed tests, one retried, and one flaky test listed first. */
const PLAYWRIGHT_LOG = jobLog([
  ...SETUP,
  ...step('npm run test:e2e', [
    `  ${ESC}[32m✓${ESC}[39m    1 [chromium-extension]${SEP}tests/e2e/analytics/a.spec.ts:10:5${SEP}opens (11.9s)`,
    '[CI] Found service worker after 1 attempts',
    '',
    header(1, ...FLAKY),
    '',
    '    Error: expect(received).toBe(expected)',
    '       at tests/e2e/library/search.spec.ts:20:7',
    ...attachment('library-search-flaky'),
    header(2, ...CARET),
    '',
    ...ENOENT,
    ...attachment('content-caret-insertion'),
    '    Retry #1 ────────',
    '',
    '    Error: a different error on the retry',
    ...attachment('content-caret-insertion-retry1'),
    header(3, ...CSS),
    '',
    ...TO_HAVE_CSS,
    ...attachment('content-custom-site'),
    '  2 failed',
    entry(...CARET),
    entry(...CSS),
    '  1 flaky',
    entry(...FLAKY),
    '  7 skipped',
    '  659 passed (22.3m)',
    '##[error]Process completed with exit code 1.',
  ]),
  ...step('actions/upload-artifact@cf430e0', ['Artifact playwright-report successfully finalized.']),
  'Cleaning up orphan processes',
]);

/** The type check job of a run that failed on a TS error, which the problem matcher prints as an error line. */
const TYPECHECK_LOG = jobLog([
  ...SETUP,
  ...step('npm ci --prefer-offline --no-audit', ['added 900 packages in 9s']),
  ...step('echo "MANDATORY: Running TypeScript strict type checking"', [
    'MANDATORY: Running TypeScript strict type checking',
    '',
    '> prompt-library-extension@2.0.0 typecheck',
    '> tsc --noEmit',
    '',
    "##[error]src/content/platforms/platform-manager.ts(532,16): error TS2339: Property '__promptLibraryDebug' does not exist on type 'Window & typeof globalThis'.",
    '##[error]Process completed with exit code 2.',
  ]),
  ...step('echo "TypeScript Configuration:"', ['strict: true']),
]);

/** What the runner prints once the last step has run: post steps, job outputs, cleanup. */
const POST_JOB = [
  'Post job cleanup.',
  '[command]/usr/bin/git version',
  'git version 2.55.0',
  'Removing credentials config',
  'Evaluate and set job outputs',
  "Set output 'cache-hit'",
  'Cleaning up orphan processes',
];

const OLD_MAIN = '5958f794aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const NEW_MAIN = 'a93ea3b6bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/** A job of a pull_request run whose failing step is its last one, its checkout of the merge of the head into `base`. */
const npmCiLog = (base: string, after: string[] = POST_JOB) =>
  jobLog([
    ...SETUP,
    ...step('actions/checkout@3d3c42e', [`HEAD is now at 6a7fee1 Merge 9424b073874a9d651769cdd1e041eeae66f3069c into ${base}`]),
    ...step('npm ci --prefer-offline --no-audit', [
      "npm error Invalid: lock file's postcss@8.5.30 does not satisfy postcss@8.5.31",
      'npm error A complete log of this run can be found in: /home/runner/.npm/_logs/debug-0.log',
      '##[error]Process completed with exit code 1.',
    ]),
    ...after,
  ]);

const GATE = '✅ Quality Gate Summary';

/**
 * The Quality Gate's log, as run 49165754234 of PR #769 printed it: its first step prints the result of each job it
 * needs and fails unless all succeeded. Then `after`, its next steps.
 */
const gateLog = (results: [string, string][], after: string[] = []) => {
  const passed = results.every(([, result]) => result === 'success');
  return jobLog([
    ...SETUP,
    ...step('echo "📋 Quality Gate Summary for PR #769"', [
      '📋 Quality Gate Summary for PR #769',
      '==================================',
      ...results.map(([name, result]) => `${name}: ${result}`),
      '',
      ...(passed
        ? ['🎉 ✅ ALL QUALITY GATES PASSED!']
        : ['❌ 🚨 QUALITY GATES FAILED!', '🛑 This PR does not meet the mandatory requirements.', '##[error]Process completed with exit code 1.']),
    ]),
    ...after,
  ]);
};

/** The Quality Gate's second step, which posts its results on the PR, failing. */
const COMMENT_FAILED = step('actions/github-script@3a2844b', [
  'RequestError [HttpError]: Resource not accessible by integration',
  '##[error]Unhandled error: HttpError: Resource not accessible by integration',
]);

/** The Security & Dependencies job of run 49165754234: the audit found an advisory. */
const AUDIT_LOG = jobLog([
  ...SETUP,
  ...step('echo "🔒 Running npm security audit..."', [
    '🔒 Running npm security audit...',
    'audit: moderate css-what: Deeply nested selectors overflow the parser call stack (css-what)',
    '##[error]Process completed with exit code 1.',
  ]),
]);

/** What GitHub names a skipped matrix job of a draft's run, the expression left as it is (run 48171198563). */
const SHARD_EXPRESSION = `🎯 E2E Shard \${{ matrix.shard }}/3`;

/**
 * A workflow file shaped as .github/workflows/pr-checks.yml: job names unquoted, in double or single quotes, with an
 * expression and a comment, or none (`build`), a matrix, and `name:` keys deeper down that are no job's.
 */
const WORKFLOW = `name: 🔍 Pull Request Checks

on:
  pull_request:
    branches: [main]

jobs:
  # Job 1: Setup dependencies
  setup:
    name: 📦 Dependencies & Setup
    runs-on: ubuntu-latest
    steps:
      - name: 🛎️ Checkout Repository
        uses: actions/checkout@v6

  type-check:
    name: "📘 TypeScript Type Checking"
    needs: setup
    steps:
      - run: |
          echo "name: not a job"

  test:
    name: 🧪 Test Suite & Coverage
    needs: [setup, type-check]
    strategy:
      matrix:
        node-version: ['22.x', '24.x']

  e2e-shard:
    name: 🎯 E2E Shard \${{ matrix.shard }}/3 # one job per shard
    needs: setup
    strategy:
      matrix:
        shard: [1, 2, 3]

  e2e:
    name: '🎯 End-to-End Tests'
    needs: [setup, e2e-shard]
    steps:
      - uses: actions/upload-artifact@v4
        with:
          name: playwright-report

  build:
    needs: [type-check, test]

  quality-gate:
    name: ${GATE}
    needs: [setup, type-check, test, e2e, build]
`;

interface Check {
  name: string;
  workflowName?: string;
  status?: string;
  conclusion?: string | null;
  startedAt?: string | null;
  detailsUrl?: string;
}

const job = (run: number, id: number, name: string, conclusion: string | null, startedAt: string | null, over: Partial<Check> = {}): Check => ({
  name,
  workflowName: 'Pull Request Checks',
  status: conclusion === null ? 'IN_PROGRESS' : 'COMPLETED',
  conclusion,
  startedAt,
  detailsUrl: `${REPO}/actions/runs/${run}/job/${id}`,
  ...over,
});

describe('ci-failed-log.sh', { timeout: SCRIPT_LIMIT_MS + 10_000 }, () => {
  let bin: string;
  let logDir: string;

  /**
   * Puts a fake `gh` first on PATH. Each call records its arguments in `call-<n>`, NUL-separated, then answers:
   * `pr view` from `pr.json`, `run view` from `run.json`, `run list` from `runs.json`, `workflow view` from
   * `workflow` as it is, `api --help` with a help that names --allow-escape-sequences unless `noEscapes` is given, and
   * a job's log from `logs/<job id>`, or an error when that file is missing. A branch from `branch.json`, the commit at
   * its tip being `tip`, or an error when `tip` is not given. The jobs of a run's attempt from `attempt.json`, the ids
   * of `attemptJobs`. `'error'` for `pr`, `run` or `runs`, or no `workflow` or `attemptJobs`, makes that read fail, as a
   * 404 does. Like gh, it applies the call's `--jq` and prints strings raw.
   */
  const fakeGh = (responses: {
    pr?: object | 'error';
    run?: object | 'error';
    runs?: object[] | 'error';
    workflow?: string;
    attemptJobs?: number[];
    tip?: string;
    logs?: Record<number, string>;
    noEscapes?: boolean;
  }) => {
    mkdirSync(path.join(bin, 'logs'));
    if (responses.workflow !== undefined) {
      writeFileSync(path.join(bin, 'workflow.yml'), responses.workflow);
    }
    const answers = {
      pr: responses.pr ?? {},
      run: responses.run ?? {},
      runs: responses.runs ?? [],
      branch: responses.tip ? { name: 'main', commit: { sha: responses.tip } } : 'error',
      attempt: responses.attemptJobs ? { total_count: responses.attemptJobs.length, jobs: responses.attemptJobs.map((id) => ({ id })) } : 'error',
    };
    for (const [name, answer] of Object.entries(answers)) {
      if (answer !== 'error') {
        writeFileSync(path.join(bin, `${name}.json`), JSON.stringify(answer));
      }
    }
    for (const [id, log] of Object.entries(responses.logs ?? {})) {
      writeFileSync(path.join(bin, 'logs', id), log);
    }
    writeFileSync(
      path.join(bin, 'gh'),
      `#!/usr/bin/env bash
bin="${bin}"
n=$(find "$bin" -maxdepth 1 -name 'call-*' | wc -l | tr -d ' ')
printf '%s\\0' "$@" > "$bin/call-$n"
filter= prev=
for arg; do [ "$prev" = --jq ] && filter=$arg; prev=$arg; done
answer() {
  [ -f "$1" ] || { echo "HTTP 404: Not Found" >&2; exit 1; }
  if [ -n "$filter" ]; then jq -r "$filter" "$1"; else cat "$1"; fi
}
case "$1 $2" in
  "pr view") answer "$bin/pr.json" ;;
  "run view") answer "$bin/run.json" ;;
  "run list") answer "$bin/runs.json" ;;
  "workflow view") filter=; answer "$bin/workflow.yml" ;;
  "api --help") ${responses.noEscapes ? 'echo "      --hostname string"' : 'echo "      --allow-escape-sequences   Allow printing terminal escape sequences"'} ;;
  *)
    for arg; do
      case $arg in
        */branches/*) answer "$bin/branch.json"; exit ;;
        */attempts/*/jobs*) answer "$bin/attempt.json"; exit ;;
        */actions/jobs/*/logs)
          id=\${arg%/logs}; id=\${id##*/}
          if [ -f "$bin/logs/$id" ]; then cat "$bin/logs/$id"; exit 0; fi
          echo "HTTP 410: Server Error" >&2; exit 1 ;;
      esac
    done
    echo "unexpected call: $*" >&2; exit 1 ;;
esac
`
    );
    chmodSync(path.join(bin, 'gh'), 0o755);
  };

  const calls = () =>
    readdirSync(bin)
      .filter((name) => name.startsWith('call-'))
      .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
      .map((name) => readFileSync(path.join(bin, name), 'utf8').split('\0').slice(0, -1));

  const run = (args: string[]) => {
    const result = spawnSync(BASH, [SCRIPT, ...args], {
      encoding: 'utf8',
      input: '',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CI_FAILED_LOG_DIR: logDir },
      timeout: SCRIPT_LIMIT_MS,
    });
    // The error of a script that could not start or overflowed its buffer, or one that says it ran past its limit
    const error: NodeJS.ErrnoException | undefined = result.error;
    if (error?.code === 'ETIMEDOUT') {
      throw new Error(`ci-failed-log.sh ${args.join(' ')} did not run to its end within ${SCRIPT_LIMIT_MS / 1000} s`, { cause: error });
    }
    if (error) {
      throw error;
    }
    return result;
  };

  beforeEach(() => {
    bin = mkdtempSync(path.join(tmpdir(), 'ci-failed-log-'));
    logDir = path.join(bin, 'saved');
  });

  afterEach(() => {
    rmSync(bin, { recursive: true, force: true });
  });

  describe('a Playwright job', () => {
    beforeEach(() => {
      fakeGh({
        pr: {
          headRefOid: '1d329e57b371d19666e17f02569a06c0f0678b5a',
          statusCheckRollup: [job(44901258315, 136838950235, 'End-to-End Tests', 'FAILURE', '2026-11-21T12:00:30Z'), job(44901258315, 136837447118, 'Dependencies & Setup', 'SUCCESS', '2026-11-21T11:58:00Z')],
        },
        logs: { 136838950235: PLAYWRIGHT_LOG },
      });
    });

    it('prints the counts, then each failed test with its file:line, its title and the error lines of its first attempt', () => {
      const result = run(['606']);
      const savedLog = path.join(logDir, 'job-136838950235.log');

      expect(result.status).toBe(1);
      expect(result.stdout).toBe(
        [
          'PR #606 at 1d329e5: 1 of 2 checks failed.',
          '',
          '== End-to-End Tests',
          `Run 44901258315, job 136838950235. Full log: ${savedLog}`,
          'Playwright: 2 failed, 1 flaky, 7 skipped, 659 passed (22.3m)',
          '',
          `FAILED  ${CARET[0]}  (2 attempts, the first shown)`,
          `    ${CARET[1]}`,
          "    Error: ENOENT: no such file or directory, open 'node_modules/lexical/Lexical.prod.js'",
          '      at fixtures/platform-pages.ts:499',
          '    Error: page.goto: Target page, context or browser has been closed',
          '      at fixtures/platform-pages.ts:542',
          '',
          `FAILED  ${CSS[0]}`,
          `    ${CSS[1]}`,
          '    Error: expect(locator).toHaveCSS(expected) failed',
          "    Locator:  locator('.prompt-library-icon-base')",
          '    Expected: "rgb(109, 40, 217) solid 2px"',
          '    Received: "2px solid rgb(109, 40, 217)"',
          '    Timeout:  10000ms',
          '      at tests/e2e/content/custom-site.spec.ts:265:26',
          '',
          `FLAKY (passed on a retry)  ${FLAKY[0]}`,
          `    ${FLAKY[1]}`,
          '    Error: expect(received).toBe(expected)',
          '      at tests/e2e/library/search.spec.ts:20:7',
          '',
        ].join('\n')
      );
    });

    it('saves the whole log with no byte order mark, timestamp or color code', () => {
      run(['606']);

      const saved = readFileSync(path.join(logDir, 'job-136838950235.log'), 'utf8');
      expect(saved).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
      expect(saved).not.toContain('﻿');
      expect(saved).not.toContain(ESC);
      expect(saved.split('\n')).toContain('##[group]Run npm run test:e2e');
      expect(saved.split('\n')).toContain('    Error: a different error on the retry');
    });

    it('asks gh for the job log through the REST endpoint, its color codes allowed', () => {
      run(['606']);

      expect(calls()).toContainEqual(['api', '--allow-escape-sequences', 'repos/{owner}/{repo}/actions/jobs/136838950235/logs']);
    });

    it('leaves out the flag with a gh too old to know it', () => {
      rmSync(bin, { recursive: true, force: true });
      mkdirSync(bin);
      fakeGh({
        pr: { headRefOid: 'abc1234def', statusCheckRollup: [job(1, 2, 'End-to-End Tests', 'FAILURE', '2026-11-21T12:00:30Z')] },
        logs: { 2: PLAYWRIGHT_LOG },
        noEscapes: true,
      });

      expect(run(['606']).status).toBe(1);
      expect(calls()).toContainEqual(['api', 'repos/{owner}/{repo}/actions/jobs/2/logs']);
    });
  });

  describe('another job', () => {
    it('prints the steps that reported an error, with their error lines', () => {
      fakeGh({
        pr: { headRefOid: 'e3d04ee1234', statusCheckRollup: [job(47838794682, 146697069169, 'TypeScript Type Checking', 'FAILURE', '2026-12-07T14:11:30Z')] },
        logs: { 146697069169: TYPECHECK_LOG },
      });

      const result = run(['662']);

      expect(result.status).toBe(1);
      expect(result.stdout).toBe(
        [
          'PR #662 at e3d04ee: 1 of 1 checks failed.',
          '',
          '== TypeScript Type Checking',
          `Run 47838794682, job 146697069169. Full log: ${path.join(logDir, 'job-146697069169.log')}`,
          'Step: echo "MANDATORY: Running TypeScript strict type checking"',
          '  MANDATORY: Running TypeScript strict type checking',
          '  > prompt-library-extension@2.0.0 typecheck',
          '  > tsc --noEmit',
          "  error: src/content/platforms/platform-manager.ts(532,16): error TS2339: Property '__promptLibraryDebug' does not exist on type 'Window & typeof globalThis'.",
          '  error: Process completed with exit code 2.',
          '',
        ].join('\n')
      );
    });

    it('keeps the last 50 lines of a long step and says how many are left in the full log', () => {
      const output = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
      fakeGh({
        pr: { headRefOid: 'abc1234def', statusCheckRollup: [job(1, 2, 'Unit tests', 'FAILURE', '2026-12-07T14:11:30Z')] },
        logs: { 2: jobLog(step('npm run test:coverage', [...output, '##[error]Process completed with exit code 1.'])) },
      });

      const lines = run(['1']).stdout.split('\n');

      expect(lines).toContain('  (11 lines above it in the full log)');
      expect(lines).not.toContain('  line 11');
      expect(lines).toContain('  line 12');
      expect(lines).toContain('  line 60');
    });

    it('names a failed check that is not an Actions job, with its link, and goes on to the next', () => {
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [
            { name: 'CodeQL', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: '2026-12-07T14:10:00Z', detailsUrl: `${REPO}/runs/146704935361` },
            job(1, 2, 'TypeScript Type Checking', 'FAILURE', '2026-12-07T14:11:30Z'),
          ],
        },
        logs: { 2: TYPECHECK_LOG },
      });

      const result = run(['1']);

      expect(result.stdout).toContain(`== CodeQL\nNot a GitHub Actions job, so no log here: ${REPO}/runs/146704935361\n\n== TypeScript Type Checking\n`);
      expect(result.status).toBe(1);
    });

    it('says when a log cannot be read and goes on to the next job', () => {
      fakeGh({
        pr: { headRefOid: 'abc1234def', statusCheckRollup: [job(1, 2, 'Expired', 'FAILURE', '2026-12-07T14:10:00Z'), job(1, 3, 'TypeScript Type Checking', 'FAILURE', '2026-12-07T14:11:30Z')] },
        logs: { 3: TYPECHECK_LOG },
      });

      const result = run(['1']);

      expect(result.stdout).toContain(`== Expired\nIts log could not be read: ${REPO}/actions/runs/1/job/2\n\n== TypeScript Type Checking\n`);
      expect(result.stdout).toContain('error TS2339');
      expect(result.status).toBe(1);
    });
  });

  describe('the Quality Gate', () => {
    const NEEDS: [string, string][] = [
      ['📦 Dependencies & Setup', 'success'],
      ['🎯 End-to-End Tests', 'skipped'],
      ['🔒 Security & Dependencies', 'failure'],
      ['🌈 Workflow Lint', 'success'],
    ];
    const rollup = [job(1, 2, '🔒 Security & Dependencies', 'FAILURE', '2026-12-13T21:24:21Z'), job(1, 3, GATE, 'FAILURE', '2026-12-13T21:31:42Z')];
    /** What the script prints of the Quality Gate: its block, the last one. */
    const gateBlock = (stdout: string) => stdout.slice(stdout.indexOf(`== ${GATE}\n`));

    it('names in one line the jobs it needs that did not succeed, not its step that repeats the blocks above it', () => {
      fakeGh({ pr: { headRefOid: 'd254f4721ddb', statusCheckRollup: rollup }, logs: { 2: AUDIT_LOG, 3: gateLog(NEEDS) } });

      const result = run(['769']);

      expect(gateBlock(result.stdout)).toBe(
        [
          `== ${GATE}`,
          `Run 1, job 3. Full log: ${path.join(logDir, 'job-3.log')}`,
          'Jobs it needs that did not succeed: 🎯 End-to-End Tests (skipped), 🔒 Security & Dependencies (failure).',
          '',
        ].join('\n')
      );
      expect(result.stdout).toContain('== 🔒 Security & Dependencies\n');
      expect(result.stdout).toContain('  audit: moderate css-what');
      expect(result.status).toBe(1);
    });

    it('then shows another step of its own that reported an error', () => {
      fakeGh({ pr: { headRefOid: 'd254f4721ddb', statusCheckRollup: rollup }, logs: { 2: AUDIT_LOG, 3: gateLog(NEEDS, COMMENT_FAILED) } });

      expect(gateBlock(run(['769']).stdout)).toMatch(
        /\nJobs it needs that did not succeed: [^\n]+\nStep: actions\/github-script@3a2844b\n {2}RequestError \[HttpError\]: [^\n]+\n {2}error: Unhandled error: [^\n]+\n$/
      );
    });

    it('reads as any other job a Quality Gate that failed while every job it needs succeeded', () => {
      const succeeded = NEEDS.map(([name]): [string, string] => [name, 'success']);
      fakeGh({ pr: { headRefOid: 'd254f4721ddb', statusCheckRollup: [job(1, 3, GATE, 'FAILURE', '2026-12-13T21:31:42Z')] }, logs: { 3: gateLog(succeeded, COMMENT_FAILED) } });

      const block = gateBlock(run(['769']).stdout);

      expect(block).not.toContain('Jobs it needs');
      expect(block).toMatch(/\nStep: actions\/github-script@3a2844b\n/);
    });
  });

  describe('which checks', () => {
    it('reads only the latest run of each workflow on the head commit, in the order its jobs started', () => {
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [
            job(100, 10, 'Quality Gate Summary', 'FAILURE', '2026-12-07T14:23:42Z'),
            job(100, 11, 'TypeScript Type Checking', 'FAILURE', '2026-12-07T14:22:58Z'),
            job(200, 21, 'Quality Gate Summary', 'FAILURE', '2026-12-07T15:10:00Z'),
            job(200, 20, 'TypeScript Type Checking', 'FAILURE', '2026-12-07T15:00:43Z'),
            job(90, 9, 'Analyze (actions)', 'SUCCESS', '2026-12-07T14:22:18Z', { workflowName: 'CodeQL' }),
          ],
        },
        logs: { 20: TYPECHECK_LOG, 21: TYPECHECK_LOG },
      });

      const result = run(['1']);

      expect(result.stdout.split('\n').filter((line) => line.startsWith('Run '))).toEqual([
        expect.stringMatching(/^Run 200, job 20\. /),
        expect.stringMatching(/^Run 200, job 21\. /),
      ]);
      expect(result.stdout).toMatch(/^PR #1 at abc1234: 2 of 3 checks failed\.\n/);
    });

    it("judges a workflow by its latest run in the runs of the commit, not by the checks: an older run's do not stand for a newer run queued with none", () => {
      // A push while run 100 went on: run 100 cancelled, run 200 queued, with no job yet and so no check.
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [job(100, 10, '📦 Dependencies & Setup', 'SUCCESS', '2026-12-07T14:20:00Z'), job(100, 11, '📘 TypeScript Type Checking', 'CANCELLED', '2026-12-07T14:21:00Z')],
        },
        runs: [
          { databaseId: 200, workflowName: 'Pull Request Checks', workflowDatabaseId: 179246935, status: 'queued', conclusion: '' },
          { databaseId: 100, workflowName: 'Pull Request Checks', workflowDatabaseId: 179246935, status: 'completed', conclusion: 'cancelled' },
        ],
        workflow: WORKFLOW,
      });

      const result = run(['1']);

      expect(result.stdout).toBe(
        `PR #1 at abc1234: nothing has failed yet; not started yet: 📦 Dependencies & Setup, 📘 TypeScript Type Checking, 🧪 Test Suite & Coverage, ${SHARD_EXPRESSION}, 🎯 End-to-End Tests, build, ${GATE}.\n`
      );
      expect(result.status).toBe(3);
    });

    it('keeps one check per name in each workflow: the failed build of one is not hidden by the passed build of another', () => {
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [job(10, 1, 'build', 'FAILURE', '2026-12-07T14:10:00Z', { workflowName: 'Docs' }), job(20, 2, 'build', 'SUCCESS', '2026-12-07T14:20:00Z', { workflowName: 'Extension' })],
        },
      });

      const result = run(['1']);

      expect(result.stdout).toBe(['PR #1 at abc1234: 1 of 2 checks failed.', '', '== build', `Its log could not be read: ${REPO}/actions/runs/10/job/1`, ''].join('\n'));
      expect(result.status).toBe(1);
    });

    it('tells two workflows of the same name apart by their ids: the failed checks of each are shown, the older run of one left out', () => {
      // Shaped as PR #799's rollup and the runs of its head dcaef27 (2026-12-14): a check names its workflow by name
      // only; the runs of the commit name it by id as well. Workflows 111 and 222 are both named CI.
      const CI = { workflowName: 'CI' };
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [
            job(5, 50, 'build', 'FAILURE', '2026-12-07T14:00:00Z', CI),
            job(10, 1, 'build', 'FAILURE', '2026-12-07T14:10:00Z', CI),
            job(20, 2, 'build', 'SUCCESS', '2026-12-07T14:20:00Z', CI),
            job(20, 3, 'lint', 'FAILURE', '2026-12-07T14:21:00Z', CI),
          ],
        },
        runs: [
          { databaseId: 20, attempt: 1, workflowDatabaseId: 222, workflowName: 'CI', status: 'completed', conclusion: 'failure', url: `${REPO}/actions/runs/20` },
          { databaseId: 10, attempt: 1, workflowDatabaseId: 111, workflowName: 'CI', status: 'completed', conclusion: 'failure', url: `${REPO}/actions/runs/10` },
          { databaseId: 5, attempt: 1, workflowDatabaseId: 111, workflowName: 'CI', status: 'completed', conclusion: 'failure', url: `${REPO}/actions/runs/5` },
        ],
      });

      const result = run(['1']);

      expect(result.stdout).toBe(
        [
          'PR #1 at abc1234: 2 of 3 checks failed.',
          '',
          '== build',
          `Its log could not be read: ${REPO}/actions/runs/10/job/1`,
          '',
          '== lint',
          `Its log could not be read: ${REPO}/actions/runs/20/job/3`,
          '',
        ].join('\n')
      );
      expect(result.status).toBe(1);
    });

    it("leaves out a run older than the 100 the runs of the commit list, when a listed run bears its workflow's name", () => {
      // gh run list gives the latest runs first: run 5 of CI is past its --limit, run 10 of CI is listed.
      const CI = { workflowName: 'CI' };
      fakeGh({
        pr: { headRefOid: 'abc1234def', statusCheckRollup: [job(5, 50, 'build', 'FAILURE', '2026-12-07T14:00:00Z', CI), job(10, 1, 'build', 'SUCCESS', '2026-12-07T14:10:00Z', CI)] },
        runs: [{ databaseId: 10, attempt: 1, workflowDatabaseId: 111, workflowName: 'CI', status: 'completed', conclusion: 'success', url: `${REPO}/actions/runs/10` }],
      });

      const result = run(['1']);

      expect(result.stdout).toBe('PR #1 at abc1234: all 1 checks passed.\n');
      expect(result.status).toBe(0);
    });

    it("leaves out a run older than the 100 listed when a listed run bears its workflow's name, a name that holds a control character", () => {
      // The rollup gives the name with its ESC; the runs of the commit give it with a space in its place.
      const CI = { workflowName: `CI${ESC}[31m` };
      fakeGh({
        pr: { headRefOid: 'abc1234def', statusCheckRollup: [job(5, 50, 'build', 'FAILURE', '2026-12-07T14:00:00Z', CI), job(10, 1, 'build', 'SUCCESS', '2026-12-07T14:10:00Z', CI)] },
        runs: [{ databaseId: 10, attempt: 1, workflowDatabaseId: 111, ...CI, status: 'completed', conclusion: 'success', url: `${REPO}/actions/runs/10` }],
      });

      const result = run(['1']);

      expect(result.stdout).toBe('PR #1 at abc1234: all 1 checks passed.\n');
      expect(result.status).toBe(0);
    });

    it("keeps a run left out of the runs of the commit when no listed run bears its workflow's name, its workflow told apart by name", () => {
      // Run 90 of CodeQL is past the list's --limit; run 10 of Pull Request Checks is listed.
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [
            job(90, 9, 'Analyze (actions)', 'FAILURE', '2026-12-07T14:00:00Z', { workflowName: 'CodeQL' }),
            job(10, 1, 'build', 'SUCCESS', '2026-12-07T14:10:00Z'),
          ],
        },
        runs: [{ databaseId: 10, attempt: 1, workflowDatabaseId: 179246935, workflowName: 'Pull Request Checks', status: 'completed', conclusion: 'success', url: `${REPO}/actions/runs/10` }],
      });

      const result = run(['1']);

      expect(result.stdout).toBe(['PR #1 at abc1234: 1 of 2 checks failed.', '', '== Analyze (actions)', `Its log could not be read: ${REPO}/actions/runs/90/job/9`, ''].join('\n'));
      expect(result.status).toBe(1);
    });

    it('reads the latest attempt of a job re-run in the same run', () => {
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [job(100, 11, 'End-to-End Tests', 'FAILURE', '2026-12-07T14:22:58Z'), job(100, 12, 'End-to-End Tests', 'SUCCESS', '2026-12-07T15:22:58Z')],
        },
      });

      const result = run(['1']);

      expect(result.stdout).toBe('PR #1 at abc1234: all 1 checks passed.\n');
      expect(result.status).toBe(0);
    });
  });

  describe('nothing failed', () => {
    it('says every check passed and exits 0, with no log read', () => {
      fakeGh({
        pr: {
          headRefOid: 'b66e0991234',
          statusCheckRollup: [
            job(1, 2, 'End-to-End Tests', 'SUCCESS', '2026-12-07T14:22:58Z'),
            job(1, 3, 'Build Verification', 'SUCCESS', '2026-12-07T14:22:58Z'),
            { name: 'CodeRabbit', status: 'COMPLETED', conclusion: 'NEUTRAL', startedAt: '2026-12-07T14:22:23Z', detailsUrl: 'https://coderabbit.ai' },
            { context: 'license/cla', state: 'SUCCESS', targetUrl: 'https://cla.example' },
          ],
        },
      });

      const result = run(['659']);

      expect(result.stdout).toBe('PR #659 at b66e099: all 4 checks passed.\n');
      expect(result.status).toBe(0);
      expect(calls().filter(([command]) => command === 'api')).toEqual([]);
    });

    const STILL_RUNNING = {
      headRefOid: 'e3d04ee1234',
      statusCheckRollup: [
        job(100, 10, 'TypeScript Type Checking', 'FAILURE', '2026-12-07T14:22:58Z'),
        job(200, 20, 'TypeScript Type Checking', 'SUCCESS', '2026-12-07T15:00:43Z'),
        job(200, 21, 'End-to-End Tests', null, '2026-12-07T15:05:30Z'),
        job(200, 22, 'Quality Gate Summary', null, null, { status: 'QUEUED' }),
      ],
    };
    const STILL_RUNNING_LINE = 'PR #662 at e3d04ee: nothing has failed yet; still running: End-to-End Tests, Quality Gate Summary.';

    it('says which checks still run, names a failed run that is the last completed run of its workflow, and exits 3', () => {
      fakeGh({
        pr: STILL_RUNNING,
        runs: [
          { databaseId: 200, workflowName: 'Pull Request Checks', status: 'in_progress', conclusion: '' },
          { databaseId: 100, workflowName: 'Pull Request Checks', status: 'completed', conclusion: 'failure' },
          { databaseId: 95, workflowName: 'Pull Request Checks', status: 'completed', conclusion: 'success' },
          { databaseId: 90, workflowName: 'CodeQL', status: 'completed', conclusion: 'success' },
        ],
      });

      const result = run(['662']);

      expect(result.stdout).toBe([STILL_RUNNING_LINE, `The last completed run of Pull Request Checks on this commit failed: ${SCRIPT} --run 100`, ''].join('\n'));
      expect(result.status).toBe(3);
      expect(calls()).toContainEqual(expect.arrayContaining(['run', 'list', '--commit', 'e3d04ee1234']));
    });

    it('names no failed run that a later completed run of its workflow followed', () => {
      fakeGh({
        pr: STILL_RUNNING,
        runs: [
          { databaseId: 200, workflowName: 'Pull Request Checks', status: 'in_progress', conclusion: '' },
          { databaseId: 150, workflowName: 'Pull Request Checks', status: 'completed', conclusion: 'success' },
          { databaseId: 100, workflowName: 'Pull Request Checks', status: 'completed', conclusion: 'failure' },
        ],
      });

      expect(run(['662']).stdout).toBe(`${STILL_RUNNING_LINE}\n`);
    });

    it('drops the hint, and still exits 3, when the runs of the commit cannot be listed', () => {
      fakeGh({ pr: STILL_RUNNING, runs: 'error' });

      const result = run(['662']);

      expect(result.stdout).toBe(`${STILL_RUNNING_LINE}\n`);
      expect(result.status).toBe(3);
    });

    it('prints the failures and what still runs when a job failed before the run ended', () => {
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [job(1, 2, 'TypeScript Type Checking', 'FAILURE', '2026-12-07T14:11:30Z'), job(1, 3, 'End-to-End Tests', null, '2026-12-07T14:12:30Z')],
        },
        logs: { 2: TYPECHECK_LOG },
      });

      const result = run(['1']);

      expect(result.stdout).toContain('error TS2339');
      expect(result.stdout).toMatch(/\n\nStill running: End-to-End Tests\.\n$/);
      expect(result.status).toBe(1);
    });

    it('says a commit with no check at all has none, and exits 5, not the 3 of a run to wait for', () => {
      fakeGh({ pr: { headRefOid: 'abc1234def', state: 'MERGED', statusCheckRollup: [] } });

      const result = run(['5']);

      expect(result.stdout).toBe('PR #5 at abc1234: no check at all.\n');
      expect(result.status).toBe(5);
    });
  });

  describe('a skipped check', () => {
    const DRAFT_LINE = 'The PR is a draft: jobs that skip drafts run once it is marked ready for review.';
    const SKIPPED_LINE = 'PR #762 at c21d82e: 2 of 4 checks passed, 2 skipped: 📦 Dependencies & Setup, ✅ Quality Gate Summary.';
    /** A draft's checks: Pull Request Checks skips every job of a draft, CodeQL and CodeRabbit run. */
    const draftRollup = [
      job(90, 9, 'Analyze (actions)', 'SUCCESS', '2026-12-08T21:58:40Z', { workflowName: 'CodeQL' }),
      job(1, 2, '📦 Dependencies & Setup', 'SKIPPED', '2026-12-08T21:58:41Z'),
      job(1, 3, GATE, 'SKIPPED', '2026-12-08T21:58:42Z'),
      { name: 'CodeRabbit', status: 'COMPLETED', conclusion: 'NEUTRAL', startedAt: '2026-12-08T21:58:43Z', detailsUrl: 'https://coderabbit.ai' },
    ];

    it('has not passed: on a draft PR it names the skipped checks, says the PR is a draft, and exits 6', () => {
      fakeGh({ pr: { headRefOid: 'c21d82e7dece', state: 'OPEN', isDraft: true, statusCheckRollup: draftRollup } });

      const result = run(['762']);

      expect(result.stdout).toBe([SKIPPED_LINE, DRAFT_LINE, ''].join('\n'));
      expect(result.status).toBe(6);
    });

    it('has not passed on a PR that is no draft either, with no word of a draft', () => {
      fakeGh({ pr: { headRefOid: 'c21d82e7dece', state: 'OPEN', isDraft: false, statusCheckRollup: draftRollup } });

      const result = run(['762']);

      expect(result.stdout).toBe(`${SKIPPED_LINE}\n`);
      expect(result.status).toBe(6);
    });

    it('is counted apart beside a check that failed', () => {
      // Run 49163617154 of PR #769: the type check failed, so the jobs that need it were skipped.
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [
            job(1, 2, '📦 Dependencies & Setup', 'SUCCESS', '2026-12-13T21:04:44Z'),
            job(1, 3, '📘 TypeScript Type Checking', 'FAILURE', '2026-12-13T21:13:03Z'),
            job(1, 4, '🧹 Code Quality & Linting', 'SKIPPED', '2026-12-13T21:13:19Z'),
            job(1, 5, '🏗️ Build Verification', 'SKIPPED', '2026-12-13T21:13:20Z'),
          ],
        },
        logs: { 3: TYPECHECK_LOG },
      });

      const result = run(['769']);

      expect(result.stdout).toMatch(/^PR #769 at abc1234: 1 of 4 checks failed, 2 skipped\.\n\n== 📘 TypeScript Type Checking\n/);
      expect(result.status).toBe(1);
    });

    it("has not passed in a run given by its id: a draft's run, every job skipped", () => {
      // Run 48171198563: Pull Request Checks on a draft, every job skipped, the run's conclusion "skipped".
      fakeGh({
        run: {
          headSha: 'c21d82e7dece3b5e',
          headBranch: 'release/v2.0.1',
          status: 'completed',
          conclusion: 'skipped',
          url: `${REPO}/actions/runs/48171198563`,
          workflowDatabaseId: 179246935,
          workflowName: '🔍 Pull Request Checks',
          jobs: [
            { databaseId: 147849346520, name: '📦 Dependencies & Setup', status: 'completed', conclusion: 'skipped', url: `${REPO}/actions/runs/48171198563/job/147849346520` },
            { databaseId: 147849431209, name: SHARD_EXPRESSION, status: 'completed', conclusion: 'skipped', url: `${REPO}/actions/runs/48171198563/job/147849431209` },
          ],
        },
        pr: { state: 'OPEN', isDraft: true, baseRefName: 'main' },
      });

      const result = run(['--run', '48171198563']);

      expect(result.stdout).toBe([`Run 48171198563 at c21d82e: 0 of 2 jobs passed, 2 skipped: 📦 Dependencies & Setup, ${SHARD_EXPRESSION}.`, DRAFT_LINE, ''].join('\n'));
      expect(result.status).toBe(6);
    });
  });

  describe('a run that goes on', () => {
    const HEAD = '0087423a574e';
    const RUNS = [{ databaseId: 200, workflowName: 'Pull Request Checks', workflowDatabaseId: 179246935, status: 'in_progress', conclusion: '' }];
    /** The checks of run 200 whose jobs started, as run 49173397083 of PR #671 had them: those that wait on others have none yet. */
    const started = (over: Record<string, string | null> = {}) =>
      (
        [
          [1, '📦 Dependencies & Setup', 'SUCCESS', '2026-12-13T22:35:48Z'],
          [2, '📘 TypeScript Type Checking', 'SUCCESS', '2026-12-13T22:36:16Z'],
          [3, '🎯 E2E Shard 2/3', null, '2026-12-13T22:36:19Z'],
          [4, '🎯 E2E Shard 3/3', 'SUCCESS', '2026-12-13T22:36:35Z'],
          [5, '🎯 E2E Shard 1/3', 'SUCCESS', '2026-12-13T22:36:36Z'],
          [6, '🧪 Test Suite & Coverage (22.x)', 'SUCCESS', '2026-12-13T22:37:38Z'],
          [7, '🧪 Test Suite & Coverage (24.x)', null, '2026-12-13T22:38:46Z'],
        ] as const
      ).map(([id, name, conclusion, at]) => job(200, id, name, name in over ? over[name] : conclusion, at));

    it('names the jobs that wait on others, from its workflow file at the commit, after those still running', () => {
      fakeGh({ pr: { headRefOid: HEAD, statusCheckRollup: started() }, runs: RUNS, workflow: WORKFLOW });

      const result = run(['671']);

      expect(result.stdout).toBe(
        'PR #671 at 0087423: nothing has failed yet; still running: 🎯 E2E Shard 2/3, 🧪 Test Suite & Coverage (24.x); not started yet: 🎯 End-to-End Tests, build, ✅ Quality Gate Summary.\n'
      );
      expect(result.status).toBe(3);
      expect(calls()).toContainEqual(['workflow', 'view', '179246935', '--yaml', '--ref', HEAD]);
    });

    it('does not say every check passed while a job that waits on others has not started', () => {
      const rollup = [
        ...started({ '🎯 E2E Shard 2/3': 'SUCCESS', '🧪 Test Suite & Coverage (24.x)': 'SUCCESS' }),
        job(200, 8, '🎯 End-to-End Tests', 'SUCCESS', '2026-12-13T22:43:00Z'),
        job(200, 9, '🏗️ Build Verification', 'SUCCESS', '2026-12-13T22:43:10Z'),
      ];
      fakeGh({ pr: { headRefOid: HEAD, statusCheckRollup: rollup }, runs: RUNS, workflow: WORKFLOW.replace(/\n {2}build:\n/, '\n  build:\n    name: 🏗️ Build Verification\n') });

      const result = run(['671']);

      expect(result.stdout).toBe('PR #671 at 0087423: nothing has failed yet; not started yet: ✅ Quality Gate Summary.\n');
      expect(result.status).toBe(3);
    });

    it('says the run goes on when its workflow file cannot be read', () => {
      fakeGh({ pr: { headRefOid: HEAD, statusCheckRollup: started({ '🎯 E2E Shard 2/3': 'SUCCESS', '🧪 Test Suite & Coverage (24.x)': 'SUCCESS' }) }, runs: RUNS });

      const result = run(['671']);

      expect(result.stdout).toBe('PR #671 at 0087423: nothing has failed yet; not started yet: the next jobs of Pull Request Checks.\n');
      expect(result.status).toBe(3);
    });

    it('names, after the failures, what still runs and what has not started', () => {
      fakeGh({
        pr: { headRefOid: HEAD, statusCheckRollup: started({ '📘 TypeScript Type Checking': 'FAILURE' }) },
        runs: RUNS,
        workflow: WORKFLOW,
        logs: { 2: TYPECHECK_LOG },
      });

      const result = run(['671']);

      expect(result.stdout).toMatch(
        /\n\nStill running: 🎯 E2E Shard 2\/3, 🧪 Test Suite & Coverage \(24\.x\); not started yet: 🎯 End-to-End Tests, build, ✅ Quality Gate Summary\.\n$/
      );
      expect(result.status).toBe(1);
    });

    describe('which job a check stands for', () => {
      /** Runs the script on PR #671 whose run 200 of `workflow` has a check of each name, each passed but `running`. */
      const goingOn = (workflow: string, names: string[], running: string) => {
        fakeGh({
          pr: { headRefOid: HEAD, statusCheckRollup: names.map((name, i) => job(200, 100 + i, name, name === running ? null : 'SUCCESS', `2026-12-13T22:${30 + i}:00Z`)) },
          runs: RUNS,
          workflow,
        });
        return run(['671']);
      };
      const line = (running: string, notStarted: string) => `PR #671 at 0087423: nothing has failed yet; still running: ${running}; not started yet: ${notStarted}.\n`;

      it('reads an expression to its end, past a } in it or a }} in a string of it', () => {
        const result = goingOn(
          `jobs:
  release:
    name: Release \${{ format('v{0}', matrix.version) }}
    strategy:
      matrix:
        version: ['1.2']
  notes:
    name: Notes \${{ vars.CHANNEL || '{{none}}' }}
  publish:
    name: Publish
`,
          ['Release v1.2', 'Notes {{none}}'],
          'Notes {{none}}'
        );

        expect(result.stdout).toBe(line('Notes {{none}}', 'Publish'));
        expect(result.status).toBe(3);
      });

      it('reads a quoted job id, and a quote escaped in a quoted name, as YAML does', () => {
        const result = goingOn(
          `jobs:
  "lint-docs":
    runs-on: ubuntu-latest
  greet:
    name: "Say \\"hi\\" # to all" # a comment
  quote:
    name: 'It''s \${{ matrix.n }}'
    strategy:
      matrix:
        n: [1]
  'gate':
    needs: [lint-docs, greet, quote]
`,
          ['lint-docs', 'Say "hi" # to all', "It's 1"],
          "It's 1"
        );

        expect(result.stdout).toBe(line("It's 1", 'gate'));
      });

      it('takes values in parentheses after the name only for a job with a matrix, and " / " and a job after it only for one that calls a workflow', () => {
        const result = goingOn(
          `jobs:
  build:
    name: Build
  release:
    name: Build (release)
  docs:
    name: Build / docs
  test:
    name: Test
    strategy:
      matrix:
        node: [22, 24]
  deploy:
    name: Deploy
    uses: ./.github/workflows/deploy.yml
  notify:
    uses: ./.github/workflows/notify.yml
`,
          ['Build (release)', 'Build / docs', 'Test (22)', 'Test (24)', 'Deploy / upload', 'notify / send'],
          'Test (24)'
        );

        expect(result.stdout).toBe(line('Test (24)', 'Build'));
      });

      it('takes values in parentheses, then " / " and a job, after the name of a job with a matrix that calls a workflow', () => {
        const result = goingOn(
          `jobs:
  call:
    name: Call
    strategy:
      matrix:
        n: [1]
    uses: ./.github/workflows/inner.yml
  after:
    name: After
    needs: call
`,
          ['Call (1) / inner'],
          'Call (1) / inner'
        );

        expect(result.stdout).toBe(line('Call (1) / inner', 'After'));
      });

      it('reads each escape of a double-quoted name as YAML does: a surrogate pair as one character, a lone surrogate as U+FFFD, a control character as a space, an escaped tab or space as a space', () => {
        const accent = 'Caf\u00e9 A\u{1F680} \u00a0"\\/ \u2028\u2029 \u2705 \u{1F680}\u{1F680}\u{1F680} Deploy';
        const result = goingOn(
          `jobs:
  accent:
    name: "Caf\\u00e9 \\x41\\U0001F680 \\_\\"\\\\\\/ \\L\\P \\u2705 \\uD83D\\uDE80\\U0000D83D\\uDE80\\uD83D\\U0000DE80 Deploy"
  ring:
    name: "Ring\\a\\e]0;owned\\x07\\u009b\\N\\0\\t\\n\\r\\b\\f\\v\\\t\\ end"
  lone:
    name: "Lone \\uDE80 \\uD83DA \\uDE80\\uDC00 \\uD83D\\x41\\uDE80 \\uD83D\\u0041 \\uD83D\\U00000041"
`,
          [accent],
          accent
        );

        expect(result.stdout).toBe(line(accent, 'Ring  ]0;owned            end, Lone \ufffd \ufffdA \ufffd\ufffd \ufffdA\ufffd \ufffdA \ufffdA'));
      });

      it("matches a job to its check when a control character, from an escape or written raw, is in both names: each side reads it as a space", () => {
        const result = goingOn(
          `jobs:
  ring:
    name: "Ring\\e[31m"
  csi:
    name: "CSI\\u009b1m"
  tabbed:
    name: Tab\tbed
  quoted:
    name: "Quoted\ttab"
  wait:
    name: Wait
`,
          [`Ring${ESC}[31m`, 'CSI\u009b1m', 'Tab\tbed', 'Quoted\ttab'],
          `Ring${ESC}[31m`
        );

        expect(result.stdout).toBe(line('Ring [31m', 'Wait'));
      });

      it('reads a workflow file whose lines end in CRLF', () => {
        const result = goingOn('jobs:\r\n  build:\r\n    name: Build\r\n  test:\r\n    name: "Test"\r\n    needs: build\r\n', ['Build'], 'Build');

        expect(result.stdout).toBe(line('Build', 'Test'));
      });

      it('names by its id a job whose name it does not read, a block scalar, a name over several lines, a flow mapping, or that has none', () => {
        const result = goingOn(
          `jobs:
  folded:
    name: >-
      Folded
      name
  literal:
    name: |
      Literal
  plain:
    name: Plain
      continued
  quoted:
    name: "Quoted
      over two lines"
  nextline:
    name:
      On the next line
  commented:
    name: # a comment, so no name
  hashblock:
    name: |
      # not a comment in a block scalar
  hashfolded:
    name: >
      # not a comment in a folded block scalar
  hashquote:
    name: "Quoted
      # not a comment in quotes"
  flow: { name: Flow, runs-on: ubuntu-latest }
  flowlines: {
    name: Flow lines,
    runs-on: ubuntu-latest }
  done:
    name: Done
`,
          ['Done'],
          'Done'
        );

        expect(result.stdout).toBe(line('Done', 'folded, literal, plain, quoted, nextline, commented, hashblock, hashfolded, hashquote, flow, flowlines'));
      });

      it('takes the other characters of a name with an expression as they are, none of them a wildcard', () => {
        // Bash reads @( ) in a [[ ]] pattern as extglob, extglob on or off: 5.3 does, and so does macOS's 3.2.57.
        const lint = 'Lint [ubuntu] *? \\ @(all)';
        const result = goingOn(
          `jobs:
  lint:
    name: 'Lint [\${{ matrix.os }}] *? \\ @(all)'
    strategy:
      matrix:
        os: [ubuntu]
  pack:
    name: Pack \${{ matrix.os }} [ab]?
    strategy:
      matrix:
        os: [ubuntu]
`,
          [lint, 'Pack ubuntu a!'],
          lint
        );

        expect(result.stdout).toBe(line(lint, `Pack \${{ matrix.os }} [ab]?`));
      });
    });

    it('names the jobs that wait on others in a run given by its id', () => {
      fakeGh({
        run: {
          headSha: HEAD,
          headBranch: 'renovate/github-actions-release',
          status: 'in_progress',
          conclusion: null,
          url: `${REPO}/actions/runs/49173397083`,
          workflowDatabaseId: 179246935,
          workflowName: 'Pull Request Checks',
          jobs: [
            { databaseId: 1, name: '📦 Dependencies & Setup', status: 'completed', conclusion: 'success', url: `${REPO}/actions/runs/49173397083/job/1` },
            { databaseId: 3, name: '🎯 E2E Shard 1/3', status: 'in_progress', conclusion: null, url: `${REPO}/actions/runs/49173397083/job/3` },
          ],
        },
        workflow: WORKFLOW,
      });

      const result = run(['--run', '49173397083']);

      expect(result.stdout).toBe(
        'Run 49173397083 at 0087423: nothing has failed yet; still running: 🎯 E2E Shard 1/3; not started yet: 📘 TypeScript Type Checking, 🧪 Test Suite & Coverage, 🎯 End-to-End Tests, build, ✅ Quality Gate Summary.\n'
      );
      expect(result.status).toBe(3);
    });
  });

  describe('a re-run', () => {
    /**
     * Run 43042928072 of PR #550 on 2026-11-11 at 15:15, its attempt 2 ("Re-run failed jobs") going on. At 15:12 every
     * job got a new id, the passed ones carried over and End-to-End Tests run again; the Quality Gate, which needs it,
     * got its job, and so its check, only at 15:22:48. Until then the rollup, one check per name, held the failed
     * Quality Gate of attempt 1.
     */
    const PR_CHECKS = '🔍 Pull Request Checks';
    const RUN = 43042928072;
    const WORKFLOW_550 = `jobs:
  setup:
    name: 📦 Dependencies & Setup
  workflow-lint:
    name: 🌈 Workflow Lint
  type-check:
    name: 📘 TypeScript Type Checking
  security:
    name: 🔒 Security & Dependencies
  lint:
    name: 🧹 Code Quality & Linting
  test:
    name: 🧪 Test Suite & Coverage
    strategy:
      matrix:
        node-version: ['22.x', '24.x']
  e2e:
    name: 🎯 End-to-End Tests
  build:
    name: 🏗️ Build Verification
  quality-gate:
    name: ${GATE}
`;
    const ATTEMPT_2: [number, string, string | null, string][] = [
      [130609865732, '📦 Dependencies & Setup', 'SUCCESS', '2026-11-11T14:53:56Z'],
      [130609806625, '🌈 Workflow Lint', 'SUCCESS', '2026-11-11T14:53:56Z'],
      [130609818596, '📘 TypeScript Type Checking', 'SUCCESS', '2026-11-11T14:54:11Z'],
      [130609818679, '🔒 Security & Dependencies', 'SUCCESS', '2026-11-11T14:54:12Z'],
      [130609838497, '🧪 Test Suite & Coverage (24.x)', 'SUCCESS', '2026-11-11T14:54:36Z'],
      [130609837899, '🧪 Test Suite & Coverage (22.x)', 'SUCCESS', '2026-11-11T14:54:37Z'],
      [130609838725, '🧹 Code Quality & Linting', 'SUCCESS', '2026-11-11T14:54:37Z'],
      [130609864089, '🏗️ Build Verification', 'SUCCESS', '2026-11-11T14:58:01Z'],
      [130609862587, '🎯 End-to-End Tests', null, '2026-11-11T15:12:19Z'],
    ];
    const rollup = (over: Record<string, string> = {}) => [
      job(43042924403, 130599198266, 'Analyze (actions)', 'SUCCESS', '2026-11-11T14:53:55Z', { workflowName: 'CodeQL' }),
      ...ATTEMPT_2.map(([id, name, conclusion, at]) => job(RUN, id, name, over[name] ?? conclusion, at, { workflowName: PR_CHECKS })),
      job(RUN, 130607632040, GATE, 'FAILURE', '2026-11-11T15:08:26Z', { workflowName: PR_CHECKS }),
    ];
    const runs = [
      { databaseId: RUN, attempt: 2, workflowName: PR_CHECKS, workflowDatabaseId: 179246935, status: 'in_progress', conclusion: '' },
      { databaseId: 43042924403, attempt: 1, workflowName: 'CodeQL', workflowDatabaseId: 208596672, status: 'completed', conclusion: 'success' },
    ];
    const attemptJobs = ATTEMPT_2.map(([id]) => id);

    it('does not read the check of an earlier attempt: the job waits for the new attempt to queue it', () => {
      fakeGh({ pr: { headRefOid: '2b371971f15b', statusCheckRollup: rollup() }, runs, attemptJobs, workflow: WORKFLOW_550 });

      const result = run(['550']);

      expect(result.stdout).toBe(`PR #550 at 2b37197: nothing has failed yet; still running: 🎯 End-to-End Tests; not started yet: ${GATE}.\n`);
      expect(result.status).toBe(3);
      expect(calls()).toContainEqual(['api', '--paginate', `repos/{owner}/{repo}/actions/runs/${RUN}/attempts/2/jobs?per_page=100`, '--jq', '.jobs[].id']);
    });

    it('reads a failed job that the new attempt carried over', () => {
      fakeGh({ pr: { headRefOid: '2b371971f15b', statusCheckRollup: rollup({ '🔒 Security & Dependencies': 'FAILURE' }) }, runs, attemptJobs, workflow: WORKFLOW_550 });

      const result = run(['550']);

      expect(result.stdout).toMatch(/^PR #550 at 2b37197: 1 of 10 checks failed\.\n\n== 🔒 Security & Dependencies\n/);
      expect(result.stdout).toMatch(/\n\nStill running: 🎯 End-to-End Tests; not started yet: ✅ Quality Gate Summary\.\n$/);
      expect(result.status).toBe(1);
    });

    it('reads every check when the jobs of the attempt cannot be read', () => {
      fakeGh({ pr: { headRefOid: '2b371971f15b', statusCheckRollup: rollup() }, runs, workflow: WORKFLOW_550 });

      const result = run(['550']);

      expect(result.stdout).toMatch(/^PR #550 at 2b37197: 1 of 11 checks failed\.\n\n== ✅ Quality Gate Summary\n/);
      expect(result.status).toBe(1);
    });
  });

  describe('a run that ended without success with no failed job', () => {
    const NO_JOB = {
      headSha: '1d329e57b371',
      headBranch: 'fix/workflow',
      status: 'completed',
      url: `${REPO}/actions/runs/5`,
      workflowDatabaseId: 179246935,
      workflowName: '🔍 Pull Request Checks',
      jobs: [],
    };

    it.each(['startup_failure', 'action_required'])('is reported as failed, its conclusion %s and no job, not as a run with no check at all', (conclusion) => {
      fakeGh({ run: { ...NO_JOB, conclusion } });

      const result = run(['--run', '5']);

      expect(result.stdout).toBe(
        [
          'Run 5 at 1d329e5: no job ran, and the run did not succeed.',
          '',
          '== 🔍 Pull Request Checks',
          `Run 5 ended ${conclusion} with no failed job. Its page says why: ${REPO}/actions/runs/5`,
          '',
        ].join('\n')
      );
      expect(result.status).toBe(1);
    });

    it('counts a job that ended action_required as failed', () => {
      fakeGh({
        run: {
          ...NO_JOB,
          conclusion: 'action_required',
          jobs: [{ databaseId: 1, name: 'Deploy', status: 'completed', conclusion: 'action_required', url: `${REPO}/actions/runs/5/job/1` }],
        },
      });

      const result = run(['--run', '5']);

      expect(result.stdout).toBe(['Run 5 at 1d329e5: 1 of 1 jobs failed.', '', '== Deploy', `Its log could not be read: ${REPO}/actions/runs/5/job/1`, ''].join('\n'));
      expect(result.status).toBe(1);
    });

    const CODEQL = job(90, 9, 'Analyze (actions)', 'SUCCESS', '2026-12-13T20:55:52Z', { workflowName: 'CodeQL' });
    const startupFailure = [
      { databaseId: 300, workflowName: '🔍 Pull Request Checks', workflowDatabaseId: 179246935, status: 'completed', conclusion: 'startup_failure', url: `${REPO}/actions/runs/300` },
      { databaseId: 90, workflowName: 'CodeQL', workflowDatabaseId: 208596672, status: 'completed', conclusion: 'success', url: `${REPO}/actions/runs/90` },
    ];
    const RUN_300 = ['== 🔍 Pull Request Checks', `Run 300 ended startup_failure with no failed job. Its page says why: ${REPO}/actions/runs/300`, ''];

    it("is named for a PR, from the runs of its commit, when the PR's checks show none of its jobs", () => {
      fakeGh({ pr: { headRefOid: 'abc1234def', statusCheckRollup: [CODEQL] }, runs: startupFailure });

      const result = run(['5']);

      expect(result.stdout).toBe(['PR #5 at abc1234: none of its 1 checks failed, but a run did not succeed.', '', ...RUN_300].join('\n'));
      expect(result.status).toBe(1);
    });

    it('is named for a PR that has no check at all, which does not exit 5', () => {
      fakeGh({ pr: { headRefOid: 'abc1234def', statusCheckRollup: [] }, runs: startupFailure.slice(0, 1) });

      const result = run(['5']);

      expect(result.stdout).toBe(['PR #5 at abc1234: no check ran, and a run did not succeed.', '', ...RUN_300].join('\n'));
      expect(result.status).toBe(1);
    });
  });

  describe('a cancelled job', () => {
    it('gets one line, with no log read, and the count of the cancelled jobs', () => {
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [
            job(1, 2, 'Test Suite & Coverage (24.x)', 'FAILURE', '2026-12-07T14:11:30Z'),
            job(1, 3, 'Test Suite & Coverage (22.x)', 'CANCELLED', '2026-12-07T14:11:31Z'),
            job(1, 4, 'Build Verification', 'SUCCESS', '2026-12-07T14:11:32Z'),
          ],
        },
        logs: { 2: TYPECHECK_LOG },
      });

      const result = run(['481']);

      expect(result.stdout).toMatch(/^PR #481 at abc1234: 1 of 3 checks failed, 1 cancelled\.\n/);
      expect(result.stdout).toMatch(/\n\n== Test Suite & Coverage \(22\.x\) \(cancelled\)\n$/);
      expect(calls()).not.toContainEqual(expect.arrayContaining(['repos/{owner}/{repo}/actions/jobs/3/logs']));
      expect(result.status).toBe(1);
    });
  });

  describe('the step that failed last', () => {
    it('shows the step without the post-job cleanup that follows it', () => {
      fakeGh({ pr: { headRefOid: 'abc1234def', statusCheckRollup: [job(1, 2, 'Dependencies & Setup', 'FAILURE', '2026-12-07T14:11:30Z')] }, logs: { 2: npmCiLog(OLD_MAIN) } });

      const result = run(['450']);

      expect(result.stdout.split('\n').slice(4)).toEqual([
        'Step: npm ci --prefer-offline --no-audit',
        "  npm error Invalid: lock file's postcss@8.5.30 does not satisfy postcss@8.5.31",
        '  npm error A complete log of this run can be found in: /home/runner/.npm/_logs/debug-0.log',
        '  error: Process completed with exit code 1.',
        '',
      ]);
    });

    it('shows an error the cleanup itself reported', () => {
      const after = ['Post job cleanup.', 'git version 2.55.0', '##[error]The cache could not be saved.', 'Cleaning up orphan processes'];
      fakeGh({ pr: { headRefOid: 'abc1234def', statusCheckRollup: [job(1, 2, 'Dependencies & Setup', 'FAILURE', '2026-12-07T14:11:30Z')] }, logs: { 2: npmCiLog(OLD_MAIN, after) } });

      expect(run(['450']).stdout).toMatch(/\n {2}error: Process completed with exit code 1\.\nStep: Post job cleanup\n {2}error: The cache could not be saved\.\n$/);
    });
  });

  describe('the base a run tested against', () => {
    const rollup = [job(1, 2, 'Dependencies & Setup', 'FAILURE', '2026-12-07T14:11:30Z'), job(1, 3, 'Security & Dependencies', 'FAILURE', '2026-12-07T14:11:40Z')];
    const STALE = 'Tested against main at 5958f79; main is now a93ea3b. The failure may come from the old main, and a re-run tests the same merge: merge main or push to test the new one.';

    const openPr = (state = 'OPEN') => ({ headRefOid: 'abc1234def', state, baseRefOid: OLD_MAIN, baseRefName: 'main', statusCheckRollup: rollup });

    it('says once per run that the tip of the base branch has moved since the run merged the head into it', () => {
      fakeGh({ pr: openPr(), tip: NEW_MAIN, logs: { 2: npmCiLog(OLD_MAIN), 3: npmCiLog(OLD_MAIN) } });

      const result = run(['667']);

      expect(result.stdout.split('\n').filter((line) => line === STALE)).toHaveLength(1);
      expect(result.stdout).toContain(`job-2.log\n${STALE}\nStep: npm ci`);
      expect(calls().filter((args) => args.includes('repos/{owner}/{repo}/branches/main'))).toEqual([
        ['api', 'repos/{owner}/{repo}/branches/main', '--jq', '.commit.sha'],
      ]);
    });

    it("reads the branch's tip, not the PR's baseRefOid, which is still the base GitHub last merged into", () => {
      // PR #672: its run and its baseRefOid both at e470a23, main three commits later.
      fakeGh({ pr: openPr(), tip: NEW_MAIN, logs: { 2: npmCiLog(OLD_MAIN), 3: npmCiLog(OLD_MAIN) } });

      expect(run(['672']).stdout).toContain('main is now a93ea3b.');
    });

    it('says nothing when the run tested the tip of the base branch', () => {
      fakeGh({ pr: openPr(), tip: NEW_MAIN, logs: { 2: npmCiLog(NEW_MAIN), 3: npmCiLog(NEW_MAIN) } });

      expect(run(['667']).stdout).not.toContain('Tested against');
    });

    it('says nothing when the tip of the base branch cannot be read', () => {
      fakeGh({ pr: openPr(), logs: { 2: npmCiLog(OLD_MAIN), 3: npmCiLog(OLD_MAIN) } });

      const result = run(['667']);

      expect(result.stdout).not.toContain('Tested against');
      expect(result.stdout).toContain('Step: npm ci');
      expect(result.status).toBe(1);
    });

    it('says nothing for a closed PR, whose base no longer moves', () => {
      fakeGh({ pr: openPr('CLOSED'), tip: NEW_MAIN, logs: { 2: npmCiLog(OLD_MAIN), 3: npmCiLog(OLD_MAIN) } });

      expect(run(['606']).stdout).not.toContain('Tested against');
      expect(calls().filter((args) => args.some((arg) => arg.includes('/branches/')))).toEqual([]);
    });

    it('compares a run given by its id with the tip of the base of the open PR of its branch', () => {
      fakeGh({
        run: {
          headSha: 'abc1234def',
          headBranch: 'fix/thing',
          status: 'completed',
          jobs: [{ databaseId: 2, name: 'Dependencies & Setup', status: 'completed', conclusion: 'failure', url: `${REPO}/actions/runs/7/job/2` }],
        },
        pr: { state: 'OPEN', baseRefOid: OLD_MAIN, baseRefName: 'main' },
        tip: NEW_MAIN,
        logs: { 2: npmCiLog(OLD_MAIN) },
      });

      const result = run(['--run', '7']);

      expect(result.stdout).toContain(STALE);
      expect(calls()).toContainEqual(expect.arrayContaining(['pr', 'view', 'fix/thing']));
    });
  });

  describe('control sequences a log carries', () => {
    const BEL = '\u0007';
    const ST = `${ESC}\\`;
    const HOSTILE = [
      `clipboard${ESC}]52;c;ZWNobyBwd25lZA==${BEL}`,
      ` title${ESC}]0;owned${ST}`,
      ` screen${ESC}[?1049h`,
      ` ${ESC}]8;;https://evil.example${ST}link${ESC}]8;;${ST}`,
      ` bell${BEL} c1\u009b31m end`,
    ].join('');

    it('reach neither the terminal nor the saved log: OSC, CSI and any control byte left', () => {
      fakeGh({
        pr: { headRefOid: 'abc1234def', statusCheckRollup: [job(1, 2, 'Unit tests', 'FAILURE', '2026-12-07T14:11:30Z')] },
        logs: { 2: jobLog(step('npm run test:coverage', [HOSTILE, '##[error]Process completed with exit code 1.'])) },
      });

      const result = run(['1']);
      const saved = readFileSync(path.join(logDir, 'job-2.log'), 'utf8');

      expect(result.stdout).toContain('  clipboard title screen link bell c131m end\n');
      for (const output of [result.stdout, saved]) {
        // biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what this test looks for
        expect(output).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
      }
    });
  });

  /**
   * A fork's PR runs its own workflow file, whose job and workflow names GitHub keeps as they are: a "\e" in a
   * double-quoted name is a real ESC in the check's name. Each control character of a name prints as a space.
   */
  describe('control characters in the name of a check or a workflow', () => {
    const BEL = '\u0007';
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what this test looks for
    const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

    it('reach the terminal from none of the lines that name a check: failed, cancelled, still running, or not an Actions job', () => {
      fakeGh({
        pr: {
          headRefOid: 'abc1234def',
          statusCheckRollup: [
            job(1, 2, `Unit${ESC}[31m tests${BEL}`, 'FAILURE', '2026-12-07T14:11:30Z'),
            job(1, 3, `Lint${ESC}]0;owned${BEL}`, 'CANCELLED', '2026-12-07T14:11:31Z'),
            job(1, 4, 'E2E\u009b2J\tshard', null, '2026-12-07T14:11:32Z'),
            { context: `cla${ESC}[?1049h`, state: 'FAILURE', targetUrl: 'https://cla.example' },
          ],
        },
        runs: 'error',
        logs: { 2: TYPECHECK_LOG },
      });

      const result = run(['1']);
      const lines = result.stdout.split('\n');

      expect(result.stdout).not.toMatch(CONTROL);
      expect(lines[0]).toBe('PR #1 at abc1234: 2 of 4 checks failed, 1 cancelled.');
      expect(lines).toContain('== Unit [31m tests ');
      expect(lines).toContain('== Lint ]0;owned  (cancelled)');
      expect(lines).toContain('== cla [?1049h');
      expect(lines.at(-2)).toBe('Still running: E2E 2J shard.');
      expect(result.status).toBe(1);
    });

    it('reach the terminal from neither the skipped jobs of a run given by its id nor the workflow of a run with no job', () => {
      fakeGh({
        run: {
          headSha: '1d329e57b371',
          status: 'completed',
          conclusion: 'success',
          jobs: [
            { databaseId: 1, name: 'Build', status: 'completed', conclusion: 'success', url: `${REPO}/actions/runs/5/job/1` },
            { databaseId: 2, name: `Docs${ESC}[2J${BEL}`, status: 'completed', conclusion: 'skipped', url: `${REPO}/actions/runs/5/job/2` },
          ],
        },
      });

      const skipped = run(['--run', '5']);

      expect(skipped.stdout).toBe('Run 5 at 1d329e5: 1 of 2 jobs passed, 1 skipped: Docs [2J .\n');
      expect(skipped.status).toBe(6);

      rmSync(bin, { recursive: true, force: true });
      mkdirSync(bin);
      fakeGh({
        run: { headSha: '1d329e57b371', status: 'completed', conclusion: 'startup_failure', url: `${REPO}/actions/runs/6`, workflowName: `Deploy${ESC}]0;owned${BEL}`, jobs: [] },
      });

      const noJob = run(['--run', '6']);

      expect(noJob.stdout).not.toMatch(CONTROL);
      expect(noJob.stdout.split('\n')).toContain('== Deploy ]0;owned ');
    });

    it('reach the terminal from neither the next jobs of a workflow nor the hint of its last completed run', () => {
      const workflowName = `Checks${ESC}[31m${BEL}`;
      fakeGh({
        pr: { headRefOid: 'e3d04ee1234', statusCheckRollup: [job(200, 20, 'Build', 'SUCCESS', '2026-12-07T15:00:43Z', { workflowName })] },
        runs: [
          { databaseId: 200, workflowName, status: 'in_progress', conclusion: '' },
          { databaseId: 100, workflowName, status: 'completed', conclusion: 'failure' },
        ],
      });

      const result = run(['662']);

      expect(result.stdout).toBe(
        [
          'PR #662 at e3d04ee: nothing has failed yet; not started yet: the next jobs of Checks [31m .',
          `The last completed run of Checks [31m  on this commit failed: ${SCRIPT} --run 100`,
          '',
        ].join('\n')
      );
      expect(result.status).toBe(3);
    });
  });

  describe('GitHub that cannot be read', () => {
    it('exits 4 when the PR cannot be read', () => {
      fakeGh({ pr: 'error' });

      const result = run(['99999']);

      expect(result.status).toBe(4);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('Could not read PR #99999 from GitHub.');
    });

    it('exits 4 when the run cannot be read', () => {
      fakeGh({ run: 'error' });

      const result = run(['--run', '1']);

      expect(result.status).toBe(4);
      expect(result.stderr).toContain('Could not read run 1 from GitHub.');
    });
  });

  describe('--run', () => {
    it('reads the jobs of that run', () => {
      fakeGh({
        run: {
          headSha: '1d329e57b371',
          jobs: [
            { databaseId: 136837447118, name: 'Dependencies & Setup', status: 'completed', conclusion: 'success', url: `${REPO}/actions/runs/44901258315/job/136837447118` },
            { databaseId: 136838950235, name: 'End-to-End Tests', status: 'completed', conclusion: 'failure', url: `${REPO}/actions/runs/44901258315/job/136838950235` },
          ],
        },
        logs: { 136838950235: PLAYWRIGHT_LOG },
      });

      const result = run(['--run', '44901258315']);

      expect(result.stdout).toMatch(/^Run 44901258315 at 1d329e5: 1 of 2 jobs failed\.\n\n== End-to-End Tests\nRun 44901258315, job 136838950235\. /);
      expect(result.stdout).toContain(`FAILED  ${CARET[0]}`);
      expect(result.status).toBe(1);
      expect(calls()[0]).toEqual(['run', 'view', '44901258315', '--json', 'headSha,headBranch,status,conclusion,url,workflowDatabaseId,workflowName,jobs']);
    });

    it('says a run still in progress has nothing failed yet, with no hint of another run', () => {
      fakeGh({
        run: {
          headSha: '1d329e57b371',
          status: 'in_progress',
          jobs: [{ databaseId: 1, name: 'End-to-End Tests', status: 'in_progress', conclusion: null, url: `${REPO}/actions/runs/5/job/1` }],
        },
      });

      const result = run(['--run', '5']);

      expect(result.stdout).toBe('Run 5 at 1d329e5: nothing has failed yet; still running: End-to-End Tests.\n');
      expect(result.status).toBe(3);
    });

    it('says a queued run has no job yet, and exits 3', () => {
      fakeGh({ run: { headSha: '1d329e57b371', status: 'queued', jobs: [] } });

      const result = run(['--run', '5']);

      expect(result.stdout).toBe('Run 5 at 1d329e5: queued, no job has started yet.\n');
      expect(result.status).toBe(3);
    });
  });

  it.each([[[]], [['abc']], [['--run']], [['--run', 'abc']], [['1', '2']]])('refuses the arguments %j', (args) => {
    fakeGh({});

    const result = run(args);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Usage:');
    expect(calls()).toEqual([]);
  });
});
