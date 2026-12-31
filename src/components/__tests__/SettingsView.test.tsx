import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { RETRY_FAILURE_HOLD_MS } from '../../constants/ui';
import { ThemeProvider } from '../../contexts/ThemeContext';
import { ConfigurationEncoder } from '../../services/configurationEncoder';
import { AdmissionRefusedError } from '../../services/promptAdmission';
import { changeSiteSettings, enabledPlatforms, parseSiteSettings, SITE_SETTINGS_KEY } from '../../services/siteSettings';
import type { ImportPromptsReport } from '../../services/storage';
import { getChromeMockFunctions, getMockStorageManager, triggerChromeStorageChange } from '../../test/mocks';
import { keyboardAtCommits } from '../../test/utils/keyboardAtCommits';
import { pauseWrite } from '../../test/utils/storageGates';
import { type Category, DEFAULT_SETTINGS, type Prompt } from '../../types';
import SettingsView from '../SettingsView';

const createJsonFile = (contents: string): File => {
  const file = new File([contents], 'backup.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', {
    value: () => Promise.resolve(contents),
    configurable: true
  });
  return file;
};

// Renders Settings without waiting for it to load
const renderSettingsView = (showToastMock = vi.fn(), onStorageRefusedMock = vi.fn(), onToastSettingsChange = vi.fn()) => {
  const mockToastSettings = { enabled: true };

  return render(
    <ThemeProvider>
      <SettingsView
        showToast={showToastMock}
        toastSettings={mockToastSettings}
        onToastSettingsChange={onToastSettingsChange}
        onStorageRefused={onStorageRefusedMock}
      />
    </ThemeProvider>
  );
};

const renderSettings = async (showToastMock = vi.fn(), onStorageRefusedMock = vi.fn()) => {
  renderSettingsView(showToastMock, onStorageRefusedMock);
  // Read: Settings' header shows from its first render, its groups once the settings are read (My-Prompt-Manager-dmoc)
  await screen.findByRole('radiogroup', { name: 'Open in' });
  return { showToastMock, onStorageRefusedMock };
};

const STORAGE_REFUSAL = 'Storage quota exceeded. Please delete old prompts to free up space.';
const storageRefusal = () => Object.assign(new Error(STORAGE_REFUSAL), { type: 'STORAGE_QUOTA_EXCEEDED' });

/**
 * Makes the restore of the Backup's Prompts (StorageManager.importPrompts) restore each one through
 * `restore`, as importPrompts restores each: a Prompt Admission refuses is reported and skipped, any
 * other error stops the restore, the Prompts before it kept. Returns `restore` as a mock, to count
 * the Prompts it was given.
 */
const restoreEachWith = (restore: (prompt: Prompt) => Promise<Prompt>) => {
  const restoreOne = vi.fn(restore);
  vi.mocked(getMockStorageManager().importPrompts).mockImplementation(async (prompts: readonly Prompt[], report: ImportPromptsReport) => {
    for (const prompt of prompts) {
      try {
        report.imported(await restoreOne(prompt));
      } catch (error) {
        if (!(error instanceof AdmissionRefusedError)) {
          throw error;
        }
        report.refused(prompt, error);
      }
    }
  });
  return restoreOne;
};

/** What storage holds when each test opens Settings: Popup is the mode */
const STORED = {
  promptLibrarySettings: {
    enabledSites: ['chatgpt.com'],
    customSites: []
  },
  interfaceMode: 'popup',
  settings: DEFAULT_SETTINGS
};

describe('SettingsView', () => {
  beforeEach(() => {
    // Ensure window.alert exists for spying
    window.alert = vi.fn();

    const chromeMock = getChromeMockFunctions();
    (chromeMock.storage.local.get as Mock).mockResolvedValue(STORED);
    (chromeMock.storage.local.set as Mock).mockResolvedValue(undefined);
    (chromeMock.storage.local.clear as Mock).mockResolvedValue(undefined);
    (chromeMock.tabs.query as Mock).mockResolvedValue([]);
    const storageMock = getMockStorageManager();
    storageMock.getPrompts.mockResolvedValue([]);
    storageMock.getCategories.mockResolvedValue([]);
  });

  it('imports prompts and categories from a valid backup', async () => {
    const storageMock = getMockStorageManager();
    const chromeMock = getChromeMockFunctions();
    const showToastMock = vi.fn();

    await renderSettings(showToastMock);
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
      expect(storageMock.getCategories).toHaveBeenCalled();
    });

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();

    const prompts: Prompt[] = [
      { id: 'p1', title: 'Greeting', content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 }
    ];
    const categories: Category[] = [{ id: 'c1', name: 'Custom' }];
    const backupContents = JSON.stringify({ prompts, categories, version: '1.0' });
    const file = createJsonFile(backupContents);

    await userEvent.upload(fileInput as HTMLInputElement, file);

    await waitFor(() => {
      expect(storageMock.importCategory).toHaveBeenCalledWith(categories[0]);
      expect(storageMock.importPrompts).toHaveBeenCalledWith(prompts, expect.anything());
    });

    expect(showToastMock).toHaveBeenCalledWith('Backup imported', 'success', { sub: expect.stringMatching(/prompt/) });
    expect((chromeMock.storage.local.get as Mock).mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('skips a refused item, restores the rest, and says what was skipped', async () => {
    const storageMock = getMockStorageManager();
    const showToastMock = vi.fn();
    const restoreOne = restoreEachWith((prompt: Prompt) => {
      if (prompt.id === 'bad') {
        return Promise.reject(
          new AdmissionRefusedError({
            content: {
              field: 'content',
              reason: 'too_long',
              length: 20_001,
              max: 20_000,
              message: 'Content cannot exceed 20,000 characters'
            }
          })
        );
      }
      return Promise.resolve(prompt);
    });

    await renderSettings(showToastMock);
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    const prompts: Prompt[] = [
      { id: 'good', title: 'Fine', content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 },
      { id: 'bad', title: 'Too long', content: 'x', category: 'Uncategorized', createdAt: 1, updatedAt: 1 },
      { id: 'good2', title: 'Also fine', content: 'Hi', category: 'Uncategorized', createdAt: 1, updatedAt: 1 }
    ];
    await userEvent.upload(
      fileInput as HTMLInputElement,
      createJsonFile(JSON.stringify({ prompts, categories: [], version: '1.0' }))
    );

    await waitFor(() => {
      expect(restoreOne).toHaveBeenCalledTimes(3);
    });
    await waitFor(() => {
      expect(showToastMock).toHaveBeenCalledWith('Skipped 1', 'warning', { sub: 'Imported 2 prompts and 0 categories. See Your data.' });
    });
    const report = screen.getByRole('status', { name: 'Import report' });
    expect(within(report).getByText('"Too long"')).toBeInTheDocument();
    expect(within(report).getByText('Content cannot exceed 20,000 characters')).toBeInTheDocument();
  });

  // My-Prompt-Manager-1xi: a toast shows 80 characters, so the skipped titles and reasons stay in
  // the Backup & Restore card, every one of them, until dismissed; the toast only points there
  it('lists every skipped Prompt with its reason in full, past what a toast shows', async () => {
    const storageMock = getMockStorageManager();
    const refusal = () => new AdmissionRefusedError({
      content: { field: 'content', reason: 'too_long', length: 20_001, max: 20_000, message: 'Content cannot exceed 20,000 characters' }
    });
    restoreEachWith((prompt: Prompt) =>
      prompt.id.startsWith('bad') ? Promise.reject(refusal()) : Promise.resolve(prompt)
    );

    const { showToastMock } = await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    const titles = [
      'Quarterly business review summary for the leadership team, with every open risk',
      'Detailed onboarding checklist for new engineers joining the platform squad this year',
      'Long-form blog post outline about migrating a legacy monolith to small services'
    ];
    const prompts: Prompt[] = [
      { id: 'good', title: 'Fine', content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 },
      ...titles.map((title, i) => ({ id: `bad${String(i)}`, title, content: 'x', category: 'Uncategorized', createdAt: 1, updatedAt: 1 }))
    ];
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(fileInput, createJsonFile(JSON.stringify({ prompts, categories: [], version: '1.0' })));

    const report = await screen.findByRole('status', { name: 'Import report' });
    expect(within(report).getByText('Skipped 3 items')).toBeInTheDocument();
    for (const title of titles) {
      const item = within(report).getByText(`"${title}"`).closest('li') as HTMLElement;
      expect(item).toHaveTextContent('Content cannot exceed 20,000 characters');
    }
    // The Notification only counts them: the titles stay in the report
    expect(showToastMock).toHaveBeenCalledWith('Skipped 3', 'warning', { sub: 'Imported 1 prompt and 0 categories. See Your data.' });

    await userEvent.click(within(report).getByRole('button', { name: 'Dismiss import report' }));
    expect(screen.queryByRole('status', { name: 'Import report' })).not.toBeInTheDocument();
  });

  // My-Prompt-Manager-lqu: one reads in the singular, and the Categories a restore creates for the
  // Prompts that name them (PR #487) count with the Backup's own
  it('says "1 prompt and 1 category", counting the Category a restore creates', async () => {
    const storageMock = getMockStorageManager();
    let library: Category[] = [];
    storageMock.getCategories.mockImplementation(() => Promise.resolve(library));
    restoreEachWith((prompt: Prompt) => {
      library = [...library, { id: 'created', name: prompt.category }];
      return Promise.resolve(prompt);
    });

    const { showToastMock } = await renderSettings();
    await waitFor(() => {
      expect(storageMock.getCategories).toHaveBeenCalled();
    });

    const prompt = { id: 'p1', title: 'Chess opening drill', content: 'Hello', category: 'Play', createdAt: 1, updatedAt: 1 };
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    await userEvent.upload(fileInput, createJsonFile(JSON.stringify({ prompts: [prompt], version: '1.0' })));

    await waitFor(() => {
      expect(showToastMock).toHaveBeenCalledWith('Backup imported', 'success', { sub: '1 prompt and 1 category' });
    });
  });

  it('says in an error toast, not an alert, that a file which is not JSON is invalid', async () => {
    const storageMock = getMockStorageManager();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);

    const { showToastMock } = await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
      expect(storageMock.getCategories).toHaveBeenCalled();
    });

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    const badFile = createJsonFile('not-json');

    await userEvent.upload(fileInput as HTMLInputElement, badFile);

    await waitFor(() => {
      expect(showToastMock).toHaveBeenCalledWith('Import failed', 'error', { sub: expect.stringMatching(/invalid json/i) });
    });
    expect(alertSpy).not.toHaveBeenCalled();
    expect(storageMock.importPrompts).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it.each([
    ['a null entry', null],
    ['a Prompt without an id', { title: 'No id', content: 'Hello', category: 'Uncategorized' }]
  ])('rejects a backup with %s before restoring anything', async (_label, badEntry) => {
    const storageMock = getMockStorageManager();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);

    const { showToastMock } = await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    const good = { id: 'good', title: 'Fine', content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 };
    await userEvent.upload(
      fileInput as HTMLInputElement,
      createJsonFile(JSON.stringify({ prompts: [good, badEntry], categories: [], version: '1.0' }))
    );

    await waitFor(() => {
      expect(showToastMock).toHaveBeenCalledWith('Import failed', 'error', { sub: expect.stringMatching(/one or more prompts have invalid structure/i) });
    });
    expect(alertSpy).not.toHaveBeenCalled();
    expect(storageMock.importPrompts).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('rejects a backup with a null Category entry before restoring anything', async () => {
    const storageMock = getMockStorageManager();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);

    const { showToastMock } = await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    await userEvent.upload(
      fileInput as HTMLInputElement,
      createJsonFile(JSON.stringify({ prompts: [], categories: [{ id: 'c1', name: 'Custom' }, null], version: '1.0' }))
    );

    await waitFor(() => {
      expect(showToastMock).toHaveBeenCalledWith('Import failed', 'error', { sub: expect.stringMatching(/^Invalid backup file: one or more categories .*\.$/) });
    });
    expect(alertSpy).not.toHaveBeenCalled();
    expect(storageMock.importCategory).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  // My-Prompt-Manager-ag4: the Prompts imported before the refusal stay in the Library, so the
  // refusal says how many; like a refused save, it opens the storage warning (PR #465)
  it('opens the storage warning, saying how many Prompts were imported, when storage stops an import', async () => {
    const storageMock = getMockStorageManager();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    let stored = 0;
    const restoreOne = restoreEachWith((prompt: Prompt) => {
      if (stored === 2) {
        return Promise.reject(storageRefusal());
      }
      stored += 1;
      return Promise.resolve(prompt);
    });

    const { showToastMock, onStorageRefusedMock } = await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });
    const loadsBeforeImport = storageMock.getPrompts.mock.calls.length;
    // My-Prompt-Manager-tg6l: the warning opens as Import's busy state ends, its hold passed
    const atRefusal: { after: number; importBusy: string | null }[] = [];
    let chosenAt = 0;
    onStorageRefusedMock.mockImplementation(() => {
      atRefusal.push({ after: performance.now() - chosenAt, importBusy: screen.getByRole('button', { name: /^Import/ }).getAttribute('aria-disabled') });
    });

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    const prompts: Prompt[] = Array.from({ length: 4 }, (_, i) => (
      { id: `p${String(i)}`, title: `Prompt ${String(i)}`, content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 }
    ));
    chosenAt = performance.now();
    await userEvent.upload(
      fileInput as HTMLInputElement,
      createJsonFile(JSON.stringify({ prompts, categories: [], version: '1.0' }))
    );

    await waitFor(() => {
      expect(onStorageRefusedMock).toHaveBeenCalledWith(
        `The import stopped when storage was full: 2 of 4 prompts were imported. ${STORAGE_REFUSAL}`
      );
    });
    // Within a timer's 1 ms rounding of the hold, and in the task that ends the busy state
    expect(atRefusal).toHaveLength(1);
    expect(atRefusal[0].after).toBeGreaterThanOrEqual(RETRY_FAILURE_HOLD_MS - 1);
    expect(atRefusal[0].importBusy).toBe('true');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Import' })).not.toHaveAttribute('aria-disabled');
    });
    expect(restoreOne).toHaveBeenCalledTimes(3);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(showToastMock).not.toHaveBeenCalledWith(expect.anything(), 'error', expect.anything());
    // Settings shows the Prompts that were imported
    await waitFor(() => {
      expect(storageMock.getPrompts.mock.calls.length).toBeGreaterThan(loadsBeforeImport);
    });
    alertSpy.mockRestore();
  });

  // My-Prompt-Manager-5ar: the Prompts imported before the error stay in the Library, so an import
  // stopped by an error other than storage says how many, and why it stopped
  it('says how many Prompts were imported, and why, when another error stops an import', async () => {
    const storageMock = getMockStorageManager();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    let stored = 0;
    const restoreOne = restoreEachWith((prompt: Prompt) => {
      if (stored === 2) {
        return Promise.reject(
          Object.assign(new Error('Storage API is unavailable. Please try again later.'), { type: 'STORAGE_UNAVAILABLE' })
        );
      }
      stored += 1;
      return Promise.resolve(prompt);
    });

    const { showToastMock, onStorageRefusedMock } = await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });
    const loadsBeforeImport = storageMock.getPrompts.mock.calls.length;
    // My-Prompt-Manager-tg6l: the Notification and the report show as Import's busy state ends, its
    // hold passed
    const atNotification: { after: number; importBusy: string | null; report: boolean }[] = [];
    let chosenAt = 0;
    showToastMock.mockImplementation(() => {
      atNotification.push({
        after: performance.now() - chosenAt,
        importBusy: screen.getByRole('button', { name: /^Import/ }).getAttribute('aria-disabled'),
        report: screen.queryByRole('status', { name: 'Import report' }) !== null
      });
    });

    const prompts: Prompt[] = Array.from({ length: 4 }, (_, i) => (
      { id: `p${String(i)}`, title: `Prompt ${String(i)}`, content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 }
    ));
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    chosenAt = performance.now();
    await userEvent.upload(fileInput, createJsonFile(JSON.stringify({ prompts, categories: [], version: '1.0' })));

    const report = await screen.findByRole('status', { name: 'Import report' });
    expect(report).toHaveTextContent('The import stopped: 2 of 4 prompts were imported.');
    expect(report).toHaveTextContent('Storage API is unavailable. Please try again later.');
    expect(showToastMock).toHaveBeenCalledWith('Import stopped', 'error', { sub: '2 of 4 prompts were imported. See Your data.' });
    // Within a timer's 1 ms rounding of the hold, in the task that ends the busy state: no report
    // committed before it, the Notification, the report and the idle Import in one commit
    expect(atNotification).toHaveLength(1);
    expect(atNotification[0].after).toBeGreaterThanOrEqual(RETRY_FAILURE_HOLD_MS - 1);
    expect(atNotification[0]).toMatchObject({ importBusy: 'true', report: false });
    expect(screen.getByRole('button', { name: 'Import' })).not.toHaveAttribute('aria-disabled');
    expect(restoreOne).toHaveBeenCalledTimes(3);
    expect(onStorageRefusedMock).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    // Settings shows the Prompts that were imported
    await waitFor(() => {
      expect(storageMock.getPrompts.mock.calls.length).toBeGreaterThan(loadsBeforeImport);
    });
    alertSpy.mockRestore();
  });

  // Chrome takes the keyboard away from a disabled button: Import stays focusable, so the keyboard
  // can come back to it when the storage warning closes, but does nothing until the import ends
  it('keeps Import focusable but inactive while an import runs', async () => {
    const storageMock = getMockStorageManager();
    let finishImport: () => void = () => undefined;
    restoreEachWith((prompt: Prompt) =>
      new Promise(resolve => { finishImport = () => { resolve(prompt); }; })
    );

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    const prompt = { id: 'p1', title: 'Fine', content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 };
    await userEvent.upload(fileInput, createJsonFile(JSON.stringify({ prompts: [prompt], categories: [], version: '1.0' })));

    const importing = await screen.findByRole('button', { name: /importing/i });
    expect(importing).toHaveAttribute('aria-disabled', 'true');
    expect(importing).toBeEnabled();
    const openFileChooser = vi.spyOn(fileInput, 'click');
    await userEvent.click(importing);
    expect(openFileChooser).not.toHaveBeenCalled();

    finishImport();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Import' })).not.toHaveAttribute('aria-disabled');
    });
  });

  // My-Prompt-Manager-71n: the bar shows what Chrome counts (getBytesInUse) against its quota (QUOTA_BYTES)
  it('shows the bytes Chrome stores against its quota in the Your data bar', async () => {
    const storageMock = getMockStorageManager();
    storageMock.getStorageUsage.mockResolvedValue({ used: 4_404_019, total: 10_485_760 });

    await renderSettings();

    const bar = await screen.findByRole('progressbar', { name: 'Storage usage' });
    await waitFor(() => {
      expect(bar).toHaveAttribute('aria-valuenow', '42');
    });
    expect(screen.getByText('4.2 MB of 10 MB')).toBeInTheDocument();
    expect(bar.firstElementChild).toHaveStyle({ width: '42%' });
  });

  // Review round 1 (Codex): writes land after the first reading (the default Category written on load,
  // the site settings saved after it, Clear All Data), so the bar reads Chrome's use again after each
  it('reads Chrome storage use again after every write to local storage', async () => {
    const storageMock = getMockStorageManager();
    storageMock.getStorageUsage.mockResolvedValue({ used: 80, total: 10_485_760 });

    await renderSettings();
    expect(await screen.findByText('80 Bytes of 10 MB')).toBeInTheDocument();

    storageMock.getStorageUsage.mockResolvedValue({ used: 309, total: 10_485_760 });
    await act(async () => {
      triggerChromeStorageChange({ promptLibrarySettings: { newValue: { enabledSites: [] } } });
      await Promise.resolve();
    });

    expect(await screen.findByText('309 Bytes of 10 MB')).toBeInTheDocument();
  });

  it('clears all data through StorageManager, which takes the storage locks', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();
    const showToastMock = vi.fn();

    await renderSettings(showToastMock);
    await userEvent.click(await screen.findByRole('button', { name: 'Clear All Data' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, Clear All Data' }));

    await waitFor(() => {
      expect(showToastMock).toHaveBeenCalledWith('All data cleared', 'success');
    });
    expect(storageMock.clearAllData).toHaveBeenCalledTimes(1);
    // The one removal is StorageManager's (every key but the What's new record): a direct clear
    // would skip the locks another context's write holds
    expect(chromeMock.storage.local.remove).toHaveBeenCalledTimes(1);
    expect(chromeMock.storage.local.clear).not.toHaveBeenCalled();
  });

  it('resets settings to defaults after confirmation', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();
    const showToastMock = vi.fn();

    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: { enabledSites: [], customSites: [] },
      interfaceMode: 'sidepanel',
      settings: {
        ...DEFAULT_SETTINGS,
        theme: 'dark',
        sortOrder: 'createdAt',
        defaultCategory: 'Work'
      }
    });

    await renderSettings(showToastMock);
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
      expect(storageMock.getCategories).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(chromeMock.storage.local.get as Mock).toHaveBeenCalled();
    });

    const resetButton = await screen.findByRole('button', { name: /reset to defaults/i });
    await userEvent.click(resetButton);

    const confirmButton = await screen.findByRole('button', { name: /yes, reset settings/i });
    await userEvent.click(confirmButton);

    await waitFor(() => {
      expect(chromeMock.storage.local.set).toHaveBeenCalledWith({ interfaceMode: 'popup' });
    });

    // Nothing stored is what the defaults mean: the Site settings are removed, never written as a copy
    expect(vi.mocked(chrome.storage.local.remove)).toHaveBeenCalledWith('promptLibrarySettings');
    const siteSettingsWrites = (chromeMock.storage.local.set as Mock).mock.calls.filter(
      ([items]) => (items as Record<string, unknown>).promptLibrarySettings !== undefined
    );
    expect(siteSettingsWrites).toEqual([]);

    expect(storageMock.updateSettings).toHaveBeenCalledWith({
      ...DEFAULT_SETTINGS,
      theme: 'system',
      sortOrder: 'updatedAt',
      defaultCategory: 'Uncategorized'
    });

    expect(showToastMock).toHaveBeenCalledWith('Settings reset', 'success', { sub: 'Back to defaults' });
  });

  it('shows the saved Library sort and saves a new one in its natural direction', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();
    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [] },
      interfaceMode: 'popup',
      settings: { ...DEFAULT_SETTINGS, sortOrder: 'usageCount', sortDirection: 'asc' }
    });
    vi.mocked(storageMock.updateSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, sortOrder: 'title', sortDirection: 'asc' });
    await renderSettings();

    const select = await screen.findByLabelText('Sort prompts by');
    expect(select).toHaveValue('usageCount');

    await userEvent.selectOptions(select, 'title');

    await waitFor(() => {
      expect(storageMock.updateSettings).toHaveBeenCalledWith({ sortOrder: 'title', sortDirection: 'asc' });
    });
    expect(select).toHaveValue('title');
  });

  // My-Prompt-Manager-76r.2: a save is one change, which the Site settings module applies to what storage
  // holds. Settings shows the result; what the module does with storage is tested in siteSettings.test.ts
  describe('the Site settings', () => {
    const siteSettingsWrites = () =>
      (getChromeMockFunctions().storage.local.set as Mock).mock.calls.filter(
        ([items]) => (items as Record<string, unknown>).promptLibrarySettings !== undefined
      );
    // Lets what a load or a change left pending settle
    const waitPastTheDebounce = () => act(async () => {
      await new Promise(resolve => { setTimeout(resolve, 50); });
    });

    beforeEach(() => {
      const chromeMock = getChromeMockFunctions();
      (chromeMock.tabs.query as Mock).mockResolvedValue([{ id: 7, url: 'https://claude.ai/new' }]);
      (chromeMock.tabs.sendMessage as Mock).mockResolvedValue(undefined);
    });

    // My-Prompt-Manager-see: loading the Site settings is not a change
    it('opening Settings neither saves the Site settings nor sends them to the tabs', async () => {
      const chromeMock = getChromeMockFunctions();

      await renderSettings();
      await screen.findByRole('switch', { name: 'ChatGPT' });
      await waitPastTheDebounce();

      expect(siteSettingsWrites()).toHaveLength(0);
      expect(vi.mocked(chrome.storage.local.remove)).not.toHaveBeenCalled();
      expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
      expect(screen.getByRole('radio', { name: 'Side panel' })).toBeEnabled();
    });

    // My-Prompt-Manager-tvd: the tabs follow the key in storage, so none is sent a message
    it('saves a switch the user flips at once and shows it, with no message to the tabs', async () => {
      const chromeMock = getChromeMockFunctions();

      await renderSettings();
      const claude = await screen.findByRole('switch', { name: 'Claude' });
      expect(claude).toHaveAttribute('aria-checked', 'false');
      await userEvent.click(claude);

      await waitFor(() => {
        expect(claude).toHaveAttribute('aria-checked', 'true');
      });
      const writes = siteSettingsWrites();
      expect(writes).toHaveLength(1);
      const saved = (writes[0][0] as { promptLibrarySettings: unknown }).promptLibrarySettings;
      expect(enabledPlatforms(parseSiteSettings(saved))).toEqual(['claude.ai', 'chatgpt.com']);
      expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('puts the switch back and says so when the save fails', async () => {
      const chromeMock = getChromeMockFunctions();
      const showToastMock = vi.fn();
      (chromeMock.storage.local.set as Mock).mockRejectedValue(new Error('quota'));

      await renderSettings(showToastMock);
      const claude = await screen.findByRole('switch', { name: 'Claude' });
      await userEvent.click(claude);

      await waitFor(() => {
        expect(showToastMock).toHaveBeenCalledWith("Couldn't save the setting", 'error');
      });
      expect(claude).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByRole('switch', { name: 'ChatGPT' })).toHaveAttribute('aria-checked', 'true');
      expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
    });

    // A load that fails shows the defaults. A change is applied to what storage holds, never to the defaults
    // shown: while storage cannot be read, it is refused and nothing is written
    it('refuses a change, and writes nothing, while storage cannot be read', async () => {
      const chromeMock = getChromeMockFunctions();
      const showToastMock = vi.fn();
      (chromeMock.storage.local.get as Mock).mockRejectedValue(new Error('storage unavailable'));

      await renderSettings(showToastMock);
      // The defaults are shown: Claude is on, where storage may have had it off
      const claude = await screen.findByRole('switch', { name: 'Claude' });
      expect(claude).toHaveAttribute('aria-checked', 'true');
      await userEvent.click(claude);

      await waitFor(() => {
        expect(showToastMock).toHaveBeenCalledWith("Couldn't save the setting", 'error');
      });
      expect(siteSettingsWrites()).toHaveLength(0);
      expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
      expect(claude).toHaveAttribute('aria-checked', 'true');
    });

    // My-Prompt-Manager-6bvn: Settings disabled every switch of AI sites, Debug mode's, and locked "Open
    // in", while any change of the Site settings saved. Chrome takes the keyboard from a disabled button,
    // so Space on a switch left it on the document. A switch now waits for its own change alone, busy
    // and aria-disabled, never disabled, keeping the keyboard; the others stay free, as
    // changeSiteSettings applies each change under the Site settings lock to what storage holds then
    describe('a switch while its own change saves (My-Prompt-Manager-6bvn)', () => {
      /**
       * Storage as the fake of setup.ts keeps it, which the beforeEach replaced with fixed answers: each
       * change then reads what the one before it wrote
       */
      const restoreTheStorageFake = async () => {
        vi.mocked(chrome.storage.local.get).mockReset();
        vi.mocked(chrome.storage.local.set).mockReset();
        await chrome.storage.local.set({
          [SITE_SETTINGS_KEY]: { enabledSites: ['chatgpt.com'], customSites: [] },
          interfaceMode: 'popup',
          settings: DEFAULT_SETTINGS
        });
      };

      const storedPlatforms = async () =>
        enabledPlatforms(parseSiteSettings((await chrome.storage.local.get(SITE_SETTINGS_KEY))[SITE_SETTINGS_KEY]));

      // Settings, with where the keyboard is at the end of each commit
      const renderWatched = async (showToastMock = vi.fn()) => {
        const keyboard = keyboardAtCommits();
        render(keyboard.wrap(
          <ThemeProvider>
            <SettingsView showToast={showToastMock} toastSettings={{ enabled: true }} onToastSettingsChange={vi.fn()} onStorageRefused={vi.fn()} />
          </ThemeProvider>
        ));
        await screen.findByRole('radiogroup', { name: 'Open in' });
        return keyboard;
      };

      // Busy as the Loading State says: aria-disabled, never disabled, the spinner in its knob
      const expectBusy = (control: HTMLElement) => {
        expect(control).toBeEnabled();
        expect(control).toHaveAttribute('aria-disabled', 'true');
        expect(within(control).getByTestId('switch-spinner')).toBeInTheDocument();
      };
      const expectFree = (control: HTMLElement) => {
        expect(control).toBeEnabled();
        expect(control).not.toHaveAttribute('aria-disabled');
        expect(within(control).queryByTestId('switch-spinner')).not.toBeInTheDocument();
      };

      it.each([
        { name: 'Claude', from: 'false', to: 'true' },
        { name: 'Debug mode', from: 'false', to: 'true' }
      ])('Space on $name: the keyboard stays on it through the save, never on the document, the switch busy until it is saved', async ({ name, from, to }) => {
        await restoreTheStorageFake();
        const keyboard = await renderWatched();
        const user = userEvent.setup();
        const toggle = await screen.findByRole('switch', { name });
        expect(toggle).toHaveAttribute('aria-checked', from);
        act(() => { toggle.focus(); });

        // The write held, released whatever happens: it would keep the Site settings lock from every later test
        const held = pauseWrite(SITE_SETTINGS_KEY);
        try {
          keyboard.start();
          await user.keyboard(' ');
          await held.reached;

          // Where the keyboard is at each commit of the press: on the switch, never on the document, nor
          // on a disabled switch, which Chrome takes it off at its next rendering update
          expect(keyboard.commits()).toBeGreaterThan(0);
          expect(keyboard.onDisabled()).toEqual([]);
          expect(keyboard.onDocument()).toEqual([]);
          expect(toggle).toHaveFocus();
          expectBusy(toggle);
          expect(toggle).toHaveAttribute('aria-checked', from);
          // Space again while it saves: refused, the keyboard kept
          await user.keyboard(' ');
          expect(toggle).toHaveFocus();
          expectBusy(toggle);

          held.resume();
          await waitFor(() => { expect(toggle).toHaveAttribute('aria-checked', to); });
          await waitFor(() => { expectFree(toggle); });
          expect(toggle).toHaveFocus();
          expect(keyboard.onDisabled()).toEqual([]);
          expect(keyboard.onDocument()).toEqual([]);
        } finally {
          held.resume();
        }
      });

      it('the other switches and "Open in" stay free while one saves, and keep a keyboard they hold: a change made meanwhile waits its turn, and neither is lost', async () => {
        await restoreTheStorageFake();
        const keyboard = await renderWatched();
        const user = userEvent.setup();
        const claude = await screen.findByRole('switch', { name: 'Claude' });
        const chatGpt = screen.getByRole('switch', { name: 'ChatGPT' });
        const debugMode = screen.getByRole('switch', { name: 'Debug mode' });
        const modes = screen.getByRole('radiogroup', { name: 'Open in' });

        const held = pauseWrite(SITE_SETTINGS_KEY);
        try {
          await user.click(claude);
          await held.reached;
          expectBusy(claude);
          expectFree(chatGpt);
          expectFree(debugMode);
          expect(modes).not.toHaveAttribute('aria-disabled');
          for (const radio of within(modes).getAllByRole('radio')) {
            expect(radio).not.toHaveAttribute('aria-disabled');
          }

          // ChatGPT, with the keyboard, turned off: its change waits for Claude's, which holds the lock,
          // and its switch waits with it, keeping the keyboard
          act(() => { chatGpt.focus(); });
          keyboard.start();
          await user.keyboard(' ');
          expect(keyboard.onDisabled()).toEqual([]);
          expect(chatGpt).toHaveFocus();
          expectBusy(chatGpt);
          expect(chatGpt).toHaveAttribute('aria-checked', 'true');

          held.resume();
          await waitFor(() => {
            expect(claude).toHaveAttribute('aria-checked', 'true');
            expect(chatGpt).toHaveAttribute('aria-checked', 'false');
          });
          await waitFor(() => {
            expectFree(claude);
            expectFree(chatGpt);
          });
          expect(chatGpt).toHaveFocus();
          // Each change applied to what the other stored
          expect(await storedPlatforms()).toEqual(['claude.ai']);
          expect(keyboard.onDisabled()).toEqual([]);
          expect(keyboard.onDocument()).toEqual([]);
        } finally {
          held.resume();
        }
      });

      // Never disabled, the switch keeps the keyboard: the repeats of an Enter held down, each let through
      // once the save before it has ended, would toggle it back and forth. Space acts on its keyup
      it.each([
        { held: 'an Enter', keys: '{Enter>6/}' },
        { held: 'a Space', keys: '[Space>6/]' }
      ])('$held held down on a switch whose save ends at once changes it once, the keyboard kept on it', async ({ keys }) => {
        await restoreTheStorageFake();
        const keyboard = await renderWatched();
        const user = userEvent.setup();
        const claude = await screen.findByRole('switch', { name: 'Claude' });
        act(() => { claude.focus(); });
        const set = vi.mocked(chrome.storage.local.set);
        set.mockClear();

        keyboard.start();
        await user.keyboard(keys);
        await waitFor(() => { expectFree(claude); });

        const siteSettingsWrites = set.mock.calls.filter(([items]) => SITE_SETTINGS_KEY in items);
        expect(siteSettingsWrites).toHaveLength(1);
        expect(claude).toHaveAttribute('aria-checked', 'true');
        expect((await storedPlatforms()).sort()).toEqual(['chatgpt.com', 'claude.ai']);
        expect(claude).toHaveFocus();
        expect(keyboard.onDisabled()).toEqual([]);
        expect(keyboard.onDocument()).toEqual([]);
      });

      it(`a change that fails holds its switch busy, with the keyboard, ${String(RETRY_FAILURE_HOLD_MS)} ms from the press, then says so with the idle switch where storage has it`, async () => {
        const showToastMock = vi.fn();
        (getChromeMockFunctions().storage.local.set as Mock).mockRejectedValue(new Error('quota'));
        const keyboard = await renderWatched(showToastMock);
        const user = userEvent.setup();
        const claude = await screen.findByRole('switch', { name: 'Claude' });
        // What shows as the Notification is shown: the switch still busy, its hold passed
        const atNotification: { after: number; busy: string | null }[] = [];
        let pressedAt = 0;
        showToastMock.mockImplementation(() => {
          atNotification.push({ after: performance.now() - pressedAt, busy: claude.getAttribute('aria-disabled') });
        });
        act(() => { claude.focus(); });
        keyboard.start();

        pressedAt = performance.now();
        await user.keyboard(' ');
        expectBusy(claude);

        await waitFor(() => {
          expect(showToastMock).toHaveBeenCalledWith("Couldn't save the setting", 'error');
        });
        // Within a timer's 1 ms rounding of the hold, in the task that ends the busy state
        expect(atNotification).toHaveLength(1);
        expect(atNotification[0].after).toBeGreaterThanOrEqual(RETRY_FAILURE_HOLD_MS - 1);
        expect(atNotification[0].busy).toBe('true');
        expectFree(claude);
        expect(claude).toHaveAttribute('aria-checked', 'false');
        expect(claude).toHaveFocus();
        expect(keyboard.onDisabled()).toEqual([]);
        expect(keyboard.onDocument()).toEqual([]);
      });
    });

    // My-Prompt-Manager-0qbx and My-Prompt-Manager-hwzy: Add a custom site's form waits for the save
    // (handleAddCustomSiteCallback). It closed at once, and a save that failed lost the address; saved,
    // the site's row is there as the form closes, for the keyboard to land on its switch
    describe('a custom site added by hand, Chrome granting it', () => {
      beforeEach(() => {
        const chromeMock = getChromeMockFunctions();
        // No current tab: the form fills nothing in from it, and 'Add a custom site' is on
        (chromeMock.tabs.query as Mock).mockResolvedValue([]);
        (chromeMock.permissions.request as Mock).mockResolvedValue(true);
        (chromeMock.runtime.sendMessage as Mock).mockResolvedValue({ success: true });
      });

      const addTheSite = async () => {
        await userEvent.click(await screen.findByRole('button', { name: /Add a custom site/ }));
        await userEvent.click(screen.getByRole('button', { name: /Manual Configuration/ }));
        const url = screen.getByLabelText('Website URL *');
        await userEvent.type(url, 'chat.example.com');
        await userEvent.type(screen.getByLabelText('Display Name'), 'Chat Example');
        const addSite = screen.getByRole('button', { name: 'Add Site' });
        act(() => { addSite.focus(); });
        await userEvent.keyboard('{Enter}');
        return { url, addSite };
      };

      it('cannot be saved: the form stays open with the address, says the site was not saved, and marks nothing', async () => {
        const chromeMock = getChromeMockFunctions();
        (chromeMock.storage.local.set as Mock).mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'));
        const { showToastMock } = await renderSettings();

        const { url, addSite } = await addTheSite();

        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save the site. Please try again.");
        // Said once, beside Add Site: no Notification with it (My-Prompt-Manager-2vqm)
        expect(showToastMock).not.toHaveBeenCalled();
        expect(url).toHaveValue('chat.example.com');
        expect(url).not.toHaveAttribute('aria-invalid');
        expect(addSite).toHaveAccessibleName('Add Site');
        expect(addSite).toHaveFocus();
        expect(screen.queryByRole('switch', { name: 'Chat Example' })).not.toBeInTheDocument();
      });

      // My-Prompt-Manager-uml4: the grant replaced the site the other surface had added while Chrome asked, its
      // picked place included, and said nothing
      it('a site of its hostname stored while Chrome asks, not shown here yet: kept as it is, the reason beside Add Site, and it is shown', async () => {
        const chromeMock = getChromeMockFunctions();
        let grant: (granted: boolean) => void = () => undefined;
        (chromeMock.permissions.request as Mock).mockReturnValue(new Promise<boolean>((resolve) => { grant = resolve; }));
        const { showToastMock } = await renderSettings();
        const { addSite } = await addTheSite();
        await screen.findByRole('button', { name: 'Adding Site...' });

        const theirs = { hostname: 'chat.example.com', displayName: 'Added meanwhile', enabled: true, dateAdded: 1, positioning: { mode: 'custom', selector: '#picked', placement: 'after' } };
        (chromeMock.storage.local.get as Mock).mockResolvedValue({ ...STORED, promptLibrarySettings: { ...STORED.promptLibrarySettings, customSites: [theirs] } });
        grant(true);

        expect(await screen.findByRole('alert')).toHaveTextContent('A custom site for this hostname was added meanwhile. Nothing was saved.');
        expect(siteSettingsWrites()).toEqual([]);
        expect(showToastMock).not.toHaveBeenCalled();
        expect(addSite).toHaveFocus();
        expect(screen.getByRole('switch', { name: 'Added meanwhile' })).toHaveAttribute('aria-checked', 'true');
      });

      // My-Prompt-Manager-2vqm: with no form left to say why, the Notification says it
      it('cannot be saved once Settings is left while Chrome asked: a Notification says so, once', async () => {
        const chromeMock = getChromeMockFunctions();
        let grant: (granted: boolean) => void = () => undefined;
        (chromeMock.permissions.request as Mock).mockReturnValue(new Promise<boolean>((resolve) => { grant = resolve; }));
        (chromeMock.storage.local.set as Mock).mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'));
        const showToastMock = vi.fn();
        const { unmount } = renderSettingsView(showToastMock);
        await screen.findByRole('radiogroup', { name: 'Open in' });
        await addTheSite();
        await screen.findByRole('button', { name: 'Adding Site...' });

        unmount();
        grant(true);

        await waitFor(() => { expect(showToastMock).toHaveBeenCalledWith("Couldn't save the setting", 'error', { sub: undefined }); });
        expect(showToastMock).toHaveBeenCalledTimes(1);
      });

      it('saved: the form closes, and the keyboard is on the switch of the site added', async () => {
        await renderSettings();

        const { addSite } = await addTheSite();

        await waitFor(() => { expect(addSite).not.toBeInTheDocument(); });
        const added = screen.getByRole('switch', { name: 'Chat Example' });
        expect(added).toHaveAttribute('aria-checked', 'true');
        expect(added).toHaveFocus();
        const writes = siteSettingsWrites();
        expect(writes).toHaveLength(1);
        const saved = (writes[0][0] as { promptLibrarySettings: unknown }).promptLibrarySettings;
        expect(parseSiteSettings(saved).customSites.map((site) => site.hostname)).toEqual(['chat.example.com']);
      });
    });

    // Import Configuration waits for the same save (handleConfirmImport): one that fails keeps the preview
    // open and says so, where the save it never saw failing said "Configuration imported" and closed it
    // (DESIGN_GUIDELINES, Text Input with Error). On the storage fake itself, so that what is stored is
    // what storage holds: My-Prompt-Manager-kgro, Replace & Import removed the site of the same hostname
    // in a write of its own before the add, and an add that failed lost it
    describe('a configuration code that replaces a custom site, Chrome granting it', () => {
      const WIKI = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1 };

      const storedCustomSites = async () =>
        parseSiteSettings((await chrome.storage.local.get(SITE_SETTINGS_KEY))[SITE_SETTINGS_KEY]).customSites;

      beforeEach(async () => {
        const chromeMock = getChromeMockFunctions();
        // Back to the storage fake of src/test/setup.ts, which the outer beforeEach mocked
        (chromeMock.storage.local.get as Mock).mockReset();
        (chromeMock.storage.local.set as Mock).mockReset();
        await chrome.storage.local.set({
          promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [WIKI] },
          interfaceMode: 'popup',
          settings: DEFAULT_SETTINGS
        });
        (chromeMock.storage.local.set as Mock).mockClear();
        (chromeMock.tabs.query as Mock).mockResolvedValue([]);
        (chromeMock.permissions.request as Mock).mockResolvedValue(true);
        (chromeMock.runtime.sendMessage as Mock).mockResolvedValue({ success: true });
      });

      const replaceWithTheRenamedWiki = async () => {
        await userEvent.click(await screen.findByRole('button', { name: /Add a custom site/ }));
        await userEvent.click(screen.getByRole('button', { name: /Import Configuration/ }));
        await userEvent.click(screen.getByLabelText('Encoded configuration string'));
        await userEvent.paste(await ConfigurationEncoder.encode({ ...WIKI, displayName: 'Wiki, renamed' }));
        await userEvent.click(screen.getByRole('button', { name: 'Preview Configuration' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Replace & Import' }));
      };

      it('cannot be saved: the previous site stays stored and shown, and the preview stays open with the reason, never saying it was imported', async () => {
        // Storage refuses the write that holds the site imported, as it does when the quota is reached;
        // any other write goes through
        const set = getChromeMockFunctions().storage.local.set as Mock;
        const writeToTheFake = set.getMockImplementation();
        set.mockImplementation((items: Record<string, unknown>) => (JSON.stringify(items).includes('Wiki, renamed')
          ? Promise.reject(new Error('QUOTA_BYTES quota exceeded'))
          : writeToTheFake?.(items)));
        const { showToastMock } = await renderSettings();

        await replaceWithTheRenamedWiki();

        // The reason is said once, in the preview (My-Prompt-Manager-xcyv): no Notification of the import's, nor
        // of Settings' for the save, a second alert for a screen reader (My-Prompt-Manager-2vqm)
        const preview = screen.getByRole('dialog', { name: 'Review Configuration' });
        expect(await within(preview).findByRole('alert')).toHaveTextContent('Failed to import configuration. Please try again.');
        expect(within(preview).getByRole('button', { name: 'Replace & Import' })).toHaveAccessibleDescription('Failed to import configuration. Please try again.');
        expect(showToastMock).not.toHaveBeenCalled();
        expect(await storedCustomSites()).toEqual([WIKI]);
        expect(screen.getByRole('switch', { name: 'Wiki' })).toBeInTheDocument();
      });

      it('saved: one site for the hostname, the one imported, in one write', async () => {
        const { showToastMock } = await renderSettings();

        await replaceWithTheRenamedWiki();

        await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); });
        expect(await screen.findByRole('switch', { name: 'Wiki, renamed' })).toBeInTheDocument();
        expect(screen.queryByRole('switch', { name: 'Wiki' })).not.toBeInTheDocument();
        const stored = await storedCustomSites();
        expect(stored).toHaveLength(1);
        expect(stored[0]).toMatchObject({ hostname: 'wiki.example.com', displayName: 'Wiki, renamed', enabled: true });
        expect(siteSettingsWrites()).toHaveLength(1);
        expect(showToastMock).toHaveBeenCalledWith('Configuration imported', 'success', { sub: 'wiki.example.com' });
      });
    });

    // My-Prompt-Manager-qsy6: the service worker injects only for a site it reads as on
    it('a Platform turned on asks for the content script in its open tabs only once the change is saved', async () => {
      const chromeMock = getChromeMockFunctions();
      (chromeMock.tabs.query as Mock).mockImplementation((query: chrome.tabs.QueryInfo) =>
        Promise.resolve(query.url === '*://claude.ai/*' ? [{ id: 12, url: 'https://claude.ai/new' }] : []));
      (chromeMock.runtime.sendMessage as Mock).mockResolvedValue({ success: true });
      await chrome.storage.local.set({ [SITE_SETTINGS_KEY]: { platformChoices: { 'claude.ai': false }, customSites: [] } });
      let finishTheWrite: () => void = () => undefined;
      const heldWrite = vi.fn(() => new Promise<void>((resolve) => { finishTheWrite = resolve; }));
      (chromeMock.storage.local.set as Mock).mockImplementation(heldWrite);
      const injection = { type: 'REQUEST_INJECTION', data: { tabId: 12 } };

      // The write held would keep the Site settings lock from every later test: released whatever happens
      try {
        await renderSettings();
        await userEvent.click(await screen.findByRole('switch', { name: 'Claude' }));
        await waitFor(() => { expect(heldWrite).toHaveBeenCalledTimes(1); });
        await waitPastTheDebounce();
        expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalledWith(injection);
      } finally {
        finishTheWrite();
      }

      await waitFor(() => { expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith(injection); });
    });

    // My-Prompt-Manager-v3hk: a Custom site turned on asks Chrome for the origin of its open tabs not
    // granted yet. Only once it is saved as on: the service worker injects into those tabs after the
    // grant only for a site it reads as on, and a save that fails leaves the site off
    describe('a Custom site turned on with its http page open', () => {
      const MY_AI = { hostname: 'my-ai.example.com', displayName: 'My AI', enabled: false, dateAdded: 1 };

      beforeEach(() => {
        const chromeMock = getChromeMockFunctions();
        (chromeMock.storage.local.get as Mock).mockResolvedValue({
          promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [MY_AI] },
          interfaceMode: 'popup',
          settings: DEFAULT_SETTINGS
        });
        (chromeMock.tabs.query as Mock).mockImplementation((query: chrome.tabs.QueryInfo) =>
          Promise.resolve(query.url === '*://my-ai.example.com/*' ? [{ id: 9, url: 'http://my-ai.example.com/chat' }] : []));
        (chromeMock.permissions.contains as Mock).mockResolvedValue(false);
        (chromeMock.permissions.request as Mock).mockResolvedValue(true);
      });

      it('asks Chrome for the page\'s origin only once the change is saved', async () => {
        const chromeMock = getChromeMockFunctions();
        let finishTheWrite: () => void = () => undefined;
        (chromeMock.storage.local.set as Mock).mockImplementation(() => new Promise<void>((resolve) => { finishTheWrite = resolve; }));

        // The write held would keep the Site settings lock from every later test: released whatever happens
        try {
          await renderSettings();
          await userEvent.click(await screen.findByRole('switch', { name: 'My AI' }));
          await waitFor(() => {
            expect(siteSettingsWrites()).toHaveLength(1);
          });
          await waitPastTheDebounce();
          expect(chromeMock.permissions.request).not.toHaveBeenCalled();

          await act(async () => { finishTheWrite(); });

          await waitFor(() => {
            expect(chromeMock.permissions.request).toHaveBeenCalledWith({ origins: ['http://my-ai.example.com/*'] });
          });
        } finally {
          finishTheWrite();
        }
      });

      // My-Prompt-Manager-6bvn: the switch shows what storage holds until its change is saved, so a
      // second press meanwhile would send the same change again, and ask Chrome a second time
      it('changes nothing for a second press while its switch waits, and asks Chrome once', async () => {
        const chromeMock = getChromeMockFunctions();
        let finishTheWrite: () => void = () => undefined;
        (chromeMock.storage.local.set as Mock).mockImplementation(() => new Promise<void>((resolve) => { finishTheWrite = resolve; }));

        // The write held would keep the Site settings lock from every later test: released whatever happens
        try {
          await renderSettings();
          const myAi = await screen.findByRole('switch', { name: 'My AI' });
          await userEvent.click(myAi);
          await waitFor(() => {
            expect(siteSettingsWrites()).toHaveLength(1);
          });
          expect(myAi).toHaveAttribute('aria-disabled', 'true');
          await userEvent.click(myAi);

          await act(async () => { finishTheWrite(); });
          await waitFor(() => {
            expect(chromeMock.permissions.request).toHaveBeenCalledTimes(1);
          });
          await waitPastTheDebounce();
          expect(chromeMock.permissions.request).toHaveBeenCalledTimes(1);
          expect(siteSettingsWrites()).toHaveLength(1);
          expect(myAi).not.toHaveAttribute('aria-disabled');
        } finally {
          finishTheWrite();
        }
      });

      it('asks Chrome for nothing when the save fails', async () => {
        const chromeMock = getChromeMockFunctions();
        const showToastMock = vi.fn();
        (chromeMock.storage.local.set as Mock).mockRejectedValue(new Error('quota'));

        await renderSettings(showToastMock);
        const myAi = await screen.findByRole('switch', { name: 'My AI' });
        await userEvent.click(myAi);

        await waitFor(() => {
          expect(showToastMock).toHaveBeenCalledWith("Couldn't save the setting", 'error');
        });
        await waitPastTheDebounce();
        expect(myAi).toHaveAttribute('aria-checked', 'false');
        expect(chromeMock.permissions.request).not.toHaveBeenCalled();
      });

      // My-Prompt-Manager-yizu (Codex on #686): the change is applied to what storage holds once it
      // has the Site settings lock. A site another surface removed meanwhile is not turned on, so
      // Chrome's prompt would be for a site no longer configured
      it('asks Chrome for nothing when another surface removed the site before the change had the lock', async () => {
        const chromeMock = getChromeMockFunctions();
        // Back to the storage fake of setup.ts, which the beforeEach replaced with a fixed answer: this
        // change must read what the other surface's removal wrote
        vi.mocked(chrome.storage.local.get).mockReset();
        vi.mocked(chrome.storage.local.set).mockReset();
        await chrome.storage.local.set({
          [SITE_SETTINGS_KEY]: { enabledSites: ['chatgpt.com'], customSites: [MY_AI] },
          interfaceMode: 'popup',
          settings: DEFAULT_SETTINGS
        });

        await renderSettings();
        const myAi = await screen.findByRole('switch', { name: 'My AI' });
        const chatGpt = screen.getByRole('switch', { name: 'ChatGPT' });

        // The other surface removes My AI, and holds the Site settings lock until its write
        const theOtherWrite = pauseWrite(SITE_SETTINGS_KEY);
        const removed = changeSiteSettings({ type: 'removeCustomSite', hostname: MY_AI.hostname });
        await theOtherWrite.reached;
        await userEvent.click(myAi);
        // My AI's switch waits for this change, which waits for the lock; the others stay free
        // (My-Prompt-Manager-6bvn)
        expect(myAi).toHaveAttribute('aria-disabled', 'true');
        expect(chatGpt).not.toHaveAttribute('aria-disabled');
        theOtherWrite.resume();
        await act(async () => { await removed; });

        await waitFor(() => {
          expect(myAi).not.toBeInTheDocument();
        });
        await waitPastTheDebounce();
        expect(screen.queryByRole('switch', { name: 'My AI' })).not.toBeInTheDocument();
        const stored = await chrome.storage.local.get(SITE_SETTINGS_KEY);
        expect(parseSiteSettings(stored[SITE_SETTINGS_KEY]).customSites).toEqual([]);
        expect(chromeMock.permissions.request).not.toHaveBeenCalled();
      });
    });

    // Review round 1 (Codex): what a storage event showed is newer than a read or a change that was
    // under way when it arrived
    describe('when another surface changes the Site settings meanwhile', () => {
      const FROM_THE_OTHER_SURFACE = { enabledSites: ['claude.ai'], customSites: [] };
      const theOtherSurfaceSaves = () => act(() => {
        triggerChromeStorageChange({
          promptLibrarySettings: { oldValue: { enabledSites: ['chatgpt.com'], customSites: [] }, newValue: FROM_THE_OTHER_SURFACE }
        });
      });

      it('keeps them over a load that was reading the older ones', async () => {
        const get = getChromeMockFunctions().storage.local.get as Mock;
        const stored = { promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [] }, interfaceMode: 'popup', settings: DEFAULT_SETTINGS };
        let finishTheRead!: () => void;
        get.mockImplementationOnce(() => new Promise(resolve => { finishTheRead = () => { resolve(stored); }; }));
        get.mockResolvedValue(stored);

        renderSettingsView();
        await waitFor(() => { expect(get).toHaveBeenCalled(); });
        theOtherSurfaceSaves();
        await act(async () => { finishTheRead(); });

        expect(await screen.findByRole('switch', { name: 'Claude' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('switch', { name: 'ChatGPT' })).toHaveAttribute('aria-checked', 'false');
      });

      it('keeps them over the answer of a change that was still telling the tabs', async () => {
        const chromeMock = getChromeMockFunctions();
        // Every listing of the tabs waits, the one the change makes among them
        const pendingListings: Array<() => void> = [];
        const finishTellingTheTabs = () => { pendingListings.splice(0).forEach(finish => { finish(); }); };
        (chromeMock.tabs.query as Mock).mockImplementation(() => new Promise(resolve => { pendingListings.push(() => { resolve([]); }); }));

        await renderSettings();
        // This surface turns Gemini on: saved, and the tabs are being told
        await userEvent.click(await screen.findByRole('switch', { name: 'Google Gemini' }));
        await waitFor(() => { expect(chromeMock.tabs.query).toHaveBeenCalled(); });
        expect(siteSettingsWrites()).toHaveLength(1);
        theOtherSurfaceSaves();
        await act(async () => {
          finishTellingTheTabs();
          // Long enough for the change to answer
          await new Promise(resolve => { setTimeout(resolve, 20); });
        });

        expect(screen.getByRole('switch', { name: 'Claude' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('switch', { name: 'Google Gemini' })).toHaveAttribute('aria-checked', 'false');
        expect(screen.getByRole('switch', { name: 'ChatGPT' })).toHaveAttribute('aria-checked', 'false');
      });
    });

    it('follows the Site settings when another surface changes them', async () => {
      await renderSettings();
      const claude = await screen.findByRole('switch', { name: 'Claude' });
      expect(claude).toHaveAttribute('aria-checked', 'false');

      act(() => {
        triggerChromeStorageChange({
          promptLibrarySettings: {
            oldValue: { enabledSites: ['chatgpt.com'], customSites: [] },
            newValue: {
              enabledSites: ['claude.ai'],
              customSites: [{ hostname: 'my-ai.example.com', displayName: 'My AI', enabled: true, dateAdded: 1 }]
            }
          }
        });
      });

      expect(claude).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByRole('switch', { name: 'ChatGPT' })).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByRole('switch', { name: 'My AI' })).toHaveAttribute('aria-checked', 'true');
      expect(siteSettingsWrites()).toHaveLength(0);
    });

    // My-Prompt-Manager-64ld: a Custom site kept at copilot.com runs on the grant of that host's switch
    describe('a Custom site kept at copilot.com, granted', () => {
      const kept = { hostname: 'copilot.com', displayName: 'My Copilot', enabled: true, dateAdded: 1 };
      const stored = (customSites: Array<typeof kept>) => ({ platformChoices: {}, customSites, debugMode: false });
      const personal = () => screen.findByRole('switch', { name: 'copilot.com' });

      beforeEach(() => {
        (getChromeMockFunctions().storage.local.get as Mock).mockResolvedValue({ ...STORED, promptLibrarySettings: stored([kept]) });
        vi.mocked(chrome.permissions.contains).mockImplementation((async () => true) as never);
      });

      it('its own switch turned off leaves the host\'s on and unavailable; Remove, in its menu, frees it at once, still on', async () => {
        await renderSettings();
        const host = await personal();
        expect(host).toHaveAttribute('aria-disabled', 'true');

        await userEvent.click(screen.getByRole('switch', { name: 'My Copilot' }));
        await waitFor(() => { expect(screen.getByRole('switch', { name: 'My Copilot' })).toHaveAttribute('aria-checked', 'false'); });
        expect(host).toHaveAttribute('aria-checked', 'true');
        expect(host).toHaveAttribute('aria-disabled', 'true');

        await userEvent.click(screen.getByRole('button', { name: 'More actions for My Copilot' }));
        await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
        await waitFor(() => { expect(screen.queryByRole('switch', { name: 'My Copilot' })).not.toBeInTheDocument(); });
        expect(host).not.toHaveAttribute('aria-disabled');
        expect(host).toHaveAttribute('aria-checked', 'true');
        expect(vi.mocked(chrome.permissions.remove)).not.toHaveBeenCalled();

        await userEvent.click(host);
        expect(vi.mocked(chrome.permissions.remove)).toHaveBeenCalledExactlyOnceWith({ origins: ['https://copilot.com/*'] });
      });

      it('removed in another window, it frees the host\'s switch at once; stored again there, it holds it again', async () => {
        await renderSettings();
        const host = await personal();
        const theOtherWindowSaves = (from: Array<typeof kept>, to: Array<typeof kept>) => act(() => {
          triggerChromeStorageChange({ promptLibrarySettings: { oldValue: stored(from), newValue: stored(to) } });
        });

        theOtherWindowSaves([kept], []);
        expect(host).not.toHaveAttribute('aria-disabled');
        expect(host).toHaveAccessibleDescription('Personal account');

        theOtherWindowSaves([], [kept]);
        expect(host).toHaveAttribute('aria-disabled', 'true');
        await userEvent.click(host);
        expect(vi.mocked(chrome.permissions.remove)).not.toHaveBeenCalled();
      });
    });

    // My-Prompt-Manager-3v1: the site settings loaded, so a failed Prompts read must not replace them with the defaults
    it('keeps the stored Site settings when the Prompts fail to load, and saves nothing', async () => {
      const chromeMock = getChromeMockFunctions();
      (chromeMock.storage.local.get as Mock).mockResolvedValue({
        promptLibrarySettings: {
          enabledSites: ['chatgpt.com'],
          customSites: [{ hostname: 'my-ai.example.com', displayName: 'My AI', enabled: true, dateAdded: 1 }]
        },
        interfaceMode: 'sidepanel',
        settings: DEFAULT_SETTINGS
      });
      getMockStorageManager().getPrompts.mockRejectedValue(new Error('locked'));

      await renderSettings();
      await waitPastTheDebounce();

      expect(siteSettingsWrites()).toHaveLength(0);
      expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
      expect(screen.getByRole('switch', { name: 'ChatGPT' })).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByRole('switch', { name: 'Claude' })).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByRole('switch', { name: 'My AI' })).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByRole('radio', { name: 'Side panel' })).toBeChecked();
    });

    // A later load: after an import, Clear All Data or a reset, Settings loads the site settings again
    describe('when the load after an action fails', () => {
      const STORED_WITH_A_CUSTOM_SITE = {
        promptLibrarySettings: {
          enabledSites: ['chatgpt.com'],
          customSites: [{ hostname: 'my-ai.example.com', displayName: 'My AI', enabled: true, dateAdded: 1 }]
        },
        interfaceMode: 'sidepanel',
        settings: DEFAULT_SETTINGS
      };
      const readsTheSiteSettings = (keys: unknown) => Array.isArray(keys) && keys.includes('promptLibrarySettings');
      const readsTheInterfaceMode = (keys: unknown) => Array.isArray(keys) && keys.includes('interfaceMode');
      const siteSettingsReads = () =>
        (getChromeMockFunctions().storage.local.get as Mock).mock.calls.filter(([keys]) => readsTheSiteSettings(keys));

      // Opens Settings on the stored Site settings; from then on neither they nor the interface mode can be
      // read, while the other reads (the Library, which an import reads and writes) still work
      const openSettingsThenFailSiteSettingsReads = async () => {
        const get = getChromeMockFunctions().storage.local.get as Mock;
        get.mockResolvedValue(STORED_WITH_A_CUSTOM_SITE);
        await renderSettings();
        await screen.findByRole('switch', { name: 'My AI' });
        await waitPastTheDebounce();
        get.mockImplementation((keys: unknown) =>
          readsTheSiteSettings(keys) || readsTheInterfaceMode(keys)
            ? Promise.reject(new Error('storage unavailable'))
            : Promise.resolve(STORED_WITH_A_CUSTOM_SITE)
        );
      };
      const waitForTheFailedLoad = async () => {
        await waitFor(() => {
          expect(siteSettingsReads()).toHaveLength(2);
        });
        await waitPastTheDebounce();
      };

      // My-Prompt-Manager-4ax: an import leaves the site settings as they were, so the settings shown are still
      // what storage has, and the defaults must not be saved over them
      it('keeps the stored Site settings when the load after an import fails, and saves nothing', async () => {
        const chromeMock = getChromeMockFunctions();
        await openSettingsThenFailSiteSettingsReads();

        const prompts: Prompt[] = [
          { id: 'p1', title: 'Greeting', content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 }
        ];
        const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
        await userEvent.upload(fileInput as HTMLInputElement, createJsonFile(JSON.stringify({ prompts, categories: [] })));
        await waitForTheFailedLoad();

        expect(siteSettingsWrites()).toHaveLength(0);
        expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
        expect(screen.getByRole('switch', { name: 'ChatGPT' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('switch', { name: 'Claude' })).toHaveAttribute('aria-checked', 'false');
        expect(screen.getByRole('switch', { name: 'My AI' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('radio', { name: 'Side panel' })).toBeChecked();
      });

      // Clear All Data and a reset leave no Site settings stored: the defaults. When the load after them fails,
      // Settings shows the defaults, not the settings from before; the tabs see the key go from storage, with no message
      // Clear All Data leaves no interface mode, which reads as the default; a reset writes the popup window
      it.each([
        ['Clear All Data', 'Side panel', async () => {
          await userEvent.click(screen.getByRole('button', { name: 'Clear All Data' }));
          await userEvent.click(await screen.findByRole('button', { name: 'Yes, Clear All Data' }));
        }],
        ['a reset', 'Popup', async () => {
          await userEvent.click(await screen.findByRole('button', { name: /reset to defaults/i }));
          await userEvent.click(await screen.findByRole('button', { name: /yes, reset settings/i }));
        }]
      ])('shows the default Site settings when the load after %s fails, with no message to the tabs', async (_action, interfaceModeShown, runAction) => {
        const chromeMock = getChromeMockFunctions();
        await openSettingsThenFailSiteSettingsReads();

        await runAction();
        await waitForTheFailedLoad();

        expect(screen.queryByRole('switch', { name: 'My AI' })).not.toBeInTheDocument();
        expect(screen.getByRole('switch', { name: 'Claude' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('radio', { name: interfaceModeShown })).toBeChecked();
        expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
      });
    });
  });

  it('changes the interface mode when a different option is selected', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();
    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    const sidePanelOption = await screen.findByRole('radio', { name: 'Side panel' });
    await userEvent.click(sidePanelOption);

    await waitFor(() => {
      expect(chromeMock.storage.local.set).toHaveBeenCalledWith({ interfaceMode: 'sidepanel' });
    });
  });

  it('shows loading state before settings are loaded', () => {
    const chromeMock = getChromeMockFunctions();
    // Make storage.local.get hang indefinitely so loading stays true
    (chromeMock.storage.local.get as Mock).mockReturnValue(new Promise(() => undefined));

    render(
      <ThemeProvider>
        <SettingsView
          showToast={vi.fn()}
          toastSettings={{ enabled: true }}
          onToastSettingsChange={vi.fn()}
          onStorageRefused={vi.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText(/loading settings/i)).toBeInTheDocument();
  });

  // My-Prompt-Manager-dmoc: the loading state had no Section header, and a room of its own for the
  // Notification at the top, another element than the one under the header
  it('keeps the Section header while the settings are read: in the side panel its close button, and the Notification\'s room under it', async () => {
    const chromeMock = getChromeMockFunctions();
    (chromeMock.storage.local.get as Mock).mockReturnValue(new Promise(() => undefined));
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);

    render(
      <ThemeProvider>
        <SettingsView
          context="sidepanel"
          showToast={vi.fn()}
          toastSettings={{ enabled: true }}
          onToastSettingsChange={vi.fn()}
          onStorageRefused={vi.fn()}
          notification={<p>Prompt copied</p>}
        />
      </ThemeProvider>
    );

    expect(screen.getByText(/loading settings/i)).toBeInTheDocument();
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    await userEvent.click(within(header).getByRole('button', { name: 'Close side panel' }));
    expect(close).toHaveBeenCalledOnce();
    const rooms = screen.getAllByTestId('section-notification');
    expect(rooms).toHaveLength(1);
    expect(rooms[0]).toHaveTextContent('Prompt copied');
    expect(rooms[0].previousElementSibling).toBe(header);
    close.mockRestore();
  });

  it('falls back to default settings when loadSettings throws', async () => {
    const chromeMock = getChromeMockFunctions();
    (chromeMock.storage.local.get as Mock).mockRejectedValue(new Error('Storage access denied'));

    await act(async () => {
      render(
        <ThemeProvider>
          <SettingsView
            showToast={vi.fn()}
            toastSettings={{ enabled: true }}
            onToastSettingsChange={vi.fn()}
            onStorageRefused={vi.fn()}
          />
        </ThemeProvider>
      );
    });

    // After error, loading completes and the settings groups are shown with defaults
    await screen.findByRole('radiogroup', { name: 'Open in' });
    // The component should have rendered (no crash)
    expect(screen.getByText(/^My Prompt Manager \d/)).toBeInTheDocument();
  });

  it('turns a Platform off and saves it', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();

    // ChatGPT starts enabled
    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: {
        enabledSites: ['chatgpt.com'],
        customSites: [],
        debugMode: false
      },
      interfaceMode: 'popup',
      settings: DEFAULT_SETTINGS
    });

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // Find the ChatGPT toggle (it's currently enabled) and disable it
    const chatgptToggle = screen.getByRole('switch', { name: 'ChatGPT' });
    expect(chatgptToggle).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(chatgptToggle);

    // The toggle should now be off
    await waitFor(() => {
      expect(chatgptToggle).toHaveAttribute('aria-checked', 'false');
    });

    // Verify that chrome.storage.local.set was called with the updated settings
    await waitFor(() => {
      const setCalls = (chromeMock.storage.local.set as Mock).mock.calls;
      const saveCall = setCalls.find((call: any[]) => {
        return call[0]?.promptLibrarySettings !== undefined
          && !enabledPlatforms(parseSiteSettings(call[0].promptLibrarySettings)).some((hostname) => hostname === 'chatgpt.com');
      });
      expect(saveCall).toBeDefined();
    });

  });

  it('enables a site that was previously disabled', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();

    // Claude starts disabled
    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: {
        enabledSites: [],
        customSites: [],
        debugMode: false
      },
      interfaceMode: 'popup',
      settings: DEFAULT_SETTINGS
    });

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    const claudeToggle = screen.getByRole('switch', { name: 'Claude' });
    expect(claudeToggle).toHaveAttribute('aria-checked', 'false');

    await userEvent.click(claudeToggle);

    await waitFor(() => {
      expect(claudeToggle).toHaveAttribute('aria-checked', 'true');
    });

    await waitFor(() => {
      const setCalls = (chromeMock.storage.local.set as Mock).mock.calls;
      const saveCall = setCalls.find(
        (call: any[]) => call[0]?.promptLibrarySettings !== undefined
          && enabledPlatforms(parseSiteSettings(call[0].promptLibrarySettings)).some((hostname) => hostname === 'claude.ai')
      );
      expect(saveCall).toBeDefined();
    });

  });

  it('turns debug mode on and saves it', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();

    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: {
        enabledSites: ['chatgpt.com'],
        customSites: [],
        debugMode: false
      },
      interfaceMode: 'popup',
      settings: DEFAULT_SETTINGS
    });

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // Find the debug mode toggle
    const debugToggle = await screen.findByRole('switch', { name: /debug mode/i });
    expect(debugToggle).toHaveAttribute('aria-checked', 'false');

    await userEvent.click(debugToggle);

    // Verify settings saved with debugMode: true
    await waitFor(() => {
      const setCalls = (chromeMock.storage.local.set as Mock).mock.calls;
      const debugCall = setCalls.find(
        (call: any[]) => call[0]?.promptLibrarySettings?.debugMode === true
      );
      expect(debugCall).toBeDefined();
    });
  });

  it('turns debug mode off and saves it', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();

    // Start with debug mode ON
    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: {
        enabledSites: ['chatgpt.com'],
        customSites: [],
        debugMode: true
      },
      interfaceMode: 'popup',
      settings: DEFAULT_SETTINGS
    });

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    const debugToggle = await screen.findByRole('switch', { name: /debug mode/i });
    expect(debugToggle).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(debugToggle);

    await waitFor(() => {
      const setCalls = (chromeMock.storage.local.set as Mock).mock.calls;
      const debugCall = setCalls.find(
        (call: any[]) => call[0]?.promptLibrarySettings?.debugMode === false
      );
      expect(debugCall).toBeDefined();
    });
  });

  it('clears all data after confirmation', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();
    const showToastMock = vi.fn();

    await renderSettings(showToastMock);
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // Click "Clear All Data" button to show confirmation
    const clearButton = await screen.findByRole('button', { name: /clear all data/i });
    await userEvent.click(clearButton);

    // Confirm the clear action
    const confirmClearButton = await screen.findByRole('button', { name: /yes, clear all data/i });
    await userEvent.click(confirmClearButton);

    await waitFor(() => {
      expect(chromeMock.storage.local.remove).toHaveBeenCalled();
    });

    expect(showToastMock).toHaveBeenCalledWith('All data cleared', 'success');
  });

  it('cancels the clear data confirmation', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // Click "Clear All Data" to show confirmation
    const clearButton = await screen.findByRole('button', { name: /clear all data/i });
    await userEvent.click(clearButton);

    // Cancel instead of confirming
    const cancelButton = await screen.findByRole('button', { name: /cancel/i });
    await userEvent.click(cancelButton);

    // storage.local.clear should NOT have been called
    expect(chromeMock.storage.local.clear).not.toHaveBeenCalled();

    // The initial "Clear All Data" button should be back
    expect(screen.getByRole('button', { name: /clear all data/i })).toBeInTheDocument();
  });

  it('loads settings without saved user settings (userSettings null path)', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();

    // No 'settings' key in storage - userSettings will be null
    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: {
        enabledSites: ['chatgpt.com'],
        customSites: []
      },
      interfaceMode: 'popup'
      // Note: no 'settings' key
    });

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // The component should render without crashing
    expect(screen.getByRole('heading', { name: /settings/i })).toBeInTheDocument();
  });

  it('reset without user settings does not call updateSettings', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();
    const showToastMock = vi.fn();

    // No 'settings' key so userSettings is null
    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: { enabledSites: [], customSites: [] },
      interfaceMode: 'popup'
      // No 'settings' key
    });

    await renderSettings(showToastMock);
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // Reset, in the Advanced group
    const resetButton = await screen.findByRole('button', { name: /reset to defaults/i });
    await userEvent.click(resetButton);

    const confirmButton = await screen.findByRole('button', { name: /yes, reset settings/i });
    await userEvent.click(confirmButton);

    await waitFor(() => {
      expect(chromeMock.storage.local.set).toHaveBeenCalled();
    });

    // updateSettings should NOT be called when userSettings is null
    expect(storageMock.updateSettings).not.toHaveBeenCalled();

    expect(showToastMock).toHaveBeenCalledWith('Settings reset', 'success', { sub: 'Back to defaults' });
  });

  it('displays prompts and categories counts from loaded data', async () => {
    const storageMock = getMockStorageManager();
    const prompts: Prompt[] = [
      { id: 'p1', title: 'A', content: 'a', category: 'Uncategorized', createdAt: 1, updatedAt: 1 },
      { id: 'p2', title: 'B', content: 'b', category: 'Uncategorized', createdAt: 2, updatedAt: 2 },
      { id: 'p3', title: 'C', content: 'c', category: 'Uncategorized', createdAt: 3, updatedAt: 3 }
    ];
    const categories: Category[] = [
      { id: 'c1', name: 'Work' },
      { id: 'c2', name: 'Personal' }
    ];

    storageMock.getPrompts.mockResolvedValue(prompts);
    storageMock.getCategories.mockResolvedValue(categories);

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // The DataStorageSection shows count info
    expect(screen.getByText('3 prompts · 2 categories')).toBeInTheDocument();
  });

  // My-Prompt-Manager-spi: a Library that cannot be read is not an empty one. Saying "0 prompts" and exporting
  // an empty Backup would let the user believe the Library is saved.
  describe('when the Library cannot be read', () => {
    afterEach(() => {
      delete window.showSaveFilePicker;
    });

    it.each(['getPrompts', 'getCategories'] as const)('says so and exports no Backup when %s fails', async (read) => {
      getMockStorageManager()[read].mockRejectedValue(new Error('locked'));
      const showSaveFilePicker = vi.fn();
      window.showSaveFilePicker = showSaveFilePicker;
      const createObjectURL = vi.spyOn(URL, 'createObjectURL');

      await renderSettings();
      const dataStorage = screen.getByRole('region', { name: 'Your data' });

      expect(within(dataStorage).getByText('The Library could not be read')).toBeInTheDocument();
      expect(within(dataStorage).queryByText(/0 prompts/)).not.toBeInTheDocument();
      expect(within(dataStorage).queryByText(/0 categories/)).not.toBeInTheDocument();
      const exportButton = within(dataStorage).getByRole('button', { name: 'Export' });
      expect(exportButton).toBeDisabled();
      expect(exportButton).toHaveAccessibleDescription(/the Library could not be read/i);
      await userEvent.click(exportButton);
      expect(showSaveFilePicker).not.toHaveBeenCalled();
      expect(createObjectURL).not.toHaveBeenCalled();
    });

    it('counts the Library and exports it again once a later load reads it', async () => {
      const storageMock = getMockStorageManager();
      storageMock.getPrompts.mockRejectedValueOnce(new Error('locked'));

      await renderSettings();
      const dataStorage = screen.getByRole('region', { name: 'Your data' });
      expect(within(dataStorage).getByRole('button', { name: 'Export' })).toBeDisabled();

      // An import loads the Library again
      storageMock.getPrompts.mockResolvedValue([
        { id: 'p1', title: 'Greeting', content: 'Hello', category: 'Uncategorized', createdAt: 1, updatedAt: 1 }
      ]);
      const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
      await userEvent.upload(fileInput as HTMLInputElement, createJsonFile(JSON.stringify({ prompts: [], categories: [] })));

      expect(await within(dataStorage).findByText(/^1 prompt ·/)).toBeInTheDocument();
      expect(within(dataStorage).queryByText('The Library could not be read')).not.toBeInTheDocument();
      expect(within(dataStorage).getByRole('button', { name: 'Export' })).toBeEnabled();
    });
  });

  it('handles export button click without crashing', async () => {
    const storageMock = getMockStorageManager();

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // Find and click the Export button
    const exportButton = screen.getByRole('button', { name: /export/i });
    await userEvent.click(exportButton);

    // The test passes if no error is thrown
    expect(exportButton).toBeInTheDocument();
  });

  it('turns Notifications off, and shows one as a preview when turned back on', async () => {
    const storageMock = getMockStorageManager();
    const showToastMock = vi.fn();
    const onToastSettingsChange = vi.fn();

    renderSettingsView(showToastMock, vi.fn(), onToastSettingsChange);
    await screen.findByRole('radiogroup', { name: 'Open in' });
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    const toggle = screen.getByRole('switch', { name: 'Show notifications' });
    await userEvent.click(toggle);
    expect(onToastSettingsChange).toHaveBeenLastCalledWith({ enabled: false });
    expect(showToastMock).not.toHaveBeenCalled();
  });

  it('shows "Notifications on" when the switch is turned on', async () => {
    const showToastMock = vi.fn();
    const onToastSettingsChange = vi.fn();

    render(
      <ThemeProvider>
        <SettingsView
          showToast={showToastMock}
          toastSettings={{ enabled: false }}
          onToastSettingsChange={onToastSettingsChange}
          onStorageRefused={vi.fn()}
        />
      </ThemeProvider>
    );
    await screen.findByRole('radiogroup', { name: 'Open in' });

    await userEvent.click(screen.getByRole('switch', { name: 'Show notifications' }));
    expect(onToastSettingsChange).toHaveBeenLastCalledWith({ enabled: true });
    expect(showToastMock).toHaveBeenCalledWith('Notifications on', 'success');
  });

  it('renders all section headers on the page', async () => {
    const storageMock = getMockStorageManager();

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // Verify key section headings are present (use heading role for specificity)
    // The Settings groups, in the order of Atelier 1C, then Help and Advanced
    expect(screen.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent)).toEqual([
      'Appearance', 'Library', 'AI sites', 'Your data', 'Notifications', 'Help', 'Advanced'
    ]);
  });

  it('loads and applies saved interface mode from storage', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();

    // Sidepanel is saved as the interface mode
    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: {
        enabledSites: ['chatgpt.com'],
        customSites: []
      },
      interfaceMode: 'sidepanel',
      settings: DEFAULT_SETTINGS
    });

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // The sidepanel radio should be checked
    const sidePanelOption = screen.getByRole('radio', { name: 'Side panel' });
    expect(sidePanelOption).toBeChecked();
  });

  it('renders custom sites and allows toggling them', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();

    // Chrome holds its access, as after the user's Allow
    (chromeMock.permissions.contains as Mock).mockResolvedValue(true);
    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: {
        enabledSites: ['chatgpt.com'],
        customSites: [
          {
            hostname: 'my-ai.example.com',
            displayName: 'My AI',
            enabled: true,
            dateAdded: Date.now()
          }
        ],
        debugMode: false
      },
      interfaceMode: 'popup',
      settings: DEFAULT_SETTINGS
    });

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // The custom site should be rendered
    expect(screen.getByText('My AI')).toBeInTheDocument();
    expect(screen.getByText('my-ai.example.com')).toBeInTheDocument();

    // Find the custom site's toggle and click it to toggle off
    const customSiteToggle = screen.getByRole('switch', { name: 'My AI' });
    expect(customSiteToggle).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(customSiteToggle);

    // Verify saveSettings was called with the custom site disabled
    await waitFor(() => {
      const setCalls = (chromeMock.storage.local.set as Mock).mock.calls;
      const saveCall = setCalls.find(
        (call: any[]) => {
          const customSites = call[0]?.promptLibrarySettings?.customSites;
          return customSites && customSites[0]?.enabled === false;
        }
      );
      expect(saveCall).toBeDefined();
    });
  });

  it('renders custom sites with remove button and removes on click', async () => {
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();

    (chromeMock.storage.local.get as Mock).mockResolvedValue({
      promptLibrarySettings: {
        enabledSites: ['chatgpt.com'],
        customSites: [
          {
            hostname: 'removable.example.com',
            displayName: 'Removable Site',
            enabled: true,
            dateAdded: Date.now()
          }
        ],
        debugMode: false
      },
      interfaceMode: 'popup',
      settings: DEFAULT_SETTINGS
    });

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    expect(screen.getByText('Removable Site')).toBeInTheDocument();

    // Click the Remove button for the custom site
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Removable Site' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));

    // Verify saveSettings was called with the custom site removed
    await waitFor(() => {
      const setCalls = (chromeMock.storage.local.set as Mock).mock.calls;
      const saveCall = setCalls.find(
        (call: any[]) => {
          const customSites = call[0]?.promptLibrarySettings?.customSites;
          return customSites && customSites.length === 0;
        }
      );
      expect(saveCall).toBeDefined();
    });
  });

  it('handles saveSettings error gracefully without crashing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const chromeMock = getChromeMockFunctions();
    const storageMock = getMockStorageManager();

    await renderSettings();
    await waitFor(() => {
      expect(storageMock.getPrompts).toHaveBeenCalled();
    });

    // Make storage.local.set reject for the next call
    (chromeMock.storage.local.set as Mock).mockRejectedValueOnce(new Error('Write failed'));

    // Toggle a site to trigger debounced save
    const chatgptToggle = screen.getByRole('switch', { name: 'ChatGPT' });
    await userEvent.click(chatgptToggle);

    // The component should still be functional (no crash)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /settings/i })).toBeInTheDocument();
    });

    vi.useRealTimers();
  });

  // My-Prompt-Manager-y563: "Open in" follows the Loading State of docs/DESIGN_GUIDELINES.md. A save of
  // the mode that fails ends its busy state no sooner than RETRY_FAILURE_HOLD_MS after the press, and
  // then the control is free, the Notification says the mode was not saved, and the choice shown is the
  // one storage holds, all in one commit
  describe('"Open in" when the mode chosen is not saved', () => {
    const writesTheMode = (items: unknown) => typeof items === 'object' && items !== null && 'interfaceMode' in items;
    const modeWrites = () =>
      (getChromeMockFunctions().storage.local.set as Mock).mock.calls.filter(([items]) => writesTheMode(items));

    // Chrome refuses the writes of the mode; `meanwhile` runs as one is refused. Every other write goes through
    const refuseTheModeWrites = (meanwhile: () => void = () => undefined) => {
      (getChromeMockFunctions().storage.local.set as Mock).mockImplementation((items: unknown) => {
        if (!writesTheMode(items)) {
          return Promise.resolve();
        }
        meanwhile();
        return Promise.reject(new Error('Write failed'));
      });
    };

    const NOT_SAVED = ["Couldn't save the setting", 'error', { sub: 'Open in' }] as const;

    it(`frees the control and says so, with the choice storage holds, once its busy state has been held ${String(RETRY_FAILURE_HOLD_MS)} ms from the press`, async () => {
      const chromeMock = getChromeMockFunctions();
      const { showToastMock } = await renderSettings();
      const modes = await screen.findByRole('radiogroup', { name: 'Open in' });
      refuseTheModeWrites();
      // What shows as the Notification is shown: the control still busy, its hold passed
      const atNotification: { after: number; locked: string | null; spinner: boolean }[] = [];
      let pressedAt = 0;
      showToastMock.mockImplementation(() => {
        atNotification.push({
          after: performance.now() - pressedAt,
          locked: modes.getAttribute('aria-disabled'),
          spinner: screen.queryByTestId('interface-mode-spinner') !== null
        });
      });

      pressedAt = performance.now();
      await userEvent.click(screen.getByRole('radio', { name: 'Side panel' }));

      await waitFor(() => {
        expect(showToastMock).toHaveBeenCalledWith(...NOT_SAVED);
      });
      // Within a timer's 1 ms rounding of the hold, in the task that ends the busy state
      expect(atNotification).toHaveLength(1);
      expect(atNotification[0].after).toBeGreaterThanOrEqual(RETRY_FAILURE_HOLD_MS - 1);
      expect(atNotification[0]).toMatchObject({ locked: 'true', spinner: true });
      // Free: no lock on the group nor on a radio, no spinner
      expect(modes).not.toHaveAttribute('aria-disabled');
      for (const radio of within(modes).getAllByRole('radio')) {
        expect(radio).not.toHaveAttribute('aria-disabled');
      }
      expect(screen.queryByTestId('interface-mode-spinner')).not.toBeInTheDocument();
      // Storage holds Popup, as it did
      expect(screen.getByRole('radio', { name: 'Popup' })).toBeChecked();
      expect(modeWrites()).toHaveLength(1);

      // The next choice is taken, and saved
      (chromeMock.storage.local.set as Mock).mockResolvedValue(undefined);
      await userEvent.click(screen.getByRole('radio', { name: 'Side panel' }));
      await waitFor(() => {
        expect(screen.getByRole('radio', { name: 'Side panel' })).toBeChecked();
      });
      expect(modeWrites()).toHaveLength(2);
    });

    it('shows the mode storage holds, when another surface saved one while this save failed', async () => {
      const chromeMock = getChromeMockFunctions();
      const { showToastMock } = await renderSettings();
      await screen.findByRole('radiogroup', { name: 'Open in' });
      // The side panel saves Side panel while the popup's own save of it is refused
      refuseTheModeWrites(() => {
        (chromeMock.storage.local.get as Mock).mockResolvedValue({ ...STORED, interfaceMode: 'sidepanel' });
      });
      // What shows as the Notification is shown: the mode storage holds comes with it, not before
      const sidePanelCheckedAtNotification: (string | null)[] = [];
      showToastMock.mockImplementation(() => {
        sidePanelCheckedAtNotification.push(screen.getByRole('radio', { name: 'Side panel' }).getAttribute('aria-checked'));
      });

      await userEvent.click(screen.getByRole('radio', { name: 'Side panel' }));

      await waitFor(() => {
        expect(showToastMock).toHaveBeenCalledWith(...NOT_SAVED);
      });
      expect(sidePanelCheckedAtNotification).toEqual(['false']);
      expect(screen.getByRole('radio', { name: 'Side panel' })).toBeChecked();
      expect(screen.getByRole('radiogroup', { name: 'Open in' })).not.toHaveAttribute('aria-disabled');
    });

    it('keeps the choice shown when storage cannot be read after the failure either', async () => {
      const chromeMock = getChromeMockFunctions();
      const { showToastMock } = await renderSettings();
      const modes = await screen.findByRole('radiogroup', { name: 'Open in' });
      refuseTheModeWrites(() => {
        (chromeMock.storage.local.get as Mock).mockRejectedValue(new Error('storage unavailable'));
      });

      await userEvent.click(screen.getByRole('radio', { name: 'Side panel' }));

      await waitFor(() => {
        expect(showToastMock).toHaveBeenCalledWith(...NOT_SAVED);
      });
      expect(screen.getByRole('radio', { name: 'Popup' })).toBeChecked();
      expect(modes).not.toHaveAttribute('aria-disabled');
      expect(screen.queryByTestId('interface-mode-spinner')).not.toBeInTheDocument();
    });
  });
});
