/**
 * Whether the keyboard is on an element of the page, not on the document: on the body, or on an
 * element removed. A screen that replaces the control with the keyboard reads it while rendering the
 * change, before its commit removes that control, to know whether to hand the keyboard on
 */
export const keyboardOnAnElement = (): boolean => {
  const active = document.activeElement;
  return active !== null && active !== document.body && active.isConnected;
};

type HeldKey = 'Enter' | ' ' | 'Escape';

const isHeldKey = (key: string): key is HeldKey => key === 'Enter' || key === ' ' || key === 'Escape';
/** The keys the page heard go down, a repeat of one too (a key held as the page opens), and not up yet */
const keysDown = new Set<HeldKey>();
/** The keys whose repeats are stopped, until the key is let go or pressed afresh */
const guarded = new Set<HeldKey>();
/**
 * The keys a guard was asked for while the page had not heard them go down: pressed where the page could
 * not hear it (on Chrome's permission prompt, whose button Space presses as it goes down), or not held at
 * all (a press with the pointer, or the key let go before a landing that waited). The next keydown the
 * page hears tells which: a repeat of the key turns its guard on, and is stopped; any other keydown (a
 * fresh press of it, another key, an IME's own keydown, key 'Process') drops it, as does the key's keyup
 */
const waiting = new Set<HeldKey>();

/**
 * Hears every key on the window in the capture phase, from the moment this module loads, before any
 * listener of the page: so a guard asked for in the handler of its key's keydown finds the key down, and
 * a repeat it stops reaches no listener of the page (My-Prompt-Manager-xjcn). A keyup the page does not
 * hear (the key let go in another window) leaves its key noted down until its next keyup here: a guard
 * asked for meanwhile turns on, and the key's next press ends it and goes through
 */
window.addEventListener('keydown', (event) => {
  if (!isHeldKey(event.key)) {
    waiting.clear();
    return;
  }
  if (event.repeat && waiting.has(event.key)) {
    guarded.add(event.key);
  }
  waiting.clear();
  keysDown.add(event.key);
  if (!guarded.has(event.key)) {
    return;
  }
  if (event.repeat) {
    event.preventDefault();
    event.stopImmediatePropagation();
  } else {
    guarded.delete(event.key);
  }
}, true);
window.addEventListener('keyup', (event) => {
  if (isHeldKey(event.key)) {
    keysDown.delete(event.key);
    guarded.delete(event.key);
    waiting.delete(event.key);
  }
}, true);

/**
 * Ignores the auto-repeat of the key held down, from now until it is let go: each repeat is stopped
 * before any listener of the page hears it, and what it would do is prevented. Other keys leave it on,
 * as the key is still down: Shift pressed and let go while it is held does not let its next repeats
 * through. It ends as the key is let go, or at a fresh press of it, which goes through: the key was
 * let go unseen (its keyup went to another window). With the key not heard down, it waits for the next
 * keydown (`waiting`): no listener of its own, and no repeat of a later press stopped, such as those
 * that follow an IME's keydown on Windows
 */
const ignoreHeld = (key: HeldKey): void => {
  if (keysDown.has(key)) {
    guarded.add(key);
  } else {
    waiting.add(key);
  }
};

/**
 * Ignores the auto-repeat of an Enter held down, from now until it is let go. A control pressed with
 * Enter that leaves and hands the keyboard to another (Undo, in the Notification of a deleted
 * Category) would otherwise have the repeats press that one: open the sheet of the Category's row,
 * add line breaks to a Prompt's Content (My-Prompt-Manager-zqfe). Other keys pressed while it is held
 * leave it on; a fresh Enter ends it and goes through. With Enter not heard down (a press with the
 * pointer, or Enter pressed on Chrome's permission prompt), it waits for the next keydown (`waiting`)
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
 * nothing. Other keys pressed while it is held (Shift) leave it on; a fresh Space ends it and goes through.
 * With Space not heard down, it waits for the next keydown (`waiting`)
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
 * Copy takes it too, the Welcome's primary button, which keeps the keyboard through a refused add of the
 * Packs (My-Prompt-Manager-0sip), and Try again of Error Loading Data, which takes the keyboard while the
 * Enter that brought the screen (on the Welcome's "Add N prompts", on a Category's Delete) can still be
 * down: its repeats would read the Library again unasked (App, My-Prompt-Manager-648m). Space presses a
 * button on its keyup, so a held Space presses it once anyway.
 * Unlike `ignoreHeldEnter`, it guards only the button it is given to, as long as it has it
 */
export const ignoreRepeatedEnter = (event: Pick<KeyboardEvent, 'key' | 'repeat' | 'preventDefault'>): void => {
  if (event.key === 'Enter' && event.repeat) {
    event.preventDefault();
  }
};

/**
 * The keydown of a button that waits, busy or behind another control's work, and keeps the keyboard
 * meanwhile (`waits`: aria-disabled, never disabled): a key held through the wait presses nothing once it
 * ends, a press it refused (My-Prompt-Manager-nzbl). An Enter's repeats are ignored (`ignoreRepeatedEnter`);
 * a Space pressed while it waits is prevented, its repeats too until it is let go (`ignoreHeldSpace`), as
 * Space presses a button on its keyup, which can come after the wait. A fresh press of either goes through
 */
export const ignoreKeysHeldThroughWait = (event: Pick<KeyboardEvent, 'key' | 'repeat' | 'preventDefault'>, waits: boolean): void => {
  ignoreRepeatedEnter(event);
  if (waits && event.key === ' ') {
    event.preventDefault();
    ignoreHeldSpace();
  }
};

/**
 * Ignores the auto-repeat of an Escape held down, from now until it is let go, as `ignoreHeldEnter`
 * does for Enter. The Prompt editor's new Category row takes Escape to itself: it closes the row,
 * handing the keyboard to "New category", or does nothing while the row creates its Category, which
 * then hands the keyboard to the chip chosen. The repeats would otherwise reach the editor's own
 * Escape from that control and ask "Discard changes?" or close the editor (My-Prompt-Manager-oaa2).
 * Escape on Undo, which closes its Notification and gives the keyboard a landing, the editor's control
 * that had it among them, does the same (App, My-Prompt-Manager-3k82), as does every layer that keeps
 * its Escape from the Notification, whose repeats would otherwise reach it from the control the keyboard
 * goes to: a modal dialog, on an Escape from inside it (`useModalFocus`, My-Prompt-Manager-lvsq); the
 * editor's own Escape, which asks "Discard changes?", whose Keep editing the repeats would press Escape
 * on, or closes the editor; the search field, which the Escape clears, or, empty, lets go of the keyboard
 * (PromptEditor and SearchBar, My-Prompt-Manager-yvip, My-Prompt-Manager-rwsc); and an open menu, which the
 * Escape closes (`useDropdownClose`, My-Prompt-Manager-rwsc).
 * Other keys pressed while it is held leave it on; a fresh Escape ends it and goes through. With Escape
 * not heard down, it waits for the next keydown (`waiting`)
 */
export const ignoreHeldEscape = (): void => {
  ignoreHeld('Escape');
};
