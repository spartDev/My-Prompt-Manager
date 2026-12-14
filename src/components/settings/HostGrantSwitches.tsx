import { type FC, useId, useRef, useState } from 'react';

import { COPILOT_REDIRECT_HOSTNAME, M365_WORK_ACCOUNT_HOSTNAME } from '../../config/platforms';
import { useHostGrants } from '../../hooks/useHostGrants';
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

/** An outcome, with the grant Chrome held once it was read: it stays only while Chrome still holds that */
interface Outcome {
  kind: OutcomeKind;
  granted: boolean | undefined;
}

interface HostGrantSwitchesProps {
  /** The hosts to grant of the row (getLinkedPlatformHostnames(row).filter(isHostToGrant)) */
  hosts: readonly string[];
  /** The hosts where a Custom site the user kept decides (keptCustomSite of src/services/siteSettings.ts) */
  keptHosts?: readonly string[];
}

interface HostGrantLineProps {
  host: string;
  granted: boolean;
  kept: boolean;
  outcome: OutcomeKind | null;
  onChange: (host: string, granted: boolean) => void;
}

/** One host to grant: its name, the account it serves, and the switch that asks Chrome for it or gives it back */
const HostGrantLine: FC<HostGrantLineProps> = ({ host, granted, kept, outcome, onChange }) => {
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
          labelledBy={nameId}
          describedBy={[account ? accountId : null, kept ? keptId : null, outcome ? outcomeId : null].filter(Boolean).join(' ')}
        />
      </div>
      {kept && (
        <p id={keptId} data-testid="host-grant-kept" className="mt-1.5 py-1.5 px-2 bg-accent-subtle border border-accent rounded-lg flex items-center gap-2 text-xs text-accent-strong">
          <DebugInfoIcon className="size-3 shrink-0" />
          A Custom site you added decides here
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
 */
const HostGrantSwitches: FC<HostGrantSwitchesProps> = ({ hosts, keptHosts = [] }) => {
  const headingId = useId();
  const { grants, readFailed, readAgain } = useHostGrants();
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, Outcome | null>>>({});
  // A host whose request or revoke has not settled: Chrome's prompt may still be open
  const pending = useRef(new Set<string>());

  // Once Chrome holds something else for a host, whoever changed it, its outcome was about an
  // earlier ask: it goes, and does not come back if the grant returns to what it was
  const [grantsSeen, setGrantsSeen] = useState(grants);
  if (grants !== grantsSeen) {
    setGrantsSeen(grants);
    setOutcomes((previous) => Object.fromEntries(
      Object.entries(previous).map(([host, outcome]) => [host, outcome && outcome.granted === grants?.[host] ? outcome : null])
    ));
  }

  const change = (host: string, grant: boolean): void => {
    if (pending.current.has(host)) {
      return;
    }
    let asked: Promise<boolean>;
    try {
      // First, with nothing awaited before it: Chrome shows its prompt only in the user's gesture
      asked = grant ? requestHostGrant([host]) : revokeHostGrant([host]);
    } catch (error) {
      asked = Promise.reject(toError(error));
    }
    pending.current.add(host);
    setOutcomes((previous) => ({ ...previous, [host]: null }));

    void (async () => {
      let done: boolean | Error;
      try {
        done = await asked;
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
      setOutcomes((previous) => ({ ...previous, [host]: kind && { kind, granted } }));
      pending.current.delete(host);
    })();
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
            // An outcome goes once Chrome holds something else for the host, whoever changed it
            const current = outcome && outcome.granted === grants[host] ? outcome.kind : null;
            return (
              <HostGrantLine
                key={host}
                host={host}
                granted={grants[host] ?? false}
                kept={keptHosts.includes(host)}
                outcome={current}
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
