/**
 * SPIKE My-Prompt-Manager-rg7f (scratch, not for merge): model-based testing of the Library.
 *
 * Random sequences of what the popup does to Categories (create, rename, delete, Undo, through the real
 * useCategories hook, the screen) and to Prompts (create, edit, delete, through StorageManager), mixed
 * with hand edits of the stored Categories (an id copied onto another, the Default Category removed, a
 * color removed), run against the real StorageManager over the chrome.storage fake, beside a model
 * written in this file. After every command:
 *  - storage: the stored Categories (name, color, order) and Prompts are the model's;
 *  - screen: the hook's Categories are the stored ones (id, name, color, order);
 *  - section: the Categories Section (CategoryManager) given the stored Categories lists a row for each.
 * fast-check shrinks a failing sequence to a shortest one.
 *
 * Knobs (environment): RG7F_SEED, RG7F_RUNS, RG7F_MAX_COMMANDS, RG7F_INVARIANTS (comma list of
 * storage, screen, section; default all three), RG7F_OUT (a file to append one JSON line of results).
 */
import { appendFileSync } from 'node:fs';

import { act, type RenderHookResult, render, renderHook, within } from '@testing-library/react';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import CategoryManager from '../../components/CategoryManager';
import { useCategories } from '../../hooks/useCategories';
import { type Category, DEFAULT_CATEGORY, type DeletedCategory, type Prompt } from '../../types';
import type { UseCategoriesReturn } from '../../types/hooks';
import { StorageManager } from '../storage';

const SEED = Number(process.env.RG7F_SEED ?? 20261215);
const RUNS = Number(process.env.RG7F_RUNS ?? 200);
const MAX_COMMANDS = Number(process.env.RG7F_MAX_COMMANDS ?? 20);
const INVARIANTS = new Set((process.env.RG7F_INVARIANTS ?? 'storage,screen,section').split(','));
const OUT = process.env.RG7F_OUT;
const SIZE = (process.env.RG7F_SIZE ?? 'max') as fc.SizeForArbitrary;

interface ModelCategory { name: string; color: string | undefined }
interface ModelPrompt { id: string; title: string; content: string; category: string }
interface Deletion { name: string; color: string | undefined; index: number; moved: string[] }
interface Model { categories: ModelCategory[]; prompts: ModelPrompt[]; deletion: Deletion | undefined }
interface Real {
  storage: StorageManager;
  screen: RenderHookResult<UseCategoriesReturn, unknown>;
  deleted: DeletedCategory | undefined;
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

const outcome = async <T,>(op: () => Promise<T>): Promise<Outcome<T>> => {
  try {
    return { ok: true, value: await op() };
  } catch (error) {
    return { ok: false, error };
  }
};

/** A call of the hook, as the popup makes it: its state updates inside act */
const viaScreen = async <T,>(op: () => Promise<T>): Promise<Outcome<T>> => {
  let out: Outcome<T> = { ok: false, error: new Error('not run') };
  await act(async () => { out = await outcome(op); });
  return out;
};

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const describeError = (out: Outcome<unknown>): string => (out.ok ? 'ok' : String((out.error as Error | undefined)?.message ?? out.error));
const idNameColor = (c: Category) => ({ id: c.id, name: c.name, color: c.color });

/** The Categories the user can pick in the Section: all but the Default Category */
const editable = (m: Model): ModelCategory[] => m.categories.filter(c => c.name !== DEFAULT_CATEGORY);

/** The Category the user sees on screen under a name, whose id the popup passes to storage */
const onScreen = (r: Real, name: string): Category => {
  const found = r.screen.result.current.categories.find(c => c.name === name);
  expect(found, `"${name}" is on screen`).toBeDefined();
  return found as Category;
};

const noop = () => Promise.resolve();

/** How many commands of each kind ran, over the whole check (spike statistics) */
const ran = new Map<string, number>();
let sequences = 0;

async function expectAgreement(m: Model, r: Real): Promise<void> {
  const kind = new Error().stack?.split('\n')[2]?.trim().split(' ')[1] ?? '?';
  ran.set(kind, (ran.get(kind) ?? 0) + 1);
  const stored = await r.storage.getCategories();
  const prompts = await r.storage.getPrompts();
  if (INVARIANTS.has('storage')) {
    expect(stored.map(c => ({ name: c.name, color: c.color })), 'stored Categories are the model').toEqual(
      m.categories.map(c => ({ name: c.name, color: c.color }))
    );
    expect(prompts.map(({ id, title, content, category }) => ({ id, title, content, category })), 'stored Prompts are the model').toEqual(m.prompts);
  }
  if (INVARIANTS.has('screen')) {
    expect(r.screen.result.current.categories.map(idNameColor), 'the screen shows the stored Categories').toEqual(stored.map(idNameColor));
  }
  if (INVARIANTS.has('section')) {
    let rows = -1;
    let thrown: unknown;
    try {
      const view = render(
        <CategoryManager
          categories={stored}
          prompts={prompts as Prompt[]}
          onCreateCategory={() => Promise.reject(new Error('not in the model'))}
          onUpdateCategory={noop}
          onDeleteCategory={noop}
        />
      );
      rows = within(view.container).queryAllByTestId('category-row').length;
      view.unmount();
    } catch (error) {
      thrown = error;
    }
    // With only the Default Category the Section shows its empty state, no row
    const expectedRows = stored.some(c => c.name !== DEFAULT_CATEGORY) ? stored.length : 0;
    expect(thrown === undefined ? rows : `threw ${String(thrown)}`, 'the Categories Section lists every stored Category').toBe(expectedRows);
  }
}

type Cmd = fc.AsyncCommand<Model, Real>;

class CreateCategory implements Cmd {
  constructor(readonly name: string, readonly color: string) {}
  check = () => true;
  async run(m: Model, r: Real) {
    const admitted = this.name.trim();
    const taken = m.categories.some(c => sameName(c.name, admitted));
    const out = await viaScreen(() => r.screen.result.current.createCategory({ name: this.name, color: this.color }));
    expect(out.ok, `create "${this.name}": ${describeError(out)}`).toBe(!taken);
    if (!taken) {
      m.categories.push({ name: admitted, color: this.color });
    }
    await expectAgreement(m, r);
  }
  toString = () => `CreateCategory[${JSON.stringify(this.name)} ${this.color}]`;
}

class RenameCategory implements Cmd {
  constructor(readonly pick: number, readonly name: string) {}
  check = (m: Readonly<Model>) => editable(m as Model).length > 0;
  async run(m: Model, r: Real) {
    const targets = editable(m);
    const target = targets[this.pick % targets.length];
    const index = m.categories.indexOf(target);
    const admitted = this.name.trim();
    const taken = m.categories.some((c, i) => i !== index && sameName(c.name, admitted));
    const shown = onScreen(r, target.name);
    const out = await viaScreen(() => r.screen.result.current.updateCategory(shown.id, { name: this.name }));
    expect(out.ok, `rename "${target.name}" to "${this.name}": ${describeError(out)}`).toBe(!taken);
    if (!taken) {
      for (const p of m.prompts) {
        if (p.category === target.name) { p.category = admitted; }
      }
      target.name = admitted;
    }
    await expectAgreement(m, r);
  }
  toString = () => `RenameCategory[${String(this.pick)} ${JSON.stringify(this.name)}]`;
}

class DeleteCategory implements Cmd {
  constructor(readonly pick: number) {}
  check = (m: Readonly<Model>) => editable(m as Model).length > 0;
  async run(m: Model, r: Real) {
    const targets = editable(m);
    const target = targets[this.pick % targets.length];
    const index = m.categories.indexOf(target);
    const shown = onScreen(r, target.name);
    const out = await viaScreen(() => r.screen.result.current.deleteCategory(shown.id));
    expect(out.ok, `delete "${target.name}": ${describeError(out)}`).toBe(true);
    const moved: string[] = [];
    for (const p of m.prompts) {
      if (p.category === target.name) { p.category = DEFAULT_CATEGORY; moved.push(p.id); }
    }
    m.categories.splice(index, 1);
    m.deletion = { name: target.name, color: target.color, index, moved };
    r.deleted = out.ok ? out.value : undefined;
    await expectAgreement(m, r);
  }
  toString = () => `DeleteCategory[${String(this.pick)}]`;
}

class UndoDelete implements Cmd {
  check = (m: Readonly<Model>) => m.deletion !== undefined;
  async run(m: Model, r: Real) {
    const d = m.deletion as Deletion;
    const token = r.deleted as DeletedCategory;
    m.deletion = undefined;
    r.deleted = undefined;
    const taken = m.categories.some(c => sameName(c.name, d.name));
    const out = await viaScreen(() => r.screen.result.current.restoreCategory(token));
    expect(out.ok, `undo the deletion of "${d.name}": ${describeError(out)}`).toBe(!taken);
    if (!taken) {
      m.categories.splice(Math.min(d.index, m.categories.length), 0, { name: d.name, color: d.color });
      for (const p of m.prompts) {
        if (d.moved.includes(p.id) && p.category === DEFAULT_CATEGORY) { p.category = d.name; }
      }
    }
    await expectAgreement(m, r);
  }
  toString = () => 'UndoDelete[]';
}

class CreatePrompt implements Cmd {
  constructor(readonly title: string, readonly content: string, readonly pick: number) {}
  check = () => true;
  async run(m: Model, r: Real) {
    const category = m.categories[this.pick % m.categories.length].name;
    const out = await outcome(() => r.storage.savePrompt({ title: this.title, content: this.content, category }));
    expect(out.ok, `create a Prompt in "${category}": ${describeError(out)}`).toBe(true);
    if (out.ok) {
      m.prompts.push({ id: out.value.id, title: this.title, content: this.content, category });
    }
    await expectAgreement(m, r);
  }
  toString = () => `CreatePrompt[${JSON.stringify(this.title)} ${String(this.pick)}]`;
}

class EditPrompt implements Cmd {
  constructor(readonly pickPrompt: number, readonly pickCategory: number, readonly title: string) {}
  check = (m: Readonly<Model>) => m.prompts.length > 0;
  async run(m: Model, r: Real) {
    const p = m.prompts[this.pickPrompt % m.prompts.length];
    const category = m.categories[this.pickCategory % m.categories.length].name;
    const out = await outcome(() => r.storage.updatePrompt(p.id, { title: this.title, category }));
    expect(out.ok, `edit a Prompt into "${category}": ${describeError(out)}`).toBe(true);
    p.title = this.title;
    p.category = category;
    await expectAgreement(m, r);
  }
  toString = () => `EditPrompt[${String(this.pickPrompt)} ${String(this.pickCategory)} ${JSON.stringify(this.title)}]`;
}

class DeletePrompt implements Cmd {
  constructor(readonly pick: number) {}
  check = (m: Readonly<Model>) => m.prompts.length > 0;
  async run(m: Model, r: Real) {
    const index = this.pick % m.prompts.length;
    const out = await outcome(() => r.storage.deletePrompt(m.prompts[index].id));
    expect(out.ok, `delete a Prompt: ${describeError(out)}`).toBe(true);
    m.prompts.splice(index, 1);
    await expectAgreement(m, r);
  }
  toString = () => `DeletePrompt[${String(this.pick)}]`;
}

/** Hand edits of the stored Categories, then the popup opened again (the hook reads them) */
const readStoredCategories = async (): Promise<Category[]> =>
  ((await chrome.storage.local.get('categories')).categories as Category[] | undefined) ?? [];
const writeAndReopen = async (r: Real, categories: Category[]): Promise<void> => {
  await chrome.storage.local.set({ categories });
  await act(async () => { await r.screen.result.current.refreshCategories(); });
};

class HandEditCopyId implements Cmd {
  constructor(readonly from: number, readonly to: number) {}
  check = (m: Readonly<Model>) => m.categories.length > 1;
  async run(m: Model, r: Real) {
    const stored = await readStoredCategories();
    const from = this.from % stored.length;
    const to = (this.to % stored.length === from) ? (from + 1) % stored.length : this.to % stored.length;
    stored[to] = { ...stored[to], id: stored[from].id };
    await writeAndReopen(r, stored);
    await expectAgreement(m, r);
  }
  toString = () => `HandEditCopyId[${String(this.from)} ${String(this.to)}]`;
}

class HandEditDropDefault implements Cmd {
  check = () => true;
  async run(m: Model, r: Real) {
    const stored = await readStoredCategories();
    await writeAndReopen(r, stored.filter(c => c.name !== DEFAULT_CATEGORY));
    await expectAgreement(m, r);
  }
  toString = () => 'HandEditDropDefault[]';
}

class HandEditDropColor implements Cmd {
  constructor(readonly pick: number) {}
  check = () => true;
  async run(m: Model, r: Real) {
    const stored = await readStoredCategories();
    const index = this.pick % stored.length;
    const { color: _dropped, ...rest } = stored[index];
    stored[index] = rest;
    m.categories[index].color = undefined;
    await writeAndReopen(r, stored);
    await expectAgreement(m, r);
  }
  toString = () => `HandEditDropColor[${String(this.pick)}]`;
}

const names = fc.constantFrom('Work', 'work', 'Ideas', 'Code', ' Code', 'Email', 'Research');
const colors = fc.constantFrom('#DB2777', '#10B981', '#3B82F6');
const titles = fc.constantFrom('Draft email', 'Summarize', 'Review code');
const pick = fc.nat({ max: 20 });

const userCommand = (arb: fc.Arbitrary<Cmd>) => ({ arbitrary: arb, weight: 3 });
// RG7F_HAND_EDITS=0: no hand edit, the control run (only what the popup can do)
const handEdit = (arb: fc.Arbitrary<Cmd>) => ({ arbitrary: arb, weight: process.env.RG7F_HAND_EDITS === '0' ? 0 : 1 });

const command: fc.Arbitrary<Cmd> = fc.oneof(
  userCommand(fc.tuple(names, colors).map(([n, c]) => new CreateCategory(n, c))),
  userCommand(fc.tuple(pick, names).map(([p, n]) => new RenameCategory(p, n))),
  userCommand(pick.map(p => new DeleteCategory(p))),
  userCommand(fc.constant(null).map(() => new UndoDelete())),
  userCommand(fc.tuple(titles, titles, pick).map(([t, c, p]) => new CreatePrompt(t, `Content of ${c}`, p))),
  userCommand(fc.tuple(pick, pick, titles).map(([p, c, t]) => new EditPrompt(p, c, t))),
  userCommand(pick.map(p => new DeletePrompt(p))),
  handEdit(fc.tuple(pick, pick).map(([f, t]) => new HandEditCopyId(f, t))),
  handEdit(fc.constant(null).map(() => new HandEditDropDefault())),
  handEdit(pick.map(p => new HandEditDropColor(p)))
);

describe('SPIKE rg7f: the Library as a model', () => {
  it('any sequence of Library operations and hand edits keeps storage, the screen and the Categories Section with the model', async () => {
    const property = fc.asyncProperty(fc.commands([command], { maxCommands: MAX_COMMANDS, size: SIZE }), async (cmds) => {
      await chrome.storage.local.clear();
      const screen = renderHook(() => useCategories());
      try {
        await act(async () => { await screen.result.current.refreshCategories(); });
        const real: Real = { storage: StorageManager.getInstance(), screen, deleted: undefined };
        const model: Model = { categories: [{ name: DEFAULT_CATEGORY, color: undefined }], prompts: [], deletion: undefined };
        sequences += 1;
        await fc.asyncModelRun(() => ({ model, real }), cmds);
      } finally {
        screen.unmount();
      }
    });

    const started = performance.now();
    const cpuStarted = process.cpuUsage();
    const result = await fc.check(property, { seed: SEED, numRuns: RUNS });
    const cpu = process.cpuUsage(cpuStarted);
    const elapsedMs = Math.round(performance.now() - started);

    const shrunk = result.failed && result.counterexample ? String(result.counterexample[0]) : '';
    const line = {
      seed: SEED,
      runs: RUNS,
      invariants: [...INVARIANTS].join('+'),
      handEdits: process.env.RG7F_HAND_EDITS !== '0',
      size: SIZE,
      maxCommands: MAX_COMMANDS,
      failed: result.failed,
      runsToFailure: result.failed ? result.numRuns : null,
      shrinks: result.numShrinks,
      shrunkLength: shrunk === '' ? null : shrunk.split(',').length,
      shrunk,
      elapsedMs,
      cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      sequences,
      commandsRan: Object.fromEntries(ran),
      error: result.failed ? String((result.errorInstance as Error | undefined)?.message ?? '').split('\n')[0] : null
    };
    if (OUT) { appendFileSync(OUT, `${JSON.stringify(line)}\n`); }

    expect(result.failed, result.failed ? fc.defaultReportMessage(result) ?? '' : '').toBe(false);
  }, 600_000);
});
