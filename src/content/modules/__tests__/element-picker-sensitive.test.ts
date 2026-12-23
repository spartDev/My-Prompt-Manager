/**
 * What the Element picker refuses for what it may hold, and what it does not (My-Prompt-Manager-hx23), each
 * case pointed at and clicked through the picker. Its rules, in docs/ELEMENT_PICKER_SECURITY.md, section 1:
 * the blocked selectors, what is inside one, and the words of the attributes, whose letters were looked for
 * inside any word, so a card, a spinner or "Pin this chat" was refused as a card number or a PIN is.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { userClicks, userMoves } from '../../../test/helpers/trusted-events';
import { ElementPicker } from '../element-picker';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn(() => false)
}));

/** Points at the element and clicks it: whether it is picked, and why it is refused */
const pick = (element: Element): { picked: boolean; reason: string | undefined } => {
  const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(element);
  vi.mocked(chrome.runtime.sendMessage).mockClear();
  const picker = new ElementPicker();
  picker.activate();
  userMoves();
  userClicks();
  picker.deactivate();
  elementFromPoint.mockRestore();
  const warning = document.getElementById('mpm-security-warning');
  warning?.remove();
  return {
    picked: vi.mocked(chrome.runtime.sendMessage).mock.calls.some(([message]) => (message as { type?: string }).type === 'ELEMENT_SELECTED'),
    reason: /^Cannot select this element: (.*)\. For security reasons/.exec(warning?.textContent ?? '')?.[1]
  };
};

/** The first element of the HTML that `selector` finds, or its first element. Left out of the page, where happy-dom loads a frame */
const elementOf = (html: string, selector = '*'): Element => {
  const root = document.createElement('main');
  root.innerHTML = html;
  const element = root.querySelector(selector);
  if (!element) { throw new Error(`no ${selector} in ${html}`); }
  return element;
};

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
/** The ways a form writes a name: kebab-case, snake_case, camelCase, in one word, as a label, and as Rails and PHP nest one */
const written = (name: string): string[] => {
  const words = name.split(' ');
  const camel = [words[0], ...words.slice(1).map(capital)].join('');
  return [...new Set([words.join('-'), words.join('_'), camel, words.join(''), capital(name), `user[${words.join('_')}]`])];
};

/** Those of these elements the picker would pick, as it points at each: the highlight is red on one it refuses */
const pickable = (elements: Element[]): string[] => {
  const picker = new ElementPicker();
  picker.activate();
  const elementFromPoint = vi.spyOn(document, 'elementFromPoint');
  const found = elements.filter((element) => {
    elementFromPoint.mockReturnValue(element);
    userMoves();
    expect(document.getElementById('mpm-element-info')?.textContent).toContain('Element Info');
    return document.querySelector('#mpm-element-info .warning') === null;
  });
  elementFromPoint.mockRestore();
  picker.deactivate();
  return found.map((element) => element.outerHTML);
};
const withAttribute = (tag: string, attribute: string, value: string): Element => {
  const element = document.createElement(tag);
  element.setAttribute(attribute, value);
  return element;
};

const inValue = (attribute: string) => `Sensitive attribute value detected: ${attribute}="[REDACTED]"`;
const inName = (attribute: string) => `Sensitive attribute detected: ${attribute}`;
const matches = (selector: string) => `Sensitive field detected: ${selector}`;
const INSIDE = 'Element is within a sensitive container';

describe('Element picker: the ordinary elements it picks (My-Prompt-Manager-hx23)', () => {
  it.each([
    ['a card', '<div class="card"></div>'],
    ['a spinner', '<div class="spinner"></div>'],
    ['the keyboard shortcuts', '<button class="keyboard-shortcuts"></button>'],
    ['an account menu', '<button class="account-menu"></button>'],
    ['a typing indicator', '<div class="typing-indicator"></div>'],
    ['the wrapping of an input', '<div class="input-wrapping"></div>'],
    ['the content of a Material UI card', '<div class="MuiCardContent-root"></div>'],
    ['a button with an access key', '<button accesskey="k"></button>'],
    ['the button that pins a chat', '<button aria-label="Pin this chat"></button>']
  ])('%s: %s', (_name, html) => {
    expect(pick(elementOf(html))).toEqual({ picked: true, reason: undefined });
  });

  it.each([
    ['a Material UI card', '<div class="MuiPaper-root MuiCard-root"></div>'],
    ['the parts of a card, however they are written', '<div class="card__body cardHeader card-footer"></div>'],
    ['an account menu in camelCase', '<div class="accountMenu"></div>'],
    ['the button that unpins a conversation, its title too', '<button aria-label="Unpin the conversation" title="Unpin the conversation"></button>'],
    ['a card around the chat box, its files too', '<div class="card"><textarea placeholder="Ask anything"></textarea><input type="file"></div>'],
    ['a card around a field that is not refused', '<div class="card"><input type="text" name="title"></div>'],
    ["a card around the site's own elements, none a sensitive field", '<div class="card"><rich-textarea aria-label="Ask anything"></rich-textarea><mat-icon>send</mat-icon></div>'],
    ['a card whose classes only look like the words of a form', '<div class="card no-border placeholder-shown panel expanded filename css-1pan" id="space-between"></div>']
  ])('and what is like them: %s', (_name, html) => {
    expect(pick(elementOf(html))).toEqual({ picked: true, reason: undefined });
  });
});

describe('Element picker: the sensitive elements it refuses, and by which rule', () => {
  it.each([
    // The blocked selectors
    ['a password', '<input type="password">', matches('input[type="password"]')],
    ['a hidden field', '<input type="hidden">', matches('input[type="hidden"]')],
    ['a phone number', '<input type="tel">', matches('input[type="tel"]')],
    ['an e-mail address', '<input type="email">', matches('input[type="email"]')],
    ['a field of type ssn', '<input type="ssn">', matches('input[type="ssn"]')],
    ['a field the page marks sensitive', '<input data-sensitive>', matches('input[data-sensitive]')],
    ['a field the page marks private', '<input data-private>', matches('input[data-private]')],
    ['a card number, by its autocomplete', '<input autocomplete="cc-number">', matches('[autocomplete*="cc-"]')],
    ['a security code, by its autocomplete', '<input autocomplete="billing cc-csc">', matches('[autocomplete*="cc-"]')],
    ['a new password, by its autocomplete', '<input autocomplete="new-password">', matches('[autocomplete*="password"]')],
    ['an amount, by its autocomplete', '<input autocomplete="transaction-amount">', matches('[autocomplete*="transaction-"]')],
    ['a one-time code', '<input autocomplete="one-time-code">', matches('[autocomplete*="one-time-code"]')],
    ['what the page calls sensitive', '<div class="sensitive"></div>', matches('.sensitive')],
    ['a password, by its test id', '<div data-testid="login-password"></div>', matches('[data-testid*="password"]')],
    ['a security code, by its id', '<div id="cvv-row"></div>', matches('[id*="cvv"]')],
    ['a PIN, by its id', '<div id="pin-row"></div>', matches('[id*="pin"]')],
    ['a card, by its name', '<input name="creditcard">', matches('[name*="creditcard"]')],
    ['a social security number, by its name', '<input name="ssn">', matches('[name*="ssn"]')],
    ['a password, by its label', '<button aria-label="Show password"></button>', matches('[aria-label*="password"]')],
    ['a frame', '<iframe></iframe>', matches('iframe')],
    // What is inside one of them
    ['what is inside a sensitive container', '<div class="sensitive"><span></span></div>', INSIDE, 'span'],
    // Each word, in the value of an attribute
    ['password', '<input id="user-password">', inValue('id')],
    ['secret', '<input id="client-secret">', inValue('id')],
    ['token', '<input id="access-token">', inValue('id')],
    ['key', '<input id="api-key">', inValue('id')],
    ['credential', '<input id="credentials">', inValue('id')],
    ['private', '<input id="cle-private">', inValue('id')],
    ['ssn', '<input id="ssn">', inValue('id')],
    ['credit', '<input id="tarjeta-credito">', inValue('id')],
    ['card', '<input id="card-number">', inValue('id')],
    ['cvv', '<input name="cvv">', inValue('name')],
    ['pin', '<input name="userpin">', inValue('name')],
    ['bank', '<input id="bank">', inValue('id')],
    ['account', '<input id="account-number">', inValue('id')],
    // And in its name
    ['an attribute named after one', '<div data-api-key="7"></div>', inName('data-api-key')]
  ] as Array<[name: string, html: string, reason: string, selector?: string]>)('%s: %s', (_name, html, reason, selector) => {
    expect(pick(elementOf(html, selector))).toEqual({ picked: false, reason });
  });

  // The ordinary words, near what they are not
  it.each([
    ['a card number', '<div class="card-number"></div>', inValue('class')],
    ['a card number in one word', '<div class="cardnumber"></div>', inValue('class')],
    ['the place of a card field another site fills in', '<div class="card-element"></div>', inValue('class')],
    ['a card, and its number', '<div class="card card-number"></div>', inValue('class')],
    ...['card number', 'Card cardHolder', 'MuiCard-root expiry', 'card cvc', 'payment card', 'debit-row card', 'cc card', 'card no', 'card num'].map((classes): [string, string, string] =>
      ['a payment card, by the class beside it', `<div class="${classes}"></div>`, inValue('class')]),
    ['the card of an account', '<div class="account-card"></div>', inValue('class')],
    ['an account', '<div class="account"></div>', inValue('class')],
    ['an account number', '<div class="account-number"></div>', inValue('class')],
    ['a card that its id names', '<div class="card" id="card"></div>', inValue('id')],
    ['an account menu that its test id names', '<div data-testid="account-menu"></div>', inValue('data-testid')],
    ['a keypad', '<div class="keypad"></div>', inValue('class')],
    ['a PIN on a keyboard', '<div class="keyboard-pin"></div>', inValue('class')],
    ['a key, before letters that are ordinary', '<div class="apikeyping"></div>', inValue('class')],
    ['a word that starts as "ping" does', '<div class="ping"></div>', inValue('class')],
    ['a PIN before more letters', '<div class="userpingrid"></div>', inValue('class')],
    ['an access key, which is not the attribute', '<div class="accesskey"></div>', inValue('class')],
    ['an access key in an attribute of the page', '<div data-accesskey="7"></div>', inName('data-accesskey')],
    ['an accesskey attribute that names a PIN', '<div accesskey="pin"></div>', inValue('accesskey')],
    ['a PIN', '<div aria-label="PIN"></div>', inValue('aria-label')],
    ['the label "Pin" alone', '<div aria-label="Pin"></div>', inValue('aria-label')],
    ['a PIN to type', '<div aria-label="Enter your PIN"></div>', inValue('aria-label')],
    ['a PIN code', '<div aria-label="Pin this code"></div>', inValue('aria-label')],
    ['a PIN beside the chat that is pinned', '<div aria-label="Pin this chat with your PIN"></div>', inValue('aria-label')],
    ['a pinned chat in another attribute than a label', '<div data-hint="Pin this chat"></div>', inValue('data-hint')]
  ])('refuses %s: %s', (_name, html, reason) => {
    expect(pick(elementOf(html))).toEqual({ picked: false, reason });
  });
});

/**
 * What the picker refuses a field for by none of its words, in English, French and Spanish: alone, such a
 * name refuses nothing, as before; beside an ordinary word, it leaves a doubt
 */
const NAMES_WITH_NO_WORD = [
  'number', 'num', 'owner', 'holder', 'name', 'cc num', 'cc number', 'ccnum', 'ccn', 'cc', 'pan', 'no', 'expiry', 'expires', 'expiration date', 'exp', 'exp date', 'month', 'year', 'cvc', 'cvc2', 'csc', 'cid', 'last4', 'last-4',
  'security', 'security code', 'verification code', 'verif', 'debit', 'payment method', 'billing', 'checkout', 'visa', 'amex', 'stripe', 'gift', 'iban', 'bic', 'swift', 'rib', 'routing', 'routing number', 'sort code',
  'login', 'username', 'passwd', 'pwd', 'pass', 'passcode', 'passphrase', 'otp', 'totp', 'mfa', 'one time code', 'social', 'social security number', 'sin', 'nss', 'nir', 'dni', 'tax id', 'passport', 'signature', 'bearer',
  'numero carte', 'carte bancaire', 'cryptogramme', 'code securite', 'numéro de sécurité', 'compte', 'mot de passe', 'motdepasse', 'mdp', 'cle api', 'contrasena', 'contraseña', 'clave', 'tarjeta', 'codigo', 'código', 'seguridad', 'cuenta'
];

describe('Element picker: where an ordinary word is not taken as ordinary', () => {
  const ORDINARY = [
    'class="card"', 'class="spinner"', 'class="keyboard-shortcuts"', 'class="account-menu"', 'class="typing-indicator"', 'class="input-wrapping"',
    'class="MuiCardContent-root"', 'accesskey="k"', 'aria-label="Pin this chat"'
  ];
  /** Those of the ordinary attributes with which the element, `ORDINARY` in the HTML, is picked */
  const pickedWith = (html: string, selector: string) =>
    ORDINARY.filter((attribute) => pick(elementOf(html.replace('ORDINARY', attribute), selector)).picked);

  // A field whose own name says nothing (`ccnum`) was refused for its class: none refused before is picked now
  it.each([
    ['an input', '<input type="text" name="ccnum" ORDINARY>', 'input'],
    ['a select', '<select ORDINARY></select>', 'select'],
    ['a textarea', '<textarea ORDINARY></textarea>', 'textarea'],
    ['a rich text field', '<div contenteditable="true" ORDINARY></div>', 'div'],
    ['what is inside a rich text field', '<div contenteditable="true"><p ORDINARY></p></div>', 'p'],
    ['a text field by its role', '<div role="textbox" ORDINARY></div>', 'div'],
    ['a search field by its role', '<div role="searchbox" ORDINARY></div>', 'div'],
    ['a list with a field by its role', '<div role="combobox" ORDINARY></div>', 'div'],
    ['a field by the first of its roles', '<div role="textbox combobox" ORDINARY></div>', 'div'],
    ['a field by another of its roles, in capitals', '<div role="group TextBox" ORDINARY></div>', 'div'],
    // Its role holds "pin", which refuses it whatever its other attributes: only what is inside tells
    ['what is inside a number field by its role', '<div role="spinbutton"><span ORDINARY></span></div>', 'span'],
    ["a site's own element, whose fields the picker cannot see", '<payment-field ORDINARY></payment-field>', 'payment-field'],
    ["another site's page, in an object", '<object ORDINARY></object>', 'object'],
    ["another site's page, embedded", '<embed ORDINARY>', 'embed']
  ])('on %s', (_name, html, selector) => {
    expect(pickedWith(html, selector)).toEqual([]);
  });

  it.each([
    ['a password', '<input type="password">'],
    ['a card number', '<input autocomplete="cc-number">'],
    ['a card field another site fills in', '<iframe></iframe>'],
    ['one it fills in from an object', '<p><object data="https://pay.example/card"></object></p>'],
    ['one it fills in from an embed', '<embed src="https://pay.example/card">'],
    ['a field a form calls sensitive, by one of its roles', '<div role="textbox combobox" aria-label="CVC"></div>'],
    ['a field whose name alone is refused', '<label><input type="text" name="accountNumber"></label>'],
    ['a field with an ordinary word', '<input type="text" class="card">'],
    ['a field a form calls sensitive by another word', '<input type="text" name="cvc">'],
    // The site's own elements keep their field in a shadow root, which can come later
    ["a password field of the site's own", '<sl-input type="password" label="Password"></sl-input>'],
    ['a password field of Material Web', '<div><md-outlined-text-field type="password"></md-outlined-text-field></div>'],
    ["a payment field of the site's own", '<payment-field name="card-number"></payment-field>'],
    ["a password field of the site's own, by its tag", '<vaadin-password-field></vaadin-password-field>'],
    ["a field of the site's own, by its tag", '<api-key-field></api-key-field>'],
    ["a field of the site's own, by its tag, in another word", '<payment-element></payment-element>'],
    ["a field of the site's own, by another word", '<x-field data-name="cvc"></x-field>']
  ])('on what holds %s', (_name, field) => {
    expect(pickedWith(`<div ORDINARY>${field}</div>`, 'div')).toEqual([]);
  });

  // Only a field tells: the place a payment service has not filled in yet holds none (ELEMENT_PICKER_SECURITY.md, section 1)
  it('but around a plain element with a sensitive name, each of them is', () => {
    const card = '<div ORDINARY><div id="card-element"></div></div>';
    expect(pickedWith(card, 'div')).toEqual(ORDINARY);
    expect(pickedWith(card, '#card-element')).toEqual([]);
    expect(pickedWith(card.replace('></div>', '><iframe></iframe></div>'), 'div')).toEqual([]);
  });

  describe('on the label of a field elsewhere in the page', () => {
    /** Those of the ordinary attributes with which the label of this field is picked */
    const labelPickedWith = (field: string) => ORDINARY.filter((attribute) => {
      const form = document.body.appendChild(document.createElement('form'));
      form.innerHTML = `<label for="field-1" ${attribute}>Yours</label>${field}`;
      const label = form.querySelector('label');
      expect(label?.control?.id).toBe('field-1');
      const { picked } = pick(label ?? form);
      form.remove();
      return picked;
    });

    it.each([
      ['a password', '<input id="field-1" type="password">'],
      ['a field whose name alone is refused', '<input id="field-1" name="accountNumber">'],
      ['a field a form calls sensitive by another word', '<input id="field-1" name="cvc">'],
      ['a list a form calls so', '<select id="field-1" name="expiry"></select>']
    ])('%s', (_name, field) => {
      expect(labelPickedWith(field)).toEqual([]);
    });

    it('but the label of a chat box is picked with each', () => {
      expect(labelPickedWith('<textarea id="field-1" placeholder="Ask anything"></textarea>')).toEqual(ORDINARY);
    });
  });

  describe('where a shadow root keeps from the picker what an element holds', () => {
    /** The host of a shadow root with a password: the element itself, or one it holds */
    const cardWith = (host: 'itself' | 'held', attribute: string): Element => {
      const card = elementOf(`<div ${attribute}><section><p></p></section></div>`, 'div');
      (host === 'itself' ? card : elementIn(card, 'p')).attachShadow({ mode: 'open' }).innerHTML = '<input type="password">';
      return card;
    };
    const answers = vi.mocked(chrome.dom.openOrClosedShadowRoot);
    const byItself = answers.getMockImplementation();
    // Left as they are, the answers below would refuse whatever the tests after them point at
    afterEach(() => { if (byItself) { answers.mockImplementation(byItself); } });
    const elementIn = (root: Element, selector: string): Element => root.querySelector(selector) ?? root;

    it.each(['itself', 'held'] as const)('its own or that of what it holds: %s', (host) => {
      expect(ORDINARY.filter((attribute) => pick(cardWith(host, attribute)).picked)).toEqual([]);
    });

    it('closed, which only Chrome tells a content script', () => {
      answers.mockImplementation((element) => (element.localName === 'p' ? ({} as ShadowRoot) : null));
      expect(pickedWith('<div ORDINARY><p></p></div>', 'div')).toEqual([]);
    });

    it('nor when Chrome gives no answer', () => {
      answers.mockImplementation(() => { throw new Error('Extension context invalidated.'); });
      expect(pickedWith('<div ORDINARY></div>', 'div')).toEqual([]);
    });
  });

  const inAnAttributeName = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/-$/, '');
  const besideAnOrdinaryWord = (value: string): Element[] => [
    ['div', 'id', value], ['label', 'for', value], ['div', 'aria-label', value], ['div', 'data-field', value], ['div', `data-${inAnAttributeName(value)}`, ''], ['div', 'class', value]
  ].map(([tag, attribute, name]) => {
    const element = withAttribute(tag, attribute, name);
    element.classList.add('card');
    return element;
  });
  it.each(NAMES_WITH_NO_WORD)('beside "%s", however it is written', (name) => {
    expect(pickable(written(name).flatMap(besideAnOrdinaryWord))).toEqual([]);
  });

  it.each(['id="cvc"', 'data-field="Security code"'])('beside %s, any of them', (attribute) => {
    expect(pickedWith(`<div ORDINARY ${attribute}></div>`, 'div')).toEqual([]);
  });

  it('beside any other name, each of them is', () => {
    expect(pickable(besideAnOrdinaryWord('message list')).length).toBe(6);
  });

  it('and such a name alone refuses nothing, as before', () => {
    expect(NAMES_WITH_NO_WORD.filter((name) => pickable([withAttribute('input', 'name', name)]).length === 0)).toEqual([]);
  });
});

/** What login, payment and settings forms call their fields, in English, French and Spanish */
const REAL_FIELDS = [
  // Passwords
  'password', 'current password', 'new password', 'old password', 'confirm password', 'password confirmation', 'user password', 'login password', 'account password', 'wifi password',
  // Cards
  'card number', 'card no', 'card num', 'card holder', 'card holder name', 'card owner', 'name on card', 'card expiry', 'card exp month', 'card exp year', 'card cvc', 'card cvv', 'card csc',
  'card code', 'card security code', 'card verification value', 'card pin', 'credit card', 'credit card number', 'debit card number', 'payment card number', 'billing card number',
  'encrypted card number', 'sq card number', 'gift card', 'cvv', 'cvv2', 'numero carte credit', 'carte credit', 'tarjeta credito', 'numero tarjeta credito',
  // Accounts and PINs
  'account', 'account number', 'account no', 'account id', 'bank account', 'bank account number', 'bank name', 'bank code', 'bank routing number', 'savings account',
  'pin', 'pin code', 'pin number', 'user pin', 'new pin', 'confirm pin', 'login pin', 'atm pin', 'sim pin', 'transaction pin', 'code pin', 'codigo pin', 'numero pin',
  // Social security
  'ssn', 'ssn last 4', 'user ssn', 'tax ssn', 'numero ssn',
  // Keys, tokens and secrets
  'key', 'api key', 'access key', 'secret key', 'private key', 'public key', 'ssh key', 'license key', 'encryption key', 'recovery key', 'webhook key', 'open ai api key', 'aws access key id',
  'token', 'access token', 'auth token', 'refresh token', 'bearer token', 'csrf token', 'bot token', 'secret', 'client secret', 'shared secret', 'secret answer', 'secret question',
  'credential', 'credentials', 'code secret', 'cle secrete', 'clave secreta', 'numero secreto', 'token acceso'
];
describe('Element picker: the fields of real forms, whatever way they are written', () => {
  it.each(REAL_FIELDS)('refuses the field "%s"', (name) => {
    expect(pickable(written(name).flatMap((value) =>
      ['name', 'id', 'placeholder', 'aria-label'].map((attribute) => withAttribute('input', attribute, value))))).toEqual([]);
  });

  // The field's own wrapper, its label, or the place a payment service fills in. A class holds no space: two
  // classes, "card number", are read above
  it.each(REAL_FIELDS)('refuses what is around the field "%s", named as it is', (name) => {
    expect(pickable(written(name).flatMap((value) =>
      ['for', 'data-testid', ...(value.includes(' ') ? [] : ['class'])].map((attribute) => withAttribute('label', attribute, value))))).toEqual([]);
  });

  it('tells one it picks, for what these read', () => {
    expect(pickable([withAttribute('input', 'name', 'title'), withAttribute('input', 'name', 'card')])).toEqual(['<input name="title">']);
  });
});
