// @vitest-environment node
/**
 * release.yml refuses a version that is not three integers before it builds or publishes anything. For a tag with
 * -alpha, -beta or -rc, softprops/action-gh-release publishes the GitHub Release before it uploads the zip, and an
 * immutable Release can never receive it: the version is lost (docs/RELEASE_WORKFLOW.md, Two kinds of run;
 * My-Prompt-Manager-nac7). The script run here is the step's own, read from the workflow.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const WORKFLOW = readFileSync(path.resolve(__dirname, '../../..', '.github/workflows/release.yml'), 'utf8');

/** The lines of one job, from its key to the next job's */
function job(id: string): string {
  const text = WORKFLOW.split(/^(?= {2}[\w-]+:$)/m).find((part) => part.startsWith(`  ${id}:\n`));
  if (!text) {
    throw new Error(`release.yml has no job ${id}`);
  }
  return text;
}

/** The script of a step's `run: |`, without its indentation */
function stepScript(jobId: string, name: string): string {
  const step = job(jobId).split(/^(?= {6}- name: )/m).find((part) => part.startsWith(`      - name: ${name}\n`));
  const script = step?.split(/^ {8}run: \|\n/m)[1];
  if (!script) {
    throw new Error(`release.yml has no step "${name}" with a script in ${jobId}`);
  }
  return script.replace(/^ {10}/gm, '');
}

describe('The version release.yml releases', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'release-version-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Runs the step as GitHub does (bash -e), package.json holding the same version so that only its form can fail */
  function check(version: string) {
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }));
    return spawnSync('bash', ['-e', '-c', stepScript('validate-release', '🔍 Version Consistency Check')], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, RELEASE_VERSION: version },
      timeout: 60_000
    });
  }

  it.each(['2.0.1', '2.10.0', '10.0.0'])('accepts %j', (version) => {
    const { status, stdout } = check(version);

    expect(stdout).toContain('Version consistency verified');
    expect(status).toBe(0);
  });

  it.each(['2.1.0-beta.1', '2.1.0-alpha', '2.1.0-rc.2', '2.1.0-foo', '2.1.0+1', '2.1.0.4', '02.1.0', '2.1', '2.1.0\n', '2.1.0 ', ' 2.1.0', ''])(
    'refuses %j',
    (version) => {
      const { status, stdout } = check(version);

      expect(stdout).toContain('is not three integers (X.Y.Z)');
      expect(status).toBe(1);
    }
  );

  it('every job but the summary waits for the validation, and does not run when it fails', () => {
    const ids = [...WORKFLOW.slice(WORKFLOW.indexOf('\njobs:\n')).matchAll(/^ {2}([\w-]+):$/gm)].map(([, id]) => id);
    const jobs = ids.filter((id) => id !== 'validate-release' && id !== 'release-summary');

    expect(jobs).toContain('build-release');
    expect(jobs).toContain('create-github-release');
    for (const id of jobs) {
      const text = job(id);

      expect(text, id).toMatch(/^ {4}needs: (?:validate-release|\[[^\]]*\bvalidate-release\b[^\]]*\])$/m);
      expect(text.match(/^ {4}if: .*$/m)?.[0] ?? '', id).not.toMatch(/\b(?:always|failure|cancelled)\(\)/);
    }
  });
});
