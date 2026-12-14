import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { PROPERTY_SEED } from '../arbitraries';

/**
 * Every property-based test runs from PROPERTY_SEED, the ones that give no seed of their own included:
 * setup.ts makes it fast-check's default, so no run of the suite tries inputs another would not
 * (docs/TESTING.md, Property-based tests).
 */
describe('fast-check in the unit suite', () => {
  it('runs from PROPERTY_SEED by default', () => {
    expect(fc.readConfigureGlobal().seed).toBe(PROPERTY_SEED);
  });

  it('generates the same inputs for a property that gives no seed, run after run', () => {
    const seen: number[][] = [];
    for (let run = 0; run < 2; run++) {
      const values: number[] = [];
      fc.assert(
        fc.property(fc.nat(), (value) => {
          values.push(value);
        }),
        { numRuns: 20 }
      );
      seen.push(values);
    }

    expect(seen[1]).toEqual(seen[0]);
    expect(seen[0]).toEqual(fc.sample(fc.nat(), { seed: PROPERTY_SEED, numRuns: 20 }));
  });
});
