/**
 * Whether the attributes of an element say that it holds, or is around, a password, a card, an account, a
 * key... The Element picker refuses it then (docs/ELEMENT_PICKER_SECURITY.md, section 1). In doubt it
 * refuses: an element refused costs the user another click, beside it.
 */

import { own } from '../utils/own';

/** Looked for inside longer words too, since a form can write `userpin` or `cardnumber` */
const SENSITIVE_WORDS = /password|secret|token|key|credential|private|ssn|credit|card|cvv|pin|bank|account/i;

/** Ordinary words that hold the letters of one of those: `typing`, `wrapping`... for the last */
const ORDINARY_LETTERS = /[Kk]eyboard|[Ss]pinner|(?<=[a-z])ping(?![a-z])/g;

/** A class name of a page's layout, once written with dashes: a card, an account menu, and their parts */
const LAYOUT_CLASS = /^(?:mui-)?(?:card|account-menu)(?:-(?:root|container|wrapper|content|body|header|footer|title|actions|media|button|icon))*$/;

/** The label of a button that pins a chat, not that of a PIN */
const PINS_A_CHAT = /^(?:un)?pin (?:this|the) (?:chat|conversation|thread|message)$/i;

/**
 * What a form calls a sensitive field with none of those words, in English, French and Spanish: `cvc`, `iban`,
 * `mot de passe`. Many an ordinary element has one, `code` or `name`, so none refuses an element by itself:
 * beside an ordinary word, it leaves a doubt. The first are looked for inside longer words too
 */
const FORM_WORDS = new RegExp([
  /number|owner|expir|cvc|csc|securi|segur|verif|debit|payment|billing|checkout|login|username|passw|passphrase|passport|motdepasse|contrasen|iban|routing|social/,
  /bearer|signature|cryptogramme|compte|cuenta|tarjeta|numero|codigo|clave|code/,
  /(?<![a-z])(?:holder|carte|gift|visa|amex|stripe|swift|no(?![a-z-]))/,
  /(?<![a-z0-9])(?:name|num|exp|expdate|month|year|cc|ccn|ccnum|cid|pan|last-?4|bic|rib|pass|passe|pwd|mdp|cle|cleapi|otp|totp|mfa|sin|nss|nir|dni|tax|taxid)(?![a-z])/
].map(({ source }) => source).join('|'));

/** What the user types in, whatever the page makes it of */
const FIELDS = 'input, select, textarea, [contenteditable], [role~="textbox" i], [role~="searchbox" i], [role~="combobox" i], [role~="spinbutton" i]';

/** What shows another page in this one, whose fields are out of sight, as the `iframe` that the picker refuses for itself */
const OTHER_PAGES = 'object, embed';

/** An attribute that holds one of the sensitive words, in its name or in its value */
export interface SensitiveAttribute {
  name: string;
  in: 'name' | 'value';
}

const withDashes = (text: string): string => text.replace(/([a-z])(?=[A-Z])/g, '$1-').toLowerCase().replace(/[-_]+/g, '-');

const withoutLayoutClasses = (value: string): string => value.split(/\s+/).filter((className) => !LAYOUT_CLASS.test(withDashes(className))).join(' ');

/** The attribute's value less its ordinary words, each left as a space so that what is around it stays apart */
const withoutOrdinaryWords = (name: string, value: string): string => {
  if ((name === 'aria-label' || name === 'title') && PINS_A_CHAT.test(value.trim())) {
    return '';
  }
  return (name === 'class' ? withoutLayoutClasses(value) : value).replace(ORDINARY_LETTERS, ' ');
};

const attributesOf = (element: Element): Array<[name: string, value: string]> =>
  own(element, 'getAttributeNames')().map((name) => [name, own(element, 'getAttribute')(name) ?? '']);

const attributeWithAWord = (element: Element, { ordinary }: { ordinary: boolean }): SensitiveAttribute | null => {
  for (const [name, value] of attributesOf(element)) {
    // The key of a shortcut: only the attribute's own name is ordinary
    if (SENSITIVE_WORDS.test(name) && !(ordinary && name === 'accesskey')) {
      return { name, in: 'name' };
    }
    if (SENSITIVE_WORDS.test(ordinary ? withoutOrdinaryWords(name, value) : value)) {
      return { name, in: 'value' };
    }
  }
  return null;
};

/** Accents apart, and with the name of an attribute of the page: `data-cvc` */
const saysAFormField = (element: Element): boolean => attributesOf(element).some(([name, value]) =>
  FORM_WORDS.test(withDashes(`${name.startsWith('data-') ? name : ''} ${value}`.normalize('NFD').replace(/\p{M}/gu, ''))));

/** A site's own element, `payment-field`, whose fields can be out of sight */
const isTheSitesOwn = (element: Element): boolean => own(element, 'localName').includes('-');

/** Open or closed: what the page keeps in one is out of sight. The browser's own, of a video say, is not told */
const hasAShadowRoot = (element: Element): boolean => {
  try {
    return element instanceof HTMLElement && chrome.dom.openOrClosedShadowRoot(element) !== null;
  } catch {
    // No answer, as once the extension is gone
    return true;
  }
};

/** Whether a field, or an element of the site's own, can be a sensitive one, by the name of its tag and its attributes */
const canBeSensitive = (field: Element): boolean =>
  SENSITIVE_WORDS.test(own(field, 'localName')) || FORM_WORDS.test(own(field, 'localName'))
  || attributeWithAWord(field, { ordinary: false }) !== null || saysAFormField(field);

/** Whether what holds this element, or is its label, is around a field that can be sensitive, seen or out of sight */
const leavesADoubt = (held: Element, blockedSelectors: string): boolean =>
  hasAShadowRoot(held) || own(held, 'matches')(`${blockedSelectors}, ${OTHER_PAGES}`)
  || ((isTheSitesOwn(held) || own(held, 'matches')(FIELDS)) && canBeSensitive(held));

/** What an element is around: all it holds, and the field a label is for, which can be elsewhere in the page */
const heldBy = (element: Element): Element[] => {
  const field = element instanceof HTMLLabelElement ? element.control : null;
  return [...own(element, 'querySelectorAll')('*'), ...(field ? [field] : [])];
};

/**
 * Whether an ordinary word is taken as ordinary on this element: only where nothing leaves a doubt. Not on a
 * field, nor on what is in one, nor on a site's own element or another page shown in this one, nor beside a
 * word that a form calls a field by, nor around a field, seen or out of sight, that can be a sensitive one. A
 * field named `ccnum` was refused for its class alone: none refused before those words were told apart is
 * picked since
 */
const takesOrdinaryWords = (element: Element, blockedSelectors: string): boolean =>
  !isTheSitesOwn(element)
  && own(element, 'closest')(`${FIELDS}, ${OTHER_PAGES}`) === null
  && !saysAFormField(element)
  && !hasAShadowRoot(element)
  && !heldBy(element).some((held) => leavesADoubt(held, blockedSelectors));

/** The attribute the picker refuses this element for, if any. `blockedSelectors` find what it refuses for itself */
export const sensitiveAttributeOf = (element: Element, blockedSelectors: string): SensitiveAttribute | null => {
  const found = attributeWithAWord(element, { ordinary: false });
  return found && takesOrdinaryWords(element, blockedSelectors) ? attributeWithAWord(element, { ordinary: true }) : found;
};
