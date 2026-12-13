/**
 * Under happy-dom, the environment of most tests: a write a test leaves pending under a lock of the
 * stored data does not hold that lock in the tests after it (src/test/__tests__/locks-across-tests.cases.ts).
 */
import { describeLocksAcrossTests } from './locks-across-tests.cases';

describeLocksAcrossTests();
