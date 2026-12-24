import { useCallback, useEffect, useRef, useState } from 'react';

import { type HostGrants, onHostGrantsChanged, readHostGrants } from '../services/hostGrants';
import { Logger, toError } from '../utils';

export interface UseHostGrantsReturn {
  /** By host to grant, whether Chrome holds its grant now; null until Chrome is first read */
  grants: HostGrants | null;
  /** The last read of Chrome failed: the grants shown may be wrong */
  readFailed: boolean;
  /**
   * Reads Chrome again now, as after the user's grant or revoke. Resolves with what it read, or null
   * when the read failed. What it read is shown unless a change heard meanwhile brought a newer read.
   */
  readAgain: () => Promise<HostGrants | null>;
}

/** What a failed read is logged as: the hosts to grant's, or the access to a Custom site its row reads */
const readFailure = (readGrants: () => Promise<HostGrants>): string =>
  readGrants === readHostGrants ? "Couldn't read the grants of the hosts to grant" : "Couldn't read the access to a Custom site";

/**
 * The grants of the hosts to grant (copilot.com, copilot.cloud.microsoft), as Chrome holds them:
 * read when the component mounts, then again each time Chrome adds or removes a permission, whoever
 * did it (Settings, chrome://extensions, Chrome's site access menu), with onHostGrantsChanged of
 * src/services/hostGrants.ts. Nothing is stored: Chrome is the only source. With `readGrants`, a stable
 * function, what it reads instead, in the same way: the access to a Custom site its row says is off.
 *
 * Reads that end out of order never show older grants over newer ones: a change heard is always
 * shown, and a read of the mount or of readAgain is shown only if no change was heard while it ran.
 * A change whose read fails tells nothing, not even whether that read is older than one under way:
 * Chrome is read once more, and only that read, the newest, is shown or said to have failed.
 */
export function useHostGrants(readGrants: () => Promise<HostGrants> = readHostGrants): UseHostGrantsReturn {
  const [grants, setGrants] = useState<HostGrants | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  // Counts the reads delivered by onHostGrantsChanged, and the reads started by the mount or readAgain
  const heard = useRef(0);
  const started = useRef(0);
  const mounted = useRef(false);

  const readAgain = useCallback(async (): Promise<HostGrants | null> => {
    started.current += 1;
    const read = started.current;
    const heardBefore = heard.current;
    const current = (): boolean => mounted.current && read === started.current && heard.current === heardBefore;
    try {
      const next = await readGrants();
      if (current()) {
        setGrants(next);
        setReadFailed(false);
      }
      return next;
    } catch (error) {
      Logger.error(readFailure(readGrants), toError(error), { component: 'useHostGrants' });
      if (current()) {
        setReadFailed(true);
      }
      return null;
    }
  }, [readGrants]);

  useEffect(() => {
    mounted.current = true;
    const stop = onHostGrantsChanged(
      (next) => {
        heard.current += 1;
        setGrants(next);
        setReadFailed(false);
      },
      (error) => {
        Logger.error(readFailure(readGrants), toError(error), { component: 'useHostGrants' });
        void readAgain();
      },
      readGrants
    );
    void readAgain();
    return () => {
      mounted.current = false;
      stop();
    };
  }, [readGrants, readAgain]);

  return { grants, readFailed, readAgain };
}
