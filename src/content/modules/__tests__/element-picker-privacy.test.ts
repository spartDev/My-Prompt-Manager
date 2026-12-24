/**
 * What a pick sends, and what its Custom site's configuration code holds (My-Prompt-Manager-je37, My-Prompt-Manager-j6ge).
 *
 * Each case builds a page whose address has a path, a query and a fragment, puts a draft or a value
 * of the page's own in the element, then picks it through the real click path of the Element picker
 * and reads the ELEMENT_SELECTED message it sends. The Custom site is then built from that message as
 * AddCustomSiteForm builds it, exported with ConfigurationEncoder.encode and decoded again.
 *
 * Each case also checks what the pick keeps: the element is still found as the content script finds
 * it, by the fingerprint, then by the selector, so a pick that keeps nothing at all fails too. Where the
 * page gives the element no identifier a pick keeps, the fingerprint no longer finds it and the
 * selector does (`fingerprintFinds: false`).
 *
 * Token-shaped values, the e-mail address and the card number are built from parts, so no such string is written whole.
 */
import userEvent from '@testing-library/user-event';
import { decompressFromEncodedURIComponent } from 'lz-string';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfigurationEncoder } from '../../../services/configurationEncoder';
import { trusted, userClicks, userMoves } from '../../../test/helpers/trusted-events';
import type { CustomSite, ElementFingerprint } from '../../../types';
import { getElementFingerprintGenerator } from '../../utils/element-fingerprint';
import { ElementPicker } from '../element-picker';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn(() => false)
}));

const DRAFT = 'Draft: merger closes Friday';
const TOKEN = ['tk', '9f8e7d6c5b4a3f2e'].join('');
const EMAIL = ['jane.doe', 'example.org'].join('@');
const PATH = '/workspace/notes/42';
const QUERY = `invite=${TOKEN}&email=${encodeURIComponent(EMAIL)}`;
const FRAGMENT = 'reply-to-7c1d';
const OPAQUE_HEX = ['a8f3c2e1', 'b7d94e06'].join('');
const UUID = ['e5f6a7b8', '1c2d', '4e5f', '8a9b', '0c1d2e3f4a5b'].join('-');
const CARD_NUMBER = ['4111', '1111', '1111', '1111'].join(' ');
const JWT = [['eyJhbGciOiJIUzI1', 'NiJ9'].join(''), ['eyJzdWIiOiIx', 'MjM0NTY3ODkwIn0'].join(''), ['SflKxwRJSMeKKF2QT4fwpM', 'eJf36POk6yJV_adQssw5c'].join('')].join('.');

/** What no part of a pick, nor of its configuration code, may hold */
const PAGE_ADDRESS = [PATH, QUERY, TOKEN, EMAIL, encodeURIComponent(EMAIL), FRAGMENT];

interface PickCase {
  name: string;
  /** Builds the page and returns the element the user picks */
  build: () => Promise<HTMLElement> | HTMLElement;
  /** What the page holds that the pick must not keep */
  private: string[];
  /** What the pick keeps, at least, so that the fingerprint still names the element */
  kept: Partial<{ id: string; dataTestId: string; name: string; ariaLabel: string; placeholder: string }>;
  /** Whether the fingerprint alone still finds the element; else the selector does */
  fingerprintFinds?: false;
}

let root: Root | null = null;

/** A React composer whose textarea is controlled: React keeps its text content equal to what is typed */
const Composer = () => {
  const [draft, setDraft] = useState('');
  return createElement('textarea', {
    id: 'prompt-textarea',
    placeholder: 'Ask anything',
    value: draft,
    onChange: (event: { target: { value: string } }) => { setDraft(event.target.value); }
  });
};

const renderReactComposer = async (): Promise<HTMLTextAreaElement> => {
  const host = document.createElement('div');
  host.id = 'react-host';
  document.body.appendChild(host);
  await act(async () => {
    root = createRoot(host);
    root.render(createElement(Composer));
  });
  const textarea = host.querySelector('textarea');
  if (!textarea) {
    throw new Error('The React composer did not render');
  }
  await userEvent.type(textarea, DRAFT);
  return textarea;
};

const CASES: PickCase[] = [
  {
    name: 'a contenteditable composer holding a draft',
    build: () => {
      document.body.innerHTML = `
        <main id="chat">
          <div id="composer" contenteditable="true" role="textbox" aria-label="Write a message" data-testid="chat-input"><p>${DRAFT}</p></div>
        </main>`;
      return document.getElementById('composer') as HTMLElement;
    },
    private: [DRAFT, 'merger'],
    kept: { id: 'composer', dataTestId: 'chat-input', ariaLabel: 'Write a message' }
  },
  {
    name: "the composer's wrapper, around a field holding a draft",
    build: () => {
      document.body.innerHTML = `
        <main id="chat">
          <div class="composer-shell" data-testid="composer-shell">
            <div contenteditable="true" role="textbox"><p>${DRAFT}</p></div>
          </div>
        </main>`;
      return document.querySelector('.composer-shell') as HTMLElement;
    },
    private: [DRAFT, 'merger'],
    kept: { dataTestId: 'composer-shell' }
  },
  {
    name: 'a React controlled textarea after typing',
    build: renderReactComposer,
    private: [DRAFT, 'merger'],
    kept: { id: 'prompt-textarea', placeholder: 'Ask anything' }
  },
  {
    name: 'a field whose page copies the draft into a data- attribute',
    build: () => {
      document.body.innerHTML = `
        <form><input type="text" name="message" data-draft="hello" value="hello" class="msg"></form>
        <form><input type="text" class="msg"></form>`;
      return document.querySelector('[data-draft]') as HTMLElement;
    },
    private: ['hello'],
    kept: { name: 'message' }
  },
  {
    name: 'a draft copied into a data- attribute, holding a word the fingerprint filters',
    build: () => {
      document.body.innerHTML = `
        <form><input type="text" name="message" data-draft="session notes" class="msg"></form>
        <form><input type="text" class="msg"></form>`;
      return document.querySelector('[data-draft]') as HTMLElement;
    },
    private: ['session notes'],
    kept: { name: 'message' }
  },
  {
    name: 'an opaque token in data-id and a JWT in data-state',
    build: () => {
      document.body.innerHTML = `
        <div><textarea data-id="${OPAQUE_HEX}" data-state="${JWT}" placeholder="Message" class="box"></textarea></div>
        <div><textarea class="box"></textarea></div>`;
      return document.querySelector('[data-id]') as HTMLElement;
    },
    private: [OPAQUE_HEX, JWT],
    kept: { placeholder: 'Message' },
    fingerprintFinds: false
  },
  {
    name: "a session id on an ancestor, which the selector's path reaches",
    build: () => {
      document.body.innerHTML = `
        <section id="${UUID}"><div><div><textarea class="box"></textarea></div></div></section>
        <section><div><div><textarea class="box"></textarea></div></div></section>`;
      return document.querySelector(`[id="${UUID}"] textarea`) as HTMLElement;
    },
    private: [UUID],
    kept: {},
    fingerprintFinds: false
  },
  {
    name: 'an e-mail address in a test id, and a user id in the element id',
    build: () => {
      document.body.innerHTML = `
        <div id="thread-${'4815162342'}"><button type="button" id="user-${'90210731'}" data-testid="${EMAIL}" aria-label="Send">Send</button></div>`;
      return document.querySelector('button') as HTMLElement;
    },
    private: [EMAIL, '90210731', '4815162342'],
    kept: { ariaLabel: 'Send' }
  },
  // My-Prompt-Manager-j6ge: a label was kept as the site wrote it, whatever it held
  {
    name: 'an e-mail address in the labels of a chat box',
    build: () => {
      document.body.innerHTML = `
        <main><div><textarea name="message" aria-label="Message ${EMAIL}" placeholder="Write to ${EMAIL}"></textarea></div></main>`;
      return document.querySelector('textarea') as HTMLElement;
    },
    private: ['Message', 'Write to'],
    kept: { name: 'message' },
    fingerprintFinds: false
  },
  {
    name: 'a card number in the label of a button, beside one with an ordinary label',
    build: () => {
      document.body.innerHTML = `
        <div><button type="button" aria-label="Send">Send</button><button type="button" aria-label="Pay with ${CARD_NUMBER}">Pay</button></div>`;
      return document.querySelectorAll('button')[1];
    },
    private: [CARD_NUMBER, '4111', 'Pay with'],
    kept: {},
    fingerprintFinds: false
  },
  {
    name: 'a token, a UUID and a card number in the class names',
    build: () => {
      document.body.innerHTML = `
        <div><textarea class="${OPAQUE_HEX} composer chat-${UUID} cc${CARD_NUMBER.replaceAll(' ', '')}"></textarea></div>
        <div><textarea class="composer"></textarea></div>`;
      return document.querySelector('textarea') as HTMLElement;
    },
    private: [OPAQUE_HEX, UUID, '4111'],
    kept: {},
    fingerprintFinds: false
  },
  // The limit since the text is no longer kept (docs/ELEMENT_FINGERPRINTING_DESIGN.md, "No Matches"): 20 points, under 30
  {
    name: 'an icon button with no id, test id, label nor text, which its selector places',
    build: () => {
      document.body.innerHTML = `
        <main><textarea></textarea><div><button type="button"><svg></svg></button><button type="button"><svg></svg></button></div></main>`;
      return document.querySelectorAll('button')[1];
    },
    private: [],
    kept: {},
    fingerprintFinds: false
  }
];

/** The data of the ELEMENT_SELECTED message the picker sends when the user clicks this element */
const pick = (element: HTMLElement): { fingerprint: ElementFingerprint; selector: string; [key: string]: unknown } => {
  const picker = new ElementPicker();
  const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(element);
  try {
    picker.activate();
    userMoves({ x: 10, y: 10 });
    userClicks();
  } finally {
    picker.deactivate();
    elementFromPoint.mockRestore();
  }
  const sent = vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as { type?: string; data?: unknown })
    .find((message) => message.type === 'ELEMENT_SELECTED');
  if (!sent) {
    throw new Error('The picker sent no ELEMENT_SELECTED: the element was refused');
  }
  return sent.data as { fingerprint: ElementFingerprint; selector: string };
};

/** The Custom site the form stores for this pick (AddCustomSiteForm.handleAddSite) */
const customSiteOf = (data: { fingerprint: ElementFingerprint; selector: string }): CustomSite => ({
  hostname: 'notes.example.com',
  displayName: 'Team notes',
  enabled: true,
  dateAdded: 1_760_000_000_000,
  positioning: {
    mode: 'custom',
    fingerprint: data.fingerprint,
    selector: data.selector,
    placement: 'before',
    offset: { x: 0, y: 0 },
    zIndex: 1000
  }
});

/** The element the content script places the button by: the fingerprint's, else the selector's (PlacementRepair.findPicked) */
const placedBy = (fingerprint: ElementFingerprint | undefined, selector: string | undefined): Element | null =>
  (fingerprint ? getElementFingerprintGenerator().findElement(fingerprint) : null)
  ?? (selector ? document.querySelector(selector) : null);

/** The elements the selector matches, and the one the content script places the button by */
const expectSelectorNamesOnly = (data: { fingerprint: ElementFingerprint; selector: string }, element: HTMLElement) => {
  expect(Array.from(document.querySelectorAll(data.selector)), data.selector).toEqual([element]);
  expect(placedBy(data.fingerprint, data.selector)).toBe(element);
};

const expectNoneOf = (where: string, serialized: string, values: readonly string[]) => {
  for (const value of values) {
    expect(serialized, `${where} holds "${value}"`).not.toContain(value);
  }
};

describe('Element picker: a pick keeps nothing of the page address nor of what the user typed (je37)', () => {
  beforeEach(() => {
    window.history.pushState(null, '', `${PATH}?${QUERY}#${FRAGMENT}`);
  });

  afterEach(() => {
    act(() => { root?.unmount(); });
    root = null;
    document.body.innerHTML = '';
    window.history.pushState(null, '', '/');
  });

  it.each(CASES)('AC1: $name: the pick sends neither the address, its query, its fragment nor the draft', async (pickCase) => {
    const element = await pickCase.build();
    expect(window.location.search).toBe(`?${QUERY}`);
    expect(window.location.hash).toBe(`#${FRAGMENT}`);

    const data = pick(element);

    expectNoneOf('the ELEMENT_SELECTED message', JSON.stringify(data), [...PAGE_ADDRESS, ...pickCase.private]);
    expect(data.fingerprint.meta).not.toHaveProperty('url');
    expect(data.fingerprint.content).toEqual({});

    // What it keeps still names the element
    expect(data.fingerprint.primary).toMatchObject(Object.fromEntries(
      Object.entries(pickCase.kept).filter(([key]) => key !== 'placeholder')
    ));
    if (pickCase.kept.placeholder) {
      expect(data.fingerprint.secondary.placeholder).toBe(pickCase.kept.placeholder);
    }
    expect(getElementFingerprintGenerator().findElement(data.fingerprint)).toBe(pickCase.fingerprintFinds === false ? null : element);
    expect(document.querySelector(data.selector)).toBe(element);
    expect(placedBy(data.fingerprint, data.selector)).toBe(element);
  });

  it.each(CASES)("AC2: $name: the site's configuration code, and the site decoded from it, hold none of them", async (pickCase) => {
    const element = await pickCase.build();
    const site = customSiteOf(pick(element));

    const code = await ConfigurationEncoder.encode(site);
    const payload = decompressFromEncodedURIComponent(code);
    expect(payload).toBeTruthy();
    expectNoneOf('the configuration code', payload ?? '', [...PAGE_ADDRESS, ...pickCase.private]);

    const decoded = await ConfigurationEncoder.decode(code);
    expectNoneOf('the decoded site', JSON.stringify(decoded), [...PAGE_ADDRESS, ...pickCase.private]);

    // The decoded site still places its button by the element picked
    expect(decoded.positioning?.fingerprint).toBeDefined();
    expect(document.querySelector(decoded.positioning?.selector ?? '')).toBe(element);
    expect(placedBy(decoded.positioning?.fingerprint, decoded.positioning?.selector)).toBe(element);
  });
});

// My-Prompt-Manager-j6ge: only a label that holds an address or a card number, and a class made of a token, go
describe('Element picker: the ordinary labels and class names a pick keeps', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each(['Message Claude', 'Ask anything', "Écrire un message à l'équipe", 'Message Jane Doe', 'Type @ to mention a file'])('keeps the label %s', (label) => {
    document.body.innerHTML = '<div><textarea></textarea></div>';
    const field = document.querySelector('textarea') as HTMLElement;
    field.setAttribute('aria-label', label);
    field.setAttribute('placeholder', label);

    const { fingerprint } = pick(field);

    expect(fingerprint.primary.ariaLabel).toBe(label);
    expect(fingerprint.secondary.placeholder).toBe(label);
  });

  it.each([
    ['of Tailwind', 'flex min-h-0 w-full', ['flex', 'min-h-0', 'w-full'], 'textarea.flex.min-h-0'],
    ['of CSS modules', 'Composer_input__3xYzA composer_box__1a2b3', ['composer_box__1a2b3'], 'textarea.Composer_input__3xYzA.composer_box__1a2b3'],
    ['of BEM', 'composer__input composer__input--focused', ['composer__input', 'composer__input--focused'], 'textarea.composer__input.composer__input--focused']
  ])('keeps the class names %s, in the fingerprint and in the selector', (_name, className, patterns, selector) => {
    document.body.innerHTML = `<div><textarea class="${className}"></textarea></div>`;

    const data = pick(document.querySelector('textarea') as HTMLElement);

    expect(data.fingerprint.classPatterns).toEqual(patterns);
    expect(data.selector).toBe(selector);
  });

  it('names the element by its two first ordinary classes, past a token', () => {
    document.body.innerHTML = `<div><textarea class="${OPAQUE_HEX} composer box"></textarea></div>`;

    const data = pick(document.querySelector('textarea') as HTMLElement);

    expect(data.selector).toBe('textarea.composer.box');
    expect(data.fingerprint.classPatterns).toEqual(['composer', 'box']);
  });
});

// CodeRabbit on PR #639: a pick keeps no text, so two elements that share an id fit its fingerprint
// as well, findElement finds neither, and the content script places the button by the selector. An
// id that another element of the page also has names both: the selector must tell the pick apart
describe('Element picker: the selector of an element whose id another element has', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('names Send, not Attach, of two sibling buttons with the same id, name and type', () => {
    document.body.innerHTML = `
      <main>
        <div class="actions">
          <button type="button" id="action" name="action">Attach</button>
          <button type="button" id="action" name="action">Send</button>
        </div>
      </main>`;
    const [, send] = Array.from(document.querySelectorAll('button'));

    const data = pick(send);

    // The fingerprint fits both, its place among siblings set aside: it finds neither
    expect(data.fingerprint.primary).toEqual({ id: 'action', name: 'action' });
    expect(getElementFingerprintGenerator().findElement(data.fingerprint)).toBeNull();
    expect(data.selector).not.toBe('#action');
    expectSelectorNamesOnly(data, send);
  });

  it('does not stop its path at an ancestor whose id another element has', () => {
    document.body.innerHTML = `
      <section id="thread"><div><div><textarea class="box"></textarea></div></div></section>
      <section id="thread"><div><div><textarea class="box"></textarea></div></div></section>`;
    const [, second] = Array.from(document.querySelectorAll('textarea'));

    const data = pick(second);

    expect(data.selector).not.toContain('#thread');
    expectSelectorNamesOnly(data, second);
  });

  it('keeps the id of the element when no other element has it', () => {
    document.body.innerHTML = `
      <div class="actions">
        <button type="button" id="attach-button">Attach</button>
        <button type="button" id="send-button">Send</button>
      </div>`;

    expect(pick(document.getElementById('send-button') as HTMLElement).selector).toBe('#send-button');
  });

  it('stops its path at an ancestor whose id no other element has', () => {
    document.body.innerHTML = `
      <section id="dm-jane-doe"><div><div><textarea class="box"></textarea></div></div></section>
      <section><div><div><textarea class="box"></textarea></div></div></section>`;

    expect(pick(document.querySelector('#dm-jane-doe textarea') as HTMLElement).selector).toBe('#dm-jane-doe > div > div > textarea');
  });
});

// CodeRabbit on PR #639 (element-picker.ts:908): CSS splits a class attribute on ASCII whitespace only,
// so Send's `foo<U+00A0>bar` is one class. Read with split(/\s+/), it gave `button.foo.bar`, which
// matches Attach (`foo bar`) and not Send, and that one match was taken for the pick's. The
// fingerprint fits both, so the content script placed the button by Attach
describe('Element picker: the selector of an element whose class holds a non-breaking space', () => {
  const NBSP = '\u00A0';

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each([
    ['an id the pick does not keep', ' id="session-send"'],
    ['no id', '']
  ])('names Send, not Attach, when Send has %s', (_case, idAttribute) => {
    document.body.innerHTML = `
      <main>
        <div class="actions">
          <button type="button" class="foo bar">Attach</button>
          <button type="button"${idAttribute} class="foo${NBSP}bar">Send</button>
        </div>
      </main>`;
    const [attach, send] = Array.from(document.querySelectorAll('button'));
    expect(Array.from(send.classList)).toEqual([`foo${NBSP}bar`]);
    expect(Array.from(document.querySelectorAll('button.foo.bar'))).toEqual([attach]);

    const data = pick(send);

    expect(getElementFingerprintGenerator().findElement(data.fingerprint)).toBeNull();
    expectSelectorNamesOnly(data, send);
  });

  it('reads the class names as CSS does: the class holding the non-breaking space is not a simple one', () => {
    document.body.innerHTML = `
      <main>
        <div class="actions">
          <button type="button" class="foo bar">Attach</button>
          <button type="button" class="foo${NBSP}bar send">Send</button>
        </div>
      </main>`;
    const send = document.querySelectorAll('button')[1] as HTMLElement;

    const data = pick(send);

    expect(data.selector).toBe('button.send');
    expectSelectorNamesOnly(data, send);
  });
});

// Copilot on PR #639 (element-picker.ts:945): the path of a selector stops below the body, so the body
// itself, its id refused, was sent with no selector at all, and Settings kept waiting for the pick
describe('Element picker: the selector of the body itself', () => {
  afterEach(() => {
    document.body.removeAttribute('id');
    document.body.innerHTML = '';
  });

  it.each([
    ['an id the pick does not keep', 'session-layout'],
    ['no id', undefined]
  ])('is `body` when the body has %s, and its configuration code keeps it', async (_case, id) => {
    if (id) {
      document.body.id = id;
    }
    document.body.innerHTML = '<main><textarea></textarea></main>';

    const data = pick(document.body);

    expect(data.selector).toBe('body');
    expectSelectorNamesOnly(data, document.body);
    const decoded = await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(customSiteOf(data)));
    expect(decoded.positioning?.selector).toBe('body');
  });
});

// A selector that matches one element of the page, but not the element picked, names another: a
// `data-` attribute whose name ends in `*` gives `[data-x*="true"]`, which CSS reads as "data-x holds
// true", so it matches Attach's data-x and not Send's own attribute. The attribute is set by script:
// happy-dom's HTML parser splits that name, where a browser's keeps it
describe('Element picker: a selector that matches one other element', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is not used: the pick falls back to a selector that names the element picked', () => {
    document.body.innerHTML = `
      <main>
        <div class="actions">
          <button type="button" data-x="true">Attach</button>
          <button type="button">Send</button>
        </div>
      </main>`;
    const [attach, send] = Array.from(document.querySelectorAll('button'));
    send.setAttribute('data-x*', 'true');
    expect(Array.from(document.querySelectorAll('button[data-x*="true"]'))).toEqual([attach]);

    const data = pick(send);

    expect(data.selector).not.toBe('button[data-x*="true"]');
    expectSelectorNamesOnly(data, send);
  });
});

// Codex on PR #639 (element-picker.ts:1000): the path stopped five levels up whether or not it told the
// element picked from another. A pick keeps no text and no id such as `user-1234`, so the fingerprint
// fits both buttons, and the content script places the button by the first element the path matches
describe('Element picker: the path of an element whose twin differs only further up', () => {
  /** `levels` divs around `inner`, each one after a sibling div when `crowded`, so that it needs its place */
  const nested = (levels: number, inner: string, crowded = false): string =>
    Array.from({ length: levels }).reduce<string>((html) => `${crowded ? '<div></div>' : ''}<div>${html}</div>`, inner);

  const button = (idAttribute = '') => `<button type="button" name="action"${idAttribute}></button>`;

  /** The pick, once checked: its selector matches the element alone, and so does its configuration code's */
  const expectPickKept = async (element: HTMLElement): Promise<string> => {
    const data = pick(element);
    expect(getElementFingerprintGenerator().findElement(data.fingerprint, data.selector, document.createElement('textarea'))).toBeNull();
    expectSelectorNamesOnly(data, element);

    const { positioning } = await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(customSiteOf(data)));
    expect(positioning?.selector).toBe(data.selector);
    expect(placedBy(positioning?.fingerprint, positioning?.selector)).toBe(element);
    return data.selector;
  };

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each([
    ['an id the pick does not keep', ' id="user-1234"'],
    ['no id', '']
  ])('goes up to the section that tells the second button from the first, when it has %s', async (_case, idAttribute) => {
    document.body.innerHTML = `
      <main>
        <section>${nested(4, button())}</section>
        <section>${nested(4, button(idAttribute))}</section>
      </main>`;

    expect(await expectPickKept(document.querySelectorAll('button')[1]))
      .toBe('section:nth-of-type(2) > div > div > div > div > button');
  });

  it('starts at the body when all of it matches another element too', async () => {
    document.body.innerHTML = `<section>${button()}</section><main><section>${button()}</section></main>`;

    expect(await expectPickKept(document.querySelectorAll('button')[0])).toBe('body > section > button');
  });

  it('starts at the body for an element right under it, whose place another element has', async () => {
    document.body.innerHTML = `${button()}<main><div>${button()}</div></main>`;

    expect(await expectPickKept(document.querySelectorAll('button')[0])).toBe('body > button:nth-child(1)');
  });

  // A configuration code refuses a selector over 300 characters, so Export would refuse the pick
  it('leaves out what it can of a path longer than a configuration code takes', async () => {
    document.body.innerHTML = `
      <main>
        <section>${nested(30, button(), true)}</section>
        <section>${nested(30, button(), true)}</section>
      </main>`;

    const selector = await expectPickKept(document.querySelectorAll('button')[1]);

    expect(selector.length).toBeLessThanOrEqual(300);
    expect(selector).toMatch(/^section:nth-of-type\(2\) > \* > .* > div:nth-of-type\(2\) > div:nth-of-type\(2\) > div:nth-of-type\(2\) > div:nth-of-type\(2\) > button$/);
  });

  // My-Prompt-Manager-891m: a `*` for the level of the article would match the second section's aside too
  it('leaves in a path too long the level that tells the element from its twin, however long that leaves it', () => {
    const section = `<section><div><article>${nested(20, button(), true)}</article><aside>${nested(20, button(), true)}</aside></div></section>`;
    document.body.innerHTML = `<main>${section.repeat(2)}</main>`;
    const [, , third] = Array.from(document.querySelectorAll('button'));

    const data = pick(third);

    expect(data.selector).toMatch(/^section:nth-of-type\(2\) > \* > article > /);
    expectSelectorNamesOnly(data, third);
  });

  // privacy-policy.md: the selector uses the id of an element up to four levels above the one picked
  it('uses no id of an ancestor more than four levels up', async () => {
    document.body.innerHTML = `
      <section>${nested(4, button())}</section>
      <section id="dm-jane-doe">${nested(4, button())}</section>`;

    expect(await expectPickKept(document.querySelectorAll('button')[1]))
      .toBe('section:nth-of-type(2) > div > div > div > div > button');
  });

  it.each([
    ['five levels', `<main><section>${nested(6, button())}</section></main>`, 'div > div > div > div > button'],
    ['three levels, below the body', `<main><section>${button()}</section></main>`, 'main > section > button'],
    ['one level', `<p></p>${button()}`, 'button:nth-child(2)'],
    ['an ancestor with an id', `<section id="composer">${nested(3, button())}</section>${nested(4, button())}`, '#composer > div > div > div > button']
  ])('stays as short as it was when it matches the element alone: %s', (_case, body, selector) => {
    document.body.innerHTML = body;

    expect(pick(document.querySelectorAll('button')[0]).selector).toBe(selector);
  });

  // The section is the 50th level of the path, the button the first
  it.each([
    ['49 levels up, the last the path reaches, names the section', 48, /^section:nth-of-type\(2\) > .* > button$/],
    ['50 levels up stays five levels long', 49, /^div > div > div > div > button$/],
    ['200 levels up stays five levels long', 199, /^div > div > div > div > button$/]
  ])('of a twin told apart %s', (_case, levels, selector) => {
    document.body.innerHTML = `<main><section>${nested(levels, button())}</section><section>${nested(levels, button())}</section></main>`;

    expect(pick(document.querySelectorAll('button')[1]).selector).toMatch(selector);
  });

  // Each search reads the whole page: with some 90 a move, the pointer stuck on a page nested deep
  describe('how often it searches the page', () => {
    const searches = vi.spyOn(document, 'querySelectorAll');
    /** The selectors the picker searches the page for, and its information box, as the pointer comes to this element and then `after` */
    const searchedOn = (element: Element, after?: () => void): { searched: string[]; box: string | null | undefined } => {
      const picker = new ElementPicker();
      const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(element);
      picker.activate();
      userMoves();
      if (after) {
        searches.mockClear();
        after();
      }
      const searched = searches.mock.calls.map(([selector]) => selector);
      const box = document.getElementById('mpm-element-info')?.textContent;
      picker.deactivate();
      elementFromPoint.mockRestore();
      return { searched, box };
    };
    const under = (element: Element) => { vi.mocked(document.elementFromPoint).mockReturnValue(element); };

    beforeEach(() => {
      const twin = `<section>${nested(40, button(' id="send" class="send" data-testid="send"'), true)}</section>`;
      document.body.innerHTML = `<main>${twin}${twin}</main><input type="password">`;
      searches.mockClear();
    });

    afterEach(() => { document.getElementById('mpm-security-warning')?.remove(); });

    it('never as the pointer moves, whose box shows the five lowest levels', () => {
      const [, second] = document.getElementsByTagName('button');
      expect(searchedOn(second).searched).toEqual([]);
      const { searched, box } = searchedOn(second.parentElement as Element);
      expect(searched).toEqual([]);
      expect(box).toContain(`Selector:${Array.from({ length: 5 }, () => 'div:nth-of-type(2)').join(' > ')}Click`);
    });

    it.each([
      ['the page scrolls under the pointer', () => { document.dispatchEvent(trusted(new Event('scroll'))); }],
      ['the mouse is pressed on what the page has put there', () => { document.body.dispatchEvent(trusted(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }))); }]
    ])('never as %s', (_name, happens) => {
      const [first, second] = document.getElementsByTagName('button');
      const { searched, box } = searchedOn(first, () => { under(second.parentElement as Element); happens(); });
      expect(box).toContain('Type: div');
      expect(searched).toEqual([]);
    });

    it('never for a click it refuses', () => {
      const [field] = document.getElementsByTagName('input');
      expect(searchedOn(field, () => { userClicks(field); }).searched).toEqual([]);
      expect(document.getElementById('mpm-security-warning')).not.toBeNull();
    });

    it('a few times at the click, never twice for the same selector: it is made once', () => {
      const [, second] = document.getElementsByTagName('button');
      const { searched } = searchedOn(second, () => { userClicks(second); });
      expect(searched.length).toBeGreaterThan(0);
      expect(searched.length).toBeLessThanOrEqual(20);
      expect(new Set(searched).size).toBe(searched.length);
    });
  });

  // My-Prompt-Manager-891m: the box is in the page, whose scripts read it, and the log of a warning keeps the same path
  it.each([
    ['a user id, a session id and a text', ['user-1234', UUID, 'ask the bot'], 'section > div > button'],
    ['one that a pick keeps, on the section', ['composer', UUID, 'ask the bot'], '#composer > div > button']
  ])('shows, as the pointer moves, a path with no id that a pick does not keep: %s', (_case, [section, div, own], path) => {
    document.body.innerHTML = `<section id="${section}"><div id="${div}"><button id="${own}"></button></div></section>`;
    const picker = new ElementPicker();
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(document.querySelector('button'));

    picker.activate();
    userMoves();
    const box = document.getElementById('mpm-element-info')?.textContent;
    picker.deactivate();
    elementFromPoint.mockRestore();

    expect(box).toContain(`Selector:${path}Click`);
  });

  it('stays five levels long when no path matches the element, taken out of the page before the click', () => {
    document.body.innerHTML = `<main>${nested(8, button())}</main>`;
    const element = document.querySelector('button') as HTMLElement;
    document.querySelector('main')?.replaceChildren();

    expect(pick(element).selector).toBe('div > div > div > div > button');
  });
});
