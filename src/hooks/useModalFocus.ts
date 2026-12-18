import { type RefObject, useEffect, useRef } from 'react';

import { ignoreHeldEscape } from '../utils/keyboard';

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export interface UseModalFocusOptions {
  /**
   * True while the dialog has the keyboard: false once it is closed, and false while a confirmation
   * is open above it (the dialog then stays in the document, `inert`, and pauses)
   */
  isOpen: boolean;
  /** Called on Escape */
  onClose: () => void;
  /**
   * The dialog panel, with tabIndex={-1}: Tab and Shift+Tab cycle through its enabled focusable
   * elements, and focus the panel itself when every one is disabled
   */
  containerRef: RefObject<HTMLElement | null>;
  /** The element focused when the dialog opens (the safe choice, e.g. Cancel) */
  initialFocusRef: RefObject<HTMLElement | null>;
}

/** A dialog open now, and its control that had the keyboard last */
interface OpenDialog {
  container: HTMLElement;
  initialFocusRef: RefObject<HTMLElement | null>;
  last: HTMLElement | null;
}

/** The dialogs open now, the one opened last on top; a paused one leaves until it resumes */
const openDialogs: OpenDialog[] = [];

/**
 * Gives the keyboard back to the dialog on top, from a control outside it that leaves: the
 * Notification's Undo, which shows above a Category sheet and the storage warning and is reached
 * there with the pointer (My-Prompt-Manager-zqfe). It goes to the dialog's control that had it last, else to the one the
 * dialog opens on, else to the dialog itself; already inside the dialog, it stays. False when no
 * dialog is open
 */
export function returnKeyboardToOpenDialog(): boolean {
  const top = openDialogs.at(-1);
  if (top === undefined) {return false;}
  const { container, initialFocusRef, last } = top;
  for (const candidate of [last, initialFocusRef.current, container]) {
    if (container.contains(document.activeElement)) {break;}
    if (candidate !== null && container.contains(candidate)) {
      candidate.focus();
    }
  }
  return true;
}

/**
 * Whether the keyboard is in a dialog open now: CategoryManager leaves it to the storage warning while it is
 * open, and gives "Add category" the keyboard as it closes when its way back has gone (My-Prompt-Manager-4qxy)
 */
export function keyboardInOpenDialog(): boolean {
  return openDialogs.some(({ container }) => container.contains(document.activeElement));
}

/**
 * The keyboard behavior of a modal dialog (role="dialog" aria-modal="true"): focus moves into it
 * on open, Tab and Shift+Tab wrap inside it, Escape calls onClose, and on close the focus returns
 * to the element that had it before the dialog opened. An Escape from inside the dialog goes no
 * further, whatever onClose does with it, nor do its repeats while it is held, so the Notification
 * keeps its Undo (My-Prompt-Manager-lvsq).
 * Beneath a confirmation (isOpen false while the panel stays in the document) the dialog pauses: it
 * gives nothing back and keeps its opener, and when it resumes it leaves the focus where the
 * confirmation put it, on the button that opened the confirmation. While open, it notes its control
 * that has the keyboard last, for returnKeyboardToOpenDialog.
 */
export function useModalFocus({ isOpen, onClose, containerRef, initialFocusRef }: UseModalFocusOptions): void {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // The element that had the focus when the dialog opened: kept through a pause, null once closed
  const openerRef = useRef<{ element: HTMLElement | null } | null>(null);

  useEffect(() => {
    if (!isOpen) {return;}

    const active = document.activeElement;
    if (openerRef.current === null) {
      openerRef.current = { element: active instanceof HTMLElement ? active : null };
    }
    // Resuming beneath a closed confirmation: the focus is already inside, where the confirmation left it
    if (!containerRef.current?.contains(active)) {
      initialFocusRef.current?.focus();
    }

    const container = containerRef.current;
    const dialog: OpenDialog | null = container === null ? null : { container, initialFocusRef, last: null };
    const noteFocus = (event: FocusEvent): void => {
      if (dialog !== null && event.target instanceof HTMLElement) {
        dialog.last = event.target;
      }
    };
    if (dialog !== null) {
      const focused = document.activeElement;
      dialog.last = focused instanceof HTMLElement && dialog.container.contains(focused) ? focused : null;
      dialog.container.addEventListener('focusin', noteFocus);
      openDialogs.push(dialog);
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        // One Escape, one layer: an Escape from inside the dialog is its own. It closes it, or does nothing
        // while the dialog waits (a busy Category sheet), and goes no further, as the editor's and the new
        // Category row's do: the Notification, which closes on an Escape that reaches the window
        // (ToastContainer), keeps its Undo (My-Prompt-Manager-lvsq). Held, its repeats reach nothing until it
        // is let go: from the control the dialog gives the keyboard back to, outside every dialog, they would
        // close the Notification, or ask "Discard changes?" again in the editor. One from outside it goes on:
        // Escape on the Notification's Undo closes the Notification, and the dialog with it (My-Prompt-Manager-3k82)
        if (event.target instanceof Node && containerRef.current?.contains(event.target) === true) {
          event.preventDefault();
          event.stopPropagation();
          ignoreHeldEscape();
        }
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !containerRef.current) {return;}

      const focusable = Array.from(containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter(element => !element.hasAttribute('disabled'));
      event.preventDefault();
      if (focusable.length === 0) {
        // Every control is disabled (an action in progress): hold the focus on the panel itself
        containerRef.current.focus();
        return;
      }

      const current = focusable.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      const next = current === -1
        ? (event.shiftKey ? focusable.length - 1 : 0)
        : (current + step + focusable.length) % focusable.length;
      focusable[next]?.focus();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (dialog !== null) {
        dialog.container.removeEventListener('focusin', noteFocus);
        const index = openDialogs.indexOf(dialog);
        if (index !== -1) {
          openDialogs.splice(index, 1);
        }
      }
      // Paused beneath a confirmation, which has the keyboard now: nothing to give back yet
      if (containerRef.current?.isConnected) {return;}
      const opener = openerRef.current?.element;
      openerRef.current = null;
      if (opener?.isConnected) {
        opener.focus();
      }
    };
  }, [isOpen, containerRef, initialFocusRef]);
}
