/**
 * What the DOM says of an element, whatever a form names its fields: a form answers by their names first, so
 * with a field named `id` or `closest`, `form.id` is that field, `form.closest()` throws, and a climb by
 * `form.parentElement` comes back down. A method comes bound to the element.
 */
export const own = <Name extends keyof Element>(element: Element, name: Name): Element[Name] => {
  const member = Reflect.get(Element.prototype, name, element) as Element[Name];
  return typeof member === 'function' ? member.bind(element) as Element[Name] : member;
};

/** The Prompts button, as the injector marks it (src/content/core/injector.ts) */
export const PROMPTS_BUTTON = '[data-prompt-library-icon]';

/**
 * Whether a sibling of this element, or itself, counts in a pick. The content script takes the Prompts button out
 * of the page before it looks for a pick, so one that counted it, once it stands in a toolbar ("Place again"),
 * would name the next button (My-Prompt-Manager-j6ge). The element itself counts, were it the Prompts button
 */
export const countsBeside = (element: Element) => (sibling: Element): boolean =>
  sibling === element || !own(sibling, 'matches')(PROMPTS_BUTTON);

/** Whether the page lays the element out: one it hides (`display: none`), or in a part it hides, has no box */
export const isShown = (element: Element): boolean => own(element, 'getClientRects')().length > 0;
