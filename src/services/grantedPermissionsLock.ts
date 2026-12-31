/**
 * The lock of the origins the user allowed (`grantedPermissions`, written by `handleRequestPermission` of
 * `src/background/background.ts`), apart from the service worker so Clear All Data
 * (`StorageManager.clearAllData`) can take it.
 */

import { AsyncMutex } from '../utils/asyncMutex';

// Shared by every context through the Web Locks API: two requests at once, from two windows, lose no origin, and
// one that has read the list as Clear All Data starts cannot write it back after. Clear All Data takes it after
// the icon placement repairs lock and before the What's new lock. It is taken once Chrome has answered, never
// around chrome.permissions.request: that needs the user's click, and its prompt stays open as long as the
// person leaves it.
const grantedPermissionsLock = new AsyncMutex({ scope: 'GrantedPermissions' });

/** Runs an operation while no context can change the origins the user allowed */
export function withGrantedPermissionsLock<T>(operation: () => Promise<T>): Promise<T> {
  return grantedPermissionsLock.withLock('grantedPermissions', operation);
}
