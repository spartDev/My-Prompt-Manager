/**
 * The Platforms the Welcome's last step names, as a row of pills: the AI chats the extension works
 * on from the install, read from the config (src/config/platforms.ts), so a Platform added there shows without a
 * change here. Terms: CONTEXT.md, "Platform", "Welcome".
 */

import { type PlatformDefinition, SUPPORTED_PLATFORMS } from '../config/platforms';
import { knownPlatformName } from '../utils/formatPlatformName';

interface PlatformGroup {
  /** The short name of the group's first Platform by priority, or its display name */
  name: string;
  /** Whether a Platform of the group is also served at a host the user grants in Settings (`otherHostnames`) */
  hasHostsToGrant: boolean;
}

/**
 * The supported Platforms as the user knows them, highest priority first (the config's order between
 * equals): linked Platforms (Copilot and M365 Copilot) are one Platform to the user, under the first
 * of them.
 */
const platformGroups = (platforms: Readonly<Record<string, Readonly<PlatformDefinition>>>): PlatformGroup[] => {
  const shown = new Set<string>();
  const groups: PlatformGroup[] = [];
  // Array.prototype.sort is stable: Platforms of the same priority keep the config's order
  for (const platform of Object.values(platforms).sort((a, b) => b.priority - a.priority)) {
    const group = [platform.id, ...(platform.linkedPlatforms ?? [])];
    if (!group.some((id) => shown.has(id))) {
      groups.push({
        name: knownPlatformName(platform.id) ?? platform.displayName,
        hasHostsToGrant: Object.values(platforms).some((member) => group.includes(member.id) && (member.otherHostnames ?? []).length > 0)
      });
    }
    for (const id of group) {
      shown.add(id);
    }
  }
  return groups;
};

/**
 * The name of each supported Platform the extension works on from the install, highest priority
 * first (the config's order between equals): its short name (formatPlatformName's), or its display
 * name when it has none. Linked Platforms (Copilot and M365 Copilot) are one Platform to the user,
 * and show once, under the first of them.
 *
 * A Platform also served at a host to grant (`otherHostnames`) on any Platform of its group is left
 * out: its users land at that host, where the extension works only once they allow it in Settings,
 * so at install it does not work for them (Copilot, at copilot.com and copilot.cloud.microsoft).
 * Decision of 2026-12-07, ticket My-Prompt-Manager-1c88: the Welcome names a Platform only where it
 * works, and step 3 keeps the 400 x 500 popup with nothing to scroll (My-Prompt-Manager-ojz.8).
 */
export const welcomePlatformNames = (
  platforms: Readonly<Record<string, Readonly<PlatformDefinition>>> = SUPPORTED_PLATFORMS
): string[] => platformGroups(platforms).filter((group) => !group.hasHostsToGrant).map((group) => group.name);
