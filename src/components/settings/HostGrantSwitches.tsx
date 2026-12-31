import { type FC, useCallback, useId, useState } from 'react';

import { COPILOT_REDIRECT_HOSTNAME, M365_WORK_ACCOUNT_HOSTNAME } from '../../config/platforms';
import { type BusyResult, useBusyButtons } from '../../hooks/useBusyButton';
import { type UseHostGrantsReturn, useHostGrants } from '../../hooks/useHostGrants';
import { permissionRequestUnderWay, runPermissionRequest, usePermissionRequestUnderWay } from '../../hooks/usePermissionRequest';
import { requestHostGrant, revokeHostGrant } from '../../services/hostGrants';
import { cn, Logger, toError } from '../../utils';
import { DebugInfoIcon } from '../icons/SettingsIcons';

import Switch from './Switch';

/** The account a host to grant serves, so the user knows which one they need */
const ACCOUNT_OF_HOST: Readonly<Record<string, string>> = {
  [COPILOT_REDIRECT_HOSTNAME]: 'Personal account',
  [M365_WORK_ACCOUNT_HOSTNAME]: 'Work account'
};

/** What the user's last change of a switch came to, when it is not what they asked */
type OutcomeKind = 'refused' | 'request-failed' | 'kept';

const OUTCOME_TEXT: Readonly<Record<OutcomeKind, string>> = {
  refused: "You didn't allow it in Chrome. Turn it on to ask again.",
  'request-failed': "Couldn't ask Chrome. Try again.",
  kept: "Chrome kept access. Change it in the extension's site access in Chrome."
};

/** What an off switch is there for, at the end of the line that says what is missing */
const TURN_ON = 'Turn this switch on to allow it.';

/** What a Custom site's own row says of the access to it that Chrome holds no more (My-Prompt-Manager-tr4z) */
const siteOffText = (address: string): string =>
  `Access to ${address} is off in Chrome, so the extension can't work there.`;

/**
 * What a host says of the Custom site the user kept there, which runs on the host's grant
 * (My-Prompt-Manager-64ld): with the grant, why its switch stays on, that the site's own switch decides
 * there, whatever the Platform's says, and what frees the host's: the site's Remove, in its row's menu
 * further down the list; without, why to turn the switch on
 */
const keptSiteText = (host: string, granted: boolean): string =>
  granted
    ? `Your custom site ${host} uses this access, and its own switch decides there. To turn this switch off, first remove that site from the list below.`
    : `Your custom site ${host} needs this access to work. ${TURN_ON}`;

const askForHost = (host: string): Promise<boolean> => requestHostGrant([host]);

/** An outcome, with the grant Chrome held once it was read: it stays only while Chrome still holds that */
interface Outcome {
  kind: OutcomeKind;
  granted: boolean | undefined;
  /** False while the busy switch holds it back (useBusyButtons): not shown yet, but it goes with the grant all the same */
  said: boolean;
}

interface HostGrantSwitchesProps {
  /** The hosts to grant of the row (getLinkedPlatformHostnames(row).filter(isHostToGrant)) */
  hosts: readonly string[];
  /**
   * The hosts where the user kept a Custom site, turned on or off (keptCustomSite of
   * src/services/siteSettings.ts): the site decides there, and needs the host's grant
   */
  keptHosts?: readonly string[];
}

interface GrantSwitchesProps extends HostGrantSwitchesProps, UseHostGrantsReturn {
  /** Asks Chrome for a host, in the user's click; false when the user refuses, rejects when Chrome cannot be asked */
  ask: (host: string) => Promise<boolean>;
  /** In a Custom site's own row: the id its line that says the access is off takes, to describe the row's switch too */
  siteOffId?: string;
}

interface HostGrantLineProps {
  host: string;
  granted: boolean;
  kept: boolean;
  /** The id of the list's heading: with the host, it names the switch in a Custom site's own row, whose switch can have the host's name */
  headingId: string;
  siteOffId?: string;
  outcome: OutcomeKind | null;
  /** Chrome has not answered its own change yet */
  busy: boolean;
  /** Off while the page asks Chrome for another site's permission: turned on, it would ask Chrome too */
  waiting: boolean;
  onChange: (host: string, granted: boolean) => void;
}

/** One host to grant: its name, the account it serves, and the switch that asks Chrome for it or gives it back */
const HostGrantLine: FC<HostGrantLineProps> = ({ host, granted, kept, headingId, siteOffId, outcome, busy, waiting, onChange }) => {
  const id = useId();
  const nameId = `${id}-name`;
  const accountId = `${id}-account`;
  const keptId = `${id}-kept`;
  const outcomeId = `${id}-outcome`;
  const account = ACCOUNT_OF_HOST[host];

  return (
    <li data-testid="host-grant" data-host={host} className="pt-2">
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          {/* A host is one word: it breaks anywhere rather than overflow a 320px side panel */}
          <span id={nameId} className="block text-[12.5px] font-semibold text-primary [overflow-wrap:anywhere]">{host}</span>
          {account && <span id={accountId} className="block text-[11.5px] text-tertiary">{account}</span>}
        </div>
        <Switch
          checked={granted}
          onChange={(next) => { onChange(host, next); }}
          busy={busy}
          waiting={waiting}
          // The Custom site kept here runs on this grant: given back, that site's own switch would stay on
          // where nothing runs (My-Prompt-Manager-64ld). With no grant, the switch is off, and free to ask for it
          unavailable={kept && granted}
          labelledBy={siteOffId ? `${headingId} ${nameId}` : nameId}
          describedBy={[account ? accountId : null, kept ? keptId : null, outcome ? outcomeId : null].filter(Boolean).join(' ')}
        />
      </div>
      {kept && (
        <p id={keptId} data-testid="host-grant-kept" className="mt-1.5 py-1.5 px-2 bg-accent-subtle border border-accent rounded-lg flex items-start gap-2 text-xs text-accent-strong">
          <DebugInfoIcon className="size-3 mt-0.5 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {siteOffId ? <><span id={siteOffId}>{siteOffText(host)}</span> {TURN_ON}</> : keptSiteText(host, granted)}
          </span>
        </p>
      )}
      {/* In the document from the start, so a screen reader hears what is put in it */}
      <p
        id={outcomeId}
        role="status"
        data-testid="host-grant-outcome"
        className={cn('text-[11.5px]', outcome && 'mt-1', outcome === 'refused' ? 'text-secondary' : 'text-danger')}
      >
        {outcome && OUTCOME_TEXT[outcome]}
      </p>
    </li>
  );
};

/**
 * Under a Platform row whose Platform is also served at hosts the manifest does not list (the
 * Microsoft Copilot row: copilot.com and copilot.cloud.microsoft), one switch per host, named by
 * it. Each shows whether Chrome holds the host's grant, and follows it when the user changes it
 * anywhere (chrome://extensions, Chrome's site access menu). Turning one on asks Chrome for the host
 * in the user's click; turning it off gives the grant back. Owner decision of 2026-12-07, tickets
 * My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b. The extension works at a host once Chrome holds
 * its grant and the row's switch is on, or, where the user kept a Custom site, that site's switch.
 *
 * While a Custom site is kept at a host, on or off, the host's switch stays on, unavailable, as that site
 * runs on the same grant, and its line says what frees it: the site removed (owner decision of 2026-12-22,
 * My-Prompt-Manager-64ld). It still shows what Chrome holds: with the grant taken away in Chrome, it is off
 * and free, and turned on it asks Chrome for the grant again.
 *
 * Turned on, a switch is this page's request for a site's permission until Chrome answers
 * (usePermissionRequest, My-Prompt-Manager-nzbl): it waits while another control's is under way, and the
 * others wait for it, the other host's switch too while it is off. Turned off, it asks Chrome nothing and
 * never waits. Its own change keeps it busy, with the keyboard, until the grant is read again.
 */
const HostGrantSwitches: FC<HostGrantSwitchesProps> = (props) => <GrantSwitches {...props} {...useHostGrants()} ask={askForHost} />;

/** The switches themselves, for the grants given: the hosts to grant's, and a Custom site's in its own row (CustomSitesList) */
export const GrantSwitches: FC<GrantSwitchesProps> = ({ hosts, keptHosts = [], grants, readFailed, readAgain, ask, siteOffId }) => {
  const headingId = useId();
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, Outcome | null>>>({});
  // Each switch from its press until Chrome's answer is read: Chrome's prompt may still be open
  const { busy, run } = useBusyButtons();
  const requestUnderWay = usePermissionRequestUnderWay();

  // Once Chrome holds something else for a host, whoever changed it, its outcome was about an
  // earlier ask: it goes, said or not, and does not come back if the grant returns to what it was
  const isPast = (host: string, outcome: Outcome | null): boolean => outcome !== null && outcome.granted !== grants?.[host];
  if (Object.entries(outcomes).some(([host, outcome]) => isPast(host, outcome))) {
    setOutcomes(Object.fromEntries(
      Object.entries(outcomes).map(([host, outcome]) => [host, isPast(host, outcome) ? null : outcome])
    ));
  }

  /** Asks Chrome for the host, or gives its grant back; resolves to what shows what it came to, if not what was asked */
  const changeGrant = useCallback(async (host: string, grant: boolean): Promise<BusyResult> => {
    setOutcomes((previous) => ({ ...previous, [host]: null }));
    let done: boolean | Error;
    try {
      // Called before anything is awaited: Chrome shows its prompt only in the user's gesture
      done = await (grant ? runPermissionRequest(() => ask(host)) : revokeHostGrant([host]));
    } catch (error) {
      done = toError(error);
      Logger.error(grant ? "Couldn't ask Chrome for a host to grant" : "Couldn't give back a host's grant", done, {
        component: 'HostGrantSwitches',
        hostname: host
      });
    }
    // The switch shows what Chrome holds once the change settled, not what was asked
    const read = await readAgain();
    const granted = read?.[host];
    let kind: OutcomeKind | null;
    if (grant) {
      kind = done instanceof Error ? 'request-failed' : done ? null : 'refused';
    } else {
      // A wider grant (every site) still covers the host, or Chrome refused to remove it
      kind = done instanceof Error || granted === true ? 'kept' : null;
    }
    if (!kind) {
      return undefined;
    }
    setOutcomes((previous) => ({ ...previous, [host]: { kind, granted, said: false } }));
    return () => {
      setOutcomes((previous) => {
        const outcome = previous[host];
        return outcome ? { ...previous, [host]: { ...outcome, said: true } } : previous;
      });
    };
  }, [ask, readAgain]);

  const change = (host: string, grant: boolean): void => {
    // Read at the press too: another control's request may have started since the last render
    if (grant && permissionRequestUnderWay()) {
      return;
    }
    void run(host, () => changeGrant(host, grant));
  };

  if (grants === null && !readFailed) {
    // Shown once Chrome is read, so a granted switch never slides on as Settings opens
    return null;
  }

  return (
    <div data-testid="host-grants" className="mt-2.5 ml-[42px] pt-0.5 border-t border-divider">
      <p id={headingId} className="pt-2 text-[11.5px] font-semibold text-tertiary">Allow in Chrome</p>
      {readFailed && (
        <p className="pt-1 text-[11.5px] text-danger">{"Couldn't read Chrome's permissions. Reopen Settings to try again."}</p>
      )}
      {grants && (
        <ul aria-labelledby={headingId}>
          {hosts.map((host) => {
            const outcome = outcomes[host];
            return (
              <HostGrantLine
                key={host}
                host={host}
                granted={grants[host] ?? false}
                kept={keptHosts.includes(host)}
                headingId={headingId}
                siteOffId={siteOffId}
                outcome={outcome?.said ? outcome.kind : null}
                busy={busy.has(host)}
                waiting={requestUnderWay && !grants[host]}
                onChange={change}
              />
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default HostGrantSwitches;
