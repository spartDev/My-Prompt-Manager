/**
 * @vitest-environment jsdom
 *
 * jsdom, not happy-dom: happy-dom keeps <script> text when DOMPurify >=3.4.12
 * strips tags, so XSS assertions would fail although real browsers strip it.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import LZString from 'lz-string';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOOKALIKE_PAUSE_MS } from '../../hooks/useLookalike';
import { AdmissionRefusedError, admit, PROMPT_LIMITS } from '../../services/promptAdmission';
import { encode } from '../../services/promptEncoder';
import { PromptManager } from '../../services/promptManager';
import { StorageManager } from '../../services/storage';
import type { Category, Prompt } from '../../types';
import { SHARE_CODE_DEBOUNCE_MS } from '../editor/useShareCodeImport';
import PromptEditor from '../PromptEditor';

const defaultCategories: Category[] = [
  { id: 'default', name: 'Uncategorized', color: '#888888' },
  { id: 'work', name: 'Work', color: '#ff00ff' },
  { id: 'personal', name: 'Personal', color: '#00ff00' }
];

const testPrompt: Prompt = {
  id: 'test-1',
  title: 'Test Prompt Title',
  content: 'This is a test prompt content that will be shared and imported.',
  category: 'Work',
  createdAt: Date.now(),
  updatedAt: Date.now()
};

/*
 * The Share code field opens a code SHARE_CODE_DEBOUNCE_MS after its last change. Its timer runs on
 * Vitest's clock, which a test moves by exactly that: a loaded machine cannot make it late
 * (My-Prompt-Manager-qxwm). shouldAdvanceTime: the clock follows real time as well, or Testing
 * Library's async wrapper, which ends each user-event action on a setTimeout of 0, never resolves.
 */
beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { vi.useRealTimers(); });

const renderForm = (props: Partial<React.ComponentProps<typeof PromptEditor>> = {}) => {
  const defaultProps: React.ComponentProps<typeof PromptEditor> = {
    categories: [...defaultCategories],
    onSubmit: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    ...props
  };
  // user-event's own pauses run on the same clock, at once
  const user = userEvent.setup({ advanceTimers: (ms) => { vi.advanceTimersByTime(ms); } });

  return { ...render(<PromptEditor {...defaultProps} />), props: defaultProps, user };
};

/** Pastes `code` into the Share code field and lets its debounce pass: the code is opened, or refused, on return */
const pasteShareCode = async (user: UserEvent, code: string): Promise<void> => {
  await user.click(screen.getByLabelText('Share code'));
  await user.paste(code);
  await act(async () => { await vi.advanceTimersByTimeAsync(SHARE_CODE_DEBOUNCE_MS); });
};

describe('PromptEditor - Import Integration Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('successfully imports a prompt using a real sharing code', async () => {
    // Generate a real sharing code using the encoder
    const sharingCode = encode(testPrompt);

    const { props, user } = renderForm();

    // Switch to import mode
    const importButton = screen.getByRole('button', { name: 'Paste a Share code' });
    await user.click(importButton);

    await pasteShareCode(user, sharingCode);
    expect(screen.getByText('Share code opened')).toBeInTheDocument();

    // Verify decoded data is displayed
    expect(screen.getByText(testPrompt.title)).toBeInTheDocument();
    expect(screen.getByText(testPrompt.content)).toBeInTheDocument();

    // Submit the import
    const submitButton = screen.getByRole('button', { name: 'Import' });
    expect(submitButton).not.toBeDisabled();
    await user.click(submitButton);

    // Verify onSubmit was called with the correct data
    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({
        title: testPrompt.title,
        content: testPrompt.content,
        category: testPrompt.category
      });
    });
  });

  it('handles import with category that does not exist in user categories', async () => {
    // Create a prompt with a category that doesn't exist
    const promptWithNonExistentCategory: Prompt = {
      ...testPrompt,
      category: 'NonExistentCategory'
    };
    const sharingCode = encode(promptWithNonExistentCategory);

    const { props, user } = renderForm();

    // Switch to import mode
    const importButton = screen.getByRole('button', { name: 'Paste a Share code' });
    await user.click(importButton);

    await pasteShareCode(user, sharingCode);
    expect(screen.getByText('Share code opened')).toBeInTheDocument();

    // The default Category is chosen instead
    expect(screen.getByRole('radio', { name: 'Uncategorized' })).toHaveAttribute('aria-checked', 'true');

    // Submit the import
    const submitButton = screen.getByRole('button', { name: 'Import' });
    await user.click(submitButton);

    // Verify onSubmit was called with the default category
    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({
        title: promptWithNonExistentCategory.title,
        content: promptWithNonExistentCategory.content,
        category: 'Uncategorized'
      });
    });
  });

  it('allows user to change category before importing', async () => {
    const sharingCode = encode(testPrompt);

    const { props, user } = renderForm();

    // Switch to import mode
    const importButton = screen.getByRole('button', { name: 'Paste a Share code' });
    await user.click(importButton);

    await pasteShareCode(user, sharingCode);
    expect(screen.getByText('Share code opened')).toBeInTheDocument();

    // The Category the code names is chosen; choose 'Personal' instead
    expect(screen.getByRole('radio', { name: 'Work' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('radio', { name: 'Personal' }));
    expect(screen.getByRole('radio', { name: 'Personal' })).toHaveAttribute('aria-checked', 'true');

    // Submit the import
    const submitButton = screen.getByRole('button', { name: 'Import' });
    await user.click(submitButton);

    // Verify onSubmit was called with the new category
    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({
        title: testPrompt.title,
        content: testPrompt.content,
        category: 'Personal'
      });
    });
  });

  it('handles very long content in imported prompts', async () => {
    // Create a prompt with very long content (close to the limit)
    const longContent = 'A'.repeat(9000); // Close to 10000 char limit
    const longPrompt: Prompt = {
      ...testPrompt,
      content: longContent
    };
    const sharingCode = encode(longPrompt);

    const { props, user } = renderForm();

    // Switch to import mode
    const importButton = screen.getByRole('button', { name: 'Paste a Share code' });
    await user.click(importButton);

    await pasteShareCode(user, sharingCode);
    expect(screen.getByText('Share code opened')).toBeInTheDocument();

    // Check character count is displayed
    expect(screen.getByText(/9,000 characters/)).toBeInTheDocument();

    // Submit the import
    const submitButton = screen.getByRole('button', { name: 'Import' });
    await user.click(submitButton);

    // Verify onSubmit was called with the long content
    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({
        title: longPrompt.title,
        content: longContent,
        category: longPrompt.category
      });
    });
  });

  it('hands special characters and tags in imported prompts to onSubmit unchanged', async () => {
    const specialPrompt: Prompt = {
      ...testPrompt,
      title: 'Test 💡 Prompt with "quotes" & <tags>',
      content: 'Content with\nnewlines\nand\ttabs & special chars: ©®™ <example>kept</example>'
    };
    const sharingCode = encode(specialPrompt);

    const { props, user } = renderForm();

    // Switch to import mode
    const importButton = screen.getByRole('button', { name: 'Paste a Share code' });
    await user.click(importButton);

    await pasteShareCode(user, sharingCode);
    expect(screen.getByText('Share code opened')).toBeInTheDocument();

    // The preview shows the text as shared, tags included
    expect(screen.getByText('Test 💡 Prompt with "quotes" & <tags>')).toBeInTheDocument();

    // Submit the import
    const submitButton = screen.getByRole('button', { name: 'Import' });
    await user.click(submitButton);

    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({
        title: specialPrompt.title,
        content: specialPrompt.content,
        category: specialPrompt.category
      });
    });
  });

  it('prevents import when switching away and back without valid code', async () => {
    const { props, user } = renderForm();

    // Switch to import mode
    const importButton = screen.getByRole('button', { name: 'Paste a Share code' });
    await user.click(importButton);

    // Switch back to create mode without entering code
    const createButton = screen.getByRole('button', { name: 'Write a new prompt instead' });
    await user.click(createButton);

    // Switch back to import mode
    await user.click(importButton);

    // Try to submit (should be disabled)
    const submitButton = screen.getByRole('button', { name: 'Import' });
    expect(submitButton).toBeDisabled();

    // Try clicking anyway (shouldn't do anything due to disabled state)
    await user.click(submitButton);

    // Verify onSubmit was not called
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it('successfully re-validates when pasting a new code', async () => {
    const sharingCode1 = encode(testPrompt);
    const prompt2: Prompt = {
      ...testPrompt,
      id: 'test-2',
      title: 'Second Prompt',
      content: 'Different content'
    };
    const sharingCode2 = encode(prompt2);

    const { user } = renderForm();

    // Switch to import mode
    const importButton = screen.getByRole('button', { name: 'Paste a Share code' });
    await user.click(importButton);

    await pasteShareCode(user, sharingCode1);
    expect(screen.getByText(testPrompt.title)).toBeInTheDocument();

    // Clear and paste second sharing code
    await user.clear(screen.getByLabelText('Share code'));
    await pasteShareCode(user, sharingCode2);
    expect(screen.getByText(prompt2.title)).toBeInTheDocument();
    expect(screen.queryByText(testPrompt.title)).not.toBeInTheDocument();
  });
});

describe('PromptEditor - End-to-End Workflow Tests', () => {
  it('complete workflow: create mode -> import mode -> create mode with submission', async () => {
    const { props, user } = renderForm();

    // Start in create mode, fill in some data
    await user.type(screen.getByLabelText(/content/i), 'Initial content');

    // Switch to import mode
    const importButton = screen.getByRole('button', { name: 'Paste a Share code' });
    await user.click(importButton);

    // Import a prompt
    await pasteShareCode(user, encode(testPrompt));
    expect(screen.getByText('Share code opened')).toBeInTheDocument();

    const importSubmitButton = screen.getByRole('button', { name: 'Import' });
    await user.click(importSubmitButton);

    // Verify import submission
    await waitFor(() => {
      expect(props.onSubmit).toHaveBeenCalledWith({
        title: testPrompt.title,
        content: testPrompt.content,
        category: testPrompt.category
      });
    });

    // After successful import, form should still be usable
    // (In a real app, the parent would close the form or reset it)
  });
});

/**
 * The refusal shows once React has rendered what the refused save returned: 20 to 30 ms from the click
 * at loads of 138 to 150 on 10 cores, 20 ms of it Testing Library's async wrapper waiting for the fake
 * clock's next tick. Real work ran 5 to 32 times slower at the loads of 2026-12-07 (My-Prompt-Manager-lb0v),
 * close to Testing Library's 1 s default; 3 s still fails a refusal that never shows before Vitest's 5 s
 * for the test.
 */
const REFUSAL_RENDER_TIMEOUT_MS = 3000;

// My-Prompt-Manager-imoy: a form's FormData gives each half of a split emoji as U+FFFD, before Admission can
// remove the Hidden character between them, so the editor gives Admission the text its fields hold
describe('PromptEditor - text typed in the editor, Admission (real StorageManager)', () => {
  it('joins an emoji split by a Hidden character, in the title and in the content, in the Category chosen', async () => {
    await chrome.storage.local.set({ prompts: [], categories: defaultCategories });
    let saving: Promise<Prompt> | undefined;
    const onSubmit = vi.fn(async (data: { title: string; content: string; category?: string }) => {
      saving = PromptManager.getInstance().createPrompt(data.title, data.content, data.category);
      await saving;
    });
    const { user } = renderForm({ onSubmit });

    await user.click(screen.getByLabelText('Title'));
    await user.paste('Weekly \uD83D\u200B\uDE00');
    await user.click(screen.getByLabelText('Content'));
    await user.paste(' a\uD800b \uD83D\u200B\uDE00 ');
    await user.click(screen.getByRole('radio', { name: 'Work' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await act(async () => { await saving; });

    expect((await chrome.storage.local.get('prompts')).prompts).toEqual([
      expect.objectContaining({ title: 'Weekly \u{1F600}', content: ' a\uFFFDb \u{1F600} ', category: 'Work' })
    ]);
  });
});

// My-Prompt-Manager-9ss1: a textarea reads every line break as \n and an input removes them, so a Prompt restored
// with others shows another text than the one stored, and Save wrote what the fields showed over it. jsdom's
// fields read line breaks as Chrome's do; tests/e2e/storage/unedited-line-breaks.spec.ts opens Chrome's
describe('PromptEditor - line breaks the fields cannot hold, in a Prompt restored from a Backup (real StorageManager)', () => {
  const LAST_EDIT = 1_797_000_000_000;
  const RESTORED: Prompt = {
    id: 'weekly',
    title: 'Weekly\nreport',
    content: '\r\nHi {{name}},\r\nhere are the notes of the week\rand the plan\n\r\nThanks\r',
    category: 'Work',
    createdAt: LAST_EDIT,
    updatedAt: LAST_EDIT,
    usageCount: 0,
    lastUsedAt: LAST_EDIT
  };
  const SHOWN = { title: 'Weeklyreport', content: '\nHi {{name}},\nhere are the notes of the week\nand the plan\n\nThanks\n' };

  const titleField = () => screen.getByLabelText<HTMLInputElement>('Title');
  const contentField = () => screen.getByLabelText<HTMLTextAreaElement>('Content');
  const stored = async () => (await chrome.storage.local.get('prompts')).prompts as Prompt[];

  /** Opens the Prompt the Library holds in the editor, whose Save writes it to the Library */
  const openStored = async (library: Prompt[] = []) => {
    const [prompt] = await StorageManager.getInstance().getPrompts();
    let saving: Promise<Prompt> | undefined;
    const onSubmit = vi.fn(async (data: { title: string; content: string; category?: string }) => {
      saving = PromptManager.getInstance().updatePrompt(prompt.id, data);
      await saving;
    });
    const form = renderForm({ prompt, library: [prompt, ...library], onSubmit });
    const save = async () => {
      await form.user.click(screen.getByRole('button', { name: 'Save' }));
      await act(async () => { await saving; });
    };
    return { ...form, onSubmit, save };
  };

  /** Restores RESTORED, with `text` in it, from a Backup, and opens it in the editor */
  const openRestored = async (text: Partial<Prompt> = {}, library: Prompt[] = []) => {
    await chrome.storage.local.set({ prompts: [], categories: defaultCategories });
    const refused = vi.fn();
    await StorageManager.getInstance().importPrompts([{ ...RESTORED, ...text }], { imported: () => undefined, refused });
    expect(refused).not.toHaveBeenCalled();
    expect(await stored()).toEqual([{ ...RESTORED, ...text }]);
    return openStored(library);
  };

  /** Cancel closes the editor at once: it finds nothing to lose */
  const expectNothingToDiscard = async ({ user, props }: Pick<Awaited<ReturnType<typeof openRestored>>, 'user' | 'props'>) => {
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Discard changes?' })).not.toBeInTheDocument();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  };

  it('opened and saved with no edit, says there is nothing to save and stays as stored, its last edit included', async () => {
    const editor = await openRestored();
    expect(titleField()).toHaveValue(SHOWN.title);
    expect(contentField()).toHaveValue(SHOWN.content);

    await editor.save();

    expect(await screen.findByRole('alert', {}, { timeout: REFUSAL_RENDER_TIMEOUT_MS })).toHaveTextContent('No changes to save');
    expect(editor.onSubmit).not.toHaveBeenCalled();
    expect(await stored()).toEqual([RESTORED]);
    await expectNothingToDiscard(editor);
  });

  it('draws, under the Content, the text the Content shows: each line under its own', async () => {
    await openRestored();

    // The mirror ends with U+200B, which keeps a last empty line
    expect(screen.getByTestId('variable-mirror').textContent).toBe(`${contentField().value}\u200b`);
  });

  it.each<{ edited: string; edit: (user: UserEvent) => Promise<void>; written: Partial<Prompt> }>([
    {
      edited: 'title, whose line break is not kept',
      edit: async (user) => { await user.type(titleField(), ' 12'); },
      written: { title: 'Weeklyreport 12' }
    },
    {
      edited: 'content, whose line breaks all become \\n',
      edit: async (user) => { await user.type(contentField(), 'Ana'); },
      written: { content: `${SHOWN.content}Ana` }
    },
    {
      edited: 'Category',
      edit: async (user) => { await user.click(screen.getByRole('radio', { name: 'Personal' })); },
      written: { category: 'Personal' }
    }
  ])('writes only the $edited, when only that is edited: the other parts stay as stored', async ({ edit, written }) => {
    const { user, save } = await openRestored();

    await edit(user);
    await save();

    const [prompt] = await stored();
    expect(prompt).toEqual({ ...RESTORED, ...written, updatedAt: prompt.updatedAt });
    expect(prompt.updatedAt).toBeGreaterThan(LAST_EDIT);
  });

  it('typed in, then put back as it was, is a Prompt not edited: nothing to save, nothing to discard', async () => {
    const editor = await openRestored();

    await editor.user.type(titleField(), '!{Backspace}');
    await editor.user.type(contentField(), '!{Backspace}');
    await editor.save();

    expect(await screen.findByRole('alert', {}, { timeout: REFUSAL_RENDER_TIMEOUT_MS })).toHaveTextContent('No changes to save');
    expect(await stored()).toEqual([RESTORED]);
    await expectNothingToDiscard(editor);
  });

  it('a refused save keeps what was typed, and the part not edited as stored for the next save', async () => {
    const { user, save, onSubmit } = await openRestored();

    await user.clear(titleField());
    await save();
    expect(await screen.findByRole('alert', {}, { timeout: REFUSAL_RENDER_TIMEOUT_MS })).toHaveTextContent('Title is required');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(contentField()).toHaveValue(SHOWN.content);
    await user.type(titleField(), 'Notes');
    await save();

    expect(await stored()).toEqual([expect.objectContaining({ title: 'Notes', content: RESTORED.content })]);
  });

  it('counts the text Save writes: as stored while not edited, as the field holds it once edited', async () => {
    // At the limit as stored, the \r of its one \r\n counted; one character shorter in the field
    const content = `a\r\n${'b'.repeat(PROMPT_LIMITS.content - 3)}`;
    const { user, save } = await openRestored({ content });
    expect(screen.getByText('20,000/20,000 characters')).toBeInTheDocument();

    await user.click(contentField());
    await user.paste('c');
    expect(screen.getByText('20,000/20,000 characters')).toBeInTheDocument();
    await save();

    expect((await stored())[0].content).toBe(`a\n${'b'.repeat(PROMPT_LIMITS.content - 3)}c`);
  });

  it('holds to the limit the text Save writes: over it only by a \\r, an edit of the title is refused, and one of the content is saved', async () => {
    // Admission refuses it: a hand edit, or an earlier Release, left it stored
    const rest = 'b'.repeat(PROMPT_LIMITS.content - 3);
    const overTheLimit = { ...RESTORED, content: `a\r\n${rest}b` };
    await chrome.storage.local.set({ prompts: [overTheLimit], categories: defaultCategories });
    const { user, save, onSubmit } = await openStored();
    expect(screen.getByText('20,001/20,000 characters')).toBeInTheDocument();

    await user.type(titleField(), ' 12');
    await save();
    expect(await screen.findByRole('alert', {}, { timeout: REFUSAL_RENDER_TIMEOUT_MS })).toHaveTextContent('Content cannot exceed 20,000 characters');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(await stored()).toEqual([overTheLimit]);

    await user.click(contentField());
    await user.keyboard('{Backspace}');
    await user.paste('c');
    expect(screen.getByText('20,000/20,000 characters')).toBeInTheDocument();
    await save();

    expect(await stored()).toEqual([expect.objectContaining({ title: `${SHOWN.title} 12`, content: `a\n${rest}c` })]);
  });

  it('is compared with the Library as Save writes it: the Prompt of the very same text is 100% like it, typed in and put back too', async () => {
    const twin: Prompt = { ...RESTORED, id: 'twin', title: 'Twin' };
    const { user } = await openRestored({}, [twin]);

    await user.type(contentField(), '!{Backspace}');
    await act(async () => { await vi.advanceTimersByTimeAsync(LOOKALIKE_PAUSE_MS); });

    expect(await screen.findByText('100% like “Twin”')).toBeInTheDocument();
  });
});

/**
 * Opening a Share code is one of the routes into the Library (ADR-001): the text must arrive
 * Verbatim, and Hidden characters must be removed once, when the Prompt is saved. These tests go
 * through the real form, PromptManager and StorageManager over the in-memory chrome.storage.
 */
describe('PromptEditor - Share code Admission (real StorageManager)', () => {
  const storedPrompts = async (): Promise<Prompt[]> =>
    ((await chrome.storage.local.get('prompts')).prompts ?? []) as Prompt[];

  beforeEach(async () => {
    await chrome.storage.local.set({
      prompts: [],
      categories: defaultCategories,
      settings: { defaultCategory: 'Uncategorized', sortOrder: 'updatedAt' }
    });
  });

  // Pastes the code into the form and clicks Import, saving through the real PromptManager. Returns
  // once the save has ended: the test awaits the save itself, not a state polled against a time limit
  const openShareCode = async (code: string): Promise<void> => {
    let saving: Promise<Prompt> | undefined;
    const onSubmit = vi.fn(async (data: { title: string; content: string; category?: string }) => {
      saving = PromptManager.getInstance().createPrompt(data.title, data.content, data.category);
      await saving;
    });
    const { user } = renderForm({ onSubmit });

    await user.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await pasteShareCode(user, code);
    expect(screen.getByText('Share code opened')).toBeInTheDocument();

    // React runs a form's action in the submit event: the save has started when the click returns
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await act(async () => { await saving; });
  };

  it('saves tags, "metadata:" and surrounding whitespace exactly as shared', async () => {
    const content = '  Summarize the metadata: use <example>text</example> tags; if count=5 and onboarding = true\n\n';
    const code = encode({ ...testPrompt, title: 'Metadata helper', content });

    await openShareCode(code);

    expect(await storedPrompts()).toEqual([
      expect.objectContaining({ title: 'Metadata helper', content, category: 'Work' })
    ]);
  });

  it('removes Hidden characters from a Share code when the Prompt is saved, and nothing else', async () => {
    const code = LZString.compressToEncodedURIComponent(
      JSON.stringify({
        title: '  Hid\u{200B}den\u{E0041} title ',
        content: ' Keep <context>this</context>,\u{202E} drop the rest\u{FEFF}. \n',
        category: 'Work'
      })
    );

    await openShareCode(code);

    expect(await storedPrompts()).toEqual([
      expect.objectContaining({
        title: 'Hidden title',
        content: ' Keep <context>this</context>, drop the rest. \n',
        category: 'Work'
      })
    ]);
  });

  it('stores no tag character from a Share code that nests one in lone halves two levels deep (My-Prompt-Manager-jqca)', async () => {
    // Removing U+E0001 joins U+DB40 and U+DC6F into U+E006F, and removing that one U+DB40 and U+DC6B into
    // U+E006B: one pass at the preview and one at the save left that last one stored
    const nested = '\uDB40\uDB40\u{E0001}\uDC6F\uDC6B';
    const code = LZString.compressToEncodedURIComponent(
      JSON.stringify({ title: `Nested${nested}`, content: `Hi${nested}`, category: 'Work' })
    );

    await openShareCode(code);

    expect(await storedPrompts()).toEqual([expect.objectContaining({ title: 'Nested', content: 'Hi', category: 'Work' })]);
    // JSON keeps a pair as it is and writes a lone half as an escape: a tag character left anywhere shows
    expect(JSON.stringify(await chrome.storage.local.get(null))).not.toMatch(/[\u{E0000}-\u{E007F}]/u);
  });

  it('tells the user straight away when a Share code holds a Prompt that Admission would refuse', async () => {
    const code = encode({ ...testPrompt, content: 'x'.repeat(20_001) });
    const { props, user } = renderForm();

    await user.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await pasteShareCode(user, code);

    expect(screen.getByText('Content cannot exceed 20,000 characters')).toBeInTheDocument();
    expect(screen.queryByText('Share code opened')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect(await storedPrompts()).toEqual([]);
  });

  it('imports a Prompt whose title is over the limit only because of a Hidden character', async () => {
    const code = LZString.compressToEncodedURIComponent(
      JSON.stringify({ title: `${'T'.repeat(50)}\u{200B}${'t'.repeat(50)}`, content: 'Body', category: 'Work' })
    );

    await openShareCode(code);

    const stored = await storedPrompts();
    expect(stored).toHaveLength(1);
    expect(stored[0].title).toBe(`${'T'.repeat(50)}${'t'.repeat(50)}`);
  });

  it('selects the Category a Share code names even when the name has spaces or a Hidden character around it', async () => {
    const code = LZString.compressToEncodedURIComponent(
      JSON.stringify({ title: 'Title', content: 'Body', category: ' Per\u{200B}sonal ' })
    );

    await openShareCode(code);

    const stored = await storedPrompts();
    expect(stored).toHaveLength(1);
    expect(stored[0].category).toBe('Personal');
  });

  // My-Prompt-Manager-imoy: the Library holds the name as Chrome stored it, with U+FFFD for the lone surrogate
  it('selects the Category a Share code names even when the name holds a lone surrogate', async () => {
    const { user } = renderForm({ categories: [...defaultCategories, { id: 'job', name: 'Job\uFFFD', color: '#00ffff' }] });

    await user.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await pasteShareCode(user, encode({ ...testPrompt, category: 'Job\uD800' }));

    expect(screen.getByText('Share code opened')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Job\uFFFD' })).toBeChecked();
  });

  it('shows the refusal in the form when saving is refused at Admission', async () => {
    const refusal = admit({ title: 'T', content: 'x'.repeat(20_001), category: 'Work' });
    if (refusal.ok) {
      throw new Error('Expected the text to be refused');
    }
    const onSubmit = vi.fn().mockRejectedValue(new AdmissionRefusedError(refusal.errors));
    const { user } = renderForm({ onSubmit });

    await user.click(screen.getByRole('button', { name: 'Paste a Share code' }));
    await pasteShareCode(user, encode(testPrompt));
    expect(screen.getByText('Share code opened')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import' }));

    expect(await screen.findByRole('alert', undefined, { timeout: REFUSAL_RENDER_TIMEOUT_MS }))
      .toHaveTextContent('Content cannot exceed 20,000 characters');
  });
});
