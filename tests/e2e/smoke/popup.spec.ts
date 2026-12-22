import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { createPromptSeed, seedLibrary } from '../utils/storage';

test.describe('Popup smoke test', () => {
  test('shows the prompt library empty state by default', async ({ page, extensionId }) => {
    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);

    await expect(page.getByRole('heading', { name: 'My Prompt Manager' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your library is empty' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Write your first prompt' })).toBeVisible();
    // Nothing to search yet
    await expect(page.getByPlaceholder('Search your prompts')).toHaveCount(0);
  });
});

test.describe('Storage seeding', () => {
  test('renders prompts seeded into chrome.storage', async ({ page, storage, extensionId }) => {
    const now = Date.now();

    await seedLibrary(storage, {
      prompts: [
        createPromptSeed({
          id: 'seed-1',
          title: 'Hydration reminder',
          content: 'Drink water before each meeting.',
          category: DEFAULT_CATEGORY,
          createdAt: now,
          updatedAt: now,
        }),
      ],
      settings: {
        ...DEFAULT_SETTINGS,
        interfaceMode: 'popup',
      },
    });

    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);

    await expect(page.getByRole('heading', { name: 'Hydration reminder' })).toBeVisible();
    await expect(page.getByText(/1 prompt/i)).toBeVisible();

    const prompts = await storage.getPrompts();
    expect(prompts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'seed-1',
          title: 'Hydration reminder',
        }),
      ])
    );
  });
});

test.describe('Prompt creation flow', () => {
  test('allows creating a prompt through the popup UI', async ({ page, storage, extensionId }) => {
    await seedLibrary(storage, {
      settings: {
        ...DEFAULT_SETTINGS,
        interfaceMode: 'popup',
        defaultCategory: DEFAULT_CATEGORY,
      },
      interfaceMode: 'popup',
    });

    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);

    const promptCreationTrigger = page.getByRole('button', { name: 'Write your first prompt' });

    await expect(promptCreationTrigger).toBeVisible();
    await promptCreationTrigger.click();

    await expect(page.getByRole('heading', { name: 'New prompt', exact: true })).toBeVisible();

    await page.getByLabel('Title', { exact: true }).fill('Focus Mode Kickoff');
    await page.getByLabel('Content', { exact: true }).fill('Take three deep breaths and outline the top task.');

    const savePromptButton = page.getByRole('button', { name: 'Save', exact: true });
    await expect(savePromptButton).toBeEnabled();
    await savePromptButton.click();

    await expect(page.getByText('Prompt created', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Focus Mode Kickoff' })).toBeVisible();

    const prompts = await storage.getPrompts();
    expect(prompts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: 'Focus Mode Kickoff',
          content: 'Take three deep breaths and outline the top task.',
          category: DEFAULT_CATEGORY,
        }),
      ])
    );
  });
});

test.describe('Prompt management', () => {
  test('allows editing an existing prompt', async ({ page, storage, extensionId }) => {
    const originalPrompt = createPromptSeed({
      id: 'prompt-edit-1',
      title: 'Morning checklist',
      content: 'Review calendar and prioritize tasks.',
      category: DEFAULT_CATEGORY,
    });

    await seedLibrary(storage, {
      prompts: [originalPrompt],
      settings: {
        ...DEFAULT_SETTINGS,
        interfaceMode: 'popup',
      },
      interfaceMode: 'popup',
    });

    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);

    await expect(page.getByRole('heading', { name: originalPrompt.title })).toBeVisible();

    await page.getByRole('button', { name: `Edit ${originalPrompt.title}` }).click();

    await expect(page.getByRole('heading', { name: 'Edit prompt', exact: true })).toBeVisible();

    await page.getByLabel('Title').fill('Focus Mode Kickoff');
    await page.getByLabel('Content', { exact: true }).fill('Take three deep breaths and outline the top task.');

    const saveButton = page.getByRole('button', { name: 'Save', exact: true });
    await expect(saveButton).toBeEnabled();
    await saveButton.click();

    await expect(page.getByText('Prompt saved', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Focus Mode Kickoff' })).toBeVisible();

    const prompts = await storage.getPrompts();
    expect(prompts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: originalPrompt.id,
          title: 'Focus Mode Kickoff',
          content: 'Take three deep breaths and outline the top task.',
          category: DEFAULT_CATEGORY,
        }),
      ])
    );
  });

  test('allows deleting a prompt via the actions menu', async ({ page, storage, extensionId }) => {
    const promptToDelete = createPromptSeed({
      id: 'prompt-delete-1',
      title: 'Temporary note',
      content: 'This should be removed during the test.',
    });

    await seedLibrary(storage, {
      prompts: [promptToDelete],
      settings: {
        ...DEFAULT_SETTINGS,
        interfaceMode: 'popup',
      },
    });

    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);

    await expect(page.getByRole('heading', { name: promptToDelete.title })).toBeVisible();

    await page.getByRole('button', { name: `Edit ${promptToDelete.title}` }).click();
    await page.getByRole('button', { name: 'Delete prompt' }).click();

    const confirmDialog = page.getByRole('dialog', { name: 'Delete Prompt' });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Delete' }).click();

    await expect(page.getByText('Prompt deleted', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: promptToDelete.title })).toHaveCount(0);

    const prompts = await storage.getPrompts();
    expect(prompts).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: promptToDelete.id }),
      ])
    );
  });
});

test.describe('Settings', () => {
  test('persists interface mode changes', async ({ page, storage, extensionId }) => {
    await seedLibrary(storage, {
      settings: {
        ...DEFAULT_SETTINGS,
        interfaceMode: 'popup',
      },
    });

    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);

    await page.getByTestId('tab-settings').click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

    const sidePanelOption = page.getByRole('radio', { name: 'Side panel' });
    await sidePanelOption.click();

    await expect(sidePanelOption).toHaveAttribute('aria-checked', 'true');

    await expect.poll(async () => {
      const result = await storage.get<{ interfaceMode?: string }>('interfaceMode');
      return result.interfaceMode;
    }).toBe('sidepanel');
  });

  test('persists theme selection changes', async ({ page, storage, extensionId }) => {
    await seedLibrary(storage, {
      settings: {
        ...DEFAULT_SETTINGS,
        interfaceMode: 'popup',
      },
    });

    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);

    await page.getByTestId('tab-settings').click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

    const lightButton = page.getByRole('radio', { name: 'Light' });
    await lightButton.click();

    await expect.poll(async () => {
      const snapshot = await storage.get<{ settings?: { theme?: string } }>('settings');
      return snapshot.settings?.theme;
    }).toBe('light');
  });

  test('keeps previous theme when storage update fails', async ({ page, storage, extensionId, extensionErrors }) => {
    extensionErrors.allow('Failed to update theme', 'the test refuses the write of the settings, so the theme chosen is not saved');
    await seedLibrary(storage, {
      settings: {
        ...DEFAULT_SETTINGS,
        interfaceMode: 'popup',
      },
    });

    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);

    await page.getByTestId('tab-settings').click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

    // StorageManager awaits the promise form of set: the failed save is a rejected promise
    await page.evaluate(() => {
      const originalSet = chrome.storage.local.set.bind(chrome.storage.local);
      chrome.storage.local.set = ((items: Record<string, unknown>) => {
        if ('settings' in items) {
          chrome.storage.local.set = originalSet;
          return Promise.reject(new Error('Simulated storage failure'));
        }
        return originalSet(items);
      }) as typeof chrome.storage.local.set;
    });

    // The theme kept is what storage and the radios held before the click: wait for the refusal itself,
    // or the test could end before the write is even tried
    const refused = page.waitForEvent('console', { predicate: (message) => message.type() === 'error' && message.text().includes('Failed to update theme') });
    await page.getByRole('radio', { name: 'Light' }).click();
    await refused;

    await expect.poll(async () => {
      const snapshot = await storage.get<{ settings?: { theme?: string } }>('settings');
      return snapshot.settings?.theme;
    }).toBe('system');

    const systemButton = page.getByRole('radio', { name: 'System' });
    await expect(systemButton).toHaveAttribute('aria-checked', 'true');
  });
});
