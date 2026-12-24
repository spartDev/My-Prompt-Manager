/**
 * @vitest-environment node
 *
 * The rules of what a pick keeps of an element (My-Prompt-Manager-je37). Token-shaped values and the
 * e-mail address are built from parts, so no such string is written whole.
 */
import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import {
  holdsAddressOrCardNumber,
  isHashClass,
  isIdentifierShaped,
  keepsAttribute,
  keepsIdentifier,
  keepsLabel,
  MAX_SELECTOR_LENGTH,
  selectorKeepsOnlyKeptValues
} from '../pickedValues';

const EMAIL = ['jane.doe', 'example.org'].join('@');
const UUID = ['e5f6a7b8', '1c2d', '4e5f', '8a9b', '0c1d2e3f4a5b'].join('-');
const JWT = [['eyJhbGciOiJIUzI1', 'NiJ9'].join(''), ['eyJzdWIiOiIx', 'MjM0NTY3ODkwIn0'].join(''), 'SflKxwRJSMeKKF2QT4fw'].join('.');

describe('isIdentifierShaped', () => {
  it.each([
    'prompt-textarea',
    'chatInput',
    'PromptTextarea',
    'send_button',
    'mat-input-0',
    'conversation-turn-3',
    'composer_v2',
    'h2',
    'q',
    'ID',
    'gb-main'
  ])('keeps %s, written by the page to name an element', (value) => {
    expect(isIdentifierShaped(value)).toBe(true);
  });

  it.each([
    ['an e-mail address', EMAIL],
    ['a UUID', UUID],
    ['a JWT', JWT],
    ['a hex token', ['a8f3c2e1', 'b7d94e06'].join('')],
    ['a token that mixes capitals and lowercase letters', ['Xkf', 'QmZvBnLp'].join('')],
    ['a base64 token', ['dGhpcyBp', 'cyBh'].join('')],
    ['a user id', 'user-90210731'],
    ['a number alone', '4815162342'],
    ['text with a space', 'message body'],
    ['an address', 'https://notes.example.com/chat'],
    ['an id React generates', ':r1:'],
    ['a value that starts with a digit', '2fa-field'],
    ['a value over 48 characters', `composer-${'field-'.repeat(8)}end`],
    ['a part over 24 letters', `composer-${'a'.repeat(25)}`],
    ['an empty value', '']
  ])('refuses %s', (_name, value) => {
    expect(isIdentifierShaped(value)).toBe(false);
  });
});

describe('keepsIdentifier and keepsLabel', () => {
  it('refuses an identifier with a sensitive word, and a missing one', () => {
    expect(keepsIdentifier('session-panel')).toBe(false);
    expect(keepsIdentifier('rapid-input')).toBe(false); // holds "api": the pattern is unanchored
    expect(keepsIdentifier(null)).toBe(false);
    expect(keepsIdentifier(undefined)).toBe(false);
    expect(keepsIdentifier('composer')).toBe(true);
  });

  it("keeps a label in the page's own words, unless it holds a sensitive word", () => {
    expect(keepsLabel('Write a message')).toBe(true);
    expect(keepsLabel('Enter your password')).toBe(false);
    expect(keepsLabel('')).toBe(false);
    expect(keepsLabel(null)).toBe(false);
  });
});

// My-Prompt-Manager-j6ge: the labels a new pick leaves out
describe('holdsAddressOrCardNumber', () => {
  /** Test card numbers, whose last digit is the check digit, in groups of these lengths */
  const cardNumber = (separator: string, ...groups: string[]): string => groups.join(separator);
  const VISA = ['4111', '1111', '1111', '1111'];

  it.each([
    ['an e-mail address', `Message ${EMAIL}`],
    ['an address alone', EMAIL],
    ['an address between brackets', `Reply to Jane <${EMAIL}>`],
    ['an address before a comma', `${EMAIL}, last seen today`],
    ['an address in the query of a page address, its @ escaped', `https://notes.example.com/?to=${encodeURIComponent(EMAIL)}`],
    ['an address in capitals', EMAIL.toUpperCase()],
    ['an address with a tag', EMAIL.replace('@', '+notes@')],
    ['an address of another alphabet', ['жанна', 'пример.рф'].join('@')],
    ['an address in Hindi, whose vowels are marks', ['संपर्क', 'डाटामेल.भारत'].join('@')],
    ['an address whose last letter before the @ carries a mark', ['सेवा', 'example.org'].join('@')],
    ['an address whose accents are marks', ['jane.doé', 'exemplé.org'].join('@').normalize('NFD')],
    ['a card number in fours', `Pay with ${cardNumber(' ', ...VISA)}`],
    ['a card number in fours, with non-breaking spaces', cardNumber('\u00A0', ...VISA)],
    ['a card number in fours, with dashes', cardNumber('-', ...VISA)],
    ['a card number with no space', `cc${cardNumber('', ...VISA)}`],
    ['a card number after another number', `2 ${cardNumber(' ', ...VISA)}`],
    ['a card number after another group of four', `2026 ${cardNumber(' ', ...VISA)}`],
    ['a card number before its expiry date', `${cardNumber(' ', ...VISA)} 12/27`],
    ['a card number before three more digits', `${cardNumber(' ', ...VISA)} 123`],
    ['a card number of 15 digits, in 4, 6 and 5', cardNumber(' ', '3782', '822463', '10005')],
    ['a card number of 14 digits, in 4, 6 and 4', cardNumber(' ', '3056', '930902', '5904')],
    ['a card number of 13 digits, in fours and one', cardNumber(' ', '4222', '2222', '2222', '2')],
    ['a card number of 19 digits, in fours and three', cardNumber(' ', '6304', '0000', '0000', '0000', '000')]
  ])('finds %s', (_name, value) => {
    expect(holdsAddressOrCardNumber(value)).toBe(true);
  });

  it.each([
    'Message Claude',
    'Ask anything',
    "Écrire un message à l'équipe",
    'Message Jane Doe', // A name has no shape of its own: it is kept, as privacy-policy.md says
    'Type @ to mention a file',
    'Message @claude',
    'Ask (@claude.ai) anything',
    'Follow https://notes.example.com/@jane.doe',
    'Reply @ 10.30',
    'Install left-pad@1.3.0',
    'Search 1,234,567 conversations',
    'From 2026-12-24 09:00 to 2026-12-25 18:00',
    'Page 1 2 3 4 5 6 7 8 9 10 11 12',
    'Call +33 6 12 34 56 78',
    '4111 1111 1111 1112', // A wrong check digit
    '4111 1111 1111', // 12 digits
    '4111 1111 1111 11112',
    `1${VISA.join('')}2345`, // 21 digits
    ''
  ])('finds none in %s', (value) => {
    expect(holdsAddressOrCardNumber(value)).toBe(false);
  });

  // A page writes a label of any length: the time must grow with it, not with its square
  it.each(['a', 'a@', '@a.', 'a@a.', '1', '1 ', '1111 ', 'a%40', 'a@\u093E', 'a@a\u093E.', '@a.\u093E', 'a@a.a\u093E'])('reads a label made of 200,000 characters of %j at once', (unit) => {
    const label = unit.repeat(200_000 / unit.length);
    expect(runInNewContext('read()', { read: () => typeof holdsAddressOrCardNumber(label) }, { timeout: 2000 })).toBe('boolean');
  });
});

// My-Prompt-Manager-j6ge: a class made of a token or a card number, which a new pick leaves out
describe('isHashClass', () => {
  it.each([
    ['a token of 16 hexadecimal digits', ['a8f3c2e1', 'b7d94e06'].join('')],
    ['one in capitals', ['A8F3C2E1', 'B7D94E06'].join('')],
    ['one of 24, a record id', ['c07f1f77', 'bcf86cd7', '99439011'].join('')],
    ['one of 32', ['a8f3c2e1', 'b7d94e06'].join('').repeat(2)],
    ['one after a word', ['user-8f3c2e1b', '7d94e06a'].join('')],
    ['one after a word and an underscore', ['thread_8f3c2e1b', '7d94e06a'].join('')],
    ['a UUID', UUID],
    ['a UUID after a word', `chat-${UUID}`],
    ['a card number', ['cc4111', '1111', '1111', '1111'].join('')],
    ['a card number after a word', ['pay-4111', '1111', '1111', '1111'].join('')]
  ])('says yes to %s', (_name, name) => {
    expect(isHashClass(name)).toBe(true);
  });

  // The class names of real sites: Tailwind, BEM, CSS modules, emotion, styled-components, StyleX, Angular, Svelte, a library's
  it.each([
    'flex', 'min-h-0', 'px-4', 'w-full', 'max-w-3xl', 'z-9999', 'text-gray-1000', 'bg-token-main-surface-primary',
    'composer', 'composer__input', 'composer__input--focused', 'Composer_input__3xYzA', 'Button_root__a8f3c', '_input_1a2b3_42',
    '_23_aKvs-b8bW2Vg3fwHozO', 'css-1a2b3c4', 'css-175oi2r', 'r-1oszu61', 'sc-bdVaJa', 'kYxQzT', 'x1lliihq', 'x78zum5', 'svelte-1a2b3c4',
    'ng-tns-c3574692356-12', 'mat-mdc-form-field', 'ProseMirror', 'ql-editor', 'elementor-element-1a2b3c4', 'post-90210731', 'deadbeef123',
    'a8f3c2e1b7d94e0', // 15 digits
    'facadefacadefacade', // No digit
    'merger-closes-friday' // A draft in the shape of a class is kept, as privacy-policy.md says
  ])('says no to %s', (name) => {
    expect(isHashClass(name)).toBe(false);
  });
});

describe('keepsAttribute', () => {
  it.each([
    ['data-testid', 'chat-input'],
    ['data-qa', 'composer-field'],
    ['data-cy', 'send'],
    ['data-id', 'checkout-submit'],
    ['data-lexical-editor', 'true'],
    ['data-gramm', 'false'],
    ['data-v-7ba5bd90', ''],
    ['aria-multiline', 'true'],
    ['aria-haspopup', 'menu'],
    ['aria-describedby', 'composer-hint composer-count'],
    ['aria-controls', 'mentions-list']
  ])('keeps %s="%s"', (name, value) => {
    expect(keepsAttribute(name, value)).toBe(true);
  });

  it.each([
    ['a draft copied into data-draft', 'data-draft', 'hello'],
    ['a draft copied into data-value', 'data-value', 'Draft: merger closes Friday'],
    ['a JWT in data-state', 'data-state', JWT],
    ['a token in data-id', 'data-id', ['a8f3c2e1', 'b7d94e06'].join('')],
    ['an e-mail address in a test id', 'data-testid', EMAIL],
    ['a sensitive name used as a switch', 'data-token', 'true'],
    ['a name the old rule left out', 'data-sensitive', 'true'],
    ['aria-label, kept with the labels', 'aria-label', 'true'],
    ['an ARIA attribute holding text', 'aria-valuetext', 'Draft saved'],
    ['an ARIA reference to a token', 'aria-controls', UUID],
    ["Angular's copy of a model", 'ng-reflect-model', 'hello'],
    ['an attribute of no kept kind', 'title', 'Message']
  ])('refuses %s', (_name, name, value) => {
    expect(keepsAttribute(name, value)).toBe(false);
  });
});

describe('selectorKeepsOnlyKeptValues', () => {
  it.each([
    '#prompt-textarea',
    'textarea[data-testid="chat-input"]',
    'div[data-lexical-editor="true"]',
    'textarea.composer.box',
    '#chat > div:nth-of-type(2) > textarea',
    'main > div > div:nth-child(3)',
    'textarea[data-v-7ba5bd90=""]',
    'textarea[placeholder="Ask #1 question"][data-testid="send"]'
  ])('keeps %s, which a pick makes now', (selector) => {
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(true);
  });

  it.each([
    ['a draft in data-draft', 'input[data-draft="hello"]'],
    ['a draft holding a sensitive word', 'input[data-draft="session notes"]'],
    ['a token in data-id', `textarea[data-id='${['a8f3c2e1', 'b7d94e06'].join('')}']`],
    ['a session id on an ancestor', `#${UUID} > div > div > textarea`],
    ['a user id as the id', '#user-90210731'],
    ['an escaped e-mail address as the id', `#${EMAIL.replace(/[.@]/g, (character) => `\\${character}`)}`],
    ['a hex-escaped id', '#\\32 fa-field'],
    ['a value without quotes', 'input[data-draft=hello]'],
    // Review of je37: an attribute selector the rule cannot read is refused, not let through
    ['an attribute with a namespace, which the rule does not read', 'input[*|data-draft="x"]'],
    ['an attribute with no closing bracket', 'input[data-draft="x"']
  ])('refuses %s, which a pick could store before je37', (_name, selector) => {
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(false);
  });

  // CodeRabbit on PR #639 (pickedValues.ts:161): the name was read as typed, so an escape in it hid a
  // sensitive word, and an escaped `]` hid the value. Chrome matches the element by each of these
  it.each([
    ['an escaped ] in the name, before a draft', 'textarea[data-x\\]="Draft: merger closes Friday"]'],
    ['a sensitive name with a character escaped', '[data-se\\ssion="true"]'],
    ['a sensitive name with a hex escape', '[data-se\\73sion="true"]'],
    ['a sensitive name with a hex escape and its space', '[data-se\\73 sion="true"]'],
    ['a sensitive name with a hex escape of six digits', '[data-se\\000073sion="true"]'],
    ['a sensitive name that ends with a hex escape', '[data-sessio\\6e="true"]'],
    ['a sensitive name that ends with a hex escape and its space', '[data-sessio\\6e ="true"]'],
    ['a sensitive name without a value, a character escaped', '[data-se\\ssion]'],
    ['a sensitive name without a value, that ends with a hex escape and its space', '[data-sessio\\6e ]'],
    ['an escaped ] at the end, which closes nothing', '[data-draft\\]']
  ])('refuses %s', (_name, selector) => {
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(false);
  });

  // The value side of the same: an escaped `]` ended a value without quotes, and what follows was not read.
  // The browser reads each of these as one value, which holds the word
  it.each([
    ['an escaped ] before the sensitive word', '[aria-label=Send\\]session]'],
    ['an escaped ] first', '[aria-label=\\]session]'],
    ['an escaped backslash, then an escaped ]', '[aria-label=Send\\\\\\]session]'],
    ['an escaped ], the value compared in any case', '[aria-label=Send\\]session i]'],
    ['an escaped ] in a placeholder', '[placeholder=Ask\\]token]'],
    ['an escaped ] written in hex', '[aria-label=Send\\5dsession]'],
    ['an escaped ] written in hex, with its space', '[aria-label=Send\\5d session]'],
    ['an escaped space', '[aria-label=Send\\ session]'],
    ['an escaped [', '[aria-label=Send\\[session]'],
    ['an escaped quote', '[aria-label=Send\\"session]'],
    ['an escape in the word itself', '[aria-label=se\\ssion]'],
    ['an escaped ] between quotes', '[aria-label="Send\\]session"]']
  ])('refuses a value with %s', (_name, selector) => {
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(false);
  });

  it.each([
    'textarea[data-testid=chat-input]',
    'button[aria-label=Send]',
    'button[aria-label=Envoyé i]',
    'button[type=submit][aria-expanded=false]',
    'textarea[data-draft=true]',
    'button[aria-label=Send].w-\\[10px\\]',
    '[aria-label="Send\\]message"]',
    "[placeholder='Ask \\[anything\\]']"
  ])('keeps %s, whose value is an ordinary one', (selector) => {
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(true);
  });

  // Not read, so not checked: refused whole, as any attribute selector the rule cannot read. The picker
  // writes its values between quotes
  it('refuses a value without quotes that holds an escape, a harmless one too', () => {
    expect(selectorKeepsOnlyKeptValues('textarea[data-testid=chat\\-input]')).toBe(false);
  });

  it.each([
    ['a character escaped', 'textarea[data-te\\stid="chat-input"]'],
    ['a hex escape', 'textarea[data-te\\73tid="chat-input"]'],
    ['a hex escape and its space', 'textarea[data-test\\69 d="chat-input"]'],
    ['a hex escape at its end', 'textarea[data-testi\\64="chat-input"]'],
    ['a hex escape and its space at its end', 'textarea[data-testi\\64 ="chat-input"]']
  ])('keeps an attribute a pick keeps, its name written with %s', (_name, selector) => {
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(true);
  });

  it('keeps an escaped bracket in a class, which opens no attribute selector', () => {
    expect(selectorKeepsOnlyKeptValues('textarea.w-\\[10px\\]')).toBe(true);
    expect(selectorKeepsOnlyKeptValues('.w-\\[10px\\] textarea[data-testid="chat-input"]')).toBe(true);
    expect(selectorKeepsOnlyKeptValues('.w-\\[10px\\] textarea[data-draft="hello"]')).toBe(false);
    // An escaped backslash, then a bracket that does open one
    expect(selectorKeepsOnlyKeptValues('.w\\\\[*|data-draft="hello"]')).toBe(false);
  });

  // Copilot on PR #639 (pickedValues.ts:168): the browser reads U+00A0, and any space of Unicode but its own
  // five, as a character of a name, where `\s` ended the name there and the rest was not checked
  it.each([
    ['an id', '#composer\u00A0session-send'],
    ['an id whose words alone would each be kept', '#composer\u00A0send'],
    ['an id, U+3000', '#composer\u3000session-send'],
    ['the end of an attribute name', '[data-testid\u00A0="merger"]'],
    ['the start of an attribute name', '[\u00A0data-testid="merger"]'],
    ['a value without quotes, before an s', '[data-testid=merger\u00A0s]'],
    ['the ids an attribute names', '[aria-describedby="merger\u00A0closes"]'],
    ['the end of the ids an attribute names', '[aria-describedby="merger\u00A0"]']
  ])('refuses %s, with a space the browser reads as part of it', (_name, selector) => {
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(false);
  });

  it.each([' ', '\t', '\n', '\r', '\f'])('reads %j between names, as the browser does', (space) => {
    expect(selectorKeepsOnlyKeptValues(`#composer${space}textarea[${space}data-testid${space}=${space}"chat-input"${space}i${space}]`)).toBe(true);
    expect(selectorKeepsOnlyKeptValues(`textarea[aria-describedby="${space}composer-hint${space}composer-count${space}"]`)).toBe(true);
    expect(selectorKeepsOnlyKeptValues(`#composer${space}#session-send`)).toBe(false);
    expect(selectorKeepsOnlyKeptValues(`textarea[${space}data-draft${space}=${space}"hello"${space}]`)).toBe(false);
  });

  // Copilot on PR #639 (pickedValues.ts:217): an escaped `#` of a class was read as an id. Tailwind writes
  // such classes
  it.each([
    '.bg-\\[\\#fff\\]',
    'div.bg-\\[\\#1a73e8\\] > textarea.composer',
    // An escaped backslash, then an escaped `#`: the class `box\#session-send`
    '.box\\\\\\#session-send'
  ])('keeps %s, whose # is a character of a class', (selector) => {
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(true);
  });

  it.each([
    ['after a class with an escaped #', '.bg-\\[\\#fff\\] #session-send'],
    ['on the element of that class', '.bg-\\[\\#fff\\]#session-send'],
    ['after an escaped backslash', '.box\\\\#session-send'],
    ['after a backslash escaped in hex', '.box\\5c#session-send'],
    ['that holds an escaped #', '#composer\\#session-send']
  ])('refuses the id %s', (_name, selector) => {
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(false);
  });

  it('reads a hex escape as CSS does', () => {
    expect(selectorKeepsOnlyKeptValues('#\\63 omposer')).toBe(true);
  });

  // Review of je37: String.fromCodePoint threw a RangeError past U+10FFFF
  it.each([
    ['past U+10FFFF', '#\\FFFFFF'],
    ['of zero', '#\\0 composer'],
    ['of a surrogate', '#\\D800 composer']
  ])('reads an escape %s as U+FFFD, and refuses the id, without throwing', (_name, selector) => {
    expect(() => selectorKeepsOnlyKeptValues(selector)).not.toThrow();
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(false);
  });

  // Review of je37: a run of `[` made the expression backtrack, 14.5 s to decode 32,000 of them.
  // Each case runs in a millisecond; before the fix, the first one outlasted the test's timeout
  const RUN_LENGTH = 32_000;
  const runOf = (unit: string): string => unit.repeat(Math.ceil(RUN_LENGTH / unit.length)).slice(0, RUN_LENGTH);

  it.each(['[', '[a="', '[a='])(`refuses at once a run of %s ${RUN_LENGTH.toLocaleString('en-US')} characters long`, (unit) => {
    const selector = runOf(unit);

    expect(selector).toHaveLength(RUN_LENGTH);
    expect(selectorKeepsOnlyKeptValues(selector)).toBe(false);
  });

  // Each escape of a name must be read one way only: with several ways to split the digits of `\abcdef`,
  // 9 of them took 0.4 s and each one more six times that. The rows are as long as a selector that is
  // read, since a longer one is refused unread. runInNewContext stops an expression that does not end
  it.each(['\\abcdef', '\\abcdef ', '\\a ', '\\a', '\\[', '[\\[', '\\]'])(`refuses at once a name of ${String(MAX_SELECTOR_LENGTH)} characters made of %j, with no closing bracket`, (unit) => {
    const selector = `[${unit.repeat(MAX_SELECTOR_LENGTH)}`.slice(0, MAX_SELECTOR_LENGTH);

    expect(selector).toHaveLength(MAX_SELECTOR_LENGTH);
    expect(runInNewContext('read()', { read: () => selectorKeepsOnlyKeptValues(selector) }, { timeout: 4000 })).toBe(false);
  });

  it(`reads a selector up to ${String(MAX_SELECTOR_LENGTH)} characters, the longest a configuration code accepts, and refuses a longer one unread`, () => {
    const longest = `textarea.${'x'.repeat(MAX_SELECTOR_LENGTH - 'textarea.'.length)}`;

    expect(longest).toHaveLength(MAX_SELECTOR_LENGTH);
    expect(selectorKeepsOnlyKeptValues(longest)).toBe(true);
    expect(selectorKeepsOnlyKeptValues(`${longest}x`)).toBe(false);
  });
});
