import type { FC, Ref } from 'react';

import { useClipboard } from '../../hooks/useClipboard';
import type { CustomSite } from '../../types';
import { CustomSiteIcon } from '../icons/SiteIcons';

import SiteRow from './SiteRow';

interface CustomSitesListProps {
  customSites: CustomSite[];
  onCustomSiteToggle: (hostname: string, enabled: boolean) => Promise<void> | void;
  onRemoveCustomSite: (hostname: string) => Promise<void> | void;
  onExportCustomSite: (site: CustomSite) => Promise<void>;
  exportingHostname: string | null;
  /** The hostnames whose switch's change is saving: each of those switches waits, the others stay free */
  savingSites?: ReadonlySet<string>;
  /**
   * A request to Chrome for a site's permission is under way (usePermissionRequest): the switch of each
   * site that is off waits, as turning it on asks Chrome for its open tabs' origins; a site that is on
   * stays free, as turning it off asks nothing (My-Prompt-Manager-nzbl)
   */
  permissionRequestUnderWay?: boolean;
  /** The ref of each site's switch, by hostname: a site just added takes the keyboard there */
  switchRefOf?: (hostname: string) => Ref<HTMLButtonElement>;
  /** The id of each site's row, by hostname: a site removed with the keyboard in its row hands it on */
  rowIdOf?: (hostname: string) => string;
}

const NONE_SAVING: ReadonlySet<string> = new Set();

/** The custom sites, one row each after the Platforms, with Export and Remove in each row's menu */
const CustomSitesList: FC<CustomSitesListProps> = ({
  customSites,
  onCustomSiteToggle,
  onRemoveCustomSite,
  onExportCustomSite,
  exportingHostname,
  savingSites = NONE_SAVING,
  permissionRequestUnderWay = false,
  switchRefOf,
  rowIdOf,
}) => {
  const { copyStatus } = useClipboard();

  return (
    <>
      {customSites.map((site) => (
        <SiteRow
          key={site.hostname}
          hostname={site.hostname}
          name={site.displayName}
          detail={site.hostname}
          icon={site.icon || <CustomSiteIcon letter={site.displayName.charAt(0)} />}
          isEnabled={site.enabled}
          onToggle={onCustomSiteToggle}
          onRemove={onRemoveCustomSite}
          onExport={(hostname) => {
            const target = customSites.find((s) => s.hostname === hostname);
            if (target) {
              void onExportCustomSite(target);
            }
          }}
          exporting={exportingHostname === site.hostname && copyStatus === 'copying'}
          saving={savingSites.has(site.hostname)}
          switchWaits={permissionRequestUnderWay && !site.enabled}
          switchRef={switchRefOf?.(site.hostname)}
          rowId={rowIdOf?.(site.hostname)}
        />
      ))}
    </>
  );
};

export default CustomSitesList;
