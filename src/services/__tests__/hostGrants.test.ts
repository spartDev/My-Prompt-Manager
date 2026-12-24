import { describe, expect, it, vi } from 'vitest';

import {
  grantOrigin,
  isHostGranted,
  onHostGrantsChanged,
  originsTakenBack,
  reachableHostnames,
  readHostGrants,
  readLostSiteAccess,
  requestHostGrant,
  revokeHostGrant
} from '../hostGrants';

/** Chrome holds the grant of these hosts (and of the manifest's, which the tests here never ask for) */
const holding = (...hostnames: string[]) => {
  vi.mocked(chrome.permissions.contains).mockImplementation((async ({ origins }: chrome.permissions.Permissions) =>
    hostnames.some((hostname) => origins?.[0] === `https://${hostname}/*`)) as never);
};

/** The listeners the module registered for chrome.permissions.onAdded and onRemoved */
const permissionListeners = () => ({
  added: vi.mocked(chrome.permissions.onAdded.addListener).mock.calls.map(([listener]) => listener as () => void),
  removed: vi.mocked(chrome.permissions.onRemoved.addListener).mock.calls.map(([listener]) => listener as () => void)
});

describe('grantOrigin', () => {
  it('is the host over https, every path', () => {
    expect(grantOrigin('copilot.com')).toBe('https://copilot.com/*');
  });
});

describe('readHostGrants', () => {
  it('reads from Chrome whether each host to grant is granted', async () => {
    holding('copilot.cloud.microsoft');

    expect(await readHostGrants()).toEqual({ 'copilot.com': false, 'copilot.cloud.microsoft': true });
    expect(chrome.permissions.contains).toHaveBeenCalledWith({ origins: ['https://copilot.com/*'] });
    expect(chrome.permissions.contains).toHaveBeenCalledWith({ origins: ['https://copilot.cloud.microsoft/*'] });
  });

  it('rejects when Chrome cannot be read: the caller decides what that means', async () => {
    vi.mocked(chrome.permissions.contains).mockRejectedValue(new Error('unavailable') as never);

    await expect(readHostGrants()).rejects.toThrow('unavailable');
  });

  it('isHostGranted reads one host', async () => {
    holding('copilot.com');

    expect(await isHostGranted('copilot.com')).toBe(true);
    expect(await isHostGranted('copilot.cloud.microsoft')).toBe(false);
  });
});

// My-Prompt-Manager-tr4z: what a Custom site's row says of the access the user took back in Chrome
describe('readLostSiteAccess', () => {
  const HOST = 'notes.example.com';
  const HTTPS = `https://${HOST}/*`;
  const HTTP = `http://${HOST}/*`;
  const both = { address: HOST, origins: [HTTPS, HTTP] };

  /** The origins the service worker recorded as allowed, then those Chrome holds */
  const given = async (allowed: unknown, held: string[]): Promise<void> => {
    await chrome.storage.local.set({ grantedPermissions: allowed });
    vi.mocked(chrome.permissions.contains).mockImplementation((async ({ origins }: chrome.permissions.Permissions) =>
      origins?.every((origin) => held.includes(origin))) as never);
  };

  it.each([
    ['https allowed and held', [HTTPS], [HTTPS], null],
    ['http allowed and held', [HTTP], [HTTP], null],
    ['https allowed, held through another record too', [HTTPS], [HTTPS, HTTP], null],
    ['https held, never recorded: http was not taken back', undefined, [HTTPS], null],
    ['http held, never recorded: https was not taken back', [], [HTTP], null],
    ['https allowed, nothing held', [HTTPS], [], { address: HOST, origins: [HTTPS] }],
    ['http allowed, nothing held', [HTTP], [], { address: HOST, origins: [HTTP] }],
    ['both allowed, nothing held', [HTTP, HTTPS], [], both],
    ['both allowed, http held', [HTTPS, HTTP], [HTTP], { address: `https://${HOST}`, origins: [HTTPS] }],
    ['both allowed, https held', [HTTPS, HTTP], [HTTPS], { address: `http://${HOST}`, origins: [HTTP] }],
    ['nothing recorded for it, nothing held', ['https://chat.example.com/*'], [], both],
    ['a record that is no list, nothing held', { [HTTPS]: true }, [], both]
  ])('%s', async (_what, allowed, held, lost) => {
    await given(allowed, held);

    expect(await readLostSiteAccess(HOST)).toEqual(lost);
  });

  it('at a host to grant, https alone: the grant the Platform\'s row shows', async () => {
    await given(['http://copilot.com/*'], ['http://copilot.com/*']);
    expect(await readLostSiteAccess('copilot.com')).toEqual({ address: 'copilot.com', origins: ['https://copilot.com/*'] });

    await given([], ['https://copilot.com/*']);
    expect(await readLostSiteAccess('copilot.com')).toBeNull();
  });

  it('rejects when Chrome, or the record, cannot be read', async () => {
    await given([HTTPS], []);
    vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(new Error('no record') as never);
    await expect(readLostSiteAccess(HOST)).rejects.toThrow('no record');

    vi.mocked(chrome.permissions.contains).mockRejectedValue(new Error('unavailable') as never);
    await expect(readLostSiteAccess(HOST)).rejects.toThrow('unavailable');
  });

  it('originsTakenBack gives only what was allowed and is held no more', async () => {
    await given([HTTPS, 'https://chat.example.com/*'], []);
    expect(await originsTakenBack(HOST)).toEqual([HTTPS]);

    await given(undefined, []);
    expect(await originsTakenBack(HOST)).toEqual([]);
  });
});

describe('reachableHostnames', () => {
  it('leaves out the hosts to grant Chrome holds no grant for, and keeps every other hostname as it is', async () => {
    holding('copilot.cloud.microsoft');

    expect(await reachableHostnames(['claude.ai', 'copilot.microsoft.com', 'copilot.com', 'copilot.cloud.microsoft', 'chat.example.com']))
      .toEqual(['claude.ai', 'copilot.microsoft.com', 'copilot.cloud.microsoft', 'chat.example.com']);
    // Only the hosts to grant are asked for
    expect(vi.mocked(chrome.permissions.contains).mock.calls.map(([permissions]) => permissions.origins)).toEqual([
      ['https://copilot.com/*'],
      ['https://copilot.cloud.microsoft/*']
    ]);
  });

  it('leaves out a host to grant whose grant cannot be read, so nothing is injected there', async () => {
    vi.mocked(chrome.permissions.contains).mockRejectedValue(new Error('unavailable') as never);

    expect(await reachableHostnames(['claude.ai', 'copilot.com'])).toEqual(['claude.ai']);
  });
});

describe('requestHostGrant', () => {
  it('asks Chrome for the hosts at once, before anything is awaited, so the click is still a user gesture', () => {
    vi.mocked(chrome.permissions.request).mockResolvedValue(true as never);

    void requestHostGrant(['copilot.cloud.microsoft']);

    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['https://copilot.cloud.microsoft/*'] });
  });

  it.each([true, false])('resolves to what the user answered: %s', async (answer) => {
    vi.mocked(chrome.permissions.request).mockResolvedValue(answer as never);

    expect(await requestHostGrant(['copilot.com', 'copilot.cloud.microsoft'])).toBe(answer);
    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['https://copilot.com/*', 'https://copilot.cloud.microsoft/*'] });
  });

  it.each([
    ['a host of the manifest', ['copilot.microsoft.com']],
    ['a site that is no Platform', ['copilot.com', 'chat.example.com']],
    ['no host at all', []]
  ])('refuses %s, and asks Chrome for nothing', async (_label, hostnames) => {
    await expect(requestHostGrant(hostnames)).rejects.toThrow('Not a host to grant');
    expect(chrome.permissions.request).not.toHaveBeenCalled();
  });

  it('rejects when Chrome refuses the request itself, outside a user gesture', async () => {
    vi.mocked(chrome.permissions.request).mockRejectedValue(new Error('This function must be called during a user gesture') as never);

    await expect(requestHostGrant(['copilot.com'])).rejects.toThrow('user gesture');
  });
});

describe('revokeHostGrant', () => {
  it('gives the grant of the hosts back to Chrome', async () => {
    vi.mocked(chrome.permissions.remove).mockResolvedValue(true as never);

    expect(await revokeHostGrant(['copilot.com'])).toBe(true);
    expect(chrome.permissions.remove).toHaveBeenCalledWith({ origins: ['https://copilot.com/*'] });
  });

  it('refuses a host that is no host to grant, and removes nothing', async () => {
    await expect(revokeHostGrant(['claude.ai'])).rejects.toThrow('Not a host to grant');
    expect(chrome.permissions.remove).not.toHaveBeenCalled();
  });
});

describe('onHostGrantsChanged', () => {
  it('gives the grants as Chrome holds them each time a permission is added or removed, whoever did', async () => {
    const listener = vi.fn();
    const stop = onHostGrantsChanged(listener);
    const { added, removed } = permissionListeners();

    holding('copilot.com');
    added.forEach((call) => { call(); });
    await vi.waitFor(() => { expect(listener).toHaveBeenLastCalledWith({ 'copilot.com': true, 'copilot.cloud.microsoft': false }); });

    holding();
    removed.forEach((call) => { call(); });
    await vi.waitFor(() => { expect(listener).toHaveBeenLastCalledWith({ 'copilot.com': false, 'copilot.cloud.microsoft': false }); });
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it('drops a read that ends after a later one started: the grants given are never older than the newest read', async () => {
    const listener = vi.fn();
    const stop = onHostGrantsChanged(listener);
    const { added, removed } = permissionListeners();
    // The first read (the grant, one call per host) is slow and still sees the host granted; the
    // second (the revoke) is quick
    const slowReads: Array<() => void> = [];
    let reads = 0;
    vi.mocked(chrome.permissions.contains).mockImplementation((async ({ origins }: chrome.permissions.Permissions) => {
      reads += 1;
      if (reads <= 2) {
        await new Promise<void>((resolve) => { slowReads.push(resolve); });
        return origins?.[0] === 'https://copilot.com/*';
      }
      return false;
    }) as never);

    added.forEach((call) => { call(); });
    removed.forEach((call) => { call(); });
    await vi.waitFor(() => { expect(listener).toHaveBeenCalledWith({ 'copilot.com': false, 'copilot.cloud.microsoft': false }); });
    slowReads.forEach((release) => { release(); });
    await new Promise((resolve) => { setTimeout(resolve, 10); });

    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it('passes the newest failed read to onError', async () => {
    const listener = vi.fn();
    const onError = vi.fn();
    const stop = onHostGrantsChanged(listener, onError);
    vi.mocked(chrome.permissions.contains).mockRejectedValue(new Error('unavailable') as never);

    permissionListeners().added.forEach((call) => { call(); });

    await vi.waitFor(() => { expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'unavailable' })); });
    expect(listener).not.toHaveBeenCalled();
    stop();
  });

  it('stops listening once stopped, and gives nothing for a read still under way', async () => {
    const listener = vi.fn();
    const stop = onHostGrantsChanged(listener);
    const { added } = permissionListeners();

    added.forEach((call) => { call(); });
    stop();
    await new Promise((resolve) => { setTimeout(resolve, 10); });

    expect(listener).not.toHaveBeenCalled();
    expect(chrome.permissions.onAdded.removeListener).toHaveBeenCalledWith(added[0]);
    expect(chrome.permissions.onRemoved.removeListener).toHaveBeenCalledWith(permissionListeners().removed[0]);
  });
});
