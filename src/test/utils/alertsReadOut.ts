/**
 * What a screen reader reads out at once, in a unit test: from the moment the test starts it, the text of each
 * `role="alert"` element that enters the page is noted, in order. The same text left in place is not read out
 * again, a new element with it is (Text Input with Error, docs/DESIGN_GUIDELINES.md).
 */

import { onTestFinished } from 'vitest';

const ALERT = '[role="alert"]';

/** From now to the end of the test; the function returned gives the texts noted so far */
export const alertsReadOut = (): (() => string[]) => {
  const texts: string[] = [];
  const note = (records: MutationRecord[]): void => {
    for (const added of records.flatMap(record => Array.from(record.addedNodes))) {
      if (!(added instanceof Element)) { continue; }
      const alerts = added.matches(ALERT) ? [added] : Array.from(added.querySelectorAll(ALERT));
      texts.push(...alerts.map(alert => alert.textContent));
    }
  };
  const observer = new MutationObserver(note);
  observer.observe(document.body, { childList: true, subtree: true });
  onTestFinished(() => { observer.disconnect(); });
  return () => {
    note(observer.takeRecords());
    return [...texts];
  };
};
