// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');

const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8');

/**
 * The files of the checkout at root that are on disk: tracked, or new and not yet added. One that git
 * ignores, such as .claude/settings.local.json or .claude/worktrees/ in the main checkout, is missing
 * from every fresh checkout, CI's included, so it is missing here too.
 */
function repositoryFilesOf(root: string): string[] {
  let listing: string;
  try {
    listing = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim().split('\n')[0];
    throw new Error(`docPaths needs a git checkout: ${stderr || (error as Error).message}`, { cause: error });
  }
  return listing
    .split('\0')
    .filter((file) => file !== '' && existsSync(path.join(root, file)))
    .sort();
}

const REPOSITORY_FILES = repositoryFilesOf(ROOT);
const REPOSITORY_FILE_SET = new Set(REPOSITORY_FILES);
const REPOSITORY_FOLDERS = new Set(
  REPOSITORY_FILES.flatMap((file) => {
    const folders = file.split('/').slice(0, -1);
    return folders.map((_, index) => folders.slice(0, index + 1).join('/'));
  })
);

const withoutSlash = (route: string): string => path.posix.normalize(route).replace(/\/$/, '');

/**
 * A path that names a set of files (My-Prompt-Manager-k221): a glob, whose * stands for any part of one
 * name and ** for any folders (docs/adr/ADR-*.md, .claude/skills/*, src/**), or a brace of alternatives
 * (scripts/check-{deps,audit}.mjs)
 */
const isSet = (route: string): boolean => /[*{]/.test(route);

const BRACE = /\{([^{},]*(?:,[^{},]*)+)\}/;

/** The paths a brace stands for: scripts/check-{deps,audit}.mjs gives scripts/check-deps.mjs and scripts/check-audit.mjs */
function alternativesOf(route: string): string[] {
  const brace = BRACE.exec(route);
  if (brace === null) {
    return [route];
  }
  const before = route.slice(0, brace.index);
  const after = route.slice(brace.index + brace[0].length);
  return brace[1].split(',').flatMap((alternative) => alternativesOf(`${before}${alternative}${after}`));
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/**
 * A glob as a pattern of a whole path: * stands for any part of one name, ** for anything, and ** with
 * its slash for any folders, none included
 */
function globPattern(glob: string): RegExp {
  const parts = glob.split(/(\*\*\/|\*\*|\*)/).map((part) => {
    switch (part) {
      case '**/':
        return '(?:.*/)?';
      case '**':
        return '.*';
      case '*':
        return '[^/]*';
      default:
        return escaped(part);
    }
  });
  return new RegExp(`^${parts.join('')}$`);
}

/**
 * What the repository has that a path with no brace names: the path itself, or the files and the
 * folders, written with their slash, that a glob matches; a glob written with a trailing slash matches
 * folders only
 */
function matchesOf(alternative: string): string[] {
  if (!alternative.includes('*')) {
    const found = REPOSITORY_FILE_SET.has(withoutSlash(alternative)) || REPOSITORY_FOLDERS.has(withoutSlash(alternative));
    return found ? [alternative] : [];
  }
  const pattern = globPattern(withoutSlash(alternative));
  const folders = [...REPOSITORY_FOLDERS].filter((folder) => pattern.test(folder)).map((folder) => `${folder}/`);
  return alternative.endsWith('/') ? folders : [...REPOSITORY_FILES.filter((file) => pattern.test(file)), ...folders];
}

/**
 * A file or a folder the repository has. A brace outside a glob names each of its alternatives, and
 * each must be there (public/icons/icon-{16,32,48,128}.png); in a glob, a brace only widens what the *
 * matches, so the set needs one file or folder in all (the *.{test,spec}.{ts,tsx} of src/**)
 */
function inRepository(file: string): boolean {
  const found = (alternative: string): boolean => matchesOf(alternative).length > 0;
  return file.includes('*') ? alternativesOf(file).some(found) : alternativesOf(file).every(found);
}

const isFolder = (route: string): boolean => REPOSITORY_FOLDERS.has(withoutSlash(route));

/** The files of the repository right in a folder, written with its slash: docs/adr/ gives the ADRs */
const filesIn = (folder: string): string[] =>
  REPOSITORY_FILES.filter((file) => `${path.posix.dirname(file)}/` === folder);

/**
 * The agent docs cite source files by path instead of copying the code (My-Prompt-Manager-uxu.3,
 * xds.4). A path that no longer exists sends an agent nowhere, so every path under a folder of the
 * repository root (src/, docs/, public/, .serena/…) and every file of the root (playwright.config.ts)
 * cited by a routing file, or by a doc a routing file routes to, must exist. A set of files must match:
 * a brace outside a glob, one file or folder for each of its alternatives; a glob, read in code only
 * and braces in it included, one in all. The list of docs is read from the
 * routing files themselves (My-Prompt-Manager-zgcb): a new route is checked with no edit here. The
 * routed docs are the docs/ paths the routing files name, the other .md files they name by a path
 * from the root or, outside the skills, alone at the root (CONTEXT.md), and the files a skill links
 * in its own folder (My-Prompt-Manager-q9p6, ewx9). README.md, which agents are sent to, is checked
 * as well. Paths from the repository root, as the repository has them.
 */

const isMarkdown = (file: string): boolean => /\.md$/i.test(file);

const isSkill = (file: string): boolean => /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(file);

/**
 * The routing files: the two every session reads, the repo skills, and the briefs of the agents
 * (Alan, the developers, the reviewer), which name the docs an agent reads before it starts
 */
const SKILLS = REPOSITORY_FILES.filter(isSkill);
const AGENT_BRIEFS = filesIn('.claude/agents/').filter(isMarkdown);
const ROUTING_FILES = ['AGENTS.md', 'CODING_STANDARDS.md', ...SKILLS, ...AGENT_BRIEFS];

/**
 * A worked example names a Platform that does not exist, in any case (docs/ARCHITECTURE.md's
 * newplatform-strategy.ts and NEWPLATFORM_MANUAL_QA.md, the add-platform skill), and a path with a
 * <placeholder> segment is one the reader creates (the codex-review skill). These are the two ways a doc
 * names a file it tells the reader to create: any other path it cites must exist.
 */
const PLACEHOLDER = /\/(?:yourplatform|your-platform|newplatform|newreactplatform)[-_]|<\w+>/i;

function isPlaceholder(cited: string): boolean {
  return PLACEHOLDER.test(cited);
}

/** The HTML tags the docs write bare, such as the <br> of a table cell: none is a placeholder */
const HTML_TAGS = 'br|p|b|i|em|strong|code|kbd|sub|sup|span|details|summary|img|a|ul|ol|li|hr|small';

/**
 * A <placeholder> in a path, as in codex-repro<id>.spec.ts, ADR-00<n>-title.md or <ticket>-plan.md;
 * not one of the HTML tags, so that docs/TESTING.md<br>docs/COMPONENTS.md names both docs
 */
const SLOT = String.raw`<(?!(?:${HTML_TAGS})>)\w+>`;

/**
 * A brace of alternatives, {16,32} or {deps,audit}, kept in the path as written: one comma at least,
 * and nothing but letters, digits, _, ., / and - in its alternatives
 */
const BRACE_SET = String.raw`\{[\w./-]*(?:,[\w./-]*)+\}`;

/**
 * In code, the * of a glob as well (My-Prompt-Manager-k221). In prose a path ends at its first *, as
 * main's reader did, since emphasis may close there: **read docs/TESTING.md.** cites docs/TESTING.md.
 */
const GLOB_SET = String.raw`\*|${BRACE_SET}`;

/** A pattern for the paths of prose, which hold no *, and one for those of code, which may */
interface PathPattern {
  prose: RegExp;
  code: RegExp;
}

/** What follows a folder of the root in a path, and how the path ends, with the sets that part allows */
const pathBody = (set: string): string => String.raw`(?:[\w./-]|${SLOT}|${set})*(?:[\w/]|${SLOT}|${set})`;

/**
 * A fenced code block: a command or a sample, which a shell runs from the repository root, so the
 * ./CHANGELOG.md of a release snippet is no doc of the skill. Its docs/ routes are still read, by
 * routesOf, and the paths in it are still cited.
 */
const FENCED_CODE = /^[ \t]*(([`~])\2{2,})[^\n]*\n[\s\S]*?^[ \t]*\1\2*[ \t]*$/gm;

/** A code span: a run of backticks, and the same run closing it within the paragraph */
const CODE_SPAN = /(?<!`)(?<ticks>`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\k<ticks>(?!`)/;

/** The code of a doc: its fenced blocks, then its code spans */
const CODE = new RegExp(`${FENCED_CODE.source}|${CODE_SPAN.source}`, 'gm');

/**
 * A path from the repository root: not the end of a folder of another name, such as foo/src/ or
 * $ROOT/src/, nor a path under the home folder: ~/, $HOME/, ${HOME}/ or "$HOME"/. Any other ${…}/ or
 * "$…"/ before it is read as the root, as in chrome-extension://${extensionId}/src/sidepanel.html.
 * Underscores that open emphasis, as in _src/a.ts_, are no name before it; foundIn keeps the path only
 * if the same underscores close it.
 */
const FROM_ROOT = String.raw`(?:(?<![\w$-])|(?<=(?<![\w$-])_{1,3}))(?<![~\w$-]/)(?<!\$\{HOME\}/)(?<!"\$HOME"/)`;

/** How many underscores come in a row right before index in text */
function underscoresBefore(text: string, index: number): number {
  let length = 0;
  while (text[index - length - 1] === '_') {
    length += 1;
  }
  return length;
}

/** How many underscores come in a row from index in text */
function underscoresFrom(text: string, index: number): number {
  let length = 0;
  while (text[index + length] === '_') {
    length += 1;
  }
  return length;
}

/** Whether index falls in one of the ranges, which come in order and do not overlap */
function isWithin(ranges: [number, number][], index: number): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const [start, end] = ranges[middle];
    if (index < start) {
      high = middle - 1;
    } else if (index >= end) {
      low = middle + 1;
    } else {
      return true;
    }
  }
  return false;
}

/**
 * What a pattern finds in a doc, as written, in text order: in its prose, paths that hold no *, and in
 * its code, paths that may. No path runs from one into the other, since neither a backtick nor a line
 * break is part of a path. In prose, a path in underscores (_src/a.ts_) is read without the ones that
 * close it, as many as open it, and without a . or - before them, as at the end of a sentence; a path
 * after underscores that close nothing, as in _docs/notes.md, is the end of another name and is not
 * read. In code, an underscore is part of a name, so a path right after one is not read either.
 */
function foundIn(markdown: string, pattern: PathPattern): string[] {
  const code = [...markdown.matchAll(CODE)].map((block): [number, number] => [block.index, block.index + block[0].length]);
  const inProse = [...markdown.matchAll(pattern.prose)].filter((match) => !isWithin(code, match.index));
  const inCode = [...markdown.matchAll(pattern.code)].filter((match) => isWithin(code, match.index));
  return [...inProse, ...inCode]
    .sort((first, second) => first.index - second.index)
    .flatMap((match) => {
      const found = match[0];
      if (markdown[match.index - 1] !== '_') {
        return [found];
      }
      if (isWithin(code, match.index)) {
        return [];
      }
      const inside = underscoresBefore(found, found.length);
      const closing = inside > 0 ? inside : underscoresFrom(markdown, match.index + found.length);
      return closing === underscoresBefore(markdown, match.index) ? [found.slice(0, found.length - inside).replace(/[.-]+$/, '')] : [];
    });
}

/**
 * docs/TESTING.md, docs/adr/ (a folder: every .md in it), ../../../docs/RELEASE_WORKFLOW.md (a link
 * from a skill, the repository's docs/ all the same), docs/plans/<ticket>-plan.md (kept whole, a
 * placeholder), docs/adr/ADR-*.md and docs/{TESTING,COMPONENTS}.md (kept whole, a set of docs); not
 * docs/ alone, which names the folder and no doc, nor a set whose first * comes right after docs/
 * (docs/*.md, docs/**), which spans the whole folder as docs/ alone does, archived docs included, nor
 * a folder of another name that ends in docs, such as tests/e2e/docs/
 */
const routePattern = (set: string): RegExp => new RegExp(String.raw`${FROM_ROOT}docs/(?!\*)${pathBody(set)}`, 'g');

const ROUTE: PathPattern = { prose: routePattern(BRACE_SET), code: routePattern(GLOB_SET) };

function routesOf(markdown: string): string[] {
  return [...new Set(foundIn(markdown, ROUTE))].filter((route) => route !== 'docs/' && !isPlaceholder(route));
}

/** The folder a route names, with its trailing slash, whether or not the route was written with it */
function folderOf(route: string): string | undefined {
  if (route.endsWith('/')) {
    return route;
  }
  return path.extname(route) === '' && isFolder(route) ? `${route}/` : undefined;
}

/**
 * The docs a route names: the .md files the repository has in a folder, or the .md file itself,
 * NOTES.MD included. A folder the repository does not have, and a route with no extension that names
 * no folder, stay, so that their "exists" case fails; a route to another kind of file, such as an
 * image, names no doc. A set names each .md file it matches and the docs of each folder it matches,
 * and stays as written when one of its alternatives matches nothing.
 */
function docsOf(route: string): string[] {
  if (isSet(route)) {
    if (!inRepository(route)) {
      return [route];
    }
    const matches = alternativesOf(route).flatMap(matchesOf);
    return [...new Set(matches.flatMap((match) => (isFolder(match) ? docsOf(match) : [match].filter(isMarkdown))))];
  }
  const folder = folderOf(route);
  if (folder !== undefined) {
    return isFolder(folder) ? filesIn(folder).filter(isMarkdown) : [folder];
  }
  return isMarkdown(route) || path.extname(route) === '' ? [route] : [];
}

/** One name in a path: agent-brief, agent.brief, <ticket>-plan */
const NAME = String.raw`(?:[\w-]|${SLOT})+(?:\.(?:[\w-]|${SLOT})+)*`;

/**
 * Where a name starts: not inside another name or path, not after a $ (the $CLAUDE_CONFIG_DIR of
 * $CLAUDE_CONFIG_DIR/notes.md is no folder), and not after a <placeholder>; an HTML tag ends what
 * comes before it, so <br>GONE.md names GONE.md
 */
const NAME_START = String.raw`(?<![\w./<$-])(?<!${SLOT})`;

/**
 * A .md file a doc names, as written: CONTEXT.md, ./GLOSSARY.md, NOTES.MD, notes/agent.brief.md,
 * tests/e2e/README.md, .github/PULL_REQUEST_TEMPLATE.md, <ticket>-plan.md (kept whole, so that
 * isPlaceholder sees it). Not the end of ../../../docs/RELEASE_WORKFLOW.md, ~/notes.md,
 * $CLAUDE_CONFIG_DIR/notes.md nor docs/plans/<ticket>-plan.md, which start elsewhere.
 */
const DOC_LINK = new RegExp(String.raw`${NAME_START}(?:\./)?(?:\.?${NAME}/)*${NAME}\.md(?![\w/-]|\.[\w<])`, 'gi');

/**
 * A link to a folder: ./references/ anywhere, a sentence's last word included, and [the notes](notes/)
 * as a link's target
 */
const FOLDER_LINK = new RegExp(String.raw`${NAME_START}\./(?:${NAME}/)+(?![\w<>-]|\.[\w<])|(?<=\]\()(?:\./)?(?:\.?${NAME}/)+(?=\))`, 'g');

/** What a doc names outside its fenced code blocks, as written; a placeholder is skipped */
function linksOf(markdown: string, link: RegExp): string[] {
  const prose = markdown.replace(FENCED_CODE, '');
  return [...new Set(prose.match(link) ?? [])].filter((found) => !isPlaceholder(found));
}

/** SKILL.md, the name of every skill's own file, which names no doc of its own */
const isSkillFile = (link: string): boolean => /^skill\.md$/i.test(path.posix.normalize(link));

/**
 * The .md files a routing file other than a skill names, all from the repository root: CONTEXT.md
 * and ./CONTEXT.md alike, tests/e2e/README.md, .github/workflows/README.md (My-Prompt-Manager-q9p6,
 * ewx9). Every one is a required doc, so a name alone that is not at the root fails; a bare SKILL.md
 * is no name of a doc.
 */
function rootDocsOf(markdown: string): string[] {
  const docs = linksOf(markdown, DOC_LINK).filter((doc) => !isSkillFile(doc));
  return [...new Set(docs.map((doc) => path.posix.normalize(doc)))];
}

/** The .md files and the folders a skill links, as written; not SKILL.md, the skill itself */
function skillLinksOf(markdown: string): string[] {
  return [...new Set([...linksOf(markdown, DOC_LINK), ...linksOf(markdown, FOLDER_LINK)])].filter(
    (link) => !isSkillFile(link)
  );
}

/**
 * A link written with ./ is always the skill's own, and one that starts with a dot folder
 * (.github/…) never is. Any other is the skill's own unless the whole path exists at the root and not
 * in the skill's folder, so a reference file that is gone stays the skill's and its "exists" case fails.
 */
function isSkillsOwn(skillFolder: string, link: string): boolean {
  if (link.startsWith('./')) {
    return true;
  }
  if (link.startsWith('.')) {
    return false;
  }
  return inRepository(path.posix.join(skillFolder, link)) || !inRepository(link);
}

/**
 * The docs a skill links (My-Prompt-Manager-q9p6, ewx9), from the repository root: its own files
 * (agent-brief.md, ./references/, each .md of a folder), and a path from the root that names a
 * folder (tests/e2e/README.md). A name alone that only the root has, README.md or CHANGELOG.md, is a
 * file of the repository the skill edits or names, not a doc it routes to.
 */
function skillDocsOf(skillFolder: string, markdown: string): string[] {
  const docs = skillLinksOf(markdown).flatMap((link) => {
    if (isSkillsOwn(skillFolder, link)) {
      return docsOf(path.posix.join(skillFolder, link));
    }
    return link.includes('/') ? docsOf(path.posix.normalize(link)) : [];
  });
  return [...new Set(docs)];
}

/**
 * A skill's link without ./ to a file or a folder that both the skill's folder and the repository
 * root have, README.md beside the root's: read as the skill's own, it would become a path from the
 * root once the skill's copy is deleted, and the deletion would go unseen. The skill writes
 * ./README.md for its own (the Codex P2 on PR #672).
 */
function ambiguousLinksOf(skillFolder: string, markdown: string): string[] {
  return skillLinksOf(markdown).filter(
    (link) => !link.startsWith('.') && inRepository(path.posix.join(skillFolder, link)) && inRepository(link)
  );
}

/**
 * The docs a routing file routes to: its docs/ routes, a folder by the .md files in it, and the .md
 * files it names, read from the root as AGENTS.md's are or, in a skill, as the skill's links
 */
function docsRoutedBy(file: string, markdown = read(file)): string[] {
  const named = isSkill(file) ? skillDocsOf(path.posix.dirname(file), markdown) : rootDocsOf(markdown);
  return [...new Set([...routesOf(markdown).flatMap(docsOf), ...named])];
}

const ROUTES = ROUTING_FILES.flatMap((file) => routesOf(read(file)));
const ROUTED_DOCS = [...new Set(ROUTING_FILES.flatMap((file) => docsRoutedBy(file)))].sort();

/**
 * CODING_STANDARDS.md and the docs it routes to by name each cite at least one path, so a regex that
 * stopped matching cannot pass the check below unseen. The docs of a routed folder (the ADRs, even
 * one also named alone) or of a set (docs/adr/ADR-*.md), and those only AGENTS.md, a skill or an
 * agent's brief routes to, may cite none.
 */
const STANDARDS_ROUTES = routesOf(read('CODING_STANDARDS.md'));
const ROUTED_FOLDERS = ROUTES.map(folderOf).filter((folder) => folder !== undefined);
const CITING_DOCS = [
  'CODING_STANDARDS.md',
  ...STANDARDS_ROUTES.filter(
    (route) => isMarkdown(route) && !isSet(route) && !ROUTED_FOLDERS.some((folder) => route.startsWith(folder))
  )
];

/**
 * The docs whose paths are checked: the routing files, the docs they route to, and README.md whatever
 * names it, since CODING_STANDARDS.md and the release and add-platform skills send agents to it. Like
 * any routed doc, the files README.md names are not followed.
 */
const docsToCheck = (routedDocs: string[]): string[] => [...new Set([...ROUTING_FILES, 'README.md', ...routedDocs])];

const DOCS = docsToCheck(ROUTED_DOCS);

/**
 * The folders at the repository root, under which a doc cites a path (My-Prompt-Manager-elty). Written
 * out rather than read from git, so that a path under a folder deleted or renamed whole (.serena/) still
 * fails; a case checks that it names every folder the root has. A folder of the root that git ignores
 * (dist/, test-results/, node_modules/) holds what a build or a run writes, which a fresh checkout
 * does not have, so its paths are not checked.
 */
const ROOT_FOLDERS = ['.agents', '.beads', '.claude', '.github', '.husky', '.kiro', '.serena', 'biome-plugins', 'docs', 'public', 'scripts', 'src', 'store-assets', 'tests'];

/**
 * The files at the repository root, which a doc cites by their name alone (My-Prompt-Manager-lhnj):
 * `playwright.config.ts`, [the license](LICENSE), ./package.json. Written out as ROOT_FOLDERS is, and
 * for the same reason: a file renamed or deleted keeps its old name here, so that a doc that still
 * cites it fails; a case checks that the list names every file the root has. Only these names are
 * read, letter for letter, so a word of prose with a dot (e.g., v1.9.0, Node.js) is never a file of
 * the root, and a file of the root that git ignores (.env) is not checked.
 */
const ROOT_FILES = ['.gitattributes', '.gitignore', '.npmrc', '.nvmrc', 'AGENTS.md', 'CHANGELOG.md', 'CLAUDE.md', 'CODING_STANDARDS.md', 'CONTEXT.md', 'LICENSE', 'README.md', 'biome.json', 'chrome-web-store-listing.md', 'manifest.json', 'package-extension.cjs', 'package-lock.json', 'package.json', 'playwright.config.ts', 'postcss.config.js', 'privacy-policy-short.md', 'privacy-policy.md', 'renovate.json', 'tailwind.config.js', 'tsconfig.json', 'tsconfig.node.json', 'vite.config.ts', 'vitest.config.ts'];

/**
 * src/services/storage.ts, ../tests/e2e/pages/ (a link from docs/), src/hooks/useNow.ts:10 (the line
 * is dropped), .claude/skills/design-system/SKILL.md, .github/workflows/release.yml,
 * scripts/pr-review.sh of `scripts/pr-review.sh reply` (a command: its arguments are dropped),
 * ../store-assets/README.md, public/fonts/, biome-plugins/ (a folder of the root, alone),
 * docs/PR_COVERAGE_REPORTING.md,
 * src/sidepanel.html of chrome-extension://${extensionId}/src/sidepanel.html,
 * tests/e2e/codex-repro-<id>.spec.ts (a <placeholder> segment is kept, so that isPlaceholder sees
 * it), scripts/check-{deps,audit}.mjs and, in code, .github/workflows/*.yml (a set, kept whole); and a
 * file of rootFiles by its name alone, bare or after ./ or ../ (playwright.config.ts, ./package.json,
 * ../tailwind.config.js), but not the end of another name or path (e2e.tsconfig.json,
 * tests/e2e/README.md, LICENSE-MIT); the underscores that may follow it close an emphasis, which
 * foundIn checks. Not a folder of another name that ends in src or scripts, such as foo/src/ or the
 * .claude/skills/dev-workflow/scripts/ of a skill, cited whole from .claude/, nor the .claude/ of ~/,
 * $HOME/, ${HOME}/ or "$HOME"/, which is not the repository's. Every one is from the repository root,
 * in a skill too: its scripts/launch.sh, ./scripts/launch.sh or ./scripts/notes/ is the root's
 * scripts/, so a skill names a file or a folder of its own scripts/ folder, a .md included, by its
 * whole path (My-Prompt-Manager-y5gg, 2lby).
 */
function citedPathPattern(rootFiles: string[]): PathPattern {
  const folders = ROOT_FOLDERS.map(escaped).join('|');
  const rootFile = String.raw`(?<!\.)(?:${rootFiles.map(escaped).join('|')})(?=_*(?![\w/-]|\.[\w<]))`;
  const pattern = (set: string): RegExp => {
    const underFolder = String.raw`(?:${folders})/(?:${pathBody(set)})?`;
    return new RegExp(String.raw`${FROM_ROOT}(?:${rootFiles.length > 0 ? `${underFolder}|${rootFile}` : underFolder})`, 'g');
  };
  return { prose: pattern(BRACE_SET), code: pattern(GLOB_SET) };
}

const CITED_PATH = citedPathPattern(ROOT_FILES);

/** The paths under a folder of the root alone, for a case that names no file of the root */
const FOLDER_PATHS = citedPathPattern([]);

function citedPaths(markdown: string, citedPath = CITED_PATH): string[] {
  return [...new Set(foundIn(markdown, citedPath))];
}

/** The paths a doc cites that the repository does not have, from the root; a placeholder is skipped */
function missingPathsOf(markdown: string, citedPath = CITED_PATH): string[] {
  return citedPaths(markdown, citedPath).filter((file) => !isPlaceholder(file) && !inRepository(file));
}

describe('Paths cited by the agent docs', () => {
  it('finds the docs a routing file routes to', () => {
    const doc = 'Read `docs/TESTING.md`, the ADRs in docs/adr/, [the rules](../../../docs/RELEASE_WORKFLOW.md), then write docs/plans/<ticket>-plan.md. Grep `docs/`, not tests/e2e/docs/notes.md.';

    expect(routesOf(doc)).toEqual(['docs/TESTING.md', 'docs/adr/', 'docs/RELEASE_WORKFLOW.md']);
    expect(docsOf('docs/adr/')).toContain('docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md');
    expect(docsOf('docs/NOTES.MD')).toEqual(['docs/NOTES.MD']);
    expect(docsOf('docs/images/flow.png')).toEqual([]);
  });

  it('reads a folder route written without its slash as the folder, and keeps a route that names nothing', () => {
    expect(folderOf('docs/adr')).toBe('docs/adr/');
    expect(docsOf('docs/adr')).toEqual(docsOf('docs/adr/'));
    expect(docsOf('docs/no-such-folder')).toEqual(['docs/no-such-folder']);
    expect(existsSync(path.join(ROOT, 'docs/no-such-folder'))).toBe(false);
  });

  it("checks the agents' briefs, and reads a brief's folder route by its docs and its name alone at the root, as AGENTS.md's, not as a skill's", () => {
    const text = 'Read `docs/adr/` first, then docs/adr and CONTEXT.md.';

    expect(AGENT_BRIEFS).toContain('.claude/agents/reviewer.md');
    expect(ROUTING_FILES).toEqual(expect.arrayContaining(AGENT_BRIEFS));
    expect(docsRoutedBy('.claude/agents/dev-infra.md', text)).toEqual([...docsOf('docs/adr/'), 'CONTEXT.md']);
    expect(docsRoutedBy('.claude/skills/release/SKILL.md', text)).toEqual(docsOf('docs/adr/'));
    expect(DOCS).toEqual(expect.arrayContaining(AGENT_BRIEFS));
  });

  it('checks README.md even when no routing file routes to it', () => {
    expect(docsToCheck([])).toContain('README.md');
    expect(DOCS).toContain('README.md');
  });

  it('finds the docs a routing file names from the root, and those a skill links', () => {
    const brief = 'Read `CODING_STANDARDS.md`, CONTEXT.md, [the terms](./GLOSSARY.md), `.claude/skills/design-system/SKILL.md`, .github/workflows/README.md and tests/e2e/README.md, then docs/TESTING.md.';
    const skill = 'Append `agent-brief.md`, [the rules](./notes/rules.md), `gone.md`, [the usage](references/USAGE.md) and [the notes](./README.md); see README.md, docs/TESTING.md, tests/e2e/README.md, `.claude/skills/x/brief.md`, [the flow](../../../docs/RELEASE_WORKFLOW.md) and SKILL.md.';

    expect(rootDocsOf(brief)).toEqual([
      'CODING_STANDARDS.md',
      'CONTEXT.md',
      'GLOSSARY.md',
      '.claude/skills/design-system/SKILL.md',
      '.github/workflows/README.md',
      'tests/e2e/README.md',
      'docs/TESTING.md'
    ]);
    expect(skillDocsOf('.claude/skills/parallel-claude', skill)).toEqual([
      '.claude/skills/parallel-claude/agent-brief.md',
      '.claude/skills/parallel-claude/notes/rules.md',
      '.claude/skills/parallel-claude/gone.md',
      '.claude/skills/parallel-claude/references/USAGE.md',
      '.claude/skills/parallel-claude/README.md',
      'docs/TESTING.md',
      'tests/e2e/README.md',
      '.claude/skills/x/brief.md'
    ]);
    expect(citedPaths(skill, FOLDER_PATHS)).toEqual(['docs/TESTING.md', 'tests/e2e/README.md', '.claude/skills/x/brief.md', 'docs/RELEASE_WORKFLOW.md']);
    expect(skillDocsOf('tests/e2e', 'see README.md')).toEqual(['tests/e2e/README.md']);
    expect(ROUTED_DOCS).toEqual(
      expect.arrayContaining([
        'CONTEXT.md',
        '.claude/skills/parallel-claude/agent-brief.md',
        '.claude/agents/alan.md',
        '.github/PULL_REQUEST_TEMPLATE.md',
        'tests/e2e/README.md'
      ])
    );
  });

  it('reads no bare SKILL.md as a doc at the root', () => {
    expect(rootDocsOf('Each skill keeps its steps in SKILL.md, ./SKILL.md or skill.md; read CONTEXT.md.')).toEqual(['CONTEXT.md']);
  });

  it('reads a name with an inner dot or an uppercase extension, and a link to a folder', () => {
    const skill = 'Read [the brief](notes/agent.brief.md), NOTES.MD, the files in ./references/ and [the notes](notes/), and run [the scripts](./scripts/).';

    expect(rootDocsOf('Read agent.brief.md and NOTES.MD.')).toEqual(['agent.brief.md', 'NOTES.MD']);
    expect(skillDocsOf('.claude/skills/parallel-claude', skill)).toEqual([
      '.claude/skills/parallel-claude/notes/agent.brief.md',
      '.claude/skills/parallel-claude/NOTES.MD',
      '.claude/skills/parallel-claude/references/',
      '.claude/skills/parallel-claude/notes/'
    ]);
    expect(skillDocsOf('.claude/skills', '[the skill](./parallel-claude/)')).toContain('.claude/skills/parallel-claude/agent-brief.md');
  });

  it('reads a link to a folder that ends a sentence', () => {
    expect(skillDocsOf('.claude/skills/parallel-claude', 'The templates are in ./references/. Then ./notes/, done.')).toEqual([
      '.claude/skills/parallel-claude/references/',
      '.claude/skills/parallel-claude/notes/'
    ]);
  });

  it('reads only the docs/ routes of a fenced code block, skips a placeholder, and still cites the paths of the block', () => {
    const skill = ['Write docs/plans/<ticket>-plan.md and <ticket>-notes.md.', '```bash', 'cat ./CHANGELOG.md docs/TESTING.md src/x.ts > notes.md', 'bash scripts/x.sh', '````', '  ~~~', '  less ./TODO.md', '  ~~~'].join('\n');

    expect(skillDocsOf('.claude/skills/release', skill)).toEqual([]);
    expect(rootDocsOf(skill)).toEqual([]);
    expect(routesOf(skill)).toEqual(['docs/TESTING.md']);
    expect(citedPaths(skill, FOLDER_PATHS)).toEqual(['docs/plans/<ticket>-plan.md', 'docs/TESTING.md', 'src/x.ts', 'scripts/x.sh']);
    expect(missingPathsOf(skill, FOLDER_PATHS)).toEqual(['src/x.ts', 'scripts/x.sh']);
  });

  it('tells an HTML tag from a placeholder by its name, wherever it is glued', () => {
    const slots = 'Write tests/e2e/codex-repro-<id>.spec.ts, tests/e2e/codex-repro<id>.spec.ts and docs/adr/ADR-00<n>-title.md, in docs/plans/<ticket>-plan.md.';

    expect(routesOf('| docs/TESTING.md<br>docs/COMPONENTS.md |')).toEqual(['docs/TESTING.md', 'docs/COMPONENTS.md']);
    expect(citedPaths('src/a.ts<br>src/b.ts<sup>1</sup>')).toEqual(['src/a.ts', 'src/b.ts']);
    expect(citedPaths('scripts/a.sh<br>scripts/b.mjs<kbd>, scripts/<name>.mjs')).toEqual(['scripts/a.sh', 'scripts/b.mjs', 'scripts/<name>.mjs']);
    expect(isPlaceholder('scripts/<name>.mjs')).toBe(true);
    expect(rootDocsOf('See docs/TESTING.md<br>GONE.md, | x <br>NOTES.md |, README.md<br> and <ticket>-plan.md.')).toEqual([
      'docs/TESTING.md',
      'GONE.md',
      'NOTES.md',
      'README.md'
    ]);
    expect(routesOf(slots)).toEqual([]);
    expect(rootDocsOf(slots)).toEqual([]);
    expect(citedPaths(slots)).toEqual([
      'tests/e2e/codex-repro-<id>.spec.ts',
      'tests/e2e/codex-repro<id>.spec.ts',
      'docs/adr/ADR-00<n>-title.md',
      'docs/plans/<ticket>-plan.md'
    ]);
    expect(citedPaths(slots).every(isPlaceholder)).toBe(true);
  });

  it("finds a skill's link without ./ that both its folder and the root have", () => {
    expect(ambiguousLinksOf('tests/e2e', 'See README.md, then ./README.md and utils/.')).toEqual(['README.md']);
    expect(ambiguousLinksOf('.claude/skills/parallel-claude', 'Run [the scripts](scripts/), [these](./scripts/) and agent-brief.md.')).toEqual(['scripts/']);
  });

  it('finds the paths a doc cites', () => {
    const doc = 'See `src/services/storage.ts`, [the pages](../tests/e2e/pages/), src/hooks/useNow.ts:10, `.claude/skills/design-system/SKILL.md`, .github/workflows/release.yml, `scripts/pr-review.sh reply` and scripts/__tests__/; not vendor/.github/x.yml nor vendor/scripts/x.sh.';

    expect(citedPaths(doc)).toEqual([
      'src/services/storage.ts',
      'tests/e2e/pages/',
      'src/hooks/useNow.ts',
      '.claude/skills/design-system/SKILL.md',
      '.github/workflows/release.yml',
      'scripts/pr-review.sh',
      'scripts/__tests__/'
    ]);
  });

  it("reads a scripts/ path from the root, a skill's too, and names each one the repository does not have", () => {
    const skill = 'Run `scripts/pr-review.sh reply`, then scripts/launch-claims.sh and ./scripts/launch.sh; the claims are in .claude/skills/parallel-claude/scripts/launch-claims.sh, the tests in scripts/__tests__/, and scripts/gone.mjs is gone.';

    expect(citedPaths(skill)).toEqual([
      'scripts/pr-review.sh',
      'scripts/launch-claims.sh',
      'scripts/launch.sh',
      '.claude/skills/parallel-claude/scripts/launch-claims.sh',
      'scripts/__tests__/',
      'scripts/gone.mjs'
    ]);
    expect(missingPathsOf(skill)).toEqual(['scripts/launch-claims.sh', 'scripts/launch.sh', 'scripts/gone.mjs']);
  });

  it("reads a skill's ./scripts/ .md or folder from the root too, so a skill names those of its own scripts/ folder by their whole path", () => {
    const folder = '.claude/skills/parallel-claude';
    const relative = 'See [the usage](./scripts/USAGE.md) and the notes in ./scripts/notes/.';
    const whole = `See [the usage](${folder}/scripts/USAGE.md), the notes in ${folder}/scripts/notes/ and ${folder}/scripts/launch.sh.`;

    expect(skillDocsOf(folder, relative)).toEqual([`${folder}/scripts/USAGE.md`, `${folder}/scripts/notes/`]);
    expect(missingPathsOf(relative)).toEqual(['scripts/USAGE.md', 'scripts/notes/']);
    expect(skillDocsOf(folder, whole)).toEqual([`${folder}/scripts/USAGE.md`]);
    expect(citedPaths(whole)).toEqual([`${folder}/scripts/USAGE.md`, `${folder}/scripts/notes/`, `${folder}/scripts/launch.sh`]);
    expect(missingPathsOf(whole)).toEqual([`${folder}/scripts/USAGE.md`, `${folder}/scripts/notes/`]);
  });

  it('reads a path under any folder of the root, and names each one the repository does not have', () => {
    const doc = 'Images in `store-assets/<version>/`: [the steps](../store-assets/README.md). The zip holds public/icons/icon-16.png; the font is in public/fonts/; see `.serena/memories/code_style_conventions.md`, the plugin in biome-plugins/ and docs/PR_COVERAGE_REPORTING.md; public/gone.png, .serena/gone.md and docs/images/gone.png are gone.';

    expect(citedPaths(doc)).toEqual([
      'store-assets/<version>/',
      'store-assets/README.md',
      'public/icons/icon-16.png',
      'public/fonts/',
      '.serena/memories/code_style_conventions.md',
      'biome-plugins/',
      'docs/PR_COVERAGE_REPORTING.md',
      'public/gone.png',
      '.serena/gone.md',
      'docs/images/gone.png'
    ]);
    expect(missingPathsOf(doc)).toEqual(['public/gone.png', '.serena/gone.md', 'docs/images/gone.png']);
  });

  it('reads a file of the root by its name alone, and no word of prose with a dot', () => {
    const rootFiles = citedPathPattern(['playwright.config.ts', 'privacy-policy.md', 'LICENSE', 'tailwind.config.js', 'package.json', 'tsconfig.json', 'tsconfig.node.json', 'README.md']);
    const doc = 'The config is `playwright.config.ts`, the [policy](privacy-policy.md#permissions), [the license](LICENSE), [the focus classes](../tailwind.config.js), `./package.json`, tsconfig.node.json:3 and tests/e2e/README.md; not e.g. v1.9.0 of Node.js, .env, ~/package.json, $HOME/.npmrc, e2e.tsconfig.json, LICENSE-MIT, README.md.bak nor privacy-policy-long.md.';

    expect(citedPaths(doc, rootFiles)).toEqual([
      'playwright.config.ts',
      'privacy-policy.md',
      'LICENSE',
      'tailwind.config.js',
      'package.json',
      'tsconfig.node.json',
      'tests/e2e/README.md'
    ]);
    expect(citedPaths(doc, FOLDER_PATHS)).toEqual(['tests/e2e/README.md']);
  });

  it('names a file of the root that the list has and the repository does not, as after a rename', () => {
    const doc = 'The config is `gone.config.ts`.';

    expect(missingPathsOf(doc)).toEqual([]);
    expect(missingPathsOf(doc, citedPathPattern([...ROOT_FILES, 'gone.config.ts']))).toEqual(['gone.config.ts']);
  });

  it('lists every file the repository has at its root', () => {
    const rootFiles = REPOSITORY_FILES.filter((file) => !file.includes('/'));

    expect(rootFiles.filter((file) => !ROOT_FILES.includes(file))).toEqual([]);
  });

  it('reads a glob or a brace path as written, and names it when one of its alternatives matches nothing', () => {
    const doc = 'The icons are `public/icons/icon-*.png`, or public/icons/icon-{16,32,48,128}.png; the ADRs `docs/adr/ADR-*.md`, the skills `.claude/skills/*/SKILL.md`, the tests `src/**/*.test.ts`, the folders `.claude/*/` and scripts/check-deps.{mjs,d.mts}; not `public/icons/logo-*.png` nor scripts/check-{deps,audit}.mjs.';

    expect(citedPaths(doc)).toEqual([
      'public/icons/icon-*.png',
      'public/icons/icon-{16,32,48,128}.png',
      'docs/adr/ADR-*.md',
      '.claude/skills/*/SKILL.md',
      'src/**/*.test.ts',
      '.claude/*/',
      'scripts/check-deps.{mjs,d.mts}',
      'public/icons/logo-*.png',
      'scripts/check-{deps,audit}.mjs'
    ]);
    expect(missingPathsOf(doc)).toEqual(['public/icons/logo-*.png', 'scripts/check-{deps,audit}.mjs']);
  });

  it('follows a glob or a brace route to the docs it matches, and keeps one that matches none as written', () => {
    expect(routesOf('Read `docs/adr/ADR-*.md`, docs/{TESTING,COMPONENTS}.md and `docs/adr/GONE-*.md`.')).toEqual([
      'docs/adr/ADR-*.md',
      'docs/{TESTING,COMPONENTS}.md',
      'docs/adr/GONE-*.md'
    ]);
    expect(docsOf('docs/adr/ADR-*.md')).toContain('docs/adr/ADR-001-store-and-deliver-prompts-verbatim.md');
    expect(docsOf('docs/adr/ADR-*.md').every((doc) => doc.startsWith('docs/adr/ADR-'))).toBe(true);
    expect(docsOf('docs/{TESTING,COMPONENTS}.md')).toEqual(['docs/TESTING.md', 'docs/COMPONENTS.md']);
    expect(docsOf('docs/ad*/')).toEqual(docsOf('docs/adr/'));
    expect(docsOf('.husky/*')).toEqual([]);
    expect(docsOf('docs/adr/GONE-*.md')).toEqual(['docs/adr/GONE-*.md']);
    expect(inRepository('docs/adr/GONE-*.md')).toBe(false);
  });

  it('routes no doc by a set whose first * comes right after docs/, as docs/ alone routes none, and still checks it', () => {
    const skill = ['Grep `docs/*.md`, `docs/*/` and `docs/**` by hand, then read `docs/adr/ADR-*.md`.', '```bash', 'rg -n "Prompt" docs/**/*.md', '```'].join('\n');

    expect(routesOf(skill)).toEqual(['docs/adr/ADR-*.md']);
    expect(docsRoutedBy('.claude/skills/triage-beads/SKILL.md', skill)).toEqual(docsOf('docs/adr/ADR-*.md'));
    expect(citedPaths(skill, FOLDER_PATHS)).toEqual(['docs/*.md', 'docs/*/', 'docs/**', 'docs/adr/ADR-*.md', 'docs/**/*.md']);
    expect(missingPathsOf(skill, FOLDER_PATHS)).toEqual([]);
  });

  it('reads the * of a glob in a code span or a fenced block only, and ends a path of prose at its first *', () => {
    const doc = ['Run `src/**/*.test.ts` and ``docs/adr/ADR-*.md``, then src/**/*.test.ts, **docs/**, *src/* and **docs/adr/**.', '```bash', 'rg -n "Prompt" docs/adr/*.md', '```'].join('\n');

    expect(citedPaths(doc, FOLDER_PATHS)).toEqual(['src/**/*.test.ts', 'docs/adr/ADR-*.md', 'src/', 'docs/', 'docs/adr/', 'docs/adr/*.md']);
    expect(routesOf(doc)).toEqual(['docs/adr/ADR-*.md', 'docs/adr/', 'docs/adr/*.md']);
    expect(routesOf('**Before you write a test, read docs/TESTING.md.**')).toEqual(['docs/TESTING.md']);
  });

  it('reads a path of prose in underscores without the ones that close it, and none after underscores that close nothing or in code', () => {
    const doc = 'Then _scripts/gone.sh_, __tests/gone.ts__, **_src/gone.ts_** and _docs/GONE.md_; my_src/x.ts, _docs/notes.md and `_src/x.ts_` name other files.';
    const rootFiles = citedPathPattern(['package.json', 'LICENSE', 'README.md']);

    expect(citedPaths(doc, FOLDER_PATHS)).toEqual(['scripts/gone.sh', 'tests/gone.ts', 'src/gone.ts', 'docs/GONE.md']);
    expect(routesOf(doc)).toEqual(['docs/GONE.md']);
    expect(missingPathsOf('Read _src/content/index.ts._ and __docs/TESTING.md.__', FOLDER_PATHS)).toEqual([]);
    expect(routesOf('Read _src/content/index.ts._ and __docs/TESTING.md.__')).toEqual(['docs/TESTING.md']);
    expect(citedPaths('See **package.json**, *LICENSE* and _README.md_; not _README.md nor my_LICENSE.', rootFiles)).toEqual(['package.json', 'LICENSE', 'README.md']);
  });

  it.each<{ line: string; missing: string[] }>([
    { line: '**Before you write a test, read docs/TESTING.md.**', missing: [] },
    { line: '_**src/components/PromptEditor.tsx**_', missing: [] },
    { line: '*read src/content/index.ts.*', missing: [] },
    { line: '**src/content/index.ts.**', missing: [] },
    { line: '__*src/content/index.ts*__', missing: [] },
    { line: '**Validate forms as src/components/PromptEditor.ts**', missing: ['src/components/PromptEditor.ts'] },
    { line: '*edit src/components/PromptEditor.ts*', missing: ['src/components/PromptEditor.ts'] },
    { line: '*src/components/PromptEditor.ts**', missing: ['src/components/PromptEditor.ts'] },
    { line: 'src/components/PromptEditor.ts*', missing: ['src/components/PromptEditor.ts'] },
    { line: '**src/content/index.ts and src/components/PromptEditor.ts**', missing: ['src/components/PromptEditor.ts'] }
  ])('ends a path of prose at its first *, where emphasis may close: $line', ({ line, missing }) => {
    expect(missingPathsOf(line, FOLDER_PATHS)).toEqual(missing);
  });

  it('needs each alternative of a brace outside a glob, and one file in all for a brace inside a glob', () => {
    const doc = 'Vitest runs `src/**/*.{test,spec}.{ts,tsx}`, Biome `src/**/*.{ts,tsx,js,jsx}` and Playwright `tests/e2e/**/*.{spec,test}.ts`; the icons are public/icons/icon-{16,32,48,128}.png, not public/icons/icon-{16,64}.png nor `src/**/*.{mts,cts}`.';

    expect(missingPathsOf(doc, FOLDER_PATHS)).toEqual(['public/icons/icon-{16,64}.png', 'src/**/*.{mts,cts}']);
  });

  it('lists every folder the repository has at its root, and checks no path under a folder of the root that git ignores', () => {
    const rootFolders = [...REPOSITORY_FOLDERS].filter((folder) => !folder.includes('/'));

    expect(rootFolders.filter((folder) => !ROOT_FOLDERS.includes(folder))).toEqual([]);
    expect(citedPaths('Vite builds dist/fonts/, the e2e run writes test-results/welcome/measures.json, npm fills node_modules/vitest/.')).toEqual([]);
  });

  it('reads no path under the home folder as the repository, and reads one after any other variable', () => {
    const home = 'Not ~/.claude/settings.json, $HOME/.claude/rules, ${HOME}/.claude/rules, "$HOME"/.claude/rules, $HOME/.claude/notes.md, ~/scripts/a.sh, $HOME/scripts/a.sh, ${HOME}/scripts/a.sh, "$HOME"/scripts/a.sh nor $CLAUDE_CONFIG_DIR/notes.md.';

    expect(citedPaths(home)).toEqual([]);
    expect(rootDocsOf(home)).toEqual([]);
    expect(routesOf('Not ${HOME}/docs/TESTING.md nor "$HOME"/docs/TESTING.md.')).toEqual([]);
    expect(citedPaths('Open chrome-extension://${extensionId}/src/sidepanel.html, ${ROOT}/src/gone.ts, "$ROOT"/tests/gone.ts and ${ROOT}/scripts/gone.sh.')).toEqual([
      'src/sidepanel.html',
      'src/gone.ts',
      'tests/gone.ts',
      'scripts/gone.sh'
    ]);
    expect(routesOf('Read ${ROOT}/docs/GONE.md.')).toEqual(['docs/GONE.md']);
  });

  it('counts a path git ignores as missing, and lists no doc in an ignored folder, as a fresh checkout has none', () => {
    expect(existsSync(path.join(ROOT, 'node_modules/vitest/README.md'))).toBe(true);
    expect(inRepository('node_modules/vitest/README.md')).toBe(false);
    expect(filesIn('node_modules/vitest/')).toEqual([]);
    expect(docsOf('node_modules/vitest/')).toEqual(['node_modules/vitest/']);
    expect(inRepository('.claude/settings.local.json')).toBe(false);
    expect(inRepository('.claude/worktrees/')).toBe(false);
    expect(inRepository('.claude/agents/alan.md')).toBe(true);
    expect(inRepository('tests/e2e/pages/')).toBe(true);
  });

  it('lists the files of a checkout: tracked, or new and not yet added; not ignored, nor deleted', () => {
    const checkout = mkdtempSync(path.join(tmpdir(), 'docPaths-'));
    const git = (...args: string[]): void => {
      execFileSync('git', args, { cwd: checkout, stdio: 'ignore' });
    };
    try {
      git('init', '-q', '--template=');
      for (const file of ['tracked.md', 'deleted.md', 'new.md', 'ignored.md']) {
        writeFileSync(path.join(checkout, file), '');
      }
      writeFileSync(path.join(checkout, '.gitignore'), 'ignored.md\n');
      git('add', 'tracked.md', 'deleted.md');
      rmSync(path.join(checkout, 'deleted.md'));

      expect(repositoryFilesOf(checkout)).toEqual(['.gitignore', 'new.md', 'tracked.md']);
    } finally {
      rmSync(checkout, { recursive: true, force: true });
    }
  });

  it("lists no node_modules in a worktree that links the main checkout's, by the repository's .gitignore alone", () => {
    const parent = mkdtempSync(path.join(tmpdir(), 'docPaths-'));
    const worktree = path.join(parent, 'worktree');
    const modules = path.join(parent, 'main', 'node_modules');
    try {
      mkdirSync(worktree);
      mkdirSync(modules, { recursive: true });
      // No template, whose info/exclude could name node_modules, and no global ignore file: the repository's .gitignore alone
      execFileSync('git', ['init', '-q', '--template='], { cwd: worktree, stdio: 'ignore' });
      execFileSync('git', ['config', 'core.excludesFile', devNull], { cwd: worktree, stdio: 'ignore' });
      writeFileSync(path.join(worktree, '.gitignore'), read('.gitignore'));
      symlinkSync(modules, path.join(worktree, 'node_modules'));

      expect(repositoryFilesOf(worktree)).toEqual(['.gitignore']);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('fails with one line outside a git checkout', () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'docPaths-'));
    const ceiling = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = path.dirname(folder);
    try {
      expect(() => repositoryFilesOf(folder)).toThrow(/^docPaths needs a git checkout: [^\n]+$/);
    } finally {
      if (ceiling === undefined) {
        Reflect.deleteProperty(process.env, 'GIT_CEILING_DIRECTORIES');
      } else {
        process.env.GIT_CEILING_DIRECTORIES = ceiling;
      }
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('tells a placeholder, a file the reader creates, from a path', () => {
    const doc = 'Copy `src/content/platforms/yourplatform-strategy.ts`, write `docs/NEWPLATFORM_MANUAL_QA.md`, then `tests/e2e/codex-repro-<id>.spec.ts` in tests/e2e/<folder>.';

    expect(citedPaths(doc)).toEqual([
      'src/content/platforms/yourplatform-strategy.ts',
      'docs/NEWPLATFORM_MANUAL_QA.md',
      'tests/e2e/codex-repro-<id>.spec.ts',
      'tests/e2e/<folder>'
    ]);
    expect(citedPaths(doc).every(isPlaceholder)).toBe(true);
    expect(missingPathsOf(doc)).toEqual([]);
    expect(isPlaceholder('src/content/platforms/claude-strategy.ts')).toBe(false);
    expect(isPlaceholder('docs/PLATFORM_INTEGRATION.md')).toBe(false);
    expect(missingPathsOf('Write docs/MANUAL_QA.md.')).toEqual(['docs/MANUAL_QA.md']);
  });

  it.each(ROUTED_DOCS)('%s, which a routing file routes to, exists', (doc) => {
    expect(inRepository(doc)).toBe(true);
  });

  it.each(SKILLS)('%s writes ./ before a link to its own file that the root also has', (skill) => {
    expect(ambiguousLinksOf(path.posix.dirname(skill), read(skill))).toEqual([]);
  });

  it.each(CITING_DOCS)('%s cites at least one path', (doc) => {
    expect(citedPaths(read(doc)).length).toBeGreaterThan(0);
  });

  it.each(DOCS)('every path under a folder of the root (src/, docs/, public/…) and every file of the root in %s exists', (doc) => {
    expect(missingPathsOf(read(doc))).toEqual([]);
  });
});
