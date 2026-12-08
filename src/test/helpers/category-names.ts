/**
 * Category names a Library can hold side by side that an inexact match would confuse, for proving
 * that a Category is found by its exact name.
 *
 * Each name is a Category of its own:
 * - `Dev` is a prefix of `Development` and a suffix of `WebDev`.
 * - `dev` differs from `Dev` only by case. The Library refuses that pair today, because Category
 *   names are unique ignoring case, but data an earlier version saved can hold it.
 * - `Cafe` differs from `Caf\u00E9` only by its accent, and Caf\u00E9 is here twice: once with
 *   \u00E9 as one character, once as e followed by a combining acute accent (U+0301). Nothing
 *   normalises Unicode, so the two look the same and are two names. If My-Prompt-Manager-0ye6
 *   makes Admission normalise names, the two become one: update this list with it.
 * - `Web Dev`, `Web` + two spaces + `Dev` and `Web` + no-break space (U+00A0) + `Dev` differ
 *   only by their inner spaces, which Admission keeps (it trims only the surrounding ones).
 * - `Persian` + zero-width non-joiner (U+200C) + `word`,
 *   `Persian` + zero-width joiner (U+200D) + `word` and `Persianword` differ only by an invisible
 *   joiner Admission keeps, so they are three names (CONTEXT.md, Hidden character).
 * - `Dev: notes` holds a colon, the separator of a selector tab key (`category:<name>`), and
 *   differs from `Dev notes` only by that colon.
 * - `Dev-notes` differs from `Dev notes` only by a hyphen in place of the space, and from
 *   `Devnotes` only by that hyphen.
 * - `v1.0` differs from `v1x0` only by its dot, which a regular expression made from the name
 *   reads as any character.
 * - `Sub category: x` holds `category:`, so its selector tab key (`category:Sub category: x`)
 *   holds it twice, and only the first is the key's.
 *
 * The file is ASCII: each character that makes two names look the same is written as an escape,
 * so no editor or diff can show two of them as one line. Those are U+00E9 (e with an acute
 * accent), U+0301 (the combining acute accent), U+0020 (both spaces of the doubled space), U+00A0
 * (no-break space), U+200C (zero-width non-joiner) and U+200D (zero-width joiner). The rest of
 * each name, the single spaces included, is written plain.
 */
export const NEAR_MISS_CATEGORY_NAMES: readonly string[] = [
  'Dev',
  'Development',
  'dev',
  'WebDev',
  'Cafe',
  'Caf\u00E9',
  'Cafe\u0301',
  'Web Dev',
  'Web\u0020\u0020Dev',
  'Web\u00A0Dev',
  'Persian\u200Cword',
  'Persian\u200Dword',
  'Persianword',
  'Dev: notes',
  'Dev notes',
  'Dev-notes',
  'Devnotes',
  'v1.0',
  'v1x0',
  'Sub category: x'
];
