/**
 * Checks that `npm run typecheck` checks every test file Vitest and Playwright collect (My-Prompt-Manager-ad98).
 *
 * The runners pick their test files by their own globs, `tsc` by each tsconfig's `include` under TypeScript's rules,
 * and the two differ: TypeScript takes no JavaScript while `allowJs` is off, its wildcards skip a name that starts
 * with a dot and the folders `bower_components` and `jspm_packages`, and it keeps `x.ts` over a `x.tsx` beside it.
 * Even a file it takes can go unchecked: a `.ts` whose name holds `.d.` is a declaration file, which `skipLibCheck`
 * leaves unchecked, as `// @ts-nocheck` leaves a file, and JavaScript is not checked without `checkJs` or
 * `// @ts-check`. A test file the runners collect and `tsc` does not check runs with its type errors unseen.
 * docs/testing/unit.md ("What `npm run typecheck` checks") lists the cases.
 *
 * So the guard asks each runner for the files it collects (`vitest list --filesOnly`, `playwright test --list`), and
 * TypeScript for the root files of each tsconfig the typecheck script of package.json runs `tsc` on. It fails on a
 * collected file that is not a root of exactly one of them, or that `tsc` reads without checking it.
 *
 * Usage: node scripts/typecheck-roots.mjs [root]. It exits 1 and names each such file and why.
 * scripts/__tests__/typecheck-roots.test.ts runs it on the repository in `npm test`.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import ts from 'typescript';

/**
 * How long a runner may take to list its files. Playwright loads every spec to list it: 4 s at most, the first time
 * at a load of 8 on 10 cores, before it cached its transforms; Vitest 0.6 s. The limit is 30 times the slowest, as
 * loads of 236 to 575 made a test that starts processes 20 times slower (My-Prompt-Manager-lb0v). A listing past it
 * is taken for hung, and the runner is stopped.
 */
export const LIST_LIMIT_MS = 120_000;

const fail = (message) => {
  throw new Error(`typecheck-roots: ${message}`);
};

/**
 * The tsc runs of the typecheck script of package.json, as tsc reads their arguments: the tsconfig of each (its `-p` or
 * `--project`, a folder's tsconfig.json, else the root's) and the options it lays over that tsconfig. It refuses a
 * run whose failure would not fail the script (joined to the rest by anything but `&&`), a run of `tsc --build`, and
 * a run that names files, as tsc then checks those and reads no tsconfig.
 */
export function typecheckProjects(root) {
  const script = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts?.typecheck;
  if (typeof script !== 'string') {
    fail('package.json has no typecheck script');
  }
  // The commands of the script at even indexes, the shell operator between two of them at odd ones
  const parts = script.split(/(&&|\|\||[;|&\n])/);
  const projects = [];
  for (let index = 0; index < parts.length; index += 2) {
    const words = parts[index].trim().split(/\s+/);
    if (words[0] !== 'tsc') {
      continue;
    }
    const run = words.join(' ');
    if ((parts[index - 1] ?? '&&') !== '&&' || (parts[index + 1] ?? '&&') !== '&&') {
      fail(`the typecheck script joins "${run}" to the rest by another operator than &&, so its failure may not fail the script`);
    }
    if (words.includes('-b') || words.includes('--build')) {
      fail(`tsc --build is not supported: ${run}`);
    }
    const { options, fileNames, errors } = ts.parseCommandLine(words.slice(1));
    if (errors.length > 0) {
      fail(`${run}: ${errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, '\n')).join('; ')}`);
    }
    if (fileNames.length > 0) {
      fail(`"${run}" names files, so tsc checks those and reads no tsconfig: ${fileNames.join(', ')}`);
    }
    const project = path.resolve(root, options.project ?? 'tsconfig.json');
    projects.push({ config: fs.statSync(project).isDirectory() ? path.join(project, 'tsconfig.json') : project, options });
  }
  if (projects.length === 0) {
    fail(`the typecheck script runs no tsc: ${script}`);
  }
  return projects;
}

/** A tsconfig's root files and compiler options, as `tsc -p` reads them, with the options of the tsc run laid over. */
export function projectOf(config, runOptions = {}) {
  const host = {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => fail(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
  };
  const parsed = ts.getParsedCommandLineOfConfigFile(config, runOptions, host);
  if (parsed.errors.length > 0) {
    fail(`${path.basename(config)}: ${parsed.errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, '\n')).join('; ')}`);
  }
  return { config, roots: new Set(parsed.fileNames.map((file) => path.resolve(file))), options: parsed.options };
}

/**
 * Runs a runner's CLI in root and reads the JSON list it writes to a file. Its stdout is dropped: Playwright prints
 * every test it lists there, past spawnSync's buffer once the suite has a few thousand tests, and a spec that logs as
 * it loads would write there too. Its errors, a spec that fails to load included, come on stderr.
 * `command` gives the CLI's arguments and environment for that file.
 */
function listWith(root, name, cli, command) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'typecheck-roots-'));
  const output = path.join(folder, 'list.json');
  const { args, env = {} } = command(output);
  try {
    const child = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: LIST_LIMIT_MS
    });
    if (child.error) {
      throw child.error.code === 'ETIMEDOUT'
        ? new Error(`typecheck-roots: ${name} did not list its files within ${LIST_LIMIT_MS / 1000} s`, { cause: child.error })
        : child.error;
    }
    if (child.status !== 0 || !fs.existsSync(output)) {
      fail(`${name} could not list its files (exit ${child.status}):\n${child.stderr}`);
    }
    return JSON.parse(fs.readFileSync(output, 'utf8'));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** The test files Vitest collects in root, as `vitest list --filesOnly` gives them. */
export function vitestFiles(root) {
  const listed = listWith(root, 'vitest list', path.join(root, 'node_modules', 'vitest', 'vitest.mjs'), (output) => ({
    args: ['list', '--filesOnly', `--json=${output}`]
  }));
  return listed.map(({ file }) => path.resolve(root, file));
}

/** The test files Playwright collects in root, as `playwright test --list` gives them. Listing runs no global setup. */
export function playwrightFiles(root) {
  const report = listWith(root, 'playwright test --list', path.join(root, 'node_modules', '@playwright', 'test', 'cli.js'), (output) => ({
    args: ['test', '--list', '--reporter=json'],
    env: { PLAYWRIGHT_JSON_OUTPUT_FILE: output }
  }));
  if (report.errors.length > 0) {
    fail(`playwright test --list: ${report.errors.map((error) => error.message).join('\n')}`);
  }
  return [...new Set(report.suites.map((suite) => path.resolve(report.config.rootDir, suite.file)))];
}

const JAVASCRIPT = /\.[cm]?jsx?$/;

/** Why no tsconfig takes a file, by the rule of TypeScript that leaves it out (docs/testing/unit.md). */
function whyNoRoot(file, root) {
  const parts = path.relative(root, file).split(path.sep);
  if (JAVASCRIPT.test(file)) {
    return 'JavaScript, which tsc does not take while allowJs is off: write the test in TypeScript';
  }
  if (parts.some((part) => part.startsWith('.'))) {
    return "a file or folder whose name starts with a dot, which TypeScript's wildcards skip";
  }
  if (parts.some((part) => part === 'bower_components' || part === 'jspm_packages')) {
    return "in a bower_components or jspm_packages folder, which TypeScript's wildcards skip as they skip node_modules";
  }
  if (file.endsWith('.tsx') && fs.existsSync(file.slice(0, -1))) {
    return `beside ${path.basename(file.slice(0, -1))}, which tsc takes instead`;
  }
  return 'outside the folders those tsconfigs include';
}

/**
 * Why `tsc` reads a root of its project without checking its types, as its program decides it (skipTypeChecking,
 * isCheckJsEnabledForFile), or undefined when it checks them. TypeScript tells a declaration file by its name alone,
 * and reads `// @ts-check` and `// @ts-nocheck` only in the comments that open the file, so only those are parsed.
 */
function whyNotChecked(file, options) {
  if (options.noCheck) {
    return 'its tsconfig sets noCheck, which turns type checking off';
  }
  const text = fs.readFileSync(file, 'utf8');
  const openingComments = text.slice(0, ts.getLeadingCommentRanges(text, 0)?.at(-1)?.end ?? 0);
  const source = ts.createSourceFile(file, openingComments, ts.ScriptTarget.Latest);
  if (source.isDeclarationFile && options.skipLibCheck) {
    return 'a declaration file to TypeScript, its name holding .d., which skipLibCheck leaves unchecked: rename it';
  }
  if (source.checkJsDirective?.enabled === false) {
    return 'under // @ts-nocheck, which turns its type checking off';
  }
  if (JAVASCRIPT.test(file) && !(source.checkJsDirective?.enabled ?? options.checkJs)) {
    return 'JavaScript, which tsc does not check without checkJs in its tsconfig or // @ts-check at its top';
  }
  return undefined;
}

/**
 * The collected test files `npm run typecheck` does not check, each with the runners that collect it and why.
 * `collected` maps each file to its runners, `projects` gives the roots and options of each tsconfig.
 */
export function uncheckedTests(collected, projects, root) {
  const unchecked = [];
  for (const [file, runners] of collected) {
    const owners = projects.filter(({ roots }) => roots.has(file));
    let reason;
    if (owners.length === 0) {
      reason = `a root of no tsconfig npm run typecheck checks: ${whyNoRoot(file, root)}`;
    } else if (owners.length > 1) {
      reason = `a root of ${owners.length} tsconfigs, ${owners.map(({ config }) => path.relative(root, config)).join(' and ')}: keep it in one`;
    } else {
      reason = whyNotChecked(file, owners[0].options);
    }
    if (reason) {
      unchecked.push({ file: path.relative(root, file), runners, reason });
    }
  }
  return unchecked.sort((a, b) => a.file.localeCompare(b.file));
}

/** Every test file Vitest and Playwright collect in root, and those `npm run typecheck` does not check. */
export function checkTypecheckRoots(root) {
  const realRoot = fs.realpathSync(root);
  const collected = new Map();
  for (const [runner, files] of [
    ['Vitest', vitestFiles(realRoot)],
    ['Playwright', playwrightFiles(realRoot)]
  ]) {
    for (const file of files) {
      collected.set(file, [...(collected.get(file) ?? []), runner]);
    }
  }
  const projects = typecheckProjects(realRoot).map(({ config, options }) => projectOf(config, options));
  return { collected, unchecked: uncheckedTests(collected, projects, realRoot) };
}

function main() {
  const { collected, unchecked } = checkTypecheckRoots(path.resolve(process.argv[2] ?? '.'));
  if (unchecked.length > 0) {
    process.stderr.write('typecheck-roots: npm run typecheck does not check these test files the runners collect, or checks them twice:\n');
    for (const { file, runners, reason } of unchecked) {
      process.stderr.write(`  ${file} (${runners.join(', ')}): ${reason}\n`);
    }
    process.stderr.write('docs/testing/unit.md, "What npm run typecheck checks", says where a test file is checked.\n');
    process.exit(1);
  }
  process.stdout.write(
    `typecheck-roots: npm run typecheck checks all ${collected.size} test files Vitest and Playwright collect, each through one tsconfig.\n`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
