import type { FC } from 'react';
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useRef } from 'react';

import { useNarrowSidePanel } from '../hooks/useNarrowSidePanel';
import { NOTIFICATION_FORCED_COLORS } from '../theme/forcedColors';
import type { Toast } from '../types/hooks';
import { cn } from '../utils';
import { ignoreHeldEnter } from '../utils/keyboard';

import { NotificationLanding } from './NotificationSlot';

// Module-scope glyphs: the round under them carries the color
const CheckGlyph = (
  <svg viewBox="0 0 24 24" className="size-3 fill-none stroke-current" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

const AlertGlyph = (
  <svg viewBox="0 0 24 24" className="size-3 fill-none stroke-current" strokeWidth={3.2} strokeLinecap="round" aria-hidden="true">
    <path d="M12 5.5v8" />
    <path d="M12 18.5h.01" />
  </svg>
);

/**
 * The Notification whose pill is leaving the document with the keyboard in it, noted before React takes
 * the pill out, for the pill that shows it anew in the same commit to take the keyboard back. App moves a
 * Notification between a Section's room and the top of the screen as the side panel is resized across
 * 360px, or as the Section changes (My-Prompt-Manager-og9g): there, the keyboard on Undo fell to the
 * document. One App per document, so one move at a time
 */
let keyboardLeftWith: string | null = null;

interface ToastContainerProps {
  /** The one Notification on screen, or none */
  toast: Toast | null;
  onDismiss: (id: string) => void;
  /** The pointer or the focus came onto the Notification: its time stops */
  onPause?: (id: string) => void;
  /** Neither is on it any longer: its time runs on */
  onResume?: (id: string) => void;
  /**
   * Escape closed the Notification while the keyboard was in it, on its action: the keyboard leaves with
   * the pill, and the screen gives it a place in the same update (Undo, My-Prompt-Manager-3k82). Not
   * called when the landing of the slot the Notification is in took the keyboard (NotificationLanding).
   * Left out, nothing else moves it
   */
  onEscapeWithKeyboard?: () => void;
  /**
   * Opt-in, for a screen where a Notification must be read whole: the pill takes the width of its
   * text, up to the room it has, and a message longer than that wraps onto more lines instead of
   * being cut (the Welcome, My-Prompt-Manager-ojz.20). Left out, the pill is one line high
   */
  wrap?: boolean;
  /**
   * Opt-in, for a screen that makes room for the Notification in its own layout, under a header that
   * has no room for a floating pill clear of its controls (NotificationSlot: the Welcome,
   * My-Prompt-Manager-5lf; the Prompt editor, under its bar, My-Prompt-Manager-apyz; a Section whose
   * header holds a control in the pill's band or where the pill, laid out whole, grows past it,
   * My-Prompt-Manager-dmoc): the pill takes its
   * place in the flow of its parent, as wide as its text, centered in it and never wider, instead of
   * floating at the top of the screen, so it covers nothing of the screen. Left out, the pill floats at
   * the top of the screen
   */
  inFlow?: boolean;
  /**
   * Opt-in, for a screen with no close button (Error Loading Data): the floating pill stays centered,
   * with the room it has in the popup, in the side panel too, as it has nothing there to keep clear of.
   * Left out, a floating pill keeps clear of the side panel's close button
   */
  centered?: boolean;
}

/**
 * The Notification pill of the Atelier 1C design, at the top of the screen, one at a time: centered,
 * but in the side panel moved left by what keeps it off the close button. A new Notification has a new
 * key, so it mounts again and replays its entrance; it leaves at once.
 * `wrap` is an opt-in for one screen (the Welcome), `inFlow` for the screens that make room for the
 * Notification under their header (the Welcome, the Prompt editor, a Section), `centered` for one more (Error
 * Loading Data); without them nothing changes.
 * One Notification can ask to be read whole wherever it shows (`Toast.whole`, the exit of the Welcome
 * on the Library): the pill grows as with `wrap`, and the sub takes a line of its own, never cut.
 * Floating, every pill keeps clear of the side panel's close button, in its band: moved left by what
 * it must, and, unless it is read whole, its room ending short of the button (`toast-clear-close` and
 * `toast-room-clear-close`, in src/sidepanel.css, My-Prompt-Manager-h1dh and My-Prompt-Manager-dclj).
 * In a side panel under 360px, where that room is too narrow for one line, every Notification is laid
 * out as one read whole, its room kept, a word longer than the room broken where it must, so nothing is
 * cut (My-Prompt-Manager-2dqm; docs/DESIGN_GUIDELINES.md, Notification).
 * In a slot that names a landing (`NotificationLanding`, the Welcome's primary button), a Notification
 * that leaves with the keyboard on its action, pressed or closed by Escape, gives the keyboard to that
 * landing before its pill leaves, so the keyboard is never on the document (My-Prompt-Manager-o9ro).
 * One can ask its action to take the keyboard as it shows (`Toast.focusAction`, the Welcome's Try
 * again refused again): it does when the keyboard is on no element, or still on the landing the pressed
 * action gave it to. A Notification App shows anew elsewhere while the keyboard is on its action (a side
 * panel resized across 360px, or a Section change, moves it between a Section's room and the top of the
 * screen) takes the keyboard back on its new pill's action, in the same commit, when it is on no element,
 * and its time stays held while the keyboard stays there (My-Prompt-Manager-og9g); otherwise no
 * Notification ever moves the keyboard. Escape closing one with the keyboard on its action says so
 * (`onEscapeWithKeyboard`), for the screen to give it a place.
 */
const ToastContainer: FC<ToastContainerProps> = ({ toast, onDismiss, onPause, onResume, onEscapeWithKeyboard, wrap = false, inFlow = false, centered = false }) => {
  const pillRef = useRef<HTMLDivElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const toastId = toast?.id;
  const focusAction = toast?.focusAction === true;
  // Under 360px, which only a side panel is, the room a floating pill keeps from the close button leaves
  // its text 170px, 124px beside Undo: a one-line pill would cut a long message and most of its sub there
  // (My-Prompt-Manager-2dqm). Every Notification is then laid out as one read whole: floating, in that same
  // room; in a Section's room or the editor's, under the header, as wide as the screen less 16px a side.
  // Read as it renders, and again whenever the side panel is resized across 360px
  const narrow = useNarrowSidePanel();
  const landing = useContext(NotificationLanding);
  // The landing a Notification gave the keyboard to as it left, for as long as the landing keeps it: the
  // next Notification's focusAction takes it back from there, not from a control the user moved it to
  const handedTo = useRef<HTMLElement | null>(null);

  // The keyboard follows the Notification to its new place (My-Prompt-Manager-og9g). The pill that has it
  // says so as it leaves, React running this cleanup before it takes the pill out of the document; the pill
  // that shows the same Notification anew, in the same commit, takes it back on its action when it is on no
  // element, before the paint: the keyboard is never on the document, and Undo keeps it. A pill already out
  // of the document (replaced by the next Notification, or gone) hands nothing on. The time is left to the
  // hold below, which follows the keyboard wherever it goes next
  useLayoutEffect(() => {
    const pill = pillRef.current;
    if (!pill || toastId === undefined) {return;}
    if (keyboardLeftWith === toastId) {
      keyboardLeftWith = null;
      const active = document.activeElement;
      if (active === null || active === document.body) {
        actionRef.current?.focus();
      }
    }
    return () => {
      if (pill.isConnected && pill.contains(document.activeElement)) {
        keyboardLeftWith = toastId;
      }
    };
  }, [toastId]);

  // The keyboard still on the pill as it leaves goes to the slot's landing, before the pill leaves: in
  // the handler of the press or of the Escape that takes it away, ahead of the commit that removes it
  const handOn = useCallback((): boolean => {
    const target = landing?.current;
    if (!target || pillRef.current?.contains(document.activeElement) !== true) {return false;}
    target.focus();
    if (document.activeElement !== target) {return false;}
    handedTo.current = target;
    target.addEventListener('blur', () => {
      if (handedTo.current === target) {
        handedTo.current = null;
      }
    }, { once: true });
    return true;
  }, [landing]);

  // Once, as each Notification shows (a Try again refused twice in a row shows two that ask it): its
  // action takes the keyboard, unless the user has put it on an element: on no element, or still on the
  // landing the last one gave it to, it takes it. In the commit that shows it, as Escape is heard from
  // there (below): moved by a passive effect, it went to the action after an Escape pressed in between
  // had closed the Notification, as React runs that effect before it takes the pill away, and left with
  // it onto the document (My-Prompt-Manager-qu0d)
  useLayoutEffect(() => {
    if (toastId === undefined || !focusAction) {return;}
    const active = document.activeElement;
    if (active === null || active === document.body || active === handedTo.current) {
      actionRef.current?.focus();
    }
  }, [toastId, focusAction]);

  // Hovered or focused, the Notification keeps its time, so its action (Undo) can be reached and
  // read; it runs on once neither is true. Each Notification starts unheld, unless the keyboard is in
  // it already: its action took it as it showed (focusAction, above), or took it back from the pill the
  // Notification left (above), before these listeners were put on, so the hold starts from where the
  // keyboard is, whatever order the effects run in. Moved with the keyboard, a Notification gives its time
  // back as its old pill leaves and its new pill holds it again here: in the same task after a resize or
  // Cmd/Ctrl+K, sync updates whose passive effects React runs at once; a task later as Error Loading Data
  // takes the screen (2.4-2.5 ms, no frame between). The keyboard gone from the new pill before its
  // listeners were put on (the Library's search after Cmd/Ctrl+K, in a passive effect that runs first),
  // nothing holds it, and it runs on (review og9g r1).
  // Listened to on the element, as hovering or focusing the status region is no interaction with it.
  useEffect(() => {
    const pill = pillRef.current;
    if (!pill || toastId === undefined) {return;}
    let hovered = false;
    let focused = pill.contains(document.activeElement);
    if (focused) {
      onPause?.(toastId);
    }
    const update = (change: () => void) => {
      const wasHeld = hovered || focused;
      change();
      const isHeld = hovered || focused;
      if (isHeld && !wasHeld) {
        onPause?.(toastId);
      } else if (wasHeld && !isHeld) {
        onResume?.(toastId);
      }
    };
    const handleEnter = () => { update(() => { hovered = true; }); };
    const handleLeave = () => { update(() => { hovered = false; }); };
    const handleFocusIn = () => { update(() => { focused = true; }); };
    const handleFocusOut = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node && pill.contains(event.relatedTarget))) {
        update(() => { focused = false; });
      }
    };
    pill.addEventListener('mouseenter', handleEnter);
    pill.addEventListener('mouseleave', handleLeave);
    pill.addEventListener('focusin', handleFocusIn);
    pill.addEventListener('focusout', handleFocusOut);
    return () => {
      pill.removeEventListener('mouseenter', handleEnter);
      pill.removeEventListener('mouseleave', handleLeave);
      pill.removeEventListener('focusin', handleFocusIn);
      pill.removeEventListener('focusout', handleFocusOut);
      // Taken out of the document while held, the pill gives its time back here, once: it fires no leave,
      // and the focusout Chrome fires as it removes the action with the keyboard, if any, gave it back
      // already. A Notification still on screen shows anew elsewhere (into the editor's room as it opens,
      // back to the top as it closes, between a Section's room and the top of the screen), and its new pill
      // holds it again if the keyboard is on it, or once the pointer enters it. Gone or replaced, it is no
      // longer the one shown, and this changes nothing; nor does a keyboard it noted as leaving with it
      // that no pill took back. A pill still in the document (StrictMode's second run of the effects)
      // holds on
      if (!pill.isConnected) {
        if (keyboardLeftWith === toastId) {
          keyboardLeftWith = null;
        }
        if (hovered || focused) {
          onResume?.(toastId);
        }
      }
    };
  }, [toastId, onPause, onResume]);

  // Escape closes the Notification from the commit that shows it. A commit React makes off the Sync lane
  // (an add refused, a read landing) runs its passive effects in a later task, after the browser has had
  // its turn: a listener put on there missed an Escape pressed in between (My-Prompt-Manager-qu0d)
  useLayoutEffect(() => {
    if (!toast) {return;}
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {return;}
      // Read before the pill goes: the keyboard on its action leaves with it, unless the slot's landing
      // takes it first; the screen is asked for a place only when none did. The one landing named, the
      // Welcome's primary button, is on a screen that hears no Escape: the repeats of one held reach nothing
      const hadKeyboard = pillRef.current?.contains(document.activeElement) === true;
      const handed = hadKeyboard && handOn();
      onDismiss(toast.id);
      if (hadKeyboard && !handed) {
        onEscapeWithKeyboard?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [toast, onDismiss, onEscapeWithKeyboard, handOn]);

  if (!toast) {return null;}

  // A failure is announced at once; a confirmation waits for the screen reader to be idle
  const isFailure = toast.type === 'error' || toast.type === 'warning';
  // A Notification to read whole (the exit of the Welcome, My-Prompt-Manager-ojz.19) grows as `wrap`
  // makes it, on whichever screen it shows, its sub on a line of its own under the message
  const readWhole = toast.whole === true;
  // Under 360px every Notification is laid out so, as one line would cut it (My-Prompt-Manager-2dqm)
  const whole = readWhole || narrow;
  const grows = wrap || whole;
  // Floating over a screen with the side panel's close button, which is in its band
  const clearsClose = !inFlow && !centered;

  return (
    <div
      key={toast.id}
      ref={pillRef}
      role={isFailure ? 'alert' : 'status'}
      aria-live={isFailure ? 'assertive' : 'polite'}
      aria-atomic="true"
      data-testid="toast"
      data-type={toast.type}
      className={cn(
        'animate-toast-in left-1/2 [transform:translateX(-50%)] z-50 flex items-center gap-[9px] pl-3.5 pr-1.5',
        'bg-inverse text-on-inverse-strong shadow-toast leading-[1.4] antialiased',
        // In forced colors, which force its fill to Canvas and drop its shadow, a 1px edge in CanvasText
        // inside its box, so its text does not lie bare over the text under it (My-Prompt-Manager-3l5a)
        NOTIFICATION_FORCED_COLORS,
        // In the flow, it is as wide as its text, as a floating pill is, and centered in its parent as
        // toast-in centers it on the screen: half its room to the right, then half its own width back
        inFlow ? 'relative w-max max-w-full' : 'fixed top-3 max-w-[calc(100%-32px)]',
        // Wrapped, the pill grows a line at a time: 40px for one line, as the default one, rounded the same
        grows ? 'w-max min-h-10 py-1.5 rounded-[20px]' : 'h-10 rounded-full',
        // Floating, it is in the band of the side panel's close button: there it moves left by what it
        // must, and the room of a pill whose text gives way ends short of the button, so even as wide as
        // that room it covers none of it. The one asked to be read whole keeps the width of its two lines
        // (src/sidepanel.css); one laid out whole by the width keeps the room, its lines wrapping there
        clearsClose && 'toast-clear-close',
        clearsClose && !readWhole && 'toast-room-clear-close',
        // Laid out whole by the width, as wide as its lines rounded up to whole pixels, so it stands on them
        // (src/sidepanel.css). The one read whole by choice is not: wider than its room, it stands at 16px
        narrow && !readWhole && 'toast-whole-pixels'
      )}
    >
      <span
        data-testid="toast-mark"
        className={`animate-toast-mark grid place-items-center size-5 flex-none rounded-full text-on-inverse-mark ${isFailure ? 'bg-inverse-alert' : 'bg-inverse-mark'}`}
      >
        {isFailure ? AlertGlyph : CheckGlyph}
      </span>
      {/* The text is the one part that gives way, so the round, the gaps and the action keep their room.
          Inside it, the message never gives way to the sub: only a message longer than the room left is
          cut, or, wrapped, goes on to the next line. Read whole, the sub is the second line, never cut.
          Wrapped, a word longer than the room (a Prompt title or a Category name with no space) breaks
          where it must: unbroken, it would size its line past the pill, over the side panel's close
          button (wrap-anywhere, My-Prompt-Manager-2dqm) */}
      <span data-testid="toast-text" className={cn('flex min-w-0', whole ? 'flex-col items-start' : 'items-center gap-[9px]')}>
        <span data-testid="toast-message" className={cn('text-[13px] font-semibold', grows ? 'min-w-0 wrap-anywhere' : 'shrink-0 max-w-full truncate')}>
          {toast.message}
        </span>
        {toast.sub && (
          <span data-testid="toast-sub" className={cn('min-w-0 text-[12.5px] text-on-inverse', whole ? 'wrap-anywhere' : 'truncate')}>
            {toast.sub}
          </span>
        )}
      </span>
      {/* Pressed, the action leaves with its Notification, the keyboard with it. Undo's gets a place
          from App in the commit that removes it (My-Prompt-Manager-zqfe), and so it does when Escape
          closes the Notification (My-Prompt-Manager-3k82). The Welcome's Try again gives it to the
          primary button before it leaves, pressed or closed by Escape (the slot's landing,
          My-Prompt-Manager-o9ro): the first card's Copy takes it from there when the add works, the
          next Notification's Try again (focusAction) when it is refused again. An action whose press
          moved the keyboard itself (Undo, back into an open dialog) keeps that place */}
      {toast.action ? (
        <button
          ref={actionRef}
          type="button"
          onClick={() => {
            toast.action?.onClick();
            onDismiss(toast.id);
            // From the landing on, the repeats of an Enter held on the action press nothing: neither the
            // landing (the Welcome's primary button, which would add again once a refusal shows) nor the
            // next Notification's action once it takes the keyboard back
            if (handOn()) {
              ignoreHeldEnter();
            }
          }}
          // Its ring is a box-shadow, which forced colors drop: there, a 2px outline in Highlight. The outline
          // is cleared on :focus-visible only: focused without the keyboard, it keeps its edge (src/popup.css)
          className="flex-none h-7 px-[11px] rounded-full bg-inverse-action text-on-inverse-strong text-[12.5px] font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current forced-colors:focus-visible:outline-solid forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-[Highlight]"
        >
          {toast.action.label}
        </button>
      ) : (
        <span aria-hidden="true" className="w-2 flex-none" />
      )}
    </div>
  );
};

export default memo(ToastContainer);
