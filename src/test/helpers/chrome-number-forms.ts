/**
 * Numbers and the form Chrome writes each one in, in the JSON chrome.storage.local stores and
 * getBytesInUse counts (My-Prompt-Manager-7cnp). Chrome writes a 32-bit integer as JSON does, and any
 * other number as a double: from 10^12 on in exponent form, with no more digits than it needs, and a
 * whole one below with ".0" after it. -0 is written 0.
 *
 * One table for both tests, so neither holds a form the other does not check (My-Prompt-Manager-4bam):
 * `src/utils/__tests__/storageQuota.test.ts` checks that storedSize counts each form, and
 * `tests/e2e/storage/quota-estimates.spec.ts` that Chrome's own getBytesInUse counts each number as
 * storedSize does, from an extension page, so a Chrome that writes one in another form fails there.
 */
export const CHROME_NUMBER_FORMS: ReadonlyArray<readonly [number, string]> = [
  [0, '0'],
  [-0, '0'],
  [2_147_483_647, '2147483647'],
  [-2_147_483_648, '-2147483648'],
  [2_147_483_648, '2147483648.0'],
  [-2_147_483_649, '-2147483649.0'],
  [999_999_999_999, '999999999999.0'],
  [1_000_000_000_000, '1e+12'],
  [1_793_212_345_678, '1.793212345678e+12'],
  [1_793_212_345_670, '1.79321234567e+12'],
  [1_793_212_345_000, '1.793212345e+12'],
  [1_735_689_600_000, '1.7356896e+12'],
  [1_700_000_000_000, '1.7e+12'],
  [-1_793_212_345_678, '-1.793212345678e+12'],
  [1_793_212_345_678.5, '1.7932123456785e+12'],
  [9_007_199_254_740_991, '9.007199254740991e+15'],
  [1e21, '1e+21'],
  [0.1, '0.1'],
  [1.5, '1.5'],
  [3_000_000_000.5, '3000000000.5'],
  [1e-7, '1e-7']
];
