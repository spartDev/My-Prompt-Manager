import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactElement, useState } from 'react';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { CUSTOM_SITE_ADDED_MEANWHILE, RETRY_FAILURE_HOLD_MS } from '../../../constants/ui';
import { ConfigurationEncoder } from '../../../services/configurationEncoder';
import { ICON_PLACEMENT_REPAIRS_KEY } from '../../../services/iconPlacementRepairs';
import { CustomSiteExistsError } from '../../../services/siteSettings';
import { followedTabs } from '../../../test/helpers/followed-tabs';
import { enterRepeatOn } from '../../../test/helpers/held-keys';
import { keyboardAtCommits } from '../../../test/utils/keyboardAtCommits';
import type { CustomSite } from '../../../types';
import SiteIntegrationSection from '../SiteIntegrationSection';

const baseSiteConfigs = {
  'claude.ai': {
    name: 'Claude.ai',
    icon: () => <span>Claude</span>
  }
};

const noopAsync = async () => { /* adds nothing */ };

const defaultProps = {
  enabledPlatforms: [],
  customSites: [] as CustomSite[],
  siteConfigs: baseSiteConfigs,
  onSiteToggle: vi.fn(),
  onCustomSiteToggle: vi.fn(),
  onRemoveCustomSite: vi.fn(),
  onAddCustomSite: noopAsync,
  interfaceMode: 'popup' as const,
  onShowToast: vi.fn()
};

/** Chrome holds the access to every site, as after the user's Allow: with none, a Custom site's row says so (CustomSitesList.test.tsx) */
const chromeHoldsEverySite = (): void => {
  vi.mocked(chrome.permissions.contains).mockImplementation((async () => true) as never);
};

const getAddButton = () => screen.getByRole('button', { name: /Add a custom site/ });

describe('SiteIntegrationSection - AI sites group', () => {
  beforeEach(() => {
    const tabsQueryMock = chrome.tabs.query as unknown as Mock;
    tabsQueryMock.mockResolvedValue([]);
  });

  it('lists each Platform with its domain and a switch named after it', () => {
    render(<SiteIntegrationSection {...defaultProps} enabledPlatforms={['claude.ai']} />);

    expect(screen.getByRole('region', { name: 'AI sites' })).toBeInTheDocument();
    expect(screen.getByText('claude.ai')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Claude.ai' })).toHaveAttribute('aria-checked', 'true');
  });

  // My-Prompt-Manager-6bvn: every switch was disabled while any change saved
  it('makes only the switch of a site whose change saves wait, busy and never disabled, with its menu; the others stay free', async () => {
    const siteConfigs = {
      'claude.ai': { name: 'Claude.ai', icon: () => <span>Claude</span> },
      'chatgpt.com': { name: 'ChatGPT', icon: () => <span>ChatGPT</span> }
    };
    const customSites: CustomSite[] = [
      { hostname: 'custom.ai', displayName: 'Custom AI', enabled: true, dateAdded: 1 },
      { hostname: 'other.ai', displayName: 'Other AI', enabled: true, dateAdded: 2 }
    ];
    render(
      <SiteIntegrationSection
        {...defaultProps}
        siteConfigs={siteConfigs}
        customSites={customSites}
        savingSites={new Set(['claude.ai', 'custom.ai'])}
      />
    );

    for (const name of ['Claude.ai', 'Custom AI']) {
      const waiting = screen.getByRole('switch', { name });
      expect(waiting, name).toBeEnabled();
      expect(waiting, name).toHaveAttribute('aria-disabled', 'true');
    }
    for (const name of ['ChatGPT', 'Other AI']) {
      const free = screen.getByRole('switch', { name });
      expect(free, name).toBeEnabled();
      expect(free, name).not.toHaveAttribute('aria-disabled');
    }

    // The menu of the site whose change saves waits with its switch; the other's is free
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More actions for Custom AI' }));
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toBeDisabled();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'More actions for Other AI' }));
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toBeEnabled();
  });

  it('greys and dims the logo of a site that is off', () => {
    render(<SiteIntegrationSection {...defaultProps} enabledPlatforms={[]} />);

    expect(screen.getByTestId('site-logo')).toHaveClass('grayscale', 'opacity-50', 'duration-(--duration-dim)');
  });

  it('shows the linked M365 Copilot domains on the Copilot row, which one switch turns on, and a switch per host to grant under it', async () => {
    const siteConfigs = { 'copilot.microsoft.com': { name: 'Microsoft Copilot', icon: () => <span>C</span> } };
    render(<SiteIntegrationSection {...defaultProps} siteConfigs={siteConfigs} />);

    // Not copilot.com nor copilot.cloud.microsoft, the hosts the user grants: the switch alone does not turn them on
    const domains = screen.getByText('copilot.microsoft.com · m365.cloud.microsoft');
    // Cut to the row's width in the popup: whole on hover
    expect(domains).toHaveAttribute('title', 'copilot.microsoft.com · m365.cloud.microsoft');
    expect(screen.getByRole('switch', { name: 'Microsoft Copilot' })).toBeInTheDocument();
    // Their own switches, once Chrome is read (HostGrantSwitches.test.tsx)
    expect(await screen.findByRole('switch', { name: 'copilot.com' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'copilot.cloud.microsoft' })).toBeInTheDocument();
    expect(screen.getAllByRole('switch')).toHaveLength(3);
  });

  // My-Prompt-Manager-64ld: the switch of a host took the grant its Custom site runs on
  describe('a Custom site kept at a host to grant, Chrome holding the grant of both hosts', () => {
    const siteConfigs = { 'copilot.microsoft.com': { name: 'Microsoft Copilot', icon: () => <span>C</span> } };
    const kept = (site: Partial<CustomSite> = {}): CustomSite =>
      ({ hostname: 'copilot.cloud.microsoft', displayName: 'Copilot at work', enabled: true, dateAdded: 1_760_000_000_000, ...site });
    const section = (customSites: CustomSite[], enabledPlatforms = ['copilot.microsoft.com']) => (
      <SiteIntegrationSection {...defaultProps} siteConfigs={siteConfigs} customSites={customSites} enabledPlatforms={enabledPlatforms} />
    );
    const hostSwitch = (name: string) => screen.findByRole('switch', { name });

    beforeEach(chromeHoldsEverySite);

    it.each([
      ['on', { enabled: true }, ['copilot.microsoft.com']],
      ['off', { enabled: false }, ['copilot.microsoft.com']],
      ['on, the Platform\'s row off', { enabled: true }, []]
    ])('%s: the switch of its host stays on, unavailable, and says why; the other host\'s is free', async (_what, site, enabledPlatforms) => {
      render(section([kept(site)], enabledPlatforms));

      const work = await hostSwitch('copilot.cloud.microsoft');
      expect(work).toHaveAttribute('aria-checked', 'true');
      expect(work).toHaveAttribute('aria-disabled', 'true');
      expect(work).toHaveAccessibleDescription(expect.stringContaining('Your custom site copilot.cloud.microsoft uses this access, and its own switch decides there.'));
      const personal = screen.getByRole('switch', { name: 'copilot.com' });
      expect(personal).not.toHaveAttribute('aria-disabled');
      expect(personal).not.toHaveAccessibleDescription(expect.stringContaining('custom site'));
      // The Custom site's own switch and the Platform's stay free
      expect(screen.getByRole('switch', { name: 'Copilot at work' })).not.toHaveAttribute('aria-disabled');
      expect(screen.getByRole('switch', { name: 'Microsoft Copilot' })).not.toHaveAttribute('aria-disabled');
    });

    it('removed, from here or another window, the switch of its host is free at once', async () => {
      const { rerender } = render(section([kept()]));
      const work = await hostSwitch('copilot.cloud.microsoft');
      expect(work).toHaveAttribute('aria-disabled', 'true');

      rerender(section([]));

      expect(work).not.toHaveAttribute('aria-disabled');
      expect(work).toHaveAttribute('aria-checked', 'true');
      expect(work).toHaveAccessibleDescription('Work account');
    });

    it('at another host whose name only looks like it, it holds no switch', async () => {
      render(section(['www.copilot.com', 'copilot.com.example.org', 'my-copilot.com'].map((hostname) => kept({ hostname, displayName: hostname }))));

      expect(await hostSwitch('copilot.com')).not.toHaveAttribute('aria-disabled');
      expect(screen.getByRole('switch', { name: 'copilot.cloud.microsoft' })).not.toHaveAttribute('aria-disabled');
      expect(screen.queryByTestId('host-grant-kept')).not.toBeInTheDocument();
    });
  });

  it('ends with Add a custom site, with or without custom sites', async () => {
    const { rerender } = render(<SiteIntegrationSection {...defaultProps} customSites={[]} />);
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });

    const customSites: CustomSite[] = [
      { hostname: 'custom.ai', displayName: 'Custom AI', enabled: true, dateAdded: Date.now() }
    ];
    rerender(<SiteIntegrationSection {...defaultProps} customSites={customSites} />);
    expect(getAddButton()).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Custom AI' })).toBeInTheDocument();
  });

  it('opens the way to add a site under the card', async () => {
    const user = userEvent.setup();
    render(<SiteIntegrationSection {...defaultProps} />);

    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    await user.click(getAddButton());

    expect(await screen.findByText(/manual/i)).toBeInTheDocument();
  });

  it('keeps a custom site\'s Export and Remove in its menu', async () => {
    const user = userEvent.setup();
    const onRemoveCustomSite = vi.fn();
    const customSites: CustomSite[] = [
      { hostname: 'custom.ai', displayName: 'Custom AI', enabled: true, dateAdded: Date.now() }
    ];
    render(<SiteIntegrationSection {...defaultProps} customSites={customSites} onRemoveCustomSite={onRemoveCustomSite} />);

    await user.click(screen.getByRole('button', { name: 'More actions for Custom AI' }));
    expect(screen.getByRole('menuitem', { name: 'Export configuration' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Remove' }));

    expect(onRemoveCustomSite).toHaveBeenCalledWith('custom.ai');
  });

  it('turns Add a custom site off, and says why, when the current site is already integrated', async () => {
    const customSites: CustomSite[] = [
      { hostname: 'example.com', displayName: 'Example', enabled: true, dateAdded: Date.now() }
    ];
    const tabsQueryMock = chrome.tabs.query as unknown as Mock;
    tabsQueryMock.mockResolvedValue([
      { id: 1, url: 'https://example.com/page', title: 'Example' }
    ] as chrome.tabs.Tab[]);

    render(<SiteIntegrationSection {...defaultProps} customSites={customSites} />);

    await waitFor(() => {
      expect(getAddButton()).toBeDisabled();
    });
    expect(getAddButton()).toHaveTextContent('Current site (example.com) is already integrated');
  });
});

describe('SiteIntegrationSection - a Platform whose icon fell to the Anchored overlay', () => {
  const PICK = { mode: 'custom' as const, placement: 'before' as const, selector: '#send' };
  const storeRepairs = (repairs: unknown) => chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: repairs });

  beforeEach(async () => {
    await chrome.storage.local.clear();
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
    (chrome.runtime.sendMessage as unknown as Mock).mockResolvedValue({ success: true });
  });

  it('shows nothing under a Platform whose icon is in its toolbar', async () => {
    render(<SiteIntegrationSection {...defaultProps} enabledPlatforms={['claude.ai']} />);

    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    expect(screen.queryByTestId('site-placement')).not.toBeInTheDocument();
  });

  it('says the toolbar changed and offers Place the icon, which opens the Element picker on the Platform\'s tab', async () => {
    const user = userEvent.setup();
    await storeRepairs({ 'claude.ai': { status: 'overlay' } });
    (chrome.tabs.query as unknown as Mock).mockImplementation(async (query: { url?: string }) =>
      query.url === 'https://claude.ai/*' ? [{ id: 7, active: false }, { id: 9, active: true }] : []);
    render(<SiteIntegrationSection {...defaultProps} enabledPlatforms={['claude.ai']} />);

    const notice = await screen.findByTestId('site-placement');
    expect(notice).toHaveAttribute('data-status', 'overlay');
    expect(notice).toHaveTextContent("Claude.ai's toolbar changed");
    await user.click(screen.getByRole('button', { name: 'Place the icon' }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'START_ELEMENT_PICKER',
      data: { tabId: 9, repairHostname: 'claude.ai', pickId: expect.any(String) }
    });
  });

  describe('closing the popup once the Element picker is open, so it does not cover the page', () => {
    const openedAt = window.location.href;
    afterEach(() => { window.history.replaceState(null, '', openedAt); });

    const placeFrom = async (path: string, interfaceMode: 'popup' | 'sidepanel', currentTab?: { id: number }) => {
      const user = userEvent.setup();
      const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
      window.history.replaceState(null, '', path);
      (chrome.tabs.getCurrent as unknown as Mock).mockResolvedValue(currentTab);
      await storeRepairs({ 'claude.ai': { status: 'overlay' } });
      (chrome.tabs.query as unknown as Mock).mockImplementation(async (query: { url?: string }) =>
        query.url === 'https://claude.ai/*' ? [{ id: 9, active: true }] : []);
      render(<SiteIntegrationSection {...defaultProps} interfaceMode={interfaceMode} enabledPlatforms={['claude.ai']} />);

      await user.click(await screen.findByRole('button', { name: 'Place the icon' }));
      await waitFor(() => { expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'START_ELEMENT_PICKER' })); });
      // The answer to START_ELEMENT_PICKER settles before the popup closes, or does not
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
      const closed = close.mock.calls.length;
      close.mockRestore();
      return closed;
    };

    it.each([
      // The interface mode setting can change while a surface is open: the page says where it is
      { where: 'the action popup', path: '/src/popup.html', interfaceMode: 'popup' as const, closes: 1 },
      { where: 'the action popup after switching the setting to side panel', path: '/src/popup.html', interfaceMode: 'sidepanel' as const, closes: 1 },
      { where: 'the side panel', path: '/src/sidepanel.html', interfaceMode: 'sidepanel' as const, closes: 0 },
      { where: 'the side panel after switching the setting to popup', path: '/src/sidepanel.html', interfaceMode: 'popup' as const, closes: 0 },
      { where: 'the picker window', path: '/src/popup.html?picker=true&tabId=3', interfaceMode: 'popup' as const, closes: 0 }
    ])('$where: closes $closes time(s), and holds the pick unless it closes', async ({ path, interfaceMode, closes }) => {
      expect(await placeFrom(path, interfaceMode)).toBe(closes);

      // Held by a port to the tab, named by the pick, so its picker leaves with this page (My-Prompt-Manager-r8cr)
      const started = vi.mocked(chrome.runtime.sendMessage).mock.calls
        .map(([message]) => message as { type?: string; data?: { pickId?: string } })
        .find((message) => message.type === 'START_ELEMENT_PICKER');
      if (closes === 1) {
        expect(started?.data).toEqual({ tabId: 9, repairHostname: 'claude.ai' });
        expect(chrome.tabs.connect).not.toHaveBeenCalled();
      } else {
        expect(started?.data?.pickId).toEqual(expect.any(String));
        expect(chrome.tabs.connect).toHaveBeenCalledExactlyOnceWith(9, { name: started?.data?.pickId, frameId: 0 });
      }
    });

    it('popup.html opened in a tab stays open', async () => {
      expect(await placeFrom('/src/popup.html', 'popup', { id: 4 })).toBe(0);
    });
  });

  it('keeps the popup open with the reason when the Element picker could not open', async () => {
    const user = userEvent.setup();
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    const openedAt = window.location.href;
    window.history.replaceState(null, '', '/src/popup.html');
    await storeRepairs({ 'claude.ai': { status: 'overlay' } });
    (chrome.tabs.query as unknown as Mock).mockImplementation(async (query: { url?: string }) =>
      query.url === 'https://claude.ai/*' ? [{ id: 9, active: true }] : []);
    (chrome.runtime.sendMessage as unknown as Mock).mockResolvedValue({ success: false, error: 'The tab is not on this platform' });
    render(<SiteIntegrationSection {...defaultProps} interfaceMode="popup" enabledPlatforms={['claude.ai']} />);

    await user.click(await screen.findByRole('button', { name: 'Place the icon' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open the element picker');
    expect(close).not.toHaveBeenCalled();
    close.mockRestore();
    window.history.replaceState(null, '', openedAt);
  });

  it('says where to go when no tab is on the Platform', async () => {
    const user = userEvent.setup();
    await storeRepairs({ 'claude.ai': { status: 'overlay' } });
    render(<SiteIntegrationSection {...defaultProps} enabledPlatforms={['claude.ai']} />);

    await user.click(await screen.findByRole('button', { name: 'Place the icon' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Open claude.ai in a tab, then place the icon.');
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'START_ELEMENT_PICKER' }));
  });

  it('follows storage: the picked element, then the toolbar found again', async () => {
    await storeRepairs({ 'claude.ai': { status: 'overlay' } });
    render(<SiteIntegrationSection {...defaultProps} enabledPlatforms={['claude.ai']} />);
    expect(await screen.findByRole('button', { name: 'Place the icon' })).toBeInTheDocument();

    await act(async () => { await storeRepairs({ 'claude.ai': { status: 'override', override: PICK } }); });
    expect(screen.getByTestId('site-placement')).toHaveTextContent('The icon sits where you placed it');
    expect(screen.getByRole('button', { name: 'Place again' })).toBeInTheDocument();

    await act(async () => { await storeRepairs({}); });
    expect(screen.queryByTestId('site-placement')).not.toBeInTheDocument();
  });

  it('shows a linked Platform\'s fallback on the row whose switch covers it, and hides it while the site is off', async () => {
    await storeRepairs({ 'm365.cloud.microsoft': { status: 'overlay' } });
    const siteConfigs = { 'copilot.microsoft.com': { name: 'Microsoft Copilot', icon: () => <span>C</span> } };
    const { rerender } = render(<SiteIntegrationSection {...defaultProps} siteConfigs={siteConfigs} enabledPlatforms={['copilot.microsoft.com']} />);

    expect(await screen.findByTestId('site-placement')).toBeInTheDocument();

    rerender(<SiteIntegrationSection {...defaultProps} siteConfigs={siteConfigs} enabledPlatforms={[]} />);
    expect(screen.queryByTestId('site-placement')).not.toBeInTheDocument();
  });
});

// My-Prompt-Manager-qsy6: a tab left open across an update while its Platform was off holds no script that works
describe('SiteIntegrationSection - the open tabs of a Platform turned on', () => {
  const siteConfigs = { 'copilot.microsoft.com': { name: 'Microsoft Copilot', icon: () => <span>C</span> } };
  const injectionsAsked = () => (chrome.runtime.sendMessage as unknown as Mock).mock.calls
    .map(([message]) => message as { type: string; data?: { tabId?: number } })
    .filter((message) => message.type === 'REQUEST_INJECTION')
    .map((message) => message.data?.tabId);

  beforeEach(() => {
    const tabs: Record<string, number> = { '*://copilot.microsoft.com/*': 20, '*://m365.cloud.microsoft/*': 21 };
    (chrome.tabs.query as unknown as Mock).mockImplementation((query: chrome.tabs.QueryInfo) =>
      Promise.resolve(typeof query.url === 'string' && query.url in tabs ? [{ id: tabs[query.url] }] : []));
  });

  it('are asked for the content script once it is saved, on every host its switch turns on', async () => {
    const user = userEvent.setup();
    let saved = (): void => undefined;
    const onSiteToggle = vi.fn(() => new Promise<void>((resolve) => { saved = resolve; }));
    render(<SiteIntegrationSection {...defaultProps} siteConfigs={siteConfigs} enabledPlatforms={[]} onSiteToggle={onSiteToggle} />);

    await user.click(screen.getByRole('switch', { name: 'Microsoft Copilot' }));
    expect(onSiteToggle).toHaveBeenCalledWith('copilot.microsoft.com', true);
    expect(injectionsAsked()).toEqual([]);

    await act(async () => { saved(); await Promise.resolve(); });
    await waitFor(() => { expect(injectionsAsked()).toEqual([20, 21]); });
  });

  // My-Prompt-Manager-ot6c: Chrome's grant stays while the row is off, and no page loads as it is turned on
  it('are asked for it too at the hosts the user grants, copilot.com and copilot.cloud.microsoft: the service worker leaves out one not granted', async () => {
    const tabs: Record<string, number> = { '*://copilot.com/*': 30, '*://copilot.cloud.microsoft/*': 31 };
    (chrome.tabs.query as unknown as Mock).mockImplementation((query: chrome.tabs.QueryInfo) =>
      Promise.resolve(typeof query.url === 'string' && query.url in tabs ? [{ id: tabs[query.url] }] : []));
    const user = userEvent.setup();
    render(<SiteIntegrationSection {...defaultProps} siteConfigs={siteConfigs} enabledPlatforms={[]} onSiteToggle={vi.fn(() => Promise.resolve())} />);

    await user.click(screen.getByRole('switch', { name: 'Microsoft Copilot' }));

    await waitFor(() => { expect(injectionsAsked().sort()).toEqual([30, 31]); });
  });

  it('are asked for nothing when it is turned off', async () => {
    const user = userEvent.setup();
    const onSiteToggle = vi.fn(() => Promise.resolve());
    render(<SiteIntegrationSection {...defaultProps} siteConfigs={siteConfigs} enabledPlatforms={['copilot.microsoft.com']} onSiteToggle={onSiteToggle} />);

    await user.click(screen.getByRole('switch', { name: 'Microsoft Copilot' }));
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });

    expect(onSiteToggle).toHaveBeenCalledWith('copilot.microsoft.com', false);
    expect(injectionsAsked()).toEqual([]);
  });
});

describe('SiteIntegrationSection - importing a configuration', () => {
  beforeEach(() => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  it('refuses a configuration for a host of a Platform that has no row of its own, such as m365.cloud.microsoft', async () => {
    const user = userEvent.setup();
    const onShowToast = vi.fn();
    const code = await ConfigurationEncoder.encode({
      hostname: 'm365.cloud.microsoft',
      displayName: 'Copilot at work',
      enabled: true,
      dateAdded: Date.now()
    });
    render(<SiteIntegrationSection {...defaultProps} onShowToast={onShowToast} />);

    await user.click(getAddButton());
    await user.click(screen.getByText('Import Configuration'));
    await user.click(screen.getByLabelText('Encoded configuration string'));
    await user.paste(code);
    await user.click(screen.getByRole('button', { name: 'Preview Configuration' }));

    expect(await screen.findByText('This hostname already has a built-in integration and cannot be imported as custom.')).toBeInTheDocument();
    expect(onShowToast).toHaveBeenCalled();
    // A refusal of the code itself: the field is marked invalid and described by it
    const field = screen.getByLabelText('Encoded configuration string');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('This hostname already has a built-in integration and cannot be imported as custom.');
  });

  // My-Prompt-Manager-b5qn, review round 1: the field is marked only for a refusal of the code itself.
  // A valid code, previewed, whose import then fails is not refused: the field is neither invalid nor
  // described by it. My-Prompt-Manager-xcyv: the failure is an alert in the preview, beside the button
  // it describes. In the drawer and in a Notification it painted under the modal, unseen; it is the one
  // alert, and the import sends no Notification of its own
  describe('a valid code whose import fails after Preview', () => {
    const wiki: CustomSite = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1_760_000_000_000 };

    const importAValidCode = async (onAddCustomSite: typeof defaultProps.onAddCustomSite = noopAsync) => {
      const user = userEvent.setup();
      const onShowToast = vi.fn();
      render(<SiteIntegrationSection {...defaultProps} onAddCustomSite={onAddCustomSite} onShowToast={onShowToast} />);

      await user.click(getAddButton());
      await user.click(screen.getByText('Import Configuration'));
      const code = screen.getByLabelText('Encoded configuration string');
      await user.click(code);
      await user.paste(await ConfigurationEncoder.encode(wiki));
      await user.click(screen.getByRole('button', { name: 'Preview Configuration' }));
      await user.click(await screen.findByRole('button', { name: 'Import Configuration' }));
      return { user, code, onShowToast };
    };

    const expectTheReasonInThePreview = async (reason: string) => {
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(reason);
      const preview = screen.getByRole('dialog', { name: 'Review Configuration' });
      expect(preview).toContainElement(alert);
      expect(within(preview).getByRole('button', { name: 'Import Configuration' })).toHaveAccessibleDescription(reason);
      expect(within(preview).getByText('wiki.example.com')).toBeInTheDocument();
    };

    it('Chrome refuses the site: the reason in the preview, the field neither invalid nor described, no Notification', async () => {
      // chrome.permissions.request answers no (src/test/setup.ts)
      const { code, onShowToast } = await importAValidCode();

      await expectTheReasonInThePreview('Permission denied. Please allow access to the site and try again.');
      expect(code).not.toHaveAttribute('aria-invalid');
      expect(code).not.toHaveAttribute('aria-describedby');
      expect(onShowToast).not.toHaveBeenCalled();
    });

    it('the site cannot be saved: the reason in the preview, the field neither invalid nor described, no Notification', async () => {
      (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
      const { code, onShowToast } = await importAValidCode(() => Promise.reject(new Error('QUOTA_BYTES quota exceeded')));

      await expectTheReasonInThePreview('Failed to import configuration. Please try again.');
      expect(code).not.toHaveAttribute('aria-invalid');
      expect(code).not.toHaveAttribute('aria-describedby');
      expect(onShowToast).not.toHaveBeenCalled();
    });

    it('closed, the preview takes its reason with it: the drawer shows no alert, the code kept for another Preview', async () => {
      const { user, code } = await importAValidCode();
      await screen.findByRole('alert');

      await user.keyboard('{Escape}');

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(code).toHaveValue(await ConfigurationEncoder.encode(wiki));
      await user.click(screen.getByRole('button', { name: 'Preview Configuration' }));
      expect(await screen.findByRole('dialog', { name: 'Review Configuration' })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  // My-Prompt-Manager-b5qn: a screen reader announces an alert as it enters the page, not the same text
  // left in place. Each Preview clears the error before it decodes, so a second refusal of the same code
  // is a new alert
  it('a code refused twice: the field invalid and described by the error each time, the second refusal a new alert', async () => {
    const user = userEvent.setup();
    render(<SiteIntegrationSection {...defaultProps} />);

    await user.click(getAddButton());
    await user.click(screen.getByText('Import Configuration'));
    const code = screen.getByLabelText('Encoded configuration string');
    await user.click(code);
    await user.paste('not-a-configuration-code');
    const preview = screen.getByRole('button', { name: 'Preview Configuration' });
    await user.click(preview);

    const first = await screen.findByRole('alert');
    expect(first).toHaveTextContent('Invalid configuration code. Please check the value and try again.');
    expect(code).toHaveAttribute('aria-invalid', 'true');
    expect(code).toHaveAttribute('aria-describedby', first.id);

    await user.click(preview);

    await waitFor(() => { expect(screen.getByRole('alert')).not.toBe(first); });
    expect(first).not.toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid configuration code. Please check the value and try again.');
    expect(code).toHaveAttribute('aria-describedby', screen.getByRole('alert').id);
    expect(code).toHaveAccessibleDescription('Invalid configuration code. Please check the value and try again.');
  });
});

// An export the clipboard refuses leaves its code in the import field. That is information, not an
// error of the code: a polite status, never an alert, and the field neither invalid nor described by it
describe('SiteIntegrationSection - an export the clipboard refuses', () => {
  const notion: CustomSite = { hostname: 'notion.so', displayName: 'Notion', enabled: true, dateAdded: 1_760_000_000_000 };
  const information = 'Clipboard access was blocked. The configuration code is now in the import field for manual copying.';

  beforeEach(() => {
    chromeHoldsEverySite();
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  const exportWithTheClipboardRefused = async () => {
    const user = userEvent.setup();
    const onShowToast = vi.fn();
    // After setup, which puts its own clipboard on navigator
    const writeText = vi.spyOn(navigator.clipboard, 'writeText')
      .mockRejectedValueOnce(new DOMException('Write permission denied.', 'NotAllowedError'));
    render(<SiteIntegrationSection {...defaultProps} customSites={[notion]} onShowToast={onShowToast} />);

    await user.click(screen.getByRole('button', { name: 'More actions for Notion' }));
    await user.click(screen.getByRole('menuitem', { name: 'Export configuration' }));
    const code = await screen.findByLabelText('Encoded configuration string');
    writeText.mockRestore();
    return { user, onShowToast, code };
  };

  it('announces the code left in the import field politely, and leaves the field neither invalid nor described', async () => {
    const { onShowToast, code } = await exportWithTheClipboardRefused();

    expect(code).toHaveValue(await ConfigurationEncoder.encode(notion));
    const status = screen.getByText(information).closest('[role="status"]');
    expect(status).not.toBeNull();
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(code).not.toHaveAttribute('aria-invalid');
    expect(code).not.toHaveAttribute('aria-describedby');
    // The copy that failed stays a failure Notification
    expect(onShowToast).toHaveBeenCalledWith('Clipboard access blocked', 'error', { sub: 'The code is in the import field.' });
  });

  it('takes the information away once the code is changed, as it took the error away before', async () => {
    const { user, code } = await exportWithTheClipboardRefused();

    await user.type(code, ' ');

    expect(screen.queryByText(information)).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(code).not.toHaveAttribute('aria-invalid');
  });
});

// My-Prompt-Manager-b5qn: through the real usePickerWindow, which clears its error as each start begins
describe('SiteIntegrationSection - the Pick Element error', () => {
  beforeEach(() => {
    // No active tab: the Element picker cannot start
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  it('an alert that describes Pick Element, and a new alert for a second failure', async () => {
    const user = userEvent.setup();
    render(<SiteIntegrationSection {...defaultProps} />);

    await user.click(getAddButton());
    await user.click(screen.getByText('Manual Configuration'));
    const pick = screen.getByRole('button', { name: 'Pick Element' });
    await user.click(pick);

    const first = await screen.findByRole('alert');
    expect(first).toHaveTextContent('No active tab found');
    expect(pick).toHaveAttribute('aria-describedby', first.id);
    expect(pick).toHaveAccessibleDescription('No active tab found');

    await waitFor(() => { expect(pick).toBeEnabled(); });
    await user.click(pick);

    await waitFor(() => { expect(screen.getByRole('alert')).not.toBe(first); });
    expect(first).not.toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('No active tab found');
    expect(pick).toHaveAttribute('aria-describedby', screen.getByRole('alert').id);
  });
});

// My-Prompt-Manager-v3hk: a Custom site served over http, which a grant of https alone leaves without its Prompts button
describe('SiteIntegrationSection - the host permission of a Custom site', () => {
  const ollama: CustomSite = { hostname: 'ollama.lan', displayName: 'Ollama', enabled: false, dateAdded: 1_760_000_000_000 };

  /** The tabs open on ollama.lan, and the origins Chrome already granted */
  const givenTabs = (urls: string[], granted: string[] = []) => {
    (chrome.tabs.query as unknown as Mock).mockImplementation((query: chrome.tabs.QueryInfo) =>
      Promise.resolve(query.url === '*://ollama.lan/*' ? urls.map((url, index) => ({ id: index + 10, url })) : []));
    (chrome.permissions.contains as unknown as Mock).mockImplementation(({ origins }: chrome.permissions.Permissions) =>
      Promise.resolve(origins?.every((origin) => granted.includes(origin)) ?? false));
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
  };

  /**
   * Settings' onCustomSiteToggle when the change is saved with the site on: its true means "saved as on",
   * as SettingsView resolves it (enabledCustomSite). Turning a site off, the switch asks for nothing
   * whatever it resolves
   */
  const saves = () => vi.fn((_hostname: string, _enabled: boolean) => Promise.resolve(true));

  beforeEach(() => {
    givenTabs([]);
  });

  it('imports a configuration code with https and http asked for in one request: a code names a hostname, not an address', async () => {
    const user = userEvent.setup();
    const onAddCustomSite = vi.fn();
    const code = await ConfigurationEncoder.encode({ ...ollama, enabled: true });
    render(<SiteIntegrationSection {...defaultProps} onAddCustomSite={onAddCustomSite} />);

    await user.click(getAddButton());
    await user.click(screen.getByText('Import Configuration'));
    await user.type(screen.getByLabelText('Encoded configuration string'), code);
    await user.click(screen.getByRole('button', { name: 'Preview Configuration' }));
    await user.click(await screen.findByRole('button', { name: 'Import Configuration' }));

    await waitFor(() => {
      expect(onAddCustomSite).toHaveBeenCalledWith(expect.objectContaining({ hostname: 'ollama.lan', enabled: true }), { replace: false });
    });
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['https://ollama.lan/*', 'http://ollama.lan/*'] });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'REQUEST_PERMISSION', data: { origins: ['https://ollama.lan/*', 'http://ollama.lan/*'] } });
  });

  describe('its open tabs, once imported (My-Prompt-Manager-uyew)', () => {
    const HTTP_TAB_URL = 'http://ollama.lan:3000/chat';
    const HTTPS_TAB_URL = 'https://ollama.lan/';
    const injectionsAsked = () => (chrome.runtime.sendMessage as unknown as Mock).mock.calls
      .map(([message]) => message as { type: string; data?: { tabId?: number } })
      .filter((message) => message.type === 'REQUEST_INJECTION')
      .map((message) => message.data?.tabId);

    const importOllama = async (onAddCustomSite: Mock, onShowToast?: Mock) => {
      const user = userEvent.setup();
      const code = await ConfigurationEncoder.encode({ ...ollama, enabled: true });
      const settings = render(<SiteIntegrationSection {...defaultProps} onAddCustomSite={onAddCustomSite} onShowToast={onShowToast} />);
      await user.click(getAddButton());
      await user.click(screen.getByText('Import Configuration'));
      await user.type(screen.getByLabelText('Encoded configuration string'), code);
      await user.click(screen.getByRole('button', { name: 'Preview Configuration' }));
      await user.click(await screen.findByRole('button', { name: 'Import Configuration' }));
      return { user, ...settings };
    };

    it('get the content script with no reload, asked for once the site is saved, the import not waiting for them', async () => {
      givenTabs([HTTP_TAB_URL, HTTPS_TAB_URL]);
      // The page of a tab never answers (frozen, or held by a dialog)
      (chrome.runtime.sendMessage as unknown as Mock).mockImplementation((message: { type: string }) =>
        (message.type === 'REQUEST_INJECTION' ? new Promise(() => undefined) : Promise.resolve({ success: true })));
      const askedBeforeTheSave: unknown[] = [];
      const onAddCustomSite = vi.fn(async () => {
        await Promise.resolve();
        askedBeforeTheSave.push(...injectionsAsked());
      });

      await importOllama(onAddCustomSite);

      await waitFor(() => { expect(injectionsAsked()).toEqual([10, 11]); });
      expect(askedBeforeTheSave).toEqual([]);
      expect(onAddCustomSite).toHaveBeenCalledTimes(1);
      await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); });
    });

    it.each([
      { reason: 'Chrome refuses its origins', granted: false, save: () => Promise.resolve(), said: /Permission denied/ },
      { reason: 'it cannot be saved', granted: true, save: () => Promise.reject(new Error('Not saved')), said: /Failed to import configuration/ }
    ])('get nothing when $reason', async ({ granted, save, said }) => {
      givenTabs([HTTP_TAB_URL]);
      (chrome.permissions.request as unknown as Mock).mockResolvedValue(granted);

      await importOllama(vi.fn(save));

      expect(await screen.findByText(said)).toBeInTheDocument();
      expect(injectionsAsked()).toEqual([]);
    });

    // With My-Prompt-Manager-uml4: Import Configuration does not replace the site the other surface added
    // while Chrome asked. Nothing is saved then, so nothing is asked for its tabs; Replace & Import asks
    it('get nothing when a site of its hostname was added while Chrome asked; then the script, once Replace & Import has saved it', async () => {
      givenTabs([HTTP_TAB_URL, HTTPS_TAB_URL]);
      const askedBeforeTheSave: unknown[] = [];
      const onAddCustomSite = vi.fn(async (_site: unknown, { replace }: { replace: boolean }) => {
        await Promise.resolve();
        askedBeforeTheSave.push(...injectionsAsked());
        if (!replace) {
          throw new CustomSiteExistsError('ollama.lan');
        }
      });
      const { user, rerender } = await importOllama(onAddCustomSite);
      expect(await screen.findByText(CUSTOM_SITE_ADDED_MEANWHILE)).toBeInTheDocument();
      expect(injectionsAsked()).toEqual([]);

      rerender(<SiteIntegrationSection {...defaultProps} customSites={[ollama]} onAddCustomSite={onAddCustomSite} />);
      await user.click(screen.getByRole('button', { name: 'Replace & Import' }));

      await waitFor(() => { expect(injectionsAsked()).toEqual([10, 11]); });
      expect(onAddCustomSite.mock.calls.map(([, { replace }]) => replace)).toEqual([false, true]);
      expect(askedBeforeTheSave).toEqual([]);
    });

    it.each([
      { ending: 'saved: they get the script', save: () => Promise.resolve(), asked: [10], said: ['Configuration imported', 'success', { sub: 'ollama.lan' }] },
      { ending: 'refused, a site of its hostname added meanwhile: they get nothing', save: () => Promise.reject(new CustomSiteExistsError('ollama.lan')), asked: [], said: ['Site already added', 'error', { sub: 'ollama.lan' }] }
    ])('with Settings left while Chrome asks, the site then $ending, and one Notification says which', async ({ save, asked, said }) => {
      givenTabs([HTTP_TAB_URL]);
      let grant: (granted: boolean) => void = () => undefined;
      (chrome.permissions.request as unknown as Mock).mockImplementation(() => new Promise<boolean>((resolve) => { grant = resolve; }));
      const onAddCustomSite = vi.fn(save);
      const onShowToast = vi.fn();
      const { unmount } = await importOllama(onAddCustomSite, onShowToast);
      await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(1); });

      unmount();
      await act(async () => { grant(true); await Promise.resolve(); });

      await waitFor(() => { expect(onShowToast.mock.calls).toEqual([said]); });
      expect(onAddCustomSite).toHaveBeenCalledTimes(1);
      expect(injectionsAsked()).toEqual(asked);
    });
  });

  it('turned on, asks Chrome for the origin of each of its open tabs not granted yet, once it is saved as on', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const onCustomSiteToggle = vi.fn(async () => { await Promise.resolve(); calls.push('saved'); return true; });
    givenTabs(['http://ollama.lan:3000/chat', 'http://ollama.lan/other', 'https://ollama.lan/'], ['https://ollama.lan/*']);
    (chrome.permissions.request as unknown as Mock).mockImplementation(async () => { await Promise.resolve(); calls.push('requested'); return true; });
    render(<SiteIntegrationSection {...defaultProps} customSites={[ollama]} onCustomSiteToggle={onCustomSiteToggle} />);

    await user.click(screen.getByRole('switch', { name: 'Ollama' }));

    await waitFor(() => {
      expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['http://ollama.lan/*'] });
    });
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(onCustomSiteToggle).toHaveBeenCalledWith('ollama.lan', true);
    expect(calls).toEqual(['saved', 'requested']);
    await waitFor(() => {
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'REQUEST_PERMISSION', data: { origins: ['http://ollama.lan/*'] } });
    });
  });

  // Review round 1: a save that fails leaves the site off, so Chrome's prompt would ask for a site that stays off
  it('turned on, a save that fails asks Chrome for nothing', async () => {
    const user = userEvent.setup();
    const onCustomSiteToggle = vi.fn(() => Promise.resolve(false));
    givenTabs(['http://ollama.lan/chat']);
    render(<SiteIntegrationSection {...defaultProps} customSites={[ollama]} onCustomSiteToggle={onCustomSiteToggle} />);

    await user.click(screen.getByRole('switch', { name: 'Ollama' }));

    await waitFor(() => {
      expect(onCustomSiteToggle).toHaveBeenCalledWith('ollama.lan', true);
    });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect(chrome.tabs.query).not.toHaveBeenCalledWith({ url: '*://ollama.lan/*' });
    expect(chrome.permissions.request).not.toHaveBeenCalled();
  });

  it('turned on with no tab of it open, asks Chrome for nothing', async () => {
    const user = userEvent.setup();
    const onCustomSiteToggle = saves();
    render(<SiteIntegrationSection {...defaultProps} customSites={[ollama]} onCustomSiteToggle={onCustomSiteToggle} />);

    await user.click(screen.getByRole('switch', { name: 'Ollama' }));

    await waitFor(() => {
      expect(chrome.tabs.query).toHaveBeenCalledWith({ url: '*://ollama.lan/*' });
    });
    expect(onCustomSiteToggle).toHaveBeenCalledWith('ollama.lan', true);
    expect(chrome.permissions.request).not.toHaveBeenCalled();
  });

  it('turned on with every open tab\'s origin granted, asks Chrome for nothing', async () => {
    const user = userEvent.setup();
    givenTabs(['https://ollama.lan/chat'], ['https://ollama.lan/*']);
    render(<SiteIntegrationSection {...defaultProps} customSites={[ollama]} onCustomSiteToggle={saves()} />);

    await user.click(screen.getByRole('switch', { name: 'Ollama' }));

    await waitFor(() => {
      expect(chrome.permissions.contains).toHaveBeenCalledWith({ origins: ['https://ollama.lan/*'] });
    });
    expect(chrome.permissions.request).not.toHaveBeenCalled();
  });

  // My-Prompt-Manager-qsy6: a tab loaded while the site was off has no script, the click on the toolbar icon
  // that opened the side panel adds none, and REQUEST_PERMISSION goes out only for an origin not granted yet
  it('turned on, asks for the content script in its open tabs, once saved and not waiting for Chrome\'s answer for the others', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    givenTabs(['https://ollama.lan/chat', 'http://ollama.lan/chat'], ['https://ollama.lan/*']);
    holdThePermission();
    (chrome.runtime.sendMessage as unknown as Mock).mockImplementation(async (message: { type: string; data: { tabId: number } }) => {
      await Promise.resolve();
      calls.push(`${message.type} ${String(message.data.tabId)}`);
    });
    const onCustomSiteToggle = vi.fn(async () => { await Promise.resolve(); calls.push('saved'); return true; });
    render(<SiteIntegrationSection {...defaultProps} customSites={[ollama]} onCustomSiteToggle={onCustomSiteToggle} />);

    await user.click(screen.getByRole('switch', { name: 'Ollama' }));

    await waitFor(() => { expect(calls).toEqual(['saved', 'REQUEST_INJECTION 10', 'REQUEST_INJECTION 11']); });
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['turned off', true, () => Promise.resolve(false)],
    ['turned on by a save that fails', false, () => Promise.resolve(false)]
  ])('%s, asks for the content script in none of its tabs', async (_case, enabled, save) => {
    const user = userEvent.setup();
    givenTabs(['https://ollama.lan/chat'], ['https://ollama.lan/*']);
    const onCustomSiteToggle = vi.fn(save);
    render(<SiteIntegrationSection {...defaultProps} customSites={[{ ...ollama, enabled }]} onCustomSiteToggle={onCustomSiteToggle} />);

    await user.click(screen.getByRole('switch', { name: 'Ollama' }));
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });

    expect(onCustomSiteToggle).toHaveBeenCalledWith('ollama.lan', !enabled);
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'REQUEST_INJECTION' }));
  });

  it('turned off, asks Chrome for nothing', async () => {
    const user = userEvent.setup();
    const onCustomSiteToggle = saves();
    givenTabs(['http://ollama.lan/chat']);
    render(<SiteIntegrationSection {...defaultProps} customSites={[{ ...ollama, enabled: true }]} onCustomSiteToggle={onCustomSiteToggle} />);

    await user.click(screen.getByRole('switch', { name: 'Ollama' }));

    expect(onCustomSiteToggle).toHaveBeenCalledWith('ollama.lan', false);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect(chrome.tabs.query).not.toHaveBeenCalledWith({ url: '*://ollama.lan/*' });
    expect(chrome.permissions.request).not.toHaveBeenCalled();
  });
});

/** Chrome's permission prompt, open until the test answers it */
const holdThePermission = (): ((granted: boolean) => void) => {
  let answer: (granted: boolean) => void = () => undefined;
  (chrome.permissions.request as unknown as Mock).mockReturnValue(new Promise<boolean>((resolve) => { answer = resolve; }));
  return (granted) => { answer(granted); };
};

/**
 * Opens Add a custom site's form, types the address (and the name), then, `beforeEnter` called, presses
 * Add Site with Enter from the keyboard
 */
const addASiteWithEnter = async (address: string, name?: string, beforeEnter: () => void = () => undefined) => {
  const user = userEvent.setup();
  await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
  await user.click(getAddButton());
  await user.click(screen.getByText('Manual Configuration'));
  const url = screen.getByLabelText('Website URL *');
  await user.clear(url);
  await user.type(url, address);
  if (name !== undefined) {
    await user.clear(screen.getByLabelText('Display Name'));
    await user.type(screen.getByLabelText('Display Name'), name);
  }
  const addSite = screen.getByRole('button', { name: 'Add Site' });
  act(() => { addSite.focus(); });
  beforeEnter();
  await user.keyboard('{Enter}');
  return { user, addSite };
};

// My-Prompt-Manager-tsut: pressing 'Add a custom site' while Add Site waited for Chrome took the form
// away, and a new form's Add Site started a second permission request while the first was pending
describe('SiteIntegrationSection - Add a custom site while Add Site waits for Chrome', () => {
  beforeEach(() => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  it('the row waits with Add Site: aria-disabled and never disabled, the busy cursor and no hover change, the keyboard kept; a press or Enter does nothing, so no second permission request starts', async () => {
    const answer = holdThePermission();
    render(<SiteIntegrationSection {...defaultProps} />);
    const row = getAddButton();
    expect(row).not.toHaveAttribute('aria-disabled');
    expect(row).toHaveClass('hover:bg-muted');

    const { user, addSite } = await addASiteWithEnter('a.example.com');
    await waitFor(() => { expect(addSite).toHaveAccessibleName('Adding Site...'); });

    expect(row).toHaveAttribute('aria-disabled', 'true');
    expect(row).toBeEnabled();
    expect(row).toHaveClass('cursor-wait');
    expect(row).not.toHaveClass('hover:bg-muted');
    act(() => { row.focus(); });
    await user.keyboard('{Enter}');
    await user.click(row);
    expect(row).toHaveFocus();
    expect(screen.queryByText('Choose a method to continue')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adding Site...' })).toBe(addSite);
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);

    // Refused: the row is free again, and opens the chooser
    await act(async () => { answer(false); await new Promise((resolve) => { setTimeout(resolve, 350); }); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Permission denied');
    expect(row).not.toHaveAttribute('aria-disabled');
    await user.click(row);
    expect(screen.getByText('Choose a method to continue')).toBeInTheDocument();
  });

  // Copilot on PR #892: the repeats of an Enter held on the row through the wait would open the way to
  // add a site once Chrome answers, the form and its fields gone with it
  it('an Enter held on the row while it waits presses nothing once Chrome answers; a fresh Enter opens the chooser', async () => {
    const answer = holdThePermission();
    render(<SiteIntegrationSection {...defaultProps} />);
    const row = getAddButton();
    const { user, addSite } = await addASiteWithEnter('a.example.com');
    await waitFor(() => { expect(addSite).toHaveAccessibleName('Adding Site...'); });
    act(() => { row.focus(); });
    await user.keyboard('{Enter>}');

    await act(async () => { answer(false); await new Promise((resolve) => { setTimeout(resolve, 350); }); });
    expect(row).not.toHaveAttribute('aria-disabled');
    let repeat: KeyboardEvent | undefined;
    act(() => { repeat = enterRepeatOn(row); });
    await user.keyboard('{/Enter}');

    expect(screen.queryByText('Choose a method to continue')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Website URL *')).toHaveValue('a.example.com');
    expect(repeat?.defaultPrevented).toBe(true);

    await user.keyboard('{Enter}');
    expect(screen.getByText('Choose a method to continue')).toBeInTheDocument();
  });

  // Copilot on PR #892: so would a Space, which presses the row as it is let go
  it('a Space held on the row while it waits and let go once Chrome has answered presses nothing; a fresh Space opens the chooser', async () => {
    const answer = holdThePermission();
    render(<SiteIntegrationSection {...defaultProps} />);
    const row = getAddButton();
    const { user, addSite } = await addASiteWithEnter('a.example.com');
    await waitFor(() => { expect(addSite).toHaveAccessibleName('Adding Site...'); });
    act(() => { row.focus(); });
    await user.keyboard('[Space>]');

    await act(async () => { answer(false); await new Promise((resolve) => { setTimeout(resolve, 350); }); });
    expect(row).not.toHaveAttribute('aria-disabled');
    await user.keyboard('[/Space]');

    expect(screen.queryByText('Choose a method to continue')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Website URL *')).toHaveValue('a.example.com');

    await user.keyboard('[Space]');
    expect(screen.getByText('Choose a method to continue')).toBeInTheDocument();
  });
});

/**
 * Settings as SettingsView holds them: a site added shows in the list once saved, last, in place of a site
 * of the same hostname, as `siteSettings` writes it; a switch turned as saved. `overrides` replace its props
 */
const SettingsWithItsSites = ({ initial = [] as CustomSite[], overrides = {} as Partial<typeof defaultProps> }) => {
  const [sites, setSites] = useState<CustomSite[]>(initial);
  return (
    <SiteIntegrationSection
      {...defaultProps}
      customSites={sites}
      onAddCustomSite={async (site) => {
        await Promise.resolve();
        setSites((previous) => [...previous.filter((shown) => shown.hostname !== site.hostname), { ...site, dateAdded: 1_760_000_000_000 }]);
      }}
      onCustomSiteToggle={(hostname, enabled) => {
        setSites((previous) => previous.map((site) => (site.hostname === hostname ? { ...site, enabled } : site)));
        return Promise.resolve(false);
      }}
      {...overrides}
    />
  );
};

// My-Prompt-Manager-hwzy: a permission Chrome granted closed the form, and the keyboard it had fell to
// the page. It goes to the switch of the site added, as the new Category row of the Prompt editor gives
// it to the chip of the Category it created
describe('SiteIntegrationSection - the keyboard once a custom site is added', () => {
  beforeEach(() => {
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  it('Chrome grants: the form closes and the keyboard goes to the switch of the site added, in the commit that closes it, never on the document', async () => {
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SettingsWithItsSites />));

    const { addSite } = await addASiteWithEnter('chat.example.com', 'Chat', keyboard.start);
    await waitFor(() => { expect(addSite).not.toBeInTheDocument(); });

    const added = screen.getByRole('switch', { name: 'Chat' });
    expect(added).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('the site added is the one of the current tab: Add a custom site turns off, and the keyboard stays on the switch of the site added', async () => {
    (chrome.tabs.query as unknown as Mock).mockImplementation(async (query: chrome.tabs.QueryInfo) =>
      (query.active ? [{ id: 1, url: 'https://example.com/chat', title: 'Example' }] : []));
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SettingsWithItsSites />));

    // The form fills the address and the name with the current tab's
    const user = userEvent.setup();
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    await user.click(getAddButton());
    await user.click(screen.getByText('Manual Configuration'));
    await waitFor(() => { expect(screen.getByLabelText('Website URL *')).toHaveValue('https://example.com/chat'); });
    const addSite = screen.getByRole('button', { name: 'Add Site' });
    act(() => { addSite.focus(); });
    keyboard.start();
    await user.keyboard('{Enter}');

    await waitFor(() => { expect(getAddButton()).toBeDisabled(); });
    expect(addSite).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Example' })).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
  });

  // PR #815 review: an Enter held on Add Site through a quick save went on repeating once the switch of
  // the site added had the keyboard, and its repeats pressed that switch: the site was saved off
  it('Enter held on Add Site: its repeats that reach the switch of the site added press nothing, the site stays on and the switch keeps the keyboard; a fresh Enter goes through', async () => {
    render(<SettingsWithItsSites />);
    const user = userEvent.setup();
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    await user.click(getAddButton());
    await user.click(screen.getByText('Manual Configuration'));
    await user.type(screen.getByLabelText('Website URL *'), 'chat.example.com');
    await user.type(screen.getByLabelText('Display Name'), 'Chat');
    act(() => { screen.getByRole('button', { name: 'Add Site' }).focus(); });

    // Enter down on Add Site, held
    await user.keyboard('{Enter>}');
    const added = await screen.findByRole('switch', { name: 'Chat' });
    await waitFor(() => { expect(added).toHaveFocus(); });

    // The key's auto-repeat, on the switch now, then the key let go. happy-dom makes no click of a
    // dispatched keydown, so the unit proof is defaultPrevented; the real proof is the e2e held-Enter
    // test of tests/e2e/theme/site-integration.spec.ts, in Chrome
    const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    act(() => { added.dispatchEvent(repeat); });
    expect(repeat.defaultPrevented).toBe(true);
    await user.keyboard('{/Enter}');

    expect(added).toHaveAttribute('aria-checked', 'true');
    expect(added).toHaveFocus();

    await user.keyboard('{Enter}');
    await waitFor(() => { expect(screen.getByRole('switch', { name: 'Chat' })).toHaveAttribute('aria-checked', 'false'); });
  });

  // A button presses on Space's keyup when a keydown of it, a repeat too, found it and was not prevented:
  // a Space pressed on the busy "Adding Site..." and held as the form goes would arm the switch of the
  // site added with its repeats, and the key let go would save the site off, as on a custom site's row
  // while its removal saves (My-Prompt-Manager-vx3b)
  it('Space pressed on the busy Adding Site... and still held as the form goes: its repeats arm nothing on the switch of the site added, which stays on', async () => {
    const answer = holdThePermission();
    render(<SettingsWithItsSites />);
    const { addSite } = await addASiteWithEnter('chat.example.com', 'Chat');
    await waitFor(() => { expect(addSite).toHaveAccessibleName('Adding Site...'); });
    act(() => { addSite.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })); });

    await act(async () => { answer(true); await Promise.resolve(); });

    const added = await screen.findByRole('switch', { name: 'Chat' });
    await waitFor(() => { expect(added).toHaveFocus(); });
    // The key's auto-repeat, on the switch now, then the key let go. happy-dom arms no button with a
    // dispatched keydown, so the unit proof is defaultPrevented; the e2e test lets the key go in Chrome
    const repeat = new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true, cancelable: true });
    act(() => { added.dispatchEvent(repeat); });
    act(() => { added.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true })); });
    expect(repeat.defaultPrevented).toBe(true);
    expect(added).toHaveAttribute('aria-checked', 'true');
    expect(added).toHaveFocus();
  });

  it('a keyboard the user moved out of the form stays where it is', async () => {
    const answer = holdThePermission();
    render(<SettingsWithItsSites initial={[{ hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1 }]} />);

    await addASiteWithEnter('chat.example.com', 'Chat');
    const wiki = screen.getByRole('switch', { name: 'Wiki' });
    act(() => { wiki.focus(); });
    await act(async () => { answer(true); await Promise.resolve(); });

    await waitFor(() => { expect(screen.queryByRole('button', { name: /Adding Site/ })).not.toBeInTheDocument(); });
    expect(screen.getByRole('switch', { name: 'Chat' })).toBeInTheDocument();
    expect(wiki).toHaveFocus();
  });
});

/** Each request to Chrome open until the test answers it, the oldest first */
const holdEachPermission = (): ((granted: boolean) => void) => {
  const answers: ((granted: boolean) => void)[] = [];
  (chrome.permissions.request as unknown as Mock).mockImplementation(() => new Promise<boolean>((resolve) => { answers.push(resolve); }));
  return (granted) => { answers.shift()?.(granted); };
};

/** Opens the import drawer, pastes the configuration code of `site`, and opens its preview */
const previewTheCodeOf = async (site: CustomSite) => {
  const user = userEvent.setup();
  await user.click(getAddButton());
  await user.click(screen.getByText('Import Configuration'));
  await user.click(screen.getByLabelText('Encoded configuration string'));
  await user.paste(await ConfigurationEncoder.encode(site));
  await user.click(screen.getByRole('button', { name: 'Preview Configuration' }));
  return { user, preview: await screen.findByRole('dialog', { name: 'Review Configuration' }) };
};

// My-Prompt-Manager-13zv: a configuration code gave its text back as HTML, "Tom &amp; Jerry &lt;3", which
// the preview showed, then the list once the site was imported
describe('SiteIntegrationSection - the text of a configuration code, as typed', () => {
  beforeEach(() => {
    chromeHoldsEverySite();
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  it('the preview shows the display name and the description as typed, and the list the name once imported', async () => {
    render(<SettingsWithItsSites />);
    const { user, preview } = await previewTheCodeOf({
      hostname: 'cartoons.example.com',
      displayName: 'Tom & Jerry <3',
      enabled: true,
      dateAdded: 1_760_000_000_000,
      positioning: { mode: 'custom', selector: '#composer', placement: 'after', description: 'Q&A <beta>' }
    });

    expect(within(preview).getByText('Tom & Jerry <3', { exact: true })).toBeInTheDocument();
    expect(within(preview).getByText('Q&A <beta>', { exact: true })).toBeInTheDocument();

    await user.click(within(preview).getByRole('button', { name: 'Import Configuration' }));

    expect(await screen.findByRole('switch', { name: 'Tom & Jerry <3' })).toBeInTheDocument();
    expect(screen.getByText('cartoons.example.com', { exact: true })).toBeInTheDocument();
  });
});

// My-Prompt-Manager-d24h: Import Configuration and Cancel were disabled while Chrome asked, and Chrome
// takes the keyboard from a disabled button: it fell to the page. They follow the Loading State, and a
// press meanwhile asks Chrome nothing more
describe('SiteIntegrationSection - Import Configuration while Chrome asks', () => {
  const wiki: CustomSite = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1_760_000_000_000 };

  beforeEach(() => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  it('pressed with Enter: busy, aria-disabled and never disabled, with the keyboard; a press, Enter or Escape confirms and closes nothing, so Chrome is asked once', async () => {
    const answer = holdThePermission();
    const onAddCustomSite = vi.fn(noopAsync);
    render(<SiteIntegrationSection {...defaultProps} onAddCustomSite={onAddCustomSite} />);
    const { user, preview } = await previewTheCodeOf(wiki);
    const confirm = within(preview).getByRole('button', { name: 'Import Configuration' });
    const cancel = within(preview).getByRole('button', { name: 'Cancel' });
    const close = within(preview).getByRole('button', { name: 'Close preview' });
    act(() => { confirm.focus(); });

    await user.keyboard('{Enter}');

    await waitFor(() => { expect(confirm).toHaveAccessibleName('Importing...'); });
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    expect(confirm).toBeEnabled();
    expect(confirm).toHaveFocus();
    for (const waiting of [cancel, close]) {
      expect(waiting).toHaveAttribute('aria-disabled', 'true');
      expect(waiting).toBeEnabled();
    }
    await user.keyboard('{Enter}');
    await user.click(confirm);
    await user.click(cancel);
    await user.click(close);
    act(() => { confirm.focus(); });
    await user.keyboard('{Escape}');
    expect(preview).toBeInTheDocument();
    expect(confirm).toHaveFocus();
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);

    // Refused: once the hold has passed, the reason in the preview, the idle button with the keyboard
    act(() => { answer(false); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Permission denied. Please allow access to the site and try again.');
    expect(confirm).toHaveAccessibleName('Import Configuration');
    expect(confirm).not.toHaveAttribute('aria-disabled');
    expect(confirm).toHaveAccessibleDescription('Permission denied. Please allow access to the site and try again.');
    expect(confirm).toHaveFocus();
    expect(cancel).not.toHaveAttribute('aria-disabled');
    expect(onAddCustomSite).not.toHaveBeenCalled();

    // The retry the preview was kept for: Chrome is asked again, and the site imported
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    await user.keyboard('{Enter}');
    await waitFor(() => { expect(onAddCustomSite).toHaveBeenCalledWith(expect.objectContaining({ hostname: 'wiki.example.com' }), { replace: false }); });
    expect(chrome.permissions.request).toHaveBeenCalledTimes(2);
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); });
  });
});

// My-Prompt-Manager-2vqm: the keyboard goes to Close as the preview opens, and back to Preview Configuration as
// it closes, so a held Enter opened and closed the preview at each repeat
describe('SiteIntegrationSection - an Enter held as the preview opens or closes', () => {
  const dialogs = () => {
    let shown = 0;
    let there = false;
    const observer = new MutationObserver(() => {
      const now = document.querySelector('[role="dialog"]') !== null;
      shown += now && !there ? 1 : 0;
      there = now;
    });
    observer.observe(document.body, { childList: true, subtree: true });
    onTestFinished(() => { observer.disconnect(); });
    return () => shown;
  };

  it('held on Preview Configuration: the preview opens once and stays; held on Cancel, it closes once and stays closed', async () => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
    render(<SiteIntegrationSection {...defaultProps} />);
    const { user, preview } = await previewTheCodeOf({ hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1 });
    await user.click(within(preview).getByRole('button', { name: 'Cancel' }));
    const open = screen.getByRole('button', { name: 'Preview Configuration' });
    expect(open).toHaveFocus();
    const opened = dialogs();
    // One keydown every 30 ms: the code is read, and the preview open, well before the last
    const held = userEvent.setup({ delay: 30 });

    await held.keyboard('{Enter>15/}');
    expect(screen.getByRole('button', { name: 'Close preview' })).toHaveFocus();
    expect(opened()).toBe(1);

    act(() => { within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }).focus(); });
    await held.keyboard('{Enter>15/}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview Configuration' })).toHaveFocus();
    expect(opened()).toBe(1);

    await held.keyboard('{Enter}');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

// My-Prompt-Manager-2vqm: a key held is one press, and Chrome is asked once for it
describe('SiteIntegrationSection - an Enter held on Import Configuration as Chrome refuses', () => {
  it('asks Chrome once; a fresh Enter asks again', async () => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
    (chrome.permissions.request as unknown as Mock).mockClear().mockResolvedValue(false);
    render(<SiteIntegrationSection {...defaultProps} />);
    const { user, preview } = await previewTheCodeOf({ hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1 });
    const button = within(preview).getByRole('button', { name: 'Import Configuration' });
    act(() => { button.focus(); });

    await user.keyboard('{Enter>}');
    expect(await within(preview).findByRole('alert')).toHaveTextContent('Permission denied.');
    act(() => { enterRepeatOn(button); });
    act(() => { enterRepeatOn(button); });
    await user.keyboard('{/Enter}');
    expect(button).toHaveAccessibleName('Import Configuration');
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);

    await user.keyboard('{Enter}');
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(2); });
  });
});

// My-Prompt-Manager-uml4: whether the site exists was read once, at Preview. A site of the same hostname saved
// since, by the other surface or by Add Site's grant, was replaced by "Import Configuration" with no warning
describe('SiteIntegrationSection - a site of the same hostname added once its code is previewed', () => {
  const wiki: CustomSite = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1_760_000_000_000 };
  const meanwhile: CustomSite = { ...wiki, displayName: 'Added meanwhile', dateAdded: 2 };

  beforeEach(() => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  it('the button becomes Replace & Import, with the warning that names the site added; removed since, it is Import Configuration again', async () => {
    const { rerender } = render(<SiteIntegrationSection {...defaultProps} />);
    const { preview } = await previewTheCodeOf(wiki);
    const button = within(preview).getByRole('button', { name: 'Import Configuration' });
    expect(within(preview).queryByText('Existing Configuration')).not.toBeInTheDocument();

    rerender(<SiteIntegrationSection {...defaultProps} customSites={[meanwhile]} />);

    expect(button).toHaveAccessibleName('Replace & Import');
    expect(within(preview).getByRole('alert')).toHaveTextContent('A custom site named Added meanwhile already exists for this hostname.');

    rerender(<SiteIntegrationSection {...defaultProps} customSites={[]} />);
    expect(button).toHaveAccessibleName('Import Configuration');
    expect(within(preview).queryByText('Existing Configuration')).not.toBeInTheDocument();
  });

  // The one check that counts is the save's own, made on what storage holds: Settings may not show the site yet
  it.each([
    ['shown by Settings before the grant', true],
    ['not shown by Settings yet', false]
  ])('added while Chrome asks for Import Configuration, %s: the grant replaces nothing and says so, the keyboard on Replace & Import, which then replaces it', async (_case, shownBefore) => {
    const answer = holdEachPermission();
    const showTheSite: { now?: () => void } = {};
    // As SettingsView's: what storage holds is shown as the add is refused
    const onAddCustomSite = vi.fn((_site: unknown, { replace }: { replace: boolean }) => {
      showTheSite.now?.();
      return replace ? Promise.resolve() : Promise.reject(new CustomSiteExistsError(wiki.hostname));
    });
    const { rerender } = render(<SiteIntegrationSection {...defaultProps} onAddCustomSite={onAddCustomSite} />);
    showTheSite.now = () => { rerender(<SiteIntegrationSection {...defaultProps} customSites={[meanwhile]} onAddCustomSite={onAddCustomSite} />); };
    const { user, preview } = await previewTheCodeOf(wiki);
    const button = within(preview).getByRole('button', { name: 'Import Configuration' });
    act(() => { button.focus(); });
    await user.keyboard('{Enter}');
    await waitFor(() => { expect(button).toHaveAccessibleName('Importing...'); });

    if (shownBefore) {
      showTheSite.now();
    }
    act(() => { answer(true); });

    await waitFor(() => { expect(button).toHaveAccessibleName('Replace & Import'); });
    expect(onAddCustomSite.mock.calls).toEqual([[expect.objectContaining({ hostname: 'wiki.example.com', displayName: 'Wiki' }), { replace: false }]]);
    expect(button).toHaveAccessibleDescription(CUSTOM_SITE_ADDED_MEANWHILE);
    expect(within(preview).getByText('Existing Configuration')).toBeInTheDocument();
    expect(button).toHaveFocus();

    await user.keyboard('{Enter}');
    act(() => { answer(true); });
    await waitFor(() => { expect(onAddCustomSite).toHaveBeenCalledTimes(2); });
    expect(onAddCustomSite).toHaveBeenLastCalledWith(expect.objectContaining({ hostname: 'wiki.example.com', displayName: 'Wiki' }), { replace: true });
    await waitFor(() => { expect(preview).not.toBeInTheDocument(); });
  });

  // Settings shows what storage holds as soon as it changes, before the save answers
  it.each([['works', false], ['fails', true]] as const)('the site the import saves shows before its save %s: never warned of as one added meanwhile', async (_, fails) => {
    holdEachPermission();
    let endSave = (): void => undefined;
    const onAddCustomSite = vi.fn(() => new Promise<void>((resolve, reject) => {
      endSave = () => { if (fails) { reject(new Error('storage')); } else { resolve(); } };
    }));
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    const { rerender } = render(<SiteIntegrationSection {...defaultProps} onAddCustomSite={onAddCustomSite} />);
    const { user, preview } = await previewTheCodeOf(wiki);
    await user.click(within(preview).getByRole('button', { name: 'Import Configuration' }));
    await waitFor(() => { expect(onAddCustomSite).toHaveBeenCalledTimes(1); });

    rerender(<SiteIntegrationSection {...defaultProps} customSites={[wiki]} onAddCustomSite={onAddCustomSite} />);

    expect(within(preview).queryByText('Existing Configuration')).not.toBeInTheDocument();
    expect(within(preview).queryByRole('alert')).not.toBeInTheDocument();
    act(() => { endSave(); });
    if (fails) {
      // What Settings shows is read again: with the site there after all, the next press replaces it
      expect(await within(preview).findByText('Failed to import configuration. Please try again.')).toBeInTheDocument();
      expect(within(preview).getByRole('button', { name: 'Replace & Import' })).toBeInTheDocument();
      expect(within(preview).getByText('Existing Configuration')).toBeInTheDocument();
    } else {
      await waitFor(() => { expect(preview).not.toBeInTheDocument(); });
    }
  });

  it('pressed as Replace & Import, the site renamed while Chrome asks: the grant replaces it, as the user was warned', async () => {
    const answer = holdEachPermission();
    const onAddCustomSite = vi.fn(noopAsync);
    const { rerender } = render(<SiteIntegrationSection {...defaultProps} customSites={[wiki]} onAddCustomSite={onAddCustomSite} />);
    const { user, preview } = await previewTheCodeOf(wiki);
    await user.click(within(preview).getByRole('button', { name: 'Replace & Import' }));

    rerender(<SiteIntegrationSection {...defaultProps} customSites={[meanwhile]} onAddCustomSite={onAddCustomSite} />);
    act(() => { answer(true); });

    await waitFor(() => { expect(onAddCustomSite).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'Wiki' }), { replace: true }); });
  });
});

// My-Prompt-Manager-sd84: an import that worked closed the import drawer and its preview, and the keyboard
// the preview had fell to the document: Preview Configuration, which opened the preview and would take it
// back, went with the drawer. It goes to the switch of the site imported, as Add Site's form gives it to
// the switch of the site added (My-Prompt-Manager-hwzy)
describe('SiteIntegrationSection - the keyboard once a configuration is imported', () => {
  const wiki: CustomSite = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1_760_000_000_000 };
  // The site a code of wiki.example.com replaces: another name, and off
  const oldWiki: CustomSite = { ...wiki, displayName: 'Old wiki', enabled: false, dateAdded: 1 };
  const bravo: CustomSite = { hostname: 'bravo.example.com', displayName: 'Bravo', enabled: true, dateAdded: 2 };

  beforeEach(() => {
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  for (const [confirm, initial] of [['Import Configuration', [bravo]], ['Replace & Import', [oldWiki, bravo]]] as const) {
    it(`${confirm} pressed with Enter: the drawer and the preview close once the site is saved, and the switch of the site imported takes the keyboard in the commit that closes them, never the document`, async () => {
      const keyboard = keyboardAtCommits();
      render(keyboard.wrap(<SettingsWithItsSites initial={[...initial]} />));
      const { user, preview } = await previewTheCodeOf(wiki);
      const button = within(preview).getByRole('button', { name: confirm });
      act(() => { button.focus(); });
      keyboard.start();

      await user.keyboard('{Enter}');

      await waitFor(() => { expect(preview).not.toBeInTheDocument(); });
      expect(screen.queryByLabelText('Encoded configuration string')).not.toBeInTheDocument();
      const imported = screen.getByRole('switch', { name: 'Wiki' });
      expect(imported).toHaveAttribute('aria-checked', 'true');
      expect(imported).toHaveFocus();
      expect(screen.queryByRole('switch', { name: 'Old wiki' })).not.toBeInTheDocument();
      expect(keyboard.commits()).toBeGreaterThan(0);
      expect(keyboard.onDocument()).toEqual([]);
    });
  }

  // A press on the backdrop while the import runs closes nothing, and leaves the keyboard on no element
  it('the keyboard on no element as the import ends, after a press on the backdrop while it ran: the switch of the site imported takes it', async () => {
    const answer = holdThePermission();
    render(<SettingsWithItsSites />);
    const { user, preview } = await previewTheCodeOf(wiki);
    act(() => { within(preview).getByRole('button', { name: 'Import Configuration' }).focus(); });
    await user.keyboard('{Enter}');
    await within(preview).findByRole('button', { name: 'Importing...' });
    const backdrop = preview.querySelector('[aria-hidden="true"]');
    expect(backdrop).not.toBeNull();
    if (backdrop) {
      await user.click(backdrop);
    }
    expect(preview).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);

    await act(async () => { answer(true); await Promise.resolve(); });

    await waitFor(() => { expect(preview).not.toBeInTheDocument(); });
    expect(screen.getByRole('switch', { name: 'Wiki' })).toHaveFocus();
  });

  it('the site imported is the one of the current tab: Add a custom site turns off, and the switch of the site imported takes the keyboard', async () => {
    (chrome.tabs.query as unknown as Mock).mockImplementation(async (query: chrome.tabs.QueryInfo) =>
      (query.active ? [{ id: 1, url: 'https://wiki.example.com/home', title: 'Wiki' }] : []));
    render(<SettingsWithItsSites />);
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    const { user, preview } = await previewTheCodeOf(wiki);
    act(() => { within(preview).getByRole('button', { name: 'Import Configuration' }).focus(); });

    await user.keyboard('{Enter}');

    await waitFor(() => { expect(getAddButton()).toBeDisabled(); });
    expect(preview).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Wiki' })).toHaveFocus();
  });

  // An Enter held on the import would press the switch with its repeats once it has the keyboard, and
  // save the site off, as on Add Site (pull request #815, review)
  it('Enter held on Import Configuration: its repeats that reach the switch of the site imported press nothing, the site stays on and the switch keeps the keyboard; a fresh Enter goes through', async () => {
    render(<SettingsWithItsSites />);
    const { user, preview } = await previewTheCodeOf(wiki);
    act(() => { within(preview).getByRole('button', { name: 'Import Configuration' }).focus(); });

    await user.keyboard('{Enter>}');
    const imported = await screen.findByRole('switch', { name: 'Wiki' });
    await waitFor(() => { expect(imported).toHaveFocus(); });

    // The key's auto-repeat, on the switch now, then the key let go. happy-dom makes no click of a
    // dispatched keydown, so the unit proof is defaultPrevented; the e2e test presses it in Chrome
    const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    act(() => { imported.dispatchEvent(repeat); });
    expect(repeat.defaultPrevented).toBe(true);
    await user.keyboard('{/Enter}');

    expect(imported).toHaveAttribute('aria-checked', 'true');
    expect(imported).toHaveFocus();

    await user.keyboard('{Enter}');
    await waitFor(() => { expect(screen.getByRole('switch', { name: 'Wiki' })).toHaveAttribute('aria-checked', 'false'); });
  });

  // A button presses on Space's keyup when a keydown of it, a repeat too, found it and was not prevented:
  // a Space pressed on the busy "Importing..." and held as the preview goes would arm the switch, and the
  // key let go would save the site off, as on a custom site's row while its removal saves (2pfa)
  it('Space pressed on the busy Importing... and still held as the preview goes: its repeats arm nothing on the switch of the site imported', async () => {
    const answer = holdThePermission();
    render(<SettingsWithItsSites />);
    const { user, preview } = await previewTheCodeOf(wiki);
    const button = within(preview).getByRole('button', { name: 'Import Configuration' });
    act(() => { button.focus(); });
    await user.keyboard('{Enter}');
    await waitFor(() => { expect(button).toHaveAccessibleName('Importing...'); });
    act(() => { button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })); });

    await act(async () => { answer(true); await Promise.resolve(); });

    const imported = await screen.findByRole('switch', { name: 'Wiki' });
    await waitFor(() => { expect(imported).toHaveFocus(); });
    const repeat = new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true, cancelable: true });
    act(() => { imported.dispatchEvent(repeat); });
    act(() => { imported.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true })); });
    expect(repeat.defaultPrevented).toBe(true);
    expect(imported).toHaveAttribute('aria-checked', 'true');
  });
});

// My-Prompt-Manager-d24h, its notes: while Add Site waits for Chrome, an export the clipboard refuses
// swaps the form for the import drawer, with the code. Its preview's Replace & Import asked Chrome a
// second time while the first request was open; and Chrome's grant of Add Site's site closed the drawer
// and the preview, and cleared the code the user was copying by hand
describe('SiteIntegrationSection - the import drawer an export opens while Add Site waits for Chrome', () => {
  const notion: CustomSite = { hostname: 'notion.so', displayName: 'Notion', enabled: true, dateAdded: 1_760_000_000_000 };

  beforeEach(() => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  /** Add Site pressed and waiting for Chrome, then Notion exported with the clipboard refused, and its code previewed */
  const previewAnExportWhileAddSiteWaits = async (overrides: Partial<typeof defaultProps> = {}) => {
    const answer = holdEachPermission();
    render(<SettingsWithItsSites initial={[notion]} overrides={overrides} />);
    const { user } = await addASiteWithEnter('chat.example.com', 'Chat');
    await screen.findByRole('button', { name: 'Adding Site...' });

    // After setup, which puts its own clipboard on navigator
    const writeText = vi.spyOn(navigator.clipboard, 'writeText')
      .mockRejectedValueOnce(new DOMException('Write permission denied.', 'NotAllowedError'));
    await user.click(screen.getByRole('button', { name: 'More actions for Notion' }));
    await user.click(screen.getByRole('menuitem', { name: 'Export configuration' }));
    const code = await screen.findByLabelText('Encoded configuration string');
    writeText.mockRestore();
    const exported = await ConfigurationEncoder.encode(notion);
    expect(code).toHaveValue(exported);
    await user.click(screen.getByRole('button', { name: 'Preview Configuration' }));
    const preview = await screen.findByRole('dialog', { name: 'Review Configuration' });
    const replace = within(preview).getByRole('button', { name: 'Replace & Import' });
    return { user, answer, code, exported, preview, replace };
  };

  it('Replace & Import waits with Add Site: aria-disabled with no spinner, and a press or Enter asks Chrome nothing', async () => {
    const { user, replace } = await previewAnExportWhileAddSiteWaits();

    expect(replace).toHaveAttribute('aria-disabled', 'true');
    expect(replace).toBeEnabled();
    expect(replace.querySelector('.animate-spin')).toBeNull();
    await user.click(replace);
    act(() => { replace.focus(); });
    await user.keyboard('{Enter}');

    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(replace).toHaveFocus();
    // Add Site, busy, is gone with its form: the preview says what the press waits for (My-Prompt-Manager-2vqm)
    expect(replace).toHaveAccessibleDescription('Chrome is asking for another permission. Answer it first.');
  });

  it('Add Site\'s grant saves its site and leaves the drawer, its code and the preview; Replace & Import is then free, and asks Chrome for its own site', async () => {
    const { user, answer, code, exported, preview, replace } = await previewAnExportWhileAddSiteWaits();
    act(() => { replace.focus(); });

    act(() => { answer(true); });

    expect(await screen.findByRole('switch', { name: 'Chat' })).toBeInTheDocument();
    expect(preview).toBeInTheDocument();
    expect(code).toBeInTheDocument();
    expect(code).toHaveValue(exported);
    await waitFor(() => { expect(replace).not.toHaveAttribute('aria-disabled'); });
    expect(replace).toHaveFocus();

    await user.keyboard('{Enter}');
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(2); });
    expect(chrome.permissions.request).toHaveBeenLastCalledWith({ origins: ['https://notion.so/*', 'http://notion.so/*'] });
    act(() => { answer(false); });
    expect(await within(preview).findByRole('alert')).toHaveTextContent('Permission denied. Please allow access to the site and try again.');
  });

  // My-Prompt-Manager-2vqm: the form says a failed save beside Add Site, alone. Gone, it can say nothing
  it.each([
    ['storage refuses it', new Error('QUOTA_BYTES quota exceeded'), "Couldn't save the setting", undefined],
    ['the other surface added one of its hostname', new CustomSiteExistsError('chat.example.com'), 'Site already added', 'chat.example.com']
  ])('Add Site\'s site cannot be saved, %s, its form gone: a Notification says so, once, and the preview says nothing', async (_case, reason, message, sub) => {
    const onShowToast = vi.fn();
    const { answer, preview, replace } = await previewAnExportWhileAddSiteWaits({
      onAddCustomSite: () => Promise.reject(reason),
      onShowToast
    });
    onShowToast.mockClear();

    act(() => { answer(true); });

    await waitFor(() => { expect(replace).not.toHaveAttribute('aria-disabled'); });
    expect(onShowToast.mock.calls).toEqual([[message, 'error', { sub }]]);
    expect(within(preview).queryByRole('alert')).not.toBeInTheDocument();
  });

  // Copilot 5027372205 on PR #936: with the site's permission already granted, Chrome answers with no prompt,
  // and the save can fail within a few ms of the press. The form then holds its reason until 300 ms: Settings
  // left in that time, neither the form nor a Notification said anything
  it.each([
    ['storage refuses it', new Error('QUOTA_BYTES quota exceeded'), "Couldn't save the setting", undefined],
    ['the other surface added one of its hostname', new CustomSiteExistsError('chat.example.com'), 'Site already added', 'chat.example.com']
  ])('Add Site\'s site cannot be saved, %s, and Settings is left before the form shows why: a Notification says so, once', async (_case, reason, message, sub) => {
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    const onShowToast = vi.fn();
    const onAddCustomSite = vi.fn(() => Promise.reject(reason));
    const { unmount } = render(<SiteIntegrationSection {...defaultProps} onAddCustomSite={onAddCustomSite} onShowToast={onShowToast} />);
    const user = userEvent.setup();
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    await user.click(getAddButton());
    await user.click(screen.getByText('Manual Configuration'));
    fireEvent.change(screen.getByLabelText('Website URL *'), { target: { value: 'chat.example.com' } });
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    fireEvent.click(screen.getByRole('button', { name: 'Add Site' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });
    expect(onAddCustomSite).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onShowToast).not.toHaveBeenCalled();

    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(onShowToast.mock.calls).toEqual([[message, 'error', { sub }]]);
  });
});

/**
 * Each removal of a custom site waits until the test answers it, the oldest first: saved, the row goes;
 * not saved, it stays
 */
const holdEachRemoval = () => {
  const answers: ((saved: boolean) => void)[] = [];
  const removal = (): Promise<boolean> => new Promise<boolean>((resolve) => { answers.push(resolve); });
  const answer = async (saved: boolean) => {
    await act(async () => {
      answers.shift()?.(saved);
      await Promise.resolve();
    });
  };
  return { removal, answer };
};

/** Settings as SettingsView holds them for a Remove: the row goes once the removal is saved, and stays when it fails */
const SettingsRemovingSites = ({ initial, removal }: { initial: CustomSite[]; removal: () => Promise<boolean> }) => {
  const [sites, setSites] = useState<CustomSite[]>(initial);
  return (
    <SiteIntegrationSection
      {...defaultProps}
      customSites={sites}
      onRemoveCustomSite={async (hostname) => {
        if (await removal()) {
          setSites((previous) => previous.filter((site) => site.hostname !== hostname));
        }
      }}
    />
  );
};

const customSite = (displayName: string, dateAdded: number): CustomSite => ({
  hostname: `${displayName.toLowerCase()}.example.com`,
  displayName,
  enabled: true,
  dateAdded
});
const ALPHA = customSite('Alpha', 1);
const BRAVO = customSite('Bravo', 2);
const CHARLIE = customSite('Charlie', 3);

const moreActionsFor = (name: string) => screen.getByRole('button', { name: `More actions for ${name}` });

/**
 * Opens the site's menu with Enter on its ⋯ button, puts the keyboard on Remove, then presses Enter, or
 * `press`: '{Enter>}' holds Enter down, '{ >}' Space
 */
const removeWithKey = async (name: string, beforePress: () => void = () => undefined, press = '{Enter}') => {
  const user = userEvent.setup();
  act(() => { moreActionsFor(name).focus(); });
  await user.keyboard('{Enter}');
  await screen.findByRole('menu', { name: `${name} actions` });
  await user.keyboard('{End}');
  expect(screen.getByRole('menuitem', { name: 'Remove' })).toHaveFocus();
  beforePress();
  await user.keyboard(press);
  return user;
};

/** A repeat of `key` as the browser sends one, on the control with the keyboard; then the key let go */
const repeatThenLetGo = (key: 'Enter' | ' '): KeyboardEvent => {
  const repeat = new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true });
  act(() => { document.activeElement?.dispatchEvent(repeat); });
  act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true })); });
  return repeat;
};

// My-Prompt-Manager-2pfa: Remove closed the menu and the keyboard Remove had fell to the document, before
// the row went. The ⋯ button keeps it while the removal saves; once the row goes, the row that takes its
// place has it, as the Categories list gives it to the next Category's row once one is deleted
describe('SiteIntegrationSection - the keyboard once a custom site is removed from its menu', () => {
  beforeEach(() => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  it('a site with one after it: its ⋯ button keeps the keyboard while the removal saves, then More actions for Charlie, the ⋯ button of the site after it, takes it as the row goes, never the document', async () => {
    const { removal, answer } = holdEachRemoval();
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SettingsRemovingSites initial={[ALPHA, BRAVO, CHARLIE]} removal={removal} />));

    await removeWithKey('Bravo', keyboard.start);
    expect(moreActionsFor('Bravo')).toHaveFocus();

    await answer(true);

    expect(screen.queryByRole('switch', { name: 'Bravo' })).not.toBeInTheDocument();
    expect(moreActionsFor('Charlie')).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('the last site of the list: More actions for Bravo, the ⋯ button of the site before it, takes the keyboard as the row goes', async () => {
    const { removal, answer } = holdEachRemoval();
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SettingsRemovingSites initial={[ALPHA, BRAVO, CHARLIE]} removal={removal} />));

    await removeWithKey('Charlie', keyboard.start);
    await answer(true);

    expect(screen.queryByRole('switch', { name: 'Charlie' })).not.toBeInTheDocument();
    expect(moreActionsFor('Bravo')).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('the only custom site: Add a custom site takes the keyboard as the row goes', async () => {
    const { removal, answer } = holdEachRemoval();
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SettingsRemovingSites initial={[ALPHA]} removal={removal} />));
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });

    await removeWithKey('Alpha', keyboard.start);
    await answer(true);

    expect(screen.queryByRole('switch', { name: 'Alpha' })).not.toBeInTheDocument();
    expect(getAddButton()).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('Enter held on Remove of the only custom site: its repeats press nothing on Add a custom site once it has the keyboard; a fresh Enter goes through', async () => {
    const { removal, answer } = holdEachRemoval();
    render(<SettingsRemovingSites initial={[ALPHA]} removal={removal} />);
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });

    const user = await removeWithKey('Alpha', undefined, '{Enter>}');
    await answer(true);
    expect(getAddButton()).toHaveFocus();

    // The key's auto-repeat, on Add a custom site now, then the key let go. happy-dom makes no click of a
    // dispatched keydown, so the unit proof is defaultPrevented; the e2e test presses it in Chrome
    const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    act(() => { getAddButton().dispatchEvent(repeat); });
    expect(repeat.defaultPrevented).toBe(true);
    await user.keyboard('{/Enter}');
    expect(screen.queryByText('Choose a method to continue')).not.toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(screen.getByText('Choose a method to continue')).toBeInTheDocument();
  });

  // A button presses on Space's keyup when a keydown of it, a repeat too, found it and was not prevented
  it('Space held on Remove of the only custom site: its repeats arm nothing on Add a custom site once it has the keyboard, so the key let go opens nothing; a fresh Space goes through', async () => {
    const { removal, answer } = holdEachRemoval();
    render(<SettingsRemovingSites initial={[ALPHA]} removal={removal} />);
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });

    const user = await removeWithKey('Alpha', undefined, '{ >}');
    await answer(true);
    expect(getAddButton()).toHaveFocus();

    // The key's auto-repeat, on Add a custom site now, then the key let go. happy-dom arms no button with
    // a dispatched keydown, so the unit proof is defaultPrevented; the e2e test lets the key go in Chrome
    const repeat = new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true, cancelable: true });
    act(() => { getAddButton().dispatchEvent(repeat); });
    expect(repeat.defaultPrevented).toBe(true);
    await user.keyboard('{/ }');
    expect(screen.queryByText('Choose a method to continue')).not.toBeInTheDocument();

    await user.keyboard(' ');
    expect(screen.getByText('Choose a method to continue')).toBeInTheDocument();
  });

  it('Space held on Remove of the only custom site, Add a custom site off: its repeats arm nothing on the Claude.ai switch that takes the keyboard, so the key let go toggles nothing', async () => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([{ id: 1, url: 'https://claude.ai/new', title: 'Claude' }] as chrome.tabs.Tab[]);
    const onSiteToggle = vi.mocked(defaultProps.onSiteToggle);
    onSiteToggle.mockClear();
    const { removal, answer } = holdEachRemoval();
    render(<SettingsRemovingSites initial={[ALPHA]} removal={removal} />);
    await waitFor(() => { expect(getAddButton()).toBeDisabled(); });

    const user = await removeWithKey('Alpha', undefined, '{ >}');
    await answer(true);
    const claude = screen.getByRole('switch', { name: 'Claude.ai' });
    expect(claude).toHaveFocus();

    const repeat = new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true, cancelable: true });
    act(() => { claude.dispatchEvent(repeat); });
    expect(repeat.defaultPrevented).toBe(true);
    await user.keyboard('{/ }');

    expect(onSiteToggle).not.toHaveBeenCalled();
    expect(claude).toHaveFocus();
  });

  // One user, one surface: Remove pressed and let go, a key pressed on the row's controls while the removal
  // saves, still held as the row goes. The key reached no item of the menu, so the menu's guard is not on
  // (pull request #866, review)
  it('Space pressed on the row\'s switch while its removal saves, still held as the row goes: its repeats arm nothing on Add a custom site', async () => {
    const { removal, answer } = holdEachRemoval();
    render(<SettingsRemovingSites initial={[ALPHA]} removal={removal} />);
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });

    const user = await removeWithKey('Alpha');
    expect(moreActionsFor('Alpha')).toHaveFocus();
    await user.tab();
    const alphaSwitch = screen.getByRole('switch', { name: 'Alpha' });
    expect(alphaSwitch).toHaveFocus();
    act(() => { alphaSwitch.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })); });
    await answer(true);

    expect(getAddButton()).toHaveFocus();
    expect(repeatThenLetGo(' ').defaultPrevented).toBe(true);
    expect(screen.queryByText('Choose a method to continue')).not.toBeInTheDocument();
  });

  it('Enter pressed on the ⋯ button while its removal saves, which opens the menu, still held as the row goes with it: its repeats press nothing on Add a custom site', async () => {
    const { removal, answer } = holdEachRemoval();
    render(<SettingsRemovingSites initial={[ALPHA]} removal={removal} />);
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });

    const user = await removeWithKey('Alpha');
    expect(moreActionsFor('Alpha')).toHaveFocus();
    await user.keyboard('{Enter>}');
    expect(await screen.findByRole('menuitem', { name: 'Export configuration' })).toHaveFocus();
    await answer(true);

    expect(screen.queryByRole('menu', { name: 'Alpha actions' })).not.toBeInTheDocument();
    expect(getAddButton()).toHaveFocus();
    expect(repeatThenLetGo('Enter').defaultPrevented).toBe(true);
  });

  // The ⋯ button of the site after it, where the keyboard lands while a site is left, ignores repeats of
  // its own: Add a custom site, the landing once none is left, does not
  it('the only row, removed by the other surface while a Space is held on its switch: its repeats arm nothing on Add a custom site', async () => {
    const { rerender } = render(<SiteIntegrationSection {...defaultProps} customSites={[ALPHA]} />);
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    const alphaSwitch = screen.getByRole('switch', { name: 'Alpha' });
    act(() => { alphaSwitch.focus(); });
    act(() => { alphaSwitch.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })); });

    rerender(<SiteIntegrationSection {...defaultProps} customSites={[]} />);

    expect(getAddButton()).toHaveFocus();
    expect(repeatThenLetGo(' ').defaultPrevented).toBe(true);
  });

  // Add a custom site is off while the current tab's site is integrated; the tab's own custom site
  // removed, it is on again in the commit that removes the row, so the row's keyboard lands there
  it('the only custom site is the current tab\'s own: Add a custom site turns on as its row goes, and takes the keyboard, never the document', async () => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([{ id: 1, url: `https://${ALPHA.hostname}/wiki`, title: 'Alpha' }] as chrome.tabs.Tab[]);
    const { removal, answer } = holdEachRemoval();
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SettingsRemovingSites initial={[ALPHA]} removal={removal} />));
    await waitFor(() => { expect(getAddButton()).toBeDisabled(); });

    await removeWithKey('Alpha', keyboard.start);
    await answer(true);

    expect(screen.queryByRole('switch', { name: 'Alpha' })).not.toBeInTheDocument();
    expect(getAddButton()).toBeEnabled();
    expect(getAddButton()).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('the only custom site, Add a custom site off as the current tab\'s site is a Platform: the switch of the AI site above, Claude.ai, takes the keyboard', async () => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([{ id: 1, url: 'https://claude.ai/new', title: 'Claude' }] as chrome.tabs.Tab[]);
    const { removal, answer } = holdEachRemoval();
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SettingsRemovingSites initial={[ALPHA]} removal={removal} />));
    await waitFor(() => { expect(getAddButton()).toBeDisabled(); });

    await removeWithKey('Alpha', keyboard.start);
    await answer(true);

    expect(screen.queryByRole('switch', { name: 'Alpha' })).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Claude.ai' })).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('a removal that fails: the row stays, and its ⋯ button keeps the keyboard', async () => {
    const { removal, answer } = holdEachRemoval();
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SettingsRemovingSites initial={[ALPHA, BRAVO]} removal={removal} />));

    await removeWithKey('Alpha', keyboard.start);
    await answer(false);

    expect(screen.getByRole('switch', { name: 'Alpha' })).toBeInTheDocument();
    expect(moreActionsFor('Alpha')).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('Remove clicked: the ⋯ button has the keyboard while the removal saves, then More actions for Bravo, the site after it', async () => {
    const { removal, answer } = holdEachRemoval();
    render(<SettingsRemovingSites initial={[ALPHA, BRAVO]} removal={removal} />);
    const user = userEvent.setup();

    await user.click(moreActionsFor('Alpha'));
    await user.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(moreActionsFor('Alpha')).toHaveFocus();
    await answer(true);

    expect(moreActionsFor('Bravo')).toHaveFocus();
  });

  it('a row removed while the keyboard is on a control outside it: the keyboard stays there', () => {
    const { rerender } = render(<SiteIntegrationSection {...defaultProps} customSites={[ALPHA, BRAVO]} />);
    const alpha = screen.getByRole('switch', { name: 'Alpha' });
    act(() => { alpha.focus(); });

    // Removed from the other surface
    rerender(<SiteIntegrationSection {...defaultProps} customSites={[ALPHA]} />);

    expect(screen.queryByRole('switch', { name: 'Bravo' })).not.toBeInTheDocument();
    expect(alpha).toHaveFocus();
  });

  it('a row removed from the other surface while its switch has the keyboard: More actions for Bravo, the ⋯ button of the site after it, takes it', () => {
    const keyboard = keyboardAtCommits();
    const { rerender } = render(keyboard.wrap(<SiteIntegrationSection {...defaultProps} customSites={[ALPHA, BRAVO]} />));
    act(() => { screen.getByRole('switch', { name: 'Alpha' }).focus(); });
    keyboard.start();

    rerender(keyboard.wrap(<SiteIntegrationSection {...defaultProps} customSites={[BRAVO]} />));

    expect(moreActionsFor('Bravo')).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('a row removed from the other surface while its menu is open with the keyboard on an item: the menu goes with it, and More actions for Bravo takes the keyboard', async () => {
    const keyboard = keyboardAtCommits();
    const { rerender } = render(keyboard.wrap(<SiteIntegrationSection {...defaultProps} customSites={[ALPHA, BRAVO]} />));
    const user = userEvent.setup();
    act(() => { moreActionsFor('Alpha').focus(); });
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menuitem', { name: 'Export configuration' })).toHaveFocus();
    keyboard.start();

    rerender(keyboard.wrap(<SiteIntegrationSection {...defaultProps} customSites={[BRAVO]} />));

    expect(screen.queryByRole('menu', { name: 'Alpha actions' })).not.toBeInTheDocument();
    expect(moreActionsFor('Bravo')).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
  });
});

// My-Prompt-Manager-nzbl: the form's Cancel, the method chooser's and the import drawer's closed the way
// to add a site, and the keyboard the closing control had fell to the page. 'Add a custom site', which
// opened it, takes it back, as a closed dialog gives it back to what opened it
describe('SiteIntegrationSection - the keyboard once the way to add a site is closed by the user', () => {
  beforeEach(() => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  /** Opens the way to add a site with 'Add a custom site', then the method named, if any */
  const openTheWay = async (method?: 'Manual Configuration' | 'Import Configuration') => {
    const user = userEvent.setup();
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    await user.click(getAddButton());
    if (method) {
      await user.click(screen.getByText(method));
    }
    return user;
  };

  it.each([
    ['the form\'s Cancel', 'Manual Configuration'],
    ['the method chooser\'s Cancel', undefined],
    ['the import drawer\'s Cancel', 'Import Configuration']
  ] as const)('%s pressed with Enter: Add a custom site takes the keyboard in the commit that closes the way, never the document', async (_case, method) => {
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SiteIntegrationSection {...defaultProps} />));
    const user = await openTheWay(method);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    act(() => { cancel.focus(); });
    keyboard.start();

    await user.keyboard('{Enter}');

    expect(cancel).not.toBeInTheDocument();
    expect(getAddButton()).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('the import drawer\'s Clear, which closes it too: Add a custom site takes the keyboard, never the document', async () => {
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SiteIntegrationSection {...defaultProps} />));
    const user = await openTheWay('Import Configuration');
    await user.type(screen.getByLabelText('Encoded configuration string'), 'not-a-code');
    const clear = screen.getByRole('button', { name: 'Clear' });
    act(() => { clear.focus(); });
    keyboard.start();

    await user.keyboard('{Enter}');

    expect(clear).not.toBeInTheDocument();
    expect(getAddButton()).toHaveFocus();
    expect(keyboard.onDocument()).toEqual([]);
  });

  it('Cancel clicked: Add a custom site takes the keyboard Cancel had', async () => {
    render(<SiteIntegrationSection {...defaultProps} />);
    const user = await openTheWay('Manual Configuration');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('button', { name: 'Add Site' })).not.toBeInTheDocument();
    expect(getAddButton()).toHaveFocus();
  });

  // An Enter held on Cancel goes on repeating once Add a custom site has the keyboard: its repeats would
  // open the way again
  it('Enter held on Cancel: its repeats press nothing on Add a custom site, which opens nothing; a fresh Enter opens the method chooser', async () => {
    render(<SiteIntegrationSection {...defaultProps} />);
    const user = await openTheWay('Manual Configuration');
    act(() => { screen.getByRole('button', { name: 'Cancel' }).focus(); });

    await user.keyboard('{Enter>}');
    const row = getAddButton();
    await waitFor(() => { expect(row).toHaveFocus(); });
    // happy-dom makes no click of a dispatched keydown: the unit proof is defaultPrevented
    const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    act(() => { row.dispatchEvent(repeat); });
    expect(repeat.defaultPrevented).toBe(true);
    await user.keyboard('{/Enter}');
    expect(screen.queryByText('Choose a method to continue')).not.toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(screen.getByText('Choose a method to continue')).toBeInTheDocument();
  });
});

// My-Prompt-Manager-nzbl: a tile of the method chooser took the chooser away with the keyboard on it,
// and the keyboard fell to the document. It goes on to the first field of what the tile opens
describe('SiteIntegrationSection - the keyboard as a method is chosen', () => {
  beforeEach(() => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
  });

  /** Opens the method chooser with 'Add a custom site', and gives the keyboard to the tile of `method` */
  const toTheTile = async (method: 'Manual Configuration' | 'Import Configuration') => {
    const user = userEvent.setup();
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    await user.click(getAddButton());
    const tile = screen.getByRole('button', { name: new RegExp(method) });
    act(() => { tile.focus(); });
    return { user, tile };
  };

  it.each([
    ['Manual Configuration', 'Website URL *'],
    ['Import Configuration', 'Encoded configuration string']
  ] as const)('%s pressed with Enter: its first field, %s, takes the keyboard in the commit that shows it, never the document', async (method, field) => {
    const keyboard = keyboardAtCommits();
    render(keyboard.wrap(<SiteIntegrationSection {...defaultProps} />));
    const { user, tile } = await toTheTile(method);
    keyboard.start();

    await user.keyboard('{Enter}');

    expect(tile).not.toBeInTheDocument();
    expect(screen.getByLabelText(field)).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
  });

  it.each([
    ['Manual Configuration', 'Website URL *'],
    ['Import Configuration', 'Encoded configuration string']
  ] as const)('%s pressed with Space, or clicked: %s takes the keyboard', async (method, field) => {
    render(<SiteIntegrationSection {...defaultProps} />);
    const { user } = await toTheTile(method);

    await user.keyboard(' ');

    expect(screen.getByLabelText(field)).toHaveFocus();

    // Closed, then chosen again with the pointer, which gives the tile the keyboard first
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(getAddButton());
    await user.click(screen.getByRole('button', { name: new RegExp(method) }));
    expect(screen.getByLabelText(field)).toHaveFocus();
  });

  // The Enter that pressed the tile goes on repeating once the field has the keyboard: in the code field,
  // a textarea, each repeat would type a new line
  it.each([
    ['Manual Configuration', 'Website URL *'],
    ['Import Configuration', 'Encoded configuration string']
  ] as const)('Enter held on %s: its repeats type nothing in %s', async (method, field) => {
    render(<SiteIntegrationSection {...defaultProps} />);
    const { user } = await toTheTile(method);

    await user.keyboard('{Enter>}');
    const landing = screen.getByLabelText(field);
    await waitFor(() => { expect(landing).toHaveFocus(); });
    const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    act(() => { landing.dispatchEvent(repeat); });
    expect(repeat.defaultPrevented).toBe(true);
    await user.keyboard('{/Enter}');
  });

  it('a tile pressed while the keyboard is elsewhere moves nothing', async () => {
    render(<SiteIntegrationSection {...defaultProps} customSites={[{ hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 0 }]} />);
    const { tile } = await toTheTile('Manual Configuration');
    const elsewhere = screen.getByRole('switch', { name: 'Wiki' });
    act(() => { elsewhere.focus(); });

    fireEvent.click(tile);

    expect(screen.getByLabelText('Website URL *')).toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
  });
});

/**
 * Settings whose Custom sites' switches save at once: a site turned on is saved as on, as SettingsView
 * resolves it, so its switch then asks Chrome for its open tabs' origins
 */
const SettingsWithSwitches = ({ initial, siteConfigs = baseSiteConfigs }: { initial: CustomSite[]; siteConfigs?: typeof baseSiteConfigs }) => {
  const [sites, setSites] = useState<CustomSite[]>(initial);
  return (
    <SiteIntegrationSection
      {...defaultProps}
      siteConfigs={siteConfigs}
      interfaceMode="sidepanel"
      customSites={sites}
      onCustomSiteToggle={async (hostname, enabled) => {
        await Promise.resolve();
        setSites((previous) => previous.map((site) => (site.hostname === hostname ? { ...site, enabled } : site)));
        return enabled;
      }}
    />
  );
};

// My-Prompt-Manager-nzbl: these controls ask Chrome for a site's permission (Add Site, Pick Element's
// start, Import Configuration or Replace & Import, a Custom site's switch turned on, and since
// My-Prompt-Manager-1c88 the switch of a host to grant turned on), and each of the first four waited
// only for its own request or Add Site's, so a second request started while the first was pending:
// Settings left and opened again, Add Site pressed while Pick Element's start or a switch waited, Pick
// Element pressed while a switch waited, a switch turned on while Add Site or Pick Element's start waited
describe('SiteIntegrationSection - one request to Chrome at a time', () => {
  /** Off, open in a tab over http whose origin Chrome has not granted: turned on, its switch asks Chrome */
  const ollama: CustomSite = { hostname: 'ollama.lan', displayName: 'Ollama', enabled: false, dateAdded: 1 };
  /** On: its switch turns it off, which asks Chrome nothing */
  const wiki: CustomSite = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 2 };

  beforeEach(() => {
    // The active tab, chat.example.com, is the page Pick Element picks on and the address the form fills in
    (chrome.tabs.query as unknown as Mock).mockImplementation((query: chrome.tabs.QueryInfo) => Promise.resolve(
      query.active
        ? [{ id: 1, url: 'https://chat.example.com/', title: 'Chat' }]
        : query.url === '*://ollama.lan/*' ? [{ id: 10, url: 'http://ollama.lan/chat' }] : []
    ));
    (chrome.permissions.contains as unknown as Mock).mockResolvedValue(false);
    (chrome.runtime.sendMessage as unknown as Mock).mockResolvedValue({ success: true, tabId: 1 });
  });

  /** Opens the form with 'Add a custom site' and Manual Configuration, the current tab's address filled in */
  const openTheForm = async () => {
    const user = userEvent.setup();
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    await user.click(getAddButton());
    await user.click(screen.getByText('Manual Configuration'));
    await waitFor(() => { expect(screen.getByLabelText('Website URL *')).toHaveValue('https://chat.example.com/'); });
    return user;
  };

  /** A control that waits for another's request: aria-disabled and never disabled, the busy cursor, no spinner */
  const expectWaiting = (control: HTMLElement) => {
    expect(control).toHaveAttribute('aria-disabled', 'true');
    expect(control).toBeEnabled();
    // The busy cursor, set while it waits or by its aria-disabled (the switch's)
    expect(control.className).toMatch(/(^|\s)(aria-disabled:)?cursor-wait(\s|$)/);
    expect(control.querySelector('.animate-spin')).toBeNull();
  };

  /**
   * Presses `control` with the pointer, then with Enter from the keyboard, then lets what a press starts
   * run: a switch's save, then its read of the open tabs, before it would ask Chrome
   */
  const pressEveryWay = async (user: ReturnType<typeof userEvent.setup>, control: HTMLElement) => {
    await user.click(control);
    act(() => { control.focus(); });
    await user.keyboard('{Enter}');
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
  };

  it('while Pick Element starts, a press on Add Site asks Chrome no second time: Add Site and Cancel wait, Cancel closing nothing', async () => {
    const answer = holdEachPermission();
    render(<SiteIntegrationSection {...defaultProps} interfaceMode="sidepanel" />);
    const user = await openTheForm();
    await user.click(screen.getByRole('button', { name: 'Pick Element' }));
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(1); });
    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['https://chat.example.com/*'] });
    const addSite = screen.getByRole('button', { name: 'Add Site' });
    const cancel = screen.getByRole('button', { name: 'Cancel' });

    await pressEveryWay(user, addSite);
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(addSite).toHaveFocus();
    expect(addSite).toHaveAccessibleName('Add Site');
    await pressEveryWay(user, cancel);
    expect(cancel).toBeInTheDocument();
    expect(cancel).toHaveFocus();
    for (const waiting of [addSite, cancel]) {
      expectWaiting(waiting);
      // One class each: not.toHaveClass(a, b) fails only when both are there
      expect(waiting).not.toHaveClass('hover:bg-accent-hover');
      expect(waiting).not.toHaveClass('hover:text-primary');
    }

    // Granted: the picker starts and picks on the page, and Add Site and Cancel are free again
    act(() => { answer(true); });
    await waitFor(() => { expect(addSite).not.toHaveAttribute('aria-disabled'); });
    expect(cancel).not.toHaveAttribute('aria-disabled');
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'START_ELEMENT_PICKER', data: { tabId: 1, pickId: expect.any(String) } });
    expect(screen.getByRole('button', { name: 'Picking...' })).toBeInTheDocument();
  });

  it('while Add Site waits, the switch of a Custom site that is off asks Chrome nothing: it waits, with no spinner; a site that is on stays free, as turning it off asks nothing', async () => {
    const answer = holdEachPermission();
    const onCustomSiteToggle = vi.fn((_hostname: string, enabled: boolean) => Promise.resolve(enabled));
    render(<SiteIntegrationSection {...defaultProps} customSites={[ollama, wiki]} onCustomSiteToggle={onCustomSiteToggle} />);
    const { user } = await addASiteWithEnter('chat.example.com');
    await screen.findByRole('button', { name: 'Adding Site...' });
    const off = screen.getByRole('switch', { name: 'Ollama' });

    await pressEveryWay(user, off);

    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(onCustomSiteToggle).not.toHaveBeenCalled();
    expect(off).toHaveAttribute('aria-checked', 'false');
    expect(off).toHaveFocus();
    expectWaiting(off);
    expect(within(off).queryByTestId('switch-spinner')).toBeNull();
    expect(screen.getByRole('switch', { name: 'Wiki' })).not.toHaveAttribute('aria-disabled');

    // Chrome refuses Add Site: the switch is free, and turned on asks for its open tab's origin
    act(() => { answer(false); });
    await waitFor(() => { expect(off).not.toHaveAttribute('aria-disabled'); });
    await user.click(off);
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(2); });
    expect(chrome.permissions.request).toHaveBeenLastCalledWith({ origins: ['http://ollama.lan/*'] });
    act(() => { answer(false); });
  });

  it('Settings left and opened again while Add Site waits: Chrome is asked once, Add a custom site waiting and opening no new form; free once Chrome answers', async () => {
    const answer = holdEachPermission();
    const { unmount } = render(<SiteIntegrationSection {...defaultProps} />);
    await addASiteWithEnter('chat.example.com');
    await screen.findByRole('button', { name: 'Adding Site...' });

    // Another Section, then Settings again: a new SiteIntegrationSection
    unmount();
    render(<SiteIntegrationSection {...defaultProps} />);
    const user = userEvent.setup();
    const row = getAddButton();
    await waitFor(() => { expect(row).toBeEnabled(); });
    await pressEveryWay(user, row);
    // A new form, had the row opened one: its Add Site, pressed for the same site
    const chooser = screen.queryByText('Manual Configuration');
    if (chooser) {
      await user.click(chooser);
      await user.click(screen.getByRole('button', { name: 'Add Site' }));
    }

    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Choose a method to continue')).not.toBeInTheDocument();
    expectWaiting(row);
    expect(row).not.toHaveClass('hover:bg-muted');

    act(() => { answer(false); });
    await waitFor(() => { expect(row).not.toHaveAttribute('aria-disabled'); });
    await user.click(row);
    expect(screen.getByText('Choose a method to continue')).toBeInTheDocument();
  });

  it('while a Custom site\'s switch waits for Chrome, Add Site and Pick Element ask Chrome nothing: they wait, free once Chrome answers', async () => {
    const answer = holdEachPermission();
    render(<SettingsWithSwitches initial={[ollama]} />);
    const user = await openTheForm();
    await user.click(screen.getByRole('switch', { name: 'Ollama' }));
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(1); });
    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['http://ollama.lan/*'] });
    const addSite = screen.getByRole('button', { name: 'Add Site' });
    const pick = screen.getByRole('button', { name: 'Pick Element' });

    await pressEveryWay(user, addSite);
    await pressEveryWay(user, pick);

    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'START_ELEMENT_PICKER' }));
    expect(pick).toHaveFocus();
    expect(addSite).toHaveAccessibleName('Add Site');
    expect(pick).toHaveAccessibleName('Pick Element');
    for (const waiting of [addSite, pick]) {
      expectWaiting(waiting);
    }

    act(() => { answer(false); });
    await waitFor(() => { expect(addSite).not.toHaveAttribute('aria-disabled'); });
    expect(pick).not.toHaveAttribute('aria-disabled');
  });

  it('while Pick Element starts, the switch of a Custom site that is off asks Chrome nothing: it waits, free once the picker has started', async () => {
    const answer = holdEachPermission();
    render(<SettingsWithSwitches initial={[ollama]} />);
    const user = await openTheForm();
    await user.click(screen.getByRole('button', { name: 'Pick Element' }));
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(1); });
    const off = screen.getByRole('switch', { name: 'Ollama' });

    await pressEveryWay(user, off);

    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(off).toHaveAttribute('aria-checked', 'false');
    expectWaiting(off);

    act(() => { answer(true); });
    await screen.findByRole('button', { name: 'Picking...' });
    await waitFor(() => { expect(off).not.toHaveAttribute('aria-disabled'); });
  });

  /** The Microsoft Copilot row, with its hosts to grant under it (My-Prompt-Manager-1c88 and j74b) */
  const copilotRow = { 'copilot.microsoft.com': { name: 'Microsoft Copilot', icon: () => <span>C</span> } } as unknown as typeof baseSiteConfigs;

  it('while Chrome asks for copilot.com, every control that would ask it waits: the other host, a Custom site that is off, Add Site and Pick Element; a site that is on stays free; answered, all are free', async () => {
    const answer = holdEachPermission();
    render(<SettingsWithSwitches initial={[ollama, wiki]} siteConfigs={copilotRow} />);
    const user = await openTheForm();
    const personal = await screen.findByRole('switch', { name: 'copilot.com' });

    await user.click(personal);
    expect(chrome.permissions.request).toHaveBeenCalledExactlyOnceWith({ origins: ['https://copilot.com/*'] });
    expect(within(personal).getByTestId('switch-spinner')).toBeInTheDocument();
    expect(personal).toHaveFocus();
    const waiting = [
      screen.getByRole('switch', { name: 'copilot.cloud.microsoft' }),
      screen.getByRole('switch', { name: 'Ollama' }),
      screen.getByRole('button', { name: 'Add Site' }),
      screen.getByRole('button', { name: 'Pick Element' }),
      getAddButton()
    ];
    for (const control of waiting) {
      await pressEveryWay(user, control);
      expectWaiting(control);
    }
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('switch', { name: 'Ollama' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByLabelText('Website URL *')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Wiki' })).not.toHaveAttribute('aria-disabled');

    act(() => { answer(false); });
    await waitFor(() => { expect(personal).not.toHaveAttribute('aria-disabled'); });
    for (const control of waiting) {
      expect(control).not.toHaveAttribute('aria-disabled');
    }
  });

  it('while a Custom site\'s switch waits for Chrome, the hosts\' switches that are off wait with no spinner and ask nothing; answered, a host asks for itself', async () => {
    const answer = holdEachPermission();
    // Chrome holds copilot.cloud.microsoft: its switch is on, and turning it off asks nothing
    (chrome.permissions.contains as unknown as Mock).mockImplementation(({ origins }: { origins: string[] }) => Promise.resolve(origins[0] === 'https://copilot.cloud.microsoft/*'));
    render(<SettingsWithSwitches initial={[ollama]} siteConfigs={copilotRow} />);
    const user = userEvent.setup();
    const personal = await screen.findByRole('switch', { name: 'copilot.com' });
    await user.click(screen.getByRole('switch', { name: 'Ollama' }));
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledExactlyOnceWith({ origins: ['http://ollama.lan/*'] }); });

    await pressEveryWay(user, personal);
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(personal).toHaveFocus();
    expectWaiting(personal);
    expect(within(personal).queryByTestId('switch-spinner')).toBeNull();
    expect(screen.getByRole('switch', { name: 'copilot.cloud.microsoft' })).not.toHaveAttribute('aria-disabled');

    act(() => { answer(false); });
    await waitFor(() => { expect(personal).not.toHaveAttribute('aria-disabled'); });
    await user.click(personal);
    expect(chrome.permissions.request).toHaveBeenCalledTimes(2);
    expect(chrome.permissions.request).toHaveBeenLastCalledWith({ origins: ['https://copilot.com/*'] });
    act(() => { answer(false); });
  });

  // A page held by a dialog answers the start only once it is closed, or after 15 s: Chrome's prompt has
  // gone by then, and no other control waits for that page (the note of My-Prompt-Manager-1c88)
  it('Pick Element started on a page that does not answer: once Chrome has granted it, the switches that ask are free; Settings left and opened again, so is every control', async () => {
    const answer = holdEachPermission();
    (chrome.runtime.sendMessage as unknown as Mock).mockImplementation((message: { type: string }) =>
      (message.type === 'START_ELEMENT_PICKER' ? new Promise(() => undefined) : Promise.resolve({ success: true })));
    const { unmount } = render(<SettingsWithSwitches initial={[ollama]} siteConfigs={copilotRow} />);
    const user = await openTheForm();
    const personal = await screen.findByRole('switch', { name: 'copilot.com' });
    const off = screen.getByRole('switch', { name: 'Ollama' });
    await user.click(screen.getByRole('button', { name: 'Pick Element' }));
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(1); });
    expectWaiting(personal);
    expectWaiting(off);

    act(() => { answer(true); });
    await waitFor(() => { expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'START_ELEMENT_PICKER' })); });
    expect(personal).not.toHaveAttribute('aria-disabled');
    expect(off).not.toHaveAttribute('aria-disabled');
    // The form's own controls wait for its picker to start, whatever the page
    expectWaiting(screen.getByRole('button', { name: 'Add Site' }));
    expectWaiting(screen.getByRole('button', { name: 'Cancel' }));

    unmount();
    render(<SettingsWithSwitches initial={[ollama]} siteConfigs={copilotRow} />);
    expect(await screen.findByRole('switch', { name: 'copilot.com' })).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('switch', { name: 'Ollama' })).not.toHaveAttribute('aria-disabled');
    await openTheForm();
    for (const name of ['Add Site', 'Cancel', 'Pick Element']) {
      expect(screen.getByRole('button', { name })).not.toHaveAttribute('aria-disabled');
    }
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'STOP_ELEMENT_PICKER', data: { pickId: expect.any(String) } });
  });

  it('while a Custom site\'s switch waits for Chrome, the import preview\'s Import Configuration asks Chrome nothing: it waits, free once Chrome answers', async () => {
    const answer = holdEachPermission();
    render(<SettingsWithSwitches initial={[ollama]} />);
    const user = userEvent.setup();
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    await user.click(getAddButton());
    await user.click(screen.getByText('Import Configuration'));
    await user.click(screen.getByLabelText('Encoded configuration string'));
    await user.paste(await ConfigurationEncoder.encode({ hostname: 'notes.example.com', displayName: 'Notes', enabled: true, dateAdded: 3 }));
    // The switch, above the drawer, turned on before the code is previewed
    await user.click(screen.getByRole('switch', { name: 'Ollama' }));
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(1); });
    await user.click(screen.getByRole('button', { name: 'Preview Configuration' }));
    const preview = await screen.findByRole('dialog', { name: 'Review Configuration' });
    const importButton = within(preview).getByRole('button', { name: 'Import Configuration' });

    await pressEveryWay(user, importButton);

    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(importButton).toHaveAttribute('aria-disabled', 'true');
    expect(importButton.querySelector('.animate-spin')).toBeNull();

    act(() => { answer(false); });
    await waitFor(() => { expect(importButton).not.toHaveAttribute('aria-disabled'); });
  });
});

// My-Prompt-Manager-nzbl: the form given up while the picker is on the page left the picker there, and the
// element clicked was dropped with no word: Settings no longer knew its pick. Each way out of the form ends it
describe('SiteIntegrationSection - the form given up while its picker is on the page', () => {
  const notion: CustomSite = { hostname: 'notion.so', displayName: 'Notion', enabled: true, dateAdded: 1_760_000_000_000 };
  type User = ReturnType<typeof userEvent.setup>;

  beforeEach(() => {
    (chrome.tabs.query as unknown as Mock).mockImplementation((query: chrome.tabs.QueryInfo) => Promise.resolve(
      query.active ? [{ id: 1, url: 'https://chat.example.com/', title: 'Chat' }] : []
    ));
    (chrome.permissions.contains as unknown as Mock).mockResolvedValue(true);
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    (chrome.runtime.sendMessage as unknown as Mock).mockResolvedValue({ success: true, tabId: 1 });
  });

  /** The picks the service worker was asked to start, or to end, by the name each message gives */
  const picksSent = (type: 'START_ELEMENT_PICKER' | 'STOP_ELEMENT_PICKER') => (chrome.runtime.sendMessage as unknown as Mock).mock.calls
    .map(([message]) => message as { type?: string; data?: { pickId?: string } })
    .filter((message) => message.type === type)
    .map((message) => message.data?.pickId);

  const pickFromANewForm = async (user: User) => {
    await waitFor(() => { expect(getAddButton()).toBeEnabled(); });
    await user.click(getAddButton());
    await user.click(screen.getByText('Manual Configuration'));
    await user.click(screen.getByRole('button', { name: 'Pick Element' }));
    // Started: Cancel no longer waits
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Cancel' })).not.toHaveAttribute('aria-disabled'); });
    expect(screen.getByRole('button', { name: 'Picking...' })).toBeInTheDocument();
  };

  it.each([
    ['Cancel', async (user: User) => { await user.click(screen.getByRole('button', { name: 'Cancel' })); }],
    ['the "Add a custom site" row, which shows the methods again', async (user: User) => { await user.click(getAddButton()); }],
    ['Add Site, the site saved', async (user: User) => { await user.click(screen.getByRole('button', { name: 'Add Site' })); }],
    ['an export the clipboard refuses, whose code takes the place of the form', async (user: User) => {
      const writeText = vi.spyOn(navigator.clipboard, 'writeText')
        .mockRejectedValueOnce(new DOMException('Write permission denied.', 'NotAllowedError'));
      await user.click(screen.getByRole('button', { name: 'More actions for Notion' }));
      await user.click(screen.getByRole('menuitem', { name: 'Export configuration' }));
      await screen.findByLabelText('Encoded configuration string');
      writeText.mockRestore();
    }]
  ])('%s: its pick ends, by its name, once; a pick started from a new form is left alone', async (_way, giveUp) => {
    const user = userEvent.setup();
    render(<SiteIntegrationSection {...defaultProps} customSites={[notion]} interfaceMode="sidepanel" />);
    await pickFromANewForm(user);
    const [pick] = picksSent('START_ELEMENT_PICKER');
    expect(picksSent('STOP_ELEMENT_PICKER')).toEqual([]);

    await giveUp(user);
    await waitFor(() => { expect(screen.queryByLabelText('Website URL *')).not.toBeInTheDocument(); });

    expect(picksSent('STOP_ELEMENT_PICKER')).toEqual([pick]);

    await pickFromANewForm(user);
    expect(picksSent('START_ELEMENT_PICKER')).toEqual([pick, expect.any(String)]);
    expect(picksSent('START_ELEMENT_PICKER')[1]).not.toBe(pick);
    expect(picksSent('STOP_ELEMENT_PICKER')).toEqual([pick]);
  });
});

// My-Prompt-Manager-uhbg: the side panel stays open as the user goes from tab to tab, and Settings read
// the current tab once per visit
describe('SiteIntegrationSection - the side panel follows the active tab of its window', () => {
  const ALPHA_TAB = { id: 1, url: `https://${ALPHA.hostname}/wiki`, title: 'Alpha' };
  const NOTES_TAB = { id: 2, url: 'https://notes.example.com/', title: 'Notes' };
  const CLAUDE_TAB = { id: 3, url: 'https://claude.ai/new', title: 'Claude' };

  let tabs: ReturnType<typeof followedTabs>;
  beforeEach(() => {
    chromeHoldsEverySite();
    tabs = followedTabs(ALPHA_TAB);
  });
  afterEach(() => { tabs.restore(); });

  const renderPanel = async (wrap: (tree: ReactElement) => ReactElement = (tree) => tree) => {
    render(wrap(<SiteIntegrationSection {...defaultProps} context="sidepanel" interfaceMode="sidepanel" customSites={[ALPHA]} />));
    await act(async () => { await Promise.resolve(); });
  };
  const openTheForm = async () => {
    const user = userEvent.setup();
    await user.click(getAddButton());
    await user.click(screen.getByRole('button', { name: /Manual Configuration/ }));
  };

  it('another tab activated, or the active tab at another address, turns Add a custom site on or off, with the reason of that tab', async () => {
    await renderPanel();
    expect(getAddButton()).toBeDisabled();
    expect(getAddButton()).toHaveTextContent(`Current site (${ALPHA.hostname}) is already integrated`);

    await tabs.switchTo(NOTES_TAB);
    expect(getAddButton()).toBeEnabled();
    expect(getAddButton()).not.toHaveTextContent('already integrated');

    await tabs.updateActive({ url: CLAUDE_TAB.url, title: 'Claude' });
    expect(getAddButton()).toBeDisabled();
    expect(getAddButton()).toHaveTextContent('Current site (claude.ai) is already integrated');
  });

  it('the form is filled from the tab the user is on as they open it, then stays that site\'s; opened again on another tab, it is that tab\'s', async () => {
    await renderPanel();
    await tabs.switchTo(NOTES_TAB);
    await openTheForm();
    expect(screen.getByLabelText('Website URL *')).toHaveValue(NOTES_TAB.url);
    expect(screen.getByLabelText('Display Name')).toHaveValue('Notes');

    await tabs.switchTo({ id: 4, url: 'https://other.example.com/', title: 'Other' });
    expect(screen.getByLabelText('Website URL *')).toHaveValue(NOTES_TAB.url);
    expect(screen.getByLabelText('Display Name')).toHaveValue('Notes');

    await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel' }));
    await openTheForm();
    expect(screen.getByLabelText('Website URL *')).toHaveValue('https://other.example.com/');
    expect(screen.getByLabelText('Display Name')).toHaveValue('Other');
  });

  it.each([
    ['http://localhost:56884/app/c/123?model=x', 'localhost:56884/app/c/123?model=x', 'Localhost'],
    ['https://www.acme.example.com/c/1?q=my+secret', 'acme.example.com/c/1?q=my+secret', 'Acme.example'],
    ['https://acme.example.com/%D7%A9%D7%9C', '\u202aacme.example.com/\u05e9\u05dc\u202c', 'Acme.example']
  ])('open on a new tab, the form is filled by the site the user goes to in it, %s: never named after the address Chrome titles the page with, but after the page once it has a title', async (url, address, site) => {
    await renderPanel();
    await tabs.switchTo({ id: 5, url: 'chrome://newtab/', title: 'New Tab' });
    await openTheForm();
    expect(screen.getByLabelText('Website URL *')).toHaveValue('');

    await tabs.updateActive({ status: 'loading', url, title: address });
    expect(screen.getByLabelText('Website URL *')).toHaveValue(url);
    expect(screen.getByLabelText('Display Name')).toHaveValue(site);

    await tabs.updateActive({ title: 'Acme Chat' });
    expect(screen.getByLabelText('Website URL *')).toHaveValue(url);
    expect(screen.getByLabelText('Display Name')).toHaveValue('Acme Chat');
  });

  it.each([
    ['https://duck.ai/', 'Duck.ai', 'Duck.ai'],
    ['https://example.com/news/today', 'example.com', 'example.com'],
    ['http://localhost:3000/app', 'localhost:3000', 'localhost:3000'],
    ['https://xn--bcher-kva.example/lesen', 'b\u00fccher.example', 'b\u00fccher.example'],
    ['https://www.acme.example.com/chat', 'www.acme.example.com', 'www.acme.example.com'],
    // Chrome titles an untitled page the same: the site's name, not told apart
    ['https://example.com/', 'example.com', 'Example'],
    ['https://www.example.com/', 'example.com', 'Example']
  ])('on %s, a page that titles itself "%s", the form is named "%s"', async (url, title, name) => {
    await renderPanel();
    await tabs.switchTo({ id: 6, url, title });
    await openTheForm();
    expect(screen.getByLabelText('Website URL *')).toHaveValue(url);
    expect(screen.getByLabelText('Display Name')).toHaveValue(name);
  });

  it.each(['Enter', ' '] as const)('Add a custom site turned off with the keyboard on it: the last switch of the card takes it in that commit, never the document nor the row turned off, and "%s" held presses nothing there', async (key) => {
    const keyboard = keyboardAtCommits();
    await renderPanel(keyboard.wrap);
    await tabs.switchTo(NOTES_TAB);
    act(() => { getAddButton().focus(); });
    keyboard.start();

    await tabs.switchTo(CLAUDE_TAB);

    expect(getAddButton()).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Alpha' })).toHaveFocus();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
    expect(keyboard.onDisabled()).toEqual([]);
    expect(repeatThenLetGo(key).defaultPrevented).toBe(true);
  });

  it('turned off with the keyboard elsewhere, it moves nothing', async () => {
    await renderPanel();
    await tabs.switchTo(NOTES_TAB);
    act(() => { screen.getByRole('switch', { name: 'Claude.ai' }).focus(); });

    await tabs.switchTo(CLAUDE_TAB);

    expect(getAddButton()).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Claude.ai' })).toHaveFocus();
  });
});
