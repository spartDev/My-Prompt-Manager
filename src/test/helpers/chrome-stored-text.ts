/**
 * Text as Chrome stores it in chrome.storage.local, the model the tests check asStored
 * (src/services/promptAdmission.ts) against, written apart from it: each string through UTF-8, whose
 * encoder writes a lone surrogate (half of a pair, alone) as U+FFFD, as Chrome writes it
 * (tests/e2e/storage/backup-restore-ids.spec.ts), a pair and every other character as they are.
 *
 * The decoder keeps a leading U+FEFF (`ignoreBOM`): a plain `new TextDecoder()` takes it for a byte order
 * mark and drops it, which Chrome does not do to a string it stores. One model for
 * `src/services/__tests__/storage.backupIds.test.ts` and `src/services/__tests__/storage.backup.property.test.ts`
 * (review round 3 of My-Prompt-Manager-86zn), so neither holds a form the other does not.
 */
const utf8 = { encoder: new TextEncoder(), decoder: new TextDecoder('utf-8', { ignoreBOM: true }) };

/** Text as Chrome stores it: each lone surrogate U+FFFD, every other character as it is */
export const asChromeStoresIt = (text: string): string => utf8.decoder.decode(utf8.encoder.encode(text));

/** A value as Chrome stores it: each string in it, at any depth, as Chrome stores it (asChromeStoresIt) */
export const valueAsChromeStoresIt = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (_key, item: unknown) => (typeof item === 'string' ? asChromeStoresIt(item) : item));
