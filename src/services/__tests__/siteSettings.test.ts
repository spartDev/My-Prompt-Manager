import { describe, expect, it, vi } from 'vitest';

import { allHostsToGrant, getAllSupportedHostnames, getDefaultEnabledPlatforms, getLinkedPlatformHostnames } from '../../config/platforms';
import { getChromeMock } from '../../test/mocks';
import type { CustomSite } from '../../types';
import {
  applySiteSettingsChange,
  CustomSiteExistsError,
  changeSiteSettings,
  defaultSiteSettings,
  enabledCustomSite,
  enabledHostnames,
  enabledPlatforms,
  isHostnameEnabled,
  isPlatformEnabled,
  keptCustomSite,
  onSiteSettingsChanged,
  PLATFORMS_OF_THE_ENABLED_LIST,
  parseSiteSettings,
  readSiteSettings,
  SITE_SETTINGS_KEY,
  type SiteSettings,
  upgradeStoredSiteSettings
} from '../siteSettings';
import { StorageManager } from '../storage';

const customSite = (overrides: Partial<CustomSite> = {}): CustomSite => ({
  hostname: 'chat.example.com',
  displayName: 'Example chat',
  enabled: true,
  dateAdded: 1_700_000_000_000,
  ...overrides
});

describe('parseSiteSettings', () => {
  it.each([
    ['nothing stored', undefined],
    ['null', null],
    ['a string', 'enabled'],
    ['a list', ['claude.ai']]
  ])('gives no Platform choice, so the default Platforms on, no Custom site and debug off for %s', (_label, stored) => {
    const settings = parseSiteSettings(stored);

    expect(settings).toEqual({ platformChoices: {}, customSites: [], debugMode: false });
    expect(enabledPlatforms(settings)).toEqual(getDefaultEnabledPlatforms());
  });

  it('reads the stored Platform choices', () => {
    const settings = parseSiteSettings({ platformChoices: { 'claude.ai': false, 'chatgpt.com': true } });

    expect(settings.platformChoices).toEqual({ 'claude.ai': false, 'chatgpt.com': true });
    expect(enabledPlatforms(settings)).toEqual(getDefaultEnabledPlatforms().filter((hostname) => hostname !== 'claude.ai'));
  });

  it('leaves out of the Platform choices an entry that is not a switch', () => {
    expect(parseSiteSettings({ platformChoices: { 'claude.ai': false, 'chatgpt.com': 'off', 'gemini.google.com': null } }).platformChoices)
      .toEqual({ 'claude.ai': false });
  });

  describe('a store written before the Platform choices, which held the list of the Platforms that were on', () => {
    it('gives off for every Platform of that release missing from the list, and on for the others', () => {
      const settings = parseSiteSettings({ enabledSites: ['claude.ai'] });

      expect(enabledPlatforms(settings)).toEqual(['claude.ai']);
      expect(settings.platformChoices).toEqual(
        Object.fromEntries(PLATFORMS_OF_THE_ENABLED_LIST.map((hostname) => [hostname, hostname === 'claude.ai']))
      );
    });

    it('turns M365 Copilot on with Copilot, for a list written before M365 Copilot existed', () => {
      const settings = parseSiteSettings({ enabledSites: ['claude.ai', 'copilot.microsoft.com'] });

      expect(isPlatformEnabled(settings, 'm365.cloud.microsoft')).toBe(true);
      // Each Platform followed by the host the user grants for it, which follows its switch
      expect(enabledPlatforms(settings)).toEqual(['claude.ai', 'copilot.microsoft.com', 'copilot.com', 'm365.cloud.microsoft', 'copilot.cloud.microsoft']);
    });

    it('takes M365 Copilot from a list an earlier release changed after a rollback, which lists it as it is', () => {
      const settings = parseSiteSettings({
        platformChoices: { 'claude.ai': true },
        enabledSites: ['copilot.microsoft.com'],
        enabledSitesWritten: ['claude.ai', 'copilot.microsoft.com']
      });

      expect(settings.platformChoices['m365.cloud.microsoft']).toBe(false);
      expect(settings.platformChoices['claude.ai']).toBe(false);
    });

    it('gives every Platform of that release off for an empty list', () => {
      expect(enabledPlatforms(parseSiteSettings({ enabledSites: [] }))).toEqual([]);
    });

    it('leaves out of the list what is not a hostname', () => {
      expect(enabledPlatforms(parseSiteSettings({ enabledSites: ['claude.ai', '', 42, null] }))).toEqual(['claude.ai']);
    });

    it('keeps on a hostname of the list that is no Platform, as that release had it', () => {
      const settings = parseSiteSettings({ enabledSites: ['claude.ai', 'old-platform.example.com'] });

      expect(enabledPlatforms(settings)).toEqual(['claude.ai', 'old-platform.example.com']);
      expect(isHostnameEnabled(settings, 'old-platform.example.com')).toBe(true);
    });

    it('is read by its Platform choices when it holds both', () => {
      const settings = parseSiteSettings({ enabledSites: [], platformChoices: { 'claude.ai': false } });

      expect(settings.platformChoices).toEqual({ 'claude.ai': false });
    });
  });

  it('takes the default for a field that is missing or of the wrong type', () => {
    const settings = parseSiteSettings({ enabledSites: 'claude.ai', platformChoices: ['claude.ai'], customSites: {}, debugMode: 'yes' });

    expect(settings).toEqual(defaultSiteSettings());
  });

  it('keeps a Custom site with everything it was stored with', () => {
    const site = customSite({
      icon: 'E',
      positioning: { mode: 'custom', selector: '#composer', placement: 'after', offset: { x: 4, y: 0 } }
    });

    expect(parseSiteSettings({ customSites: [site] }).customSites).toEqual([site]);
  });

  it.each([
    ['no hostname', { hostname: undefined }],
    ['an empty hostname', { hostname: '' }],
    ['no display name', { displayName: undefined }],
    ['an empty display name', { displayName: '' }],
    ['no switch', { enabled: undefined }],
    ['a switch that is not a boolean', { enabled: 'true' }],
    ['no date', { dateAdded: undefined }]
  ])('drops a Custom site entry with %s and keeps the others', (_label, broken) => {
    const kept = customSite({ hostname: 'kept.example.com' });

    const settings = parseSiteSettings({ customSites: [{ ...customSite(), ...broken }, kept, null, 'site'] });

    expect(settings.customSites).toEqual([kept]);
  });

  it('reads the debug switch', () => {
    expect(parseSiteSettings({ debugMode: true }).debugMode).toBe(true);
  });

  it('ignores floatingFallback, which a store written by an earlier version holds', () => {
    const settings = parseSiteSettings({ platformChoices: {}, customSites: [], debugMode: false, floatingFallback: true });

    expect(settings).toEqual({ platformChoices: {}, customSites: [], debugMode: false });
  });
});

describe('isPlatformEnabled', () => {
  it('is the choice of the user for a Platform they switched', () => {
    const settings = parseSiteSettings({ platformChoices: { 'claude.ai': false, 'old-platform.example.com': true } });

    expect(isPlatformEnabled(settings, 'claude.ai')).toBe(false);
    expect(isPlatformEnabled(settings, 'old-platform.example.com')).toBe(true);
  });

  it('follows the choice for a linked Platform when the user never switched this one', () => {
    // As for a Platform linked to Copilot in a later release: one switch turns them together
    const settings = parseSiteSettings({ platformChoices: { 'copilot.microsoft.com': false } });

    expect(isPlatformEnabled(settings, 'm365.cloud.microsoft')).toBe(false);
    expect(isPlatformEnabled(parseSiteSettings({ platformChoices: { 'm365.cloud.microsoft': false } }), 'copilot.microsoft.com')).toBe(false);
  });

  describe('at the hosts the user grants, copilot.com (Copilot) and copilot.cloud.microsoft (M365 Copilot)', () => {
    it('turns copilot.com, where copilot.microsoft.com redirects, on and off with Copilot and M365 Copilot', () => {
      expect(isHostnameEnabled(defaultSiteSettings(), 'copilot.com')).toBe(true);
      expect(isHostnameEnabled(parseSiteSettings({ platformChoices: { 'copilot.microsoft.com': false } }), 'copilot.com')).toBe(false);
      expect(isHostnameEnabled(parseSiteSettings({ platformChoices: { 'm365.cloud.microsoft': false } }), 'copilot.com')).toBe(false);
      expect(isHostnameEnabled(parseSiteSettings({ enabledSites: ['claude.ai'] }), 'copilot.com')).toBe(false);
      expect(isHostnameEnabled(parseSiteSettings({ enabledSites: ['claude.ai', 'copilot.microsoft.com'] }), 'copilot.com')).toBe(true);
      // A choice stored for the host itself, as a list of an earlier release could hold one, is not its own
      expect(isHostnameEnabled(parseSiteSettings({ platformChoices: { 'copilot.com': true, 'copilot.microsoft.com': false } }), 'copilot.com')).toBe(false);
    });

    it('turns copilot.cloud.microsoft, where M365 Copilot redirects a work account, on and off with M365 Copilot and Copilot', () => {
      expect(isHostnameEnabled(defaultSiteSettings(), 'copilot.cloud.microsoft')).toBe(true);
      // A store written before the host was added holds no choice for it: the Copilot choices decide
      expect(isHostnameEnabled(parseSiteSettings({ platformChoices: { 'm365.cloud.microsoft': false } }), 'copilot.cloud.microsoft')).toBe(false);
      expect(isHostnameEnabled(parseSiteSettings({ platformChoices: { 'copilot.microsoft.com': false } }), 'copilot.cloud.microsoft')).toBe(false);
      expect(isHostnameEnabled(parseSiteSettings({ enabledSites: ['claude.ai'] }), 'copilot.cloud.microsoft')).toBe(false);
      expect(isHostnameEnabled(parseSiteSettings({ enabledSites: ['claude.ai', 'copilot.microsoft.com'] }), 'copilot.cloud.microsoft')).toBe(true);

      const off = applySiteSettingsChange(defaultSiteSettings(), { type: 'setPlatformEnabled', hostname: 'copilot.microsoft.com', enabled: false }, 0);
      expect(isHostnameEnabled(off, 'copilot.cloud.microsoft')).toBe(false);
      const on = applySiteSettingsChange(off, { type: 'setPlatformEnabled', hostname: 'copilot.microsoft.com', enabled: true }, 0);
      expect(isHostnameEnabled(on, 'copilot.cloud.microsoft')).toBe(true);
      expect(enabledHostnames(on)).toContain('copilot.cloud.microsoft');
    });

    it('keeps copilot.cloud.microsoft with the Copilot switch across a rollback to a release that does not know it', () => {
      // Everything on, then Copilot turned off in v1.9.0, which only knows the two hosts of its time
      const allOn = applySiteSettingsChange(defaultSiteSettings(), { type: 'setDebugMode', enabled: false }, 0);
      const written = enabledPlatforms(allOn).filter((hostname) => hostname !== 'copilot.cloud.microsoft');
      const offThere = written.filter((hostname) => hostname !== 'copilot.microsoft.com' && hostname !== 'm365.cloud.microsoft');
      const afterOff = parseSiteSettings({ platformChoices: {}, enabledSites: [...offThere, 'copilot.cloud.microsoft'], enabledSitesWritten: written });
      expect(isHostnameEnabled(afterOff, 'copilot.microsoft.com')).toBe(false);
      expect(isHostnameEnabled(afterOff, 'copilot.cloud.microsoft')).toBe(false);
      // As this release writes it: the host on neither list, so v1.9.0 never carries it
      const asWritten = parseSiteSettings({ platformChoices: {}, enabledSites: offThere, enabledSitesWritten: written });
      expect(written).not.toContain('copilot.cloud.microsoft');
      expect(isHostnameEnabled(asWritten, 'copilot.cloud.microsoft')).toBe(false);

      // Copilot off in this release, then back on in v1.9.0
      const off = applySiteSettingsChange(defaultSiteSettings(), { type: 'setPlatformEnabled', hostname: 'copilot.microsoft.com', enabled: false }, 0);
      expect(off.platformChoices).not.toHaveProperty(['copilot.cloud.microsoft']);
      const offWritten = enabledPlatforms(off).filter((hostname) => hostname !== 'copilot.cloud.microsoft');
      const afterOn = parseSiteSettings({
        platformChoices: { ...off.platformChoices, 'copilot.cloud.microsoft': false },
        enabledSites: [...offWritten, 'copilot.microsoft.com', 'm365.cloud.microsoft'],
        enabledSitesWritten: offWritten
      });
      expect(isHostnameEnabled(afterOn, 'copilot.microsoft.com')).toBe(true);
      expect(isHostnameEnabled(afterOn, 'copilot.cloud.microsoft')).toBe(true);
    });

    /**
     * A user of 2.0.1 or earlier may have added copilot.com or copilot.cloud.microsoft as a Custom
     * site, and granted it then. It is kept with every choice it holds, and its switch alone decides
     * at its host, as before the update (owner rule of 2026-12-07: none of the user's sites
     * disappears silently, ticket My-Prompt-Manager-j74b).
     */
    describe('a Custom site the user added there before', () => {
      const PICK = { mode: 'custom' as const, placement: 'before' as const, selector: '#send' };

      it.each([
        ['copilot.cloud.microsoft', 'm365.cloud.microsoft'],
        ['copilot.com', 'copilot.microsoft.com']
      ])('is kept at %s with its name, its switch and its pick', (hostname, platformHostname) => {
        const kept = customSite({ hostname, displayName: 'My Copilot', positioning: PICK });
        const settings = parseSiteSettings({ customSites: [kept, customSite({ hostname: 'on.example.com' })] });

        expect(settings.customSites).toEqual([kept, customSite({ hostname: 'on.example.com' })]);
        expect(keptCustomSite(settings, hostname)).toEqual(kept);
        expect(keptCustomSite(settings, platformHostname)).toBeNull();
      });

      it.each(['copilot.cloud.microsoft', 'copilot.com'])('decides at %s while on, though the user turned Copilot off', (hostname) => {
        const settings = parseSiteSettings({
          platformChoices: { 'copilot.microsoft.com': false, 'm365.cloud.microsoft': false },
          customSites: [customSite({ hostname })]
        });

        expect(isHostnameEnabled(settings, hostname)).toBe(true);
        expect(enabledHostnames(settings).filter((enabled) => enabled === hostname)).toEqual([hostname]);
        // Its Platform's other hosts follow the Platform's switch still
        expect(isHostnameEnabled(settings, 'copilot.microsoft.com')).toBe(false);
        expect(isHostnameEnabled(settings, 'm365.cloud.microsoft')).toBe(false);
      });

      it.each(['copilot.cloud.microsoft', 'copilot.com'])('decides at %s while off, though Copilot is on', (hostname) => {
        const settings = parseSiteSettings({ customSites: [customSite({ hostname, enabled: false })] });

        expect(isHostnameEnabled(settings, hostname)).toBe(false);
        expect(enabledHostnames(settings)).not.toContain(hostname);
        expect(isHostnameEnabled(settings, 'copilot.microsoft.com')).toBe(true);
        expect(isHostnameEnabled(settings, 'm365.cloud.microsoft')).toBe(true);
      });

      it('gives the host back to its Platform\'s switch once the user removes it', () => {
        const settings = parseSiteSettings({
          platformChoices: { 'copilot.microsoft.com': false, 'm365.cloud.microsoft': false },
          customSites: [customSite({ hostname: 'copilot.cloud.microsoft' })]
        });

        const removed = applySiteSettingsChange(settings, { type: 'removeCustomSite', hostname: 'copilot.cloud.microsoft' }, 0);

        expect(keptCustomSite(removed, 'copilot.cloud.microsoft')).toBeNull();
        expect(isHostnameEnabled(removed, 'copilot.cloud.microsoft')).toBe(false);
        const on = applySiteSettingsChange(removed, { type: 'setPlatformEnabled', hostname: 'copilot.microsoft.com', enabled: true }, 0);
        expect(isHostnameEnabled(on, 'copilot.cloud.microsoft')).toBe(true);
      });

      it('is switched by its own switch, not by its Platform\'s', () => {
        const settings = parseSiteSettings({ customSites: [customSite({ hostname: 'copilot.com' })] });

        const platformOff = applySiteSettingsChange(settings, { type: 'setPlatformEnabled', hostname: 'copilot.microsoft.com', enabled: false }, 0);
        expect(isHostnameEnabled(platformOff, 'copilot.com')).toBe(true);
        const siteOff = applySiteSettingsChange(platformOff, { type: 'setCustomSiteEnabled', hostname: 'copilot.com', enabled: false }, 0);
        expect(isHostnameEnabled(siteOff, 'copilot.com')).toBe(false);
      });

      it('stays in storage through a change of the Site settings, for a rollback to a release that knows it only as a Custom site', async () => {
        const kept = customSite({ hostname: 'copilot.cloud.microsoft', positioning: PICK });
        await chrome.storage.local.set({ [SITE_SETTINGS_KEY]: { platformChoices: {}, customSites: [kept], debugMode: false } });

        await changeSiteSettings({ type: 'setDebugMode', enabled: true });

        const stored = (await chrome.storage.local.get(SITE_SETTINGS_KEY))[SITE_SETTINGS_KEY] as { customSites: CustomSite[]; enabledSites: string[] };
        expect(stored.customSites).toEqual([kept]);
        // The list for a rollback holds only the hosts an earlier release knows as Platforms
        expect(stored.enabledSites).not.toContain('copilot.cloud.microsoft');
        expect(stored.enabledSites).not.toContain('copilot.com');
      });
    });

    it('drops a Custom site at a host the manifest\'s content script runs on, as 2.0.0 does: the Platform\'s switch decides there', () => {
      const settings = parseSiteSettings({
        platformChoices: { 'gemini.google.com': false },
        customSites: [customSite({ hostname: 'gemini.google.com' }), customSite({ hostname: 'm365.cloud.microsoft' }), customSite({ hostname: 'on.example.com' })]
      });

      expect(settings.customSites.map((site) => site.hostname)).toEqual(['on.example.com']);
      expect(keptCustomSite(settings, 'gemini.google.com')).toBeNull();
      expect(isHostnameEnabled(settings, 'gemini.google.com')).toBe(false);
    });
  });

  it('is the default of a Platform the user never switched', () => {
    for (const hostname of getAllSupportedHostnames()) {
      expect(isPlatformEnabled(defaultSiteSettings(), hostname)).toBe(getDefaultEnabledPlatforms().includes(hostname));
    }
  });

  it.each(['news.example.com', 'constructor', '__proto__', 'toString'])(
    'is off for %s, a hostname that is no Platform and that the user never turned on',
    (hostname) => {
      expect(isPlatformEnabled(defaultSiteSettings(), hostname)).toBe(false);
      expect(isHostnameEnabled(defaultSiteSettings(), hostname)).toBe(false);
    }
  );
});

describe('PLATFORMS_OF_THE_ENABLED_LIST', () => {
  // The hostnames of the Platforms added after the release that started storing the Platform
  // choices. A new Platform goes here, never in the frozen list, which says which Platforms a stored
  // list of the Platforms that were on could hold (.claude/skills/add-platform/SKILL.md)
  // The hosts the user grants: copilot.cloud.microsoft, where Microsoft 365 Copilot redirects a work
  // account (tickets My-Prompt-Manager-axv and My-Prompt-Manager-j74b), and copilot.com, where
  // copilot.microsoft.com redirects (ticket My-Prompt-Manager-1c88)
  const ADDED_AFTER_THE_PLATFORM_CHOICES: string[] = ['copilot.cloud.microsoft', 'copilot.com'];

  it('is every Platform of the release that started storing the Platform choices', () => {
    const platformsOfThatRelease = getAllSupportedHostnames().filter((hostname) => !ADDED_AFTER_THE_PLATFORM_CHOICES.includes(hostname));

    expect([...PLATFORMS_OF_THE_ENABLED_LIST].sort()).toEqual(platformsOfThatRelease.sort());
  });
});

describe('isHostnameEnabled', () => {
  const settings = parseSiteSettings({
    enabledSites: ['claude.ai'],
    customSites: [customSite({ hostname: 'on.example.com' }), customSite({ hostname: 'off.example.com', enabled: false })]
  });

  it.each([
    ['a Platform that is on', 'claude.ai', true],
    ['a Platform that is off', 'chatgpt.com', false],
    ['a Custom site that is on', 'on.example.com', true],
    ['a Custom site that is off', 'off.example.com', false],
    ['a site the user never added', 'news.example.com', false],
    ['a subdomain of a Platform that is on', 'www.claude.ai', false]
  ])('%s', (_label, hostname, enabled) => {
    expect(isHostnameEnabled(settings, hostname)).toBe(enabled);
  });

  it('has every default Platform on when nothing is stored', () => {
    const defaults = parseSiteSettings(undefined);

    for (const hostname of getDefaultEnabledPlatforms()) {
      expect(isHostnameEnabled(defaults, hostname)).toBe(true);
    }
  });

  it('has a Custom site off when its stored entry is malformed', () => {
    const malformed = parseSiteSettings({ enabledSites: [], customSites: [{ hostname: 'chat.example.com', enabled: true }] });

    expect(isHostnameEnabled(malformed, 'chat.example.com')).toBe(false);
  });

  // A Platform choice for a hostname that is no Platform's: one an earlier release kept on its list,
  // one a Platform a later release removed left behind. At a Custom site's host, the Custom site's
  // own switch decides (ticket My-Prompt-Manager-d5dz)
  describe('at the host of a Custom site, which a Platform choice also names', () => {
    it.each([
      ['in the Platform choices', { platformChoices: { 'off.example.com': true } }],
      ['on the list of the Platforms that were on of an earlier release', { enabledSites: ['claude.ai', 'off.example.com'] }]
    ])('keeps a Custom site switched off off, with its hostname turned on %s', (_label, stored) => {
      const settings = parseSiteSettings({ ...stored, customSites: [customSite({ hostname: 'off.example.com', enabled: false })] });

      expect(isHostnameEnabled(settings, 'off.example.com')).toBe(false);
      expect(enabledPlatforms(settings)).not.toContain('off.example.com');
      expect(enabledHostnames(settings)).not.toContain('off.example.com');
    });

    it('keeps a Custom site switched on on, once, with its hostname turned off or on in the Platform choices', () => {
      for (const choice of [false, true]) {
        const settings = parseSiteSettings({ platformChoices: { 'on.example.com': choice }, customSites: [customSite({ hostname: 'on.example.com' })] });

        expect(isHostnameEnabled(settings, 'on.example.com')).toBe(true);
        expect(enabledHostnames(settings)).toEqual([...getDefaultEnabledPlatforms(), 'on.example.com']);
      }
    });

    it('follows the switch of the Custom site, not the Platform choice', () => {
      const stale = parseSiteSettings({ platformChoices: { 'chat.example.com': true }, customSites: [customSite({ enabled: false })] });

      const on = applySiteSettingsChange(stale, { type: 'setCustomSiteEnabled', hostname: 'chat.example.com', enabled: true }, 0);
      expect(isHostnameEnabled(on, 'chat.example.com')).toBe(true);
      const off = applySiteSettingsChange(on, { type: 'setCustomSiteEnabled', hostname: 'chat.example.com', enabled: false }, 0);
      expect(isHostnameEnabled(off, 'chat.example.com')).toBe(false);
    });

    it('leaves the switch to the Platform at its host, even over a Custom site there in Site settings that were not read from storage', () => {
      // parseSiteSettings drops such a Custom site, and Settings refuses to add one
      const settings: SiteSettings = { platformChoices: { 'claude.ai': false }, customSites: [customSite({ hostname: 'claude.ai' })], debugMode: false };

      expect(isHostnameEnabled(settings, 'claude.ai')).toBe(false);
    });

    // Removing the Custom site ends the extension's work at its host: the Platform choice kept for
    // its hostname must not turn the host on once the site is gone (ticket My-Prompt-Manager-hg2b)
    it.each([
      ['in the Platform choices', { platformChoices: { 'chat.example.com': true } }],
      ['on the list of the Platforms that were on of an earlier release', { enabledSites: ['claude.ai', 'chat.example.com'] }]
    ])('leaves the host off once the Custom site, switched on or off, is removed, with its hostname turned on %s', (_label, stored) => {
      for (const enabled of [false, true]) {
        const settings = parseSiteSettings({ ...stored, customSites: [customSite({ enabled })] });
        expect(isHostnameEnabled(settings, 'chat.example.com')).toBe(enabled);

        const removed = applySiteSettingsChange(settings, { type: 'removeCustomSite', hostname: 'chat.example.com' }, 0);

        expect(isHostnameEnabled(removed, 'chat.example.com')).toBe(false);
        expect(enabledPlatforms(removed)).not.toContain('chat.example.com');
        expect(enabledHostnames(removed)).not.toContain('chat.example.com');
      }
    });

    it('keeps on a hostname kept from the list of an earlier release where no Custom site is removed (ticket My-Prompt-Manager-dx8)', () => {
      const settings = parseSiteSettings({ enabledSites: ['claude.ai', 'old-platform.example.com'], customSites: [customSite()] });

      const otherRemoved = applySiteSettingsChange(settings, { type: 'removeCustomSite', hostname: 'chat.example.com' }, 0);
      const noneRemoved = applySiteSettingsChange(settings, { type: 'removeCustomSite', hostname: 'old-platform.example.com' }, 0);

      expect(isHostnameEnabled(otherRemoved, 'old-platform.example.com')).toBe(true);
      expect(noneRemoved).toEqual(settings);
    });

    it('leaves the choice of the Platform when a Custom site at its host is removed from Site settings that were not read from storage', () => {
      const settings: SiteSettings = { platformChoices: { 'claude.ai': false }, customSites: [customSite({ hostname: 'claude.ai' })], debugMode: false };

      const removed = applySiteSettingsChange(settings, { type: 'removeCustomSite', hostname: 'claude.ai' }, 0);

      expect(removed).toEqual({ ...settings, customSites: [] });
    });
  });
});

describe('enabledCustomSite', () => {
  const on = customSite({ hostname: 'on.example.com' });
  const settings = parseSiteSettings({
    enabledSites: ['claude.ai'],
    customSites: [on, customSite({ hostname: 'off.example.com', enabled: false })]
  });

  it('is the Custom site of the hostname when it is on', () => {
    expect(enabledCustomSite(settings, 'on.example.com')).toEqual(on);
  });

  it.each([
    ['a Custom site that is off', 'off.example.com'],
    ['a Platform', 'claude.ai'],
    ['a site the user never added', 'news.example.com']
  ])('is null for %s', (_label, hostname) => {
    expect(enabledCustomSite(settings, hostname)).toBeNull();
  });
});

describe('enabledHostnames', () => {
  it('lists the Platforms that are on, then the Custom sites that are on', () => {
    const settings = parseSiteSettings({
      enabledSites: ['claude.ai', 'chatgpt.com'],
      customSites: [customSite({ hostname: 'on.example.com' }), customSite({ hostname: 'off.example.com', enabled: false })]
    });

    expect(enabledHostnames(settings)).toEqual(['claude.ai', 'chatgpt.com', 'on.example.com']);
  });
});

describe('readSiteSettings', () => {
  it('gives the defaults when storage holds no Site settings', async () => {
    expect(await readSiteSettings()).toEqual(defaultSiteSettings());
  });

  it('gives what storage holds, validated', async () => {
    const kept = customSite();
    await chrome.storage.local.set({
      [SITE_SETTINGS_KEY]: { platformChoices: { 'claude.ai': false }, customSites: [kept, { hostname: 'broken.example.com' }], debugMode: true }
    });

    expect(await readSiteSettings()).toEqual({ platformChoices: { 'claude.ai': false }, customSites: [kept], debugMode: true });
  });

  it('rejects when storage cannot be read, and never answers with the defaults', async () => {
    vi.mocked(getChromeMock().storage.local.get).mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(readSiteSettings()).rejects.toThrow('storage unavailable');
  });

  // My-Prompt-Manager-je37, AC3: a pick stored before the change is not rewritten. Its page address and
  // text stay on the device, where nothing reads the address and only the matcher reads the text; a
  // configuration code leaves both out (configurationEncoder.test.ts)
  it('reads a Custom site picked before je37 as stored, through the upgrade pass too: its page address and text are kept', async () => {
    const pickedBefore = customSite({
      positioning: {
        mode: 'custom',
        placement: 'before',
        selector: 'textarea[data-draft="Draft: merger closes Friday"]',
        fingerprint: {
          primary: { name: 'message' },
          secondary: { tagName: 'textarea', placeholder: 'Write a note' },
          content: { textContent: 'Draft: merger closes Friday', textHash: 'icuibp' },
          context: { parentTagName: 'div', siblingIndex: 0, siblingCount: 1, depth: 4 },
          attributes: { 'data-draft': 'Draft: merger closes Friday' },
          meta: { generatedAt: 1_760_000_000_000, url: 'https://chat.example.com/notes/42?draft=1#reply', confidence: 'high' }
        }
      }
    });
    // As a release before the Platform choices stored it: the upgrade pass writes it back
    await chrome.storage.local.set({ [SITE_SETTINGS_KEY]: { enabledSites: ['claude.ai'], customSites: [pickedBefore] } });

    expect(await upgradeStoredSiteSettings()).toBe(true);

    expect((await readSiteSettings()).customSites).toEqual([pickedBefore]);
    const stored = (await chrome.storage.local.get(SITE_SETTINGS_KEY))[SITE_SETTINGS_KEY] as { customSites: CustomSite[] };
    expect(stored.customSites).toEqual([pickedBefore]);
  });
});

describe('applySiteSettingsChange', () => {
  // Gemini and Copilot off, the other Platforms on by default
  const settings: SiteSettings = {
    platformChoices: { 'gemini.google.com': false, 'copilot.microsoft.com': false, 'm365.cloud.microsoft': false },
    customSites: [customSite({ hostname: 'on.example.com' })],
    debugMode: false
  };

  it('turns a Platform off as a choice of the user and leaves the others', () => {
    const after = applySiteSettingsChange(settings, { type: 'setPlatformEnabled', hostname: 'claude.ai', enabled: false }, 0);

    expect(after.platformChoices).toEqual({ ...settings.platformChoices, 'claude.ai': false });
    expect(isPlatformEnabled(after, 'claude.ai')).toBe(false);
    expect(isPlatformEnabled(after, 'chatgpt.com')).toBe(true);
  });

  it('turns a Platform back on as a choice of the user, however many times it is asked', () => {
    const on = applySiteSettingsChange(settings, { type: 'setPlatformEnabled', hostname: 'gemini.google.com', enabled: true }, 0);
    const again = applySiteSettingsChange(on, { type: 'setPlatformEnabled', hostname: 'gemini.google.com', enabled: true }, 0);

    expect(on.platformChoices['gemini.google.com']).toBe(true);
    expect(again).toEqual(on);
  });

  it('records no choice for a Platform already as asked, which keeps following its default', () => {
    expect(applySiteSettingsChange(settings, { type: 'setPlatformEnabled', hostname: 'claude.ai', enabled: true }, 0)).toBe(settings);
  });

  it('turns the Platforms linked to a Platform on and off with it', () => {
    const linked = getLinkedPlatformHostnames('copilot.microsoft.com');
    expect(linked.length).toBeGreaterThan(1);

    const on = applySiteSettingsChange(settings, { type: 'setPlatformEnabled', hostname: 'copilot.microsoft.com', enabled: true }, 0);
    const off = applySiteSettingsChange(on, { type: 'setPlatformEnabled', hostname: 'copilot.microsoft.com', enabled: false }, 0);

    for (const hostname of linked) {
      expect(isPlatformEnabled(on, hostname)).toBe(true);
      expect(isPlatformEnabled(off, hostname)).toBe(false);
    }
  });

  it('adds a Custom site, dated now', () => {
    const { dateAdded: _dateAdded, ...site } = customSite({ hostname: 'new.example.com' });

    const after = applySiteSettingsChange(settings, { type: 'addCustomSite', site }, 42);

    expect(after.customSites).toEqual([settings.customSites[0], { ...site, dateAdded: 42 }]);
  });

  it('replaces the Custom site of the same hostname when told to', () => {
    const { dateAdded: _dateAdded, ...site } = customSite({ hostname: 'on.example.com', displayName: 'Renamed' });

    const after = applySiteSettingsChange(settings, { type: 'addCustomSite', site, replace: true }, 42);

    expect(after.customSites).toEqual([{ ...site, dateAdded: 42 }]);
  });

  // My-Prompt-Manager-w52f, ADR-001 "Custom site names": the one write both ways of adding a site go through
  it('cleans the name and the description of a Custom site it adds of Hidden characters and of the spaces around them', () => {
    const site = {
      hostname: 'new.example.com',
      displayName: ' \u202ENew\u200B site ',
      enabled: true,
      positioning: { mode: 'custom' as const, selector: '#composer', placement: 'after' as const, description: '\uFEFFBy the\u2066 composer ' }
    };

    const added = applySiteSettingsChange(settings, { type: 'addCustomSite', site }, 42).customSites.at(-1);

    expect(added).toEqual({
      ...site,
      displayName: 'New site',
      positioning: { ...site.positioning, description: 'By the composer' },
      dateAdded: 42
    });
  });

  it('a name that the cleaning empties is the hostname, since a stored site with no name is left out at the read; a description it empties is none', () => {
    const site = {
      hostname: 'new.example.com',
      displayName: '\u200B \u202E',
      enabled: true,
      positioning: { mode: 'custom' as const, selector: '#composer', placement: 'after' as const, description: '\u200B' }
    };

    const after = applySiteSettingsChange(settings, { type: 'addCustomSite', site }, 42);

    expect(after.customSites.at(-1)).toMatchObject({ displayName: 'new.example.com' });
    expect(after.customSites.at(-1)?.positioning).toEqual({ mode: 'custom', selector: '#composer', placement: 'after' });
    expect(parseSiteSettings(after).customSites).toHaveLength(after.customSites.length);
  });

  it('leaves the name of a Custom site already stored as it is, whatever is changed', () => {
    const stored = { ...settings, customSites: [customSite({ hostname: 'on.example.com', displayName: 'On\u200B' })] };
    const { dateAdded: _dateAdded, ...site } = customSite({ hostname: 'new.example.com' });

    expect(applySiteSettingsChange(stored, { type: 'addCustomSite', site }, 42).customSites[0].displayName).toBe('On\u200B');
    expect(
      applySiteSettingsChange(stored, { type: 'setCustomSiteEnabled', hostname: 'on.example.com', enabled: false }, 0).customSites[0].displayName
    ).toBe('On\u200B');
  });

  it('turns a Custom site off, and removes one', () => {
    const off = applySiteSettingsChange(settings, { type: 'setCustomSiteEnabled', hostname: 'on.example.com', enabled: false }, 0);
    const removed = applySiteSettingsChange(settings, { type: 'removeCustomSite', hostname: 'on.example.com' }, 0);

    expect(off.customSites).toEqual([{ ...settings.customSites[0], enabled: false }]);
    expect(removed.customSites).toEqual([]);
  });

  it('sets the debug switch and touches nothing else', () => {
    expect(applySiteSettingsChange(settings, { type: 'setDebugMode', enabled: true }, 0)).toEqual({ ...settings, debugMode: true });
  });

  it('resets to the defaults', () => {
    expect(applySiteSettingsChange(settings, { type: 'reset' }, 0)).toEqual(defaultSiteSettings());
  });

  it('leaves the settings it was given as they were', () => {
    const before = structuredClone(settings);

    applySiteSettingsChange(settings, { type: 'setPlatformEnabled', hostname: 'claude.ai', enabled: false }, 0);
    applySiteSettingsChange(settings, { type: 'removeCustomSite', hostname: 'on.example.com' }, 0);

    expect(settings).toEqual(before);
  });
});

describe('changeSiteSettings', () => {
  // The in-memory storage of the test setup, kept to put back after a read made to fail
  const readStorage = vi.mocked(chrome.storage.local.get).getMockImplementation() as never;
  const stored = async (): Promise<unknown> => (await chrome.storage.local.get([SITE_SETTINGS_KEY]))[SITE_SETTINGS_KEY];
  const store = (settings: unknown) => chrome.storage.local.set({ [SITE_SETTINGS_KEY]: settings });

  it('applies the change to what storage holds and resolves with the result', async () => {
    await store({ platformChoices: { 'gemini.google.com': false }, customSites: [], debugMode: true });

    const settings = await changeSiteSettings({ type: 'setPlatformEnabled', hostname: 'claude.ai', enabled: false });

    expect(settings).toEqual({ platformChoices: { 'gemini.google.com': false, 'claude.ai': false }, customSites: [], debugMode: true });
    expect(parseSiteSettings(await stored())).toEqual(settings);
  });

  it('starts from no choice when nothing is stored, and stores only the choice made', async () => {
    await changeSiteSettings({ type: 'setPlatformEnabled', hostname: 'chatgpt.com', enabled: false });

    // The list an earlier release reads holds the hosts it knows: not the hosts to grant, which follow their Platform
    const listed = getDefaultEnabledPlatforms().filter((hostname) => hostname !== 'chatgpt.com' && !allHostsToGrant().includes(hostname));
    expect(getDefaultEnabledPlatforms()).toEqual(expect.arrayContaining(['copilot.com', 'copilot.cloud.microsoft']));
    expect(await stored()).toEqual({
      platformChoices: { 'chatgpt.com': false },
      customSites: [],
      debugMode: false,
      enabledSites: listed,
      enabledSitesWritten: listed
    });
  });

  it('stores beside the Platform choices the list of the Platforms that are on, which a rollback to an earlier release reads', async () => {
    await store({ enabledSites: ['claude.ai', 'chatgpt.com'], customSites: [], debugMode: false });

    await changeSiteSettings({ type: 'setPlatformEnabled', hostname: 'gemini.google.com', enabled: true });

    // An earlier release reads only this list: the Platforms the user turned off stay off there
    expect(await stored()).toMatchObject({ enabledSites: ['claude.ai', 'chatgpt.com', 'gemini.google.com'] });
  });

  it('leaves off the list for a rollback the hostname of a Custom site, which an earlier release would turn on whatever its switch', async () => {
    // v1.9.0 turns on a hostname of the list, or a Custom site that is on
    await store({ platformChoices: { 'off.example.com': true }, customSites: [customSite({ hostname: 'off.example.com', enabled: false })], debugMode: false });

    await changeSiteSettings({ type: 'setDebugMode', enabled: true });

    // Nor the hosts to grant, which follow their Platform
    const listed = getDefaultEnabledPlatforms().filter((hostname) => !allHostsToGrant().includes(hostname));
    expect(await stored()).toMatchObject({ enabledSites: listed, enabledSitesWritten: listed });
  });

  it('stores the host of a removed Custom site off, and off the list for a rollback, whatever Platform choice its hostname kept (ticket My-Prompt-Manager-hg2b)', async () => {
    await store({ platformChoices: { 'off.example.com': true }, customSites: [customSite({ hostname: 'off.example.com', enabled: false })], debugMode: false });

    const settings = await changeSiteSettings({ type: 'removeCustomSite', hostname: 'off.example.com' });

    expect(isHostnameEnabled(settings, 'off.example.com')).toBe(false);
    expect(isHostnameEnabled(parseSiteSettings(await stored()), 'off.example.com')).toBe(false);
    expect(enabledHostnames(parseSiteSettings(await stored()))).toEqual(getDefaultEnabledPlatforms());
    // The list for a rollback leaves out the hosts to grant, which follow their Platform
    const listed = getDefaultEnabledPlatforms().filter((hostname) => !allHostsToGrant().includes(hostname));
    expect(await stored()).toMatchObject({ enabledSites: listed, enabledSitesWritten: listed });
  });

  // A Platform choice for a Custom site's hostname changes nothing while the site is there: its own
  // switch decides. But v1.9.0, after a rollback, removes the site and saves the Platform choices
  // back as they were, so a stored choice would turn the host on once updated again (ticket
  // My-Prompt-Manager-y0bh)
  describe('after a rollback to v1.9.0, which removes a Custom site and keeps the Platform choices as they were', () => {
    const HOST = 'stale.example.com';
    const storedChoices = async () => ((await stored()) as { platformChoices: Record<string, boolean> }).platformChoices;

    // What v1.9.0 does: SettingsView's loadSettings spreads the stored object over its defaults (the
    // stored object holds the list, so its default list is not used), and handleRemoveCustomSite
    // drops the site from the Custom sites, leaves the list of the Platforms that were on as it was,
    // and saves the whole object back
    const removeInVersion190 = async (hostname: string) => {
      const loaded = { customSites: [], debugMode: false, floatingFallback: true, ...((await stored()) as Record<string, unknown>) };
      await store({ ...loaded, customSites: (loaded.customSites as CustomSite[]).filter((site) => site.hostname !== hostname) });
    };

    it.each([
      ['a change made on a store that holds it', async (site: CustomSite) => {
        await store({ platformChoices: { [HOST]: true }, customSites: [site], debugMode: false });
        await changeSiteSettings({ type: 'setDebugMode', enabled: true });
      }],
      ['the upgrade pass, on the list of an earlier release that holds the hostname', async (site: CustomSite) => {
        await store({ enabledSites: ['claude.ai', HOST], customSites: [site], debugMode: false });
        expect(await upgradeStoredSiteSettings()).toBe(true);
      }],
      ['the Custom site added at a hostname the list of an earlier release kept on (ticket My-Prompt-Manager-dx8)', async (site: CustomSite) => {
        await store({ enabledSites: ['claude.ai', HOST], customSites: [], debugMode: false });
        const { dateAdded: _dateAdded, ...added } = site;
        await changeSiteSettings({ type: 'addCustomSite', site: added });
      }]
    ])('leaves the host off once v1.9.0 removed the Custom site, switched on or off, from what this release stored after %s', async (_label, writeHere) => {
      for (const enabled of [false, true]) {
        await writeHere(customSite({ hostname: HOST, enabled }));
        expect(isHostnameEnabled(await readSiteSettings(), HOST)).toBe(enabled);
        expect(await storedChoices()).not.toHaveProperty([HOST]);

        await removeInVersion190(HOST);
        // Updated again: the service worker runs the upgrade pass, then reads the Site settings
        await upgradeStoredSiteSettings();
        const settings = await readSiteSettings();

        expect(isHostnameEnabled(settings, HOST)).toBe(false);
        expect(enabledHostnames(settings)).not.toContain(HOST);
      }
    });

    it('resolves with the Site settings as it stored them, without that choice', async () => {
      await store({ platformChoices: { [HOST]: true, 'claude.ai': false }, customSites: [customSite({ hostname: HOST })], debugMode: false });

      const settings = await changeSiteSettings({ type: 'setDebugMode', enabled: true });

      expect(settings.platformChoices).toEqual({ 'claude.ai': false });
      expect(await readSiteSettings()).toEqual(settings);
    });

    it('writes nothing for a change that changes nothing, on a store that holds such a choice', async () => {
      await store({ platformChoices: { [HOST]: true }, customSites: [customSite({ hostname: HOST })], debugMode: false });
      vi.mocked(chrome.storage.local.set).mockClear();

      await changeSiteSettings({ type: 'setCustomSiteEnabled', hostname: HOST, enabled: true });

      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('keeps on a hostname an earlier release kept on where no Custom site is (ticket My-Prompt-Manager-dx8)', async () => {
      await store({ enabledSites: ['claude.ai', 'old-platform.example.com'], customSites: [customSite({ hostname: HOST })], debugMode: false });
      expect(await upgradeStoredSiteSettings()).toBe(true);
      expect(await storedChoices()).toHaveProperty(['old-platform.example.com'], true);

      await removeInVersion190(HOST);
      const settings = await readSiteSettings();

      expect(isHostnameEnabled(settings, 'old-platform.example.com')).toBe(true);
      expect(enabledHostnames(settings)).toContain('old-platform.example.com');
    });

    it('keeps the choice of a Platform, even with a Custom site added at its host', async () => {
      await store({ platformChoices: { 'claude.ai': false }, customSites: [], debugMode: false });

      // Settings refuses such a site, and parseSiteSettings drops it: the Platform's switch decides
      await changeSiteSettings({ type: 'addCustomSite', site: { hostname: 'claude.ai', displayName: 'Claude', enabled: true } });

      expect(await storedChoices()).toEqual({ 'claude.ai': false });
      expect(isHostnameEnabled(await readSiteSettings(), 'claude.ai')).toBe(false);
    });

    // 2.0.0 and 2.0.1 wrote the Platform choices as they were, and put a hostname with a choice
    // turned on on the list for a rollback, a Custom site's included; v1.9.0 keeps both when, after a
    // rollback, it adds a Custom site at a hostname of its list that is no Platform's. The upgrade
    // pass writes a store with such a choice or list entry back without them, once (ticket
    // My-Prompt-Manager-rxpt)
    describe('on a store with a Platform choice or a list entry at the Custom site\'s host', () => {
      // The Platform choices v2.0.1's upgrade pass wrote for the list ['claude.ai'] of v1.9.0
      const claudeOnly = Object.fromEntries(PLATFORMS_OF_THE_ENABLED_LIST.map((hostname) => [hostname, hostname === 'claude.ai']));

      // What v1.9.0 does when its user turns a Platform off: it changes the list and saves the whole object back
      const switchOffInVersion190 = async (hostname: string) => {
        const loaded: Record<string, unknown> = { customSites: [], debugMode: false, floatingFallback: true, ...((await stored()) as Record<string, unknown>) };
        await store({ ...loaded, enabledSites: (loaded.enabledSites as string[]).filter((listed) => listed !== hostname) });
      };

      const STORES_TO_REWRITE: Array<[string, (site: CustomSite) => Record<string, unknown>]> = [
        // What v2.0.1's real upgrade pass (git show v2.0.1:src/services/siteSettings.ts) wrote for the
        // list ['claude.ai', HOST] of v1.9.0 with a Custom site at HOST
        ['a choice turned on and a list entry, as 2.0.1 wrote a list of v1.9.0 that held the hostname', (site) => ({
          platformChoices: { ...claudeOnly, [HOST]: true },
          customSites: [site],
          debugMode: false,
          enabledSites: ['claude.ai', HOST],
          enabledSitesWritten: ['claude.ai', HOST]
        })],
        // Not what 2.0.1 writes: its Settings switches only the Platform rows, and its list holds such
        // a hostname only while its choice is on. Each of these two shapes tests one half of the check alone
        ['a choice turned off and no list entry (the check of the Platform choices alone)', (site) => ({
          platformChoices: { ...claudeOnly, [HOST]: false },
          customSites: [site],
          debugMode: false,
          enabledSites: ['claude.ai'],
          enabledSitesWritten: ['claude.ai']
        })],
        ['a list entry and no choice (the check of the list alone)', (site) => ({
          platformChoices: claudeOnly,
          customSites: [site],
          debugMode: false,
          enabledSites: ['claude.ai', HOST],
          enabledSitesWritten: ['claude.ai', HOST]
        })]
      ];

      it.each(STORES_TO_REWRITE)('rewrites %s once, without them, and what the extension works on stays as it was', async (_label, storeOf) => {
        for (const enabled of [false, true]) {
          await store(storeOf(customSite({ hostname: HOST, enabled })));
          const before = await readSiteSettings();

          expect(await upgradeStoredSiteSettings()).toBe(true);

          expect(await stored()).toEqual({
            platformChoices: claudeOnly,
            customSites: [customSite({ hostname: HOST, enabled })],
            debugMode: false,
            enabledSites: ['claude.ai'],
            enabledSitesWritten: ['claude.ai']
          });
          const after = await readSiteSettings();
          expect(isHostnameEnabled(after, HOST)).toBe(enabled);
          expect(enabledHostnames(after)).toEqual(enabledHostnames(before));
          expect(await upgradeStoredSiteSettings()).toBe(false);
        }
      });

      it.each(STORES_TO_REWRITE)(
        'leaves the host off once updated to this release, rolled back to v1.9.0, which removed the Custom site, switched on or off, and updated again, on %s',
        async (_label, storeOf) => {
          // In v1.9.0, the Custom site removed alone, or then a Platform turned off, which changes the list
          for (const platformTurnedOffThere of [false, true]) {
            for (const enabled of [false, true]) {
              await store(storeOf(customSite({ hostname: HOST, enabled })));
              // Updated to this release: the service worker runs the upgrade pass
              await upgradeStoredSiteSettings();

              await removeInVersion190(HOST);
              if (platformTurnedOffThere) {
                await switchOffInVersion190('claude.ai');
              }
              await upgradeStoredSiteSettings();
              const settings = await readSiteSettings();

              expect(isHostnameEnabled(settings, HOST)).toBe(false);
              expect(enabledHostnames(settings)).not.toContain(HOST);
            }
          }
        }
      );

      it('rewrites once a store where v1.9.0 added a Custom site at a hostname this release kept on from its list, and a later removal there leaves the host off', async () => {
        const KEPT = 'old-platform.example.com';
        // What v1.9.0 does: SiteIntegrationSection's handleAddSite refuses only a Platform's hostname
        // or a Custom site's, and SettingsView's handleAddCustomSite appends the site and saves the
        // whole object back; its switch is then on, or turned off with handleCustomSiteToggle, which
        // also saves the whole object back
        const addInVersion190 = async (site: CustomSite) => {
          const loaded: Record<string, unknown> = { customSites: [], debugMode: false, floatingFallback: true, ...((await stored()) as Record<string, unknown>) };
          await store({ ...loaded, customSites: [...(loaded.customSites as CustomSite[]), site] });
        };

        for (const enabled of [false, true]) {
          // A list of v1.9.0, updated to this release: the hostname that is no Platform's is kept on,
          // in the Platform choices and on the list (ticket My-Prompt-Manager-dx8)
          await store({ enabledSites: ['claude.ai', KEPT], customSites: [], debugMode: false });
          expect(await upgradeStoredSiteSettings()).toBe(true);
          expect(await stored()).toMatchObject({ enabledSites: ['claude.ai', KEPT], enabledSitesWritten: ['claude.ai', KEPT] });

          // Rolled back to v1.9.0, which adds a Custom site there; updated again
          await addInVersion190(customSite({ hostname: KEPT, enabled }));
          const before = await readSiteSettings();
          expect(isHostnameEnabled(before, KEPT)).toBe(enabled);
          expect(await upgradeStoredSiteSettings()).toBe(true);

          expect(await storedChoices()).toEqual(claudeOnly);
          expect(await stored()).toMatchObject({ enabledSites: ['claude.ai'], enabledSitesWritten: ['claude.ai'] });
          expect(enabledHostnames(await readSiteSettings())).toEqual(enabledHostnames(before));
          expect(await upgradeStoredSiteSettings()).toBe(false);

          // Rolled back to v1.9.0 again, which removes the Custom site; updated again
          await removeInVersion190(KEPT);
          await upgradeStoredSiteSettings();
          const settings = await readSiteSettings();

          expect(isHostnameEnabled(settings, KEPT)).toBe(false);
          expect(enabledHostnames(settings)).not.toContain(KEPT);
        }
      });

      it.each([
        ['a store 2.0.1 wrote with a Custom site and nothing at its host', {
          platformChoices: claudeOnly,
          customSites: [customSite({ hostname: HOST })],
          debugMode: false,
          enabledSites: ['claude.ai'],
          enabledSitesWritten: ['claude.ai']
        }],
        ['a choice for a hostname an earlier release kept on, where no Custom site is (ticket My-Prompt-Manager-dx8)', {
          platformChoices: { ...claudeOnly, 'old-platform.example.com': true },
          customSites: [customSite({ hostname: HOST })],
          debugMode: false,
          enabledSites: ['claude.ai', 'old-platform.example.com'],
          enabledSitesWritten: ['claude.ai', 'old-platform.example.com']
        }],
        ['the choice of a Platform, with a Custom site stored at its host', {
          platformChoices: { 'claude.ai': false },
          customSites: [customSite({ hostname: 'claude.ai' })],
          debugMode: false,
          enabledSites: getDefaultEnabledPlatforms().filter((hostname) => hostname !== 'claude.ai'),
          enabledSitesWritten: getDefaultEnabledPlatforms().filter((hostname) => hostname !== 'claude.ai')
        }]
      ])('writes nothing on %s', async (_label, value) => {
        await store(value);
        vi.mocked(chrome.storage.local.set).mockClear();

        expect(await upgradeStoredSiteSettings()).toBe(false);

        expect(chrome.storage.local.set).not.toHaveBeenCalled();
        expect(await stored()).toEqual(value);
      });

      it('writes nothing on a store this release wrote, with Custom sites switched on and off and Platform choices', async () => {
        await changeSiteSettings({ type: 'setPlatformEnabled', hostname: 'chatgpt.com', enabled: false });
        for (const [hostname, enabled] of [[HOST, false], ['on.example.com', true]] as const) {
          await changeSiteSettings({ type: 'addCustomSite', site: { hostname, displayName: 'Example chat', enabled } });
        }
        const value = await stored();
        vi.mocked(chrome.storage.local.set).mockClear();

        expect(await upgradeStoredSiteSettings()).toBe(false);

        expect(chrome.storage.local.set).not.toHaveBeenCalled();
        expect(await stored()).toEqual(value);
      });
    });
  });

  it('writes a store of an earlier release, the list of the Platforms that were on, as Platform choices on its next change', async () => {
    await store({ enabledSites: ['claude.ai', 'chatgpt.com'], customSites: [], debugMode: false });

    await changeSiteSettings({ type: 'setPlatformEnabled', hostname: 'claude.ai', enabled: false });

    const after = parseSiteSettings(await stored());
    expect(await stored()).toHaveProperty('platformChoices');
    expect(enabledPlatforms(after)).toEqual(['chatgpt.com']);
  });

  // My-Prompt-Manager-uml4: the surface that adds the site shows the sites as it last read them, so only the
  // read made under the lock knows of one another surface has just added
  it('refuses to add a Custom site at a hostname another surface has added, unless told to replace it, and leaves it as it was', async () => {
    const theirs = customSite({ displayName: 'Theirs', positioning: { mode: 'custom', selector: '#picked', placement: 'after' } });
    await store({ platformChoices: {}, customSites: [theirs], debugMode: false });
    const before = await stored();
    const { dateAdded: _dateAdded, positioning: _positioning, ...mine } = { ...theirs, displayName: 'Mine' };

    const refused = await changeSiteSettings({ type: 'addCustomSite', site: mine }).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(CustomSiteExistsError);
    expect(await stored()).toEqual(before);

    const saved = await changeSiteSettings({ type: 'addCustomSite', site: mine, replace: true });
    expect(saved.customSites).toEqual([{ ...mine, dateAdded: expect.any(Number) as number }]);
  });

  // My-Prompt-Manager-uml4 with My-Prompt-Manager-w52f: a site is known by its hostname, never by its name, and
  // only one that is added is cleaned
  it('a name that is, once cleaned, the one another surface has just added: refused at its hostname, cleaned when told to replace it, and a site of its own at another hostname', async () => {
    const theirs = customSite({ displayName: 'Team chat' });
    await store({ platformChoices: {}, customSites: [theirs], debugMode: false });
    const before = await stored();
    const { dateAdded: _dateAdded, ...site } = customSite({
      displayName: ' \u202ETeam\u200B chat ',
      positioning: { mode: 'custom', selector: '#composer', placement: 'after', description: '\u200BBy the composer' }
    });
    const dated = { dateAdded: expect.any(Number) as number };

    const refused = await changeSiteSettings({ type: 'addCustomSite', site }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(CustomSiteExistsError);
    expect(await stored()).toEqual(before);

    const elsewhere = await changeSiteSettings({ type: 'addCustomSite', site: { ...site, hostname: 'other.example.com' } });
    expect(elsewhere.customSites.map(({ hostname, displayName }) => [hostname, displayName])).toEqual([['chat.example.com', 'Team chat'], ['other.example.com', 'Team chat']]);

    const replaced = await changeSiteSettings({ type: 'addCustomSite', site, replace: true });
    expect(replaced.customSites).toContainEqual({ ...site, displayName: 'Team chat', positioning: { ...site.positioning, description: 'By the composer' }, ...dated });
    expect(replaced.customSites).toHaveLength(2);
  });

  it('two surfaces adding a site of one hostname at once: the first is kept, the second refused', async () => {
    await store({ platformChoices: {}, customSites: [], debugMode: false });
    const { dateAdded: _dateAdded, ...site } = customSite();

    const [first, second] = await Promise.allSettled([
      changeSiteSettings({ type: 'addCustomSite', site: { ...site, displayName: 'First' } }),
      changeSiteSettings({ type: 'addCustomSite', site: { ...site, displayName: 'Second' } })
    ]);

    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({ status: 'rejected', reason: expect.any(CustomSiteExistsError) as CustomSiteExistsError });
    expect(await stored()).toMatchObject({ customSites: [{ displayName: 'First' }] });
  });

  it('loses neither change when two surfaces change the Site settings at once', async () => {
    await store({ platformChoices: {}, customSites: [], debugMode: false });
    const { dateAdded: _dateAdded, ...site } = customSite();

    await Promise.all([
      changeSiteSettings({ type: 'setPlatformEnabled', hostname: 'claude.ai', enabled: false }),
      changeSiteSettings({ type: 'addCustomSite', site }),
      changeSiteSettings({ type: 'setDebugMode', enabled: true })
    ]);

    expect(await stored()).toMatchObject({ platformChoices: { 'claude.ai': false }, customSites: [site], debugMode: true });
  });

  it('refuses the change and leaves storage untouched when storage cannot be read', async () => {
    const before = { platformChoices: { 'chatgpt.com': false }, customSites: [], debugMode: false };
    await store(before);
    vi.mocked(chrome.storage.local.set).mockClear();
    vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(changeSiteSettings({ type: 'setPlatformEnabled', hostname: 'chatgpt.com', enabled: true })).rejects.toThrow('storage unavailable');

    expect(chrome.storage.local.set).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
  });

  it('rejects when storage refuses the write', async () => {
    const before = { platformChoices: {}, customSites: [], debugMode: false };
    await store(before);
    vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(new Error('quota'));

    await expect(changeSiteSettings({ type: 'setDebugMode', enabled: true })).rejects.toThrow('quota');

    expect(await stored()).toEqual(before);
  });

  it('writes nothing for a change that changes nothing', async () => {
    await store({ platformChoices: {}, customSites: [], debugMode: false });
    vi.mocked(chrome.storage.local.set).mockClear();

    await changeSiteSettings({ type: 'setPlatformEnabled', hostname: 'claude.ai', enabled: true });

    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  // My-Prompt-Manager-tvd: the content script follows the key in storage, so no tab is listed or told
  it.each([
    ['a Platform switch', { type: 'setPlatformEnabled', hostname: 'claude.ai', enabled: false }],
    ['a Custom site added', { type: 'addCustomSite', site: { hostname: 'new.example.com', displayName: 'Example chat', enabled: true } }],
    ['a Custom site turned off', { type: 'setCustomSiteEnabled', hostname: 'chat.example.com', enabled: false }],
    ['a Custom site removed', { type: 'removeCustomSite', hostname: 'chat.example.com' }],
    ['the debug switch', { type: 'setDebugMode', enabled: true }],
    ['a reset', { type: 'reset' }]
  ] as const)('lists no tab and sends no message for %s', async (_label, change) => {
    await store({ platformChoices: {}, customSites: [customSite()], debugMode: false });

    await changeSiteSettings(change);

    expect(chrome.tabs.query).not.toHaveBeenCalled();
    expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
  });

  describe('reset', () => {
    it('leaves nothing stored and resolves with the defaults', async () => {
      await store({ platformChoices: {}, customSites: [customSite()], debugMode: true });

      const settings = await changeSiteSettings({ type: 'reset' });

      expect(settings).toEqual(defaultSiteSettings());
      expect(await chrome.storage.local.get(null)).not.toHaveProperty(SITE_SETTINGS_KEY);
    });

    it('works on a store that cannot be read, since it reads nothing', async () => {
      await store({ platformChoices: {}, customSites: [customSite()], debugMode: true });
      vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(new Error('storage unavailable'));

      await expect(changeSiteSettings({ type: 'reset' })).resolves.toEqual(defaultSiteSettings());

      vi.mocked(chrome.storage.local.get).mockReset().mockImplementation(readStorage);
      expect(await chrome.storage.local.get(null)).not.toHaveProperty(SITE_SETTINGS_KEY);
    });

    it('removes a stored copy of the defaults, which would miss a Platform added later', async () => {
      await store(defaultSiteSettings());

      await changeSiteSettings({ type: 'reset' });

      expect(await chrome.storage.local.get(null)).not.toHaveProperty(SITE_SETTINGS_KEY);
    });
  });

  it('does not write the Site settings back after Clear All Data asked for while the change was reading them', async () => {
    await store({ platformChoices: {}, customSites: [customSite()], debugMode: false });
    // The change has read the Site settings and is paused before it writes, as in another surface
    const get = vi.mocked(chrome.storage.local.get);
    const readNow = get.getMockImplementation() as unknown as (keys: unknown) => Promise<Record<string, unknown>>;
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => { resume = resolve; });
    get.mockImplementationOnce((async (keys: unknown) => {
      const result = await readNow(keys);
      await paused;
      return result;
    }) as never);

    const changed = changeSiteSettings({ type: 'setCustomSiteEnabled', hostname: 'chat.example.com', enabled: false });
    const cleared = StorageManager.getInstance().clearAllData();
    await new Promise((resolve) => setTimeout(resolve, 0));
    resume();
    await Promise.all([changed, cleared]);

    // Clear All Data waited for the change to finish, then cleared what it wrote
    expect(await chrome.storage.local.get(null)).toEqual({});
  });
});

describe('onSiteSettingsChanged', () => {
  it('follows every change of the stored Site settings, and stops when asked', async () => {
    const seen: SiteSettings[] = [];
    const stop = onSiteSettingsChanged((settings) => seen.push(settings));

    const changed = await changeSiteSettings({ type: 'setDebugMode', enabled: true });
    await chrome.storage.local.set({ prompts: [] });
    await chrome.storage.local.clear();
    stop();
    await changeSiteSettings({ type: 'setDebugMode', enabled: true });

    expect(seen).toEqual([changed, defaultSiteSettings()]);
  });
});
