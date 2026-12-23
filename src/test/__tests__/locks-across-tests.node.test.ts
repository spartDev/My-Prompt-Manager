// @vitest-environment node
/**
 * Under node, on every Node version CI runs: Node 22 has no navigator.locks, Node 24 and later have
 * Node's own. A write a test leaves pending under a lock of the stored data does not hold that lock
 * in the tests after it (src/test/__tests__/locks-across-tests.cases.ts).
 */
import { describeLocksAcrossTests } from './locks-across-tests.cases';

describeLocksAcrossTests();
