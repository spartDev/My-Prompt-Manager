// @vitest-environment jsdom
/**
 * The path of a pick's selector climbs out of a form, whatever the form names its fields (CodeRabbit on PR
 * #942). Chrome answers `form.parentElement` with the field of that name, whose own parent is the form: the
 * climb went round and round, and the tab hung as the pointer moved over it. How far the path goes otherwise:
 * element-picker-privacy.test.ts.
 *
 * Neither jsdom nor happy-dom makes a form answer so: the test does. In jsdom, since happy-dom's own selectors
 * read `parentElement`. In Chrome itself: tests/e2e/content/custom-site-pick-privacy.spec.ts.
 */
import { afterEach, expect, it, vi } from 'vitest';

import { ElementPicker } from '../element-picker';

/** The selector the picker sends when the user clicks this element */
const selectorPicked = (element: Element): string | undefined => {
  const picker = new ElementPicker();
  Object.assign(document, { elementFromPoint: () => element });
  picker.activate();
  for (const type of ['mousemove', 'click']) {
    document.dispatchEvent(new MouseEvent(type, { clientX: 10, clientY: 10, bubbles: true }));
  }
  picker.deactivate();
  Reflect.deleteProperty(document, 'elementFromPoint');
  return vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as { type?: string; data?: { selector?: string } })
    .find(({ type }) => type === 'ELEMENT_SELECTED')?.data?.selector;
};

afterEach(() => { document.body.replaceChildren(); });

it.each(['parentElement', 'children', 'tagName'])('the path climbs out of a form with a field named "%s"', (name) => {
  const form = `<form><input name="${name}"><div></div><div><button></button></div></form>`;
  document.body.innerHTML = `<main><section>${form}</section><section>${form}</section></main>`;
  let reads = 0;
  for (const element of document.forms) {
    const field = element.querySelector('input');
    Object.defineProperty(element, name, { get: () => {
      // A climb with no end stops here, as a failure, rather than hang the test
      if (++reads > 1000) { throw new Error('the climb has no end'); }
      return field;
    } });
  }

  expect(selectorPicked(document.querySelectorAll('button')[1])).toBe('main > section:nth-of-type(2) > form > div:nth-of-type(2) > button');
});

it('an element alone right under the body has its place there, in a form with a field named "parentElement" too', () => {
  document.body.innerHTML = '<form><input name="parentElement"></form><main><form></form></main>';
  const [form] = document.forms;
  Object.defineProperty(form, 'parentElement', { value: form.firstElementChild });

  expect(selectorPicked(form)).toBe('body > form:nth-child(1)');
});
