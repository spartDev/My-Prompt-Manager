import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { permissionRequestUnderWay, runPermissionRequest } from '../../../hooks/usePermissionRequest';
import { keyboardAtCommits } from '../../../test/utils/keyboardAtCommits';
import type { CustomSite } from '../../../types';
import CustomSitesList from '../CustomSitesList';

/**
 * A custom site whose access the user takes back in Chrome (My-Prompt-Manager-tr4z): its row says so and asks
 * for it again. `held` stands for the origins Chrome holds, `allowed` for the ones the service worker recorded
 * as the user allowed them; a test calls the listeners registered on onAdded and onRemoved as Chrome does.
 * What a host's switch does beside this (busy, waiting, an outcome dropped): HostGrantSwitches.test.tsx.
 */

const HOST = 'notes.example.com';
const HTTPS = `https://${HOST}/*`;
const HTTP = `http://${HOST}/*`;
const NOTES: CustomSite = { hostname: HOST, displayName: 'Team notes', enabled: true, dateAdded: 1_760_000_000_000 };

const off = (address: string): string => `Access to ${address} is off in Chrome, so the extension can't work there.`;
const TURN_ON = 'Turn this switch on to allow it.';

let held: Set<string>;
const permissions = (): { request: Mock; contains: Mock; onAdded: { addListener: Mock }; onRemoved: { addListener: Mock } } => chrome.permissions as never;
const recordAsAllowed = (...allowed: unknown[]) => chrome.storage.local.set({ grantedPermissions: allowed });

const chromeSays = async (event: 'onAdded' | 'onRemoved'): Promise<void> => {
  await act(async () => {
    for (const [listener] of permissions()[event].addListener.mock.calls) {
      (listener as () => void)();
    }
    await Promise.resolve();
  });
};
const takeBack = (...origins: string[]): Promise<void> => {
  origins.forEach((origin) => held.delete(origin));
  return chromeSays('onRemoved');
};
/** The user's Allow in Chrome's prompt */
const allowWhenAsked = (): void => {
  permissions().request.mockImplementation(async ({ origins }: { origins: string[] }) => {
    origins.forEach((origin) => held.add(origin));
    await chromeSays('onAdded');
    return true;
  });
};

const onToggle = vi.fn();
const list = (...customSites: CustomSite[]) => (
  <CustomSitesList
    customSites={customSites}
    onCustomSiteToggle={onToggle}
    onRemoveCustomSite={vi.fn()}
    onExportCustomSite={vi.fn()}
    exportingHostname={null}
    rowIdOf={(hostname) => `row-${hostname}`}
  />
);
const ownSwitch = (name = NOTES.displayName) => screen.getByRole('switch', { name });
const accessSwitch = (address = HOST) => screen.findByRole('switch', { name: `Allow in Chrome ${address}` });
/** Every read of Chrome under way has ended */
const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
const expectNothingSaid = async (): Promise<void> => {
  await settle();
  expect(screen.queryByTestId('host-grants')).not.toBeInTheDocument();
  expect(screen.getAllByRole('switch')).toHaveLength(1);
  expect(ownSwitch()).toHaveAccessibleDescription('');
};

describe('CustomSitesList: the access to a site, taken back in Chrome', () => {
  beforeEach(async () => {
    onToggle.mockReset();
    held = new Set([HTTPS]);
    await recordAsAllowed(HTTPS);
    permissions().contains.mockImplementation(({ origins }: { origins: string[] }) => Promise.resolve(origins.every((origin) => held.has(origin))));
  });

  it('says nothing while Chrome holds it, https alone, http alone, or through a wider grant', async () => {
    const { unmount } = render(list(NOTES));
    await expectNothingSaid();
    unmount();

    held = new Set([HTTP]);
    await recordAsAllowed(HTTP);
    const http = render(list(NOTES));
    await expectNothingSaid();
    http.unmount();

    // "On all sites": Chrome contains the site's origins, whatever it was granted by
    permissions().contains.mockResolvedValue(true);
    render(list(NOTES));
    await expectNothingSaid();
  });

  it('taken back, the row says so, its switch on as the user left it, and asks Chrome for it again', async () => {
    const user = userEvent.setup();
    render(list(NOTES));
    await settle();

    await takeBack(HTTPS);

    const access = await accessSwitch();
    expect(screen.getByTestId('host-grant-kept')).toHaveTextContent(`${off(HOST)} ${TURN_ON}`);
    expect(access).toHaveAttribute('aria-checked', 'false');
    expect(access).toHaveAccessibleDescription(`${off(HOST)} ${TURN_ON}`);
    // The site's own switch says it too, without "this switch", which is the other one
    expect(ownSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(ownSwitch()).toHaveAccessibleDescription(off(HOST));
    expect(permissions().request).not.toHaveBeenCalled();

    allowWhenAsked();
    await user.click(access);

    await expectNothingSaid();
    // What the user had allowed, and no more
    expect(permissions().request.mock.calls).toEqual([[{ origins: [HTTPS] }]]);
    expect(ownSwitch()).toHaveAttribute('aria-checked', 'true');
    // The user's choice was never touched
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('given back in Chrome, the row is as before', async () => {
    held.clear();
    render(list(NOTES));
    await accessSwitch();

    held.add(HTTPS);
    await chromeSays('onAdded');

    await expectNothingSaid();
  });

  it('says nothing of a site that is off; turned on, it does', async () => {
    held.clear();
    const { rerender } = render(list({ ...NOTES, enabled: false }));
    await expectNothingSaid();

    rerender(list(NOTES));

    expect(await accessSwitch()).toBeInTheDocument();
  });

  it('says nothing when Chrome cannot be read, neither as Settings opens nor once it said the access was off', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => { /* logged */ });
    held.clear();
    const read = permissions().contains.getMockImplementation();
    permissions().contains.mockRejectedValue(new Error('Extension context invalidated'));
    render(list(NOTES));
    await expectNothingSaid();

    permissions().contains.mockImplementation(read as never);
    await chromeSays('onRemoved');
    expect(await accessSwitch()).toBeInTheDocument();

    permissions().contains.mockRejectedValue(new Error('Extension context invalidated'));
    await chromeSays('onRemoved');
    await expectNothingSaid();
  });

  it('a list of allowed sites that is no list is as none: with neither scheme held, both are asked for', async () => {
    await chrome.storage.local.set({ grantedPermissions: 'https://notes.example.com/*' });
    held.clear();
    allowWhenAsked();
    render(list(NOTES));

    await userEvent.setup().click(await accessSwitch());

    expect(permissions().request.mock.calls).toEqual([[{ origins: [HTTPS, HTTP] }]]);
  });

  // chrome://extensions lists https and http apart, and Chrome's site access menu takes back the page's own
  it.each([[HTTPS, HTTP, `https://${HOST}`], [HTTP, HTTPS, `http://${HOST}`]])('both allowed, as for an imported site, %s alone taken back: the row names that address, and asks for it alone', async (lost, kept, address) => {
    held = new Set([lost, kept]);
    await recordAsAllowed(HTTPS, HTTP);
    render(list(NOTES));
    await expectNothingSaid();

    await takeBack(lost);

    const access = await accessSwitch(address);
    expect(ownSwitch()).toHaveAccessibleDescription(off(address));
    allowWhenAsked();
    await userEvent.setup().click(access);
    await expectNothingSaid();
    expect(permissions().request.mock.calls).toEqual([[{ origins: [lost] }]]);
  });

  it('kept at a host to grant, https alone counts, as for the Platform\'s row', async () => {
    const origin = 'https://copilot.com/*';
    await recordAsAllowed('http://copilot.com/*');
    held = new Set([origin]);
    render(list({ ...NOTES, hostname: 'copilot.com' }));
    await expectNothingSaid();

    await takeBack(origin);
    allowWhenAsked();
    await userEvent.setup().click(await accessSwitch('copilot.com'));

    await expectNothingSaid();
    expect(permissions().request.mock.calls).toEqual([[{ origins: [origin] }]]);
  });

  it('a site named by its hostname: its two switches have names of their own', async () => {
    held.clear();
    render(list({ ...NOTES, displayName: HOST }));

    expect(await accessSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(ownSwitch(HOST)).toHaveAttribute('aria-checked', 'true');
  });

  it('two sites: each row says its own', async () => {
    held = new Set(['https://chat.example.com/*']);
    render(list(NOTES, { ...NOTES, hostname: 'chat.example.com', displayName: 'Chat' }));

    expect(await accessSwitch()).toBeInTheDocument();
    expect(screen.getAllByTestId('host-grants')).toHaveLength(1);
    expect(ownSwitch('Chat')).toHaveAccessibleDescription('');
  });

  it('refused, the row stays, says so to a screen reader too, and keeps the keyboard; asked again, it can be allowed', async () => {
    const user = userEvent.setup();
    held.clear();
    permissions().request.mockResolvedValue(false);
    render(list(NOTES));
    const access = await accessSwitch();

    act(() => { access.focus(); });
    await user.keyboard(' ');

    await waitFor(() => { expect(screen.getByRole('status')).toHaveTextContent("You didn't allow it in Chrome. Turn it on to ask again."); });
    expect(access).toHaveFocus();
    expect(access).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('host-grant-kept')).toBeInTheDocument();
    expect(permissionRequestUnderWay()).toBe(false);

    allowWhenAsked();
    await user.keyboard(' ');
    await expectNothingSaid();
    expect(permissions().request).toHaveBeenCalledTimes(2);
  });

  it('Chrome refusing to ask is said as that, not as the user\'s refusal', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => { /* logged */ });
    held.clear();
    permissions().request.mockRejectedValue(new Error('This function must be called during a user gesture'));
    render(list(NOTES));

    await userEvent.setup().click(await accessSwitch());

    await waitFor(() => { expect(screen.getByRole('status')).toHaveTextContent("Couldn't ask Chrome. Try again."); });
  });

  it('one request at a time: a second press while Chrome asks does nothing, nor one while another control asks', async () => {
    const user = userEvent.setup();
    held.clear();
    permissions().request.mockReturnValue(new Promise(() => { /* Chrome's prompt stays open */ }));
    render(list(NOTES, { ...NOTES, hostname: 'chat.example.com', displayName: 'Chat' }));
    const access = await accessSwitch();
    const other = await accessSwitch('chat.example.com');

    await user.click(access);
    await waitFor(() => { expect(permissions().request).toHaveBeenCalledTimes(1); });
    expect(within(access).getByTestId('switch-spinner')).toBeInTheDocument();
    expect(access).toBeEnabled();
    await user.click(access);
    await user.keyboard('{Enter}');
    expect(other).toHaveAttribute('aria-disabled', 'true');
    await user.click(other);
    await settle();

    expect(permissions().request).toHaveBeenCalledTimes(1);
  });

  it('waits while another control of the page asks Chrome', async () => {
    held.clear();
    render(list(NOTES));
    const access = await accessSwitch();
    act(() => { void runPermissionRequest(() => new Promise(() => { /* open */ })); });

    expect(access).toHaveAttribute('aria-disabled', 'true');
    await userEvent.setup().click(access);
    await settle();
    expect(permissions().request).not.toHaveBeenCalled();
  });

  it.each(['Enter', ' '])('given back with the keyboard on the switch that asks, the site\'s own switch takes it in that commit, and "%s", still held, presses nothing there', async (key) => {
    const user = userEvent.setup();
    const keyboard = keyboardAtCommits();
    held.clear();
    render(keyboard.wrap(list(NOTES)));
    const access = await accessSwitch();
    act(() => { access.focus(); });
    // Enter asks Chrome as it goes down, Space only as it is let go
    permissions().request.mockReturnValue(new Promise(() => { /* Chrome's prompt stays open */ }));
    await user.keyboard(`{${key}>}`);
    await settle();
    keyboard.start();

    held.add(HTTPS);
    await chromeSays('onAdded');

    await expectNothingSaid();
    expect(ownSwitch()).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
    // A repeat as Chrome sends it, on the control with the keyboard, then the key let go
    const repeat = new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true });
    act(() => { ownSwitch().dispatchEvent(repeat); });
    expect(repeat.defaultPrevented).toBe(true);
    act(() => { ownSwitch().dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true })); });
    expect(onToggle).not.toHaveBeenCalled();
    // A fresh press is the user's
    await userEvent.setup().keyboard(`{${key}}`);
    expect(onToggle).toHaveBeenCalledWith(HOST, false);
  });

  it('given back in Chrome with the keyboard elsewhere, it moves nothing', async () => {
    held.clear();
    render(<><button type="button">Elsewhere</button>{list(NOTES)}</>);
    await accessSwitch();
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    act(() => { elsewhere.focus(); });

    held.add(HTTPS);
    await chromeSays('onAdded');

    await expectNothingSaid();
    expect(elsewhere).toHaveFocus();
  });
});
