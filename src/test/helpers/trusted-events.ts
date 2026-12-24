/**
 * Events as the browser makes them for the user: trusted, which no script can set on one it makes, so a
 * test's own `new MouseEvent('click')` is a click of the page's script to the code that reads `isTrusted`.
 */

/** The same event, trusted. In happy-dom: jsdom lets nothing change `isTrusted` */
export const trusted = <E extends Event>(event: E): E => Object.defineProperty(event, 'isTrusted', { value: true });

/** The user's pointer moves, its primary button held or not */
export const userMoves = ({ x = 1, y = 1, held = false } = {}, target: EventTarget = document): void => {
  target.dispatchEvent(trusted(new MouseEvent('mousemove', { clientX: x, clientY: y, buttons: held ? 1 : 0, bubbles: true })));
};

/** The user's click, which the browser counts (`detail`). Returns it, to read whether it was prevented */
export const userClicks = (target: EventTarget = document): MouseEvent => {
  const click = trusted(new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }));
  target.dispatchEvent(click);
  return click;
};
