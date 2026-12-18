// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  checkTypecheckRoots,
  LIST_LIMIT_MS,
  playwrightFiles,
  projectOf,
  type Runner,
  typecheckProjects,
  uncheckedTests,
  vitestFiles
} from '../typecheck-roots.mjs';

const ROOT = path.resolve(__dirname, '..', '..');

/**
 * The guard starts Vitest and Playwright to list their test files, one after the other, Playwright taking most of the
 * time as it loads every spec: the test on the repository took 1.9 s run alone at a load of 25 on 10 cores, and 3.1 s
 * and 4.4 s in two whole npm test runs at loads of 29 to 38 (2026-12-16). Each listing has its own limit,
 * LIST_LIMIT_MS, as a synchronous child holds the worker; Vitest's limit comes after both. The fixture's stand-in
 * runners take about 0.1 s each.
 */
const TEST_LIMIT_MS = 2 * LIST_LIMIT_MS + 10_000;

describe('typecheck-roots on the repository', () => {
  it(
    'finds every test file Vitest and Playwright collect a root of exactly one tsconfig of npm run typecheck, which checks it',
    () => {
      const { collected, unchecked } = checkTypecheckRoots(ROOT);

      // An empty listing would pass for nothing: Vitest lists this file, and Playwright the specs of tests/e2e
      expect(collected.get(realpathSync(__filename))).toEqual(['Vitest']);
      expect([...collected.values()].filter((runners) => runners.includes('Playwright')).length).toBeGreaterThan(0);
      expect(unchecked, 'docs/testing/unit.md, "What npm run typecheck checks", says where a test file is checked').toEqual([]);
    },
    TEST_LIMIT_MS
  );

  it('reads the tsconfigs from the tsc runs of the typecheck script', () => {
    expect(typecheckProjects(ROOT).map(({ config }) => path.relative(ROOT, config))).toEqual([
      'tsconfig.json',
      path.join('tests', 'e2e', 'tsconfig.json'),
      'tsconfig.node.json'
    ]);
  });
});

describe('typecheck-roots on a fixture', { timeout: TEST_LIMIT_MS }, () => {
  let root: string;

  const write = (file: string, content = 'export {};\n') => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  };

  const tsconfig = (compilerOptions: Record<string, unknown> = {}, include = ['src']) =>
    JSON.stringify({ compilerOptions: { skipLibCheck: true, jsx: 'react-jsx', ...compilerOptions }, include });

  /** What the guard says of these files, collected by Vitest, against the tsconfigs named */
  const uncheckedOf = (files: string[], configs = ['tsconfig.json']) =>
    uncheckedTests(
      new Map(files.map((file): [string, Runner[]] => [path.join(root, file), ['Vitest']])),
      configs.map((config) => projectOf(path.join(root, config))),
      root
    );

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'typecheck-roots-')));
    write('tsconfig.json', tsconfig());
    write('src/checked.test.ts');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe('uncheckedTests', () => {
    it('passes a test file that is a root of one tsconfig', () => {
      expect(uncheckedOf(['src/checked.test.ts'])).toEqual([]);
    });

    it.each([
      ['a JavaScript test', 'src/x.test.js', /JavaScript, which tsc does not take while allowJs is off/],
      ['a JavaScript test', 'src/x.test.jsx', /JavaScript, which tsc does not take/],
      ['a JavaScript test', 'src/x.test.mjs', /JavaScript, which tsc does not take/],
      ['a JavaScript test', 'src/x.test.cjs', /JavaScript, which tsc does not take/],
      ['a dot-named file', 'src/.x.test.ts', /starts with a dot/],
      ['a test in a dot-named folder', 'src/.cases/x.test.ts', /starts with a dot/],
      ['a test in bower_components', 'src/bower_components/x.test.ts', /bower_components or jspm_packages/],
      ['a test in jspm_packages', 'src/jspm_packages/x.test.ts', /bower_components or jspm_packages/],
      ['a test outside the folders a tsconfig includes', 'scripts/x.test.ts', /outside the folders those tsconfigs include/],
      ['a .ts whose name holds .d.', 'src/x.d.test.ts', /declaration file/]
    ])('flags %s (%s)', (_kind, file, reason) => {
      write(file);

      expect(uncheckedOf(['src/checked.test.ts', file])).toEqual([{ file, runners: ['Vitest'], reason: expect.stringMatching(reason) }]);
    });

    it('flags a .tsx beside a .ts of the same name, which tsc drops for the .ts', () => {
      write('src/x.test.ts');
      write('src/x.test.tsx');

      expect(uncheckedOf(['src/x.test.ts', 'src/x.test.tsx'])).toEqual([
        { file: 'src/x.test.tsx', runners: ['Vitest'], reason: expect.stringMatching(/beside x\.test\.ts,/) }
      ]);
    });

    it('flags a test file that is a root of two tsconfigs', () => {
      write('tsconfig.other.json', tsconfig());

      expect(uncheckedOf(['src/checked.test.ts'], ['tsconfig.json', 'tsconfig.other.json'])).toEqual([
        { file: 'src/checked.test.ts', runners: ['Vitest'], reason: expect.stringMatching(/a root of 2 tsconfigs, tsconfig\.json and tsconfig\.other\.json/) }
      ]);
    });

    it('flags a test that opens on // @ts-nocheck, and not one that holds it further down, where TypeScript does not read it', () => {
      write('src/off.test.ts', '// A test\n// @ts-nocheck\nexport {};\n');
      write('src/on.test.ts', "import { it } from 'vitest';\n// @ts-nocheck\nit('x', () => {});\n");

      expect(uncheckedOf(['src/off.test.ts', 'src/on.test.ts'])).toEqual([
        { file: 'src/off.test.ts', runners: ['Vitest'], reason: expect.stringMatching(/under \/\/ @ts-nocheck/) }
      ]);
    });

    it('flags a JavaScript root unless checkJs or // @ts-check has tsc check it, and // @ts-nocheck stops checkJs', () => {
      write('tsconfig.json', tsconfig({ allowJs: true }));
      write('tsconfig.checkjs.json', tsconfig({ allowJs: true, checkJs: true }, ['lib']));
      write('src/plain.test.js', 'export {};\n');
      write('src/ts-check.test.js', '// @ts-check\nexport {};\n');
      write('lib/checkjs.test.js', 'export {};\n');
      write('lib/off.test.js', '// @ts-nocheck\nexport {};\n');

      expect(
        uncheckedOf(['src/plain.test.js', 'src/ts-check.test.js', 'lib/checkjs.test.js', 'lib/off.test.js'], ['tsconfig.json', 'tsconfig.checkjs.json'])
      ).toEqual([
        { file: 'lib/off.test.js', runners: ['Vitest'], reason: expect.stringMatching(/under \/\/ @ts-nocheck/) },
        { file: 'src/plain.test.js', runners: ['Vitest'], reason: expect.stringMatching(/JavaScript, which tsc does not check without checkJs/) }
      ]);
    });

    it('flags every root of a tsconfig that sets noCheck', () => {
      write('tsconfig.json', tsconfig({ noCheck: true }));

      expect(uncheckedOf(['src/checked.test.ts'])).toEqual([{ file: 'src/checked.test.ts', runners: ['Vitest'], reason: expect.stringMatching(/noCheck/) }]);
    });

    it('passes a .d. test when skipLibCheck is off, as tsc then checks it, and fails it loudly', () => {
      write('tsconfig.json', tsconfig({ skipLibCheck: false }));
      write('src/x.d.test.ts');

      expect(uncheckedOf(['src/x.d.test.ts'])).toEqual([]);
    });

    it('refuses a tsconfig TypeScript reports an error in', () => {
      write('tsconfig.empty.json', tsconfig({}, ['nothing']));

      expect(() => projectOf(path.join(root, 'tsconfig.empty.json'))).toThrow(/tsconfig\.empty\.json: No inputs were found/);
    });
  });

  describe('typecheckProjects', () => {
    const typecheck = (script: string) => write('package.json', JSON.stringify({ scripts: { typecheck: script } }));

    it("takes each tsc run's -p or --project, a folder's tsconfig.json, else the root's tsconfig.json", () => {
      write('e2e/tsconfig.json', tsconfig());
      write('tools/tsconfig.json', tsconfig());
      write('tsconfig.node.json', tsconfig());
      typecheck('tsc --noEmit && tsc --noEmit -p e2e/tsconfig.json && tsc --project tools && node x.mjs && tsc -p tsconfig.node.json');

      expect(typecheckProjects(root).map(({ config }) => path.relative(root, config))).toEqual([
        'tsconfig.json',
        path.join('e2e', 'tsconfig.json'),
        path.join('tools', 'tsconfig.json'),
        'tsconfig.node.json'
      ]);
    });

    it('lays the options of a tsc run over its tsconfig, as tsc does', () => {
      typecheck('tsc --noEmit --noCheck');

      const [{ config, options }] = typecheckProjects(root);

      expect(uncheckedTests(new Map([[path.join(root, 'src/checked.test.ts'), ['Vitest']]]), [projectOf(config, options)], root)).toEqual([
        { file: 'src/checked.test.ts', runners: ['Vitest'], reason: expect.stringMatching(/noCheck/) }
      ]);
    });

    it.each([
      ['runs no tsc', 'vue-tsc --noEmit', /runs no tsc/],
      ['builds project references', 'tsc -b', /--build is not supported/],
      ['names files, so tsc reads no tsconfig', 'tsc --noEmit src/x.d.ts', /names files, so tsc checks those and reads no tsconfig: src\/x\.d\.ts/],
      ['gives tsc an option it does not know', 'tsc --noEmitt', /Unknown compiler option '--noEmitt'/],
      ['lets a failing tsc pass with ||', 'tsc --noEmit || true', /another operator than &&/],
      ['runs on after a failing tsc with ;', 'tsc --noEmit; echo done', /another operator than &&/],
      ['pipes tsc into another command', 'tsc --noEmit | tee log', /another operator than &&/],
      ['runs tsc only when the command before it fails', 'false || tsc --noEmit', /another operator than &&/],
      ['runs tsc in the background', 'tsc --noEmit & wait', /another operator than &&/]
    ])('refuses a typecheck script that %s', (_case, script, error) => {
      typecheck(script);

      expect(() => typecheckProjects(root)).toThrow(error);
    });
  });

  describe('the runners', () => {
    type Fake = { list: unknown; status?: number; stderr?: string; stdoutBytes?: number };

    /**
     * Stand-ins for the CLIs of Vitest and Playwright in the fixture's node_modules: each writes the list its fake-*.json
     * gives to the file the guard asks for, prints what it says on stdout and stderr, and exits with its status.
     */
    const fakeRunners = (runners: { vitest: Fake; playwright: Fake }) => {
      const cli = (runner: string) =>
        [
          "const fs = process.getBuiltinModule('node:fs');",
          `const fake = JSON.parse(fs.readFileSync('fake-${runner}.json', 'utf8'));`,
          "const output = process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ?? process.argv.find((arg) => arg.startsWith('--json=')).slice('--json='.length);",
          'fs.writeFileSync(output, JSON.stringify(fake.list));',
          "process.stdout.write('x'.repeat(fake.stdoutBytes ?? 0));",
          "process.stderr.write(fake.stderr ?? '');",
          'process.exitCode = fake.status ?? 0;'
        ].join('\n');
      write('node_modules/vitest/vitest.mjs', cli('vitest'));
      write('node_modules/@playwright/test/cli.js', cli('playwright'));
      write('fake-vitest.json', JSON.stringify(runners.vitest));
      write('fake-playwright.json', JSON.stringify(runners.playwright));
    };

    const vitestListing = (...files: string[]): Fake => ({ list: files.map((file) => ({ file: path.join(root, file) })) });
    const playwrightReport = (rootDir: string, files: string[], errors: { message: string }[] = []): Fake => ({
      list: { config: { rootDir: path.join(root, rootDir) }, suites: files.map((file) => ({ file })), errors }
    });

    it('checks the files both runners list against the tsc runs of the typecheck script, their options included', () => {
      // --allowJs makes the JavaScript test a root, which tsc then reads without checking it
      write('package.json', JSON.stringify({ scripts: { typecheck: 'tsc --noEmit --allowJs && tsc --noEmit -p e2e' } }));
      write('e2e/tsconfig.json', tsconfig({}, ['.']));
      write('e2e/home.spec.ts');
      write('src/plain.test.js');
      fakeRunners({ vitest: vitestListing('src/checked.test.ts', 'src/plain.test.js'), playwright: playwrightReport('e2e', ['home.spec.ts']) });

      const { collected, unchecked } = checkTypecheckRoots(root);

      expect(Object.fromEntries([...collected].map(([file, runners]) => [path.relative(root, file), runners]))).toEqual({
        'src/checked.test.ts': ['Vitest'],
        'src/plain.test.js': ['Vitest'],
        'e2e/home.spec.ts': ['Playwright']
      });
      expect(unchecked).toEqual([
        { file: 'src/plain.test.js', runners: ['Vitest'], reason: expect.stringMatching(/JavaScript, which tsc does not check without checkJs/) }
      ]);
    });

    it('fails when a runner exits with an error, and gives its stderr', () => {
      fakeRunners({ vitest: { ...vitestListing('src/checked.test.ts'), status: 1, stderr: 'Error: vitest.config.ts failed to load' }, playwright: playwrightReport('e2e', []) });

      expect(() => vitestFiles(root)).toThrow(/vitest list could not list its files \(exit 1\):\nError: vitest\.config\.ts failed to load/);
    });

    it('fails when Playwright reports an error, such as a spec that throws as it loads', () => {
      fakeRunners({ vitest: vitestListing(), playwright: playwrightReport('e2e', [], [{ message: 'Error: thrown at load' }]) });

      expect(() => playwrightFiles(root)).toThrow(/playwright test --list: Error: thrown at load/);
    });

    it('lists a suite whose runner prints more than spawnSync buffers on stdout, as Playwright prints every test it lists', () => {
      fakeRunners({ vitest: vitestListing(), playwright: { ...playwrightReport('e2e', ['home.spec.ts']), stdoutBytes: 2 * 1024 * 1024 } });

      expect(playwrightFiles(root)).toEqual([path.join(root, 'e2e', 'home.spec.ts')]);
    });
  });
});
