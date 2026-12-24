import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { RETRY_FAILURE_HOLD_MS } from '../../../constants/ui';
import { permissionRequestUnderWay, runPermissionRequest } from '../../../hooks/usePermissionRequest';
import HostGrantSwitches from '../HostGrantSwitches';

/**
 * The switches of the Microsoft Copilot row for its hosts to grant (tickets My-Prompt-Manager-1c88
 * and My-Prompt-Manager-j74b). Chrome is the fake of src/test/setup.ts: `held` stands for the grants
 * Chrome holds, and a test calls the listener the component registered on onAdded or onRemoved as
 * Chrome does when the user changes a grant elsewhere (chrome://extensions, the site access menu).
 */

const HOSTS = ['copilot.com', 'copilot.cloud.microsoft'] as const;
const origin = (host: string): string => `https://${host}/*`;

let held: Set<string>;

const permissions = (): {
  request: Mock;
  contains: Mock;
  remove: Mock;
  onAdded: { addListener: Mock; removeListener: Mock };
  onRemoved: { addListener: Mock; removeListener: Mock };
} => chrome.permissions as never;

/** What Chrome tells the extension when a grant changes, wherever the user changed it */
const chromeChanges = async (event: 'onAdded' | 'onRemoved'): Promise<void> => {
  const listeners = permissions()[event].addListener.mock.calls.map(([listener]) => listener as () => void);
  await act(async () => {
    for (const listener of listeners) {
      listener();
    }
    await Promise.resolve();
  });
};

const deferred = <T,>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const hostSwitch = (host: string) => screen.findByRole('switch', { name: host });

describe('HostGrantSwitches', () => {
  beforeEach(() => {
    held = new Set();
    permissions().contains.mockImplementation(({ origins }: { origins: string[] }) =>
      Promise.resolve(origins.every((value) => held.has(value))));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows one switch per host, named by it, with the account it serves, as Chrome holds each grant', async () => {
    held.add(origin('copilot.com'));
    render(<HostGrantSwitches hosts={HOSTS} />);

    const personal = await hostSwitch('copilot.com');
    const work = screen.getByRole('switch', { name: 'copilot.cloud.microsoft' });
    expect(personal).toHaveAttribute('aria-checked', 'true');
    expect(work).toHaveAttribute('aria-checked', 'false');
    expect(personal).toHaveAccessibleDescription('Personal account');
    expect(work).toHaveAccessibleDescription('Work account');
    // A list named by its heading: "Allow in Chrome, list, 2 items"
    expect(within(screen.getByRole('list', { name: 'Allow in Chrome' })).getAllByRole('listitem')).toHaveLength(2);
    // Showing them asked Chrome nothing
    expect(permissions().request).not.toHaveBeenCalled();
    expect(permissions().remove).not.toHaveBeenCalled();
  });

  it('shows no switch before Chrome is read, so a granted one never slides on as Settings opens', async () => {
    const read = deferred<boolean>();
    permissions().contains.mockReturnValue(read.promise);
    render(<HostGrantSwitches hosts={HOSTS} />);

    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    await act(async () => { read.resolve(true); await read.promise; });

    expect(await hostSwitch('copilot.com')).toHaveAttribute('aria-checked', 'true');
  });

  it('asks Chrome for the host in the click itself, before anything is awaited', async () => {
    permissions().request.mockReturnValue(new Promise(() => { /* Chrome's prompt stays open */ }));
    render(<HostGrantSwitches hosts={HOSTS} />);
    const personal = await hostSwitch('copilot.com');

    fireEvent.click(personal);

    // Synchronously, in the click: Chrome shows its prompt only in the user's gesture
    expect(permissions().request).toHaveBeenCalledTimes(1);
    expect(permissions().request).toHaveBeenCalledWith({ origins: [origin('copilot.com')] });
    // The switch shows what Chrome holds, not what was asked
    expect(personal).toHaveAttribute('aria-checked', 'false');
  });

  it('turns on once Chrome grants the host, and sends no message: the service worker follows Chrome itself', async () => {
    const user = userEvent.setup();
    permissions().request.mockImplementation(({ origins }: { origins: string[] }) => {
      origins.forEach((value) => held.add(value));
      return Promise.resolve(true);
    });
    render(<HostGrantSwitches hosts={HOSTS} />);

    await user.click(await hostSwitch('copilot.cloud.microsoft'));

    await waitFor(() => { expect(screen.getByRole('switch', { name: 'copilot.cloud.microsoft' })).toHaveAttribute('aria-checked', 'true'); });
    expect(screen.getByRole('switch', { name: 'copilot.com' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'copilot.cloud.microsoft' })).toHaveAccessibleDescription('Work account');
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('stays off when the user refuses Chrome\'s prompt, says so, and keeps the keyboard on the switch', async () => {
    const user = userEvent.setup();
    permissions().request.mockResolvedValue(false);
    render(<HostGrantSwitches hosts={HOSTS} />);
    const personal = await hostSwitch('copilot.com');

    await user.tab();
    expect(personal).toHaveFocus();
    await user.keyboard(' ');

    await waitFor(() => { expect(personal).toHaveAccessibleDescription("Personal account You didn't allow it in Chrome. Turn it on to ask again."); });
    expect(personal).toHaveAttribute('aria-checked', 'false');
    expect(personal).toHaveFocus();
    // Said in the status of its own line, in the document from the start
    const said = screen.getAllByRole('status').find((status) => status.textContent !== '');
    expect(said).toHaveTextContent("You didn't allow it in Chrome. Turn it on to ask again.");
    expect(said?.closest('li')).toHaveAttribute('data-host', 'copilot.com');
    expect(said).toHaveClass('text-secondary');

    // Asking again clears it while Chrome's prompt is open
    permissions().request.mockReturnValue(new Promise(() => { /* open */ }));
    await user.keyboard(' ');
    expect(permissions().request).toHaveBeenCalledTimes(2);
    expect(personal).toHaveAccessibleDescription('Personal account');
  });

  it('says so when Chrome refuses to ask', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => { /* logged */ });
    const user = userEvent.setup();
    permissions().request.mockRejectedValue(new Error('This function must be called during a user gesture'));
    render(<HostGrantSwitches hosts={HOSTS} />);
    const personal = await hostSwitch('copilot.com');

    await user.click(personal);

    await waitFor(() => { expect(personal).toHaveAccessibleDescription("Personal account Couldn't ask Chrome. Try again."); });
    expect(personal).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText("Couldn't ask Chrome. Try again.")).toHaveClass('text-danger');
  });

  it('gives the grant back when turned off', async () => {
    const user = userEvent.setup();
    HOSTS.forEach((host) => held.add(origin(host)));
    permissions().remove.mockImplementation(({ origins }: { origins: string[] }) => {
      origins.forEach((value) => held.delete(value));
      return Promise.resolve(true);
    });
    render(<HostGrantSwitches hosts={HOSTS} />);
    const work = await hostSwitch('copilot.cloud.microsoft');
    expect(work).toHaveAttribute('aria-checked', 'true');

    await user.click(work);

    expect(permissions().remove).toHaveBeenCalledWith({ origins: [origin('copilot.cloud.microsoft')] });
    expect(permissions().request).not.toHaveBeenCalled();
    await waitFor(() => { expect(work).toHaveAttribute('aria-checked', 'false'); });
    expect(work).toHaveAccessibleDescription('Work account');
    expect(screen.getByRole('switch', { name: 'copilot.com' })).toHaveAttribute('aria-checked', 'true');
  });

  it('stays on and says so when Chrome keeps the grant after the revoke (a wider grant covers the host)', async () => {
    const user = userEvent.setup();
    held.add(origin('copilot.com'));
    permissions().remove.mockResolvedValue(true);
    render(<HostGrantSwitches hosts={HOSTS} />);
    const personal = await hostSwitch('copilot.com');

    await user.click(personal);

    await waitFor(() => { expect(personal).toHaveAccessibleDescription("Personal account Chrome kept access. Change it in the extension's site access in Chrome."); });
    expect(personal).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText("Chrome kept access. Change it in the extension's site access in Chrome.")).toHaveClass('text-danger');
  });

  it('follows a grant the user changes elsewhere, and drops an outcome Chrome no longer bears out', async () => {
    const user = userEvent.setup();
    permissions().request.mockResolvedValue(false);
    render(<HostGrantSwitches hosts={HOSTS} />);
    const personal = await hostSwitch('copilot.com');
    await user.click(personal);
    await waitFor(() => { expect(personal).toHaveAccessibleDescription(/You didn't allow it/); });

    // Granted from chrome://extensions or Chrome's site access menu
    held.add(origin('copilot.com'));
    await chromeChanges('onAdded');
    await waitFor(() => { expect(personal).toHaveAttribute('aria-checked', 'true'); });
    expect(personal).toHaveAccessibleDescription('Personal account');

    held.delete(origin('copilot.com'));
    await chromeChanges('onRemoved');
    await waitFor(() => { expect(personal).toHaveAttribute('aria-checked', 'false'); });
    // The refusal was about an earlier ask: it does not come back
    expect(personal).toHaveAccessibleDescription('Personal account');
  });

  // CodeRabbit 5044540997 on PR #689: the busy switch holds its outcome back for RETRY_FAILURE_HOLD_MS. Told
  // of the grant taken away meanwhile, the row dropped only the outcomes it showed: that one came with the
  // idle switch, hidden, and showed once the grant was back
  it.each(['once', 'before'] as const)('an outcome still held back as the user takes the grant away elsewhere is never said, the grant given back %s the switch is idle', async (when) => {
    held.add(origin('copilot.com'));
    permissions().remove.mockResolvedValue(true);
    render(<HostGrantSwitches hosts={HOSTS} />);
    const personal = await hostSwitch('copilot.com');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => { vi.useRealTimers(); });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const givenBack = async () => {
      held.add(origin('copilot.com'));
      await chromeChanges('onAdded');
      await pass(0);
      expect(personal).toHaveAttribute('aria-checked', 'true');
    };

    fireEvent.click(personal);
    await pass(RETRY_FAILURE_HOLD_MS - 100);
    // Chrome kept the grant, which is not said yet
    expect(personal).toHaveAttribute('aria-checked', 'true');
    expect(personal).toHaveAttribute('aria-disabled', 'true');
    expect(personal).toHaveAccessibleDescription('Personal account');

    held.delete(origin('copilot.com'));
    await chromeChanges('onRemoved');
    await pass(0);
    expect(personal).toHaveAttribute('aria-checked', 'false');
    if (when === 'before') {
      await givenBack();
    }
    await pass(200);
    expect(personal).not.toHaveAttribute('aria-disabled');
    if (when === 'once') {
      await givenBack();
    }

    expect(personal).toHaveAccessibleDescription('Personal account');
    expect(screen.queryByText(/Chrome kept access/)).not.toBeInTheDocument();
  });

  /**
   * One request to Chrome for a site's permission at a time in a page, whichever control asks
   * (My-Prompt-Manager-nzbl): the hosts' switches are such controls. With the other controls of
   * Settings: SiteIntegrationSection.test.tsx, "one request to Chrome at a time"
   */
  describe('one request to Chrome at a time', () => {
    /** A switch whose own change Chrome has not answered: busy, its spinner turning, never disabled */
    const expectBusy = (control: HTMLElement): void => {
      expect(control).toHaveAttribute('aria-disabled', 'true');
      expect(control).toBeEnabled();
      expect(within(control).getByTestId('switch-spinner')).toBeInTheDocument();
    };
    /** A switch another control's request stands in the way of: as busy, but with no spinner */
    const expectWaiting = (control: HTMLElement): void => {
      expect(control).toHaveAttribute('aria-disabled', 'true');
      expect(control).toBeEnabled();
      expect(within(control).queryByTestId('switch-spinner')).not.toBeInTheDocument();
    };
    const expectFree = (control: HTMLElement): void => { expect(control).not.toHaveAttribute('aria-disabled'); };

    it('while its prompt is open, the switch pressed is busy and keeps the keyboard, the other host waits, and no press asks Chrome again; answered, each is free', async () => {
      const user = userEvent.setup();
      const prompt = deferred<boolean>();
      permissions().request.mockReturnValue(prompt.promise);
      render(<HostGrantSwitches hosts={HOSTS} />);
      const personal = await hostSwitch('copilot.com');
      const work = screen.getByRole('switch', { name: 'copilot.cloud.microsoft' });
      act(() => { personal.focus(); });

      await user.keyboard(' ');
      expect(permissions().request).toHaveBeenCalledTimes(1);
      expectBusy(personal);
      expect(personal).toHaveFocus();
      expectWaiting(work);

      await user.keyboard('{Enter}');
      await user.click(personal);
      await user.click(work);
      act(() => { work.focus(); });
      await user.keyboard('{Enter}');
      expect(work).toHaveFocus();
      expect(permissions().request).toHaveBeenCalledTimes(1);

      act(() => { personal.focus(); });
      await act(async () => { prompt.resolve(false); await prompt.promise; });
      await waitFor(() => { expect(personal).toHaveAccessibleDescription(/You didn't allow it/); });
      expectFree(personal);
      expectFree(work);
      expect(personal).toHaveFocus();

      permissions().request.mockReturnValue(new Promise(() => { /* open */ }));
      await user.click(work);
      expect(permissions().request).toHaveBeenCalledTimes(2);
      expect(permissions().request).toHaveBeenLastCalledWith({ origins: [origin('copilot.cloud.microsoft')] });
      expectBusy(work);
      expectWaiting(personal);
    });

    it.each([
      ['allowed', () => { held.add(origin('copilot.com')); return Promise.resolve(true); }],
      ['refused', () => Promise.resolve(false)],
      ['refused by Chrome itself, with an error', () => Promise.reject(new Error('This function must be called during a user gesture'))],
      ['thrown by Chrome at the call', () => { throw new Error('Extension context invalidated'); }]
    ])('%s, the request is over: no control stays held', async (_what, answer: () => Promise<boolean>) => {
      const user = userEvent.setup();
      permissions().request.mockImplementation(answer);
      render(<HostGrantSwitches hosts={HOSTS} />);
      const personal = await hostSwitch('copilot.com');

      await user.click(personal);

      expect(permissions().request).toHaveBeenCalledTimes(1);
      await waitFor(() => { expectFree(personal); });
      expectFree(screen.getByRole('switch', { name: 'copilot.cloud.microsoft' }));
      expect(permissionRequestUnderWay()).toBe(false);
    });

    it('Settings left while Chrome asks: the page still waits for the prompt, open on, Settings opened again too; its answer frees everything', async () => {
      const prompt = deferred<boolean>();
      permissions().request.mockReturnValue(prompt.promise);
      const { unmount } = render(<HostGrantSwitches hosts={HOSTS} />);
      fireEvent.click(await hostSwitch('copilot.com'));

      unmount();
      render(<HostGrantSwitches hosts={HOSTS} />);
      const personal = await hostSwitch('copilot.com');
      const work = screen.getByRole('switch', { name: 'copilot.cloud.microsoft' });
      expectWaiting(personal);
      expectWaiting(work);
      fireEvent.click(personal);
      expect(permissions().request).toHaveBeenCalledTimes(1);

      await act(async () => { prompt.resolve(false); await prompt.promise; });
      await waitFor(() => { expectFree(personal); });
      expectFree(work);
      expect(permissionRequestUnderWay()).toBe(false);
    });

    it('turned off, a switch asks Chrome nothing: it never waits, and nothing waits for it', async () => {
      const other = deferred<undefined>();
      const removed = deferred<boolean>();
      held.add(origin('copilot.com'));
      permissions().remove.mockReturnValue(removed.promise);
      render(<HostGrantSwitches hosts={HOSTS} />);
      const personal = await hostSwitch('copilot.com');
      const work = screen.getByRole('switch', { name: 'copilot.cloud.microsoft' });
      let request: Promise<undefined> = Promise.resolve(undefined);
      act(() => { request = runPermissionRequest(() => other.promise); });
      expectWaiting(work);
      expectFree(personal);

      fireEvent.click(personal);
      expect(permissions().remove).toHaveBeenCalledExactlyOnceWith({ origins: [origin('copilot.com')] });
      expectBusy(personal);

      await act(async () => { other.resolve(undefined); await request; });
      // Chrome has not taken the grant back yet: that holds nothing else
      expect(permissionRequestUnderWay()).toBe(false);
      expectFree(work);
      held.delete(origin('copilot.com'));
      await act(async () => { removed.resolve(true); await removed.promise; });
      await waitFor(() => { expect(personal).toHaveAttribute('aria-checked', 'false'); });
      expectFree(personal);
    });
  });

  it('says when Chrome\'s permissions cannot be read, and shows no switch it cannot bear out', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => { /* logged */ });
    permissions().contains.mockRejectedValue(new Error('Extension context invalidated'));
    render(<HostGrantSwitches hosts={HOSTS} />);

    expect(await screen.findByText("Couldn't read Chrome's permissions. Reopen Settings to try again.")).toHaveClass('text-danger');
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();

    // A later change read well brings the switches
    permissions().contains.mockImplementation(({ origins }: { origins: string[] }) =>
      Promise.resolve(origins.every((value) => held.has(value))));
    await chromeChanges('onAdded');
    expect(await hostSwitch('copilot.com')).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByText(/Couldn't read Chrome's permissions/)).not.toBeInTheDocument();
  });

  /**
   * A Custom site the user kept at a host runs on the host's grant (My-Prompt-Manager-64ld): turned off, the
   * host's switch took it away, and the Custom site's own switch stayed on where nothing ran any more
   */
  describe('while a Custom site is kept at a host', () => {
    const LOCKED = 'Your custom site copilot.com uses this access, and its own switch decides there. To turn this switch off, first remove that site from the list below.';
    const MISSING = 'Your custom site copilot.com needs this access to work. Turn this switch on to allow it.';
    const workSwitch = () => screen.getByRole('switch', { name: 'copilot.cloud.microsoft' });

    /** On, and it stays on: unavailable, never disabled, with no spinner, and described by the reason */
    const expectLocked = (control: HTMLElement): void => {
      expect(control).toHaveAttribute('aria-checked', 'true');
      expect(control).toHaveAttribute('aria-disabled', 'true');
      expect(control).toBeEnabled();
      expect(control).toHaveClass('bg-accent-unavailable', 'cursor-default');
      expect(within(control).queryByTestId('switch-spinner')).not.toBeInTheDocument();
      expect(control).toHaveAccessibleDescription(`Personal account ${LOCKED}`);
    };

    beforeEach(() => {
      permissions().remove.mockImplementation(({ origins }: { origins: string[] }) => {
        origins.forEach((value) => held.delete(value));
        return Promise.resolve(true);
      });
    });

    it('the switch stays on, unavailable but reached by the keyboard, and says why; no press gives the grant back; the other host stays free', async () => {
      const user = userEvent.setup();
      HOSTS.forEach((host) => held.add(origin(host)));
      render(<HostGrantSwitches hosts={HOSTS} keptHosts={['copilot.com']} />);
      const personal = await hostSwitch('copilot.com');

      expectLocked(personal);
      const line = screen.getByTestId('host-grant-kept');
      expect(line).toHaveTextContent(LOCKED);
      expect(line.closest('li')).toHaveAttribute('data-host', 'copilot.com');
      // Information takes the accent family (docs/DESIGN_GUIDELINES.md, States)
      expect(line).toHaveClass('bg-accent-subtle', 'border-accent', 'text-accent-strong');
      expect(screen.getAllByTestId('host-grant-kept')).toHaveLength(1);

      await user.tab();
      expect(personal).toHaveFocus();
      await user.keyboard(' ');
      await user.keyboard('{Enter}');
      await user.click(personal);
      expect(permissions().remove).not.toHaveBeenCalled();
      expect(permissions().request).not.toHaveBeenCalled();
      expectLocked(personal);
      expect(personal).toHaveFocus();

      expect(workSwitch()).not.toHaveAttribute('aria-disabled');
      expect(workSwitch()).toHaveAccessibleDescription('Work account');
      await user.click(workSwitch());
      expect(permissions().remove).toHaveBeenCalledExactlyOnceWith({ origins: [origin('copilot.cloud.microsoft')] });
      await waitFor(() => { expect(workSwitch()).toHaveAttribute('aria-checked', 'false'); });
      expectLocked(personal);
    });

    it('the site removed, the switch can be used at once, the keyboard still on it; a Space held since before turns nothing off', async () => {
      const user = userEvent.setup();
      held.add(origin('copilot.com'));
      const { rerender } = render(<HostGrantSwitches hosts={HOSTS} keptHosts={['copilot.com']} />);
      const personal = await hostSwitch('copilot.com');
      await user.tab();
      await user.keyboard('[Space>]');

      rerender(<HostGrantSwitches hosts={HOSTS} keptHosts={[]} />);
      expect(personal).not.toHaveAttribute('aria-disabled');
      expect(personal).toHaveAttribute('aria-checked', 'true');
      expect(personal).toHaveClass('bg-accent');
      expect(personal).toHaveAccessibleDescription('Personal account');
      expect(screen.queryByTestId('host-grant-kept')).not.toBeInTheDocument();
      expect(personal).toHaveFocus();
      await user.keyboard('[/Space]');
      expect(permissions().remove).not.toHaveBeenCalled();

      await user.keyboard(' ');
      expect(permissions().remove).toHaveBeenCalledExactlyOnceWith({ origins: [origin('copilot.com')] });
      await waitFor(() => { expect(personal).toHaveAttribute('aria-checked', 'false'); });
      expect(personal).toHaveFocus();
    });

    it('Chrome holding no grant, the switch is off and free, and says why to turn it on; granted, it stays on, the keyboard still on it', async () => {
      const user = userEvent.setup();
      permissions().request.mockResolvedValueOnce(false);
      render(<HostGrantSwitches hosts={HOSTS} keptHosts={['copilot.com']} />);
      const personal = await hostSwitch('copilot.com');

      expect(personal).toHaveAttribute('aria-checked', 'false');
      expect(personal).not.toHaveAttribute('aria-disabled');
      expect(personal).toHaveAccessibleDescription(`Personal account ${MISSING}`);

      await user.tab();
      await user.keyboard(' ');
      expect(permissions().request).toHaveBeenCalledExactlyOnceWith({ origins: [origin('copilot.com')] });
      await waitFor(() => { expect(personal).toHaveAccessibleDescription(`Personal account ${MISSING} You didn't allow it in Chrome. Turn it on to ask again.`); });
      expect(personal).toHaveAttribute('aria-checked', 'false');
      expect(personal).not.toHaveAttribute('aria-disabled');

      permissions().request.mockImplementationOnce(({ origins }: { origins: string[] }) => {
        origins.forEach((value) => held.add(value));
        return Promise.resolve(true);
      });
      await user.keyboard(' ');
      await waitFor(() => { expectLocked(personal); });
      expect(personal).toHaveFocus();
    });

    it('follows the grant the user takes away in Chrome and gives back there', async () => {
      held.add(origin('copilot.com'));
      render(<HostGrantSwitches hosts={HOSTS} keptHosts={['copilot.com']} />);
      const personal = await hostSwitch('copilot.com');
      expectLocked(personal);

      held.delete(origin('copilot.com'));
      await chromeChanges('onRemoved');
      await waitFor(() => { expect(personal).toHaveAttribute('aria-checked', 'false'); });
      expect(personal).not.toHaveAttribute('aria-disabled');
      expect(personal).toHaveAccessibleDescription(`Personal account ${MISSING}`);

      held.add(origin('copilot.com'));
      await chromeChanges('onAdded');
      await waitFor(() => { expectLocked(personal); });
    });

    it('with no grant, waits as any host that is off while the page asks Chrome for another site; granted, it does not wait, it stays on', async () => {
      const other = deferred<undefined>();
      held.add(origin('copilot.cloud.microsoft'));
      render(<HostGrantSwitches hosts={HOSTS} keptHosts={HOSTS} />);
      const personal = await hostSwitch('copilot.com');
      let request: Promise<undefined> = Promise.resolve(undefined);
      act(() => { request = runPermissionRequest(() => other.promise); });

      expect(personal).toHaveAttribute('aria-disabled', 'true');
      expect(personal).toHaveClass('aria-disabled:cursor-wait');
      fireEvent.click(personal);
      expect(permissions().request).not.toHaveBeenCalled();
      expect(workSwitch()).toHaveClass('bg-accent-unavailable', 'cursor-default');

      await act(async () => { other.resolve(undefined); await request; });
      expect(personal).not.toHaveAttribute('aria-disabled');
      expect(workSwitch()).toHaveAttribute('aria-disabled', 'true');
      expect(workSwitch()).toHaveAccessibleDescription(
        'Work account Your custom site copilot.cloud.microsoft uses this access, and its own switch decides there. To turn this switch off, first remove that site from the list below.'
      );
    });
  });

  it('stops following Chrome once it is gone', async () => {
    const { unmount } = render(<HostGrantSwitches hosts={HOSTS} />);
    await hostSwitch('copilot.com');
    const added = permissions().onAdded.addListener.mock.calls[0][0];
    const removed = permissions().onRemoved.addListener.mock.calls[0][0];

    unmount();

    expect(permissions().onAdded.removeListener).toHaveBeenCalledWith(added);
    expect(permissions().onRemoved.removeListener).toHaveBeenCalledWith(removed);
  });
});
