
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ElementFingerprint } from '../../../types';
import { getElementFingerprintGenerator } from '../element-fingerprint';

describe('ElementFingerprintGenerator', () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
    container.innerHTML = '';
  });

  const generator = getElementFingerprintGenerator();

  describe('generate', () => {
    it('should extract primary identifiers', () => {
      const element = document.createElement('button');
      element.id = 'submit-btn';
      element.setAttribute('data-testid', 'submit-button');
      element.setAttribute('data-id', 'checkout-submit');
      element.setAttribute('name', 'submit');
      element.setAttribute('aria-label', 'Submit Form');
      container.appendChild(element);

      const fingerprint = generator.generate(element);

      expect(fingerprint.primary.id).toBe('submit-btn');
      expect(fingerprint.primary.dataTestId).toBe('submit-button');
      expect(fingerprint.primary.dataId).toBe('checkout-submit');
      expect(fingerprint.primary.name).toBe('submit');
      expect(fingerprint.primary.ariaLabel).toBe('Submit Form');
      expect(fingerprint.meta.confidence).toBe('high');
    });

    it('should extract secondary identifiers', () => {
      const element = document.createElement('input');
      element.type = 'email';
      element.setAttribute('role', 'textbox');
      element.setAttribute('placeholder', 'Enter email');
      container.appendChild(element);

      const fingerprint = generator.generate(element);

      expect(fingerprint.secondary.tagName).toBe('input');
      expect(fingerprint.secondary.type).toBe('email');
      expect(fingerprint.secondary.role).toBe('textbox');
      expect(fingerprint.secondary.placeholder).toBe('Enter email');
    });

    // My-Prompt-Manager-je37: the text of a chat box, or of the box around it, is the user's draft
    it('keeps neither the text of the element nor the address of the page', () => {
      const element = document.createElement('div');
      element.textContent = '  Some Content  ';
      container.appendChild(element);

      const fingerprint = generator.generate(element);

      expect(fingerprint.content).toEqual({});
      expect(fingerprint.meta).not.toHaveProperty('url');
    });

    // My-Prompt-Manager-je37: a record id, a user id or a token is not an identifier the page's authors wrote
    it('leaves out the ids and test ids that are not shaped as identifiers', () => {
      const parent = document.createElement('div');
      parent.id = 'thread-4815162342';
      const element = document.createElement('div');
      element.id = ['e5f6a7b8', '1c2d', '4e5f', '8a9b', '0c1d2e3f4a5b'].join('-');
      element.setAttribute('data-testid', ['jane', 'example.org'].join('@'));
      element.setAttribute('data-id', ['a8f3c2e1', 'b7d94e06'].join(''));
      element.setAttribute('name', 'message body');
      parent.appendChild(element);
      container.appendChild(parent);

      const fingerprint = generator.generate(element);

      expect(fingerprint.primary).toEqual({});
      expect(fingerprint.context.parentId).toBeUndefined();
      expect(fingerprint.attributes).toEqual({});
    });

    it('should ignore sensitive IDs and attributes', () => {
      const element = document.createElement('div');
      element.id = 'user-password';
      element.setAttribute('data-testid', 'auth-token');
      container.appendChild(element);

      const fingerprint = generator.generate(element);

      expect(fingerprint.primary.id).toBeUndefined();
      expect(fingerprint.primary.dataTestId).toBeUndefined();
    });

    it('should extract context identifiers', () => {
      const parent = document.createElement('div');
      parent.id = 'parent-container';
      parent.setAttribute('data-testid', 'parent-test');

      const sibling1 = document.createElement('span');
      const target = document.createElement('span');
      const sibling2 = document.createElement('span');

      parent.appendChild(sibling1);
      parent.appendChild(target);
      parent.appendChild(sibling2);
      container.appendChild(parent);

      const fingerprint = generator.generate(target);

      expect(fingerprint.context.parentId).toBe('parent-container');
      expect(fingerprint.context.parentDataTestId).toBe('parent-test');
      expect(fingerprint.context.siblingIndex).toBe(1);
      expect(fingerprint.context.siblingCount).toBe(3);
    });

    // My-Prompt-Manager-je37: test ids, switches and ARIA tokens; not an attribute the page may copy a draft into
    it('should extract stable attributes', () => {
      const element = document.createElement('div');
      element.setAttribute('data-qa', 'composer-field');
      element.setAttribute('data-lexical-editor', 'true');
      element.setAttribute('aria-expanded', 'true');
      element.setAttribute('aria-describedby', 'composer-hint');
      element.setAttribute('data-draft', 'hello');
      element.setAttribute('data-custom', 'value');
      element.setAttribute('ng-model', 'data');
      element.setAttribute('aria-valuetext', 'Draft saved');
      element.setAttribute('random-attr', 'random'); // Should be ignored
      container.appendChild(element);

      const fingerprint = generator.generate(element);

      expect(fingerprint.attributes).toEqual({
        'data-qa': 'composer-field',
        'data-lexical-editor': 'true',
        'aria-expanded': 'true',
        'aria-describedby': 'composer-hint'
      });
    });
  });

  // My-Prompt-Manager-j6ge: it was scored from the raw id, attributes and text, kept or not
  describe('the confidence of a pick is that of what it keeps', () => {
    const confidenceOf = (html: string): string => {
      container.innerHTML = html;
      return generator.generate(container.firstElementChild as HTMLElement).meta.confidence;
    };

    it.each([
      ['an id', '<button id="user-90210731">Send</button>'],
      ['a test id', '<button data-testid="user-90210731">Send</button>'],
      ['a data-id', '<button data-id="user-90210731"></button>'],
      ['a name', '<button name="session-notes"></button>'],
      ['a label', `<button aria-label="Message ${['jane.doe', 'example.org'].join('@')}"></button>`],
      ['a text', '<div>Draft: merger closes Friday</div>']
    ])('low when it keeps nothing of %s', (_name, html) => {
      expect(confidenceOf(html)).toBe('low');
    });

    it.each([
      ['high', 'an id', '<button id="send"></button>'],
      ['high', 'a type and a label', '<button type="button" aria-label="Send"></button>'],
      ['medium', 'a test id', '<button data-testid="send"></button>'],
      ['medium', 'a type and a role, the text aside', '<button type="button" role="menuitem">Send</button>'],
      ['low', 'a role', '<div role="toolbar"></div>']
    ])('%s for %s it keeps', (confidence, _name, html) => {
      expect(confidenceOf(html)).toBe(confidence);
    });
  });

  describe('findElement', () => {
    it('should find exact match', () => {
      const element = document.createElement('button');
      element.id = 'unique-btn';
      element.textContent = 'Click Me';
      container.appendChild(element);

      const fingerprint = generator.generate(element);
      const found = generator.findElement(fingerprint);

      expect(found).toBe(element);
    });

    it('should find match with changed ID but stable other attributes', () => {
      // Create original element and generate fingerprint
      const original = document.createElement('button');
      original.id = 'original-id';
      original.setAttribute('data-testid', 'stable-test-id');
      original.textContent = 'Submit';
      container.appendChild(original);

      const fingerprint = generator.generate(original);

      // Simulate DOM change: ID changes, but test-id remains
      container.removeChild(original);

      const newElement = document.createElement('button');
      newElement.id = 'new-id'; // Changed ID
      newElement.setAttribute('data-testid', 'stable-test-id'); // Stable
      newElement.textContent = 'Submit';
      container.appendChild(newElement);

      const found = generator.findElement(fingerprint);

      expect(found).toBe(newElement);
    });

    it('should distinguish between similar elements', () => {
      const btn1 = document.createElement('button');
      btn1.textContent = 'Button 1';
      btn1.setAttribute('data-id', 'first');

      const btn2 = document.createElement('button');
      btn2.textContent = 'Button 2';
      btn2.setAttribute('data-id', 'second');

      container.appendChild(btn1);
      container.appendChild(btn2);

      const fingerprint1 = generator.generate(btn1);
      const found = generator.findElement(fingerprint1);

      expect(found).toBe(btn1);
      expect(found).not.toBe(btn2);
    });

    it('should return null if no match meets confidence threshold', () => {
      const element = document.createElement('button');
      element.id = 'unique-btn';
      container.appendChild(element);

      const fingerprint = generator.generate(element);

      // Remove element and add completely different one
      container.removeChild(element);
      const different = document.createElement('div');
      container.appendChild(different);

      const found = generator.findElement(fingerprint);

      expect(found).toBeNull();
    });

    it('should handle duplicate IDs gracefully (pick best score)', () => {
       // While IDs should be unique, sometimes they aren't in messy DOMs
       const btn1 = document.createElement('button');
       btn1.id = 'duplicate';
       btn1.textContent = 'Wrong';

       const btn2 = document.createElement('button');
       btn2.id = 'duplicate';
       btn2.textContent = 'Right';
       btn2.setAttribute('data-testid', 'target'); // Extra attribute makes this winner

       container.appendChild(btn1);
       container.appendChild(btn2);

       const fingerprint = generator.generate(btn2);
       const found = generator.findElement(fingerprint);

       expect(found).toBe(btn2);
    });

    // CodeRabbit on PR #639: a pick keeps no text since ticket My-Prompt-Manager-je37, so two
    // elements that differ only by their text score the same (tag, name, type and place: 35)
    describe('twins that differ only by their text', () => {
      const addTwin = (text: string): HTMLButtonElement => {
        const holder = document.createElement('div');
        const button = document.createElement('button');
        button.type = 'button';
        button.name = 'action';
        button.textContent = text;
        holder.appendChild(button);
        container.appendChild(holder);
        return button;
      };

      it('finds neither, whichever was picked: no element is the match, so the selector decides', () => {
        const summarize = addTwin('Summarize');
        const translate = addTwin('Translate');

        expect(generator.findElement(generator.generate(translate))).toBeNull();
        expect(generator.findElement(generator.generate(summarize))).toBeNull();
      });

      it('finds the element that scores highest alone, though twins tie below it', () => {
        addTwin('Summarize');
        addTwin('Translate');
        const send = addTwin('Send');
        send.setAttribute('data-testid', 'send-action');

        expect(generator.findElement(generator.generate(send))).toBe(send);
      });
    });

    // CodeRabbit on PR #639, pass 2: two sibling buttons that differ only by their text and by a
    // class a pick does not keep as a pattern (`SendAction`). Send, picked second, took the 3 points
    // of its place among its siblings; once the page puts it first, Attach stands at that place and
    // scored 35 to Send's 32, so the button went by Attach. Their place alone does not tell which one
    // was picked: the selector, `button.SendAction`, does
    describe('siblings that only their place among them tells apart', () => {
      const toolbar = (sendClass: string, order: 'attach-first' | 'send-first') => {
        container.innerHTML = '';
        const holder = document.createElement('div');
        const button = (text: string) => {
          const element = document.createElement('button');
          element.type = 'button';
          element.name = 'action';
          element.textContent = text;
          return element;
        };
        const attach = button('Attach');
        const send = button('Send');
        send.className = sendClass;
        holder.append(...(order === 'attach-first' ? [attach, send] : [send, attach]));
        container.appendChild(holder);
        return { attach, send };
      };

      it('finds neither once the page has swapped them, though the other now stands at the place picked', () => {
        const picked = generator.generate(toolbar('SendAction', 'attach-first').send);
        toolbar('SendAction', 'send-first');

        expect(generator.findElement(picked)).toBeNull();
      });

      it('finds neither in the order they were picked in either: the place is all that tells them apart', () => {
        const { send } = toolbar('SendAction', 'attach-first');

        expect(generator.findElement(generator.generate(send))).toBeNull();
      });

      it('finds neither when the place picks one and a value the pick keeps picks the other', () => {
        // `send-action` is kept as a class pattern: 2 points, against the place's 3
        const picked = generator.generate(toolbar('send-action', 'attach-first').send);
        toolbar('send-action', 'send-first');

        expect(generator.findElement(picked)).toBeNull();
      });

      it('finds neither when the first matches a value the pick keeps and another as many points with its place', () => {
        // The first button matches the test id (35, no place); the second of the toolbar has none,
        // but stands at the place picked among as many siblings (32 + 3 = 35): a tie at the best score
        const picked: ElementFingerprint = {
          primary: { name: 'action' },
          secondary: { tagName: 'button', type: 'button' },
          content: {},
          context: { parentTagName: 'div', siblingIndex: 1, siblingCount: 2 },
          attributes: { 'data-qa': 'send' },
          meta: { generatedAt: 1_760_000_000_000, confidence: 'high' }
        };
        container.innerHTML = '<div><button type="button" name="action" data-qa="send">Send</button></div>'
          + '<div><button type="button" name="action">Attach</button><button type="button" name="action">Share</button></div>';

        expect(generator.findElement(picked)).toBeNull();
      });

      it('finds the one picked while it stays where it was, when a value the pick keeps names it alone', () => {
        const { send } = toolbar('send-action', 'attach-first');

        expect(generator.findElement(generator.generate(send))).toBe(send);
      });
    });
  });

  // My-Prompt-Manager-891m: `#ember123 > button:nth-of-type(2)` finds nothing at the next visit, when the page
  // names that ancestor `ember456`, and the two buttons are told apart by their place alone: neither was found,
  // and the button left the one picked at each visit. Up to 2.0.1 the place found it
  describe('siblings under an id the page makes anew at each load', () => {
    const icon = (attributes = '') => `<button type="button" class="icon" data-testid="toolbar-button"${attributes}></button>`;
    const bar = (id: string, buttons = icon() + icon()) => `<div id="${id}">${buttons}</div>`;
    const buttonAt = (place: number) => document.querySelectorAll('button')[place];
    /** The text field of the page, which tells that it is a Custom site */
    const field = document.createElement('textarea');

    /** The fingerprint of the button at `place`, picked while `html` was on the page, then the page as it is `now` */
    const pickedAt = (place: number, html: string, now: string): ElementFingerprint => {
      container.innerHTML = html;
      const picked = generator.generate(buttonAt(place));
      container.innerHTML = now;
      return picked;
    };

    it.each([
      ['their parent', bar('ember123'), '#ember123 > button:nth-of-type(2)', bar('ember456')],
      ['an ancestor further up', `<section id="mat-group-7">${bar('')}</section>`, '#mat-group-7 > div > button:nth-of-type(2)', `<section id="mat-group-31">${bar('')}</section>`],
      ['their own ids', `<div>${icon(' id="ember123"')}${icon(' id="ember124"')}</div>`, '#ember124', `<div>${icon(' id="ember456"')}${icon(' id="ember457"')}</div>`],
      ['their own ids, with colons, as a release before je37 stored them', `<div>${icon(' id="radix-:r1:"')}${icon(' id="radix-:r2:"')}</div>`, '#radix-\\:r2\\:', `<div>${icon(' id="radix-:r8:"')}${icon(' id="radix-:r9:"')}</div>`]
    ])('finds the one at the place picked: %s', (_case, html, selector, now) => {
      expect(generator.findElement(pickedAt(1, html, now), selector, field)).toBe(buttonAt(1));
    });

    it('finds neither on a Platform, which may still render the one picked under the id it had', () => {
      expect(generator.findElement(pickedAt(1, bar('ember123'), bar('ember456')), '#ember123 > button:nth-of-type(2)')).toBeNull();
    });

    describe('in a parent whose test id is no identifier', () => {
      const barOf = (id: string, testId: string) => bar(id).replace('<div', `<div data-testid="${testId}"`);
      const pick = (now: string) => pickedAt(1, barOf('ember123', 'composer.actions'), now);
      /** The same pick, as 2.0.1 stored it: with that test id */
      const pickOf201 = (now: string) => {
        const { context, ...picked } = pick(now);
        return { ...picked, context: { ...context, parentDataTestId: 'composer.actions' } };
      };

      it.each([['a pick up to 2.0.1, which keeps it', pickOf201], ['a pick made since, which does not', pick]])('finds the one at the place picked by %s', (_case, pickOn) => {
        expect(generator.findElement(pickOn(barOf('ember456', 'composer.actions')), '#ember123 > button:nth-of-type(2)', field)).toBe(buttonAt(1));
      });

      it('finds neither by a pick up to 2.0.1 when the test id now there is another', () => {
        expect(generator.findElement(pickOf201(barOf('ember456', 'sidebar.actions')), '#ember123 > button:nth-of-type(2)', field)).toBeNull();
      });
    });

    // A form answers by the names of its fields first, as in element-picker-form-fields.test.ts: happy-dom's
    // does not, so the test makes it, as Chrome does
    it('finds the one at the place picked in a form with a field named "parentElement"', () => {
      const composer = (id: string) => `<div id="${id}"><form><div>${icon() + icon()}</div><input name="parentElement"></form></div>`;
      const pick = pickedAt(1, composer('ember123'), composer('ember456'));
      Object.defineProperty(container.querySelector('form'), 'parentElement', { value: container.querySelector('input') });

      expect(generator.findElement(pick, '#ember123 > form > div > button:nth-of-type(2)', field)).toBe(buttonAt(1));
    });

    it.each([
      ['its path starts at no id', bar(''), 'main > div > button:nth-of-type(2)'],
      ['the id now there is of another name', bar('sidebar456'), '#ember123 > button:nth-of-type(2)'],
      ['its path is not the one to it', bar('ember456'), '#ember123 > button:nth-of-type(1)'],
      ['its path is longer than the way to the id', bar('ember456'), '#ember123 > div > button:nth-of-type(2)'],
      ['its path is longer than the page is deep', bar('ember456'), `#ember123 > ${'div > '.repeat(60)}button:nth-of-type(2)`],
      ['there is one button more', bar('ember456', icon() + icon() + icon()), '#ember123 > button:nth-of-type(2)'],
      ['they are one level deeper', `<div>${bar('ember456')}</div>`, '#ember123 > button:nth-of-type(2)'],
      ['their parent has another tag', bar('ember456').replaceAll('div', 'nav'), '#ember123 > button:nth-of-type(2)'],
      ['their parent has a test id', bar('ember456').replace('<div', '<div data-testid="sidebar"'), '#ember123 > button:nth-of-type(2)'],
      ['another bar has them too', bar('ember456') + bar('ember457'), '#ember123 > button:nth-of-type(2)'],
      ['its path cannot be read', bar('ember456'), '#ember123 > button['],
      ['it finds an element of what has that id now', `${bar('ember456')}<div id="ember123"><button></button><button></button></div>`, '#ember123 > button:nth-of-type(2)']
    ])('finds neither when the selector finds none of them and %s', (_case, now, selector) => {
      expect(generator.findElement(pickedAt(1, bar('ember123'), now), selector, field)).toBeNull();
    });
  });

  // My-Prompt-Manager-je37, AC3: a fingerprint stored before the change keeps the page's address and
  // the element's text; it is read as stored, and finds its element as it did
  describe('a fingerprint stored before je37', () => {
    const storedBefore = (): ElementFingerprint => ({
      primary: {},
      secondary: { tagName: 'button', type: 'button' },
      content: { textContent: 'Send', textHash: '1j5ig' },
      context: { parentTagName: 'div', siblingIndex: 1, siblingCount: 2, depth: 3 },
      attributes: {},
      classPatterns: ['toolbar-btn'],
      meta: {
        generatedAt: 1_760_000_000_000,
        url: 'https://notes.example.com/chat/42?draft=1#composer',
        confidence: 'medium'
      }
    });

    it('still finds the element by its text, which only it holds', () => {
      const toolbar = document.createElement('div');
      const attach = document.createElement('button');
      attach.type = 'button';
      attach.className = 'toolbar-btn';
      attach.textContent = 'Attach';
      const send = document.createElement('button');
      send.type = 'button';
      send.className = 'toolbar-btn';
      send.textContent = 'Send';
      toolbar.append(attach, send);
      container.appendChild(toolbar);

      expect(generator.findElement(storedBefore())).toBe(send);
      // Picked now, the same button keeps no text: its fingerprint holds neither the text nor the address
      expect(generator.generate(send).content).toEqual({});
    });

    // Copilot on PR #639 (element-fingerprint.ts:280): two icon buttons with one id tie but for their
    // place, and the selector stored with the pick, `#action`, matches the first: the second one's button
    // went to the first
    describe('for one of two buttons with the same id and no text, by the selector stored with it', () => {
      const pickedAt = (siblingIndex: number): ElementFingerprint => ({
        ...storedBefore(),
        primary: { id: 'action' },
        content: {},
        context: { parentTagName: 'div', siblingIndex, siblingCount: 2, depth: 3 }
      });
      let buttons: HTMLElement[];

      beforeEach(() => {
        container.innerHTML = '<div><button type="button" id="action" class="toolbar-btn"></button>'
          + '<button type="button" id="action" class="toolbar-btn send"></button></div>';
        buttons = Array.from(container.querySelectorAll('button'));
      });

      it.each([0, 1])('finds the one at the place it was picked at (%d) when the selector matches both', (place) => {
        expect(generator.findElement(pickedAt(place), '#action')).toBe(buttons[place]);
      });

      it('finds neither when the selector names one of them: the caller takes that one', () => {
        expect(generator.findElement(pickedAt(0), 'button.send')).toBeNull();
      });

      it.each([
        ['matches neither', 'button.gone'],
        ['cannot be read', 'button['],
        ['is empty', '']
      ])('finds neither when the selector %s', (_case, selector) => {
        expect(generator.findElement(pickedAt(1), selector)).toBeNull();
      });

      it('finds none when the selector matches several, but not the one at the place picked', () => {
        container.innerHTML = '<div><button type="button" id="action" class="toolbar-btn send"></button>'
          + '<button type="button" id="action" class="toolbar-btn"></button>'
          + '<button type="button" id="action" class="toolbar-btn send"></button></div>';

        expect(generator.findElement(pickedAt(1), 'button.send')).toBeNull();
        expect(generator.findElement(pickedAt(1), '#action')).toBe(container.querySelectorAll('button')[1]);
      });

      // My-Prompt-Manager-891m: 2.0.1 took the first of those that score highest, on the page it was picked on too;
      // the caller, by the selector, took the first of all that have the id, the submit button
      describe('and the place does not tell them apart either', () => {
        const action = (attributes: string) => `<div><button id="action" ${attributes}></button></div>`;
        const twin = action('type="button"');
        const buttonAt = (index: number) => container.querySelectorAll('button')[index];

        it('finds the first that scores highest, not the first the selector matches', () => {
          container.innerHTML = action('type="submit"') + twin + twin;

          expect(generator.findElement(pickedAt(0), '#action')).toBe(buttonAt(1));
        });

        it('finds the first of them that the selector matches', () => {
          container.innerHTML = action('type="submit" class="send"') + twin + action('type="button" class="send"');

          expect(generator.findElement(pickedAt(0), 'button.send')).toBe(buttonAt(2));
        });

        // The composer of a narrow layout, or a folded comment, with the id of the one the page shows
        describe('and the page hides some of them', () => {
          const send = action('type="button" class="send"');
          const hidden = (html: string) => `<div hidden>${html}</div>`;

          beforeEach(() => {
            // happy-dom gives each element a box; in Chrome, one in a hidden element has none
            vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
              return (this.closest('[hidden]') ? [] : [this.getBoundingClientRect()]) as unknown as DOMRectList;
            });
          });

          afterEach(() => {
            vi.restoreAllMocks();
          });

          it('finds the first the page shows, of those the selector matches after one it does not', () => {
            container.innerHTML = twin + hidden(send) + send + send;

            expect(generator.findElement(pickedAt(0), 'button.send')).toBe(buttonAt(2));
          });

          it('finds the first of all, hidden or not, when the selector matches it: 2.0.1 took that one', () => {
            container.innerHTML = hidden(send) + send;

            expect(generator.findElement(pickedAt(0), 'button.send')).toBe(buttonAt(0));
          });

          it('finds none when the page hides all those the selector matches: the caller takes the first it matches', () => {
            container.innerHTML = action('type="submit" class="send"') + twin + hidden(send + send);

            expect(generator.findElement(pickedAt(0), 'button.send')).toBeNull();
          });
        });

        it('finds it too in a pick 2.0.1 imported from a code, whose address it stored empty', () => {
          container.innerHTML = action('type="submit"') + twin + twin;
          const { meta, ...picked } = pickedAt(0);

          expect(generator.findElement({ ...picked, meta: { ...meta, url: '' } }, '#action')).toBe(buttonAt(1));
        });

        it('finds the text field of the caller before another, when it is one of them', () => {
          container.innerHTML = twin.repeat(3) + action('type="submit"');

          expect(generator.findElement(pickedAt(0), '#action', buttonAt(1))).toBe(buttonAt(1));
          expect(generator.findElement(pickedAt(0), '#action', buttonAt(3))).toBe(buttonAt(0));
        });

        it('finds none in a pick made since, whose selector matched one element alone: the caller takes the first it matches', () => {
          container.innerHTML = action('type="submit"') + twin + twin;
          const { meta: { url: _address, ...meta }, ...picked } = pickedAt(0);

          expect(generator.findElement({ ...picked, meta }, '#action')).toBeNull();
        });

        it.each([
          ['matches none of them', 'button.send'],
          ['starts at an id made anew since', '#ember123 > div > button'],
          ['cannot be read', 'button['],
          ['is empty', '']
        ])('finds none when the selector %s', (_case, selector) => {
          container.innerHTML = `${action('type="submit" class="send"')}<div id="ember456">${twin + twin}</div>`;

          expect(generator.findElement(pickedAt(0), selector, document.createElement('textarea'))).toBeNull();
        });
      });
    });
  });

  describe('Edge Cases', () => {
    it('should handle element with no attributes', () => {
      const element = document.createElement('span');
      container.appendChild(element);

      const fingerprint = generator.generate(element);
      const found = generator.findElement(fingerprint);

      // With no attributes, confidence will be low
      expect(fingerprint.meta.confidence).toBe('low');
      // It might still find it if it's the only span, but we should verify it doesn't crash
      // Both outcomes (found with correct tagName or not found) are acceptable for low-confidence matches
      const isValidResult = found === null || found.tagName === 'SPAN';
      expect(isValidResult).toBe(true);
    });

    it('should handle deeply nested elements', () => {
      let current = container;
      for (let i = 0; i < 15; i++) {
        const div = document.createElement('div');
        div.id = `level-${i}`;
        current.appendChild(div);
        current = div;
      }

      const target = document.createElement('button');
      target.id = 'deep-target';
      current.appendChild(target);

      const fingerprint = generator.generate(target);
      expect(fingerprint.context.depth).toBeGreaterThan(10);

      const found = generator.findElement(fingerprint);
      expect(found).toBe(target);
    });

    it('should handle large number of similar elements efficiently', () => {
      const count = 200;
      const elements: HTMLElement[] = [];

      // Create many similar elements with distinct attributes for matching
      for (let i = 0; i < count; i++) {
        const btn = document.createElement('button');
        btn.className = 'common-btn';
        btn.textContent = `Button ${i}`;
        // Add stable attributes to enable reliable element identification: a pick keeps no text
        // (ticket My-Prompt-Manager-je37), and the place among siblings alone chooses none
        btn.setAttribute('type', 'button');
        btn.setAttribute('role', 'button');
        btn.setAttribute('data-testid', `button-${String(i)}`);
        container.appendChild(btn);
        elements.push(btn);
      }

      // Pick one in the middle
      const targetIndex = Math.floor(count / 2);
      const target = elements[targetIndex];

      const fingerprint = generator.generate(target);

      const startTime = performance.now();
      const found = generator.findElement(fingerprint);
      const duration = performance.now() - startTime;

      // Should find the correct element among 200 similar elements
      expect(found).toBe(target);

      // Performance assertion: skip in CI to avoid flakiness
      // Local development: should be reasonably fast (under 100ms for 200 elements)
      // CI environments: skip this check as timing varies significantly
      if (!process.env.CI && duration >= 100) {
        // Use fail() pattern to avoid conditional expect
        throw new Error(`Performance regression: findElement took ${duration}ms, expected < 100ms`);
      }
    });
  });
});
