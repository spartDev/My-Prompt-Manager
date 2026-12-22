import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';

const SCRIPT = path.resolve(__dirname, '..', 'pr-review.sh');
// /bin/bash is bash 3.2 on macOS, the oldest bash the script must run under
const BASH = existsSync('/bin/bash') ? '/bin/bash' : 'bash';

/**
 * A run of the script starts bash, jq and the fake gh, itself bash, find and jq: a test took 0.4 to 0.5 s (median)
 * and 1.3 s at most at loads of 51 to 190 on 10 cores. Three ran past Vitest's 5 s in two suite runs of the night of
 * 2026-12-07, a day of loads of 236 to 575 (My-Prompt-Manager-locq). A run past SCRIPT_LIMIT_MS, 12 times that, is
 * taken for hung: spawnSync holds the worker, so Vitest cannot stop the script, the run's own limit does. A test runs
 * the script twice at most; Vitest's limit comes after both.
 */
const SCRIPT_LIMIT_MS = 60_000;

/** CodeRabbit comment 4529158771 on PR #547, its body as `gh api` returns it: a Minor finding with its static analysis folded ahead of the title. */
const REAL_CODERABBIT = readFileSync(path.resolve(__dirname, '..', '..', 'tests', 'fixtures', 'pr-review', 'coderabbit-4529158771.md'), 'utf8');
const REAL_CODERABBIT_TITLE = 'Compare against the normalized post-deletion text.';

const CODEX = { __typename: 'Bot', login: 'chatgpt-codex-connector' };
const CODERABBIT = { __typename: 'Bot', login: 'coderabbitai' };
const CODEQL = { __typename: 'Bot', login: 'github-advanced-security' };
const OWNER = { __typename: 'User', login: 'spartDev' };

const codexBody = (priority: string, title: string) =>
  `**<sub><sub>![${priority} Badge](https://img.shields.io/badge/${priority}-yellow?style=flat)</sub></sub>  ${title}**\n\nDetails.\n\n<!-- codex-code-review-finding:v1 -->`;

const CODERABBIT_ICON =
  '<picture><img src="https://storage.googleapis.com/coderabbit_public_assets/review-comment-icons-v1/amber-16.svg" width="16" height="16" align="absmiddle" alt=""></picture>';

/** A CodeRabbit finding as it posts one: the badge line, `before` (what some findings put ahead of the title), the title, `after`, the text, then the folded prompt for agents. */
const coderabbitBody = (
  severity: string,
  title: string,
  { badges = `**${CODERABBIT_ICON} ${severity}** · **Functional Correctness** · **Quick win**`, before = [] as string[], after = [] as string[] } = {}
) =>
  [
    '<!-- coderabbit-ai-generated:v1 -->',
    '',
    badges,
    '',
    ...before,
    `**${title}**`,
    '',
    ...after,
    'If the field is empty, the check passes. Reject it.',
    '',
    '<!-- ai-agent-prompt:start -->',
    '',
    '<details>',
    '<summary>Prompt for AI Agents</summary>',
    '',
    '```',
    '**A bold line in the prompt.**',
    '```',
    '',
    '</details>',
    '',
    '<!-- ai-agent-prompt:end -->',
    '',
    '<!-- This is an auto-generated reply by CodeRabbit -->',
  ].join('\n');

interface Thread {
  id: string;
  isResolved: boolean;
  path: string;
  line: number | null;
  originalLine: number;
  /** LINE for a comment on lines of the diff, FILE for one on the whole file. */
  subjectType: 'LINE' | 'FILE';
  /** The thread's first comment: the finding. null for a thread GitHub returns with no comment. */
  first: { databaseId: number; author: { __typename: string; login: string }; body: string } | null;
}

/** One GraphQL response page of `reviewThreads`, as `gh api graphql --paginate --slurp` puts it in its array. */
const page = (threads: Thread[]) => ({
  data: {
    repository: {
      pullRequest: {
        reviewThreads: {
          nodes: threads.map(({ first, ...thread }) => ({ ...thread, comments: { nodes: first ? [first] : [] } })),
        },
      },
    },
  },
});

const thread = (id: number, over: Partial<Thread> = {}): Thread => ({
  id: `PRRT_${id}`,
  isResolved: false,
  path: 'src/a.ts',
  line: 12,
  originalLine: 12,
  subjectType: 'LINE',
  first: { databaseId: id, author: CODEX, body: codexBody('P2', `Finding ${id}`) },
  ...over,
});

/** A thread a person started, with that body. */
const personThread = (id: number, body: string, over: Partial<Thread> = {}) => thread(id, { first: { databaseId: id, author: OWNER, body }, ...over });

/** A CodeRabbit thread whose finding is titled "Fold the analysis.", with `before` ahead of the title. */
const foldedThread = (id: number, before: string[]) =>
  thread(id, { first: { databaseId: id, author: CODERABBIT, body: coderabbitBody('Minor', 'Fold the analysis.', { before }) } });

describe('pr-review.sh', { timeout: 2 * SCRIPT_LIMIT_MS + 10_000 }, () => {
  let bin: string;

  /**
   * Puts a fake `gh` first on PATH. Each call records its arguments in `call-<n>`, NUL-separated since a query
   * spans lines, then answers from the response file its endpoint names: `pages` for the review threads,
   * `resolve` for the mutation, `comment` for a review comment, `reply` for a new reply. Like gh, it applies
   * the call's `--jq` to the response, prints strings raw and a null as an empty line (gh 2.103.3).
   */
  const fakeGh = (responses: { pages?: Thread[][]; comment?: object; reply?: object; resolve?: object }) => {
    const { pages = [[]], ...others } = responses;
    writeFileSync(path.join(bin, 'pages.json'), JSON.stringify(pages.map(page)));
    for (const [name, response] of Object.entries(others)) {
      writeFileSync(path.join(bin, `${name}.json`), JSON.stringify(response));
    }
    writeFileSync(
      path.join(bin, 'gh'),
      `#!/usr/bin/env bash
bin="${bin}"
n=$(find "$bin" -name 'call-*' | wc -l | tr -d ' ')
printf '%s\\0' "$@" > "$bin/call-$n"
response=pages
for arg; do case $arg in query=*mutation*) response=resolve ;; esac; done
case $2 in */replies) response=reply ;; repos/*) response=comment ;; esac
filter= prev=
for arg; do [ "$prev" = --jq ] && filter=$arg; prev=$arg; done
if [ -n "$filter" ]; then jq -r "($filter) | if . == null then \\"\\" else . end" "$bin/$response.json"; else cat "$bin/$response.json"; fi
`
    );
    chmodSync(path.join(bin, 'gh'), 0o755);
  };

  /** The arguments of each call the script made to gh, in order. */
  const calls = () =>
    readdirSync(bin)
      .filter((name) => name.startsWith('call-'))
      .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
      .map((name) => readFileSync(path.join(bin, name), 'utf8').split('\0').slice(0, -1));

  const run = (args: string[], input?: string) => {
    const result = spawnSync(BASH, [SCRIPT, ...args], {
      encoding: 'utf8',
      input,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      timeout: SCRIPT_LIMIT_MS,
    });
    // The error of a script that could not start or overflowed its buffer, or one that says it ran past its limit
    const error: NodeJS.ErrnoException | undefined = result.error;
    if (error?.code === 'ETIMEDOUT') {
      throw new Error(`pr-review.sh ${args.join(' ')} did not run to its end within ${SCRIPT_LIMIT_MS / 1000} s`, { cause: error });
    }
    if (error) {
      throw error;
    }
    return result;
  };

  beforeEach(() => {
    bin = mkdtempSync(path.join(tmpdir(), 'pr-review-'));
  });

  afterEach(() => {
    rmSync(bin, { recursive: true, force: true });
  });

  describe('listing', () => {
    it('lists the unresolved bot threads with comment id, thread id, bot, path, line, priority and title', () => {
      fakeGh({ pages: [[thread(3, { path: 'src/b.ts', line: 40, first: { databaseId: 3, author: CODEX, body: codexBody('P1', 'Open finding') } })]] });

      const result = run(['481']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe('3\tPRRT_3\tchatgpt-codex-connector\tsrc/b.ts:40\tP1\tOpen finding\n');
    });

    it('keeps the threads Codex, CodeRabbit and CodeQL started and leaves out the one a person started', () => {
      fakeGh({
        pages: [
          [
            thread(1),
            thread(2, { first: { databaseId: 2, author: CODERABBIT, body: coderabbitBody('Major', 'Reject an empty field.') } }),
            thread(3, { first: { databaseId: 3, author: CODEQL, body: '## CodeQL / Incomplete URL substring sanitization\n\nDetails.' } }),
            thread(4, { first: { databaseId: 4, author: OWNER, body: 'A note of my own.' } }),
          ],
        ],
      });

      expect(run(['606']).stdout).toBe(
        [
          '1\tPRRT_1\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tFinding 1',
          '2\tPRRT_2\tcoderabbitai\tsrc/a.ts:12\tMajor\tReject an empty field.',
          '3\tPRRT_3\tgithub-advanced-security\tsrc/a.ts:12\t-\tCodeQL / Incomplete URL substring sanitization',
          '',
        ].join('\n')
      );
    });

    it('with --all, lists the unresolved threads a person started beside the bots\', the person as author and the first line of their text as title', () => {
      fakeGh({
        pages: [
          [
            thread(1),
            thread(4, {
              path: 'src/c.ts',
              line: 7,
              first: { databaseId: 4, author: OWNER, body: '<!-- a note -->\n**Rename** this to `promptCount`.\n\nIt reads better next to `categoryCount`.' },
            }),
            thread(5, { isResolved: true, first: { databaseId: 5, author: OWNER, body: 'Answered already.' } }),
          ],
        ],
      });

      const result = run(['--all', '606']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(
        ['1\tPRRT_1\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tFinding 1', '4\tPRRT_4\tspartDev\tsrc/c.ts:7\t-\tRename this to `promptCount`.', ''].join('\n')
      );
      expect(calls()[0]).toEqual(expect.arrayContaining(['number=606']));
    });

    it('with --all, gives a person\'s thread "-" as priority and its first line of text as title, even a line that reads like a bot\'s', () => {
      fakeGh({
        pages: [
          [
            thread(4, { first: { databaseId: 4, author: OWNER, body: '**Nit** · **naming**\n\n**Call it `promptCount`.**\n\nIt reads better.' } }),
            thread(5, { first: { databaseId: 5, author: OWNER, body: '![P1 Badge](https://img.shields.io/badge/P1-red?style=flat) Codex was right here.' } }),
          ],
        ],
      });

      expect(run(['--all', '606']).stdout).toBe(
        ['4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\tNit · naming', '5\tPRRT_5\tspartDev\tsrc/a.ts:12\t-\tCodex was right here.', ''].join('\n')
      );
    });

    it.each([
      { start: 'a suggestion block', body: '```suggestion\nconst promptCount = prompts.length;\n```\n\nRename it: it reads better.', title: 'Rename it: it reads better.' },
      { start: 'an image alone on its line', body: '![The overlap](https://example.com/overlap.png)\n\nThe button covers the field.', title: 'The button covers the field.' },
      { start: 'a quote', body: '> The field is never empty.\n\nIt is, after a paste.', title: 'The field is never empty.' },
      { start: 'a suggestion and holds nothing else', body: '```suggestion\nconst promptCount = prompts.length;\n```', title: '(suggestion)' },
      { start: 'other code and holds nothing else', body: '```ts\nconst promptCount = prompts.length;\n```', title: '(code)' },
    ])('with --all, titles a person\'s thread that starts with $start by its first line of text, or by its first code block when it has none', ({ body, title }) => {
      fakeGh({ pages: [[personThread(4, body)]] });

      const result = run(['--all', '606']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(`4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\t${title}\n`);
    });

    it.each([
      { alone: 'an image', body: '![The overlap](https://example.com/overlap.png)' },
      { alone: 'a folded block', body: '<details><summary>Log</summary>\n\nThe failing run.\n\n</details>' },
    ])('with --all, gives an empty title to a person\'s thread whose comment is $alone alone, as the header says', ({ body }) => {
      fakeGh({ pages: [[personThread(4, body)]] });

      const result = run(['--all', '606']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe('4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\t\n');
    });

    it('with --all, lists a thread GitHub returns with no comment, since it still holds the merge, and the bot listing leaves it out', () => {
      fakeGh({ pages: [[thread(1), thread(8, { first: null })]] });

      const all = run(['--all', '606']);
      const bots = run(['606']);

      expect(all.status).toBe(0);
      expect(all.stdout).toBe(['1\tPRRT_1\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tFinding 1', '-\tPRRT_8\t-\tsrc/a.ts:12\t-\t-', ''].join('\n'));
      expect(bots.status).toBe(0);
      expect(bots.stdout).toBe('1\tPRRT_1\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tFinding 1\n');
    });

    it('with --all, prints nothing once every thread is resolved, a person\'s included', () => {
      fakeGh({ pages: [[thread(1, { isResolved: true }), thread(4, { isResolved: true, first: { databaseId: 4, author: OWNER, body: 'A note of my own.' } })]] });

      const result = run(['--all', '606']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe('');
    });

    it('reads the severity and the title of a CodeRabbit finding past its comments and its folded analysis', () => {
      const analysis = [
        '<details>',
        '<summary>Supported by static analysis</summary>',
        '<details>',
        '<summary>Script executed:</summary>',
        '**A bold line in a nested block.**',
        '</details>',
        '**A bold line in the outer block.**',
        '</details>',
        '',
      ];
      fakeGh({ pages: [[thread(5, { first: { databaseId: 5, author: CODERABBIT, body: coderabbitBody('Minor', 'Compare the normalized text.', { before: analysis }) } })]] });

      expect(run(['547']).stdout).toBe('5\tPRRT_5\tcoderabbitai\tsrc/a.ts:12\tMinor\tCompare the normalized text.\n');
    });

    it('reads the title of a CodeRabbit security finding, not its category', () => {
      const security = [
        '<!-- cr-reachability -->',
        '',
        '**Sensitive Data Exposure**',
        '',
        '**Reachability:** External  ',
        '**Exploitability:** Moderate  ',
        '**CWE:** [CWE-538](https://cwe.mitre.org/data/definitions/538.html)',
        '',
        '[View Security blast radius](https://app.coderabbit.ai/blast-radius)',
        '',
      ];
      const badges = `**${CODERABBIT_ICON} Major** · **Security & Privacy** · **${CODERABBIT_ICON} Detected with Advanced Tier** · **Quick win**`;
      fakeGh({
        pages: [[thread(6, { first: { databaseId: 6, author: CODERABBIT, body: coderabbitBody('Major', 'Redact the URL before printing it.', { badges, before: security }) } })]],
      });

      expect(run(['571']).stdout).toBe('6\tPRRT_6\tcoderabbitai\tsrc/a.ts:12\tMajor\tRedact the URL before printing it.\n');
    });

    it('reads the title of a CodeRabbit finding that a code block follows, not a bold line after the block', () => {
      const after = ['```diff', '- if (field) {', '+ if (field.trim()) {', '```', '', '**Apply the same check to the name.**', ''];
      fakeGh({ pages: [[thread(13, { first: { databaseId: 13, author: CODERABBIT, body: coderabbitBody('Major', 'Reject an empty field.', { after }) } })]] });

      expect(run(['547']).stdout).toBe('13\tPRRT_13\tcoderabbitai\tsrc/a.ts:12\tMajor\tReject an empty field.\n');
    });

    it('reads the title of a real CodeRabbit finding past the static analysis folded ahead of it', () => {
      fakeGh({ pages: [[thread(11, { first: { databaseId: 4529158771, author: CODERABBIT, body: REAL_CODERABBIT } })]] });

      const result = run(['547']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(`4529158771\tPRRT_11\tcoderabbitai\tsrc/a.ts:12\tMinor\t${REAL_CODERABBIT_TITLE}\n`);
    });

    it('keeps the analysis folded past a </details> on a line of its fenced code', () => {
      const script = "```bash\nsed -n '37,88p;95,112p;127,197p' src/content/selector/inputText.ts";
      expect(REAL_CODERABBIT).toContain(script);
      const body = REAL_CODERABBIT.replace(script, script.split('\n').join("\nrg -n '</details>' scripts/pr-review.sh\n"));
      fakeGh({ pages: [[thread(11, { first: { databaseId: 4529158771, author: CODERABBIT, body } })]] });

      expect(run(['547']).stdout).toBe(`4529158771\tPRRT_11\tcoderabbitai\tsrc/a.ts:12\tMinor\t${REAL_CODERABBIT_TITLE}\n`);
    });

    it('keeps the analysis folded past a <details> opened mid-line inside it and the </details> that closes that one', () => {
      expect(REAL_CODERABBIT).toContain('\n<br>\n');
      expect(REAL_CODERABBIT).toContain('\n---\n');
      const body = REAL_CODERABBIT.replace('\n<br>\n', '\n<br><details><summary>Earlier runs</summary>\n').replace('\n---\n', '\n</details>\n');
      fakeGh({ pages: [[thread(11, { first: { databaseId: 4529158771, author: CODERABBIT, body } })]] });

      expect(run(['547']).stdout).toBe(`4529158771\tPRRT_11\tcoderabbitai\tsrc/a.ts:12\tMinor\t${REAL_CODERABBIT_TITLE}\n`);
    });

    it.each([
      { text: 'a code span', lines: ['The summary sits before `</details>` here.'] },
      { text: 'a fenced line of ~~~', lines: ['~~~', '</details>', '~~~'] },
      { text: 'a ``` line inside a fence of four backticks', lines: ['````', '```', '</details>', '```', '````'] },
      { text: 'a fence in a quote', lines: ['> ```', '> </details>', '> ```'] },
      { text: 'an HTML comment', lines: ['<!-- </details> -->'] },
      { text: 'an HTML comment over three lines', lines: ['<!--', '</details>', '-->'] },
      { text: 'a code span of three backticks around single ones', lines: ['A ```x` </details> `y``` here.'] },
      { text: 'a backslash before its <', lines: ['An escaped \\</details> here.'] },
    ])('keeps a folded block folded past a </details> in $text, where it is no tag', ({ lines }) => {
      const analysis = ['<details>', '<summary>Supported by static analysis</summary>', '', ...lines, '', 'Text inside the fold.', '', '</details>', ''];
      fakeGh({ pages: [[foldedThread(8, analysis)]] });

      expect(run(['547']).stdout).toBe('8\tPRRT_8\tcoderabbitai\tsrc/a.ts:12\tMinor\tFold the analysis.\n');
    });

    it('with --all, reads the text after a </details> that closes a fold mid-line', () => {
      fakeGh({ pages: [[personThread(4, '<details><summary>Log</summary>\n\nThe failing run.\n\n</details> Rename this to `promptCount`.')]] });

      expect(run(['--all', '606']).stdout).toBe('4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\tRename this to `promptCount`.\n');
    });

    // GitHub compares a tag's name in ASCII: the long s (U+017F) makes no <details>, though a Unicode case folding reads one
    it('with --all, reads a person\'s text past a <detailſ>, which GitHub shows as text and does not fold', () => {
      fakeGh({ pages: [[personThread(4, '<detailſ>\n\nRename this to `promptCount`.\n\n</detailſ>')]] });

      expect(run(['--all', '606']).stdout).toBe('4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\tRename this to `promptCount`.\n');
    });

    it.each([
      { block: 'a block a <summary> line opens after a blank line', lines: ['<details>', '<summary>Log</summary>', '', '<summary>Why</summary>', '`</details><!-- ` -->'] },
      { block: 'a lone <picture> line after a blank line', lines: ['<details>', '<summary>Log</summary>', '', '<picture>', '`</details><!-- ` -->'] },
      { block: 'nothing: the <picture> line continues a paragraph', lines: ['<details>', '<summary>Log</summary>', '', 'Text', '<picture>', '`</details>` is code here.', '', '</details>'] },
      // A rule, or the --- under a paragraph that makes it a heading, ends the paragraph. Each rendered through POST /markdown
      { block: 'a lone <picture> line after a thematic break', lines: ['<details>', '<summary>Log</summary>', '', '***', '<picture>', '`</details><!-- ` -->'] },
      { block: 'a lone <picture> line after a heading underlined by ---', lines: ['<details>', '<summary>Log</summary>', '', 'Text', '---', '<picture>', '`</details><!-- ` -->'] },
      { block: 'a lone <picture> line after a heading underlined by ---, in CRLF lines', lines: ['<details>\r', '<summary>Log</summary>\r', '\r', 'Text\r', '---\r', '<picture>\r', '`</details><!-- ` -->\r'] },
      // Indented by 4, the *** is no rule: GitHub reads it as the text of the paragraph, which goes on
      { block: 'nothing: a *** indented by 4 continues the paragraph', lines: ['<details>', '<summary>Log</summary>', '', 'Text', '    ***', '<picture>', '`</details>` is code here.', '', '</details>'] },
      // GitHub compares a tag's name in ASCII: the long s (U+017F) makes no <section>, though a Unicode case folding reads one
      { block: 'nothing: <ſection> is no block tag', lines: ['<details>', '<summary>Log</summary>', '', '<ſection>', '`</details>` is code here.', '', '</details>'] },
      // Nor does the Kelvin sign (U+212A), which folds to a k, make a <blockquote>, or the sharp s, which folds to ss, an <address>
      { block: 'nothing: <bloc\u212Aquote> is no block tag', lines: ['<details>', '<summary>Log</summary>', '', '<bloc\u212Aquote>', '`</details>` is code here.', '', '</details>'] },
      { block: 'nothing: <addreß> is no block tag', lines: ['<details>', '<summary>Log</summary>', '', '<addreß>', '`</details>` is code here.', '', '</details>'] },
      // GitHub reads only ASCII whitespace around a tag and in a blank line, though the \s of jq matches a Unicode space too:
      // U+00A0 (no-break space), U+2003 (em space) or U+3000 (ideographic space). A line of one alone ends no block. Each
      // rendered through POST /markdown
      { block: 'a lone <picture>, then a U+3000 line', lines: ['<details>', '<summary>Log</summary>', '', '<picture>', '\u3000', '`</details><!-- ` -->'] },
      { block: 'nothing: a U+00A0 before <div>', lines: ['<details>', '<summary>Log</summary>', '', '\u00a0<div> x', '`</details>` is code here.', '', '</details>'] },
      { block: 'nothing: a U+3000 after <div', lines: ['<details>', '<summary>Log</summary>', '', '<div\u3000> x', '`</details>` is code here.', '', '</details>'] },
      { block: 'nothing: a U+00A0 before <picture>', lines: ['<details>', '<summary>Log</summary>', '', '\u00a0<picture>', '`</details>` is code here.', '', '</details>'] },
      { block: 'nothing: a U+00A0 after <picture', lines: ['<details>', '<summary>Log</summary>', '', '<picture\u00a0x>', '`</details>` is code here.', '', '</details>'] },
      { block: 'nothing: a U+2003 after </picture', lines: ['<details>', '<summary>Log</summary>', '', '</picture\u2003>', '`</details>` is code here.', '', '</details>'] },
      { block: 'nothing: a U+3000 after <picture>', lines: ['<details>', '<summary>Log</summary>', '', '<picture>\u3000', '`</details>` is code here.', '', '</details>'] },
      // A lone tag starts a block only with attributes GitHub reads: a name, then maybe = and a value, unquoted or in
      // quotes, which may hold a >. Each rendered through POST /markdown
      { block: 'a lone <img> with a quoted, an unquoted and a bare attribute, a > in quotes', lines: ['<details>', '<summary>Log</summary>', '', '<img src="a b.png" alt=\'a>b\' width=16 hidden />', '`</details><!-- ` -->'] },
      { block: 'nothing: a U+00A0 between two attributes of <picture>', lines: ['<details>', '<summary>Log</summary>', '', '<picture x\u00a0y>', '`</details>` is code here.', '', '</details>'] },
      { block: 'nothing: <picture 1>, whose attribute starts with a digit', lines: ['<details>', '<summary>Log</summary>', '', '<picture 1>', '`</details>` is code here.', '', '</details>'] },
      { block: 'nothing: <img x=a 1>, whose unquoted value a space ends', lines: ['<details>', '<summary>Log</summary>', '', '<img x=a 1>', '`</details>` is code here.', '', '</details>'] },
      { block: 'a lone <img> with spaces around its =', lines: ['<details>', '<summary>Log</summary>', '', '<img alt = "x">', '`</details><!-- ` -->'] },
      { block: 'a lone <img> whose attribute names hold _ : . and -', lines: ['<details>', '<summary>Log</summary>', '', '<img _a:b.c-d=1 :x>', '`</details><!-- ` -->'] },
      { block: 'a lone <img> with a > in double quotes', lines: ['<details>', '<summary>Log</summary>', '', '<img alt="a>b">', '`</details><!-- ` -->'] },
      { block: 'nothing: <picture x="a"y>, no space between two attributes', lines: ['<details>', '<summary>Log</summary>', '', '<picture x="a"y>', '`</details>` is code here.', '', '</details>'] },
      { block: 'nothing: <img alt=a=b>, an = in an unquoted value', lines: ['<details>', '<summary>Log</summary>', '', '<img alt=a=b>', '`</details>` is code here.', '', '</details>'] },
      // A backslash before a < is text only in an HTML block: no backtick on the next line, which would make GitHub read
      // a code span over the two lines
      { block: 'nothing: <img alt=a`b>, a backtick in an unquoted value', lines: ['<details>', '<summary>Log</summary>', '', '<img alt=a`b>', '\\</details> is text here.', '', '</details>'] },
      // A block tag's name ends at whitespace, a >, a /> or the end of its line; a / alone makes no block tag
      { block: 'a <div line, whose name the end of the line ends', lines: ['<details>', '<summary>Log</summary>', '', '<div', 'x>', '`</details><!-- ` -->'] },
      { block: 'a <div/> line', lines: ['<details>', '<summary>Log</summary>', '', '<div/> x', '`</details><!-- ` -->'] },
      { block: 'nothing: a / after <div that no > follows', lines: ['<details>', '<summary>Log</summary>', '', '<div/x>', '`</details>` is code here.', '', '</details>'] },
    ])('with --all, counts a </details> between backticks only inside an HTML block, here $block', ({ lines }) => {
      fakeGh({ pages: [[personThread(4, [...lines, '', 'Rename this to `promptCount`.'].join('\n'))]] });

      expect(run(['--all', '606']).stdout).toBe('4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\tRename this to `promptCount`.\n');
    });

    it.each([
      { comment: 'opens in a paragraph and is never closed, so GitHub shows it', body: 'Note: <!-- this is not closed\n\nReal text.', title: 'Note: <!-- this is not closed' },
      { comment: 'opens in a paragraph and closes on its next line', body: 'Rename this. <!-- a note\nto myself --> Now.\n\nMore.', title: 'Rename this.' },
      { comment: 'opens a line and closes past a blank line', body: '<!-- a draft\n\nnot sent\n-->\nRename this.', title: 'Rename this.' },
    ])('with --all, reads a person\'s title around an HTML comment that $comment', ({ body, title }) => {
      fakeGh({ pages: [[personThread(4, body)]] });

      expect(run(['--all', '606']).stdout).toBe(`4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\t${title}\n`);
    });

    it.each([
      { fold: 'a <details open> block, which GitHub shows expanded', body: '<details open>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>', title: 'Repro' },
      { fold: 'a folded block inside a <details open> one', body: '<details open>\n\n<details>\n<summary>Log</summary>\n\nThe failing run.\n\n</details>\n\nPaste twice, then save.\n\n</details>', title: 'Paste twice, then save.' },
      { fold: 'a <details open> block inside a folded one', body: '<details>\n<summary>Log</summary>\n\n<details open>\n\nThe failing run.\n\n</details>\n\n</details>\n\nPaste twice, then save.', title: 'Paste twice, then save.' },
      // GitHub reads a tag's name in ASCII letters of any case
      { fold: 'a folded block opened by <DETAILS> and closed by </Details>', body: '<DETAILS>\n<summary>Log</summary>\n\nThe failing run.\n\n</Details>\n\nPaste twice, then save.', title: 'Paste twice, then save.' },
      // An open inside the value of an attribute opens nothing, quoted or not; an open after a value does. Each rendered
      // through POST /markdown
      { fold: 'a <details title="click to open it">, which GitHub keeps folded', body: '<details title="click to open it">\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'After.' },
      { fold: "a <details title='click to open it'>, which GitHub keeps folded", body: "<details title='click to open it'>\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.", title: 'After.' },
      { fold: 'a <details title="docs/open file">, which GitHub keeps folded', body: '<details title="docs/open file">\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'After.' },
      { fold: 'a <details data-x=a/open>, which GitHub keeps folded', body: '<details data-x=a/open>\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'After.' },
      { fold: 'a <details x=/open>, which GitHub keeps folded', body: '<details x=/open>\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'After.' },
      { fold: 'a <details x = /open>, which GitHub keeps folded', body: '<details x = /open>\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'After.' },
      { fold: 'a <details data-x=a/b open>, which GitHub shows expanded', body: '<details data-x=a/b open>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n\nAfter.', title: 'Repro' },
      { fold: 'a <details title = "a b" open>, which GitHub shows expanded', body: '<details title = "a b" open>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n\nAfter.', title: 'Repro' },
      { fold: 'a <details OPEN>, which GitHub shows expanded', body: '<details OPEN>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n\nAfter.', title: 'Repro' },
      // HTML starts an attribute right after the quotes of a value, with no space between
      { fold: 'a <details x="a"open>, which GitHub shows expanded', body: '<details x="a"open>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n\nAfter.', title: 'Repro' },
      { fold: 'a <details x=">"open>, whose tag goes on past a > in quotes, which GitHub shows expanded', body: '<details x=">"open>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n\nAfter.', title: 'Repro' },
      { fold: 'a <details data-open>, which GitHub keeps folded', body: '<details data-open>\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'After.' },
      // HTML starts an attribute name with an = where a name may start, and a value with an = after a name
      { fold: 'a <details = open>, an = that starts a name, which GitHub shows expanded', body: '<details = open>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n\nAfter.', title: 'Repro' },
      { fold: 'a <details x="a"=b open>, which GitHub shows expanded', body: '<details x="a"=b open>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n\nAfter.', title: 'Repro' },
      { fold: 'a <details == open>, whose second = starts the value open, which GitHub keeps folded', body: '<details == open>\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'After.' },
      // A > inside the quotes of a value ends no tag: GitHub renders <details title="a&gt;b" open="">, and the open after it counts
      { fold: 'a <details open> block whose title holds a > in double quotes', body: '<details title="a>b" open>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n\nAfter.', title: 'Repro' },
      { fold: 'a <details open> block with a > in single quotes', body: "<details x='a>b' open>\n\nPaste twice, then save.\n\n</details>\n\nAfter.", title: 'Paste twice, then save.' },
      { fold: 'a <details open> block with a > in quotes after an = between spaces', body: '<details x = "a>b" open>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n\nAfter.', title: 'Repro' },
      // A quote opens a value only after the = that follows a name: elsewhere the tag ends at the > and GitHub renders
      // <details>" open&gt;, a folded block
      ...['<details x==">" open>', '<details =">" open>', '<details x=a=">" open>', '<details x="a"=">" open>'].map((tag) => ({
        fold: `a folded block opened by ${tag}`,
        body: `${tag}\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n\nAfter.`,
        title: 'After.',
      })),
      // An open in a value is no attribute named open: GitHub renders <details> and <details title="x open/y">, folded
      { fold: 'a folded block opened by <details x= open>, whose open is a value', body: '<details x= open>\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'After.' },
      { fold: 'a folded block opened by <details title="x open/y">', body: '<details title="x open/y">\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'After.' },
    ])('with --all, reads a person\'s title past $fold', ({ body, title }) => {
      fakeGh({ pages: [[personThread(4, body)]] });

      expect(run(['--all', '606']).stdout).toBe(`4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\t${title}\n`);
    });

    // A / after the name of a <details>, and no > after that /: GitHub shows the tag as text in a paragraph, and reads the
    // / as a space in an HTML block. Each body rendered through POST /markdown
    it.each([
      { tag: 'a <details/open> that opens a line, text to GitHub', body: '<details/open>\n\nHidden or not.\n\n</details>\n\nAfter.', title: 'Hidden or not.' },
      { tag: 'a <details/x> that opens a line, text to GitHub', body: '<details/x>\n\nHidden or not.\n\n</details>\n\nAfter.', title: 'Hidden or not.' },
      { tag: 'a <details/x> mid-line, text to GitHub, which the title leaves out as it does any tag', body: 'Rename <details/x> this.\n\nMore.', title: 'Rename  this.' },
      { tag: 'a </details/x> that opens a line, text to GitHub', body: '<details>\n<summary>Log</summary>\n\nHidden.\n\n</details/x>\n\nStill hidden or not.\n\n</details>\n\nAfter.', title: 'After.' },
      { tag: 'a <details/open> in an HTML block, a <details open> to GitHub', body: '<div>\n<details/open>\n<summary>Repro</summary>\n\nPaste twice, then save.\n\n</details>\n</div>\n\nAfter.', title: 'Repro' },
      { tag: 'a <details/open> in an HTML block inside a folded one', body: '<details>\n<summary>Log</summary>\n<details/open>\n\nInner.\n\n</details>\n\nStill hidden.\n\n</details>\n\nAfter.', title: 'After.' },
      // A > after the / makes a tag GitHub reads, in a paragraph too
      { tag: 'a <details/> mid-line, a <details> to GitHub', body: 'Close the <details/> element on Escape\n\nMore.', title: 'Close the' },
    ])('with --all, reads a person\'s title around $tag', ({ body, title }) => {
      fakeGh({ pages: [[personThread(4, body)]] });

      expect(run(['--all', '606']).stdout).toBe(`4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\t${title}\n`);
    });

    // A <details> tag that opens an HTML block and whose every > on its line is inside quotes reads on, as the HTML of
    // GitHub reads it, to a > on a line below or to the blank line that ends the block, and opens a block there. Each
    // body rendered through POST /markdown: <details><summary>Details</summary>Rename this.<p></p></details>, folded or
    // open="open", or <details title="a&gt;b"> <summary>Log</summary> <p>Hidden.</p> </details> <p>After.</p>
    it.each([
      { tag: 'three <details x=">"', body: '<details x=">" <details x=">" <details x=">"', title: '' },
      { tag: 'three <details x=">" above a paragraph', body: '<details x=">" <details x=">" <details x=">"\n\nRename this.', title: '' },
      { tag: '<details title="a>b" above a paragraph', body: '<details title="a>b"\n\nRename this.', title: '' },
      { tag: '<details title="a>b" and a > on the next line', body: '<details title="a>b"\n>\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'After.' },
      { tag: '<details title="a>b" open above a paragraph', body: '<details title="a>b" open\n\nRename this.', title: 'Rename this.' },
      // <details title="a&gt;b" open=""> <summary>Log</summary>: the open of the next line counts
      { tag: '<details title="a>b" and open> on the next line', body: '<details title="a>b"\nopen>\n<summary>Log</summary>\n\nHidden.\n\n</details>\n\nAfter.', title: 'Log' },
    ])('with --all, reads a person\'s title past $tag, a tag its line leaves open', ({ body, title }) => {
      fakeGh({ pages: [[personThread(4, body)]] });

      expect(run(['--all', '606']).stdout).toBe(`4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\t${title}\n`);
    });

    // Each body rendered through POST /markdown (mode gfm)
    it.each([
      // <ul><li><hr></li></ul> <p>Rename this.</p>: a list item that holds a rule shows no text
      { shape: '- ***, a list item that holds a rule', body: '- ***\n\nRename this.', title: 'Rename this.' },
      // <p><img></p> <ul><li><hr></li></ul>: a - item interrupts the paragraph above it
      { shape: 'an image, then - *** on the next line', body: '![x](https://example.com/x.png)\n- ***\n\nRename this.', title: 'Rename this.' },
      // <ul><li>**</li></ul>: a run of stars with whitespace or the end of the line on both sides is text
      { shape: '- **', body: '- **\n\nRename this.', title: '- **' },
      // <ul><li></li></ul> then the <picture> block, where a ` opens no code span: ` shows, then </details> and a comment
      { shape: 'an empty list item above a lone tag', body: '-\n<picture>\n`</details><!-- ` -->\n\nRename this.', title: '`' },
      // <table> <thead> <tr> <th>a</th>: the header row of a table shows its cells, not its outer |, and the delimiter
      // row nothing
      { shape: 'a table of one column', body: '| a |\n| --- |\n\nRename this.', title: 'a' },
      { shape: 'a table of two columns', body: '| a | b |\n| --- | --- |\n\nRename this.', title: 'a | b' },
      // <th></th> then <td>x</td>: the rows under the delimiter row are read as text, | included
      { shape: 'a table whose header row is empty', body: '|  |\n| --- |\n| x |\n\nRename this.', title: '| x |' },
      // <blockquote> <p>| a |<br> | --- |</p>: a delimiter row out of the quote of the row above makes no table
      { shape: 'a header row in a quote, above a delimiter row out of it', body: '> | a |\n| --- |\n\nRename this.', title: '| a |' },
      // <p>| a |<br> | --- |</p>: a delimiter row indented by 4 spaces is text of the paragraph
      { shape: 'a header row above a delimiter row indented by 4', body: '| a |\n    | --- |\n\nRename this.', title: '| a |' },
      // <blockquote> <p><img><br> | a |<br> | --- |</p>: both rows, out of the quote, go on the quoted paragraph
      { shape: 'a quoted image, then a header row and a delimiter row out of the quote', body: '> ![x](https://example.com/x.png)\n| a |\n| --- |\n\nRename this.', title: '| a |' },
      // <blockquote> <p><img></p> <table> <thead> <tr> <th>a</th>: the header row goes on the quoted paragraph, and the
      // delimiter row in the quote makes the table
      { shape: 'a quoted image, then a header row out of the quote and a delimiter row in it', body: '> ![x](https://example.com/x.png)\n| a |\n> | --- |\n\nRename this.', title: 'a' },
      // <p><em><strong>Rename this.</strong></em></p>
      { shape: '***Rename this.***', body: '***Rename this.***', title: 'Rename this.' },
    ])('with --all, titles a person\'s thread that opens with $shape as GitHub shows it', ({ body, title }) => {
      fakeGh({ pages: [[personThread(4, body)]] });

      expect(run(['--all', '606']).stdout).toBe(`4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\t${title}\n`);
    });

    // GitHub reads only ASCII whitespace in a tag, before a comment, around a fence and in a blank line, though the \s of jq
    // matches a Unicode space too: U+00A0 (no-break space), U+2003 (em space) or U+3000 (ideographic space). Each body
    // rendered through POST /markdown; of a fence, GitHub gives the whole info string as the language, "suggestion" and
    // its space
    it.each([
      // The </details> closes no fold, and the <details> opens none
      { where: 'before the > of a </details>', body: '<details>\n<summary>Log</summary>\n\nHidden. </details\u00a0> Not closed.\n\n</details>\n\nRename this.', title: 'Rename this.' },
      { where: 'after <details', body: '<details\u00a0>\n\nHidden or not.\n\n</details>\n\nAfter.', title: 'Hidden or not.' },
      // The <details> stays folded
      { where: 'before the open of a <details>', body: '<details x\u00a0open>\n<summary>Log</summary>\n\nShown or not.\n\n</details>\n\nAfter.', title: 'After.' },
      { where: 'after the open of a <details>', body: '<details open\u3000>\n<summary>Log</summary>\n\nShown or not.\n\n</details>\n\nAfter.', title: 'After.' },
      // The <!-- opens in a paragraph, which a line of a Unicode space alone does not end
      { where: 'before a <!-- that opens a line', body: '\u00a0<!-- a draft\n\nnot sent\n-->\nRename this.', title: '<!-- a draft' },
      { where: 'alone on a line in a paragraph', body: 'Rename this. <!-- a note\n\u3000\nto myself --> Now.\n\nMore.', title: 'Rename this.' },
      // The fence opens no code block, closes none, and makes no suggestion
      { where: 'before a fence', body: '\u00a0``` is text here.\n\nRename this.', title: '``` is text here.' },
      { where: 'before a closing fence', body: '```\nconst a = 1;\n\u00a0```\n\nRename this.', title: '(code)' },
      { where: 'after a closing fence', body: '```\nconst a = 1;\n```\u2003\n\nRename this.', title: '(code)' },
      { where: 'between a fence and suggestion', body: '```\u00a0suggestion\nconst a = 1;\n```', title: '(code)' },
      { where: 'after the suggestion of a fence', body: '```suggestion\u00a0\nconst a = 1;\n```', title: '(code)' },
    ])('with --all, reads a Unicode space $where as GitHub does, as text', ({ body, title }) => {
      fakeGh({ pages: [[personThread(4, body)]] });

      expect(run(['--all', '606']).stdout).toBe(`4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\t${title}\n`);
    });

    // Each body rendered through POST /markdown (mode gfm): an <hr>, a list item holding only a <div>, or an empty one
    // (<ul><li></li></ul>), then <p>Rename this.</p>
    it.each([
      { start: '***, which GitHub draws as a rule', body: '***\n\nRename this.' },
      { start: '*****, a rule too', body: '*****\n\nRename this.' },
      { start: '* * * then the text on the next line', body: '* * *\nRename this.' },
      { start: '---, a rule before any paragraph', body: '---\n\nRename this.' },
      { start: 'a rule in a quote', body: '> ***\n\nRename this.' },
      { start: '- <div>, a list item that shows no text', body: '- <div>\n\nRename this.' },
      { start: '- <div> then the text on the next line', body: '- <div>\nRename this.' },
      { start: '1. <div>, an ordered list item that shows no text', body: '1. <div>\n\nRename this.' },
      { start: 'an empty list item', body: '-\n\nRename this.' },
      { start: '*** in CRLF lines', body: '***\r\n\r\nRename this.' },
      { start: 'a rule in a quote, in CRLF lines', body: '> ***\r\n\r\nRename this.' },
    ])('with --all, titles a person\'s thread that opens with $start by the text that follows', ({ body }) => {
      fakeGh({ pages: [[personThread(4, body)]] });

      expect(run(['--all', '606']).stdout).toBe('4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\tRename this.\n');
    });

    it.each([
      // <p><strong>-</strong></p>: no list marker opens the line
      { start: 'a bold -', body: '**-**\n\nRename this.', title: '-' },
      // <p>-, the U+00A0, then </p><div>: GitHub reads a list marker only before ASCII whitespace
      { start: 'a - and a U+00A0 before a <div>', body: '-\u00a0<div>\n\nRename this.', title: '-' },
      // <p><img> then 2024.</p>, or *: under a line of text, an empty list item, or one numbered past 1, is text
      { start: 'an image, then 2024. on the next line', body: '![x](https://example.com/x.png)\n2024.\n\nRename this.', title: '2024.' },
      { start: 'an image, then * on the next line', body: '![x](https://example.com/x.png)\n*\n\nRename this.', title: '*' },
    ])('with --all, keeps as title the list marker of a person\'s thread that opens with $start, which GitHub shows as text', ({ body, title }) => {
      fakeGh({ pages: [[personThread(4, body)]] });

      expect(run(['--all', '606']).stdout).toBe(`4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\t${title}\n`);
    });

    it('keeps the <details> a code span names in the title', () => {
      fakeGh({
        pages: [
          [
            thread(1, { first: { databaseId: 1, author: CODEX, body: codexBody('P2', 'Keep the `<details>` disclosure open on Enter') } }),
            thread(2, { first: { databaseId: 2, author: CODERABBIT, body: coderabbitBody('Minor', 'Close the `<details >` block before its summary.') } }),
            thread(3),
          ],
        ],
      });

      expect(run(['612']).stdout).toBe(
        [
          '1\tPRRT_1\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tKeep the `<details>` disclosure open on Enter',
          '2\tPRRT_2\tcoderabbitai\tsrc/a.ts:12\tMinor\tClose the `<details >` block before its summary.',
          '3\tPRRT_3\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tFinding 3',
          '',
        ].join('\n')
      );
    });

    it('reads a title up to a raw <details> tag mid-line, where GitHub folds the rest of the comment', () => {
      fakeGh({ pages: [[thread(9, { first: { databaseId: 9, author: CODEX, body: codexBody('P2', 'Close the <details> element on Escape') } })]] });

      expect(run(['612']).stdout).toBe('9\tPRRT_9\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tClose the\n');
    });

    it('shows the lines after a folded block that closes one tag too many', () => {
      const analysis = ['<details>', '<summary>Supported by static analysis</summary>', '**A bold line in the folded block.**', '</details></details>', ''];
      fakeGh({ pages: [[thread(10, { first: { databaseId: 10, author: CODERABBIT, body: coderabbitBody('Minor', 'Keep the depth at zero.', { before: analysis }) } })]] });

      expect(run(['547']).stdout).toBe('10\tPRRT_10\tcoderabbitai\tsrc/a.ts:12\tMinor\tKeep the depth at zero.\n');
    });

    it('leaves out a resolved thread, even one nobody replied to', () => {
      fakeGh({ pages: [[thread(1, { isResolved: true }), thread(2)]] });

      expect(run(['473']).stdout).toBe('2\tPRRT_2\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tFinding 2\n');
    });

    it('keeps a thread that has a reply but is still unresolved, since it still blocks the merge', () => {
      fakeGh({ pages: [[thread(5)]] });

      expect(run(['508']).stdout).toBe('5\tPRRT_5\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tFinding 5\n');
    });

    it('lists the threads of every page', () => {
      fakeGh({ pages: [[thread(1)], [thread(2)]] });

      expect(run(['481']).stdout).toBe(
        '1\tPRRT_1\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tFinding 1\n2\tPRRT_2\tchatgpt-codex-connector\tsrc/a.ts:12\tP2\tFinding 2\n'
      );
    });

    it('falls back to the original line and marks the thread outdated when the code moved', () => {
      fakeGh({ pages: [[thread(7, { path: 'scripts/x.mjs', line: null, originalLine: 55 })]] });

      expect(run(['505']).stdout).toBe('7\tPRRT_7\tchatgpt-codex-connector\tscripts/x.mjs:55 (outdated)\tP2\tFinding 7\n');
    });

    it('shows the path alone for a thread on the whole file, which GitHub places at line 1', () => {
      fakeGh({ pages: [[thread(12, { path: 'pkg/cmd/auth/login/login.go', line: 1, originalLine: 1, subjectType: 'FILE' })]] });

      const result = run(['505']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe('12\tPRRT_12\tchatgpt-codex-connector\tpkg/cmd/auth/login/login.go\tP2\tFinding 12\n');
    });

    it('asks gh for every page of the review threads of the current repository', () => {
      fakeGh({});

      run(['451']);

      const [args] = calls();
      expect(args.slice(0, 4)).toEqual(['api', 'graphql', '--paginate', '--slurp']);
      expect(args).toEqual(expect.arrayContaining(['owner={owner}', 'name={repo}', 'number=451']));
      const query = args[args.indexOf('-f') + 1];
      expect(query).toMatch(/^query=/);
      expect(query).toContain('$endCursor');
      expect(query).toContain('pageInfo');
      expect(query).toContain('subjectType');
    });
  });

  /**
   * A listing's time is a ratio to a baseline timed in the same run, never a time in milliseconds: a busy machine
   * slows both sides alike (docs/testing/unit.md, Time and load). Each side is the fastest of 3 listings, the two taken in turns; a ratio
   * over its limit is measured again, up to three times in all, and the lowest counts. A listing of the measured
   * side still running at the limit times the baseline is stopped there, which ends that attempt.
   */
  describe('time', () => {
    /**
     * Each test below takes 4 to 7 s at loads of 171 to 183. Run on the script of main before My-Prompt-Manager-kfni,
     * where they fail on their three attempts, they took 96 s and 216 s at loads of 153 to 163.
     */
    const TIME_TEST_LIMIT_MS = 400_000;

    /** A person's comment of `count` lines, each `line`: what --all lists it as, and the comment. */
    const lines = (line: string, count: number) => ({ title: line, body: Array.from({ length: count }, () => line).join('\n') });

    /**
     * Times the listings of the test that calls it. Each runs in a process group of its own, killed whole: bash killed alone would leave
     * its jq running. That group is in a session of its own, which outlives the Vitest worker, so when the test ends, passed, failed or
     * timed out, the listing still running is killed. A test that timed out runs on: no listing starts once it has ended.
     */
    const listingTimer = () => {
      let ended = false;
      let group: number | undefined;
      const stop = () => {
        if (group === undefined) {
          return;
        }
        try {
          process.kill(-group, 'SIGKILL');
        } catch {
          // It ended meanwhile
        }
      };
      onTestFinished(() => {
        ended = true;
        stop();
      });
      /** How long --all takes to list `comment`, in ms, or Infinity when it is stopped at `limitMs` or by the end of the test. */
      return ({ title, body }: ReturnType<typeof lines>, limitMs?: number) =>
        new Promise<number>((resolve, reject) => {
          if (ended) {
            reject(new Error('The test has ended: no listing starts after it'));
            return;
          }
          fakeGh({ pages: [[personThread(4, body)]] });
          const start = performance.now();
          const child = spawn(BASH, [SCRIPT, '--all', '606'], {
            detached: true,
            stdio: ['ignore', 'pipe', 'ignore'],
            env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
          });
          group = child.pid;
          let stdout = '';
          child.stdout.on('data', (chunk: Buffer) => {
            stdout += chunk.toString();
          });
          const timer = limitMs === undefined ? undefined : setTimeout(stop, limitMs);
          child.on('error', reject);
          child.on('close', (status) => {
            const elapsed = performance.now() - start;
            clearTimeout(timer);
            group = undefined;
            if (status === null) {
              resolve(Infinity);
            } else if (status === 0 && stdout === `4\tPRRT_4\tspartDev\tsrc/a.ts:12\t-\t${title}\n`) {
              resolve(elapsed);
            } else {
              reject(new Error(`--all exited ${status} and printed ${JSON.stringify(stdout)}`));
            }
          });
        });
    };

    const expectListingRatioUnder = async (limit: number, measured: ReturnType<typeof lines>, baseline: ReturnType<typeof lines>) => {
      const timeListing = listingTimer();
      let lowest = Infinity;
      for (let attempt = 0; attempt < 3 && lowest >= limit; attempt++) {
        const fastest = { measured: Infinity, baseline: Infinity };
        for (let round = 0; round < 3; round++) {
          fastest.baseline = Math.min(fastest.baseline, await timeListing(baseline));
          const time = await timeListing(measured, limit * fastest.baseline);
          fastest.measured = Math.min(fastest.measured, time);
          if (time === Infinity) {
            break;
          }
        }
        lowest = Math.min(lowest, fastest.measured / fastest.baseline);
      }
      expect(lowest).toBeLessThan(limit);
    };

    // 10,000 lines of 'a<!--' are 59,999 characters, within the 65,536 GitHub allows a comment. Each <!-- opens in
    // the paragraph and is never closed, so GitHub shows it as text and the script looks for its --> to the end.

    it('lists 10,000 lines that each open an HTML comment in about the time of 10,000 lines that open none', async () => {
      // 0.93 to 1.36 at loads of 171 to 183 (0.75 to 0.98 s, and 0.55 to 0.88 s). On main before
      // My-Prompt-Manager-kfni, each <!-- looked for its --> to the end of the comment: the lines without one took
      // 4.5 to 8.9 s at loads of 153 to 163, and the lines with one ran past 4 times that at each attempt
      await expectListingRatioUnder(4, lines('a<!--', 10_000), lines('a<!-a', 10_000));
    }, TIME_TEST_LIMIT_MS);

    it('lists 10,000 lines in under 25 times the time of 1,000: a time that grows with the lines, not with their square', async () => {
      // A time that grows with the lines makes 10 at most here, less the more the start of bash and jq, the same on both
      // sides, weighs; a time in their square makes 100. On macOS, 2.4 to 7.7 at loads of 171 to 183 (0.65 to 0.87 s,
      // and 0.10 to 0.28 s, mostly that start). CI runs Ubuntu 26.04, bash 5.3.9 and jq 1.8.1, where that start weighs
      // little: in an ubuntu:26.04 container (arm64, 2 CPUs) the fastest of 5 took 50 to 52 ms for 1,000 lines and 407
      // to 427 ms for 10,000. So the ratio is 8 to 9, under the bound of 10, and noise takes it past that bound: the
      // lowest of each run was 6.7 to 18.7 over 30 runs, at host loads of 36 to 98 in the 20 that logged one, and 4.7
      // to 23.5 over 10 runs with two busy loops on those CPUs. One first attempt reached 26.5; its second gave 17.3. On
      // main before My-Prompt-Manager-kfni, past 25 at each attempt: 1,000 lines took 2.2 to 3.7 s at loads of 153 to 163
      await expectListingRatioUnder(25, lines('a<!--', 10_000), lines('a<!--', 1_000));
    }, TIME_TEST_LIMIT_MS);

    it('lists 1,140 lines of 11 list markers each in about the time of 1,140 lines of text', async () => {
      // 64,979 characters. Each line is read as a list item that may hold a rule, and holds none: 0.10 s, as the text,
      // under jq 1.7.1 and 1.8.1 at loads of 40 to 50. Before review round 1 of My-Prompt-Manager-7ept, the spaces between
      // two markers were split in each way they could be: 122 s under jq 1.8.1, against 0.10 s on main
      const markers = `${'-    '.repeat(11)}x`;
      await expectListingRatioUnder(4, lines(markers, 1_140), lines('x'.repeat(markers.length), 1_140));
    }, TIME_TEST_LIMIT_MS);

    it('titles a line whose 40,000 spaces come before its last character in about the time of one without them', async () => {
      // 60,005 characters: the < opens no tag, so the title keeps the spaces. On main before My-Prompt-Manager-2gzb, the
      // title's trailing whitespace was looked for from each of the spaces to the end of the run: 8.1 s under jq 1.8.1
      // and 4.6 s under jq 1.7.1, against 0.04 s with the fix
      const words = ' a'.repeat(10_000);
      await expectListingRatioUnder(4, lines(`<img${words}${' '.repeat(40_000)}x`, 1), lines(`<img${words}${'b'.repeat(40_000)}x`, 1));
    }, TIME_TEST_LIMIT_MS);

    // 65,527 characters each. A <details x> opens a folded block, which shows nothing; a <details/x> in a paragraph is
    // text to GitHub since My-Prompt-Manager-dyrb, and the title leaves its tags out.
    // <details x>: with a fake gh that cats the page, the fastest of 7 listings in an ubuntu:26.04 container (arm64, 2 CPUs,
    // bash 5.3.9, jq 1.8.1), measured on <details/x>, which opened a folded block then: 0.15 s against 0.015 to 0.018 s for
    // the text, 8.5 to 10 times; the fastest of 2 or 3 on macOS: 0.18 to 0.21 s against 0.025 to 0.035 s, under jq 1.7.1
    // and 1.8.1. On main before My-Prompt-Manager-0oci, jq counted the offset of each tag from the start of the line: 0.61 s
    // in that container, 41 times the text, and 1.9 s on macOS, 54 times.
    // <details/x>: the fastest of 2 on macOS, 0.10 s against 0.02 to 0.03 s for the text. With its tags removed by a regex,
    // which counts those offsets too, 2.0 to 2.1 s, over 60 times.
    // On macOS this test is no proof of either: the fake gh it writes anew before each listing added 0.2 to 0.85 s to a
    // listing of the text, at loads of 10 to 20, so that main came under the bound there, and so did that regex
    it.each([{ tag: '<details x>' }, { tag: '<details/x>' }])(
      'lists a line of 5,957 $tag in under 25 times the time of a line of text as long: a time that grows with its tags, not with their square',
      async ({ tag }) => {
        const tags = tag.repeat(5_957);
        await expectListingRatioUnder(25, { title: '', body: tags }, lines('x'.repeat(tags.length), 1));
      },
      TIME_TEST_LIMIT_MS
    );
  });

  describe('reply', () => {
    const REPLY_LINK = 'https://github.com/o/r/pull/606#discussion_r900';

    it('replies in the thread of the comment, on its pull request, and prints the reply link', () => {
      fakeGh({ comment: { id: 4621007600, pull_request_url: 'https://api.github.com/repos/o/r/pulls/606' }, reply: { html_url: REPLY_LINK } });

      const result = run(['reply', '4621007600', 'Fixed in abc1234.']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(`${REPLY_LINK}\n`);
      const [lookup, post] = calls();
      expect(lookup.slice(0, 2)).toEqual(['api', 'repos/{owner}/{repo}/pulls/comments/4621007600']);
      expect(post.slice(0, 2)).toEqual(['api', 'repos/{owner}/{repo}/pulls/606/comments/4621007600/replies']);
      expect(post).toEqual(expect.arrayContaining(['-f', 'body=Fixed in abc1234.']));
    });

    it('answers in the thread when given the id of a reply, since GitHub takes only the first comment', () => {
      fakeGh({ comment: { id: 901, in_reply_to_id: 4621007600, pull_request_url: 'https://api.github.com/repos/o/r/pulls/606' }, reply: { html_url: REPLY_LINK } });

      const result = run(['reply', '901', 'Done.']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(`${REPLY_LINK}\n`);
      expect(calls()[1][1]).toBe('repos/{owner}/{repo}/pulls/606/comments/4621007600/replies');
    });

    it('reads the body from stdin when it is -, quotes and lines kept', () => {
      fakeGh({ comment: { id: 7, pull_request_url: 'https://api.github.com/repos/o/r/pulls/606' }, reply: { html_url: REPLY_LINK } });
      const body = "Not reproduced: `npm test` passes.\n\nThe field isn't empty there.";

      const result = run(['reply', '7', '-'], body);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(`${REPLY_LINK}\n`);
      expect(calls()[1]).toEqual(expect.arrayContaining([`body=${body}`]));
    });
  });

  describe('resolve', () => {
    it('resolves the thread and prints the link of its first comment', () => {
      const link = 'https://github.com/o/r/pull/606#discussion_r4621007600';
      fakeGh({ resolve: { data: { resolveReviewThread: { thread: { isResolved: true, comments: { nodes: [{ url: link }] } } } } } });

      const result = run(['resolve', 'PRRT_kwDOPU-UM865NM1r']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(`${link}\n`);
      const [args] = calls();
      expect(args.slice(0, 2)).toEqual(['api', 'graphql']);
      expect(args).toEqual(expect.arrayContaining(['thread=PRRT_kwDOPU-UM865NM1r']));
      expect(args.find((arg) => arg.startsWith('query='))).toContain('resolveReviewThread(input: {threadId: $thread})');
    });

    it('fails when GitHub answers that the thread is still unresolved', () => {
      fakeGh({ resolve: { data: { resolveReviewThread: { thread: { isResolved: false, comments: { nodes: [{ url: 'x' }] } } } } } });

      const result = run(['resolve', 'PRRT_1']);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('PRRT_1 is still unresolved');
    });

    it('resolves a thread GitHub returns with no comment and prints its thread id, having no link to print', () => {
      fakeGh({ resolve: { data: { resolveReviewThread: { thread: { isResolved: true, comments: { nodes: [] } } } } } });

      const result = run(['resolve', 'PRRT_8']);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe('PRRT_8\n');
      expect(result.stderr).toBe('');
    });

    it('fails when GitHub answers that a thread with no comment is still unresolved', () => {
      fakeGh({ resolve: { data: { resolveReviewThread: { thread: { isResolved: false, comments: { nodes: [] } } } } } });

      const result = run(['resolve', 'PRRT_8']);

      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('PRRT_8 is still unresolved');
    });
  });

  it.each([
    { refused: 'no argument', args: [] },
    { refused: 'a PR that is not a number', args: ['abc'] },
    { refused: 'two PR numbers', args: ['12', '13'] },
    { refused: '--all without a PR', args: ['--all'] },
    { refused: '--all with a PR that is not a number', args: ['--all', 'abc'] },
    { refused: '--all after the PR number', args: ['12', '--all'] },
    { refused: 'a reply to an id that is not a number', args: ['reply', 'abc', 'body'] },
    { refused: 'a reply to the "-" that --all prints for a thread with no comment', args: ['reply', '-', 'body'] },
    { refused: 'a reply without a body', args: ['reply', '12'] },
    { refused: 'a reply with an empty body', args: ['reply', '12', ''] },
    { refused: 'a resolve without a thread id', args: ['resolve'] },
    { refused: 'a resolve given a comment id', args: ['resolve', '4621007600'] },
  ])('refuses $refused with its usage', ({ args }) => {
    fakeGh({});

    const result = run(args);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Usage:');
    expect(calls()).toEqual([]);
  });

  it('refuses an empty body read from stdin', () => {
    fakeGh({});

    const result = run(['reply', '12', '-'], '');

    expect(result.status).toBe(2);
    expect(calls()).toEqual([]);
  });
});
