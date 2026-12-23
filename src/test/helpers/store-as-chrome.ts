import { vi } from 'vitest';

import { valueAsChromeStoresIt } from './chrome-stored-text';

/**
 * Makes the storage fake store every write of the test as Chrome does (valueAsChromeStoresIt): each lone
 * surrogate U+FFFD, where the fake keeps it as it is given. In a file of its own, as it needs Vitest, which
 * the model does not.
 */
export const storeAsChrome = (): void => {
  const set = vi.mocked(chrome.storage.local.set);
  const write = set.getMockImplementation();
  if (!write) {
    throw new Error('chrome.storage.local.set has no implementation to wrap');
  }
  set.mockImplementation(((items: Record<string, unknown>, ...rest: unknown[]) =>
    (write as (...args: unknown[]) => Promise<void>)(valueAsChromeStoresIt(items), ...rest)) as typeof write);
};
