import type { CompilerOptions } from 'typescript';

export type Runner = 'Vitest' | 'Playwright';
/** A collected test file `npm run typecheck` does not check: its path from the root, the runners that collect it, and why */
export type Unchecked = { file: string; runners: Runner[]; reason: string };
/** A tsconfig, its root files and its compiler options, as `tsc -p` reads them */
export type Project = { config: string; roots: Set<string>; options: CompilerOptions };

/** A tsc run of the typecheck script: its tsconfig, and the options it lays over it */
export type TscRun = { config: string; options: CompilerOptions };

export const LIST_LIMIT_MS: number;
export function typecheckProjects(root: string): TscRun[];
export function projectOf(config: string, runOptions?: CompilerOptions): Project;
export function vitestFiles(root: string): string[];
export function playwrightFiles(root: string): string[];
export function uncheckedTests(collected: Map<string, Runner[]>, projects: Project[], root: string): Unchecked[];
export function checkTypecheckRoots(root: string): { collected: Map<string, Runner[]>; unchecked: Unchecked[] };
