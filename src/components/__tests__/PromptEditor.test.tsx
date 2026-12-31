import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type React from 'react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { PRESET_COLORS } from '../../constants/colors';
import { RETRY_FAILURE_HOLD_MS } from '../../constants/ui';
import { formatCharacterCount } from '../../constants/validation';
import { PROMPT_LIMITS } from '../../services/promptAdmission';
import * as promptEncoder from '../../services/promptEncoder';
import { alertsReadOut } from '../../test/utils/alertsReadOut';
import { EDITOR_LEAVES } from '../../test/utils/editorLeaves';
import { keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { MOTION } from '../../theme/motion';
import type { Category, Prompt } from '../../types';
import PromptEditor from '../PromptEditor';

const categories: Category[] = [
  { id: 'default', name: 'Uncategorized', color: '#888888' },
  { id: 'work', name: 'Work', color: PRESET_COLORS[0].value },
  { id: 'personal', name: 'Personal', color: '#00ff00' }
];

const prompt: Prompt = {
  id: 'p1',
  title: 'Meeting Notes',
  content: 'Body',
  category: 'Work',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000
};

type Props = React.ComponentProps<typeof PromptEditor>;

const renderEditor = (props: Partial<Props> = {}) => {
  const all: Props = {
    categories: [...categories],
    onSubmit: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    onCreateCategory: vi.fn((data: { name: string; color: string }) =>
      Promise.resolve({ id: 'new', name: data.name.trim(), color: data.color })),
    ...props
  };
  return { ...render(<PromptEditor {...all} />), props: all };
};

const renderEdit = (props: Partial<Props> = {}) => renderEditor({ prompt, onDelete: vi.fn(), ...props });

const title = () => screen.getByLabelText('Title');
const content = () => screen.getByLabelText('Content');
const save = () => screen.getByRole('button', { name: /^(save|import)$/i });
const categoryGroup = () => screen.getByRole('radiogroup', { name: 'Category' });
const chip = (name: string) => within(categoryGroup()).getByRole('radio', { name });
const newCategory = () => screen.getByRole('button', { name: 'New category' });
const newCategoryName = () => screen.getByLabelText('New category name');
const changeColor = () => screen.getByRole('button', { name: /^Change color/ });
const cancelNewCategory = () => screen.getByRole('button', { name: 'Cancel new category' });

/** Each control of the new Category row, reached with the keyboard from its name: Shift+Tab for Change color, Tab for Add, then Cancel */
const rowControls = [
  ['the name', () => { expect(newCategoryName()).toHaveFocus(); }],
  ['Change color', async () => {
    await userEvent.tab({ shift: true });
    expect(changeColor()).toHaveFocus();
  }],
  ['Add', async () => {
    await userEvent.tab();
    expect(screen.getByRole('button', { name: /^(Add|Adding…)$/ })).toHaveFocus();
  }],
  ['Cancel', async () => {
    await userEvent.tab();
    await userEvent.tab();
    expect(cancelNewCategory()).toHaveFocus();
  }]
] as const;
const rowButtons = rowControls.slice(1);

/**
 * A key the user holds down, on the element that has the keyboard: its auto-repeat, the key still down,
 * `check` run after each repeat (a second repeat could close again a dialog the first opened)
 */
const autoRepeat = (keyName: string, check: () => void, times = 2): void => {
  for (let index = 0; index < times; index += 1) {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: keyName, repeat: true });
    check();
  }
};

/** The key held down let go, where the keyboard is */
const letGo = (keyName: string): void => {
  fireEvent.keyUp(document.activeElement ?? document.body, { key: keyName });
};

/** An opacity utility of any variant (opacity-60, disabled:opacity-50) on the element or a box around it in the editor */
const dimmedBy = (element: HTMLElement): string[] => {
  const found: string[] = [];
  for (let node: HTMLElement | null = element; node !== null; node = node.parentElement) {
    found.push(...Array.from(node.classList).filter(name => /^([\w-]+:)*opacity-/.test(name)));
  }
  return found;
};

/** aria-disabled and never disabled, at full strength (no opacity), the busy cursor, and no hover or press change */
const expectWaiting = (element: HTMLElement): void => {
  expect(element).toHaveAttribute('aria-disabled', 'true');
  expect(element).not.toHaveAttribute('disabled');
  expect(dimmedBy(element)).toEqual([]);
  expect(element).toHaveClass('cursor-wait');
  expect(element.className).not.toMatch(/(^|\s)(hover|active):/);
};

/** Read-only and never disabled, at full strength (no opacity on it or its box) */
const expectReadOnly = (field: HTMLElement): void => {
  expect(field).toHaveAttribute('readonly');
  expect(field).not.toBeDisabled();
  expect(dimmedBy(field)).toEqual([]);
};

/** The creates of a new Category still held when their test ends, let go after it (refused) */
const heldCreates = new Set<() => void>();
afterEach(() => {
  heldCreates.forEach((refuse) => { refuse(); });
  heldCreates.clear();
});

/** The editor over Categories that grow: once mounted, `library.add` adds a Category to those it renders */
const GrowingCategories = ({ editor, library }: { editor: Props; library: { add: (category: Category) => void } }) => {
  const [list, setList] = useState<Category[]>(editor.categories);
  useEffect(() => { library.add = (category) => { setList(previous => [...previous, category]); }; }, [library]);
  return <PromptEditor {...editor} categories={list} />;
};

/** Escape in the editor's title in the commit that shows `moved`, once its layout effects have run, before any passive effect */
const EscapeInTheCommit = ({ moved, children }: { moved: boolean; children: React.ReactNode }) => {
  useLayoutEffect(() => {
    if (moved) { title().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); }
  }, [moved]);
  return children;
};

/** A create held by the test: `settle` adds the Category to the Categories, then resolves to it as stored (as useCategories does), `refuse` rejects with the reason */
interface HeldCreate {
  settle: () => void;
  refuse: (reason: Error) => void;
}

/**
 * The editor over Categories that grow as App's do, each create of its new-Category row held until the
 * test chooses its outcome: `create` is the latest, `creates` each one by the name typed
 */
const renderWithHeldCreate = (props: Partial<Props> = {}, wrap: (tree: React.ReactNode) => React.ReactElement = (tree) => <>{tree}</>) => {
  const create: HeldCreate = {
    settle: () => undefined,
    refuse: () => undefined
  };
  const creates = new Map<string, HeldCreate>();
  // The Harness's own setter, so a Category created joins the Categories it renders
  const library = { add: (_category: Category): void => undefined };
  const onCreateCategory = vi.fn((data: { name: string; color: string }) => new Promise<Category>((resolve, reject) => {
    const refuse = (reason: Error) => { heldCreates.delete(onEnd); reject(reason); };
    const onEnd = () => { refuse(new Error('The test ended')); };
    heldCreates.add(onEnd);
    const held: HeldCreate = {
      settle: () => {
        heldCreates.delete(onEnd);
        const created: Category = { id: `created-${data.name.trim()}`, name: data.name.trim(), color: data.color };
        library.add(created);
        resolve(created);
      },
      refuse
    };
    create.settle = held.settle;
    create.refuse = held.refuse;
    creates.set(data.name.trim(), held);
  }));
  const all: Props = {
    categories: [...categories],
    onSubmit: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    onCreateCategory,
    ...props
  };
  return { ...render(wrap(<GrowingCategories editor={all} library={library} />)), props: all, create, creates, onCreateCategory };
};

describe('PromptEditor - header', () => {
  it('shows Cancel, "New prompt" and Save for a new Prompt', () => {
    renderEditor();

    expect(screen.getByRole('heading', { name: 'New prompt' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(save()).toHaveTextContent('Save');
  });

  it('shows "Edit prompt" with the Prompt in the fields when editing', () => {
    renderEdit();

    expect(screen.getByRole('heading', { name: 'Edit prompt' })).toBeInTheDocument();
    expect(title()).toHaveValue('Meeting Notes');
    expect(content()).toHaveValue('Body');
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
  });
});

describe('PromptEditor - Category', () => {
  it('checks the default Category, and only it, on a new Prompt', () => {
    renderEditor();

    const checked = within(categoryGroup()).getAllByRole('radio').filter(radio => radio.getAttribute('aria-checked') === 'true');
    expect(checked).toEqual([chip('Uncategorized')]);
  });

  it('keeps exactly one Category chosen, by click or arrow keys', async () => {
    const { props } = renderEditor();

    await userEvent.click(chip('Work'));
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'false');

    await userEvent.keyboard('{ArrowRight}');
    expect(chip('Personal')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Personal')).toHaveFocus();
    expect(chip('Work')).toHaveAttribute('aria-checked', 'false');

    await userEvent.type(content(), 'Body');
    await userEvent.click(save());
    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Personal' });
    });
  });

  it('creates a Category with the first unused preset color and chooses it', async () => {
    const { props } = renderEditor();

    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    // Work already uses the first preset color: the second one is offered
    expect(screen.getByRole('button', { name: `Change color, now ${PRESET_COLORS[1].name}` })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('New category name'), '  Research');
    await userEvent.keyboard('{Enter}');

    expect(props.onCreateCategory).toHaveBeenCalledWith({ name: '  Research', color: PRESET_COLORS[1].value });
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('cycles the new Category color', async () => {
    const { props } = renderEditor();

    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.click(screen.getByRole('button', { name: /^Change color/ }));
    await userEvent.type(screen.getByLabelText('New category name'), 'Research');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(props.onCreateCategory).toHaveBeenCalledWith({ name: 'Research', color: PRESET_COLORS[2].value });
  });

  it('chooses the created Category under its stored name', async () => {
    const created: Category = { id: 'r', name: 'Research', color: PRESET_COLORS[1].value };
    const onCreateCategory = vi.fn().mockResolvedValue(created);
    const { rerender, props } = renderEditor({ onCreateCategory });

    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(screen.getByLabelText('New category name'), 'Research');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    rerender(<PromptEditor {...props} categories={[...categories, created]} />);

    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
  });

  it('shows why a new Category is refused and keeps the name to correct', async () => {
    const onCreateCategory = vi.fn().mockRejectedValue(new Error('Category with name "Work" already exists'));
    renderEditor({ onCreateCategory });

    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(screen.getByLabelText('New category name'), 'work');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Category with name "Work" already exists');
    expect(screen.getByLabelText('New category name')).toHaveValue('work');
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
  });

  it('closes the new Category row with Escape without leaving the editor', async () => {
    const { props } = renderEditor();

    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(screen.getByLabelText('New category name'), 'Draft');
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

// My-Prompt-Manager-nvfi: a read moves the Prompt edited to another Category while the editor is open (the
// Undo of its deleted Category landing). App gives the editor the Prompt in the Category it is stored in now.
// Save writes a Category the user picked, and leaves it out otherwise, so storage keeps its own, which that read
// may not have shown yet (My-Prompt-Manager-s4jk)
describe('PromptEditor - the Prompt edited moved to another Category by a read', () => {
  // A save still held when its test ends would hold the next tests' transitions (PromptEditor while its save runs)
  const unsettled = new Set<() => void>();
  afterEach(() => {
    unsettled.forEach((settle) => { settle(); });
    unsettled.clear();
  });

  /** The Prompt edited, as App gives it once a read has moved it to Personal */
  const movedToPersonal: Prompt = { ...prompt, category: 'Personal' };

  it('moves the chip with it: Save writes no Category, so the Prompt stays in the one it moved to', async () => {
    const { rerender, props } = renderEdit();
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');

    rerender(<PromptEditor {...props} prompt={movedToPersonal} />);

    expect(chip('Personal')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Work')).toHaveAttribute('aria-checked', 'false');
    await userEvent.type(content(), ' more');
    await userEvent.click(save());
    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: 'Meeting Notes', content: 'Body more' });
    });
  });

  it('writes no Category when the user picked none, and no read moved it', async () => {
    const { props } = renderEdit();

    await userEvent.type(content(), ' more');
    await userEvent.click(save());

    await waitFor(() => { expect(props.onSubmit).toHaveBeenCalledTimes(1); });
    expect(vi.mocked(props.onSubmit).mock.calls[0]).toStrictEqual([{ title: 'Meeting Notes', content: 'Body more' }]);
  });

  it.each([
    { pick: 'the chosen chip pressed again', chips: ['Work'] },
    { pick: 'another chip, then the first one again', chips: ['Personal', 'Work'] }
  ])('writes the Category the user picked, the one the Prompt was in included: $pick', async ({ chips }) => {
    const { props } = renderEdit();
    for (const name of chips) {
      await userEvent.click(chip(name));
    }

    await userEvent.type(content(), ' more');
    await userEvent.click(save());

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: 'Meeting Notes', content: 'Body more', category: 'Work' });
    });
  });

  it('counts the move as no change of the user\'s: Cancel leaves without asking, and Save says there is nothing to save', async () => {
    const { rerender, props } = renderEdit();

    rerender(<PromptEditor {...props} prompt={movedToPersonal} />);
    await userEvent.click(save());

    expect(await screen.findByRole('alert')).toHaveTextContent('No changes to save');
    expect(props.onSubmit).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves a chip the user picked: Save writes their pick', async () => {
    const { rerender, props } = renderEdit();
    await userEvent.click(chip('Uncategorized'));

    rerender(<PromptEditor {...props} prompt={movedToPersonal} />);

    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(save());
    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: 'Meeting Notes', content: 'Body', category: 'Uncategorized' });
    });
  });

  it('leaves the chosen chip pressed again: a pick, though it changed nothing', async () => {
    const { rerender, props } = renderEdit();
    await userEvent.click(chip('Work'));

    rerender(<PromptEditor {...props} prompt={movedToPersonal} />);
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
    // A second read: React replays the press's own setCategory('Work') after the first move, so only this
    // one tells a pick from a press that changed nothing
    rerender(<PromptEditor {...props} prompt={{ ...prompt, category: 'Uncategorized' }} />);
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
  });

  // No chip pressed before the arrow: the arrow alone makes the pick
  it('leaves a chip picked with an arrow key alone, and Save writes it', async () => {
    const { rerender, props } = renderEdit();
    act(() => { chip('Work').focus(); });
    await userEvent.keyboard('{ArrowLeft}');
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');

    rerender(<PromptEditor {...props} prompt={movedToPersonal} />);

    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(save());
    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: 'Meeting Notes', content: 'Body', category: 'Uncategorized' });
    });
  });

  it('leaves a Category the user created in the editor, which it chose', async () => {
    const created: Category = { id: 'r', name: 'Research', color: PRESET_COLORS[1].value };
    const { rerender, props } = renderEdit({ onCreateCategory: vi.fn().mockResolvedValue(created) });
    await userEvent.click(newCategory());
    await userEvent.type(newCategoryName(), 'Research');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    rerender(<PromptEditor {...props} categories={[...categories, created]} />);
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');

    rerender(<PromptEditor {...props} categories={[...categories, created]} prompt={movedToPersonal} />);

    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
  });

  /** A change typed and Save pressed, its write held; `settle` ends it, refused with the reason given */
  const saveHeld = async (before: () => Promise<void> = () => Promise.resolve()) => {
    let end: (refusal?: Error) => void = () => undefined;
    const onSubmit = vi.fn(() => new Promise<void>((resolve, reject) => {
      end = (refusal) => { if (refusal === undefined) { resolve(); } else { reject(refusal); } };
      unsettled.add(resolve);
    }));
    const { rerender, props } = renderEdit({ onSubmit });
    await before();
    await userEvent.type(content(), ' more');
    await userEvent.click(save());
    await screen.findByRole('button', { name: 'Saving…' });
    return {
      onSubmit,
      read: (moved: Prompt) => { rerender(<PromptEditor {...props} prompt={moved} />); },
      settle: (refusal?: Error) => act(async () => { end(refusal); await Promise.resolve(); })
    };
  };

  it('moves the chip while the save runs too, when the user picked none: the save leaves the Prompt there, as Saved says', async () => {
    const saving = await saveHeld();
    expect(saving.onSubmit).toHaveBeenCalledWith({ title: 'Meeting Notes', content: 'Body more' });

    saving.read(movedToPersonal);

    expect(chip('Personal')).toHaveAttribute('aria-checked', 'true');
    await saving.settle();
    await screen.findByRole('button', { name: 'Saved' });
    expect(chip('Personal')).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps a picked chip, the Category being written, while the save runs, and once the save is refused', async () => {
    const saving = await saveHeld(() => userEvent.click(chip('Uncategorized')));

    saving.read(movedToPersonal);

    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    await saving.settle(new Error('Storage is full'));
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Storage is full');
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    expect(saving.onSubmit).toHaveBeenCalledWith({ title: 'Meeting Notes', content: 'Body more', category: 'Uncategorized' });
  });

  // CodeRabbit on PR #848: the Escape listener took the handler of a commit in a passive effect, so a key between
  // the two still met the one before, which knew of no change
  it('asks on an Escape that comes with the commit of a read that makes the user\'s pick a change', async () => {
    const onClose = vi.fn();
    const all: Props = { categories: [...categories], onSubmit: vi.fn(), onClose, prompt };
    const { rerender } = render(<EscapeInTheCommit moved={false}><PromptEditor {...all} /></EscapeInTheCommit>);
    // Work, where the Prompt is: a pick, and no change yet
    await userEvent.click(chip('Work'));

    rerender(<EscapeInTheCommit moved><PromptEditor {...all} prompt={movedToPersonal} /></EscapeInTheCommit>);

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
  });
});

// My-Prompt-Manager-3c3i: while the row creates its Category, it keeps the keyboard as Loading State asks
describe('PromptEditor - a new Category being created', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Opens the row and types a name, then starts its create with Enter in the name or a press on Add; `before` runs just before */
  const startCreating = async (how: 'Enter' | 'Add', before: () => void = () => undefined) => {
    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(newCategoryName(), 'Research');
    before();
    if (how === 'Enter') {
      await userEvent.keyboard('{Enter}');
    } else {
      await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    }
    return screen.findByRole('button', { name: 'Adding…' });
  };

  it('keeps the keyboard in the name while the Category is created: the name read-only, Add busy with the spinner and "Adding…", Change color and its Cancel waiting, none disabled or dimmed; Enter, typing, Escape or a press changes nothing', async () => {
    const { onCreateCategory, props } = renderWithHeldCreate();
    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(newCategoryName(), 'Research');
    const colorName = changeColor().getAttribute('aria-label');
    await userEvent.keyboard('{Enter}');

    const add = await screen.findByRole('button', { name: 'Adding…' });
    const name = newCategoryName();
    expect(name).toHaveFocus();
    expectReadOnly(name);
    // Busy, not unavailable: the spinner, and its full colors
    expectWaiting(add);
    const spinner = add.querySelector('.animate-spin');
    expect(spinner).not.toBeNull();
    expect(spinner).toHaveAttribute('aria-hidden', 'true');
    expect(add).toHaveClass('bg-accent', 'text-on-accent');
    for (const button of [changeColor(), cancelNewCategory()]) {
      expectWaiting(button);
      expect(button.querySelector('.animate-spin')).toBeNull();
    }

    // Enter adds nothing more, typing changes nothing, Escape neither closes the row nor leaves the editor
    await userEvent.keyboard('{Enter}x{Escape}');
    expect(name).toHaveValue('Research');
    expect(name).toHaveFocus();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Each button keeps the keyboard; Enter on it, or a press, does nothing
    for (const button of [add, changeColor(), cancelNewCategory()]) {
      act(() => { button.focus(); });
      await userEvent.keyboard('{Enter}');
      expect(button).toHaveFocus();
      act(() => { button.click(); });
    }
    expect(newCategoryName()).toBe(name);
    expect(changeColor()).toHaveAttribute('aria-label', colorName);
    expect(onCreateCategory).toHaveBeenCalledTimes(1);
  });

  it('gives the keyboard to the chip of the Category created as the row closes, in the commit that closes it: from Enter on, never on the document', async () => {
    const keyboard = keyboardAtCommits();
    const { create } = renderWithHeldCreate({}, keyboard.wrap);
    await startCreating('Enter', keyboard.start);

    await act(async () => { create.settle(); await Promise.resolve(); });

    await waitFor(() => { expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument(); });
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Research')).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  // My-Prompt-Manager-oaa2: Escape while the Category is created does what the row's busy rule says
  // (Loading State): nothing, from any of its controls, and its repeats do nothing either once the
  // row has closed and the chip chosen has the keyboard, until it is let go
  it.each(rowControls)('does nothing on Escape held on %s while the Category is created: the row, its create and the keyboard stay, and the editor neither leaves nor asks; created, the chip takes the keyboard, never on the document, and the repeats still do nothing', async (_control, reach) => {
    const keyboard = keyboardAtCommits();
    const { props, create } = renderWithHeldCreate({}, keyboard.wrap);
    await startCreating('Enter');
    await reach();
    const control = document.activeElement;
    keyboard.start();

    const editorStays = () => {
      expect(props.onClose).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    };
    fireEvent.keyDown(control ?? document.body, { key: 'Escape' });
    editorStays();
    autoRepeat('Escape', () => {
      editorStays();
      expect(newCategoryName()).toHaveValue('Research');
      expect(control).toHaveFocus();
      expect(screen.getByRole('button', { name: 'Adding…' })).toBeInTheDocument();
    });

    await act(async () => { create.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(chip('Research')).toHaveFocus(); });
    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    autoRepeat('Escape', () => {
      editorStays();
      expect(chip('Research')).toHaveFocus();
    });
    letGo('Escape');

    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);

    // Let go, the next Escape is the editor's: the Category chosen is a change, so it asks
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
  });

  it('keeps the keyboard on Add pressed with the pointer while the Category is created, then gives it to the chip of the Category created', async () => {
    const keyboard = keyboardAtCommits();
    const { create } = renderWithHeldCreate({}, keyboard.wrap);

    const add = await startCreating('Add', keyboard.start);
    expect(add).toHaveFocus();
    expectWaiting(add);

    await act(async () => { create.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(chip('Research')).toHaveFocus(); });
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('leaves the keyboard where it was outside the row when the Category is created: a chip pressed meanwhile keeps it', async () => {
    const { create } = renderWithHeldCreate();
    await startCreating('Enter');
    act(() => { chip('Work').focus(); });

    await act(async () => { create.settle(); await Promise.resolve(); });

    await waitFor(() => { expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument(); });
    expect(chip('Work')).toHaveFocus();
  });

  it('leaves the keyboard on no element when it left the row for no element before the Category is created: the chip created does not take it', async () => {
    const { create } = renderWithHeldCreate();
    await startCreating('Enter');
    // A press on the editor's empty surface: the keyboard leaves the name for no element
    act(() => { newCategoryName().blur(); });
    expect(document.activeElement).toBe(document.body);

    await act(async () => { create.settle(); await Promise.resolve(); });

    await waitFor(() => { expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument(); });
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Research')).not.toHaveFocus();
    expect(document.activeElement).toBe(document.body);
  });

  // My-Prompt-Manager-n0fr: the chips stay live while the row creates its Category, and the user's last
  // choice wins over the Category created
  it.each(['a press', 'an arrow'] as const)('keeps the chip picked with %s while the Category is created: the Category created joins the chips unchosen, the chip picked keeping the keyboard', async (how) => {
    const { create } = renderWithHeldCreate();
    await startCreating('Enter');
    if (how === 'a press') {
      await userEvent.click(chip('Work'));
    } else {
      act(() => { chip('Uncategorized').focus(); });
      await userEvent.keyboard('{ArrowRight}');
    }
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');

    await act(async () => { create.settle(); await Promise.resolve(); });

    await waitFor(() => { expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument(); });
    expect(chip('Research')).toHaveAttribute('aria-checked', 'false');
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
    expect(within(categoryGroup()).getAllByRole('radio').filter(radio => radio.getAttribute('aria-checked') === 'true')).toEqual([chip('Work')]);
    expect(chip('Work')).toHaveFocus();
  });

  it('gives the keyboard the row has as it closes to the chip picked while the Category was created, in the commit that closes it: never to the Category created, never on the document', async () => {
    const keyboard = keyboardAtCommits();
    const { create } = renderWithHeldCreate({}, keyboard.wrap);
    await startCreating('Enter');
    await userEvent.click(chip('Work'));
    // Back in the row: Tab from the chip chosen reaches Change color, then the name
    await userEvent.tab();
    await userEvent.tab();
    expect(newCategoryName()).toHaveFocus();
    keyboard.start();

    await act(async () => { create.settle(); await Promise.resolve(); });

    await waitFor(() => { expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument(); });
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Research')).toHaveAttribute('aria-checked', 'false');
    expect(chip('Work')).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('keeps the chip already chosen when the user presses it while the Category is created: a press on it is a choice too, and the last', async () => {
    const { create } = renderWithHeldCreate();
    await startCreating('Enter');
    await userEvent.click(chip('Uncategorized'));

    await act(async () => { create.settle(); await Promise.resolve(); });

    await waitFor(() => { expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument(); });
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Research')).toHaveAttribute('aria-checked', 'false');
  });

  it('chooses the Category created when the chip picked while it was created was picked before it started: only a choice made during the create wins', async () => {
    const { create } = renderWithHeldCreate();
    await userEvent.click(chip('Work'));
    await startCreating('Enter');

    await act(async () => { create.settle(); await Promise.resolve(); });

    await waitFor(() => { expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument(); });
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Work')).toHaveAttribute('aria-checked', 'false');
  });

  it('chooses the second Category created after a first create the user overrode with a chip: each create counts only the choices made while it runs', async () => {
    const { creates } = renderWithHeldCreate();
    await startCreating('Enter');
    await userEvent.click(chip('Work'));
    await act(async () => { creates.get('Research')?.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument(); });
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(newCategory());
    await userEvent.type(newCategoryName(), 'Reviews');
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Adding…' });
    await act(async () => { creates.get('Reviews')?.settle(); await Promise.resolve(); });

    await waitFor(() => { expect(chip('Reviews')).toHaveAttribute('aria-checked', 'true'); });
    expect(chip('Work')).toHaveAttribute('aria-checked', 'false');
    expect(chip('Reviews')).toHaveFocus();
  });

  it(`holds Add busy until ${String(RETRY_FAILURE_HOLD_MS)} ms after the press when the Category is refused at once: then the reason, the idle Add and the row live again, the keyboard still in the name`, async () => {
    vi.useFakeTimers();
    const onCreateCategory = vi.fn().mockRejectedValue(new Error('Category with name "Work" already exists'));
    renderEditor({ onCreateCategory });
    act(() => { screen.getByRole('button', { name: 'New category' }).click(); });
    fireEvent.change(newCategoryName(), { target: { value: 'work' } });
    const name = newCategoryName();

    await act(async () => { fireEvent.keyDown(name, { key: 'Enter' }); await vi.advanceTimersByTimeAsync(0); });
    const add = screen.getByRole('button', { name: 'Adding…' });

    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });
    // Busy over the refusal, which waits for the idle Add
    expect(add).toHaveAccessibleName('Adding…');
    expectWaiting(add);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByRole('alert')).toHaveTextContent('Category with name "Work" already exists');
    expect(add).toHaveAccessibleName('Add');
    expect(name).toHaveFocus();
    expect(name).not.toHaveAttribute('readonly');
    expect(name).toHaveValue('work');
    for (const button of [add, changeColor(), cancelNewCategory()]) {
      expect(button).not.toHaveAttribute('aria-disabled');
      expect(button).not.toHaveClass('cursor-wait');
    }
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
  });

  // My-Prompt-Manager-tsvu: as each refused save (My-Prompt-Manager-705w), each refused name puts a new alert there
  it.each([
    { refusal: 'at once, the name blank', typed: '', reason: 'Category name is required' },
    { refusal: 'by the create', typed: 'work', reason: 'Category with name "Work" already exists' }
  ])('puts a new alert in the page at each refusal of the same name, the name described by it once, the keyboard still on Add: refused $refusal', async ({ typed, reason }) => {
    renderEditor({ onCreateCategory: vi.fn().mockRejectedValue(new Error(reason)) });
    await userEvent.click(newCategory());
    if (typed !== '') {
      await userEvent.type(newCategoryName(), typed);
    }
    await userEvent.tab();
    const add = screen.getByRole('button', { name: 'Add' });
    expect(add).toHaveFocus();

    const seen: HTMLElement[] = [];
    for (let press = 0; press < 3; press += 1) {
      await userEvent.keyboard('{Enter}');
      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent(reason);
        expect(seen).not.toContain(alert);
      }, { timeout: 3000 });
      seen.push(screen.getByRole('alert'));
      expect(newCategoryName()).toHaveAccessibleDescription(reason);
      expect(add).toHaveAccessibleName('Add');
      expect(add).toHaveFocus();
    }
  });

  // My-Prompt-Manager-2vqm: the refusal comes 300 ms after the press, the row then live again under the key
  it('New category with Enter held: the row opens with no refusal; a fresh Enter submits its blank name', async () => {
    renderEditor();
    act(() => { newCategory().focus(); });
    const readOut = alertsReadOut();

    // The first keydown opens the row, whose name takes the keyboard; the repeats go to the name
    await userEvent.keyboard('{Enter>6/}');
    expect(newCategoryName()).toHaveFocus();
    expect(readOut()).toEqual([]);

    await userEvent.keyboard('{Enter}');
    expect(readOut()).toEqual(['Category name is required']);
  });

  it.each(['the name', 'Add'] as const)('asks once for a name that is taken while Enter is held on %s; let go and pressed again, it asks again', async (from) => {
    const reason = 'Category with name "Work" already exists';
    const onCreateCategory = vi.fn().mockRejectedValue(new Error(reason));
    renderEditor({ onCreateCategory });
    await userEvent.click(newCategory());
    await userEvent.type(newCategoryName(), 'work');
    if (from === 'Add') {
      await userEvent.tab();
    }
    const readOut = alertsReadOut();

    // The key down well past the refusal: 8 keydowns, one every 100 ms
    await userEvent.setup({ delay: 100 }).keyboard('{Enter>8/}');
    expect(readOut()).toEqual([reason]);
    expect(onCreateCategory).toHaveBeenCalledTimes(1);

    await userEvent.keyboard('{Enter}');
    await waitFor(() => { expect(readOut()).toEqual([reason, reason]); });
    expect(onCreateCategory).toHaveBeenCalledTimes(2);
  });

  it('an Enter held in the Content as a name is refused adds a line break at each repeat', async () => {
    const reason = 'Category with name "Work" already exists';
    renderEditor({ onCreateCategory: vi.fn().mockRejectedValue(new Error(reason)) });
    await userEvent.click(newCategory());
    await userEvent.type(newCategoryName(), 'work{Enter}');
    act(() => { content().focus(); });

    // Held from before the refusal until after it
    await userEvent.setup({ delay: 100 }).keyboard('{Enter>6/}');

    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(content()).toHaveValue('\n'.repeat(6));
  });

  it.each(['the name', 'Add'] as const)('refuses a blank name once while Enter is held on %s; let go and pressed again, it is a new refusal, a new alert', async (from) => {
    renderEditor();
    await userEvent.click(newCategory());
    if (from === 'Add') {
      await userEvent.tab();
    }
    const readOut = alertsReadOut();

    await userEvent.keyboard('{Enter>4/}');
    expect(readOut()).toEqual(['Category name is required']);

    await userEvent.keyboard('{Enter}');
    expect(readOut()).toEqual(['Category name is required', 'Category name is required']);
    expect(from === 'Add' ? screen.getByRole('button', { name: 'Add' }) : newCategoryName()).toHaveFocus();
  });
});

// My-Prompt-Manager-vc2r: the new Category row hands the keyboard on in the commit that opens or closes it
// (When the control with the keyboard leaves, docs/DESIGN_GUIDELINES.md)
describe('PromptEditor - the keyboard as the new Category row opens and closes', () => {
  it.each(['Enter', 'the pointer'] as const)('gives the name the keyboard in the commit that shows the row, New category pressed with %s: never on the document', async (how) => {
    const keyboard = keyboardAtCommits();
    renderWithHeldCreate({}, keyboard.wrap);
    act(() => { newCategory().focus(); });
    keyboard.start();

    if (how === 'Enter') {
      await userEvent.keyboard('{Enter}');
    } else {
      await userEvent.click(newCategory());
    }

    expect(newCategoryName()).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  const closings = [
    ['Escape in the name', async () => { await userEvent.keyboard('{Escape}'); }],
    ['Enter on Cancel, reached with Tab', async () => {
      await userEvent.tab();
      await userEvent.tab();
      expect(cancelNewCategory()).toHaveFocus();
      await userEvent.keyboard('{Enter}');
    }],
    ['Cancel pressed with the pointer', async () => { await userEvent.click(cancelNewCategory()); }],
    // My-Prompt-Manager-oaa2: Escape on any of the row's buttons closes it, as in its name
    ...rowButtons.map(([button, reach]) => [`Escape on ${button}, reached with the keyboard`, async () => {
      await reach();
      await userEvent.keyboard('{Escape}');
    }] as const)
  ] as const;

  it.each(closings)('gives the keyboard back to New category as %s closes the row, in the commit that closes it: never on the document', async (_how, close) => {
    const keyboard = keyboardAtCommits();
    const { props } = renderWithHeldCreate({}, keyboard.wrap);
    act(() => { newCategory().focus(); });
    await userEvent.keyboard('{Enter}');
    await userEvent.type(newCategoryName(), 'Draft');
    keyboard.start();

    await close();

    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    expect(newCategory()).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(props.onCreateCategory).not.toHaveBeenCalled();
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
  });

  // My-Prompt-Manager-oaa2: a held Escape closes the row and nothing more, as a held Enter on Undo
  // presses nothing after it (ignoreHeldEnter)
  it.each(rowControls)('closes only the row when Escape is held on %s: its repeats, on New category, neither leave the editor nor ask until it is let go; the next Escape then leaves', async (_control, reach) => {
    const { props } = renderWithHeldCreate();
    act(() => { newCategory().focus(); });
    await userEvent.keyboard('{Enter}');
    await userEvent.type(newCategoryName(), 'Draft');
    await reach();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    expect(newCategory()).toHaveFocus();
    autoRepeat('Escape', () => {
      expect(props.onClose).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(newCategory()).toHaveFocus();
    });
    letGo('Escape');

    // Let go, the next Escape is the editor's: with nothing changed, it leaves
    await userEvent.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves the keyboard where it is outside the row when Cancel closes it: New category does not take it', async () => {
    renderWithHeldCreate();
    await userEvent.click(newCategory());
    await userEvent.type(newCategoryName(), 'Draft');
    // A chip reached meanwhile; Cancel then pressed without the keyboard, as by an assistive technology
    act(() => { chip('Work').focus(); });

    act(() => { cancelNewCategory().click(); });

    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    expect(chip('Work')).toHaveFocus();
  });

  it('leaves the keyboard on no element when it left the row for no element before Cancel closes it: the row hands on only the keyboard it has', async () => {
    renderWithHeldCreate();
    await userEvent.click(newCategory());
    await userEvent.type(newCategoryName(), 'Draft');
    // A press on the editor's empty surface: the keyboard leaves the name for no element
    act(() => { newCategoryName().blur(); });
    expect(document.activeElement).toBe(document.body);

    act(() => { cancelNewCategory().click(); });

    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    expect(newCategory()).not.toHaveFocus();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('PromptEditor - Variables', () => {
  it('lists the Variables of the text, each once, in order', async () => {
    renderEditor();

    await userEvent.click(content());
    await userEvent.paste('Email {{recipient}} about {{ goal }}, then {{recipient}} again');

    const list = within(screen.getByRole('region', { name: 'Variables' })).getAllByRole('listitem');
    expect(list.map(item => item.textContent)).toEqual(['recipient', 'goal']);
  });

  it('highlights each Variable in the text', async () => {
    renderEditor();

    await userEvent.click(content());
    await userEvent.paste('Hi {{name}}!');

    const marks = screen.getByTestId('variable-mirror').querySelectorAll('mark');
    expect([...marks].map(mark => mark.textContent)).toEqual(['{{name}}']);
  });

  it('explains how to add a Variable when the text has none', () => {
    renderEditor();

    expect(screen.getByText('Type {{name}} to add a Variable you fill in at Insertion.')).toBeInTheDocument();
  });

  it('hands the text over Verbatim, spaces and line breaks at both ends included', async () => {
    const { props } = renderEditor();
    const text = '  \n{{a}} body\t{{ b }}\n\n ';

    await userEvent.click(content());
    await userEvent.paste(text);
    expect(screen.getByTestId('variable-mirror').textContent).toBe(`${text}\u200b`);
    await userEvent.click(save());

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: '', content: text, category: 'Uncategorized' });
    });
  });
});

describe('PromptEditor - motion', () => {
  it('chips change color over a transition, press with a spring, and the check of the chosen one pops', async () => {
    renderEditor();
    const work = chip('Work');
    expect(work).toHaveClass('transition-chip', 'active:scale-92');
    expect(work.querySelector('svg')).toBeNull();

    await userEvent.click(work);

    expect(work.querySelector('svg')).toHaveClass('animate-pop-check');
  });

  it('pops the new Category row in', async () => {
    renderEditor();

    await userEvent.click(screen.getByRole('button', { name: 'New category' }));

    expect(screen.getByLabelText('New category name').closest('[data-keeps-escape]')).toHaveClass('animate-pop-check');
  });

  it('pops each new Variable in, and leaves the ones already there alone', async () => {
    renderEditor();
    const variables = () => within(screen.getByRole('region', { name: 'Variables' })).getAllByRole('listitem');

    await userEvent.click(content());
    await userEvent.paste('Hello {{name}}');
    const [first] = variables();
    expect(first).toHaveClass('animate-pop');

    await userEvent.paste(', from {{city}}');

    const after = variables();
    expect(after).toHaveLength(2);
    // The same element: its entrance has already played and does not replay
    expect(after[0]).toBe(first);
    expect(after[1]).toHaveClass('animate-pop');
  });
});

describe('PromptEditor - save', () => {
  it('shows "Saved", then closes the editor', async () => {
    const { props } = renderEditor();

    await userEvent.type(title(), 'My Title');
    await userEvent.type(content(), 'My Content');
    await userEvent.click(save());

    // Saved does nothing when pressed, and keeps the keyboard until the editor closes (My-Prompt-Manager-9lfg)
    const saved = await screen.findByRole('button', { name: 'Saved' });
    expect(saved).toHaveAttribute('aria-disabled', 'true');
    expect(saved).not.toBeDisabled();
    expect(props.onSubmit).toHaveBeenCalledWith({ title: 'My Title', content: 'My Content', category: 'Uncategorized' });
    expect(props.onClose).not.toHaveBeenCalled();
    await waitFor(() => { expect(props.onClose).toHaveBeenCalledTimes(1); }, EDITOR_LEAVES);
  });

  it(`closes ${String(MOTION.savedPause)} ms after "Saved" shows, not before`, async () => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const { props } = renderEditor();
    fireEvent.change(content(), { target: { value: 'My Content' } });

    await act(async () => { fireEvent.click(save()); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole('button', { name: 'Saved' })).toBeInTheDocument();

    await act(async () => { await vi.advanceTimersByTimeAsync(MOTION.savedPause - 1); });
    expect(props.onClose).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('gives the title the keyboard as it opens', () => {
    renderEditor();

    expect(title()).toHaveFocus();
  });

  it('gives the title the keyboard without scrolling to it: the sheet is still below the panel', () => {
    // A focus that scrolls would scroll the side panel's root, whose overflow includes the sheet
    // waiting below it, and the whole app would jump up at the first frame of the rise
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    try {
      renderEditor();

      expect(focus.mock.contexts).toContain(title());
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    } finally {
      focus.mockRestore();
    }
  });

  it('slides Save to the success color, with a check that pops, and presses with a spring', async () => {
    renderEditor();
    expect(save()).toHaveClass('transition-save', 'active:scale-94');

    await userEvent.type(content(), 'My Content');
    await userEvent.click(save());

    const saved = await screen.findByRole('button', { name: 'Saved' });
    expect(saved).toHaveClass('bg-success-subtle', 'text-success', 'transition-save');
    expect(saved.querySelector('svg')).toHaveClass('animate-pop-check');
  });

  it('closes at once after "Saved" under prefers-reduced-motion', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }));
    const { props } = renderEditor();

    await userEvent.type(content(), 'My Content');
    await userEvent.click(save());

    await waitFor(() => { expect(props.onClose).toHaveBeenCalledTimes(1); }, { timeout: 100 });
  });

  it.each([
    ['Cmd+S', '{Meta>}s{/Meta}'],
    ['Ctrl+S', '{Control>}s{/Control}']
  ])('saves with %s', async (_name, keys) => {
    const { props } = renderEditor();

    await userEvent.type(content(), 'Body');
    await userEvent.keyboard(keys);

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Uncategorized' });
    });
  });

  it('refuses empty content without submitting', async () => {
    const { props } = renderEditor();

    await userEvent.click(save());

    expect(await screen.findByText(/Content is required/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('shows the reason and stays open when the save is refused', async () => {
    const { props } = renderEditor({ onSubmit: vi.fn().mockRejectedValue(new Error('Storage is full')) });

    await userEvent.type(content(), 'Body');
    await userEvent.click(save());

    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Storage is full');
    expect(content()).toHaveValue('Body');
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('says there is nothing to save when an edit changes nothing', async () => {
    const { props } = renderEdit();

    await userEvent.click(save());

    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('No changes to save');
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  // My-Prompt-Manager-705w: a screen reader reads an alert out as it enters the page, not the same one left in
  // place, so each refusal puts a new one there (Text Input with Error, docs/DESIGN_GUIDELINES.md)
  it.each([
    { refusal: 'before any write, nothing changed', reason: 'No changes to save', open: () => renderEdit() },
    { refusal: 'by a write that fails', reason: 'Storage is full', open: () => renderEdit({ prompt: { ...prompt, content: 'Body, ' }, onSubmit: vi.fn().mockRejectedValue(new Error('Storage is full')) }) }
  ])('puts a new alert in the page at each refusal, of the same text too, the keyboard still on Save: refused $refusal', async ({ reason, open }) => {
    open();
    if (reason === 'Storage is full') {
      await userEvent.type(content(), 'more');
    }
    const button = save();
    act(() => { button.focus(); });

    const seen: HTMLElement[] = [];
    for (let press = 0; press < 3; press += 1) {
      await userEvent.keyboard('{Enter}');
      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent(reason);
        expect(seen).not.toContain(alert);
      }, { timeout: 3000 });
      seen.push(screen.getByRole('alert'));
      expect(button).toHaveAccessibleName('Save');
      expect(button).toHaveFocus();
    }
  });

  // An edit has no title to generate (create does): a blank one is refused here
  it('refuses a cleared title in an edit', async () => {
    const { props } = renderEdit();

    await userEvent.clear(title());
    await userEvent.click(save());

    expect(await screen.findByText(/Title is required/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  // My-Prompt-Manager-tsvu: the reasons under the Title and the Content are read out as the one above the fields is
  it('puts a new alert under the Title and one under the Content at each refusal, each field described by its own once, the keyboard still on Save', async () => {
    renderEdit();
    await userEvent.clear(title());
    await userEvent.clear(content());
    const button = save();
    act(() => { button.focus(); });

    const seen: HTMLElement[] = [];
    for (let press = 0; press < 3; press += 1) {
      await userEvent.keyboard('{Enter}');
      await waitFor(() => {
        const alerts = screen.getAllByRole('alert');
        expect(alerts.map(alert => alert.textContent)).toEqual(['Title is required', 'Content is required']);
        expect(alerts.filter(alert => seen.includes(alert))).toEqual([]);
      }, { timeout: 3000 });
      seen.push(...screen.getAllByRole('alert'));
      expect(title()).toHaveAccessibleDescription('Title is required');
      expect(content()).toHaveAccessibleDescription('Content is required');
      expect(button).toHaveFocus();
    }
  });

  // My-Prompt-Manager-tsvu: a key held is one refusal, not one per repeat (ignoreHeldEnter; a repeated Cmd/Ctrl+S)
  const clearBoth = async () => {
    await userEvent.clear(title());
    await userEvent.clear(content());
  };
  const required = ['Title is required', 'Content is required'];
  const nothing = () => Promise.resolve();
  it.each([
    { held: 'Enter', from: 'Save', control: save, press: '{Enter}', hold: '{Enter>4/}', refused: 'the Title and the Content cleared', clear: clearBoth, reasons: required },
    { held: 'Enter', from: 'the Title', control: title, press: '{Enter}', hold: '{Enter>4/}', refused: 'the Title and the Content cleared', clear: clearBoth, reasons: required },
    { held: 'Enter', from: 'Save', control: save, press: '{Enter}', hold: '{Enter>4/}', refused: 'nothing changed', clear: nothing, reasons: ['No changes to save'] },
    { held: 'Enter', from: 'the Title', control: title, press: '{Enter}', hold: '{Enter>4/}', refused: 'nothing changed', clear: nothing, reasons: ['No changes to save'] },
    { held: 'Cmd+S', from: 'the Content', control: content, press: '{Meta>}s{/Meta}', hold: '{Meta>}{s>4/}{/Meta}', refused: 'the Title and the Content cleared', clear: clearBoth, reasons: required },
    { held: 'Ctrl+S', from: 'the Content', control: content, press: '{Control>}s{/Control}', hold: '{Control>}{s>4/}{/Control}', refused: 'nothing changed', clear: nothing, reasons: ['No changes to save'] }
  ])('refuses the save once while $held is held on $from, $refused; let go and pressed again, it is a new refusal, a new alert', async ({ control, press, hold, clear, reasons }) => {
    renderEdit();
    await clear();
    act(() => { control().focus(); });
    const readOut = alertsReadOut();

    await userEvent.keyboard(hold);
    expect(readOut()).toEqual(reasons);

    await userEvent.keyboard(press);
    await waitFor(() => { expect(readOut()).toEqual([...reasons, ...reasons]); });
    expect(control()).toHaveFocus();
  });

  it.each([
    ['Cmd+S', '{Meta>}{s>4/}{/Meta}'],
    ['Ctrl+S', '{Control>}{s>4/}{/Control}']
  ])("keeps every repeat of a held %s from Chrome's own Save dialog", async (_shortcut, hold) => {
    renderEdit();
    const prevented: boolean[] = [];
    const listener = (event: KeyboardEvent) => { if (event.key === 's') { prevented.push(event.defaultPrevented); } };
    window.addEventListener('keydown', listener);
    onTestFinished(() => { window.removeEventListener('keydown', listener); });
    act(() => { content().focus(); });

    await userEvent.keyboard(hold);

    expect(prevented).toEqual([true, true, true, true]);
    expect(content()).toHaveValue('Body');
  });

  it.each([
    ['Enter on Save', async () => { act(() => { save().focus(); }); await userEvent.keyboard('{Enter}'); }],
    ['Cmd+S in the Content', async () => { act(() => { content().focus(); }); await userEvent.keyboard('{Meta>}s{/Meta}'); }],
    ['a press on Save with the pointer', async () => { await userEvent.click(save()); }]
  ])('an Enter held in the Content still adds a line break at each repeat, after a save refused by %s', async (_how, refuse) => {
    renderEditor();
    await refuse();
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Content is required');
    act(() => { content().focus(); });

    await userEvent.keyboard('{Enter>4/}');

    expect(content()).toHaveValue('\n\n\n\n');
  });

  it('shows the reason under the Content again, but no alert, as Write a new prompt instead brings the fields back: it was read out at the refusal; the next refusal is an alert', async () => {
    renderEditor();
    await userEvent.click(save());
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Content is required');

    await userEvent.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    expect(screen.queryByText('Content is required')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Write a new prompt instead' }));

    expect(screen.getByText('Content is required')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(content()).toHaveAccessibleDescription('Content is required');

    await userEvent.click(save());
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Content is required');
  });
});

// My-Prompt-Manager-9lfg: while its save runs, the editor follows the Loading State of
// docs/DESIGN_GUIDELINES.md, as the Category sheet does (f4r4, shn5): Save shows the spinner and
// "Saving…", Cancel and the other buttons wait with it, aria-disabled and never disabled, and the
// fields are read-only. Each keeps the keyboard at full strength, and a press or a key does nothing
describe('PromptEditor while its save runs', () => {
  // A save still held when its test ends: React entangles every later transition with a pending
  // action, so a test that fails before it lets one go would hold the next tests' too
  const unsettled = new Set<() => void>();

  /** A save that ends when the test chooses: it works, or it is refused */
  const heldSave = () => {
    let settle: () => void = () => undefined;
    let refuse: (error: Error) => void = () => undefined;
    const onSubmit = vi.fn(() => new Promise<void>((resolve, reject) => { settle = resolve; refuse = reject; unsettled.add(resolve); }));
    return { onSubmit, resolve: () => { settle(); }, reject: (error: Error) => { refuse(error); } };
  };

  // The decoder mocked by the Share code test, restored after it
  let decodeSpy: { mockRestore: () => void } | null = null;

  afterEach(() => {
    unsettled.forEach((settle) => { settle(); });
    unsettled.clear();
    vi.useRealTimers();
    decodeSpy?.mockRestore();
    decodeSpy = null;
  });

  it('keeps the keyboard on Save while the save runs: the spinner and "Saving…", aria-disabled and never disabled, at full strength; Enter, a press or Cmd+S saves nothing more', async () => {
    const held = heldSave();
    renderEditor({ onSubmit: held.onSubmit });
    await userEvent.type(content(), 'Body');

    // A keyboard user on Save, Enter
    const button = save();
    act(() => { button.focus(); });
    await userEvent.keyboard('{Enter}');

    expect(await screen.findByRole('button', { name: 'Saving…' })).toBe(button);
    expect(button).toHaveFocus();
    expectWaiting(button);
    const spinner = button.querySelector('.animate-spin');
    expect(spinner).not.toBeNull();
    expect(spinner).toHaveAttribute('aria-hidden', 'true');
    // Busy, not unavailable: it keeps its full colors
    expect(button).toHaveClass('bg-accent', 'text-on-accent');

    await userEvent.keyboard('{Enter}');
    act(() => { button.click(); });
    await userEvent.keyboard('{Meta>}s{/Meta}');
    expect(held.onSubmit).toHaveBeenCalledTimes(1);
    expect(button).toHaveFocus();

    // Saved: still pressed in vain, the keyboard still on it until the editor closes
    await act(async () => { held.resolve(); await Promise.resolve(); });
    expect(await screen.findByRole('button', { name: 'Saved' })).toBe(button);
    expectWaiting(button);
    expect(button.querySelector('.animate-spin')).toBeNull();
    expect(button).toHaveFocus();
    // The presses while it was busy were dropped, not queued behind the save: none saves once it has ended
    expect(held.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('makes Cancel and Delete prompt wait with Save, aria-disabled at full strength, the keyboard kept on them; Enter on them or Escape neither leaves nor asks', async () => {
    const held = heldSave();
    const { props } = renderEdit({ onSubmit: held.onSubmit });
    await userEvent.type(content(), ' more');
    await userEvent.click(save());
    await screen.findByRole('button', { name: 'Saving…' });

    for (const name of ['Cancel', 'Delete prompt']) {
      const button = screen.getByRole('button', { name });
      expectWaiting(button);
      expect(button.querySelector('.animate-spin')).toBeNull();
      act(() => { button.focus(); });
      await userEvent.keyboard('{Enter}');
      expect(button).toHaveFocus();
    }
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(props.onDelete).not.toHaveBeenCalled();
    expect(held.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('makes the title and the text read-only, and the Category chips, New category and "Paste a Share code" wait, none disabled or dimmed, the keyboard kept in them; typing, an arrow or a press changes nothing', async () => {
    const held = heldSave();
    renderEditor({ onSubmit: held.onSubmit });
    await userEvent.type(title(), 'Notes');
    await userEvent.type(content(), 'Body');

    // Cmd+S from the title: the title keeps the keyboard, read-only
    await userEvent.click(title());
    await userEvent.keyboard('{Meta>}s{/Meta}');
    await screen.findByRole('button', { name: 'Saving…' });
    expect(title()).toHaveFocus();
    expectReadOnly(title());
    await userEvent.keyboard('x');
    expect(title()).toHaveValue('Notes');

    expectReadOnly(content());
    act(() => { content().focus(); });
    await userEvent.keyboard('y');
    expect(content()).toHaveValue('Body');
    expect(content()).toHaveFocus();

    expect(categoryGroup()).toHaveAttribute('aria-disabled', 'true');
    for (const radio of within(categoryGroup()).getAllByRole('radio')) {
      expectWaiting(radio);
    }
    act(() => { chip('Uncategorized').focus(); });
    await userEvent.keyboard('{ArrowRight}');
    expect(chip('Uncategorized')).toHaveFocus();
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    act(() => { chip('Work').click(); });
    expect(chip('Work')).toHaveAttribute('aria-checked', 'false');

    for (const name of ['New category', 'Paste a Share code']) {
      const button = screen.getByRole('button', { name });
      expectWaiting(button);
      act(() => { button.focus(); });
      await userEvent.keyboard('{Enter}');
      expect(button).toHaveFocus();
    }
    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Share code')).not.toBeInTheDocument();
    expect(held.onSubmit).toHaveBeenCalledTimes(1);
    expect(held.onSubmit).toHaveBeenCalledWith({ title: 'Notes', content: 'Body', category: 'Uncategorized' });
  });

  it('frees every control as Save shows why when the save fails, the keyboard still on Save', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('Storage is full'));
    renderEditor({ onSubmit });
    await userEvent.type(content(), 'Body');

    const button = save();
    act(() => { button.focus(); });
    await userEvent.keyboard('{Enter}');

    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Storage is full');
    expect(button).toHaveAccessibleName('Save');
    expect(button).toHaveFocus();
    for (const control of [button, screen.getByRole('button', { name: 'Cancel' }), chip('Work')]) {
      expect(control).not.toHaveAttribute('aria-disabled');
      expect(control).not.toHaveClass('cursor-wait');
    }
    expect(content()).not.toHaveAttribute('readonly');
    expect(content()).toHaveValue('Body');
  });

  it(`holds Save busy until ${String(RETRY_FAILURE_HOLD_MS)} ms after the press when the save fails at once: the reason then shows with the idle Save`, async () => {
    vi.useFakeTimers();
    renderEditor({ onSubmit: vi.fn().mockRejectedValue(new Error('Storage is full')) });
    fireEvent.change(content(), { target: { value: 'Body' } });

    const button = save();
    act(() => { button.focus(); });
    await act(async () => { button.click(); await vi.advanceTimersByTimeAsync(0); });
    expect(button).toHaveAccessibleName('Saving…');

    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });
    // Busy over the failure, which waits for the idle Save
    expect(button).toHaveAccessibleName('Saving…');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByRole('alert')).toHaveTextContent('Storage is full');
    expect(button).toHaveAccessibleName('Save');
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(button).toHaveFocus();
  });

  it(`holds Save busy until ${String(RETRY_FAILURE_HOLD_MS)} ms after the new Category it waited for is created when the save then fails at once: the hold counts from the write, not the press`, async () => {
    vi.useFakeTimers();
    const onSubmit = vi.fn().mockRejectedValue(new Error('Storage is full'));
    const { create } = renderWithHeldCreate({ onSubmit });
    fireEvent.change(content(), { target: { value: 'Body' } });
    act(() => { screen.getByRole('button', { name: 'New category' }).click(); });
    fireEvent.change(newCategoryName(), { target: { value: 'Research' } });
    await act(async () => { fireEvent.keyDown(newCategoryName(), { key: 'Enter' }); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeInTheDocument();

    const button = save();
    await act(async () => { button.click(); await vi.advanceTimersByTimeAsync(0); });
    expect(button).toHaveAccessibleName('Saving…');

    // The create outlasts a hold counted from the press
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * RETRY_FAILURE_HOLD_MS); });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(button).toHaveAccessibleName('Saving…');

    await act(async () => { create.settle(); await vi.advanceTimersByTimeAsync(0); });
    expect(onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Research' });

    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });
    // Busy over the failure, which waits for the idle Save
    expect(button).toHaveAccessibleName('Saving…');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByRole('alert')).toHaveTextContent('Storage is full');
    expect(button).toHaveAccessibleName('Save');
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
  });

  it('ends the busy state of a save that works at once: Saved, with no hold', async () => {
    vi.useFakeTimers();
    const { props } = renderEditor();
    fireEvent.change(content(), { target: { value: 'Body' } });

    const button = save();
    await act(async () => { button.click(); await vi.advanceTimersByTimeAsync(0); });

    expect(props.onSubmit).toHaveBeenCalledTimes(1);
    expect(button).toHaveAccessibleName('Saved');
  });

  it('keeps the Share code read-only, not disabled, while it is imported', async () => {
    decodeSpy = vi.spyOn(promptEncoder, 'decode').mockReturnValue({ title: 'Shared Title', content: 'Shared Content', category: 'Work' });
    const held = heldSave();
    renderEditor({ onSubmit: held.onSubmit });
    await userEvent.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await userEvent.type(screen.getByLabelText('Share code'), 'code');
    await screen.findByText('Share code opened');

    await userEvent.click(save());
    await screen.findByRole('button', { name: 'Saving…' });

    expectReadOnly(screen.getByLabelText('Share code'));
    expectWaiting(screen.getByRole('button', { name: 'Write a new prompt instead' }));
    for (const radio of within(categoryGroup()).getAllByRole('radio')) {
      expectWaiting(radio);
    }
  });

  // My-Prompt-Manager-l5g8: "This looks familiar" leaves as the save starts, and Keep both with it.
  // The text is 87% like a Prompt of the Library, so the callout shows once typing pauses
  const familiar: Prompt[] = [{ ...prompt, id: 'summarize', title: 'Summarize an article', content: 'Summarize this article in three bullets.', category: 'Uncategorized' }];
  const FAMILIAR_TEXT = 'Summarize this article in three bullets. Extra';

  it('gives the keyboard to Save when Cmd+S is pressed on Keep both: the callout leaves as the save starts, and no commit leaves the keyboard on the document or a removed element, through Saved', async () => {
    const held = heldSave();
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(
      <PromptEditor categories={[...categories]} library={familiar} onSubmit={held.onSubmit} onClose={vi.fn()} />
    ));
    await userEvent.click(content());
    await userEvent.paste(FAMILIAR_TEXT);
    const keepBoth = await screen.findByRole('button', { name: 'Keep both' });
    act(() => { keepBoth.focus(); });
    keyboard.start();

    await userEvent.keyboard('{Meta>}s{/Meta}');

    const busy = await screen.findByRole('button', { name: 'Saving…' });
    expect(screen.queryByRole('region', { name: 'This looks familiar' })).not.toBeInTheDocument();
    expect(busy).toHaveFocus();
    expect(held.onSubmit).toHaveBeenCalledTimes(1);
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: FAMILIAR_TEXT, category: 'Uncategorized' });

    await act(async () => { held.resolve(); await Promise.resolve(); });
    expect(await screen.findByRole('button', { name: 'Saved' })).toBe(busy);
    expect(busy).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('leaves the keyboard on Save when the save Cmd+S started from Keep both fails: the reason above the fields, and "This looks familiar" back', async () => {
    const held = heldSave();
    renderEditor({ library: familiar, onSubmit: held.onSubmit });
    await userEvent.click(content());
    await userEvent.paste(FAMILIAR_TEXT);
    const keepBoth = await screen.findByRole('button', { name: 'Keep both' });
    act(() => { keepBoth.focus(); });
    await userEvent.keyboard('{Control>}s{/Control}');
    const busy = await screen.findByRole('button', { name: 'Saving…' });
    expect(busy).toHaveFocus();

    await act(async () => { held.reject(new Error('Storage is full')); await Promise.resolve(); });

    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Storage is full');
    expect(busy).toHaveAccessibleName('Save');
    expect(busy).toHaveFocus();
    expect(screen.getByRole('region', { name: 'This looks familiar' })).toBeInTheDocument();
  });

  // My-Prompt-Manager-dhv0: a new Category row opened before the save waits with the rest of the editor
  it('makes the open new-Category row wait: its name read-only, Change color, Add and its Cancel aria-disabled, none dimmed, the keyboard kept in them; Enter, typing, a press or Escape creates nothing, changes nothing and leaves the row open', async () => {
    const held = heldSave();
    const { props } = renderEditor({ onSubmit: held.onSubmit });
    await userEvent.type(content(), 'Body');
    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(screen.getByLabelText('New category name'), 'Research');
    const colorName = screen.getByRole('button', { name: /^Change color/ }).getAttribute('aria-label');

    // Cmd+S from the name: the save starts, and the name keeps the keyboard
    await userEvent.keyboard('{Meta>}s{/Meta}');
    await screen.findByRole('button', { name: 'Saving…' });
    const name = screen.getByLabelText('New category name');
    expect(name).toHaveFocus();

    // Enter in it creates no Category: the chip chosen stays the Category the save writes
    await userEvent.keyboard('{Enter}');
    expect(props.onCreateCategory).not.toHaveBeenCalled();
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    expectReadOnly(name);
    await userEvent.keyboard('x');
    expect(name).toHaveValue('Research');
    expect(name).toHaveFocus();

    for (const button of [
      screen.getByRole('button', { name: /^Change color/ }),
      screen.getByRole('button', { name: 'Add' }),
      screen.getByRole('button', { name: 'Cancel new category' })
    ]) {
      expectWaiting(button);
      expect(button.querySelector('.animate-spin')).toBeNull();
      act(() => { button.focus(); });
      await userEvent.keyboard('{Enter}');
      expect(button).toHaveFocus();
      act(() => { button.click(); });
    }
    expect(screen.getByRole('button', { name: /^Change color/ })).toHaveAttribute('aria-label', colorName);

    act(() => { name.focus(); });
    await userEvent.keyboard('{Escape}');
    expect(name).toBeInTheDocument();
    expect(name).toHaveFocus();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    expect(props.onCreateCategory).not.toHaveBeenCalled();
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    expect(props.onClose).not.toHaveBeenCalled();
    expect(held.onSubmit).toHaveBeenCalledTimes(1);
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Uncategorized' });
  });

  it('frees the new-Category row with the rest as Save shows why the save failed: the name as typed, the keyboard in it, and Enter then creates the Category', async () => {
    const held = heldSave();
    const { props } = renderEditor({ onSubmit: held.onSubmit });
    await userEvent.type(content(), 'Body');
    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(screen.getByLabelText('New category name'), 'Research');
    await userEvent.keyboard('{Meta>}s{/Meta}');
    await screen.findByRole('button', { name: 'Saving…' });

    await act(async () => { held.reject(new Error('Storage is full')); await Promise.resolve(); });

    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Storage is full');
    const name = screen.getByLabelText('New category name');
    expect(name).not.toHaveAttribute('readonly');
    expect(name).toHaveValue('Research');
    expect(name).toHaveFocus();
    for (const button of [screen.getByRole('button', { name: /^Change color/ }), screen.getByRole('button', { name: 'Add' }), screen.getByRole('button', { name: 'Cancel new category' })]) {
      expect(button).not.toHaveAttribute('aria-disabled');
      expect(button).not.toHaveClass('cursor-wait');
    }
    await userEvent.keyboard('{Enter}');

    expect(props.onCreateCategory).toHaveBeenCalledTimes(1);
    expect(props.onCreateCategory).toHaveBeenCalledWith(expect.objectContaining({ name: 'Research' }));
    await waitFor(() => { expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument(); });
  });

  // My-Prompt-Manager-i5wa: a new Category the row was creating when Save was pressed. The save waits for
  // it, then writes it: the chosen chip is the Category the save writes, during the save and after
  /** The row's create started with Enter, then Save pressed with the pointer while it runs */
  const saveWhileCreating = async (held: ReturnType<typeof heldSave>) => {
    const view = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.type(content(), 'Body');
    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(newCategoryName(), 'Research');
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Adding…' });
    await userEvent.click(save());
    const busy = await screen.findByRole('button', { name: 'Saving…' });
    return { ...view, busy };
  };

  it('waits for the new Category the row is creating when Save is pressed, then saves the Prompt in it, its chip chosen: the chip chosen is the Category written, through Saving… and Saved', async () => {
    const held = heldSave();
    const { create, busy, props } = await saveWhileCreating(held);
    expect(busy).toHaveFocus();

    // The save waits for the Category: nothing written, the chip chosen the one at the press, Add busy at full strength
    expect(held.onSubmit).not.toHaveBeenCalled();
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    const add = screen.getByRole('button', { name: 'Adding…' });
    expectWaiting(add);
    expect(add.querySelector('.animate-spin')).not.toBeNull();
    expect(add).toHaveClass('bg-accent', 'text-on-accent');

    // The Category created during the save: its chip chosen, the save writing it, the keyboard still on Save
    await act(async () => { create.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Research' });
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    expect(busy).toHaveAccessibleName('Saving…');
    expect(busy).toHaveFocus();

    // Saved, then the editor closes: the chip chosen still the Category written
    await act(async () => { held.resolve(); await Promise.resolve(); });
    expect(await screen.findByRole('button', { name: 'Saved' })).toBe(busy);
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => { expect(props.onClose).toHaveBeenCalledTimes(1); }, EDITOR_LEAVES);
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    expect(held.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('never shows Saved while the row is creating its Category, so no create ends while Saved shows: the save let go first still waits, then saves the Category created', async () => {
    const held = heldSave();
    const { create, busy } = await saveWhileCreating(held);

    // Let go of the save first, as a create slower than the write: nothing to let go, the save waits
    await act(async () => { held.resolve(); await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: 'Saved' })).not.toBeInTheDocument();
    expect(busy).toHaveAccessibleName('Saving…');
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');

    await act(async () => { create.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Research' });
    await act(async () => { held.resolve(); await Promise.resolve(); });
    expect(await screen.findByRole('button', { name: 'Saved' })).toBe(busy);
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'false');
  });

  it('waits the same way for a save started with Cmd+S from the name while the Category is created: the name keeps the keyboard, then the chip of the Category created takes it as the row closes, never on the document, and the save writes it', async () => {
    const held = heldSave();
    const keyboard = keyboardAtCommits();
    const { create } = renderWithHeldCreate({ onSubmit: held.onSubmit }, keyboard.wrap);
    await userEvent.type(content(), 'Body');
    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(newCategoryName(), 'Research');
    keyboard.start();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Adding…' });

    await userEvent.keyboard('{Meta>}s{/Meta}');
    const busy = await screen.findByRole('button', { name: 'Saving…' });
    expect(newCategoryName()).toHaveFocus();
    expect(held.onSubmit).not.toHaveBeenCalled();

    await act(async () => { create.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Research' });
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    // The chip waits with the rest of the editor, aria-disabled, and has the keyboard
    expect(chip('Research')).toHaveFocus();
    expectWaiting(chip('Research'));
    expect(busy).toHaveAccessibleName('Saving…');

    await act(async () => { held.resolve(); await Promise.resolve(); });
    expect(await screen.findByRole('button', { name: 'Saved' })).toBe(busy);
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('stops the save before any write when the Category the row was creating is refused: its reason in the row, the idle Save with the keyboard, the chip chosen unchanged, the row live again', async () => {
    const held = heldSave();
    const { create, busy, props } = await saveWhileCreating(held);

    await act(async () => { create.refuse(new Error('Category with name "Research" already exists')); await Promise.resolve(); });

    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Category with name "Research" already exists');
    await waitFor(() => { expect(busy).toHaveAccessibleName('Save'); }, { timeout: 3000 });
    expect(busy).not.toHaveAttribute('aria-disabled');
    expect(busy).toHaveFocus();
    expect(held.onSubmit).not.toHaveBeenCalled();
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    expect(newCategoryName()).toHaveValue('Research');
    expect(newCategoryName()).not.toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'Add' })).not.toHaveAttribute('aria-disabled');
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('waits for the new Category the import\'s chips are creating, then imports the shared Prompt into it', async () => {
    decodeSpy = vi.spyOn(promptEncoder, 'decode').mockReturnValue({ title: 'Shared Title', content: 'Shared Content', category: 'Work' });
    const held = heldSave();
    const { create } = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await userEvent.type(screen.getByLabelText('Share code'), 'code');
    await screen.findByText('Share code opened');
    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(newCategoryName(), 'Research');
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Adding…' });

    await userEvent.click(save());
    await screen.findByRole('button', { name: 'Saving…' });
    expect(held.onSubmit).not.toHaveBeenCalled();
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');

    await act(async () => { create.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: 'Shared Title', content: 'Shared Content', category: 'Research' });
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
  });

  it('does not make an import wait for a Category the written Prompt\'s row is creating: the shared Prompt goes into the Category its chips chose', async () => {
    decodeSpy = vi.spyOn(promptEncoder, 'decode').mockReturnValue({ title: 'Shared Title', content: 'Shared Content', category: 'Work' });
    const held = heldSave();
    const { create } = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(newCategoryName(), 'Research');
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Adding…' });

    // The row's create still runs as the user turns to a Share code, chooses a Category and imports it.
    // A chip chosen first lets React run the effects of the commit that opened the code: a press right
    // after that commit could run the action of the render before, which has no code to import
    await userEvent.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await userEvent.type(screen.getByLabelText('Share code'), 'code');
    await screen.findByText('Share code opened');
    await userEvent.click(chip('Personal'));
    await userEvent.click(save());

    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: 'Shared Title', content: 'Shared Content', category: 'Personal' });
    await act(async () => { create.settle(); await Promise.resolve(); });
    expect(chip('Personal')).toHaveAttribute('aria-checked', 'true');
  });

  /** Opens the row, types `name` and starts its create with Enter; resolves once Add is busy */
  const createInRow = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    await userEvent.type(newCategoryName(), name);
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Adding…' });
  };

  it('saves the chip chosen after a Category the row created: a create that has ended holds no later save', async () => {
    const held = heldSave();
    const { create } = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.type(content(), 'Body');
    await createInRow('Research');
    await act(async () => { create.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument(); });
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');

    // Another chip chosen, then Save: it writes that chip
    await userEvent.click(chip('Work'));
    await userEvent.click(save());

    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Work' });
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
  });

  it('saves after a Category the row could not create: a refused create stops no later save', async () => {
    const held = heldSave();
    const { create } = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.type(content(), 'Body');
    await createInRow('Research');
    await act(async () => { create.refuse(new Error('Category with name "Research" already exists')); await Promise.resolve(); });
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('already exists');
    expect(screen.getByRole('button', { name: 'Add' })).not.toHaveAttribute('aria-disabled');

    await userEvent.click(save());

    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Uncategorized' });
  });

  // My-Prompt-Manager-n0fr: a chip picked while the row creates its Category is the user's last choice,
  // which the save that waits for that create writes
  it('waits for the Category the row is creating, then saves the chip picked meanwhile: the Category created joins unchosen, the chip chosen the Category written through Saving… and Saved', async () => {
    const held = heldSave();
    const { create, props } = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.type(content(), 'Body');
    await createInRow('Research');
    await userEvent.click(chip('Work'));
    await userEvent.click(save());
    const busy = await screen.findByRole('button', { name: 'Saving…' });
    expect(held.onSubmit).not.toHaveBeenCalled();

    await act(async () => { create.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Work' });
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Research')).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    expect(busy).toHaveAccessibleName('Saving…');

    await act(async () => { held.resolve(); await Promise.resolve(); });
    expect(await screen.findByRole('button', { name: 'Saved' })).toBe(busy);
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => { expect(props.onClose).toHaveBeenCalledTimes(1); }, EDITOR_LEAVES);
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Research')).toHaveAttribute('aria-checked', 'false');
    expect(held.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('stops the save before any write when the Category it waited for is refused, a chip picked meanwhile still chosen: the next Save writes that chip', async () => {
    const held = heldSave();
    const { create } = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.type(content(), 'Body');
    await createInRow('Research');
    await userEvent.click(chip('Work'));
    await userEvent.click(save());
    const busy = await screen.findByRole('button', { name: 'Saving…' });

    await act(async () => { create.refuse(new Error('Category with name "Research" already exists')); await Promise.resolve(); });

    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('Category with name "Research" already exists');
    // The action drawn to its end before the next press ("Time and load" in docs/TESTING.md)
    await waitFor(() => { expect(busy).toHaveAccessibleName('Save'); }, { timeout: 3000 });
    expect(held.onSubmit).not.toHaveBeenCalled();
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(save());
    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Work' });
  });

  it('waits for the Category the import\'s row is creating, then imports into the chip picked meanwhile', async () => {
    decodeSpy = vi.spyOn(promptEncoder, 'decode').mockReturnValue({ title: 'Shared Title', content: 'Shared Content', category: 'Work' });
    const held = heldSave();
    const { create } = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await userEvent.type(screen.getByLabelText('Share code'), 'code');
    await screen.findByText('Share code opened');
    await createInRow('Research');
    await userEvent.click(chip('Personal'));
    await userEvent.click(save());
    await screen.findByRole('button', { name: 'Saving…' });
    expect(held.onSubmit).not.toHaveBeenCalled();

    await act(async () => { create.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: 'Shared Title', content: 'Shared Content', category: 'Personal' });
    expect(chip('Personal')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Research')).toHaveAttribute('aria-checked', 'false');
  });

  it('waits, in an edit, for a new Category that is its only change, then writes it: never "No changes to save"', async () => {
    const held = heldSave();
    const { create } = renderWithHeldCreate({ prompt, onDelete: vi.fn(), onSubmit: held.onSubmit });
    await createInRow('Research');

    await userEvent.click(save());
    await screen.findByRole('button', { name: 'Saving…' });
    expect(screen.queryByText('No changes to save')).not.toBeInTheDocument();
    expect(held.onSubmit).not.toHaveBeenCalled();

    await act(async () => { create.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: 'Meeting Notes', content: 'Body', category: 'Research' });
    expect(screen.queryByText('No changes to save')).not.toBeInTheDocument();
    expect(chip('Research')).toHaveAttribute('aria-checked', 'true');
  });

  it('does not wait for a create whose chips have left: after a turn to a Share code and back, Save writes the chip chosen, and that create, ending later, chooses no chip', async () => {
    const held = heldSave();
    const { create } = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.type(content(), 'Body');
    await createInRow('Research');

    // The written Prompt's chips leave and come back, their row closed: no row shows the create
    await userEvent.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await userEvent.click(screen.getByRole('button', { name: 'Write a new prompt instead' }));
    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    await userEvent.click(save());

    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Uncategorized' });

    // The create ends during the save: its Category joins the chips, not chosen
    await act(async () => { create.settle(); await Promise.resolve(); });
    expect(chip('Research')).toHaveAttribute('aria-checked', 'false');
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    await act(async () => { held.resolve(); await Promise.resolve(); });
    await screen.findByRole('button', { name: 'Saved' });
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
  });

  it('waits only for the create its row shows: of two creates across a turn to a Share code and back, the save writes the second, and the first, ending while Saved shows, chooses no chip', async () => {
    const held = heldSave();
    const { creates } = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.type(content(), 'Body');
    await createInRow('First');
    await userEvent.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await userEvent.click(screen.getByRole('button', { name: 'Write a new prompt instead' }));
    await createInRow('Second');

    await userEvent.click(save());
    await screen.findByRole('button', { name: 'Saving…' });
    expect(held.onSubmit).not.toHaveBeenCalled();
    await act(async () => { creates.get('Second')?.settle(); await Promise.resolve(); });
    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: '', content: 'Body', category: 'Second' });
    await act(async () => { held.resolve(); await Promise.resolve(); });
    await screen.findByRole('button', { name: 'Saved' });

    // The first create ends while Saved shows: the chip chosen stays the Category written
    await act(async () => { creates.get('First')?.settle(); await Promise.resolve(); });
    expect(chip('Second')).toHaveAttribute('aria-checked', 'true');
    expect(chip('First')).toHaveAttribute('aria-checked', 'false');
    expect(held.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('does not wait for a create whose import chips left with the Share code cleared: pasted again, Import writes the chip chosen, and that create, ending later, chooses no chip', async () => {
    decodeSpy = vi.spyOn(promptEncoder, 'decode').mockReturnValue({ title: 'Shared Title', content: 'Shared Content', category: 'Work' });
    const held = heldSave();
    const { create } = renderWithHeldCreate({ onSubmit: held.onSubmit });
    await userEvent.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await userEvent.type(screen.getByLabelText('Share code'), 'code');
    await screen.findByText('Share code opened');
    await createInRow('Research');

    // The code cleared takes the import's chips away with their row, with no change of mode; pasted again, they come back
    await userEvent.clear(screen.getByLabelText('Share code'));
    expect(screen.queryByLabelText('New category name')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Share code'), 'code');
    await screen.findByText('Share code opened');
    // A chip chosen first lets React run the effects of the commit that opened the code (as above)
    await userEvent.click(chip('Personal'));
    await userEvent.click(save());

    await waitFor(() => { expect(held.onSubmit).toHaveBeenCalledTimes(1); });
    expect(held.onSubmit).toHaveBeenCalledWith({ title: 'Shared Title', content: 'Shared Content', category: 'Personal' });
    await act(async () => { create.settle(); await Promise.resolve(); });
    expect(chip('Personal')).toHaveAttribute('aria-checked', 'true');
    expect(chip('Research')).toHaveAttribute('aria-checked', 'false');
  });
});

describe('PromptEditor - Cancel', () => {
  it('leaves at once when nothing changed', async () => {
    const { props } = renderEditor();

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks before discarding changes, on Cancel and on Escape', async () => {
    const { props } = renderEdit();

    await userEvent.type(content(), ' more');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(content()).toHaveValue('Body more');

    await userEvent.click(content());
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Discard changes?' })).getByRole('button', { name: 'Discard' }));

    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('counts a new Category choice as a change', async () => {
    renderEditor();

    await userEvent.click(chip('Work'));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
  });

  // My-Prompt-Manager-yvip: the editor's own Escape holds its repeats back until it is let go, as the new
  // Category row's does. From Keep editing they closed "Discard changes?" through the dialog's Escape, the
  // keyboard back in the field, and the next one asked again
  it.each([['the title', title], ['the Content', content]] as const)('asks "Discard changes?" once when Escape is held in %s, a change typed: the repeats leave it open, Keep editing with the keyboard, until the key is let go; the next Escape closes it alone', async (_field, field) => {
    const { props } = renderEdit();
    await userEvent.type(content(), ' more');
    act(() => { field().focus(); });

    fireEvent.keyDown(field(), { key: 'Escape' });
    const confirmation = screen.getByRole('dialog', { name: 'Discard changes?' });
    const keepEditing = within(confirmation).getByRole('button', { name: 'Keep editing' });
    expect(keepEditing).toHaveFocus();
    autoRepeat('Escape', () => {
      // The same dialog: never closed, nor asked again
      expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBe(confirmation);
      expect(keepEditing).toHaveFocus();
    });
    letGo('Escape');

    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBe(confirmation);
    expect(props.onClose).not.toHaveBeenCalled();

    // Let go, the next Escape is the dialog's: it closes it alone, the keyboard back in the field
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
    expect(content()).toHaveValue('Body more');
    expect(props.onClose).not.toHaveBeenCalled();
  });

  // My-Prompt-Manager-yvip: with nothing changed, Escape closes the editor, and the Library gives the keyboard
  // to the card's Edit; the repeats went from there to the window, where the Notification closes on Escape
  it('closes once when Escape is held in the title with nothing changed: the repeats, from where the keyboard lands, reach neither the editor nor the window until the key is let go', () => {
    const landing = document.createElement('button');
    document.body.append(landing);
    const heardByTheWindow = vi.fn();
    const { props } = renderEdit({ onClose: vi.fn(() => { landing.focus(); }) });
    act(() => { title().focus(); });
    window.addEventListener('keydown', heardByTheWindow);

    try {
      fireEvent.keyDown(title(), { key: 'Escape' });
      expect(props.onClose).toHaveBeenCalledTimes(1);
      expect(landing).toHaveFocus();
      autoRepeat('Escape', () => {
        expect(props.onClose).toHaveBeenCalledTimes(1);
        expect(landing).toHaveFocus();
      });
      letGo('Escape');
    } finally {
      window.removeEventListener('keydown', heardByTheWindow);
      landing.remove();
    }

    expect(heardByTheWindow).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

// My-Prompt-Manager-apyz: a floating Notification lay over Cancel, the heading and Save at 320px
describe('PromptEditor - the room of a Notification under its bar', () => {
  const pill = (
    <div data-testid="toast" role="status">
      Category created <button type="button">Undo</button>
    </div>
  );

  it('given a Notification, holds it between the bar and the form, the scroll line under both', () => {
    renderEditor({ notification: pill });

    const room = screen.getByTestId('editor-notification');
    const bar = screen.getByRole('banner');
    expect(room).toContainElement(screen.getByTestId('toast'));
    expect(bar).not.toContainElement(room);
    expect(within(bar).getAllByRole('button').map((button) => button.textContent)).toEqual(['Cancel', 'Save']);
    expect(bar.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(room.compareDocumentPosition(title()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 16px from each side at its widest, 12px under it; the line that shows once the editor scrolls is
    // under the room, where the form scrolls away
    expect(room).toHaveClass('flex-none', 'px-4', 'pb-3');
    expect(room.parentElement).toBe(bar.parentElement);
    expect(room.parentElement).toHaveClass('shrink-0', 'border-b', 'border-transparent', 'scroll-edge-top');
    expect(bar).not.toHaveClass('scroll-edge-top');
  });

  it('with no Notification on screen, takes no room; left out, has none', () => {
    const { rerender, props } = renderEditor({ notification: null });

    expect(screen.getByTestId('editor-notification')).toBeEmptyDOMElement();
    expect(screen.getByTestId('editor-notification')).toHaveClass('empty:hidden');

    rerender(<PromptEditor {...props} notification={undefined} />);
    expect(screen.queryByTestId('editor-notification')).not.toBeInTheDocument();
  });

  it('leaves an Escape from the Notification to it: the editor neither asks nor closes', async () => {
    const { props } = renderEditor({ notification: pill });
    await userEvent.type(content(), 'A change');
    const undo = within(screen.getByTestId('editor-notification')).getByRole('button', { name: 'Undo' });
    const heardByTheWindow = vi.fn();
    window.addEventListener('keydown', heardByTheWindow);

    try {
      act(() => { undo.focus(); });
      await userEvent.keyboard('{Escape}');
    } finally {
      window.removeEventListener('keydown', heardByTheWindow);
    }

    // The window, where ToastContainer listens, hears it, unprevented
    expect(heardByTheWindow).toHaveBeenCalledTimes(1);
    expect((heardByTheWindow.mock.calls[0][0] as KeyboardEvent).defaultPrevented).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Discard changes?' })).not.toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();

    // From the editor's own controls, Escape is Cancel still
    await userEvent.click(content());
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
  });
});

describe('PromptEditor - counter', () => {
  it('counts characters, and shows the date of the last edit when editing', () => {
    renderEdit();

    expect(screen.getByText('4 characters')).toBeInTheDocument();
    expect(screen.getByText(/^Edited /)).toBeInTheDocument();
  });

  it('shows the limit once the text is close to it, in red past it', async () => {
    renderEditor();
    const near = 'x'.repeat(PROMPT_LIMITS.content * 0.95);

    await userEvent.click(content());
    await userEvent.paste(near);
    expect(screen.getByText(formatCharacterCount(near.length, PROMPT_LIMITS.content))).not.toHaveClass('text-danger');

    await userEvent.paste('x'.repeat(PROMPT_LIMITS.content));
    expect(screen.getByText(formatCharacterCount(near.length + PROMPT_LIMITS.content, PROMPT_LIMITS.content))).toHaveClass('text-danger');
  });
});

// ADR-001: over-limit text is refused, never shortened. A maxLength attribute would let the
// browser cut a paste at the limit without a word, so the fields have none; the text stays in
// the field, the counter turns red and the refusal is shown instead.
describe('PromptEditor - limits', () => {
  it('keeps content pasted over the limit in the field, shows the refusal and does not submit', async () => {
    const { props } = renderEdit();
    const overLimit = 'x'.repeat(PROMPT_LIMITS.content + 1);

    await userEvent.clear(content());
    await userEvent.paste(overLimit);

    expect(content()).toHaveValue(overLimit);
    expect(screen.getByText(formatCharacterCount(overLimit.length, PROMPT_LIMITS.content))).toHaveClass('text-danger');
    await userEvent.click(save());

    expect(await screen.findByText('Content cannot exceed 20,000 characters', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('keeps a title pasted over the limit in the field, shows the refusal and does not submit', async () => {
    const { props } = renderEditor();
    const longTitle = 't'.repeat(PROMPT_LIMITS.title + 1);

    await userEvent.click(title());
    await userEvent.paste(longTitle);
    await userEvent.type(content(), 'Body');

    expect(title()).toHaveValue(longTitle);
    expect(screen.getByText(formatCharacterCount(longTitle.length, PROMPT_LIMITS.title))).toHaveClass('text-danger');
    await userEvent.click(save());

    expect(await screen.findByText('Title cannot exceed 100 characters', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('accepts content over the limit only because of a Hidden character and hands it over unchanged', async () => {
    const { props } = renderEditor();
    const text = `${'x'.repeat(PROMPT_LIMITS.content)}\u{200B}`;

    await userEvent.click(content());
    await userEvent.paste(text);
    await userEvent.click(save());

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: '', content: text, category: 'Uncategorized' });
    });
  });

  // React 19 resets the uncontrolled fields of a form once its action completes, so a refused
  // save must not put back the stored text: what the user typed stays, with the refusal next to it
  it('keeps the title, content and Category exactly as typed when the save is refused, then saves the corrected text', async () => {
    const { props } = renderEdit();
    const overLimit = 'x'.repeat(PROMPT_LIMITS.content + 1);

    await userEvent.clear(title());
    await userEvent.type(title(), 'New Title');
    await userEvent.click(chip('Uncategorized'));
    await userEvent.clear(content());
    await userEvent.paste(overLimit);
    await userEvent.click(save());

    expect(await screen.findByText('Content cannot exceed 20,000 characters', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(title()).toHaveValue('New Title');
    expect(content()).toHaveValue(overLimit);
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
    expect(props.onSubmit).not.toHaveBeenCalled();

    await userEvent.clear(content());
    await userEvent.paste('New body');
    await userEvent.click(save());

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: 'New Title', content: 'New body', category: 'Uncategorized' });
    });
  });
});

describe('PromptEditor - Delete prompt', () => {
  it('has no Delete prompt for a new Prompt', () => {
    renderEditor();

    expect(screen.queryByRole('button', { name: 'Delete prompt' })).not.toBeInTheDocument();
  });

  it('asks for confirmation, then deletes', async () => {
    const { props } = renderEdit();

    await userEvent.click(screen.getByRole('button', { name: 'Delete prompt' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Are you sure you want to delete "Meeting Notes"?');
    expect(props.onDelete).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(props.onDelete).toHaveBeenCalledWith('p1');
  });

  it('keeps the Prompt when the confirmation is cancelled, and Escape does not leave the editor', async () => {
    const { props } = renderEdit();

    await userEvent.click(screen.getByRole('button', { name: 'Delete prompt' }));
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(props.onDelete).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

describe('PromptEditor - Share code', () => {
  const decoded = { title: 'Shared Title', content: 'Shared Content', category: 'Work' };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(promptEncoder, 'decode').mockReturnValue(decoded);
  });

  const openImport = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Paste a Share code' }));
  };

  it('is offered for a new Prompt only', () => {
    renderEdit();

    expect(screen.queryByRole('button', { name: 'Paste a Share code' })).not.toBeInTheDocument();
  });

  it('replaces the title and text with a Share code field, and back', async () => {
    renderEditor();

    await openImport();
    expect(screen.getByLabelText('Share code')).toBeInTheDocument();
    expect(screen.queryByLabelText('Title')).not.toBeInTheDocument();
    expect(save()).toHaveTextContent('Import');
    expect(save()).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Write a new prompt instead' }));
    expect(screen.getByLabelText('Title')).toBeInTheDocument();
    expect(screen.queryByLabelText('Share code')).not.toBeInTheDocument();
  });

  it('opens the code, previews the Prompt and chooses the Category it names', async () => {
    renderEditor();

    await openImport();
    await userEvent.type(screen.getByLabelText('Share code'), 'code');

    expect(await screen.findByText('Share code opened')).toBeInTheDocument();
    expect(promptEncoder.decode).toHaveBeenCalledWith('code');
    expect(screen.getByText('Shared Title')).toBeInTheDocument();
    expect(screen.getByText('Shared Content')).toBeInTheDocument();
    expect(chip('Work')).toHaveAttribute('aria-checked', 'true');
    expect(save()).toBeEnabled();
  });

  it('falls back to the default Category when the one named is not in the Library', async () => {
    vi.mocked(promptEncoder.decode).mockReturnValue({ ...decoded, category: 'Elsewhere' });
    renderEditor();

    await openImport();
    await userEvent.type(screen.getByLabelText('Share code'), 'code');

    await screen.findByText('Share code opened');
    expect(chip('Uncategorized')).toHaveAttribute('aria-checked', 'true');
  });

  it('imports the shared Prompt into the Category chosen', async () => {
    const { props } = renderEditor();

    await openImport();
    await userEvent.type(screen.getByLabelText('Share code'), 'code');
    await screen.findByText('Share code opened');
    await userEvent.click(chip('Personal'));
    await userEvent.click(save());

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: 'Shared Title', content: 'Shared Content', category: 'Personal' });
    });
  });

  it('shows why a code cannot be opened and keeps Import off', async () => {
    vi.mocked(promptEncoder.decode).mockImplementation(() => { throw new Error('Invalid sharing code format'); });
    renderEditor();

    await openImport();
    await userEvent.type(screen.getByLabelText('Share code'), 'garbage');

    expect(await screen.findByText('Invalid sharing code format')).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it('clears the preview when the code is cleared', async () => {
    renderEditor();

    await openImport();
    await userEvent.type(screen.getByLabelText('Share code'), 'code');
    await screen.findByText('Share code opened');
    await userEvent.clear(screen.getByLabelText('Share code'));

    expect(screen.queryByText('Shared Title')).not.toBeInTheDocument();
    expect(save()).toBeDisabled();
  });
});

describe('PromptEditor - a Prompt that looks familiar', () => {
  // 40 characters; the text typed below changes 16 of them, so it is 60% like it
  const summarize: Prompt = {
    id: 'summarize',
    title: 'Summarize an article',
    content: 'Summarize this article in three bullets.',
    category: 'Uncategorized',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000
  };
  const SIXTY_PERCENT_LIKE = 'x'.repeat(16) + summarize.content.slice(16);
  const callout = () => screen.queryByRole('region', { name: 'This looks familiar' });

  const typeContent = async (text: string) => {
    await userEvent.click(content());
    await userEvent.paste(text);
  };

  it('points out the Prompt of the Library the text is like, with how alike they are', async () => {
    renderEditor({ library: [summarize] });

    await typeContent(SIXTY_PERCENT_LIKE);

    expect(await screen.findByRole('region', { name: 'This looks familiar' })).toHaveTextContent(
      '60% like “Summarize an article”'
    );
  });

  it('compares the text once typing pauses, not at each keystroke', async () => {
    renderEditor({ library: [summarize] });

    await typeContent(SIXTY_PERCENT_LIKE);

    expect(callout()).not.toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'This looks familiar' })).toBeInTheDocument();
  });

  it('announces the Prompt it is like to a screen reader once, without the percentage that changes as the text does', async () => {
    const { container } = renderEditor({ library: [summarize] });
    // Present before anything is announced, as a live region must be
    const live = container.querySelector('[data-testid="lookalike-announcement"]');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toBeEmptyDOMElement();

    await typeContent(`${summarize.content} Extra`); // 40 of 46 characters alike: 87%
    expect(await screen.findByRole('region', { name: 'This looks familiar' })).toHaveTextContent('87%');
    expect(live).toHaveTextContent('This looks familiar: it is like “Summarize an article”, a Prompt of your Library');

    await userEvent.paste(' x'); // 40 of 48: 83%
    await waitFor(() => { expect(screen.getByRole('region', { name: 'This looks familiar' })).toHaveTextContent('83%'); });
    expect(live).toHaveTextContent('This looks familiar: it is like “Summarize an article”, a Prompt of your Library');
  });

  it('shows the first lines of the text typed and of the Prompt it is like', async () => {
    renderEditor({ library: [summarize] });

    await typeContent(SIXTY_PERCENT_LIKE);

    const found = await screen.findByRole('region', { name: 'This looks familiar' });
    expect(within(found).getByText('Yours').nextSibling).toHaveTextContent(SIXTY_PERCENT_LIKE);
    expect(within(found).getByText('Existing').nextSibling).toHaveTextContent(summarize.content);
  });

  it('Keep both hides it until the editor is closed, however the text changes', async () => {
    const { unmount } = renderEditor({ library: [summarize] });
    await typeContent(SIXTY_PERCENT_LIKE);

    await userEvent.click(await screen.findByRole('button', { name: 'Keep both' }));
    expect(callout()).not.toBeInTheDocument();
    await userEvent.clear(content());
    await typeContent(summarize.content);
    expect(callout()).not.toBeInTheDocument();

    unmount();
    renderEditor({ library: [summarize] });
    await typeContent(SIXTY_PERCENT_LIKE);
    expect(await screen.findByRole('region', { name: 'This looks familiar' })).toBeInTheDocument();
  });

  // My-Prompt-Manager-3keq: Keep both leaves with "This looks familiar", which it hides. The keyboard it
  // had goes to the Content, the field the callout is about, in the commit that removes the callout
  it.each([
    ['Enter', async () => { await userEvent.keyboard('{Enter}'); }],
    ['Space', async () => { await userEvent.keyboard(' '); }],
    ['a press of the pointer', async () => { await userEvent.click(screen.getByRole('button', { name: 'Keep both' })); }]
  ])('%s on Keep both hands its keyboard to the Content as the callout leaves: no commit leaves it on the document or a removed element, and the text is unchanged', async (_how, press) => {
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(
      <PromptEditor categories={[...categories]} library={[summarize]} onSubmit={vi.fn()} onClose={vi.fn()} />
    ));
    await typeContent(SIXTY_PERCENT_LIKE);
    const keepBoth = await screen.findByRole('button', { name: 'Keep both' });
    act(() => { keepBoth.focus(); });
    keyboard.start();

    await press();

    expect(callout()).not.toBeInTheDocument();
    expect(content()).toHaveFocus();
    expect(content()).toHaveValue(SIXTY_PERCENT_LIKE);
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('an Enter held on Keep both adds no line break to the Content it hands the keyboard to; let go, the next Enter does', async () => {
    renderEditor({ library: [summarize] });
    await typeContent(SIXTY_PERCENT_LIKE);
    const keepBoth = await screen.findByRole('button', { name: 'Keep both' });
    act(() => { keepBoth.focus(); });

    // Enter down on Keep both, then two repeats on the Content, then let go
    await userEvent.keyboard('{Enter>3/}');

    expect(callout()).not.toBeInTheDocument();
    expect(content()).toHaveFocus();
    expect(content()).toHaveValue(SIXTY_PERCENT_LIKE);

    await userEvent.keyboard('{Enter}');
    expect(content()).toHaveValue(`${SIXTY_PERCENT_LIKE}\n`);
  });

  // The callout leaves with no press too: a read of the Library takes its Lookalike away, as an Undo's
  // does when it finds the Prompt pointed out deleted, or edited below 60% alike, in another window
  it.each([
    ['deleted', [] as Prompt[]],
    ['edited below 60% alike', [{ ...summarize, content: 'Draft a polite reply to this customer email.' }]]
  ])('hands the keyboard Keep both has to the Content when a read finds the Prompt it pointed out %s: in the commit that removes the callout, never on the document', async (_how, library) => {
    const keyboard = keyboardAtCommits();
    const editor = (prompts: Prompt[]) => keyboard.wrap(
      <PromptEditor categories={categories} library={prompts} onSubmit={vi.fn()} onClose={vi.fn()} />
    );
    const { rerender } = render(editor([summarize]));
    await typeContent(SIXTY_PERCENT_LIKE);
    const keepBoth = await screen.findByRole('button', { name: 'Keep both' });
    act(() => { keepBoth.focus(); });
    keyboard.start();

    rerender(editor(library));
    await waitFor(() => { expect(callout()).not.toBeInTheDocument(); });

    expect(content()).toHaveFocus();
    expect(content()).toHaveValue(SIXTY_PERCENT_LIKE);
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('leaves the keyboard where it is when a read takes the callout away while another control has it', async () => {
    const editor = (prompts: Prompt[]) => (
      <PromptEditor categories={categories} library={prompts} onSubmit={vi.fn()} onClose={vi.fn()} />
    );
    const { rerender } = render(editor([summarize]));
    await typeContent(SIXTY_PERCENT_LIKE);
    await screen.findByRole('button', { name: 'Keep both' });
    act(() => { title().focus(); });

    rerender(editor([]));
    await waitFor(() => { expect(callout()).not.toBeInTheDocument(); });

    expect(title()).toHaveFocus();
  });

  it('leaves the keyboard on no element when a read takes the callout away with the keyboard on none', async () => {
    const editor = (prompts: Prompt[]) => (
      <PromptEditor categories={categories} library={prompts} onSubmit={vi.fn()} onClose={vi.fn()} />
    );
    const { rerender } = render(editor([summarize]));
    await typeContent(SIXTY_PERCENT_LIKE);
    await screen.findByRole('button', { name: 'Keep both' });
    act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    expect(document.body).toHaveFocus();

    rerender(editor([]));
    await waitFor(() => { expect(callout()).not.toBeInTheDocument(); });

    expect(document.body).toHaveFocus();
  });

  // The Content takes the keyboard only in the commit that removes the callout: while the callout stays,
  // a commit with the keyboard on Keep both leaves it there
  const withKeepBothFocused = async () => {
    const editor = (prompts: Prompt[], notification?: React.ReactNode) => (
      <PromptEditor categories={categories} library={prompts} onSubmit={vi.fn()} onClose={vi.fn()} notification={notification} />
    );
    const view = render(editor([summarize]));
    await typeContent(SIXTY_PERCENT_LIKE);
    const keepBoth = await screen.findByRole('button', { name: 'Keep both' });
    act(() => { keepBoth.focus(); });
    return { rerender: view.rerender, editor, keepBoth };
  };

  it('leaves the keyboard on Keep both when a read points out another Prompt: the callout stays, with the same Keep both', async () => {
    const { rerender, editor, keepBoth } = await withKeepBothFocused();
    const closer: Prompt = { ...summarize, id: 'closer', title: 'Closer one', content: SIXTY_PERCENT_LIKE };

    rerender(editor([summarize, closer]));
    await waitFor(() => { expect(callout()).toHaveTextContent('100% like “Closer one”'); });

    expect(within(callout() as HTMLElement).getByRole('button', { name: 'Keep both' })).toBe(keepBoth);
    expect(keepBoth).toHaveFocus();
  });

  it('leaves the keyboard on Keep both when a Notification shows in the editor\'s room: the callout stays', async () => {
    const { rerender, editor, keepBoth } = await withKeepBothFocused();

    rerender(editor([summarize], <p>Category deleted</p>));
    await screen.findByText('Category deleted');

    expect(callout()).toBeInTheDocument();
    expect(keepBoth).toHaveFocus();
  });

  it('leaves the keyboard where it is when Keep both is pressed while another control has it', async () => {
    renderEditor({ library: [summarize] });
    await typeContent(SIXTY_PERCENT_LIKE);
    const keepBoth = await screen.findByRole('button', { name: 'Keep both' });
    act(() => { title().focus(); });

    // A press that does not take the keyboard (a screen reader's, or a click the browser does not focus)
    fireEvent.click(keepBoth);

    expect(callout()).not.toBeInTheDocument();
    expect(title()).toHaveFocus();
  });

  it('never points out the Prompt being edited', async () => {
    const another = { ...summarize, id: 'another', title: 'Summarize again', content: `${summarize.content} Please.` };
    renderEdit({ prompt: summarize, library: [summarize, another] });

    await typeContent(' Keep it short.');

    // Its own text is the most alike, yet the one pointed out is another Prompt
    expect(await screen.findByRole('region', { name: 'This looks familiar' })).toHaveTextContent('like “Summarize again”');
  });

  it('never blocks saving', async () => {
    const { props } = renderEditor({ library: [summarize] });
    await userEvent.type(title(), 'Mine');
    await typeContent(SIXTY_PERCENT_LIKE);
    await screen.findByRole('region', { name: 'This looks familiar' });

    await userEvent.click(save());

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({ title: 'Mine', content: SIXTY_PERCENT_LIKE, category: 'Uncategorized' });
    });
  });

  /** Longer than the pause after which the text is compared */
  const pastThePause = () => new Promise(resolve => { setTimeout(resolve, 600); });
  const announcement = (container: HTMLElement) => container.querySelector('[data-testid="lookalike-announcement"]');

  it('never points out the Prompt just saved, which the Library now holds', async () => {
    const saved: Prompt = { ...summarize, id: 'new', title: 'Mine', content: SIXTY_PERCENT_LIKE };
    let rerenderWith: ((library: Prompt[]) => void) | undefined;
    const onSubmit = vi.fn(() => { rerenderWith?.([saved]); });
    const { container, rerender, props } = renderEditor({ library: [], onSubmit });
    rerenderWith = (library) => { rerender(<PromptEditor {...props} library={library} />); };
    await userEvent.type(title(), 'Mine');
    await typeContent(SIXTY_PERCENT_LIKE);

    await userEvent.click(save());
    await screen.findByRole('button', { name: 'Saved' });
    await pastThePause();

    expect(callout()).not.toBeInTheDocument();
    expect(announcement(container)).toBeEmptyDOMElement();
  });

  it('says nothing about the text written once the editor turns to a Share code', async () => {
    const { container } = renderEditor({ library: [summarize] });
    await typeContent(SIXTY_PERCENT_LIKE);

    await userEvent.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await pastThePause();

    expect(announcement(container)).toBeEmptyDOMElement();
  });
});
