import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(__dirname, '..', 'ci-failed-log.sh');

/** macOS's own bash is 3.2, the oldest the script must run under; elsewhere the bash on PATH. */
const BASH = process.platform === 'darwin' && existsSync('/bin/bash') ? '/bin/bash' : 'bash';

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

describe('ci-failed-log.sh', () => {
  let bin: string;
  let logDir: string;

  /**
   * Puts a fake `gh` first on PATH. Each call records its arguments in `call-<n>`, NUL-separated, then answers:
   * `pr view` from `pr.json`, `run view` from `run.json`, `run list` from `runs.json`, `api --help` with a help
   * that names --allow-escape-sequences unless `noEscapes` is given, and a job's log from `logs/<job id>`, or
   * an error when that file is missing. A branch from `branch.json`, the commit at its tip being `tip`, or an error
   * when `tip` is not given. `'error'` for `pr`, `run` or `runs` makes that read fail, as a 404 does.
   * Like gh, it applies the call's `--jq` and prints strings raw.
   */
  const fakeGh = (responses: {
    pr?: object | 'error';
    run?: object | 'error';
    runs?: object[] | 'error';
    tip?: string;
    logs?: Record<number, string>;
    noEscapes?: boolean;
  }) => {
    mkdirSync(path.join(bin, 'logs'));
    const answers = {
      pr: responses.pr ?? {},
      run: responses.run ?? {},
      runs: responses.runs ?? [],
      branch: responses.tip ? { name: 'main', commit: { sha: responses.tip } } : 'error',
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
  "api --help") ${responses.noEscapes ? 'echo "      --hostname string"' : 'echo "      --allow-escape-sequences   Allow printing terminal escape sequences"'} ;;
  *)
    for arg; do
      case $arg in
        */branches/*) answer "$bin/branch.json"; exit ;;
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

  const run = (args: string[]) =>
    spawnSync(BASH, [SCRIPT, ...args], {
      encoding: 'utf8',
      input: '',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CI_FAILED_LOG_DIR: logDir },
    });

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
            job(1, 3, 'Build Verification', 'SKIPPED', '2026-12-07T14:22:58Z'),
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
          { databaseId: 300, workflowName: 'Pull Request Checks', status: 'in_progress', conclusion: '' },
          { databaseId: 200, workflowName: 'Pull Request Checks', status: 'completed', conclusion: 'success' },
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
      expect(calls()[0]).toEqual(['run', 'view', '44901258315', '--json', 'headSha,headBranch,status,jobs']);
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
