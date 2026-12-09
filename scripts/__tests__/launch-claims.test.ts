import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(__dirname, '..', '..', '.claude', 'skills', 'parallel-claude', 'scripts', 'test-launch-claims.sh');

// The script starts about 3,500 processes (git, jq, sed, grep, cat, its stubs...): 10 to 14 s of CPU,
// mostly the system's time to start them, so its wall time follows the load. On 10 cores, the 27 runs
// saved on 2026-12-07, a day of loads of 236 to 575, took 61 to 277 s, median 126 s, all past the 60 s
// this test had (My-Prompt-Manager-lb0v). Since its sleeps return at once: 14 to 40 s at loads of 23 to
// 311. The limit is 1.7 times the slowest run; a run past it is taken for hung. spawnSync holds the
// worker, so Vitest cannot stop the script: the script's own limit does, with a TERM on which the script
// kills every process it started and removes its folder. Vitest's limit comes after it.
const SCRIPT_LIMIT_MS = 480_000;

describe('ticket claims of the parallel launchers', () => {
  // The cases live in the bash script, against a stub bd and a stub tmux in a scratch repository
  it('claim, roll back and release as test-launch-claims.sh checks', () => {
    // /bin/bash is bash 3.2 on macOS, the oldest bash the launchers must run under
    const bash = existsSync('/bin/bash') ? '/bin/bash' : 'bash';
    const run = spawnSync(bash, [SCRIPT], { encoding: 'utf8', timeout: SCRIPT_LIMIT_MS });

    expect(run.error, `test-launch-claims.sh did not end within ${SCRIPT_LIMIT_MS / 1000} s`).toBeUndefined();
    expect(run.stdout + run.stderr).toMatch(/\d+ passed, 0 failed/);
    expect(run.status).toBe(0);
  }, SCRIPT_LIMIT_MS + 10_000);
});
