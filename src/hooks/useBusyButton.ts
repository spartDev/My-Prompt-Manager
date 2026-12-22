import { useCallback, useEffect, useRef, useState } from 'react';

import { RETRY_FAILURE_HOLD_MS } from '../constants/ui';

/**
 * How the work of a busy button ends: undefined when it worked, else the function that shows its
 * failure (a Notification, a report, a warning), which the hook calls as the busy state ends
 */
export type BusyResult = (() => void) | undefined;

export interface BusyButton {
  /** True from the press until the work has ended, or its failure's hold has passed */
  busy: boolean;
  /**
   * Runs `work` as the button's busy state; a call while it is busy does nothing. `work` never
   * rejects: it resolves to its failure instead
   */
  run: (work: () => Promise<BusyResult>) => Promise<void>;
}

export interface BusyButtons {
  /** The keys of the controls that are busy, each from its press until its work has ended, or its failure's hold has passed */
  busy: ReadonlySet<string>;
  /**
   * Runs `work` as the busy state of the control of `key`; a call while that control is busy does
   * nothing, and the other controls stay free. `work` never rejects: it resolves to its failure instead
   */
  run: (key: string, work: () => Promise<BusyResult>) => Promise<void>;
}

/**
 * The Loading State of controls that each keep the keyboard while their own work runs
 * (docs/DESIGN_GUIDELINES.md), told apart by a key: Settings' switches of AI sites, by hostname
 * (My-Prompt-Manager-6bvn). Each is busy at its press, a press of it meanwhile doing nothing, while the
 * others stay free. Work that succeeds ends its busy state at once; work that fails ends it no sooner
 * than RETRY_FAILURE_HOLD_MS after its press, so a failure that comes within a frame or two does not
 * flash it for one frame, and its failure shows then, in the same commit as the idle control.
 * Unmounted during a hold, the failure shows at once and no timer is left.
 */
export function useBusyButtons(): BusyButtons {
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  // Set at the press, before the commit that shows it, so a second press in between does nothing too
  const busyRef = useRef(new Set<string>());
  // Ends each hold under way at once: on unmount, the failures are still shown
  const endHolds = useRef(new Set<() => void>());
  useEffect(() => {
    const holds = endHolds.current;
    return () => {
      for (const endHold of holds) {
        endHold();
      }
    };
  }, []);

  const run = useCallback(async (key: string, work: () => Promise<BusyResult>): Promise<void> => {
    if (busyRef.current.has(key)) {
      return;
    }
    busyRef.current.add(key);
    setBusy(new Set(busyRef.current));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let endHold: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, RETRY_FAILURE_HOLD_MS);
      endHold = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    endHolds.current.add(endHold);
    try {
      const showFailure = await work();
      if (showFailure) {
        await held;
        showFailure();
      }
    } finally {
      clearTimeout(timer);
      endHolds.current.delete(endHold);
      busyRef.current.delete(key);
      setBusy(new Set(busyRef.current));
    }
  }, []);

  return { busy, run };
}

/** The one control of useBusyButton, among the keys of useBusyButtons */
const THE_BUTTON = 'button';

/**
 * The Loading State of a button that keeps the keyboard while it is busy (docs/DESIGN_GUIDELINES.md):
 * busy at the press, a press meanwhile doing nothing. Work that succeeds ends the busy state at once;
 * work that fails ends it no sooner than RETRY_FAILURE_HOLD_MS after the press, so a failure that
 * comes within a frame or two does not flash it for one frame, and its failure shows then, in the
 * same commit as the idle button. Unmounted during the hold, the failure shows at once and no timer
 * is left. useBusyButtons with one key.
 */
export function useBusyButton(): BusyButton {
  const { busy, run: runKeyed } = useBusyButtons();
  const run = useCallback((work: () => Promise<BusyResult>) => runKeyed(THE_BUTTON, work), [runKeyed]);
  return { busy: busy.has(THE_BUTTON), run };
}
