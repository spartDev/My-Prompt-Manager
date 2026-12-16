/**
 * Whether the keyboard is on an element of the page, not on the document: on the body, or on an
 * element removed. A screen that replaces the control with the keyboard reads it while rendering the
 * change, before its commit removes that control, to know whether to hand the keyboard on
 */
export const keyboardOnAnElement = (): boolean => {
  const active = document.activeElement;
  return active !== null && active !== document.body && active.isConnected;
};

/**
 * Ignores the auto-repeat of the key held down, from now until it is let go: each repeat is stopped
 * before any listener of the page hears it, and what it would do is prevented. The first key that is
 * not that key's repeat ends it too
 */
const ignoreHeld = (key: 'Enter' | ' ' | 'Escape'): void => {
  function stop(): void {
    window.removeEventListener('keydown', ignore, true);
    window.removeEventListener('keyup', letGo, true);
  }
  function ignore(event: KeyboardEvent): void {
    if (event.key === key && event.repeat) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    stop();
  }
  function letGo(event: KeyboardEvent): void {
    if (event.key === key) {
      stop();
    }
  }
  window.addEventListener('keydown', ignore, true);
  window.addEventListener('keyup', letGo, true);
};

/**
 * Ignores the auto-repeat of an Enter held down, from now until it is let go. A control pressed with
 * Enter that leaves and hands the keyboard to another (Undo, in the Notification of a deleted
 * Category) would otherwise have the repeats press that one: open the sheet of the Category's row,
 * add line breaks to a Prompt's Content (My-Prompt-Manager-zqfe). The first key that is not that
 * Enter's repeat ends it too, so after a press with the pointer the next Enter goes through
 */
export const ignoreHeldEnter = (): void => {
  ignoreHeld('Enter');
};

/**
 * Ignores the auto-repeat of a Space held down, from now until it is let go, as `ignoreHeldEnter`
 * does for Enter. A button presses on Space's keyup when a keydown of it, a repeat too, found the
 * button and was not prevented: a control pressed with Space that hands the keyboard to another (a
 * custom site's Remove, in its ⋯ menu, gives it to "Add a custom site" or a Platform's switch as its
 * row goes) would otherwise have the repeats arm that one, and the key let go would press it: open the
 * way to add a site, turn a Platform on. A repeat prevented arms nothing, so the key let go presses
 * nothing. The first key that is not that Space's repeat ends it too
 */
export const ignoreHeldSpace = (): void => {
  ignoreHeld(' ');
};

/**
 * The keydown of a button that an Enter held down presses once: each auto-repeat is prevented, so it
 * presses nothing, and a fresh Enter, once the key is let go, presses again. A busy button that is never
 * `disabled` keeps the keyboard, so the repeats of the Enter that pressed it would press it again each
 * time its work ends: a Settings switch toggled back and forth while the key is down
 * (My-Prompt-Manager-6bvn), a Prompt card's Share shared again (My-Prompt-Manager-zowi). The card's
 * Copy takes it too, and Try again of Error Loading Data, which takes the keyboard while the Enter that
 * brought the screen (on the Welcome's "Add N prompts", on a Category's Delete) can still be down: its
 * repeats would read the Library again unasked (App, My-Prompt-Manager-648m). Space presses a button on
 * its keyup, so a held Space presses it once anyway.
 * Unlike `ignoreHeldEnter`, it guards only the button it is given to, as long as it has it
 */
export const ignoreRepeatedEnter = (event: Pick<KeyboardEvent, 'key' | 'repeat' | 'preventDefault'>): void => {
  if (event.key === 'Enter' && event.repeat) {
    event.preventDefault();
  }
};

/**
 * Ignores the auto-repeat of an Escape held down, from now until it is let go, as `ignoreHeldEnter`
 * does for Enter. The Prompt editor's new Category row takes Escape to itself: it closes the row,
 * handing the keyboard to "New category", or does nothing while the row creates its Category, which
 * then hands the keyboard to the chip chosen. The repeats would otherwise reach the editor's own
 * Escape from that control and ask "Discard changes?" or close the editor (My-Prompt-Manager-oaa2).
 * Escape on Undo, which closes its Notification and gives the keyboard a landing, the editor's control
 * that had it among them, does the same (App, My-Prompt-Manager-3k82).
 * The first key that is not that Escape's repeat ends it too
 */
export const ignoreHeldEscape = (): void => {
  ignoreHeld('Escape');
};
