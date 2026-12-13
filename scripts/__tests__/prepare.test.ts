import { execFileSync, type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(__dirname, '..', 'prepare.mjs');

/**
 * Each test starts Git, then the script, which starts Git and husky: a test took 0.3 to 1.1 s (median) and 1.6 s at
 * most at loads of 51 to 190 on 10 cores, and 2.7 s in a suite run under heavier load (My-Prompt-Manager-locq). A
 * child past PROCESS_LIMIT_MS, 11 times that, is taken for hung: a synchronous child holds the worker, so Vitest
 * cannot stop it, the child's own limit does. A test starts four children at most, its setup two; Vitest's limit
 * comes after them.
 */
const PROCESS_LIMIT_MS = 30_000;
const TEST_LIMIT_MS = 4 * PROCESS_LIMIT_MS + 10_000;

/** The environment of a developer machine: no CI variables, no HUSKY, no Git variables from an enclosing hook. */
const localEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (['CI', 'GITHUB_ACTIONS', 'JENKINS_URL', 'BUILDKITE', 'HUSKY'].includes(name) || name.startsWith('GIT_')) {
      delete env[name];
    }
  }
  return env;
};

/** What a child's error says: that it did not run to its end within PROCESS_LIMIT_MS, or the error itself. */
const childFailure = (error: NodeJS.ErrnoException, name: string): Error =>
  error.code === 'ETIMEDOUT' ? new Error(`${name} did not run to its end within ${PROCESS_LIMIT_MS / 1000} s`, { cause: error }) : error;

const git = (cwd: string, ...args: string[]) => {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', env: localEnv(), timeout: PROCESS_LIMIT_MS }).trim();
  } catch (error) {
    throw childFailure(error as NodeJS.ErrnoException, `git ${args.join(' ')}`);
  }
};

/** The child's outcome, or its failure: a child that could not start, ran past its limit or overflowed its buffer. */
const ended = (child: SpawnSyncReturns<string>, name: string) => {
  if (child.error) {
    throw childFailure(child.error, name);
  }
  return child;
};

const hooksPath = (cwd: string) =>
  ended(spawnSync('git', ['config', '--local', 'core.hooksPath'], { cwd, encoding: 'utf8', env: localEnv(), timeout: PROCESS_LIMIT_MS }), 'git config').stdout.trim();

const runPrepare = (cwd: string, env: NodeJS.ProcessEnv = {}) =>
  ended(spawnSync(process.execPath, [SCRIPT], { cwd, encoding: 'utf8', env: { ...localEnv(), ...env }, timeout: PROCESS_LIMIT_MS }), 'prepare.mjs');

describe('prepare', { timeout: TEST_LIMIT_MS }, () => {
  let root: string;
  let main: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'prepare-')));
    main = path.join(root, 'main');
    git(root, 'init', '--quiet', main);
    git(main, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'init');
  }, TEST_LIMIT_MS);

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('installs the hooks in the main checkout with an absolute core.hooksPath', () => {
    const result = runPrepare(main);

    expect(result.status).toBe(0);
    expect(hooksPath(main)).toBe(path.join(main, '.husky', '_'));
    expect(existsSync(path.join(main, '.husky', '_', 'pre-commit'))).toBe(true);
  });

  it('leaves core.hooksPath unchanged in a linked worktree', () => {
    const worktree = path.join(root, 'worktree');
    git(main, 'worktree', 'add', '--quiet', '--detach', worktree);
    git(main, 'config', 'core.hooksPath', '/main/checkout/.husky/_');

    const result = runPrepare(worktree);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Linked worktree detected');
    expect(hooksPath(main)).toBe('/main/checkout/.husky/_');
    expect(existsSync(path.join(worktree, '.husky'))).toBe(false);
  });

  it.each([{ CI: 'true' }, { GITHUB_ACTIONS: 'true' }])('skips husky in CI (%o)', (env) => {
    const result = runPrepare(main, env);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('CI detected, skipping husky');
    expect(hooksPath(main)).toBe('');
  });

  it('respects HUSKY=0 in the main checkout', () => {
    const result = runPrepare(main, { HUSKY: '0' });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('HUSKY=0 skip install');
    expect(hooksPath(main)).toBe('');
  });

  it('skips husky outside a Git checkout', () => {
    const result = runPrepare(root);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Not in a Git checkout');
  });
});
