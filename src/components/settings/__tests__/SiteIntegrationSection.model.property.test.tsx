/**
 * SPIKE My-Prompt-Manager-rg7f (scratch, not for merge): the Add a custom site flow of Settings as random
 * sequences of what a user does with the mouse and the keyboard (open the form, type, Tab, focus a
 * control, press or hold Enter, press Space, click a switch), checked against one rule after every step:
 * a custom site added is on, and its switch changes only by a press that went down on it (a click, or a
 * key whose keydown started on that switch, once per keydown). The keyboard is user-event's, in happy-dom.
 *
 * Knobs (environment): RG7F_SEED, RG7F_RUNS, RG7F_MAX_COMMANDS, RG7F_HOLD (0: no held key, the control),
 * RG7F_OUT (a file to append one JSON line of results).
 */
import { appendFileSync } from 'node:fs';

import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import fc from 'fast-check';
import { useState } from 'react';
import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import type { CustomSite } from '../../../types';
import SiteIntegrationSection from '../SiteIntegrationSection';

const SEED = Number(process.env.RG7F_SEED ?? 20261215);
const RUNS = Number(process.env.RG7F_RUNS ?? 100);
const MAX_COMMANDS = Number(process.env.RG7F_MAX_COMMANDS ?? 20);
const HOLD = process.env.RG7F_HOLD !== '0';
const OUT = process.env.RG7F_OUT;

const baseSiteConfigs = { 'claude.ai': { name: 'Claude.ai', icon: () => <span>Claude</span> } };

/** The custom sites as the harness holds them, after each render */
let currentSites: CustomSite[] = [];
/** Each turn of a custom site's switch the harness was asked for, since the step began */
let toggles: string[] = [];

const SettingsWithItsSites = () => {
  const [sites, setSites] = useState<CustomSite[]>([]);
  currentSites = sites;
  return (
    <SiteIntegrationSection
      enabledPlatforms={[]}
      customSites={sites}
      siteConfigs={baseSiteConfigs}
      onSiteToggle={vi.fn()}
      onCustomSiteToggle={(hostname, enabled) => {
        toggles.push(hostname);
        setSites((previous) => previous.map((site) => (site.hostname === hostname ? { ...site, enabled } : site)));
        return Promise.resolve(false);
      }}
      onRemoveCustomSite={vi.fn()}
      onAddCustomSite={async (site) => {
        await Promise.resolve();
        setSites((previous) => [...previous, { ...site, dateAdded: 1_760_000_000_000 }]);
      }}
      interfaceMode="popup"
      onShowToast={vi.fn()}
    />
  );
};

interface Model { expected: Map<string, boolean> }
interface Real { user: UserEvent; holder: UserEvent }

/** The custom site whose switch has the keyboard, if one does: the switch named after it (aria-labelledby) */
const siteWithFocus = (): string | undefined =>
  currentSites.find((site) => {
    const element = screen.queryByRole('switch', { name: site.displayName });
    return element !== null && element === document.activeElement;
  })?.hostname;

/** After a step: each new site is expected on, then every site is as expected */
const expectAgreement = (m: Model, step: string, expectedToggles: string[] = []) => {
  expect([...toggles].sort(), `the switches turned by ${step}`).toEqual([...expectedToggles].sort());
  toggles = [];
  for (const site of currentSites) {
    if (!m.expected.has(site.hostname)) { m.expected.set(site.hostname, true); }
  }
  const actual = Object.fromEntries(currentSites.map((site) => [site.hostname, site.enabled]));
  expect(actual, `after ${step}`).toEqual(Object.fromEntries(m.expected));
};

type Cmd = fc.AsyncCommand<Model, Real>;

const urlField = () => screen.queryByLabelText('Website URL *');

class OpenForm implements Cmd {
  check = () => true;
  async run(m: Model, r: Real) {
    const add = screen.queryByRole('button', { name: /Add a custom site/ });
    if (!add || urlField() || add.getAttribute('aria-disabled') === 'true') { return; }
    await r.user.click(add);
    const manual = screen.queryByText('Manual Configuration');
    if (manual) { await r.user.click(manual); }
    expectAgreement(m, this.toString());
  }
  toString = () => 'OpenForm[]';
}

class TypeInto implements Cmd {
  constructor(readonly label: 'Website URL *' | 'Display Name', readonly text: string) {}
  check = () => true;
  async run(m: Model, r: Real) {
    const field = screen.queryByLabelText(this.label);
    if (!field || (field as HTMLInputElement).readOnly) { return; }
    await r.user.clear(field);
    if (this.text !== '') { await r.user.type(field, this.text); }
    expectAgreement(m, this.toString());
  }
  toString = () => `TypeInto[${JSON.stringify(this.label)} ${JSON.stringify(this.text)}]`;
}

class FocusControl implements Cmd {
  constructor(readonly pick: number) {}
  check = () => true;
  async run(m: Model) {
    const controls = [...document.body.querySelectorAll<HTMLElement>('button, input, [role=switch]')];
    if (controls.length === 0) { return; }
    act(() => { controls[this.pick % controls.length].focus(); });
    await Promise.resolve();
    expectAgreement(m, this.toString());
  }
  toString = () => `FocusControl[${String(this.pick)}]`;
}

class Tab implements Cmd {
  check = () => true;
  async run(m: Model, r: Real) {
    await r.user.tab();
    expectAgreement(m, this.toString());
  }
  toString = () => 'Tab[]';
}

/** A key pressed (keydowns = 1) or held (keydowns > 1: auto-repeat) where the keyboard is, then let go */
class Key implements Cmd {
  constructor(readonly key: 'Enter' | 'Space', readonly keydowns: number) {}
  check = () => true;
  async run(m: Model, r: Real) {
    const startedOn = siteWithFocus();
    toggles = [];
    if (this.keydowns === 1) {
      await r.user.keyboard(this.key === 'Space' ? ' ' : '{Enter}');
    } else {
      // Held: the keyboard's auto-repeat, a keydown every 20 ms, a save started by the first having its turn
      await r.holder.keyboard(`{Enter>${String(this.keydowns)}/}`);
    }
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const expectedToggles: string[] = [];
    if (startedOn !== undefined) {
      // main since #838 (My-Prompt-Manager-6bvn): a held Enter toggles a switch once, as a held Space does
      // (ignoreRepeatedEnter); before it, Enter clicked a switch at each keydown
      const presses = 1;
      for (let i = 0; i < presses; i += 1) { expectedToggles.push(startedOn); }
      if (presses % 2 === 1) { m.expected.set(startedOn, !(m.expected.get(startedOn) ?? true)); }
    }
    expectAgreement(m, this.toString(), expectedToggles);
  }
  toString = () => `Key[${this.key} ${String(this.keydowns)}]`;
}

class ClickSwitch implements Cmd {
  constructor(readonly pick: number) {}
  check = () => true;
  async run(m: Model, r: Real) {
    const switches = currentSites.map((site) => ({ site, element: screen.queryByRole('switch', { name: site.displayName }) }));
    if (switches.length === 0) { return; }
    const { site, element } = switches[this.pick % switches.length];
    if (!element) { return; }
    toggles = [];
    await r.user.click(element);
    m.expected.set(site.hostname, !(m.expected.get(site.hostname) ?? true));
    expectAgreement(m, this.toString(), [site.hostname]);
  }
  toString = () => `ClickSwitch[${String(this.pick)}]`;
}

const hosts = fc.constantFrom('chat.example.com', 'notes.example.org', 'not a url', '');
const displayNames = fc.constantFrom('Chat', 'Notes', '');
const pick = fc.nat({ max: 30 });

const command: fc.Arbitrary<Cmd> = fc.oneof(
  fc.constant(null).map(() => new OpenForm()),
  hosts.map((h) => new TypeInto('Website URL *', h)),
  displayNames.map((n) => new TypeInto('Display Name', n)),
  pick.map((p) => new FocusControl(p)),
  fc.constant(null).map(() => new Tab()),
  fc.constantFrom<'Enter' | 'Space'>('Enter', 'Space').map((k) => new Key(k, 1)),
  { arbitrary: fc.integer({ min: 2, max: 4 }).map((n) => new Key('Enter', n)), weight: HOLD ? 1 : 0 },
  pick.map((p) => new ClickSwitch(p))
);

describe('SPIKE rg7f: Add a custom site, as random user steps', () => {
  it('feasibility: user-event holds Enter on Add Site through a quick save', async () => {
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
    render(<SettingsWithItsSites />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Add a custom site/ }));
    await user.click(screen.getByText('Manual Configuration'));
    await user.type(screen.getByLabelText('Website URL *'), 'chat.example.com');
    await user.type(screen.getByLabelText('Display Name'), 'Chat');
    act(() => { screen.getByRole('button', { name: 'Add Site' }).focus(); });
    await user.keyboard('{Enter>3/}');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const line = { feasibility: 'A: {Enter>3/} in one call', sites: currentSites.map((s) => ({ h: s.hostname, on: s.enabled })), focus: document.activeElement?.getAttribute('role') };
    if (OUT) { appendFileSync(OUT, `${JSON.stringify(line)}\n`); }
    cleanup();
  });

  it('feasibility B: Enter down, the save lands (auto-repeat waits ~500 ms in a browser), then 2 repeats, then up', async () => {
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
    render(<SettingsWithItsSites />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Add a custom site/ }));
    await user.click(screen.getByText('Manual Configuration'));
    await user.type(screen.getByLabelText('Website URL *'), 'chat.example.com');
    await user.type(screen.getByLabelText('Display Name'), 'Chat');
    act(() => { screen.getByRole('button', { name: 'Add Site' }).focus(); });
    await user.keyboard('{Enter>}');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const focusAfterSave = document.activeElement?.getAttribute('role');
    await user.keyboard('{Enter>2}');
    await user.keyboard('{/Enter}');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const line = { feasibility: 'B: down, tick, {Enter>2}, up', focusAfterSave, sites: currentSites.map((s) => ({ h: s.hostname, on: s.enabled })), focus: document.activeElement?.getAttribute('role') };
    if (OUT) { appendFileSync(OUT, `${JSON.stringify(line)}\n`); }
    cleanup();
  });

  it('feasibility C: {Enter>2/} with 20 ms between keydowns (auto-repeat), from Add Site', async () => {
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
    toggles = [];
    render(<SettingsWithItsSites />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Add a custom site/ }));
    await user.click(screen.getByText('Manual Configuration'));
    await user.type(screen.getByLabelText('Website URL *'), 'chat.example.com');
    await user.type(screen.getByLabelText('Display Name'), 'Chat');
    act(() => { screen.getByRole('button', { name: 'Add Site' }).focus(); });
    await userEvent.setup({ delay: 20 }).keyboard('{Enter>2/}');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const line = { feasibility: 'C: {Enter>2/} delay 20', toggles, sites: currentSites.map((s) => ({ h: s.hostname, on: s.enabled })), focus: document.activeElement?.getAttribute('role') };
    if (OUT) { appendFileSync(OUT, `${JSON.stringify(line)}\n`); }
    cleanup();
  });

  it('a custom site added is on, and only a press that went down on its switch changes it', async () => {
    let sequences = 0;
    const property = fc.asyncProperty(fc.commands([command], { maxCommands: MAX_COMMANDS, size: 'max' }), async (cmds) => {
      sequences += 1;
      (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
      (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
      currentSites = [];
      render(<SettingsWithItsSites />);
      try {
        await screen.findByRole('button', { name: /Add a custom site/ });
        const user = userEvent.setup();
        const holder = userEvent.setup({ delay: 20 });
        toggles = [];
        await fc.asyncModelRun(() => ({ model: { expected: new Map() }, real: { user, holder } }), cmds);
      } finally {
        cleanup();
      }
    });

    const started = performance.now();
    const cpuStarted = process.cpuUsage();
    const result = await fc.check(property, { seed: SEED, numRuns: RUNS });
    const cpu = process.cpuUsage(cpuStarted);
    const shrunk = result.failed && result.counterexample ? String(result.counterexample[0]) : '';
    const line = {
      seed: SEED, runs: RUNS, hold: HOLD, failed: result.failed,
      runsToFailure: result.failed ? result.numRuns : null, shrinks: result.numShrinks,
      shrunkLength: shrunk === '' ? null : shrunk.split(',').length, shrunk, sequences,
      elapsedMs: Math.round(performance.now() - started), cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      error: result.failed ? String((result.errorInstance as Error | undefined)?.message ?? '').split('\n').slice(0, 6).join(' ') : null
    };
    if (OUT) { appendFileSync(OUT, `${JSON.stringify(line)}\n`); }
    expect(result.failed, result.failed ? fc.defaultReportMessage(result) ?? '' : '').toBe(false);
  }, 600_000);
});
