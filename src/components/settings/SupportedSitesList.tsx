import type { FC, ReactNode } from 'react';

import { getLinkedPlatformHostnames, isHostToGrant } from '../../config/platforms';
import { type IconPlacementRepairs, repairForHostnames } from '../../services/iconPlacementRepairs';
import { defaultSiteSettings, keptCustomSite } from '../../services/siteSettings';
import type { CustomSite } from '../../types';

import HostGrantSwitches from './HostGrantSwitches';
import SiteRow from './SiteRow';

export interface SiteConfig {
  name: string;
  icon: (isEnabled: boolean) => ReactNode;
}

interface SupportedSitesListProps {
  siteConfigs: Record<string, SiteConfig>;
  enabledPlatforms: string[];
  /** The Custom sites: one kept at a host to grant decides there and needs its grant, and the host's line says so */
  customSites?: CustomSite[];
  onSiteToggle: (hostname: string, enabled: boolean) => Promise<void> | void;
  /** The hostnames whose switch's change is saving: each of those switches waits, the others stay free */
  savingSites?: ReadonlySet<string>;
  /** How the icon was placed on the Platforms whose Toolbar was not found */
  placementRepairs?: IconPlacementRepairs;
  onPlaceIcon?: (hostname: string) => void;
  placeError?: { hostname: string; message: string } | null;
}

const NONE_SAVING: ReadonlySet<string> = new Set();

/**
 * The domains a Platform's switch turns on: its own, then its linked Platforms' (Copilot and M365
 * Copilot). Not the hosts the user grants (copilot.com, copilot.cloud.microsoft), where the switch
 * does nothing without the grant
 */
export const platformDomains = (hostname: string): string =>
  getLinkedPlatformHostnames(hostname)
    .filter((domain) => !isHostToGrant(domain))
    .map(domain => domain.replace(/^www\./, ''))
    .join(' · ');

/** The hosts to grant a Platform's row covers: its own and its linked Platforms' (copilot.com, copilot.cloud.microsoft) */
export const rowHostsToGrant = (hostname: string): string[] =>
  getLinkedPlatformHostnames(hostname).filter(isHostToGrant);

/** The Platforms, one row each, in the order of siteConfigs */
const SupportedSitesList: FC<SupportedSitesListProps> = ({
  siteConfigs,
  enabledPlatforms,
  customSites = [],
  onSiteToggle,
  savingSites = NONE_SAVING,
  placementRepairs = {},
  onPlaceIcon,
  placeError = null,
}) => (
  <>
    {Object.entries(siteConfigs).map(([hostname, config]) => {
      const isEnabled = enabledPlatforms.includes(hostname);
      // The switch covers the linked Platforms too (Copilot and M365 Copilot), so does the notice
      const repair = onPlaceIcon ? repairForHostnames(placementRepairs, getLinkedPlatformHostnames(hostname)) : null;
      const hostsToGrant = rowHostsToGrant(hostname);
      // A Custom site kept at a host decides there, whatever the Platform choices: the list is all it needs
      const keptHosts = hostsToGrant.filter((host) => keptCustomSite({ ...defaultSiteSettings(), customSites }, host) !== null);
      return (
        <SiteRow
          key={hostname}
          hostname={hostname}
          name={config.name}
          detail={platformDomains(hostname)}
          // The logo keeps its brand colors; when the site is off, the row greys it, and dims it outside
          // forced colors
          icon={config.icon(true)}
          isEnabled={isEnabled}
          onToggle={onSiteToggle}
          saving={savingSites.has(hostname)}
          placement={repair && onPlaceIcon ? {
            status: repair.status,
            onPlace: () => { onPlaceIcon(repair.hostname); },
            error: placeError?.hostname === repair.hostname ? placeError.message : undefined
          } : undefined}
        >
          {hostsToGrant.length > 0 && <HostGrantSwitches hosts={hostsToGrant} keptHosts={keptHosts} />}
        </SiteRow>
      );
    })}
  </>
);

export default SupportedSitesList;
