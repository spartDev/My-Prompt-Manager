# Property-based tests

A property states what holds for any input, such as "a Share code gives back the title, content and Category it was made from"; [fast-check](https://fast-check.dev/) generates the inputs, runs the property on each, and shrinks a failure to its smallest counterexample. The properties are in the unit suite, `npm test` runs them, in `src/services/__tests__/*.property.test.ts` (My-Prompt-Manager-aac8); three more run in Playwright, described at the end of this page. Their generators are in `src/test/arbitraries.ts`: emoji (sequences with a zero-width joiner, a skin tone, regional indicators, the England, Scotland and Wales flags), Hidden characters (zero-width, byte-order mark, bidirectional controls), the invisible characters Admission keeps, CRLF, lone surrogates, text up to 1,000 characters past the content limit, titles, contents and Category names a few characters under, at or over their limits (`nearLimit`), and Category names that differ only by case or spacing. `anyText` also draws tag characters nested in lone halves: one to three lone U+DB40, a Hidden character, then as many low halves from U+DC00 to U+DC7F, which removing the Hidden character joins into a tag character, and removing that one into the next (My-Prompt-Manager-jqca).

Where the expected result comes from:

- **Admission and Backups**: from how the text was built. A generator builds the text a user pastes beside what is left of it once its Hidden characters are removed (`PastedText`, `raw` and `visible`), and `admittedText` and `refusalOf` of `src/test/arbitraries.ts` say what Admission must make of it: the visible text, trimmed for a title or a Category name, refused, never shortened, when it is empty or over its limit. The list of Hidden characters is written from ADR-001, not taken from `promptAdmission.ts`, so a character dropped from the code's list shows. The limits are read from `PROMPT_LIMITS`: a property checks that Admission keeps to them, not their values.
- **Nested tag characters**: from a model written in `promptAdmission.property.test.ts`, the plain way: one pass removing the tag characters outside the three flags, repeated until the text stops changing. `promptAdmission.ts` gets the same text in linear time, looking again only where a removal joined two halves; the property also counts its runs, so a generator that stops making deep nests or flags rebuilt from lone halves fails it.
- **Share codes**: a Prompt is too large to share when its code is over `PROMPT_SHARING_SIZE_LIMITS.ENCODED_MAX` (40,000 characters) or its JSON over twice that, as LZString and `JSON.stringify` make them, not as the encoder says.
- **Configuration codes**: the first two of the three properties expect the text as typed, never what the encoder's own `validate` gives: they compare a decoded code with a model of the cleaning written in the test from `docs/ARCHITECTURE.md` (Configuration security): the text trimmed and cut to its field's length, nothing escaped or removed, markup such as `Tom & Jerry <3` included (My-Prompt-Manager-13zv). The first takes any Custom site, the second Custom sites built to be accepted, or refused with one fault. The third takes strings that are not codes, so it has no Custom site to compare with: it checks that each is refused with `ConfigurationEncoderError`, or decodes to a configuration `validate` accepts.

| File | Property | Runs |
|------|----------|------|
| `promptAdmission.property.test.ts` | Admission removes the Hidden characters and nothing else: content Verbatim, title and Category name trimmed; a field empty or over its limit once admitted is refused for that reason, never shortened | 500 |
| | Admission leaves no Hidden character in a field it admits, whatever the text holds, tag characters nested in lone halves included | 1,000 |
| | Admission removes tag characters as one pass repeated until the text stops changing does (the model, in the test), for text with nests up to 300 levels deep and flags whose characters removals make from lone halves | 1,000 |
| | Admission changes nothing in text it has admitted (idempotent), for the same text | 1,000 |
| | `readmitCategoryName` gives back the name cleaned and trimmed, never shortened, and refuses only a name cleaning empties | 500 |
| | `readmitCategoryName` matches the Default Category ignoring case only once Hidden characters are removed and the name trimmed | 500 |
| `promptEncoder.property.test.ts` | A Share code gives back exactly the title, content and Category of any Prompt; the encoder refuses only a Prompt too large to share | 300 |
| | Any string that is not a Share code is refused with `PromptEncoderError`, never another error | 500 |
| | A code is decoded only when it holds an object whose three fields are strings, and gives back only those three | 500 |
| `configurationEncoder.property.test.ts` | A configuration code gives back any Custom site the encoder accepts as typed, trimmed and cut to its lengths | 200 |
| | A configuration code gives back the Custom site cleaned as the model says (hostname trimmed and in lowercase, display name cut to 80 characters, description to 160, the fingerprint's texts to theirs, offset and z-index within bounds), and the encoder refuses a site only when it is not valid or not safe | 200 |
| | Any string that is not a configuration code is refused with `ConfigurationEncoderError`, or gives back a configuration `validate` accepts | 300 |
| `storage.backup.property.test.ts` | A Library exported to a Backup, then restored into an empty Library, gives back the same Prompts field for field and the same Categories | 100 |
| | Any Backup is restored through Admission: a Prompt is refused exactly when a field is empty or over its limit once admitted, else kept with its Hidden characters removed and in a Category the Library has; a Backup Category refused is not in the Library, and Category names stay unique ignoring case, as Chrome stores them. Two of its Categories can share an id, drawn from a few often (My-Prompt-Manager-86zn): restored as Settings restores them (`categoriesToRestore`), each is in the Library as its own name says | 100 |

The fourteen properties take 2.4 s in all, 0.9 s of it the Share code round trip, which compresses text up to 21,000 characters, and 0.15 s the model of nested tag characters (2026-12-14, the four files alone at a load of 18 on 10 cores).

**A fixed seed.** Every property runs from `PROPERTY_SEED` (`src/test/propertySeed.ts`): `runs(n)` of `src/test/arbitraries.ts` gives it with the property's run count, and `src/test/setup.ts` makes it fast-check's default (`fc.configureGlobal`), so a property that gives no seed runs from it too (`src/test/__tests__/property-seed.test.ts`). Loading fast-check there costs each test file about 12 ms. Each run of the suite, on any machine and in CI, tries the same inputs, and a failure is never a matter of luck. To search further on your machine, change `PROPERTY_SEED` and raise the counts, then put both back: a random seed is never committed.

A seed gives the same inputs only with the same fast-check and the same generators. An update of fast-check, which Renovate merges by itself when it is a patch and CI is green, or a change to a generator draws other inputs, so a property can turn red on code that did not change: its counterexample is a real failure of that code, which the earlier inputs missed.

**Rerun a failure from its seed.** A failing property prints the seed, the path to its shrunk counterexample, and the counterexample:

```text
Property failed after 10 tests
{ seed: 20261214, path: "9:0:1:0:1", endOnFailure: true }
Counterexample: [{"raw":"\u000eWork\u0000","visible":"Work"}]
Shrunk 4 time(s)
```

Copy the seed and the path it reports into that property's parameters, `fc.assert(property, { ...runs(500), seed: 20261214, path: '9:0:1:0:1', endOnFailure: true })`, the seed too: `runs(n)` gives `PROPERTY_SEED`, which is not the seed of a failure found while you explored another. Run its file alone (`npx vitest run src/services/__tests__/promptAdmission.property.test.ts`): fast-check runs the counterexample only. Then write it, once fixed, as an example test in the unit file of the code beside the property, with a comment that the property found it, as the five bugs these properties found on 2026-12-14 are in `promptEncoder.test.ts`, `configurationEncoder.test.ts` and `promptAdmission.test.ts`, and take the path out. A path is only good for the seed, the generators and the fast-check it came from: a change to any of them moves it.

A new property proves it bites as the other tests do: a mutation of the code it covers turns it red, with the counterexample in the ticket. A property whose inputs never reach a case says nothing of it: generate the case, such as text over a limit, and prove it with the mutation that would break it there.

## In Playwright: a Custom site's selector, read by Chromium

`tests/e2e/storage/custom-site-selector.spec.ts` (My-Prompt-Manager-b9sb) checks `isSelectorSafe` (`src/utils/configurationSecurity.ts`) and the CSS tokenizer it reads a selector with (`src/utils/cssTokenizer.ts`) against Chromium, the browser that runs the selector, not against a second tokenizer, which would share the first one's reading of CSS Syntax and its mistakes. It loads no extension: Playwright's own `page`. Each run reads a batch of up to 100 selectors or urls in one call to the page, and fast-check shrinks a failure to a small batch that holds the input that fails. The spec gives `PROPERTY_SEED` itself, since `src/test/setup.ts` does not run in Playwright.

| Property | Runs |
|----------|------|
| No selector `isSelectorSafe` takes holds a `<` Chromium reads as bare: `querySelector` throws on it, and parses it once each `<` is an `x` | 200 |
| The tokenizer reads a `<` as bare exactly where Chromium does, wherever Chromium can tell: the selector parses once each `<` is an `x`, and holds no `:is()` or `:where()`, which drop what they cannot read | 200 |
| The tokenizer reads `url(…)` as one value exactly where Chromium does (`CSS.supports` of `background-image`), and finds a broken `url()` or quoted value, or a `)` that closes nothing, exactly where Chromium refuses the text as a custom property's value (`CSS.supports` of `--x`). A `url()` makes any selector invalid, so the first two cannot see where one starts or ends; the second reading shows where `url(` starts a url, in any case, and where it ends a function's name, after U+00A0, U+00B7 or U+00D7, which Chromium reads as part of a name | 200 |

They take 1.2, 0.7 and 0.8 s (2026-12-16, the spec alone with one worker, at a load of 31 on 10 cores), and 9.5, 4.4 and 2.3 s at a load of 40. Each counts what its inputs reach and fails below a floor, about half of what Chromium 158 gave: 2,136 selectors taken with a `<` and 1,984 bare ones refused; 3,334 selectors compared, 1,972 of them bare; 2,040 urls read as one value, 6,181 texts taken as a custom property's value and 2,788 refused. A mutation proves each bites: with a `<` token no longer refused, the first fails, on `p/*"*/ <b /*"*/ b`; with comments read as a `/` and a `*`, all three fail; with `url(` read as a function, the third fails, on `url()`; with `url(` matched in lower case only, the third fails, on `uRl()`; with code points from U+0080 read as no part of a name, the third fails, on U+00D7 then `url(` U+007F `)`, a function for Chromium, where the mutant reads a url the U+007F spoils.
