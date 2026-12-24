/**
 * What the DOM says of an element, whatever a form names its fields: a form answers by their names first, so
 * with a field named `id` or `closest`, `form.id` is that field, `form.closest()` throws, and a climb by
 * `form.parentElement` comes back down. A method comes bound to the element.
 */
export const own = <Name extends keyof Element>(element: Element, name: Name): Element[Name] => {
  const member = Reflect.get(Element.prototype, name, element) as Element[Name];
  return typeof member === 'function' ? member.bind(element) as Element[Name] : member;
};

/** Whether the page lays the element out: one it hides (`display: none`), or in a part it hides, has no box */
export const isShown = (element: Element): boolean => own(element, 'getClientRects')().length > 0;

/** The tag of the element the extension puts over one of the page (AnchoredOverlay): no page has it */
export const STAND_IN_TAG = 'mpm-anchor';
