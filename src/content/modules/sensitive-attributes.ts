/**
 * Whether the attributes of an element say that it holds, or is around, a password, a card, an account, a
 * key... The Element picker refuses it then (docs/ELEMENT_PICKER_SECURITY.md, section 1). In doubt it
 * refuses: an element refused costs the user another click, beside it.
 */

/** Looked for inside longer words too, since a form can write `userpin` or `cardnumber` */
const SENSITIVE_WORDS = /password|secret|token|key|credential|private|ssn|credit|card|cvv|pin|bank|account/i;

/** Ordinary words that hold the letters of one of those: `typing`, `wrapping`... for the last */
const ORDINARY_LETTERS = /[Kk]eyboard|[Ss]pinner|(?<=[a-z])ping(?![a-z])/g;

/** A class name of a page's layout, once written with dashes: a card, an account menu, and their parts */
const LAYOUT_CLASS = /^(?:mui-)?(?:card|account-menu)(?:-(?:root|container|wrapper|content|body|header|footer|title|actions|media|button|icon))*$/;

/** Class names that make the card beside them a payment card: `card number`, `payment card` */
const OF_A_PAYMENT_CARD = /(?:^|[\s-])(?:number|num|no|holder|owner|name|expiry|expiration|exp|cvc|csc|code|security|verification|debit|payment|billing|gift|cc)(?:$|[\s-])/;

/** The label of a button that pins a chat, not that of a PIN */
const PINS_A_CHAT = /^(?:un)?pin (?:this|the) (?:chat|conversation|thread|message)$/i;

/** What the user types in, whatever the page makes it of */
const FIELDS = 'input, select, textarea, [contenteditable], [role="textbox"], [role="searchbox"], [role="combobox"], [role="spinbutton"]';

/** An attribute that holds one of the sensitive words, in its name or in its value */
export interface SensitiveAttribute {
  name: string;
  in: 'name' | 'value';
}

const withDashes = (className: string): string => className.replace(/([a-z])(?=[A-Z])/g, '$1-').toLowerCase().replace(/[-_]+/g, '-');

const withoutLayoutClasses = (value: string): string => {
  const others = value.split(/\s+/).filter((className) => !LAYOUT_CLASS.test(withDashes(className)));
  return OF_A_PAYMENT_CARD.test(withDashes(others.join(' '))) ? value : others.join(' ');
};

/** The attribute's value less its ordinary words, each left as a space so that what is around it stays apart */
const withoutOrdinaryWords = (name: string, value: string): string => {
  if ((name === 'aria-label' || name === 'title') && PINS_A_CHAT.test(value.trim())) {
    return '';
  }
  return (name === 'class' ? withoutLayoutClasses(value) : value).replace(ORDINARY_LETTERS, ' ');
};

const attributeWithAWord = (element: Element, { ordinary }: { ordinary: boolean }): SensitiveAttribute | null => {
  // By their names: `attributes` of a form is its field of that name, if it has one
  for (const name of element.getAttributeNames()) {
    const value = element.getAttribute(name) ?? '';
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

/**
 * Whether an ordinary word is taken as ordinary on this element: not on a field, nor on what is in one or
 * holds one the picker refuses, nor on a site's own element, whose fields can be out of sight. A field named
 * `ccnum` was refused for its class alone: none refused before those words were told apart is picked since
 */
const takesOrdinaryWords = (element: Element, blockedSelectors: string): boolean =>
  !element.localName.includes('-')
  && element.closest(FIELDS) === null
  && element.querySelector(blockedSelectors) === null
  && !Array.from(element.querySelectorAll(FIELDS)).some((field) => attributeWithAWord(field, { ordinary: false }) !== null);

/** The attribute the picker refuses this element for, if any. `blockedSelectors` find what it refuses for itself */
export const sensitiveAttributeOf = (element: Element, blockedSelectors: string): SensitiveAttribute | null => {
  const found = attributeWithAWord(element, { ordinary: false });
  return found && takesOrdinaryWords(element, blockedSelectors) ? attributeWithAWord(element, { ordinary: true }) : found;
};
