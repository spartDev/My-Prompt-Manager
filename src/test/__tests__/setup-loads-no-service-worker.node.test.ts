// @vitest-environment node
/**
 * setup.ts does not load the service worker (src/background/background.ts) for a file that does not
 * import it, as scripts/__tests__ files do not (My-Prompt-Manager-18uz). Loading it registers its
 * listeners on the fake chrome, so the first test of the file would see them.
 */
import { describe, expect, it } from 'vitest';

import { getChromeMock } from '../mocks';

type GlobalWithListeners = typeof globalThis & { __CHROME_STORAGE_CHANGE_LISTENERS__: unknown[] };

describe('setup.ts without the service worker', () => {
  it('registers none of its listeners before the first test of a file', () => {
    const chromeMock = getChromeMock();

    expect(chromeMock.runtime.onInstalled.addListener).not.toHaveBeenCalled();
    expect(chromeMock.runtime.onMessage.addListener).not.toHaveBeenCalled();
    expect((globalThis as GlobalWithListeners).__CHROME_STORAGE_CHANGE_LISTENERS__).toEqual([]);
  });
});
