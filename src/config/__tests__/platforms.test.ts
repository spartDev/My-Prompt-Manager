import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  allHostsToGrant,
  COPILOT_REDIRECT_HOSTNAME,
  getAllHostnamePatterns,
  getAllSupportedHostnames,
  getDefaultEnabledPlatforms,
  getLinkedPlatformHostnames,
  getPlatformByHostname,
  getPlatformById,
  getPlatformsByPriority,
  hostsToGrant,
  isHostnameSupported,
  isHostToGrant,
  isManifestHost,
  M365_WORK_ACCOUNT_HOSTNAME,
  SUPPORTED_PLATFORMS
} from '../platforms';

describe('Copilot Platform Configuration', () => {
  it('should include copilot in SUPPORTED_PLATFORMS', () => {
    expect(SUPPORTED_PLATFORMS.copilot).toBeDefined();
    expect(SUPPORTED_PLATFORMS.copilot.id).toBe('copilot');
    expect(SUPPORTED_PLATFORMS.copilot.hostname).toBe('copilot.microsoft.com');
  });

  it('should have correct priority (80)', () => {
    expect(SUPPORTED_PLATFORMS.copilot.priority).toBe(80);
  });

  it('should be enabled by default', () => {
    expect(SUPPORTED_PLATFORMS.copilot.defaultEnabled).toBe(true);
  });

  it('should have correct selectors', () => {
    const selectors = SUPPORTED_PLATFORMS.copilot.selectors;
    expect(selectors).toContain('textarea[data-testid="composer-input"]');
    expect(selectors).toContain('textarea#userInput');
    expect(selectors).toContain('textarea[placeholder*="Message"]');
  });

  it('should use CopilotStrategy', () => {
    expect(SUPPORTED_PLATFORMS.copilot.strategyClass).toBe('CopilotStrategy');
  });

  it('should be included in default enabled platforms', () => {
    const defaultPlatforms = getDefaultEnabledPlatforms();
    expect(defaultPlatforms).toContain('copilot.microsoft.com');
  });

  it('should be detectable by hostname', () => {
    expect(isHostnameSupported('copilot.microsoft.com')).toBe(true);
  });

  it('should match hostname patterns', () => {
    const patterns = getAllHostnamePatterns();
    expect(patterns).toContain('copilot.microsoft');
  });

  it('should be retrievable by hostname', () => {
    const platform = getPlatformByHostname('copilot.microsoft.com');
    expect(platform).toBeDefined();
    expect(platform?.id).toBe('copilot');
  });

  it('should be retrievable by ID', () => {
    const platform = getPlatformById('copilot');
    expect(platform).toBeDefined();
    expect(platform?.hostname).toBe('copilot.microsoft.com');
  });

  it('should define iconMethod for custom Copilot icon styling', () => {
    expect(SUPPORTED_PLATFORMS.copilot.iconMethod).toBe('createCopilotIcon');
  });

  it('should be included in all supported hostnames', () => {
    const hostnames = getAllSupportedHostnames();
    expect(hostnames).toContain('copilot.microsoft.com');
  });

  it('should be correctly sorted by priority', () => {
    const platforms = getPlatformsByPriority();
    const copilotIndex = platforms.findIndex(p => p.id === 'copilot');
    const perplexityIndex = platforms.findIndex(p => p.id === 'perplexity');

    // Copilot (80) should be after Gemini/Mistral (85)
    const geminiIndex = platforms.findIndex(p => p.id === 'gemini');
    expect(copilotIndex).toBeGreaterThan(geminiIndex);

    // Copilot and Perplexity both have priority 80, order depends on object iteration
    expect(Math.abs(copilotIndex - perplexityIndex)).toBeLessThanOrEqual(1);
  });
});

describe('Platform Configuration - General', () => {
  it('should have 7 total platforms', () => {
    const platformKeys = Object.keys(SUPPORTED_PLATFORMS);
    expect(platformKeys).toHaveLength(7);
    expect(platformKeys).toContain('claude');
    expect(platformKeys).toContain('chatgpt');
    expect(platformKeys).toContain('gemini');
    expect(platformKeys).toContain('mistral');
    expect(platformKeys).toContain('perplexity');
    expect(platformKeys).toContain('copilot');
    expect(platformKeys).toContain('m365copilot');
  });

  it('should have all platforms with required fields', () => {
    Object.values(SUPPORTED_PLATFORMS).forEach(platform => {
      expect(platform.id).toBeDefined();
      expect(platform.hostname).toBeDefined();
      expect(platform.displayName).toBeDefined();
      expect(platform.priority).toBeGreaterThan(0);
      expect(typeof platform.defaultEnabled).toBe('boolean');
      expect(Array.isArray(platform.selectors)).toBe(true);
      expect(platform.selectors.length).toBeGreaterThan(0);
      expect(platform.strategyClass).toBeDefined();
    });
  });

  it('should configure icon methods for platforms with custom UI', () => {
    expect(SUPPORTED_PLATFORMS.mistral.iconMethod).toBe('createMistralIcon');
    expect(SUPPORTED_PLATFORMS.gemini.iconMethod).toBe('createGeminiIcon');
    expect(SUPPORTED_PLATFORMS.copilot.iconMethod).toBe('createCopilotIcon');
  });
});

describe('Platform Linking Configuration', () => {
  it('should configure copilot with linkedPlatforms to m365copilot', () => {
    expect(SUPPORTED_PLATFORMS.copilot.linkedPlatforms).toBeDefined();
    expect(SUPPORTED_PLATFORMS.copilot.linkedPlatforms).toEqual(['m365copilot']);
  });

  it('should configure m365copilot with linkedPlatforms to copilot', () => {
    expect(SUPPORTED_PLATFORMS.m365copilot.linkedPlatforms).toBeDefined();
    expect(SUPPORTED_PLATFORMS.m365copilot.linkedPlatforms).toEqual(['copilot']);
  });

  it('should have bidirectional relationship between copilot platforms', () => {
    const copilotLinks = SUPPORTED_PLATFORMS.copilot.linkedPlatforms || [];
    const m365Links = SUPPORTED_PLATFORMS.m365copilot.linkedPlatforms || [];

    expect(copilotLinks).toContain('m365copilot');
    expect(m365Links).toContain('copilot');
  });

  it('should not configure linkedPlatforms for non-linked platforms', () => {
    expect(SUPPORTED_PLATFORMS.claude.linkedPlatforms).toBeUndefined();
    expect(SUPPORTED_PLATFORMS.chatgpt.linkedPlatforms).toBeUndefined();
    expect(SUPPORTED_PLATFORMS.gemini.linkedPlatforms).toBeUndefined();
    expect(SUPPORTED_PLATFORMS.mistral.linkedPlatforms).toBeUndefined();
    expect(SUPPORTED_PLATFORMS.perplexity.linkedPlatforms).toBeUndefined();
  });
});

describe('getLinkedPlatformHostnames', () => {
  it('should return every Copilot host when given copilot.microsoft.com', () => {
    expect(getLinkedPlatformHostnames('copilot.microsoft.com'))
      .toEqual(['copilot.microsoft.com', 'copilot.com', 'm365.cloud.microsoft', 'copilot.cloud.microsoft']);
  });

  it('should return every Copilot host when given m365.cloud.microsoft', () => {
    expect(getLinkedPlatformHostnames('m365.cloud.microsoft'))
      .toEqual(['m365.cloud.microsoft', 'copilot.cloud.microsoft', 'copilot.microsoft.com', 'copilot.com']);
  });

  it('should return the host first, then the other hosts of its Platform, then the linked ones, given copilot.cloud.microsoft', () => {
    expect(getLinkedPlatformHostnames('copilot.cloud.microsoft'))
      .toEqual(['copilot.cloud.microsoft', 'm365.cloud.microsoft', 'copilot.microsoft.com', 'copilot.com']);
  });

  it('should return the host first, then the other hosts of its Platform, then the linked ones, given copilot.com', () => {
    expect(getLinkedPlatformHostnames('copilot.com'))
      .toEqual(['copilot.com', 'copilot.microsoft.com', 'm365.cloud.microsoft', 'copilot.cloud.microsoft']);
  });

  it('should return just the hostname for non-linked platforms', () => {
    expect(getLinkedPlatformHostnames('claude.ai')).toEqual(['claude.ai']);
    expect(getLinkedPlatformHostnames('chatgpt.com')).toEqual(['chatgpt.com']);
    expect(getLinkedPlatformHostnames('gemini.google.com')).toEqual(['gemini.google.com']);
    expect(getLinkedPlatformHostnames('chat.mistral.ai')).toEqual(['chat.mistral.ai']);
    expect(getLinkedPlatformHostnames('www.perplexity.ai')).toEqual(['www.perplexity.ai']);
  });

  it('should return just the hostname for unknown platforms', () => {
    const unknownHostname = 'unknown.example.com';
    const result = getLinkedPlatformHostnames(unknownHostname);
    expect(result).toEqual([unknownHostname]);
  });

  it('should deduplicate hostnames in the result', () => {
    const linked = getLinkedPlatformHostnames('copilot.microsoft.com');
    const uniqueHostnames = new Set(linked);
    expect(uniqueHostnames.size).toBe(linked.length);
  });

  it('should always include the original hostname in the result', () => {
    const hostname = 'copilot.microsoft.com';
    const linked = getLinkedPlatformHostnames(hostname);
    expect(linked).toContain(hostname);
  });
});

/**
 * A class a Platform's build generates or rebuilds at each design pass: a Tailwind utility
 * (flex, gap-2, ms-auto, a variant with an escaped colon or bracket) or a hashed CSS-in-JS name
 * (Fluent's ___11i0s0y, r1alrhcs).
 */
const UTILITY_CLASS = /^(-?(flex|grid|block|inline|hidden|relative|absolute|fixed|sticky|shrink|grow|items|justify|self|content|place|gap|space|[mp][trblxyse]?|w|h|min|max|size|inset|top|right|bottom|left|start|end|col|row|order|bg|text|font|leading|tracking|border|rounded|shadow|opacity|z|overflow|cursor|pointer|select|transition|duration|ease)(-|$))|\\[:.[]|^_{2,}|^(?=[a-z0-9]{7,9}$)(?=.*\d)[a-z0-9]+$/;

/** Every selector a Platform uses to place the icon */
function placementSelectors(id: string): string[] {
  const platform = SUPPORTED_PLATFORMS[id] as Record<string, unknown> & typeof SUPPORTED_PLATFORMS[string];
  const legacy = typeof platform.buttonContainerSelector === 'string' ? [platform.buttonContainerSelector] : [];
  const placement = platform.iconPlacement;
  return placement ? [...legacy, placement.composer, ...placement.anchors.map((anchor) => anchor.find)] : legacy;
}

/** The class names a selector matches on, escapes kept so a variant shows */
function classNames(selector: string): string[] {
  return [...selector.matchAll(/\.((?:\\.|[\w-])+)/g)].map((match) => match[1]);
}

describe('Icon placement selectors', () => {
  it.each(Object.keys(SUPPORTED_PLATFORMS))('%s places the icon by what elements are for, not by how they are styled', (id) => {
    const selectors = placementSelectors(id);

    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      expect(classNames(selector).filter((name) => UTILITY_CLASS.test(name)), selector).toEqual([]);
      expect(selector, 'SVG path data').not.toMatch(/\bpath\b|\[d[*^$]?=/);
    }
  });

  it('flags a utility chain, a hashed class and SVG path data', () => {
    expect(classNames('.ms-auto.flex.items-center.gap-1\\.5').filter((name) => UTILITY_CLASS.test(name))).toHaveLength(4);
    expect(classNames('.fai-ChatInput__actions > span.___11i0s0y').filter((name) => UTILITY_CLASS.test(name))).toEqual(['___11i0s0y']);
    expect(classNames('.r1alrhcs').filter((name) => UTILITY_CLASS.test(name))).toEqual(['r1alrhcs']);
    expect(classNames('.input-buttons-wrapper-bottom, .fai-ChatInput__actions').filter((name) => UTILITY_CLASS.test(name))).toEqual([]);
  });
});

describe('the other hosts of a Platform: the hosts the user grants', () => {
  it('serves Copilot at copilot.com too, where copilot.microsoft.com redirects (ticket My-Prompt-Manager-1c88)', () => {
    expect(COPILOT_REDIRECT_HOSTNAME).toBe('copilot.com');
    expect(SUPPORTED_PLATFORMS.copilot.otherHostnames).toEqual(['copilot.com']);
    expect(getPlatformByHostname('copilot.com')?.id).toBe('copilot');
    expect(isHostnameSupported('copilot.com')).toBe(true);
  });

  it('serves Microsoft 365 Copilot at copilot.cloud.microsoft too, where a work account is redirected (ticket My-Prompt-Manager-j74b)', () => {
    expect(M365_WORK_ACCOUNT_HOSTNAME).toBe('copilot.cloud.microsoft');
    expect(SUPPORTED_PLATFORMS.m365copilot.otherHostnames).toEqual(['copilot.cloud.microsoft']);
    expect(getPlatformByHostname('copilot.cloud.microsoft')?.id).toBe('m365copilot');
    expect(getPlatformByHostname('m365.cloud.microsoft')?.id).toBe('m365copilot');
    expect(isHostnameSupported('copilot.cloud.microsoft')).toBe(true);
  });

  it('keeps copilot.microsoft.com on Copilot, for an account that stays there', () => {
    expect(getPlatformByHostname('copilot.microsoft.com')?.id).toBe('copilot');
  });

  it('names the hosts to grant of the Platform served at a hostname, any of its hosts', () => {
    expect(hostsToGrant('copilot.microsoft.com')).toEqual(['copilot.com']);
    expect(hostsToGrant('copilot.com')).toEqual(['copilot.com']);
    expect(hostsToGrant('m365.cloud.microsoft')).toEqual(['copilot.cloud.microsoft']);
    expect(hostsToGrant('copilot.cloud.microsoft')).toEqual(['copilot.cloud.microsoft']);
    expect(hostsToGrant('claude.ai')).toEqual([]);
    expect(hostsToGrant('chat.example.com')).toEqual([]);
  });

  it('tells a host to grant from a host the manifest lists, and from a site that is no Platform', () => {
    expect(allHostsToGrant()).toEqual(['copilot.com', 'copilot.cloud.microsoft']);
    for (const hostname of allHostsToGrant()) {
      expect(isHostToGrant(hostname)).toBe(true);
    }
    for (const hostname of ['copilot.microsoft.com', 'm365.cloud.microsoft', 'claude.ai', 'chat.example.com', 'www.copilot.com']) {
      expect(isHostToGrant(hostname)).toBe(false);
    }
  });

  it('tells a host the manifest lists from every other, which the user grants: a host to grant, a Custom site', () => {
    for (const hostname of ['copilot.microsoft.com', 'm365.cloud.microsoft', 'claude.ai']) {
      expect(isManifestHost(hostname)).toBe(true);
    }
    for (const hostname of [...allHostsToGrant(), 'chat.example.com', 'localhost', 'www.claude.ai']) {
      expect(isManifestHost(hostname)).toBe(false);
    }
  });

  it('has them on by default with their Platform', () => {
    expect(getDefaultEnabledPlatforms()).toEqual(expect.arrayContaining(['copilot.com', 'copilot.cloud.microsoft']));
    expect(getAllSupportedHostnames()).toEqual(expect.arrayContaining(['copilot.com', 'copilot.cloud.microsoft']));
  });

  it('gives no Platform two of the same host', () => {
    const hosts = getAllSupportedHostnames();
    expect(new Set(hosts).size).toBe(hosts.length);
  });
});

/**
 * The hosts of manifest.json stay those of 1.9.0 (src/test/guardrails/manifestHosts.test.ts): a new one
 * disables the extension on update for every user (ticket My-Prompt-Manager-totf). A Platform's
 * `hostname` is there; each of its other hosts is not, and is reached through the optional host
 * permission the user grants (owner decision of 2026-12-07, tickets My-Prompt-Manager-1c88 and
 * My-Prompt-Manager-j74b).
 */
describe('manifest.json', () => {
  const manifest = JSON.parse(readFileSync(resolve(__dirname, '../../../manifest.json'), 'utf8')) as {
    host_permissions: string[];
    optional_host_permissions: string[];
    content_scripts: Array<{ matches: string[] }>;
  };

  it.each(Object.values(SUPPORTED_PLATFORMS).map((platform) => platform.hostname))('runs the content script on %s, and holds its host permission', (hostname) => {
    expect(manifest.host_permissions).toContain(`https://${hostname}/*`);
    expect(manifest.content_scripts[0].matches).toContain(`https://${hostname}/*`);
  });

  it.each(allHostsToGrant())('lists %s nowhere, and lets the user grant it through the optional host permission', (hostname) => {
    expect(manifest.host_permissions).not.toContain(`https://${hostname}/*`);
    for (const script of manifest.content_scripts) {
      expect(script.matches).not.toContain(`https://${hostname}/*`);
    }
    expect(manifest.optional_host_permissions).toContain('https://*/*');
  });
});
