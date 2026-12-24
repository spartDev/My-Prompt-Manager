/**
 * A repeat of the Enter held down on `button`, as Chrome sends it while the key stays down: a keydown
 * with `repeat` set, which Chrome turns into a click of the button unless the keydown is prevented.
 * happy-dom clicks nothing for a keydown dispatched, so the click is made here, as Chrome makes it.
 * Returns the keydown, to read whether it was prevented. Call it inside `act`
 */
export const enterRepeatOn = (button: HTMLElement): KeyboardEvent => {
  const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
  button.dispatchEvent(repeat);
  if (!repeat.defaultPrevented) {
    button.click();
  }
  return repeat;
};
