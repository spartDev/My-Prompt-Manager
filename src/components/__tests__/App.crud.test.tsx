import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import App from '../../App';
import { PROMPT_LIMITS } from '../../services/promptAdmission';
import { buildDeletedCategory } from '../../test/builders';
import { getChromeMock, getMockPromptManager, getMockStorageManager } from '../../test/mocks';
import { EDITOR_LEAVES } from '../../test/utils/editorLeaves';
import type { AppError, Category, Prompt } from '../../types';

const defaultCategories: Category[] = [
  { id: 'default', name: 'Uncategorized', color: '#888888' },
  { id: 'work', name: 'Work', color: '#ff00ff' }
];

const basePrompt: Prompt = {
  id: 'prompt-1',
  title: 'Draft email',
  content: 'Hello world',
  category: 'Work',
  createdAt: Date.now(),
  updatedAt: Date.now()
};

const renderApp = async () => {
  render(<App />);
  await screen.findByRole('heading', { name: /my prompt manager/i });
};

describe('App prompt workflows', () => {
  beforeEach(() => {
    window.location.search = '';
    const storageMock = getMockStorageManager();
    storageMock.getCategories.mockResolvedValue([...defaultCategories]);
    storageMock.getPrompts.mockResolvedValue([]);
  });

  it('creates a new prompt and returns to the library with a success toast', async () => {
    const storageMock = getMockStorageManager();
    const promptMock = getMockPromptManager();

    (promptMock.createPrompt as any).mockResolvedValue({
      ...basePrompt,
      id: 'prompt-created',
      title: 'Greeting',
      content: 'Hello testers',
      category: 'Work'
    });

    await renderApp();

    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    const emptyState = await screen.findByTestId('library-empty');
    const addButton = await within(emptyState).findByRole('button', { name: /write your first prompt/i });
    await userEvent.click(addButton);

    const titleInput = await screen.findByLabelText(/title/i);
    await userEvent.type(titleInput, 'Greeting');

    const contentInput = screen.getByLabelText('Content');
    await userEvent.type(contentInput, 'Hello testers');

    await userEvent.click(screen.getByRole('radio', { name: 'Work' }));

    const saveButton = await screen.findByRole('button', { name: 'Save' });
    await userEvent.click(saveButton);

    await waitFor(() => {
      expect(promptMock.createPrompt).toHaveBeenCalledWith('Greeting', 'Hello testers', 'Work');
    });

    const created = await screen.findByTestId('toast', {}, EDITOR_LEAVES);
    expect(created).toHaveTextContent('Prompt created');
    expect(created).toHaveTextContent('Greeting');

    // The editor shows "Saved" for a moment, then the Library is back
    expect(await screen.findByRole('heading', { name: /my prompt manager/i })).toBeInTheDocument();
    expect(storageMock.getPrompts).toHaveBeenCalled();
  });

  it('points out a Prompt of the Library that the new Prompt looks like', async () => {
    const existing = { ...basePrompt, title: 'Summarize', content: 'Summarize this article in three bullets.' };
    getMockStorageManager().getPrompts.mockResolvedValue([existing]);

    await renderApp();
    await screen.findByText(existing.title);
    await userEvent.click(screen.getByRole('button', { name: 'Add new prompt' }));
    await userEvent.click(await screen.findByLabelText('Content'));
    await userEvent.paste(existing.content);

    expect(await screen.findByRole('region', { name: 'This looks familiar' })).toHaveTextContent('100% like “Summarize”');
  });

  it('edits an existing prompt and shows a confirmation toast', async () => {
    const storageMock = getMockStorageManager();
    storageMock.getPrompts.mockResolvedValue([basePrompt]);
    // StorageManager.updatePrompt reads the Prompt from storage, raw, to count what its write puts back
    // (My-Prompt-Manager-7cnp)
    await chrome.storage.local.set({ prompts: [basePrompt] });
    const promptMock = getMockPromptManager();

    await renderApp();

    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    await screen.findByText(basePrompt.title);
    await userEvent.click(await screen.findByRole('button', { name: `Edit ${basePrompt.title}` }));

    const contentInput = await screen.findByLabelText('Content');
    await userEvent.clear(contentInput);
    await userEvent.type(contentInput, 'Updated body copy');

    const saveButton = await screen.findByRole('button', { name: 'Save' });
    await userEvent.click(saveButton);

    await waitFor(() => {
      // The Library read held no other Prompt under its id (My-Prompt-Manager-2jk9); no Category picked, so none
      // written (My-Prompt-Manager-s4jk)
      expect(promptMock.updatePrompt).toHaveBeenCalledWith(basePrompt.id, {
        title: basePrompt.title,
        content: 'Updated body copy'
      }, { bearers: 1, rank: 0, createdAt: basePrompt.createdAt });
    });

    expect(await screen.findByTestId('toast', {}, EDITOR_LEAVES)).toHaveTextContent('Prompt saved');
  });

  it('deletes a prompt from the edit form after confirming the dialog', async () => {
    const storageMock = getMockStorageManager();
    storageMock.getPrompts.mockResolvedValue([basePrompt]);
    // StorageManager.deletePrompt reads the Prompts from storage, raw, giving each an id of its own
    // (My-Prompt-Manager-3dh7)
    await chrome.storage.local.set({ prompts: [basePrompt] });

    await renderApp();

    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    await screen.findByText(basePrompt.title);
    await userEvent.click(await screen.findByRole('button', { name: `Edit ${basePrompt.title}` }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete prompt' }));

    const confirmButton = await screen.findByRole('button', { name: /^delete$/i });
    await userEvent.click(confirmButton);

    await waitFor(() => {
      expect(storageMock.deletePrompt).toHaveBeenCalledWith(basePrompt.id, { bearers: 1, rank: 0, createdAt: basePrompt.createdAt });
    });

    const deleted = await screen.findByTestId('toast');
    expect(deleted).toHaveTextContent('Prompt deleted');
    expect(deleted).toHaveTextContent(basePrompt.title);
  });

  it('gives the keyboard to the active Library filter when the edited Prompt has left the list', async () => {
    const storageMock = getMockStorageManager();
    const other: Prompt = { ...basePrompt, id: 'prompt-2', title: 'Other prompt' };
    storageMock.getPrompts.mockResolvedValue([basePrompt, other]);

    await renderApp();

    await userEvent.click(await screen.findByRole('button', { name: `Edit ${basePrompt.title}` }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete prompt' }));
    await userEvent.click(await screen.findByRole('button', { name: /^delete$/i }));

    await waitFor(() => { expect(screen.getByRole('radio', { name: 'All' })).toHaveFocus(); });
  });

  // My-Prompt-Manager-xhtx: the Library filter is no longer disabled while the Prompts are read or
  // written. The deletion from the editor writes while the Library is back in reach
  it('keeps the Library filter at hand while a Prompt deleted from the editor is written: a pill pressed meanwhile changes the filter, and the deletion lands as before', async () => {
    const storageMock = getMockStorageManager();
    const report: Prompt = { ...basePrompt, id: 'prompt-2', title: 'Weekly report' };
    const plan: Prompt = { ...basePrompt, id: 'prompt-3', title: 'Plan the week', category: 'Uncategorized' };
    storageMock.getPrompts.mockResolvedValue([basePrompt, report, plan]);
    let finishDelete: () => void = () => undefined;
    vi.mocked(storageMock.deletePrompt).mockImplementationOnce(() => new Promise<void>((resolve) => { finishDelete = resolve; }));
    const user = userEvent.setup();
    await renderApp();

    await user.click(await screen.findByRole('button', { name: `Edit ${basePrompt.title}` }));
    await user.click(await screen.findByRole('button', { name: 'Delete prompt' }));
    await user.click(await screen.findByRole('button', { name: /^delete$/i }));

    // The deletion is being written: the Prompts left stay listed, not the loading state (My-Prompt-Manager-21d9)
    expect(storageMock.deletePrompt).toHaveBeenCalledWith(basePrompt.id, { bearers: 1, rank: 0, createdAt: basePrompt.createdAt });
    expect(screen.queryByText('Loading your prompts...')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Edit ${report.title}` })).toBeInTheDocument();
    // The editor leaves over 250 ms, its own Category radios with it: the Library filter's pill
    const libraryFilter = (): HTMLElement => screen.getByRole('radiogroup', { name: 'Library filter' });
    const work = within(libraryFilter()).getByRole('radio', { name: 'Work' });
    expect(work).toBeEnabled();
    await user.click(work);
    expect(work).toBeChecked();

    await act(async () => { finishDelete(); });

    const deleted = await screen.findByTestId('toast');
    expect(deleted).toHaveTextContent('Prompt deleted');
    expect(deleted).toHaveTextContent(basePrompt.title);
    expect(within(libraryFilter()).getByRole('radio', { name: 'Work' })).toBeChecked();
    expect(screen.getAllByTestId('prompt-card')).toHaveLength(1);
    expect(screen.getByRole('button', { name: `Edit ${report.title}` })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Edit ${basePrompt.title}` })).not.toBeInTheDocument();
  });

  it('keeps the Library filter at hand while the Undo of a deleted Category is written, from the Library: a pill pressed meanwhile changes the filter, and the Category comes back as before', async () => {
    const storageMock = getMockStorageManager();
    const work = defaultCategories[1];
    const deleted = buildDeletedCategory(work, { movedPrompts: [{ id: 'prompt-1', updatedAt: 1, movedAt: 2 }] });
    storageMock.getPrompts.mockResolvedValue([basePrompt]);
    vi.mocked(storageMock.deleteCategory).mockResolvedValue(deleted);
    let finishRestore: () => void = () => undefined;
    vi.mocked(storageMock.restoreCategory).mockImplementationOnce(() => new Promise<Category>((resolve) => { finishRestore = () => { resolve(work); }; }));
    const user = userEvent.setup();
    await renderApp();
    await user.click(screen.getByRole('tab', { name: 'Categories' }));
    await user.click(await screen.findByRole('button', { name: 'Edit category Work' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));
    const notification = await screen.findByTestId('toast');
    await user.click(screen.getByRole('tab', { name: 'Library' }));
    await waitFor(() => { expect(screen.queryByRole('radio', { name: 'Work' })).not.toBeInTheDocument(); });

    await user.click(within(notification).getByRole('button', { name: 'Undo' }));

    // The Undo is being written: the cards stay, not the loading state (My-Prompt-Manager-21d9)
    expect(storageMock.restoreCategory).toHaveBeenCalledWith(deleted);
    expect(screen.queryByText('Loading your prompts...')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Edit ${basePrompt.title}` })).toBeInTheDocument();
    const pinned = screen.getByRole('radio', { name: 'Pinned' });
    expect(pinned).toBeEnabled();
    await user.click(pinned);
    expect(pinned).toBeChecked();

    await act(async () => { finishRestore(); });

    expect(await screen.findByRole('radio', { name: 'Work' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Pinned' })).toBeChecked();
    await user.click(screen.getByRole('tab', { name: 'Categories' }));
    expect(await screen.findByRole('button', { name: 'Edit category Work' })).toBeInTheDocument();
  });

  it('keeps the Library, brings the Prompt back and shows a toast when a delete fails', async () => {
    const storageMock = getMockStorageManager();
    storageMock.getPrompts.mockResolvedValue([basePrompt]);
    vi.mocked(storageMock.deletePrompt).mockRejectedValue(new Error('Storage write failed'));

    await renderApp();

    await userEvent.click(await screen.findByRole('button', { name: `Edit ${basePrompt.title}` }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete prompt' }));
    await userEvent.click(await screen.findByRole('button', { name: /^delete$/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't delete Prompt");
    expect(screen.getByRole('button', { name: `Edit ${basePrompt.title}` })).toBeInTheDocument();
    expect(screen.queryByText(/error loading data/i)).not.toBeInTheDocument();
  });

  it('copies prompt content to the clipboard in secure contexts', async () => {
    const storageMock = getMockStorageManager();
    storageMock.getPrompts.mockResolvedValue([basePrompt]);
    const clipboardWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: clipboardWrite },
      configurable: true
    });

    await renderApp();

    const copyButton = await screen.findByRole('button', { name: /copy/i });
    await userEvent.click(copyButton);

    await waitFor(() => {
      expect(clipboardWrite).toHaveBeenCalledWith(basePrompt.content);
    });

    const copied = await screen.findByTestId('toast');
    expect(copied).toHaveTextContent('Prompt copied');
    expect(copied).toHaveTextContent(basePrompt.title);
  });

  it('opens the storage warning over the Add form, which keeps the typed text, when a save exceeds the quota', async () => {
    const storageMock = getMockStorageManager();
    storageMock.getStorageUsage.mockResolvedValue({ used: 5120000, total: 5242880 });

    const promptMock = getMockPromptManager();
    const quotaError: AppError = {
      type: 'STORAGE_QUOTA_EXCEEDED',
      message: 'Quota reached'
    };
    (promptMock.createPrompt as any).mockRejectedValue(quotaError);

    await renderApp();

    const emptyState = await screen.findByTestId('library-empty');
    const createButton = await within(emptyState).findByRole('button', { name: /write your first prompt/i });
    await userEvent.click(createButton);

    await userEvent.type(screen.getByLabelText('Content'), 'Some content');

    const saveFromEmpty = await screen.findByRole('button', { name: 'Save' });
    await userEvent.click(saveFromEmpty);

    const warning = await screen.findByRole('dialog', { name: 'Storage Limit Reached' });
    expect(within(warning).getByText('Quota reached')).toBeInTheDocument();
    expect(screen.queryByText(/error loading data/i)).not.toBeInTheDocument();

    await userEvent.click(within(warning).getByRole('button', { name: 'Continue' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // The editor's reason comes with its idle Save, the failure's hold passed (Loading State, My-Prompt-Manager-9lfg)
    expect(await screen.findByRole('alert')).toHaveTextContent('Quota reached');
    expect(screen.getByLabelText('Content')).toHaveValue('Some content');
  });

  // My-Prompt-Manager-khzm: the real save, its quota check passed, and Chrome refusing the write itself,
  // as when another context fills the store between the two, with the message Chrome 158 gives
  it('opens the storage warning over the Add form when Chrome itself refuses the save past its quota', async () => {
    const write = vi.mocked(chrome.storage.local.set).getMockImplementation() as unknown as (items: Record<string, unknown>) => Promise<void>;
    vi.mocked(chrome.storage.local.set).mockImplementation(async (items: Record<string, unknown>) => {
      if ('prompts' in items) {
        throw new Error('Resource::kQuotaBytes quota exceeded');
      }
      await write(items);
    });

    await renderApp();

    const emptyState = await screen.findByTestId('library-empty');
    await userEvent.click(await within(emptyState).findByRole('button', { name: /write your first prompt/i }));
    await userEvent.type(screen.getByLabelText('Content'), 'Some content');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));

    const warning = await screen.findByRole('dialog', { name: 'Storage Limit Reached' });
    expect(within(warning).getByText('Storage quota exceeded. Please delete some prompts to free up space.')).toBeInTheDocument();
    expect(getMockStorageManager().savePrompt).toHaveBeenCalledTimes(1);
    expect(await chrome.storage.local.get('prompts')).toEqual({});

    await userEvent.click(within(warning).getByRole('button', { name: 'Continue' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // The editor's reason comes with its idle Save, the failure's hold passed (Loading State, My-Prompt-Manager-9lfg)
    expect(await screen.findByRole('alert')).toHaveTextContent('Storage quota exceeded. Please delete some prompts to free up space.');
    expect(screen.getByLabelText('Content')).toHaveValue('Some content');
  });

  it('gives the keyboard back to Save when the storage warning closes', async () => {
    const promptMock = getMockPromptManager();
    const quotaError: AppError = { type: 'STORAGE_QUOTA_EXCEEDED', message: 'Quota reached' };
    (promptMock.createPrompt as any).mockRejectedValue(quotaError);

    await renderApp();

    const emptyState = await screen.findByTestId('library-empty');
    await userEvent.click(await within(emptyState).findByRole('button', { name: /write your first prompt/i }));
    await userEvent.type(screen.getByLabelText('Content'), 'Some content');
    const save = await screen.findByRole('button', { name: 'Save' });
    await userEvent.click(save);

    const warning = await screen.findByRole('dialog', { name: 'Storage Limit Reached' });
    await waitFor(() => { expect(within(warning).getByRole('button', { name: 'Continue' })).toHaveFocus(); });

    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Save takes it back busy or idle: it keeps the keyboard while the failure's hold lasts (My-Prompt-Manager-9lfg)
    expect(save).toHaveFocus();
    await waitFor(() => { expect(save).toHaveAccessibleName('Save'); });
    expect(save).toHaveFocus();
  });

  it('gives the keyboard back to Add category when the storage warning of a refused Category closes', async () => {
    const storageMock = getMockStorageManager();
    const quotaError: AppError = { type: 'STORAGE_QUOTA_EXCEEDED', message: 'Quota reached' };
    vi.mocked(storageMock.saveCategory).mockRejectedValue(quotaError);

    await renderApp();

    await userEvent.click(screen.getByRole('tab', { name: 'Categories' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add category' }));
    await userEvent.keyboard('Research');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    // The sheet makes way for the warning
    const warning = await screen.findByRole('dialog', { name: 'Storage Limit Reached' });
    expect(within(warning).getByText('Quota reached')).toBeInTheDocument();
    await waitFor(() => { expect(within(warning).getByRole('button', { name: 'Continue' })).toHaveFocus(); });
    // Escape once React has drawn the end of Create's action, the sheet's button no longer "Creating...". Pressed
    // while that render is under way, the act of user-event stops at the sheet's useActionState state, a promise:
    // already resolved, but act counts the read of any promise in a render as a suspension. It leaves React
    // waiting on work it never runs, and the warning and the sheet stay (My-Prompt-Manager-j3zt).
    // The wait takes 4 to 8 ms, 29 to 69 ms after Create, at loads of 27 to 39 on 10 cores. React draws that
    // end in slices: a process stopped for a second inside one wakes with the wait's 1 s due, and Node runs the
    // wait's timer before React's next slice. 3 s, as the wait for the sheet to leave below
    await waitFor(() => { expect(screen.queryByRole('button', { name: 'Creating...' })).not.toBeInTheDocument(); }, { timeout: 3000 });

    await userEvent.keyboard('{Escape}');

    expect(warning).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add category' })).toHaveFocus();
    // Add category keeps the keyboard once the sheet has left, MOTION.categorySheetOut (280 ms) after Create:
    // 295 to 334 ms after Create, 235 to 259 ms of this wait, at loads of 55 to 77 on 10 cores. A process
    // stopped for a second across the exit wakes with the exit's timer and the wait's 1 s both due: Node runs
    // them together, and the wait ends before React draws the exit. 3 s, as waitForSheetToLeave in
    // App.whatsNew.test.tsx
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); }, { timeout: 3000 });
    expect(screen.getByRole('button', { name: 'Add category' })).toHaveFocus();
  });

  it('shows Admission’s reason in the sheet when a rename is refused, keeps the pasted name whole, and adds no failure Notification', async () => {
    const storageMock = getMockStorageManager();
    const longName = 'R'.repeat(PROMPT_LIMITS.category + 1);
    const reason = `Category name cannot exceed ${PROMPT_LIMITS.category} characters`;

    await renderApp();
    await userEvent.click(screen.getByRole('tab', { name: 'Categories' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Edit category Work' }));
    const sheet = screen.getByRole('dialog', { name: 'Edit category' });
    const editInput = within(sheet).getByRole('textbox', { name: 'Category name' });
    await userEvent.clear(editInput);
    await userEvent.paste(longName);

    expect(editInput).toHaveValue(longName);

    await userEvent.keyboard('{Enter}');

    expect(await within(sheet).findByRole('alert')).toHaveTextContent(reason);
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(editInput).toHaveValue(longName);
    expect(storageMock.updateCategory).not.toHaveBeenCalled();
  });

  it('keeps a long pasted Category name whole on create and shows Admission’s reason in the sheet', async () => {
    const storageMock = getMockStorageManager();
    const longName = 'N'.repeat(PROMPT_LIMITS.category + 1);
    const reason = `Category name cannot exceed ${PROMPT_LIMITS.category} characters`;

    await renderApp();
    await userEvent.click(screen.getByRole('tab', { name: 'Categories' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add category' }));

    const sheet = screen.getByRole('dialog', { name: 'New category' });
    const nameInput = within(sheet).getByRole('textbox', { name: 'Category name' });
    await userEvent.paste(longName);

    expect(nameInput).toHaveValue(longName);

    await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }));

    expect(await within(sheet).findByRole('alert')).toHaveTextContent(reason);
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
    expect(nameInput).toHaveValue(longName);
    expect(storageMock.saveCategory).not.toHaveBeenCalled();
  });

  it('creates a Category from the sheet and confirms it with its name', async () => {
    const storageMock = getMockStorageManager();
    vi.mocked(storageMock.saveCategory).mockImplementation((category: Omit<Category, 'id'>) =>
      Promise.resolve({ id: 'research', ...category, name: category.name.trim() }));

    await renderApp();
    await userEvent.click(screen.getByRole('tab', { name: 'Categories' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add category' }));
    await userEvent.keyboard('  Research {Enter}');

    const notification = await screen.findByTestId('toast');
    expect(notification).toHaveTextContent('Category created');
    expect(notification).toHaveTextContent('Research');
    expect(await screen.findByRole('button', { name: 'Edit category Research' })).toBeInTheDocument();
  });

  it('saves a Category from the sheet and confirms it with its new name', async () => {
    const storageMock = getMockStorageManager();
    vi.mocked(storageMock.updateCategory).mockResolvedValue({ id: 'work', name: 'Office', color: '#E11D48' });

    await renderApp();
    await userEvent.click(screen.getByRole('tab', { name: 'Categories' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit category Work' }));
    const name = screen.getByRole('textbox', { name: 'Category name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Office');
    await userEvent.click(screen.getByRole('button', { name: 'Rose' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(storageMock.updateCategory).toHaveBeenCalledWith('work', { name: 'Office', color: '#E11D48' });
    const notification = await screen.findByTestId('toast');
    expect(notification).toHaveTextContent('Category saved');
    expect(notification).toHaveTextContent('Office');
    expect(await screen.findByRole('button', { name: 'Edit category Office' })).toBeInTheDocument();
  });

  it('deletes a Category at once and puts it back, with its Prompts, from the Undo of its Notification', async () => {
    const storageMock = getMockStorageManager();
    const work = defaultCategories[1];
    const deleted = buildDeletedCategory(work, { movedPrompts: [{ id: 'prompt-1', updatedAt: 1, movedAt: 2 }] });
    vi.mocked(storageMock.deleteCategory).mockResolvedValue(deleted);
    vi.mocked(storageMock.restoreCategory).mockResolvedValue(work);

    await renderApp();
    await userEvent.click(screen.getByRole('tab', { name: 'Categories' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit category Work' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));

    expect(storageMock.deleteCategory).toHaveBeenCalledWith('work');
    const notification = await screen.findByTestId('toast');
    expect(notification).toHaveTextContent('Category deleted');
    expect(notification).toHaveTextContent('Work');
    await waitFor(() => { expect(screen.queryByRole('button', { name: 'Edit category Work' })).not.toBeInTheDocument(); });

    await userEvent.click(within(notification).getByRole('button', { name: 'Undo' }));

    expect(storageMock.restoreCategory).toHaveBeenCalledWith(deleted);
    expect(await screen.findByRole('button', { name: 'Edit category Work' })).toBeInTheDocument();
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });

  it('keeps the Undo of a deletion on screen when the Prompts cannot be read again after it', async () => {
    const storageMock = getMockStorageManager();
    const work = defaultCategories[1];
    const deleted = buildDeletedCategory(work);
    vi.mocked(storageMock.deleteCategory).mockResolvedValue(deleted);
    vi.mocked(storageMock.restoreCategory).mockResolvedValue(work);

    await renderApp();
    await userEvent.click(screen.getByRole('tab', { name: 'Categories' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit category Work' }));
    storageMock.getPrompts.mockRejectedValueOnce(new Error('Storage unavailable'));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Error Loading Data')).toBeInTheDocument();
    const notification = await screen.findByTestId('toast');
    await userEvent.click(within(notification).getByRole('button', { name: 'Undo' }));

    expect(storageMock.restoreCategory).toHaveBeenCalledWith(deleted);
    expect(await screen.findByRole('button', { name: 'Edit category Work' })).toBeInTheDocument();
  });

  // CR26 of PR #607: a failed read of the Categories is a failed read of the Library
  it('shows Error Loading Data with Try again when the Categories cannot be read at the opening, and the Library with its Category filters once they can', async () => {
    const storageMock = getMockStorageManager();
    storageMock.getPrompts.mockResolvedValue([basePrompt]);
    storageMock.getCategories.mockRejectedValueOnce(new Error('Storage unavailable'));

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Error Loading Data' })).toBeInTheDocument();
    expect(screen.getByText('Storage unavailable')).toBeInTheDocument();
    expect(screen.queryByText(basePrompt.title)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(basePrompt.title)).toBeInTheDocument();
    expect(await screen.findByRole('radio', { name: 'Work' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Error Loading Data' })).not.toBeInTheDocument();
  });

  it('puts the tab bar out of reach while the Category sheet is open', async () => {
    await renderApp();
    await userEvent.click(screen.getByRole('tab', { name: 'Categories' }));
    const navigation = screen.getByRole('navigation', { name: 'Main navigation' });

    await userEvent.click(await screen.findByRole('button', { name: 'Add category' }));
    expect(navigation).toHaveAttribute('inert');

    await userEvent.keyboard('{Escape}');
    await waitFor(() => { expect(navigation).not.toHaveAttribute('inert'); });
  });

  it('asks before deleting a Category when the Notifications are off, as there is no Undo', async () => {
    const storageMock = getMockStorageManager();
    await getChromeMock().storage.local.set({ toast_settings: { enabled: false } });
    vi.mocked(storageMock.deleteCategory).mockResolvedValue(buildDeletedCategory(defaultCategories[1]));

    await renderApp();
    await userEvent.click(screen.getByRole('tab', { name: 'Categories' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit category Work' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Edit category' })).getByRole('button', { name: 'Delete' }));

    const confirm = screen.getByRole('dialog', { name: 'Delete Category' });
    expect(storageMock.deleteCategory).not.toHaveBeenCalled();
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));

    expect(storageMock.deleteCategory).toHaveBeenCalledWith('work');
  });

  it('opens the storage warning, not an alert, when storage stops a Settings import', async () => {
    const storageMock = getMockStorageManager();
    const quotaError: AppError = { type: 'STORAGE_QUOTA_EXCEEDED', message: 'Quota reached' };
    vi.mocked(storageMock.importPrompts).mockRejectedValue(quotaError);
    // jsdom has no alert(): give it one to watch
    const alertMock = vi.fn();
    window.alert = alertMock;

    await renderApp();
    await userEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    // Read: Settings' header shows from its first render, its groups once the settings are read (My-Prompt-Manager-dmoc)
    await screen.findByRole('radiogroup', { name: 'Open in' });

    const backup = JSON.stringify({ prompts: [basePrompt], categories: [] });
    const file = new File([backup], 'backup.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(backup) });
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement, file);

    const warning = await screen.findByRole('dialog', { name: 'Storage Limit Reached' });
    expect(within(warning).getByText('The import stopped when storage was full: 0 of 1 prompt was imported. Quota reached')).toBeInTheDocument();
    expect(alertMock).not.toHaveBeenCalled();
  });

  it('keeps the library on screen and shows a toast when pinning fails', async () => {
    const storageMock = getMockStorageManager();
    storageMock.getPrompts.mockResolvedValue([basePrompt]);
    const setSpy = vi.spyOn(chrome.storage.local, 'set');
    setSpy.mockRejectedValue(new Error('Storage write failed'));

    await renderApp();

    await userEvent.click(await screen.findByRole('button', { name: `Pin ${basePrompt.title}` }));

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't update pin");
    expect(screen.getByText(basePrompt.title)).toBeInTheDocument();
    expect(screen.queryByText(/error loading data/i)).not.toBeInTheDocument();

    setSpy.mockRestore();
  });

  // My-Prompt-Manager-apyz: a floating pill lay over the editor's bar (Cancel, the heading, Save) at 320px
  describe('the Notification over the editor: in the room the editor makes under its bar', () => {
    const createFromTheEditor = async (name: string): Promise<HTMLElement> => {
      vi.mocked(getMockStorageManager().saveCategory).mockImplementation((category: Omit<Category, 'id'>) =>
        Promise.resolve({ id: name.toLowerCase(), ...category, name: category.name.trim() }));
      const editor = screen.getByTestId('editor-sheet');
      await userEvent.click(within(editor).getByRole('button', { name: 'New category' }));
      await userEvent.type(within(editor).getByRole('textbox', { name: 'New category name' }), `${name}{Enter}`);
      const notification = await screen.findByTestId('toast');
      expect(notification).toHaveTextContent('Category created');
      return notification;
    };

    it('shows "Category created" under the editor\'s bar, the form below it, and at the top again once the editor has closed', async () => {
      await renderApp();
      await userEvent.click(await within(await screen.findByTestId('library-empty')).findByRole('button', { name: /write your first prompt/i }));

      const notification = await createFromTheEditor('Research');

      const room = screen.getByTestId('editor-notification');
      expect(room).toContainElement(notification);
      expect(screen.getByTestId('editor-sheet')).toContainElement(room);
      const bar = within(screen.getByTestId('editor-sheet')).getByRole('banner');
      expect(bar).not.toContainElement(notification);
      expect(bar.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(room.compareDocumentPosition(screen.getByLabelText('Title')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // In the flow, as wide as its text, never floating over the bar
      expect(notification).toHaveClass('relative', 'w-max', 'max-w-full');
      expect(notification).not.toHaveClass('fixed');
      expect(screen.getAllByTestId('toast')).toHaveLength(1);

      // Cancel, the chip of Research chosen: Discard changes?, then the editor closes
      await userEvent.click(within(screen.getByTestId('editor-sheet')).getByRole('button', { name: 'Cancel' }));
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Discard changes?' })).getByRole('button', { name: 'Discard' }));

      const atTheTop = screen.getByTestId('toast');
      expect(atTheTop).toHaveTextContent('Category created');
      expect(atTheTop).toHaveClass('fixed', 'top-3');
      expect(screen.queryByTestId('editor-notification')).not.toContainElement(atTheTop);
    });

    it('takes a Notification shown before the editor opened into its room, and shows it above the storage warning that opens over the editor', async () => {
      const storageMock = getMockStorageManager();
      storageMock.getStorageUsage.mockResolvedValue({ used: 5120000, total: 5242880 });
      storageMock.getPrompts.mockResolvedValue([basePrompt]);
      const quotaError: AppError = { type: 'STORAGE_QUOTA_EXCEEDED', message: 'Quota reached' };
      (getMockPromptManager().createPrompt as any).mockRejectedValue(quotaError);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: vi.fn().mockResolvedValue(undefined) },
        configurable: true
      });

      await renderApp();
      await userEvent.click(await screen.findByRole('button', { name: /copy/i }));
      expect(await screen.findByTestId('toast')).toHaveClass('fixed');

      await userEvent.click(screen.getByRole('button', { name: 'Add new prompt' }));
      const moved = within(screen.getByTestId('editor-notification')).getByTestId('toast');
      expect(moved).toHaveTextContent('Prompt copied');
      expect(screen.getAllByTestId('toast')).toHaveLength(1);

      await userEvent.type(screen.getByLabelText('Content'), 'Some content');
      await userEvent.click(within(screen.getByTestId('editor-sheet')).getByRole('button', { name: 'Save' }));
      const warning = await screen.findByRole('dialog', { name: 'Storage Limit Reached' });

      // Above the warning, as everywhere: floating, after it in the document, at the same z-50
      const above = screen.getByTestId('toast');
      expect(above).toHaveTextContent('Prompt copied');
      expect(above).toHaveClass('fixed', 'z-50');
      expect(screen.getByTestId('editor-notification')).not.toContainElement(above);
      expect(warning.compareDocumentPosition(above) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });

  it('keeps the Edit form, the typed text and the refusal in the form when a save is refused', async () => {
    const storageMock = getMockStorageManager();
    storageMock.getPrompts.mockResolvedValue([basePrompt]);

    const promptMock = getMockPromptManager();
    const validationError: AppError = {
      type: 'VALIDATION_ERROR',
      message: 'Title is required'
    };
    (promptMock.updatePrompt as any).mockRejectedValue(validationError);

    await renderApp();

    await userEvent.click(await screen.findByRole('button', { name: `Edit ${basePrompt.title}` }));

    const contentInput = await screen.findByLabelText('Content');
    await userEvent.type(contentInput, ' additional');

    const saveButton = await screen.findByRole('button', { name: 'Save' });
    await userEvent.click(saveButton);

    await waitFor(() => {
      expect(promptMock.updatePrompt).toHaveBeenCalled();
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('Title is required');
    expect(screen.getAllByText(/title is required/i)).toHaveLength(1);
    expect(screen.queryByText(/error loading data/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Content')).toHaveValue(`${basePrompt.content} additional`);
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });
});
