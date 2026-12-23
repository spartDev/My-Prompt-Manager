import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { DEFAULT_CATEGORY, type Prompt } from '../../types';

// storedSize as it is, counted: a call given a list measures the whole Library
vi.mock('../../utils/storageQuota', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/storageQuota')>();
  return { ...actual, storedSize: vi.fn(actual.storedSize) };
});

/**
 * Settings and the StorageManager it restores through, over the counted storedSize. src/test/setup.ts
 * loaded StorageManager before this file's mock, bound to the storedSize it does not count: a module
 * graph loaded afresh binds the counted one, and its own StorageManager runs the real code over the
 * storage fake (React, outside the graph, stays the one Testing Library renders with). One import
 * after another: imported together, StorageManager can load the original module instead of the mock,
 * and the storedSize returned here counts none of its measures.
 */
const loadSettings = async () => {
  vi.resetModules();
  const { default: SettingsView } = await import('../SettingsView');
  const { ThemeProvider } = await import('../../contexts/ThemeContext');
  const { storedSize } = await import('../../utils/storageQuota');
  return { SettingsView, ThemeProvider, storedSize: vi.mocked(storedSize) };
};

/**
 * A Backup restored from Settings, through the real StorageManager over the storage fake of
 * src/test/setup.ts, as the user restores one: the Library cap is checked without measuring the
 * whole Library again for each Prompt (My-Prompt-Manager-2vxm).
 */
describe('SettingsView restoring a Backup into the stored Library', () => {
  const backupFile = (prompts: readonly Prompt[]): File => {
    const contents = JSON.stringify({ prompts, categories: [], version: '1.0' });
    const file = new File([contents], 'backup.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(contents), configurable: true });
    return file;
  };

  let storedSize: Awaited<ReturnType<typeof loadSettings>>['storedSize'];

  const renderSettings = async () => {
    const { SettingsView, ThemeProvider, storedSize: counted } = await loadSettings();
    storedSize = counted;
    const showToast = vi.fn();
    const onStorageRefused = vi.fn();
    render(
      <ThemeProvider>
        <SettingsView
          showToast={showToast}
          toastSettings={{ enabled: true }}
          onToastSettingsChange={vi.fn()}
          onStorageRefused={onStorageRefused}
        />
      </ThemeProvider>
    );
    // Read: Settings' header shows from its first render, its groups once the settings are read (My-Prompt-Manager-dmoc)
    await screen.findByRole('radiogroup', { name: 'Open in' });
    return { showToast, onStorageRefused };
  };

  const restore = async (prompts: readonly Prompt[]): Promise<void> => {
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    storedSize.mockClear();
    await userEvent.upload(fileInput, backupFile(prompts));
  };

  /** The calls of storedSize that measured a whole list: the Library, as the cap counts it */
  const libraryMeasures = (): number => storedSize.mock.calls.filter(([value]) => Array.isArray(value)).length;

  beforeEach(async () => {
    await chrome.storage.local.set({
      prompts: [],
      categories: [{ id: 'default', name: DEFAULT_CATEGORY }],
      settings: { defaultCategory: DEFAULT_CATEGORY, sortOrder: 'updatedAt' }
    });
  });

  // Each Prompt still writes the whole Library, which the storage fake copies at each read and write:
  // 2.1 to 2.2 s at loads of 16 to 20 on 10 cores (3.0 s when each Prompt measured the Library too),
  // 8.8 s at a load of about 100. Raised for loads of 236 to 575, at which the 150-Prompt restore of storage.test.ts ran up to 21
  // times slower than at a load of 22 (My-Prompt-Manager-lb0v).
  it('restores a Backup of 1000 Prompts measuring the Library once', { timeout: 60_000 }, async () => {
    const { showToast } = await renderSettings();
    const backup = Array.from({ length: 1000 }, (_, i) =>
      buildPrompt({ id: `backup-${String(i)}`, title: `Prompt ${String(i)}`, content: `Content of Prompt ${String(i)}` })
    );

    await restore(backup);

    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith('Backup imported', 'success', { sub: '1000 prompts and 0 categories' });
    }, { timeout: 55_000 });
    expect((await chrome.storage.local.get('prompts')).prompts).toEqual(backup);
    expect(libraryMeasures()).toBe(1);
  });

  it('opens the storage warning with the cap\'s refusal when a Backup takes the Library past the 8 MB cap, keeping the Prompts restored before', async () => {
    // 139 Prompts of 19,000 Chinese characters, 3 bytes each: 7.9 MB, 54 KB under the cap
    const chinese = '中'.repeat(19_000);
    const library = Array.from({ length: 139 }, (_, i) => buildPrompt({ id: `library-${String(i)}`, title: `Library ${String(i)}`, content: chinese }));
    await chrome.storage.local.set({ prompts: library });
    const { showToast, onStorageRefused } = await renderSettings();
    const backup = [
      buildPrompt({ id: 'fits', title: 'Fits', content: 'Short' }),
      buildPrompt({ id: 'too-long', title: 'Too long', content: 'x'.repeat(20_001) }),
      buildPrompt({ id: 'past-the-cap', title: 'Past the cap', content: chinese }),
      buildPrompt({ id: 'never-reached', title: 'Never reached', content: 'Short' })
    ];

    await restore(backup);

    await waitFor(() => {
      expect(onStorageRefused).toHaveBeenCalledWith(
        'The import stopped when storage was full: 1 of 4 prompts were imported. Storage quota exceeded. Please delete old prompts to free up space.'
      );
    });
    expect(showToast).not.toHaveBeenCalledWith(expect.anything(), 'error', expect.anything());
    expect((await chrome.storage.local.get('prompts')).prompts).toEqual([...library, backup[0]]);
    expect(libraryMeasures()).toBe(1);
  });
});
