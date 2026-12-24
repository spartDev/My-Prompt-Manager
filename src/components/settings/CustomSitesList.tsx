import { type ComponentProps, type FC, type Ref, useCallback, useId, useLayoutEffect } from 'react';

import { useClipboard } from '../../hooks/useClipboard';
import { useHostGrants } from '../../hooks/useHostGrants';
import { useSitePermissions } from '../../hooks/useSitePermissions';
import { type HostGrants, readLostSiteAccess } from '../../services/hostGrants';
import type { CustomSite } from '../../types';
import { ignoreHeldSpace, keyboardOnAnElement } from '../../utils/keyboard';
import { CustomSiteIcon } from '../icons/SiteIcons';

import { GrantSwitches } from './HostGrantSwitches';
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

/**
 * One custom site's row. While the site is on and the user has taken its access back in Chrome
 * (readLostSiteAccess), its switch stays on, as the user's choice, and the row says that the access is off,
 * with the switch that asks Chrome for it again, as a host to grant's (My-Prompt-Manager-tr4z). Nothing is
 * said of a site that is off, nor when Chrome cannot be read; once the access is back, the row is as before.
 */
const CustomSiteRow: FC<ComponentProps<typeof SiteRow>> = (props) => {
  const { hostname, isEnabled, rowId } = props;
  const id = useId();
  const { requestLostSiteAccess } = useSitePermissions();
  const { grants, readFailed, readAgain } = useHostGrants(useCallback(async (): Promise<HostGrants> => {
    const lost = await readLostSiteAccess(hostname);
    return lost ? { [lost.address]: false } : {};
  }, [hostname]));
  const lost = isEnabled && !readFailed ? Object.keys(grants ?? {}) : [];

  // The switch that asks goes once the access is back, with the keyboard if it has it: the row's own switch
  // takes it (When the control with the keyboard leaves, docs/DESIGN_GUIDELINES.md). Read while rendering,
  // before the commit removes it. A Space still held presses nothing there, as the switch does for an Enter: it
  // would turn the site off
  const accessId = `${id}-access`;
  const hadKeyboard = document.getElementById(accessId)?.contains(document.activeElement) === true;
  useLayoutEffect(() => {
    if (hadKeyboard && rowId && !keyboardOnAnElement()) {
      ignoreHeldSpace();
      document.getElementById(rowId)?.querySelector<HTMLElement>('[role="switch"]')?.focus();
    }
  });

  return (
    <SiteRow {...props} switchDescribedBy={lost.length > 0 ? `${id}-off` : undefined}>
      {lost.length > 0 && (
        <div id={accessId}>
          <GrantSwitches
            hosts={lost}
            keptHosts={lost}
            grants={grants}
            readFailed={readFailed}
            readAgain={readAgain}
            ask={() => requestLostSiteAccess(hostname)}
            siteOffId={`${id}-off`}
          />
        </div>
      )}
    </SiteRow>
  );
};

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
        <CustomSiteRow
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
