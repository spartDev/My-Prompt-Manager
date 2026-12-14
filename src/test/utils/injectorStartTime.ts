import type { ContentScriptInjector } from '../../background/background';

const startTimes = new WeakMap<object, number>();

/**
 * Makes every ContentScriptInjector of this class count its extension as started a minute before
 * the injector was made, so a test's tab is not taken for one left over from a reload
 * (`isLikelyOrphanedTab`). A test that sets `extensionStartTime` on an injector gets that time.
 *
 * Takes the class the test file imported, so this module loads no service worker: call it once at
 * the top of the file. The injector `background.ts` makes when it loads is made before, and keeps
 * its own start time.
 */
export function startInjectorsAMinuteAgo(Injector: typeof ContentScriptInjector): void {
  Object.defineProperty(Injector.prototype, 'extensionStartTime', {
    get(this: ContentScriptInjector) {
      return startTimes.get(this) ?? Date.now();
    },
    set(this: ContentScriptInjector, value: number) {
      startTimes.set(this, startTimes.has(this) ? value : value - 60_000);
    },
    configurable: true
  });
}
