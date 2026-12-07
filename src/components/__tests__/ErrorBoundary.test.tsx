import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StorageManager } from '../../services/storage';
import { UsageTracker } from '../../services/UsageTracker';
import { FakeLockManager, installNavigatorLocks } from '../../test/utils/FakeLockManager';
import { pauseRead, settle, slowClear } from '../../test/utils/storageGates';
import { USAGE_STORAGE_KEY, type UsageEvent } from '../../types';
import { WELCOME_KEY } from '../../welcome/storage';
import { WHATS_NEW_KEY } from '../../whatsNew/storage';
import ErrorBoundary from '../ErrorBoundary';


// Component that throws an error
const ThrowError = ({ shouldThrow }: { shouldThrow: boolean }) => {
  if (shouldThrow) {
    throw new Error('Test error');
  }
  return <div>No error</div>;
};

describe('ErrorBoundary', () => {
  beforeEach(() => {
    // Mock console.error to avoid error output in tests
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should render children when there is no error', () => {
    render(
      <ErrorBoundary>
        <ThrowError shouldThrow={false} />
      </ErrorBoundary>
    );

    expect(screen.getByText('No error')).toBeInTheDocument();
  });

  it('should render error UI when there is an error', () => {
    render(
      <ErrorBoundary>
        <ThrowError shouldThrow={true} />
      </ErrorBoundary>
    );

    expect(screen.getByText(/something went wrong/i)).toBeInTheDocument();
  });

  it('should display error message', () => {
    render(
      <ErrorBoundary>
        <ThrowError shouldThrow={true} />
      </ErrorBoundary>
    );

    expect(screen.getByText(/test error/i)).toBeInTheDocument();
  });

  it('should have a retry button', () => {
    render(
      <ErrorBoundary>
        <ThrowError shouldThrow={true} />
      </ErrorBoundary>
    );

    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  describe('Reset Data', () => {
    const RECORD = { installedVersion: '1.9.0', lastSeenVersion: '2.0.0' };

    it("clears storage but leaves the What's new record", async () => {
      await chrome.storage.local.set({
        prompts: [{ id: 'p1' }],
        categories: [],
        promptLibrarySettings: { debugMode: true },
        [WHATS_NEW_KEY]: RECORD
      });
      render(
        <ErrorBoundary>
          <ThrowError shouldThrow={true} />
        </ErrorBoundary>
      );

      fireEvent.click(screen.getByRole('button', { name: /reset data/i }));

      await waitFor(async () => {
        expect(await chrome.storage.local.get(null)).toEqual({ [WHATS_NEW_KEY]: RECORD });
      });
    });

    it("clears storage but leaves the What's new record and the Welcome record", async () => {
      const welcome = { status: 'pending', step: 1, packs: ['product'] };
      await chrome.storage.local.set({
        prompts: [{ id: 'p1' }],
        promptLibrarySettings: { debugMode: true },
        [WHATS_NEW_KEY]: RECORD,
        [WELCOME_KEY]: welcome
      });
      render(
        <ErrorBoundary>
          <ThrowError shouldThrow={true} />
        </ErrorBoundary>
      );

      fireEvent.click(screen.getByRole('button', { name: /reset data/i }));

      await waitFor(async () => {
        expect(await chrome.storage.local.get(null)).toEqual({ [WHATS_NEW_KEY]: RECORD, [WELCOME_KEY]: welcome });
      });
    });

    // My-Prompt-Manager-0mvg: Reset Data took only the What's new and Welcome locks, so a write
    // under any other lock, an insertion recorded in the usage history among them, could land
    // after it and write the old data back
    describe('with the locks shared across contexts', () => {
      let locks: FakeLockManager;
      let uninstall: () => void;

      beforeEach(() => {
        locks = new FakeLockManager();
        uninstall = installNavigatorLocks(locks);
      });

      afterEach(() => {
        uninstall();
      });

      /** The UsageTracker of the service worker, a context of its own, which records every insertion */
      const worker = (): UsageTracker => Reflect.construct(UsageTracker, []);

      const insertion = (promptId: string): UsageEvent => ({
        promptId,
        timestamp: Date.now() - 1000,
        platform: 'claude',
        categoryId: null
      });

      const resetData = (): void => {
        render(
          <ErrorBoundary>
            <ThrowError shouldThrow={true} />
          </ErrorBoundary>
        );
        fireEvent.click(screen.getByRole('button', { name: /reset data/i }));
      };

      it('takes the locks Clear All Data takes, in the same order, so a locked write waiting in another context lands before or after it', async () => {
        await StorageManager.getInstance().clearAllData();
        const clearAllData = locks.log.splice(0);
        await chrome.storage.local.set({ prompts: [{ id: 'p1' }], [WELCOME_KEY]: { status: 'done' } });

        resetData();

        await waitFor(() => {
          expect(locks.log).toEqual(clearAllData);
        });
        expect(clearAllData).toContain(`acquire UsageTracker:${USAGE_STORAGE_KEY}`);
        expect(await chrome.storage.local.get(null)).toEqual({ [WELCOME_KEY]: { status: 'done' } });
      });

      it('waits for an insertion the service worker is recording, and clears it too: the usage history ends empty', async () => {
        await chrome.storage.local.set({ prompts: [{ id: 'p1' }], [USAGE_STORAGE_KEY]: [insertion('p0')] });
        const { reached, resume } = pauseRead(USAGE_STORAGE_KEY);
        // The worker has read the usage history, under its lock, and is about to write it back with the insertion
        const recorded = worker().record('p1', 'claude', null);
        await reached;

        resetData();
        await settle();
        const removedWhileRecording = vi.mocked(chrome.storage.local.remove).mock.calls.length;
        resume();
        await recorded;

        await waitFor(async () => {
          expect(await chrome.storage.local.get(null)).toEqual({});
        });
        // Reset Data waited on the usage history lock: it removed nothing while the insertion was being recorded
        expect(removedWhileRecording).toBe(0);
      });

      it('records an insertion the service worker asks for while Reset Data runs after it, alone, on the emptied store', async () => {
        await chrome.storage.local.set({ prompts: [{ id: 'p1' }], [USAGE_STORAGE_KEY]: [insertion('p0')] });
        const clearing = slowClear();

        resetData();
        await clearing; // Reset Data is removing the keys: a read of the usage history now would still see p0
        await worker().record('p1', 'claude', null);

        expect(await chrome.storage.local.get(null)).toEqual({
          [USAGE_STORAGE_KEY]: [expect.objectContaining({ promptId: 'p1', platform: 'claude' })]
        });
      });

      it('empties storage whole, still under the locks, when the records cannot be kept', async () => {
        await chrome.storage.local.set({ prompts: [{ id: 'p1' }], [WHATS_NEW_KEY]: RECORD });
        vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(new Error('storage unavailable'));
        const clear = vi.mocked(chrome.storage.local.clear).getMockImplementation() as unknown as () => Promise<void>;
        vi.mocked(chrome.storage.local.clear).mockImplementationOnce((async () => {
          locks.log.push('clear');
          await clear();
        }) as never);

        resetData();

        await waitFor(() => {
          expect(locks.log).toContain('release StorageManager:categories');
        });
        const cleared = locks.log.indexOf('clear');
        expect(cleared).toBeGreaterThan(locks.log.indexOf(`acquire Welcome:${WELCOME_KEY}`));
        expect(cleared).toBeLessThan(locks.log.indexOf(`release Welcome:${WELCOME_KEY}`));
        expect(await chrome.storage.local.get(null)).toEqual({});
      });
    });

    it("still clears storage when the What's new record cannot be read", async () => {
      await chrome.storage.local.set({ prompts: [{ id: 'p1' }], [WHATS_NEW_KEY]: RECORD });
      vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(new Error('storage unavailable'));
      render(
        <ErrorBoundary>
          <ThrowError shouldThrow={true} />
        </ErrorBoundary>
      );

      fireEvent.click(screen.getByRole('button', { name: /reset data/i }));

      await waitFor(async () => {
        expect(chrome.storage.local.clear).toHaveBeenCalled();
        expect(await chrome.storage.local.get(null)).toEqual({});
      });
    });
  });
});