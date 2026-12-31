import { describe, expect, it } from 'vitest';

import { showsAPageThatStays } from '../pageOfTab';

describe('showsAPageThatStays', () => {
  it.each([
    ['a page that has loaded', { status: 'complete' }, true],
    ['a page that still loads, or loads a frame it added', { status: 'loading' }, true],
    ['a page the tab is leaving', { status: 'loading', pendingUrl: 'https://example.com/next' }, false],
    ['a page that has loaded, an address Chrome kept from a load that was given up', { status: 'complete', pendingUrl: 'https://example.com/next' }, true],
    ['a tab Memory Saver discarded', { status: 'unloaded' }, false]
  ] as const)('%s', (_tab, tab, stays) => {
    expect(showsAPageThatStays(tab)).toBe(stays);
  });
});
