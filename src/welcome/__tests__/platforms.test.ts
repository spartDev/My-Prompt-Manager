import { describe, expect, it } from 'vitest';

import { type PlatformDefinition, SUPPORTED_PLATFORMS } from '../../config/platforms';
import { welcomePlatformNames } from '../platforms';

/** A Platform as the config writes one: only what the pills read matters here */
const platform = (id: string, displayName: string, priority: number, linkedPlatforms?: string[], otherHostnames?: string[]): PlatformDefinition => ({
  id,
  hostname: `${id}.example`,
  displayName,
  priority,
  defaultEnabled: true,
  selectors: ['textarea'],
  strategyClass: 'DefaultStrategy',
  ...(linkedPlatforms ? { linkedPlatforms } : {}),
  ...(otherHostnames ? { otherHostnames } : {})
});

describe('The Platform pills of the Welcome', () => {
  it('names every Platform that works from the install by its short name, highest priority first', () => {
    expect(welcomePlatformNames()).toEqual(['Claude', 'ChatGPT', 'Mistral', 'Gemini', 'Perplexity']);
  });

  it('reads the config: a Platform added there gets its pill, under its display name when it has no short name', () => {
    const withNew = { ...SUPPORTED_PLATFORMS, deepseek: platform('deepseek', 'DeepSeek', 70) };

    expect(welcomePlatformNames(withNew)).toEqual(['Claude', 'ChatGPT', 'Mistral', 'Gemini', 'Perplexity', 'DeepSeek']);
  });

  it('shows a group of linked Platforms once, under the first of the group by priority', () => {
    const platforms = {
      alpha: platform('alpha', 'Alpha', 50, ['beta', 'gamma']),
      beta: platform('beta', 'Beta', 60, ['alpha']),
      gamma: platform('gamma', 'Gamma', 40, ['alpha']),
      delta: platform('delta', 'Delta', 55)
    };

    expect(welcomePlatformNames(platforms)).toEqual(['Beta', 'Delta']);
  });

  it('keeps the order of the config between Platforms of the same priority', () => {
    const platforms = {
      second: platform('second', 'Second', 10),
      first: platform('first', 'First', 10)
    };

    expect(welcomePlatformNames(platforms)).toEqual(['Second', 'First']);
  });
});

// Decision of 2026-12-07 (ticket My-Prompt-Manager-1c88): the Welcome names a Platform only where it
// works at install. Where a Platform is also served at a host to grant, its users land there, and the
// extension works there only once they allow it in Settings.
describe('A Platform the user must allow in Settings first is not a pill', () => {
  it('leaves Copilot and M365 Copilot out: copilot.com and copilot.cloud.microsoft are hosts to grant', () => {
    expect(SUPPORTED_PLATFORMS.copilot.otherHostnames).toEqual(['copilot.com']);
    expect(SUPPORTED_PLATFORMS.m365copilot.otherHostnames).toEqual(['copilot.cloud.microsoft']);

    expect(welcomePlatformNames().filter((name) => name.includes('Copilot'))).toEqual([]);
  });

  it('follows the config, not a name: a Platform with a host to grant goes, one without comes', () => {
    const platforms = {
      alpha: platform('alpha', 'Alpha', 50, undefined, ['alpha.example.net']),
      delta: platform('delta', 'Delta', 55)
    };
    expect(welcomePlatformNames(platforms)).toEqual(['Delta']);

    const granted = { ...platforms, alpha: platform('alpha', 'Alpha', 50) };
    expect(welcomePlatformNames(granted)).toEqual(['Delta', 'Alpha']);
  });

  it('leaves out the whole group when any Platform linked in it has a host to grant', () => {
    const platforms = {
      alpha: platform('alpha', 'Alpha', 50, ['beta']),
      beta: platform('beta', 'Beta', 60, ['alpha'], ['beta.example.net']),
      delta: platform('delta', 'Delta', 55)
    };
    expect(welcomePlatformNames(platforms)).toEqual(['Delta']);

    const onTheOther = { ...platforms, alpha: platform('alpha', 'Alpha', 50, ['beta'], ['alpha.example.net']), beta: platform('beta', 'Beta', 60, ['alpha']) };
    expect(welcomePlatformNames(onTheOther)).toEqual(['Delta']);
  });
});
