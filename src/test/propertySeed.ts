/**
 * The seed every property-based test runs from, so a failure reproduces on any machine, CI's included.
 * A module of its own, which `setup.ts` loads in every test file to make it fast-check's default, without
 * the generators of `arbitraries.ts`.
 */
export const PROPERTY_SEED = 20_261_214;
