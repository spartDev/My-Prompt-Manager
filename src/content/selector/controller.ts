/**
 * Controller of the Prompt selector: the plain TypeScript side that the injector talks to.
 *
 * It owns the shadow host (ADR-002), opens the selector over an input field, keeps it placed while
 * the page scrolls or resizes, closes it (Escape, outside click, second click on the Prompts
 * button, input field gone), waits for the closing animation, then hands the chosen Prompt back
 * for Insertion. React is imported the first time the selector opens.
 *
 * After the Insertion it shows the confirmation in the same shadow host: a sweep over the input
 * field and a pill with Undo, which puts back the plain text the field held before.
 */

import type { PromptIdAsRead } from '../../types/index';
import { promptIdAsRead } from '../../utils/promptIdAsRead';
import { fillVariables } from '../../utils/promptVariables';
import type { Prompt } from '../types/index';
import { debug, error as logError } from '../utils/logger';
import { ThemeManager } from '../utils/theme-manager';

import { loadSelectorFont } from './font';
import { keepWaitingEnter, WaitingLetters } from './heldLetters';
import { SELECTOR_HOST_ID } from './host';
import type { FieldBox } from './InsertionFeedback';
import { focusAtEnd, focusedElement, type InsertionPoint, insertionPointOf, isFocusInAnotherField, MODIFIER_KEYS, readInputText, selectInsertionPoint, takesPrompt, takesPromptByKind } from './inputText';
import type { FindReplacement } from './loadingField';
import { DURATION, prefersReducedMotion } from './motion';
import { type AnchorRect, chooseSide, computePlacement, type Side } from './position';
import type { SelectorRoot } from './render';
import type { SelectorLibrary } from './selectorData';
import { createSelectorStore, type PendingInsertion, type SelectorStore } from './selectorMachine';
import { getSelectorCSS } from './selectorStyles';

export { SELECTOR_HOST_ID };

/** Events that must not travel from the selector to the Platform's own listeners. */
const CONTAINED_EVENTS = ['keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'paste', 'copy', 'cut'] as const;

/** How many times the open selector takes the focus back from the field it followed its `//` into, before it closes. */
const FOCUS_RETAKES = 3;

/** How far from the input field, in pixels, the Prompts button still counts as part of the input area. */
const BUTTON_REACH = 120;

export interface SelectorCallbacks {
  /** Reads what the selector lists, each time it opens. */
  loadLibrary: () => Promise<SelectorLibrary>;
  /**
   * Inserts the chosen Prompt, once the selector has closed. `content` has its Variables filled in.
   * It goes where the selection of `target` is, which is by then the caret the field had when the
   * selector opened. `asRead` is what the selector's read said of the Prompt's id, which names it
   * among those that share it (promptIdAsRead). Resolves to whether the text arrived in the input field.
   */
  insert: (prompt: Prompt, content: string, target: HTMLElement, asRead: PromptIdAsRead) => boolean | Promise<boolean>;
  /** Undo: puts `text` back as the whole content of the input field. Resolves to whether it did. */
  restore: (text: string, target: HTMLElement) => boolean | Promise<boolean>;
  /** Called when the selector opens and when it has closed, with the button that opened it. */
  onOpenChange?: (open: boolean, trigger: HTMLElement | null) => void;
}

interface OpenSession {
  target: HTMLElement;
  trigger: HTMLElement | null;
  side: Side;
  /**
   * Whether the focus still goes back, as the selector closes or after its Prompt: to the input
   * field, or, when the field takes no Prompt, to another control (focusInstead).
   */
  restoreFocus: boolean;
  /**
   * What had the focus when the selector opened: the Prompts button that opened it, or the input
   * field where `//` was typed. It takes the focus back in place of a field that takes no Prompt.
   */
  focusBefore: HTMLElement | null;
  /** Where the caret of the input field was when the selector opened: where an Insertion goes. */
  point: InsertionPoint;
  /** Where the input field was when the selector was last placed: it may be gone when the selector has closed. */
  field: FieldBox;
  /** Finds the field that takes the place of ChatGPT's loading one, where the `//` was typed; null for any other */
  findReplacement: FindReplacement | null;
  /** How many times the focus may still be taken back from `target`, once the `//` was followed there; null before */
  retakes: number | null;
  /**
   * Opened by a `//`, and the page is still reacting to it (watchEntry): closed by the page meanwhile, it
   * gives what its search holds to the input field, where the user was typing
   */
  entering: boolean;
  teardown: () => void;
}

/** The confirmation shown after an Insertion, until it leaves. */
interface Feedback {
  id: number;
  kind: 'inserted' | 'failed' | 'undoFailed';
  title: string;
  /** The input field, or null when it was gone before the Prompt could be inserted. */
  target: HTMLElement | null;
  field: FieldBox;
  /** The plain text the field held before the Insertion: what Undo puts back. */
  previous: string;
  sweep: boolean;
  leaving: boolean;
  /** The pointer or the focus is on the pill: it stays. */
  held: boolean;
  stayTimer: number | null;
  leaveTimer: number | null;
  teardown: () => void;
}

const boxOf = (target: HTMLElement): FieldBox => {
  const rect = target.getBoundingClientRect();
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height, radius: window.getComputedStyle(target).borderRadius };
};

export class PromptSelectorController {
  /** The letters typed after a `//` that wait for the user to be back in its field. destroy() forgets them */
  readonly waiting = new WaitingLetters();
  private readonly store: SelectorStore = createSelectorStore();
  private host: HTMLElement | null = null;
  private root: SelectorRoot | null = null;
  private session: OpenSession | null = null;
  private feedback: Feedback | null = null;
  private feedbacks = 0;
  /** Counts the destructions, so an Insertion still being written when the controller is removed ends silently. */
  private destructions = 0;
  /** The Insertions and the Undos the Platform is still taking */
  private writing = 0;
  /** Take away the listeners of the Insertions still being written: destroy() calls them */
  private readonly insertionListeners = new Set<() => void>();
  private closeTimer: number | null = null;
  /** Counts the openings, so one still loading when another starts (or when it is closed) is dropped. */
  private openings = 0;
  /** The opening still loading its Library and React, if any: a second click cancels it. */
  private loading: number | null = null;
  /** The button of the opening that is loading: the latest one, if the Platform replaced it meanwhile. */
  private loadingTrigger: HTMLElement | null = null;
  /**
   * The elements that have held the focus while the controller followed it (followFocus). A
   * <textarea> or an <input> nobody was in reads as if its caret were at its start: only in a field
   * that is here is the caret the user's. Kept while the injector starts over on the site (an
   * in-page navigation, an edit of the Custom site); forgotten when the site is turned off
   * (forgetFocus).
   */
  private visited = new WeakSet<Element>();
  /** Stops noting the elements that take the focus; null while the controller does not follow it */
  private stopFollowingFocus: (() => void) | null = null;
  private readonly onThemeChange = (theme: 'light' | 'dark'): void => {
    this.host?.setAttribute('data-theme', theme);
  };

  /** @param heardOn - Where a press outside the selector open over `field` is heard: the window for ChatGPT's loading field (loadingField.ts) */
  constructor(private readonly callbacks: SelectorCallbacks, private readonly heardOn: (field: HTMLElement) => EventTarget = () => document) {
    // A host already in the page belongs to an earlier instance of the content script (the
    // extension was updated or reloaded): open or not, it is dead, so it goes
    document.getElementById(SELECTOR_HOST_ID)?.remove();
    this.store.subscribe(() => { this.onStateChange(); });
  }

  /**
   * Notes the elements that take the focus, from the one that has it now, until destroy(). The
   * injector calls it as it starts on a site that is on: on a site turned off, the page has no
   * listener of its focus (My-Prompt-Manager-9rq3). Called again while it follows, it does nothing.
   */
  followFocus(): void {
    if (this.stopFollowingFocus) {
      return;
    }
    if (document.activeElement) {
      this.visited.add(document.activeElement);
    }
    const onFocus = (event: FocusEvent): void => {
      if (event.target instanceof Element) {
        this.visited.add(event.target);
      }
    };
    document.addEventListener('focusin', onFocus, true);
    this.stopFollowingFocus = () => { document.removeEventListener('focusin', onFocus, true); };
  }

  /**
   * True from the opening until the selector closes. While the closing animation runs it is still open
   * when it has a Prompt to insert; with none, it is over for the user, and a `//` opens another
   * (My-Prompt-Manager-kedx).
   */
  get isOpen(): boolean {
    const { phase, pending } = this.store.getState();
    return this.session !== null && (phase !== 'closing' || pending !== null);
  }

  /**
   * True while the user is in the middle of something here: the selector opens or is open, a Prompt
   * chosen or an Undo is on its way to the field, or the confirmation shows. Not over an input field
   * the page took away or hid (it navigated to another one), nor once the page took the host.
   */
  get isInUse(): boolean {
    if (this.loading !== null || this.writing > 0 || this.store.getState().pending !== null) {
      return true;
    }
    const shown = this.session ?? this.feedback;
    if (!shown || !this.host?.isConnected) {
      return false;
    }
    // "Couldn't insert", said of a field that is gone
    if (!shown.target) {
      return true;
    }
    const { width, height } = boxOf(shown.target);
    return width > 0 && height > 0 && window.getComputedStyle(shown.target).visibility !== 'hidden';
  }

  /** Opens the selector over `target`, or closes it when it is open: a second click on the button. */
  toggle(target: HTMLElement, trigger: HTMLElement | null): void {
    // Clicked again while the first click's opening was still loading: that opening is dropped,
    // or the selector would show up after the click meant to close it
    if (this.loading !== null) {
      this.openings++;
      this.loading = null;
      return;
    }
    if (this.session && this.store.getState().phase !== 'closing') {
      this.close();
      return;
    }
    void this.open(target, trigger);
  }

  /**
   * Opens the selector over `target`: reads the Library, loads React on the first opening, then
   * shows the list. An opening that was superseded or cancelled while it loaded shows nothing.
   * With `findReplacement`, a `//` typed in ChatGPT's loading field is followed into the field that
   * takes its place meanwhile, or once the selector is open. For a `//`, `takeTyped` hands over, as the
   * selector shows, the letters typed since: it opens on their search, and gives them to the field should
   * the page close it as it opens. It is not called when nothing shows. A `//` shows nothing, and takes no
   * focus, when the user is in another field by then: what they type there, a password for one, would go on in
   * the search, in clear (My-Prompt-Manager-qxto). The Prompts button opens the selector wherever they are. The
   * letters that wait for them to be back in the field go in it first: a Prompt comes after them.
   */
  async open(target: HTMLElement, trigger: HTMLElement | null, findReplacement: FindReplacement | null = null, takeTyped: (() => string) | null = null): Promise<void> {
    const opening = ++this.openings;
    this.loading = opening;
    this.loadingTrigger = trigger;
    // Read now: once the selector shows, the focus and the page's selection are in it
    const point = this.insertionPoint(target);
    const focusBefore = focusedElement();
    try {
      this.finishClose();
      // The user moved on: the confirmation of the last Insertion goes, and with it its Undo
      this.clearFeedback();

      const [library, { createSelectorRoot }] = await Promise.all([this.callbacks.loadLibrary(), import('./render')]);
      // Opened again, closed or destroyed while these loaded: this opening is no longer wanted
      const isTyped = opening === this.openings && this.waiting.bringBack(target);
      if (isTyped) {
        // An editor that draws its text again puts its caret back then
        await Promise.resolve();
      }
      const at = target.isConnected ? { field: target, point: isTyped ? insertionPointOf(target) : point } : findReplacement?.(target, point);
      if (opening !== this.openings || !at) {
        return;
      }
      // Asked now, not as the focus moves: a page can move it for an instant and give it back
      if (takeTyped && isFocusInAnotherField(at.field)) {
        debug('The focus is in another field, the prompt selector stays closed');
        return;
      }

      const container = this.mount();
      this.root ??= createSelectorRoot(container);

      const current = this.loadingTrigger;
      const side = chooseSide(this.anchor({ target: at.field, trigger: current }), this.viewport());
      this.session = {
        target: at.field, trigger: current, side, restoreFocus: true, focusBefore, point: at.point, field: boxOf(at.field),
        findReplacement, retakes: at.field === target ? null : FOCUS_RETAKES, entering: takeTyped !== null, teardown: this.listen(at.field, findReplacement !== null)
      };
      this.store.dispatch({ type: 'open', library });
      // Read as it shows: no key comes in between, up to the focus in the search field
      this.store.dispatch({ type: 'setQuery', query: takeTyped?.() ?? '' });
      this.callbacks.onOpenChange?.(true, current);
      // Open from here on: a click on the Prompts button that the page makes as it reacts closes it
      this.loading = null;
      // The page's observers see the host enter and the button change first: one that gives the page's field
      // the focus does so before the selector takes it. Still the same task, so no key comes in between
      await Promise.resolve();
      if (opening !== this.openings) {
        return;
      }
      // Or gave it to another field, which keeps it. ChatGPT's editor in the place of its loading field is not one
      this.follow(this.session);
      if (takeTyped && isFocusInAnotherField(this.session.target)) {
        debug('The page gave another field the focus as the prompt selector opened, closing');
        this.close(false);
        return;
      }
      // In this task, not in later ones of React's: a key typed before the search field has the focus goes to
      // the page, and one typed before React listens to the store replaces the last (My-Prompt-Manager-gmrk)
      this.root.renderNow(() => { this.render(); });
      this.watchEntry(opening, this.session, target);
      debug('Prompt selector opened', { promptCount: library.prompts.length, side });
    } catch (err) {
      logError('Failed to open the prompt selector', err instanceof Error ? err : new Error(String(err)));
      // Only its own mess: a later opening may be showing a healthy selector by now
      if (opening === this.openings) {
        this.finishClose();
      }
    } finally {
      if (this.loading === opening) {
        this.loading = null;
      }
    }
  }

  /**
   * Answers what the page does as it sees the selector enter, at once, in a promise or in its next task:
   * it gives `target`, its field, the focus, or takes the selector out. Each is looked at as soon as the
   * page's script is done. The keys that wait are handled before any timer: with a timer alone they went
   * to the page's field, an Enter among them, which sends the message (My-Prompt-Manager-wxe4).
   *
   * The focus is taken back once then, and once more when that next task is over: a page that takes it
   * each time its field loses it keeps it, as in 2.0.1.
   */
  private watchEntry(opening: number, session: OpenSession, target: HTMLElement): void {
    const isEntering = (): boolean => opening === this.openings && this.isOpen;
    const takeFocusBack = (): boolean => {
      // For a `//`, not from another field inside its own, nor from its own, a password by now
      if (!isEntering() || !target.contains(document.activeElement) || (session.entering && isFocusInAnotherField(target))) {
        return false;
      }
      this.host?.shadowRoot?.querySelector<HTMLElement>('.mpm-search')?.focus({ preventScroll: true });
      return true;
    };
    const closeIfOut = (): void => {
      if (isEntering() && !this.host?.isConnected) {
        debug('The page took the prompt selector out as it opened, closing');
        this.finishClose();
      }
    };
    let takenBack = false;
    const onFocusIn = (): void => {
      queueMicrotask(() => {
        if (!takenBack) {
          takenBack = takeFocusBack();
        }
      });
    };
    document.addEventListener('focusin', onFocusIn, true);
    const outs = new MutationObserver(closeIfOut);
    outs.observe(document.body, { childList: true });
    // Out already: the page's own observers saw it enter before it was rendered
    closeIfOut();
    window.setTimeout(() => {
      document.removeEventListener('focusin', onFocusIn, true);
      outs.disconnect();
      closeIfOut();
      takeFocusBack();
      session.entering = false;
    }, 0);
  }

  /** Where an Insertion goes in `target`: its caret or selection, or null for after what it holds. */
  private insertionPoint(target: HTMLElement): InsertionPoint {
    const point = insertionPointOf(target);
    const atStart = point !== null && !(point instanceof Range) && point.start === 0 && point.end === 0;
    // The start of a field the user was never in is no caret of theirs
    return atStart && !this.visited.has(target) && document.activeElement !== target ? null : point;
  }

  /**
   * Tells the open selector that the Platform replaced the Prompts button (it re-rendered its
   * toolbar): the new button is the one that closes it, that is not "outside", and that says it is open.
   */
  setTrigger(trigger: HTMLElement | null): void {
    // Replaced while the selector was still loading: the opening takes the new button when it shows
    if (this.loading !== null) {
      this.loadingTrigger = trigger;
      return;
    }
    if (!this.session || this.session.trigger === trigger) {
      return;
    }
    this.session.trigger = trigger;
    this.callbacks.onOpenChange?.(true, trigger);
  }

  /**
   * Starts closing. `restoreFocus` false leaves the focus where it is (the input field is gone, or the user
   * clicked elsewhere). `byClick`, the user's own: an Enter that waits comes after it, and is the page's.
   */
  close(restoreFocus = true, byClick = false): void {
    this.openings++;
    this.loading = null;
    if (!this.session) {
      return;
    }
    // Closed again while it closes: a focus already given back, or left to the user, is not taken back
    this.session.restoreFocus &&= restoreFocus;
    // Escape and the Close button go to the store
    if (!byClick) {
      this.keepEnterFromPage(this.session);
    }
    this.store.dispatch({ type: 'close' });
  }

  /**
   * Forgets the elements that held the focus: the injector calls it when the site is turned off,
   * which keeps nothing of the page's focus (My-Prompt-Manager-9rq3).
   */
  forgetFocus(): void {
    this.visited = new WeakSet();
  }

  /**
   * Removes the selector and its host from the page and stops following the focus. It opens again
   * after this; followFocus() notes the focus again. The elements that held the focus stay known:
   * the injector destroys it on each start over (an in-page navigation, an edit of the Custom site),
   * and a caret the user left at the start of a field is still theirs after it.
   */
  destroy(): void {
    this.destructions++;
    this.openings++;
    this.loading = null;
    if (this.session) {
      this.session.restoreFocus = false;
    }
    // Nothing is inserted from a selector that is being removed (the site was disabled)
    this.finishClose(true);
    // The site is turned off, or its page is another one: nothing more is typed there, nor the focus listened to
    this.waiting.forget();
    for (const stopListening of this.insertionListeners) {
      stopListening();
    }
    this.clearFeedback();
    this.root?.unmount();
    this.root = null;
    ThemeManager.getInstance().removeObserver(this.onThemeChange);
    this.host?.remove();
    this.host = null;
    // The site was turned off, or the injector starts over: the page's focus goes unheard until followFocus()
    this.stopFollowingFocus?.();
    this.stopFollowingFocus = null;
  }

  /** Creates the shadow host once and returns the element React renders into. */
  private mount(): HTMLElement {
    if (this.host?.isConnected && this.host.shadowRoot?.firstElementChild) {
      return this.host.shadowRoot.querySelector<HTMLElement>('[data-mpm-root]') as HTMLElement;
    }

    // A host left by an earlier instance of the content script (extension reloaded)
    document.getElementById(SELECTOR_HOST_ID)?.remove();
    this.root?.unmount();
    this.root = null;

    const host = document.createElement('div');
    host.id = SELECTOR_HOST_ID;
    // The host takes no room and no pointer; the popover inside is fixed to the window, above the page
    for (const [property, value] of [
      ['all', 'initial'],
      ['position', 'fixed'],
      ['top', '0'],
      ['left', '0'],
      ['width', '0'],
      ['height', '0'],
      ['z-index', '2147483647'],
      ['pointer-events', 'none']
    ]) {
      host.style.setProperty(property, value, 'important');
    }

    const themeManager = ThemeManager.getInstance();
    host.setAttribute('data-theme', themeManager.getCurrentTheme());
    themeManager.addObserver(this.onThemeChange);

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = getSelectorCSS();
    const container = document.createElement('div');
    container.setAttribute('data-mpm-root', '');
    shadow.append(style, container);

    // Keys typed in the selector never reach the Platform: Enter there must not send the message.
    // React listens on the container inside the shadow root, so it has handled the event by now.
    for (const type of CONTAINED_EVENTS) {
      host.addEventListener(type, (event) => { event.stopPropagation(); });
    }

    // The popover still takes the pointer while it leaves. With no Prompt to insert, the focus has gone
    // back by then (returnFocus), or is where the user clicked: a press on the popover, like the second one
    // of a double click on Close, does not take it. A pen and a finger make a mousedown too
    // (My-Prompt-Manager-kedx)
    host.addEventListener('mousedown', (event) => {
      if (this.session && !this.isOpen) {
        event.preventDefault();
      }
    });

    document.body.appendChild(host);
    this.host = host;
    void loadSelectorFont();
    return container;
  }

  /**
   * What the popover is placed against: the input field, grown to take in the Prompts button when
   * the button sits right above or below it, so the popover never covers the button that closes it.
   */
  private anchor(session: Pick<OpenSession, 'target' | 'trigger'>): AnchorRect {
    const field = session.target.getBoundingClientRect();
    const anchor = { top: field.top, bottom: field.bottom, left: field.left };
    if (session.trigger?.isConnected) {
      const button = session.trigger.getBoundingClientRect();
      const near = button.width > 0 && button.top < field.bottom + BUTTON_REACH && button.bottom > field.top - BUTTON_REACH;
      if (near) {
        anchor.top = Math.min(anchor.top, button.top);
        anchor.bottom = Math.max(anchor.bottom, button.bottom);
      }
    }
    return anchor;
  }

  private viewport(): { width: number; height: number } {
    return { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight };
  }

  /**
   * Renders what the shadow root shows now: the open selector where its input field is, and the
   * confirmation of the last Insertion. Called again when the page scrolls or resizes.
   */
  private render(): void {
    if (!this.root) {
      return;
    }
    const session = this.session;
    if (session?.target.isConnected) {
      session.field = boxOf(session.target);
    }
    const feedback = this.feedback;
    if (feedback?.target?.isConnected) {
      feedback.field = boxOf(feedback.target);
    }
    this.root.render({
      popover: session ? { store: this.store, placement: computePlacement(this.anchor(session), this.viewport(), session.side) } : null,
      feedback: feedback && {
        id: feedback.id,
        kind: feedback.kind,
        title: feedback.title,
        field: feedback.field,
        viewport: this.viewport(),
        sweep: feedback.sweep,
        leaving: feedback.leaving,
        onUndo: () => { void this.undo(feedback); },
        onHold: (held) => { this.holdFeedback(feedback, held); }
      }
    });
  }

  /** Listeners that live as long as the selector is open, of its focus too when its `//` can be followed. Returns their removal. */
  private listen(target: HTMLElement, followed: boolean): () => void {
    const onPointerDown = (event: Event): void => {
      const path = event.composedPath();
      // Read at each click: the Platform may have replaced the button since the selector opened
      const trigger = this.session?.trigger;
      if ((this.host && path.includes(this.host)) || (trigger && path.includes(trigger))) {
        return;
      }
      // The user clicked elsewhere: the focus is theirs
      this.close(false, event.isTrusted);
    };

    let frame: number | null = null;
    const onMove = (): void => {
      frame ??= window.requestAnimationFrame(() => {
        frame = null;
        this.render();
      });
    };

    // The page gave a field the focus: looked at once its script is done, before the next key. The
    // selector may not have had it: a press on its footer leaves it to nothing
    let control: HTMLElement | null = null;
    const onFocusIn = (event: FocusEvent): void => {
      const [focused, ...around] = event.composedPath();
      if (this.host && around.includes(this.host) && focused instanceof HTMLElement) {
        control = focused;
      } else {
        queueMicrotask(() => { this.keepFocus(control); });
      }
    };

    // The Platform replaced its input field (it navigated inside the page): nothing to insert into.
    // The focus moves with no event while another tab is in front: looked at here as well
    const watch = window.setInterval(() => {
      if (this.session?.target.isConnected === false && !this.follow(this.session)) {
        debug('Input field gone while the prompt selector was open, closing');
        this.close(false);
      } else if (followed) {
        this.keepFocus(control);
      }
    }, 250);

    const page = this.heardOn(target);
    page.addEventListener('pointerdown', onPointerDown, true);
    if (followed) {
      document.addEventListener('focusin', onFocusIn, true);
    }
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);

    return () => {
      page.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
      window.clearInterval(watch);
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
      }
    };
  }

  /**
   * Moves the selector over the field that took the place of ChatGPT's loading one, with its list and
   * its search as they are. Returns whether it did: not when the field is still in the page.
   */
  private follow(session: OpenSession): boolean {
    const next = session.target.isConnected ? null : session.findReplacement?.(session.target, session.point);
    if (!next) {
      return false;
    }
    debug('Input field replaced while the prompt selector was open, moved over the new one');
    Object.assign(session, { target: next.field, point: next.point, retakes: FOCUS_RETAKES });
    this.render();
    return true;
  }

  /**
   * Gives the focus back to `control`, the last of the selector's to have it, when the page took it for
   * the field the `//` was followed into: the next Enter there would send the message. A page that takes
   * it again and again, or a selector that never had it, closes the selector.
   */
  private keepFocus(control: HTMLElement | null): void {
    const session = this.session;
    if (!session || this.store.getState().phase === 'closing') {
      return;
    }
    this.follow(session);
    if (session.retakes === null || !session.target.contains(document.activeElement)) {
      return;
    }
    if (session.retakes-- > 0) {
      control?.focus({ preventScroll: true });
    }
    if (document.activeElement !== this.host) {
      this.close(false);
    }
  }

  /**
   * When the state turns to closing, waits for the closing animation, once, before the selector is
   * removed. With no Prompt to insert, the focus goes back at once (returnFocus): what the user types
   * during the animation, a `//` among others, goes in the input field, not in the search field that
   * is leaving.
   */
  private onStateChange(): void {
    const { phase, pending, query } = this.store.getState();
    if (!this.session || phase !== 'closing' || this.closeTimer !== null) {
      return;
    }
    // Unmount once the closing animation has run
    this.closeTimer = window.setTimeout(() => { this.finishClose(); }, prefersReducedMotion() ? 0 : DURATION.close);
    if (pending === null) {
      this.follow(this.session);
      this.returnFocus(this.session);
      this.giveSearchBack(this.session, query);
    }
  }

  /**
   * Types `query`, what the search holds, in the input field when the selector closes with nothing to
   * insert while the page still reacts to its opening (`entering`): the user, who typed a `//` and went
   * on, has not seen it. Closed later, the search goes with it.
   */
  private giveSearchBack(session: OpenSession, query: string): void {
    if (!session.entering) {
      return;
    }
    session.entering = false;
    if (query !== '') {
      this.waiting.type(query, () => session.target.isConnected ? { field: session.target, point: session.point } : null);
      // The focus was the selector's, and goes back with them
      if (!this.isFocusOnPage(session)) {
        this.waiting.bringBack(session.target);
      }
    }
  }

  /** Closed by the page as it opens, the selector still has the Enter that waits: the user pressed it for a Prompt. */
  private keepEnterFromPage(session: OpenSession): void {
    if (session.entering) {
      // The field can be replaced meanwhile (follow)
      keepWaitingEnter(() => session.target);
    }
  }

  /**
   * Gives the focus back, once: to the input field, with the caret it had when the selector opened,
   * or to another control when the field takes no Prompt (focusField).
   */
  private returnFocus(session: OpenSession): void {
    if (!session.restoreFocus || !session.target.isConnected) {
      return;
    }
    session.restoreFocus = false;
    // Closed by the page, once it has given another field the focus: that field keeps it. So does any control, a
    // button for one, as the selector enters: the next Enter is for it, not for the draft
    const isInAnother = isFocusInAnotherField(session.target);
    if (session.entering ? isInAnother || this.isFocusOnPage(session) : isInAnother && focusedElement() !== session.target) {
      return;
    }
    // The caret comes back with the focus: a contenteditable focused again takes it at its start
    if (this.focusField(session) && session.point !== null) {
      selectInsertionPoint(session.target, session.point);
    }
  }

  /** The control of the page other than the input field that has the focus, one inside an editor included; null when it is in the selector, or nowhere */
  private focusElsewhere(target: HTMLElement): HTMLElement | null {
    const active = focusedElement();
    return active !== null && active !== target && document.activeElement !== this.host
      && (!target.contains(active) || isFocusInAnotherField(target)) ? active : null;
  }

  /** Whether a control of the page has the focus: neither the input field, the selector, nor the Prompts button */
  private isFocusOnPage({ target, trigger }: OpenSession): boolean {
    const elsewhere = this.focusElsewhere(target);
    return elsewhere !== null && elsewhere !== trigger;
  }

  /**
   * Gives the input field the focus when it takes a Prompt, and another control when it does not
   * (focusInstead). Asked again once the field has the focus: the page's own focus handler can lock
   * it. When that handler then gives the focus to another field the user types in, such as the page's
   * full editor, it stays there; not on any other control, such as a Send button, which the next Enter
   * would press. After a refused Insertion the strategy has run the handler already. A control the
   * user went to is not asked about: the callers leave the focus there. Returns whether the field has
   * the focus.
   */
  private focusField(session: OpenSession): boolean {
    const { target } = session;
    if (takesPrompt(target)) {
      target.focus({ preventScroll: true });
      if (takesPrompt(target)) {
        return true;
      }
    }
    const elsewhere = this.focusElsewhere(target);
    if (elsewhere === null || !takesPrompt(elsewhere)) {
      this.focusInstead(session);
    }
    return false;
  }

  /**
   * The keyboard goes back somewhere other than `session.target`, a field that takes no Prompt,
   * such as a Send button a Custom site's selector names, where the next Enter or Space would press
   * it and send the page's form: to what had the focus when the selector opened, or else to the
   * Prompts button. When neither is in the page or can take the focus, no control of the page gets
   * it: it leaves with the closing selector, and a field the page locked as it took it, or a control
   * the page gave it to then, loses it.
   */
  private focusInstead(session: Pick<OpenSession, 'target' | 'focusBefore' | 'trigger'>): void {
    for (const control of [session.focusBefore, session.trigger]) {
      if (!control?.isConnected || control === session.target) {
        continue;
      }
      control.focus({ preventScroll: true });
      if (focusedElement() === control) {
        return;
      }
    }
    if (document.activeElement !== this.host) {
      focusedElement()?.blur();
    }
  }

  /**
   * Ends the open session, if any: the selector leaves the page, then the pending Insertion is
   * performed, unless `discard` drops it.
   */
  private finishClose(discard = false): void {
    if (this.closeTimer !== null) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    const session = this.session;
    if (!session) {
      return;
    }
    // ChatGPT replaced its loading field less than a look of the watch ago: the Prompt goes in the new one
    this.follow(session);

    // Read before the selector leaves the page: while it is open the focus is inside its host. On
    // another control of the page, the user took it there (Tab or Shift+Tab while it was closing)
    const focusLeft = this.focusElsewhere(session.target) !== null;

    const { library, pending, query } = this.store.getState();

    if (!pending) {
      this.keepEnterFromPage(session);
    }
    this.session = null;
    session.teardown();
    this.store.dispatch({ type: 'close' });
    this.store.dispatch({ type: 'closed' });
    this.callbacks.onOpenChange?.(false, session.trigger);

    if (discard) {
      if (!pending) {
        this.giveSearchBack(session, query);
      }
      this.render();
      return;
    }
    if (pending && session.target.isConnected) {
      // A click elsewhere while the selector was closing, or the focus taken to another control
      // with the keyboard, already put the focus where the user wants it
      void this.insert(pending, promptIdAsRead(library.prompts, pending.prompt), session, !session.restoreFocus || focusLeft);
    } else if (pending) {
      // The Platform replaced its input field while the selector closed: the Prompt has nowhere to go
      this.showFeedback({ kind: 'failed', title: pending.prompt.title, target: null, field: session.field, previous: '' });
    } else {
      this.returnFocus(session);
      this.giveSearchBack(session, query);
    }
    this.render();
  }

  /**
   * Hands the chosen Prompt back for Insertion where the caret of the input field was when the
   * selector opened, with its Variables filled in when the user filled some, then confirms it: the
   * focus is in the input field with the caret after the Prompt, and the pill offers Undo. A
   * failed Insertion is said, with nothing to undo; the focus goes back to the input field, or to
   * another control when the field takes no Prompt (focusInstead). A field that takes none by its kind,
   * such as a password, fails at once: nothing of it is read, and no strategy is asked. Never throws.
   */
  private async insert({ prompt, values }: PendingInsertion, asRead: PromptIdAsRead, session: OpenSession, movedOnAlready: boolean): Promise<void> {
    const { target, point } = session;
    const destructions = this.destructions;
    // What Undo puts back; null for a field that takes no Prompt by its kind, which is not read
    const previous = takesPromptByKind(target) ? readInputText(target) : null;
    // Where the field is now: the Platform may replace it while it takes the text
    const lastField = boxOf(target);
    // What the user does while the Platform takes the text: a paste, a drop or a composed
    // character in the field comes after the snapshot above, so Undo would discard it; a key or
    // a click, wherever it lands, types in the field or takes the focus where they want it (Tab
    // is pressed on whatever holds the focus by then). Only the user's own actions are trusted
    // events, and the events an Insertion sends are none of these
    let movedOn = movedOnAlready;
    const inField = (event: Event): boolean => event.composedPath().includes(target);
    const onUserAction = (event: Event): void => {
      // Shift, Control and the like held on their own change neither the focus nor the text
      if (event instanceof KeyboardEvent && MODIFIER_KEYS.has(event.key)) {
        return;
      }
      if (event.isTrusted && (event.type === 'pointerdown' || event.type === 'keydown' || inField(event))) {
        movedOn = true;
      }
    };
    const USER_ACTIONS = ['keydown', 'paste', 'drop', 'compositionstart', 'pointerdown'] as const;
    for (const type of USER_ACTIONS) {
      document.addEventListener(type, onUserAction, true);
    }
    const stopListening = (): void => {
      for (const type of USER_ACTIONS) {
        document.removeEventListener(type, onUserAction, true);
      }
      this.insertionListeners.delete(stopListening);
    };
    this.insertionListeners.add(stopListening);
    let inserted = false;
    this.writing++;
    try {
      // A Prompt inserted as saved arrives Verbatim; filling its Variables in is the user's own change
      const content = values === null ? prompt.content : fillVariables(prompt.content, values);
      if (previous !== null) {
        // The field takes the Prompt where its caret was when the selector opened
        selectInsertionPoint(target, point);
        inserted = await this.callbacks.insert(prompt, content, target, asRead);
      }
    } catch (err) {
      logError('Failed to insert the chosen prompt', err instanceof Error ? err : new Error(String(err)), { promptId: prompt.id });
    } finally {
      this.writing--;
      stopListening();
    }
    // The controller was removed meanwhile (the site was disabled, the page navigated): nothing
    // of it comes back, not even the focus
    if (destructions !== this.destructions) {
      return;
    }
    // The selector was opened again while the Platform took the text, or is loading to open: the
    // user has moved on, so neither the focus nor a confirmation with Undo comes after them
    if (this.session || this.loading !== null) {
      return;
    }
    // The user has already gone on: the focus and the caret are theirs, and Undo is stale. A
    // field that is gone meanwhile is another matter: the Prompt went nowhere, and that is said
    if (inserted && movedOn && target.isConnected) {
      return;
    }
    if (target.isConnected) {
      if (inserted) {
        // The Platform left the caret right after the Prompt. A field it left without a caret
        // takes it after its last character
        if (insertionPointOf(target) === null) {
          focusAtEnd(target);
        } else {
          target.focus({ preventScroll: true });
        }
      } else if (!movedOn) {
        // A failure is still said to a user who has gone on, but the focus stays where they put it
        this.focusField(session);
      }
    }
    // A field that is gone holds no Prompt, whatever the Platform's strategy reported
    const there = target.isConnected;
    this.showFeedback({
      kind: inserted && there ? 'inserted' : 'failed',
      title: prompt.title,
      target: there ? target : null,
      field: there ? boxOf(target) : lastField,
      previous: previous ?? ''
    });
  }

  /** Shows the confirmation of an Insertion; an earlier one still on screen goes at once. */
  private showFeedback(shown: Pick<Feedback, 'kind' | 'title' | 'target' | 'field' | 'previous'>): void {
    this.clearFeedback();
    if (!this.root || !this.host?.isConnected || (shown.field.width === 0 && shown.field.height === 0)) {
      return;
    }
    const feedback: Feedback = {
      ...shown,
      id: ++this.feedbacks,
      sweep: shown.kind === 'inserted' && !prefersReducedMotion(),
      leaving: false,
      held: false,
      stayTimer: null,
      leaveTimer: null,
      teardown: () => { /* set below */ }
    };
    feedback.teardown = this.listenFeedback(feedback);
    this.feedback = feedback;
    this.stayFeedback(feedback);
    this.render();
  }

  /**
   * Listeners that live as long as the confirmation: it leaves when the user types in the input
   * field or sends the message, and when the field is gone; it follows the field when the page
   * scrolls or resizes. Returns their removal.
   */
  private listenFeedback(feedback: Feedback): () => void {
    const target = feedback.target;
    const inField = (event: Event): boolean => target !== null && event.composedPath().includes(target);
    const leave = (): void => { this.dismissFeedback(feedback); };

    const onInput = (event: Event): void => {
      if (inField(event)) {
        leave();
      }
    };
    // Enter sends the message on the Platforms; a click on their send button empties the field,
    // which the watch below sees
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Enter' && !event.isComposing && inField(event)) {
        leave();
        return;
      }
      // Undo is last in the page's tab order (the shadow host is at the end of body), too far to
      // reach in time on a real page: Tab in the input field goes straight to it, and Shift+Tab
      // on it comes back to the field. Neither key reaches the page
      const undo = this.host?.shadowRoot?.querySelector<HTMLElement>('.mpm-inserted-undo');
      if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || !undo || !target?.isConnected) {
        return;
      }
      const goesTo = event.shiftKey
        ? (event.composedPath().includes(undo) ? target : null)
        : (inField(event) ? undo : null);
      if (goesTo) {
        event.preventDefault();
        event.stopImmediatePropagation();
        goesTo.focus({ preventScroll: true });
      }
    };

    let frame: number | null = null;
    const onMove = (): void => {
      frame ??= window.requestAnimationFrame(() => {
        frame = null;
        this.render();
      });
    };

    // What the field holds now, read before the user can do anything: a field that changes
    // without a key (the send button empties it) is seen from the first tick on. An editor may lay
    // the inserted text out again right after the Insertion (paragraphs for line breaks), so only
    // the characters other than spaces and line breaks are compared; one that has not shown the
    // text yet gives its baseline at the first tick where it has
    // A field that takes no Prompt by its kind is not read, nor one the page has made a password of
    // since the Insertion. An editor that took the Prompt is, though the page locks it: it may as the
    // message is sent
    const characters = (): string | null => {
      const readable = target !== null
        && (takesPromptByKind(target) || (feedback.kind !== 'failed' && !(target instanceof HTMLInputElement)));
      return readable ? readInputText(target).replace(/\s+/g, '') : null;
    };
    let baseline: string | null = characters() || null;
    const watch = window.setInterval(() => {
      if (!target) {
        return;
      }
      if (!target.isConnected) {
        leave();
        return;
      }
      const now = characters();
      if (now === null) {
        return;
      }
      if (baseline === null) {
        baseline = now || null;
      } else if (now !== baseline) {
        leave();
      }
    }, 250);

    document.addEventListener('input', onInput, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);

    return () => {
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
      window.clearInterval(watch);
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
      }
    };
  }

  /** Starts the time the confirmation stays; it does not run while the pill is hovered or focused. */
  private stayFeedback(feedback: Feedback): void {
    if (feedback.stayTimer !== null) {
      window.clearTimeout(feedback.stayTimer);
      feedback.stayTimer = null;
    }
    if (!feedback.held && !feedback.leaving) {
      feedback.stayTimer = window.setTimeout(() => { this.dismissFeedback(feedback); }, DURATION.insertedStay);
    }
  }

  private holdFeedback(feedback: Feedback, held: boolean): void {
    if (this.feedback !== feedback) {
      return;
    }
    feedback.held = held;
    this.stayFeedback(feedback);
  }

  /** The confirmation fades out, then is removed. */
  private dismissFeedback(feedback: Feedback): void {
    if (this.feedback !== feedback || feedback.leaving) {
      return;
    }
    feedback.leaving = true;
    feedback.teardown();
    this.stayFeedback(feedback);
    feedback.leaveTimer = window.setTimeout(() => { this.clearFeedback(); }, prefersReducedMotion() ? 0 : DURATION.close);
    this.render();
  }

  /** Removes the confirmation at once. */
  private clearFeedback(): void {
    const feedback = this.feedback;
    if (!feedback) {
      return;
    }
    this.feedback = null;
    feedback.teardown();
    for (const timer of [feedback.stayTimer, feedback.leaveTimer]) {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    }
    this.render();
  }

  /**
   * Undo: the input field takes back the plain text it held before the Insertion, with the focus
   * and the caret at its end. The use of the Prompt stays counted. When the Platform refuses, the
   * pill says so. Never throws.
   */
  private async undo(feedback: Feedback): Promise<void> {
    const target = feedback.target;
    if (this.feedback !== feedback || feedback.leaving || feedback.kind !== 'inserted' || !target?.isConnected) {
      return;
    }
    this.clearFeedback();
    const destructions = this.destructions;
    let restored = false;
    this.writing++;
    try {
      restored = await this.callbacks.restore(feedback.previous, target);
    } catch (err) {
      logError('Failed to undo the insertion', err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.writing--;
    }
    // Destroyed meanwhile, as in insert(): not even the focus comes back
    if (destructions !== this.destructions || !target.isConnected) {
      return;
    }
    focusAtEnd(target);
    // The inserted text is still there: the user is told, or Undo would seem to have worked
    if (!restored && !this.session) {
      this.showFeedback({ kind: 'undoFailed', title: feedback.title, target, field: boxOf(target), previous: feedback.previous });
    }
  }
}
