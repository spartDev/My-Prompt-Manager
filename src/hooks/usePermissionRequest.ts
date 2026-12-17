import { useSyncExternalStore } from 'react';

/**
 * One request for a site's permission at a time in this page: the popup, the side panel or the picker
 * window (My-Prompt-Manager-nzbl). Four controls of Settings can ask Chrome: Add Site, Pick Element's
 * start, the import preview's Import Configuration or Replace & Import, and a Custom site's switch
 * turned on. Each runs its work through `runPermissionRequest`, from its press until that work has
 * ended, and none starts while another's runs: Chrome would show a second prompt over the first, or a
 * press would ask again for a site already being asked about.
 *
 * Held here, by the module, rather than by a component: Settings unmounts when the user leaves it for
 * another Section, and a request outlives it, as Chrome's prompt stays open. Settings opened again finds
 * the request still under way, and waits for it.
 */
const underWay = new Set<object>();
const listeners = new Set<() => void>();

const notify = (): void => {
  for (const listener of listeners) {
    listener();
  }
};

/** Whether a control of this page is asking Chrome for a site's permission, from its press until its work has ended */
export const permissionRequestUnderWay = (): boolean => underWay.size > 0;

/**
 * Runs `work`, a control's request for a site's permission and what follows it (the site saved, the
 * picker started), as this page's request under way, from now until it has ended. Call it only once
 * `permissionRequestUnderWay()` is false: the control then waits instead, and asks nothing
 */
export const runPermissionRequest = async <T>(work: () => Promise<T>): Promise<T> => {
  const request = {};
  underWay.add(request);
  notify();
  try {
    return await work();
  } finally {
    underWay.delete(request);
    notify();
  }
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** `permissionRequestUnderWay()`, as state: the component renders again as a request starts or ends */
export const usePermissionRequestUnderWay = (): boolean => useSyncExternalStore(subscribe, permissionRequestUnderWay);

/**
 * Forgets every request under way, as a page that opens has none. For the test environment
 * (src/test/setup.ts), where one page runs every test of a file and a test can leave Chrome's prompt
 * unanswered: its request would make the next test wait
 */
export const forgetPermissionRequests = (): void => {
  underWay.clear();
  notify();
};
