import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { type ReactNode, type RefObject, StrictMode, useEffect, useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Toast } from '../../types/hooks';
import NotificationSlot from '../NotificationSlot';
import ToastContainer from '../ToastContainer';

interface LandingScreenProps {
  toast: Toast | null;
  onDismiss: (id: string) => void;
  /** Whether the slot names the primary button its landing */
  landing?: boolean;
  landingDisabled?: boolean;
  onEscapeWithKeyboard?: () => void;
}

/** The Welcome's arrangement: the Notification in a slot that names a landing, the primary button, beside it */
const LandingScreen = ({ toast, onDismiss, landing = true, landingDisabled = false, onEscapeWithKeyboard }: LandingScreenProps) => {
  const primaryRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <NotificationSlot testId="slot" landing={landing ? primaryRef : undefined}>
        <ToastContainer toast={toast} onDismiss={onDismiss} onEscapeWithKeyboard={onEscapeWithKeyboard} wrap inFlow />
      </NotificationSlot>
      <button type="button">Back</button>
      <button type="button" ref={primaryRef} disabled={landingDisabled}>Add 9 prompts</button>
    </>
  );
};

interface MovingProps {
  toast: Toast | null;
  inRoom: boolean;
  onDismiss: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
}

/** App's arrangement under a Section: the Notification in the room under its header, or floating at the end (My-Prompt-Manager-og9g) */
const Moving = ({ toast, inRoom, onDismiss, onPause, onResume }: MovingProps) => (
  <>
    {inRoom && (
      <NotificationSlot testId="room">
        <ToastContainer toast={toast} onDismiss={onDismiss} onPause={onPause} onResume={onResume} inFlow />
      </NotificationSlot>
    )}
    <button type="button">Edit category Research</button>
    {!inRoom && <ToastContainer toast={toast} onDismiss={onDismiss} onPause={onPause} onResume={onResume} />}
  </>
);

/** A Section whose own passive effect gives its search the keyboard as it arrives, as LibraryView's focusSearch after Cmd/Ctrl+K */
const SearchSection = ({ searchRef, searchOnArrival, children }: { searchRef: RefObject<HTMLInputElement | null>; searchOnArrival: boolean; children?: ReactNode }) => {
  useEffect(() => {
    if (searchOnArrival) { searchRef.current?.focus(); }
  }, [searchOnArrival, searchRef]);
  return (<div>{children}<input ref={searchRef} aria-label="Search" /></div>);
};

interface SectionChangeProps extends Omit<MovingProps, 'toast'> {
  toast: Toast;
  /** What gives the search the keyboard in the commit that moves the Notification, if anything */
  searchTakes: 'passive' | 'layout' | null;
}

/**
 * App at Cmd/Ctrl+K from Analytics' room, side panel 360px wide or more (review og9g r1): the Section
 * changes to the Library, which makes no room, so the Notification moves from the room inside the Section
 * to the floating pill after it, and the search takes the keyboard, either in a passive effect of the
 * Section, which runs before the floating pill's (tree order), or in a layout effect of the screen's root,
 * which runs after every layout effect inside it, the new pill's among them
 */
const SectionChange = ({ toast, inRoom, searchTakes, onDismiss, onPause, onResume }: SectionChangeProps) => {
  const searchRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (searchTakes === 'layout') { searchRef.current?.focus(); }
  }, [searchTakes]);
  return (
    <>
      <SearchSection searchRef={searchRef} searchOnArrival={searchTakes === 'passive'}>
        {inRoom && (
          <NotificationSlot testId="room">
            <ToastContainer toast={toast} onDismiss={onDismiss} onPause={onPause} onResume={onResume} inFlow />
          </NotificationSlot>
        )}
      </SearchSection>
      {!inRoom && <ToastContainer toast={toast} onDismiss={onDismiss} onPause={onPause} onResume={onResume} />}
    </>
  );
};

/** The Notification's time as useToast keeps it: held by onPause, running again from onResume */
const timeOf = (): { onPause: (id: string) => void; onResume: (id: string) => void; held: () => boolean } => {
  let held = false;
  return {
    onPause: vi.fn(() => { held = true; }),
    onResume: vi.fn(() => { held = false; }),
    held: () => held
  };
};

/** Where the keyboard is at each commit, read by a layout effect of the screen's root, which runs after every layout effect inside it */
const keyboardAtCommit: (Element | null)[] = [];
const Watch = ({ children }: { children: ReactNode }) => {
  useLayoutEffect(() => { keyboardAtCommit.push(document.activeElement); });
  return children;
};

describe('ToastContainer', () => {
  const onDismiss = vi.fn();

  beforeEach(() => {
    onDismiss.mockClear();
  });

  const createToast = (overrides?: Partial<Toast>): Toast => ({
    id: 'toast-1',
    message: 'Prompt saved',
    type: 'success',
    duration: 2700,
    ...overrides
  });

  it('renders nothing without a Notification', () => {
    const { container } = render(<ToastContainer toast={null} onDismiss={onDismiss} />);
    expect(container.firstChild).toBeNull();
  });

  it('is a pill at the top center, entering with the Atelier 1C animation', () => {
    render(<ToastContainer toast={createToast()} onDismiss={onDismiss} />);

    const pill = screen.getByTestId('toast');
    expect(pill).toHaveClass('fixed', 'top-3', 'left-1/2', 'animate-toast-in', 'h-10', 'rounded-full', 'bg-inverse', 'shadow-toast');
    expect(pill.className).not.toMatch(/bottom-|right-4/);
    expect(screen.getByTestId('toast-mark')).toHaveClass('animate-toast-mark');
  });

  it.each([
    ['success', 'status', 'polite', 'bg-inverse-mark'],
    ['info', 'status', 'polite', 'bg-inverse-mark'],
    ['error', 'alert', 'assertive', 'bg-inverse-alert'],
    ['warning', 'alert', 'assertive', 'bg-inverse-alert']
  ] as const)('a %s Notification is a %s with its round in %s', (type, role, live, round) => {
    render(<ToastContainer toast={createToast({ type })} onDismiss={onDismiss} />);

    const pill = screen.getByRole(role);
    expect(pill).toHaveAttribute('aria-live', live);
    expect(pill).toHaveAttribute('aria-atomic', 'true');
    expect(screen.getByTestId('toast-mark')).toHaveClass(round);
  });

  it('shows the message and its sub, and cuts only the sub', () => {
    render(<ToastContainer toast={createToast({ sub: 'Weekly status update' })} onDismiss={onDismiss} />);

    expect(screen.getByText('Prompt saved')).toHaveClass('font-semibold', 'shrink-0', 'max-w-full');
    const sub = screen.getByText('Weekly status update');
    expect(sub).toHaveClass('truncate', 'text-on-inverse');
  });

  it('has no close button and no progress bar', () => {
    render(<ToastContainer toast={createToast()} onDismiss={onDismiss} />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByTestId('toast').querySelector('[style*="shrink-width"]')).toBeNull();
  });

  it('closes on Escape', () => {
    render(<ToastContainer toast={createToast()} onDismiss={onDismiss} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledWith('toast-1');
  });

  // My-Prompt-Manager-3k82: the keyboard on Undo leaves with the pill, and the screen gives it a place
  it('closing on Escape with the keyboard on its action, says so; with the keyboard elsewhere, says nothing', () => {
    const onEscapeWithKeyboard = vi.fn();
    const toast = createToast({ action: { label: 'Undo', onClick: vi.fn() } });
    const { rerender } = render(<ToastContainer toast={toast} onDismiss={onDismiss} onEscapeWithKeyboard={onEscapeWithKeyboard} />);
    const outside = document.createElement('button');
    document.body.append(outside);
    try {
      act(() => { outside.focus(); });
      fireEvent.keyDown(window, { key: 'Escape' });

      expect(onDismiss).toHaveBeenCalledWith('toast-1');
      expect(onEscapeWithKeyboard).not.toHaveBeenCalled();

      rerender(<ToastContainer toast={{ ...toast, id: 'toast-2' }} onDismiss={onDismiss} onEscapeWithKeyboard={onEscapeWithKeyboard} />);
      act(() => { screen.getByRole('button', { name: 'Undo' }).focus(); });
      fireEvent.keyDown(window, { key: 'Escape' });

      expect(onDismiss).toHaveBeenLastCalledWith('toast-2');
      expect(onEscapeWithKeyboard).toHaveBeenCalledTimes(1);
    } finally {
      outside.remove();
    }
  });

  it('ignores other keys, and Escape once the Notification is gone', () => {
    const { rerender } = render(<ToastContainer toast={createToast()} onDismiss={onDismiss} />);
    fireEvent.keyDown(window, { key: 'Enter' });

    rerender(<ToastContainer toast={null} onDismiss={onDismiss} />);
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('runs its action, then leaves', () => {
    const onClick = vi.fn();
    render(<ToastContainer toast={createToast({ sub: 'Marketing', action: { label: 'Undo', onClick } })} onDismiss={onDismiss} />);

    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toHaveClass('bg-inverse-action', 'rounded-full', 'h-7');
    fireEvent.click(undo);

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith('toast-1');
  });

  it('holds its time while it is hovered or has the focus, so its action can be reached', () => {
    const onPause = vi.fn();
    const onResume = vi.fn();
    render(
      <ToastContainer
        toast={createToast({ sub: 'Marketing', action: { label: 'Undo', onClick: vi.fn() } })}
        onDismiss={onDismiss}
        onPause={onPause}
        onResume={onResume}
      />
    );
    const pill = screen.getByTestId('toast');
    const undo = screen.getByRole('button', { name: 'Undo' });

    fireEvent.mouseEnter(pill);
    expect(onPause).toHaveBeenCalledWith('toast-1');
    undo.focus();
    fireEvent.mouseLeave(pill);
    // Still focused: the time stays held
    expect(onResume).not.toHaveBeenCalled();

    undo.blur();
    expect(onResume).toHaveBeenCalledWith('toast-1');
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  // My-Prompt-Manager-apyz: the Notification on screen moves into the editor's room as it opens and back
  // to the top as it closes, a new pill each time. One taken away under the pointer or with the focus
  // fires no leave nor focusout: its time would stay held, the Notification on screen for good
  it('taken out of the document while held, gives its time back; gone or held by nothing, says nothing', () => {
    const onPause = vi.fn();
    const onResume = vi.fn();
    const toast = createToast({ sub: 'Marketing', action: { label: 'Undo', onClick: vi.fn() } });
    const { unmount } = render(<ToastContainer toast={toast} onDismiss={onDismiss} onPause={onPause} onResume={onResume} />);

    fireEvent.mouseEnter(screen.getByTestId('toast'));
    expect(onPause.mock.calls).toEqual([['toast-1']]);
    // The editor opens: App shows the same Notification in its room, a pill of its own
    unmount();
    expect(onResume.mock.calls).toEqual([['toast-1']]);

    // Shown anew, focused, then hidden with its action (Undo pressed): taken out while held too, and the
    // hook ignores the time given back by a Notification no longer shown
    onPause.mockClear();
    onResume.mockClear();
    const { rerender } = render(<ToastContainer toast={toast} onDismiss={onDismiss} onPause={onPause} onResume={onResume} inFlow />);
    act(() => { screen.getByRole('button', { name: 'Undo' }).focus(); });
    expect(onPause.mock.calls).toEqual([['toast-1']]);
    rerender(<ToastContainer toast={null} onDismiss={onDismiss} onPause={onPause} onResume={onResume} inFlow />);
    expect(onResume.mock.calls).toEqual([['toast-1']]);

    // Held by nothing, it says nothing as it goes
    onResume.mockClear();
    rerender(<ToastContainer toast={createToast({ id: 'toast-2' })} onDismiss={onDismiss} onPause={onPause} onResume={onResume} inFlow />);
    rerender(<ToastContainer toast={null} onDismiss={onDismiss} onPause={onPause} onResume={onResume} inFlow />);
    expect(onResume).not.toHaveBeenCalled();
  });

  it('mounts a new pill for a new Notification, so the entrance plays again', () => {
    const { rerender } = render(<ToastContainer toast={createToast()} onDismiss={onDismiss} />);
    const first = screen.getByTestId('toast');

    rerender(<ToastContainer toast={createToast({ id: 'toast-2', message: 'Prompt copied' })} onDismiss={onDismiss} />);

    expect(screen.getByTestId('toast')).not.toBe(first);
    expect(screen.getAllByTestId('toast')).toHaveLength(1);
  });

  // The Welcome's opt-ins (My-Prompt-Manager-ojz.20, 5lf): every other screen leaves them out and keeps the pill above
  describe('opt-ins for a Notification read whole in the flow of a screen', () => {
    const failure = createToast({ type: 'error', message: "Couldn't add the prompts", duration: 0, action: { label: 'Try again', onClick: vi.fn() } });

    it('left out, nothing changes: one line high, centered on the screen, a long message cut', () => {
      render(<ToastContainer toast={failure} onDismiss={onDismiss} />);

      const pill = screen.getByTestId('toast');
      expect(pill).toHaveClass('h-10', 'rounded-full', 'left-1/2', 'max-w-[calc(100%-32px)]');
      expect(pill).not.toHaveClass('w-max');
      expect(pill.getAttribute('style')).toBeNull();
      expect(screen.getByTestId('toast-message')).toHaveClass('shrink-0', 'max-w-full', 'truncate');
    });

    it('wrap: the pill takes the width of its text up to its room, and the message wraps onto more lines instead of being cut', () => {
      render(<ToastContainer toast={failure} onDismiss={onDismiss} wrap />);

      const pill = screen.getByTestId('toast');
      expect(pill).toHaveClass('w-max', 'min-h-10', 'py-1.5', 'rounded-[20px]');
      expect(pill).not.toHaveClass('h-10');
      const message = screen.getByTestId('toast-message');
      expect(message).toHaveTextContent("Couldn't add the prompts");
      expect(message).not.toHaveClass('truncate');
      expect(message).not.toHaveClass('shrink-0');
      expect(message).toHaveClass('min-w-0');
    });

    // My-Prompt-Manager-5lf: under the Welcome's header, it covers neither the brand nor the step's title
    it('inFlow: the pill takes its place in its parent, centered there and never wider, instead of floating at the top of the screen', () => {
      render(<ToastContainer toast={failure} onDismiss={onDismiss} wrap inFlow />);

      const pill = screen.getByTestId('toast');
      expect(pill).toHaveClass('relative', 'left-1/2', 'max-w-full', '[transform:translateX(-50%)]', 'animate-toast-in', 'w-max');
      expect(pill).not.toHaveClass('fixed');
      expect(pill).not.toHaveClass('top-3');
      expect(pill).not.toHaveClass('max-w-[calc(100%-32px)]');
      expect(pill.getAttribute('style')).toBeNull();
    });

    // My-Prompt-Manager-apyz: in the editor's room under its bar, which passes inFlow alone. Block-level in
    // the flow, the pill would fill its room; it is as wide as its text, one line high, its sub cut, as
    // a floating pill is from 360px
    it('inFlow without wrap: as wide as its text and never wider than its parent, one line high, its sub cut', () => {
      render(<ToastContainer toast={createToast({ message: 'Category created', sub: 'Customer research interviews' })} onDismiss={onDismiss} inFlow />);

      const pill = screen.getByTestId('toast');
      expect(pill).toHaveClass('relative', 'w-max', 'max-w-full', 'left-1/2', 'h-10', 'rounded-full');
      expect(pill).not.toHaveClass('fixed');
      expect(pill).not.toHaveClass('toast-clear-close');
      expect(pill).not.toHaveClass('toast-room-clear-close');
      expect(screen.getByTestId('toast-message')).toHaveClass('shrink-0', 'truncate');
      expect(screen.getByTestId('toast-sub')).toHaveClass('truncate');
    });

    // My-Prompt-Manager-ojz.19: the exit of the Welcome, shown on the Library, which passes neither opt-in
    it('a Notification read whole, on a screen with no opt-in: the pill grows, its sub a line of its own under the message, never cut', () => {
      const exit = createToast({ message: '9 prompts added', sub: 'Open your AI chat and type //', whole: true });
      render(<ToastContainer toast={exit} onDismiss={onDismiss} />);

      const pill = screen.getByTestId('toast');
      expect(pill).toHaveClass('w-max', 'min-h-10', 'py-1.5', 'rounded-[20px]', 'left-1/2', 'max-w-[calc(100%-32px)]');
      expect(pill).not.toHaveClass('h-10');
      expect(pill).toHaveAttribute('role', 'status');
      const text = screen.getByTestId('toast-text');
      expect(text).toHaveClass('flex-col', 'items-start');
      expect(text).not.toHaveClass('items-center');
      expect(screen.getByTestId('toast-message')).toHaveClass('min-w-0');
      expect(screen.getByTestId('toast-message')).not.toHaveClass('truncate');
      const sub = screen.getByTestId('toast-sub');
      expect(sub).toHaveTextContent('Open your AI chat and type //');
      expect(sub).not.toHaveClass('truncate');
      expect(sub).toHaveClass('min-w-0', 'text-on-inverse');
    });

    // My-Prompt-Manager-h1dh, then My-Prompt-Manager-dclj: in the side panel a floating pill came down
    // over the close button, the one read whole by its two lines, a one-line one as wide as its room by
    // its width. Every floating pill moves left by what keeps it off the button (toast-clear-close), and
    // every one whose text is cut where it runs out of room has a room that ends short of the button
    // (toast-room-clear-close), both in the side panel only (src/sidepanel.css; the layout itself is
    // proven in tests/e2e/sidepanel/notification-close-button.spec.ts and
    // tests/e2e/welcome/welcome-exit.spec.ts)
    it('every floating Notification keeps clear of the side panel\'s close button; only the one read whole keeps its width', () => {
      const exit = createToast({ id: 'exit', message: '9 prompts added', sub: 'Open your AI chat and type //', whole: true });
      const { rerender } = render(<ToastContainer toast={exit} onDismiss={onDismiss} />);
      const pill = () => screen.getByTestId('toast');
      // Read whole, never cut: it moves, and keeps the width of its two lines
      expect(pill()).toHaveClass('toast-clear-close', 'fixed', 'left-1/2', '[transform:translateX(-50%)]', 'max-w-[calc(100%-32px)]');
      expect(pill()).not.toHaveClass('toast-room-clear-close');

      // One line, its text cut where it runs out of room: it moves, and its room ends short of the button
      rerender(<ToastContainer toast={createToast({ id: 'saved', sub: 'Weekly status update' })} onDismiss={onDismiss} />);
      expect(pill()).toHaveClass('toast-clear-close', 'toast-room-clear-close', 'fixed', 'h-10', 'max-w-[calc(100%-32px)]');
      rerender(<ToastContainer toast={failure} onDismiss={onDismiss} />);
      expect(pill()).toHaveClass('toast-clear-close', 'toast-room-clear-close');
      // Wrapped and floating, its message goes on to the next line where the room ends
      rerender(<ToastContainer toast={failure} onDismiss={onDismiss} wrap />);
      expect(pill()).toHaveClass('toast-clear-close', 'toast-room-clear-close');

      // In the flow of a screen (the Welcome's), it covers nothing to keep clear of
      rerender(<ToastContainer toast={failure} onDismiss={onDismiss} wrap inFlow />);
      expect(pill()).not.toHaveClass('toast-clear-close');
      expect(pill()).not.toHaveClass('toast-room-clear-close');
      rerender(<ToastContainer toast={{ ...exit, id: 'exit-in-flow' }} onDismiss={onDismiss} wrap inFlow />);
      expect(pill()).not.toHaveClass('toast-clear-close');
      expect(pill()).not.toHaveClass('toast-room-clear-close');
    });

    // Code review of My-Prompt-Manager-dclj: Error Loading Data has no close button, so its Notification
    // has nothing to keep clear of: it stays centered, with the popup's room, in the side panel too
    it('centered (a screen with no close button): the floating pill keeps clear of nothing, one line or read whole', () => {
      const { rerender } = render(<ToastContainer toast={createToast({ id: 'deleted', sub: 'Work', action: { label: 'Undo', onClick: vi.fn() } })} onDismiss={onDismiss} centered />);
      const pill = () => screen.getByTestId('toast');
      expect(pill()).toHaveClass('fixed', 'top-3', 'left-1/2', '[transform:translateX(-50%)]', 'h-10', 'max-w-[calc(100%-32px)]');
      expect(pill()).not.toHaveClass('toast-clear-close');
      expect(pill()).not.toHaveClass('toast-room-clear-close');

      rerender(<ToastContainer toast={createToast({ id: 'exit', message: '9 prompts added', sub: 'Open your AI chat and type //', whole: true })} onDismiss={onDismiss} centered />);
      expect(pill()).toHaveClass('fixed', 'w-max', 'max-w-[calc(100%-32px)]');
      expect(pill()).not.toHaveClass('toast-clear-close');
      expect(pill()).not.toHaveClass('toast-room-clear-close');
    });

    it('the next Notification, not read whole, is one line again with its sub cut', () => {
      const { rerender } = render(<ToastContainer toast={createToast({ id: 'exit', sub: 'Open your AI chat and type //', whole: true })} onDismiss={onDismiss} />);
      rerender(<ToastContainer toast={createToast({ id: 'saved', sub: 'Weekly status update' })} onDismiss={onDismiss} />);

      expect(screen.getByTestId('toast')).toHaveClass('h-10', 'rounded-full');
      expect(screen.getByTestId('toast-text')).toHaveClass('items-center');
      expect(screen.getByTestId('toast-sub')).toHaveClass('truncate');
    });

    it('keeps a failure an alert, announced at once, its action a button that runs then leaves', () => {
      const onClick = vi.fn();
      render(<ToastContainer toast={{ ...failure, action: { label: 'Try again', onClick } }} onDismiss={onDismiss} wrap inFlow />);

      expect(screen.getByRole('alert')).toHaveAttribute('aria-live', 'assertive');
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(onClick).toHaveBeenCalledTimes(1);
      expect(onDismiss).toHaveBeenCalledWith('toast-1');
    });
  });

  // My-Prompt-Manager-2dqm: the room a floating pill keeps from the side panel's close button leaves its
  // text 170px in a 320px side panel (124px beside Undo), where a one-line pill cut the end of a long
  // message and most or all of its sub. Under 360px, which only a side panel is (the popup is 400px
  // wide), every Notification is laid out as one read whole, in the same room: nothing is cut. The
  // layout as drawn is proven in tests/e2e/sidepanel/notification-narrow.spec.ts
  describe('in a side panel under 360px', () => {
    const NARROW = '(width < 360px)';
    let narrow = false;
    let listeners: Array<() => void> = [];
    const originalMatchMedia = window.matchMedia;

    beforeEach(() => {
      narrow = false;
      listeners = [];
      window.matchMedia = vi.fn((query: string) => ({
        matches: query === NARROW ? narrow : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: (_type: string, listener: () => void) => { listeners.push(listener); },
        removeEventListener: (_type: string, listener: () => void) => { listeners = listeners.filter((other) => other !== listener); },
        dispatchEvent: vi.fn()
      })) as unknown as typeof window.matchMedia;
    });

    afterEach(() => {
      window.matchMedia = originalMatchMedia;
    });

    /** The side panel resized across 360px */
    const resize = (toNarrow: boolean) => {
      narrow = toNarrow;
      act(() => {
        for (const listener of [...listeners]) {
          listener();
        }
      });
    };

    const expectReadWhole = () => {
      const pill = screen.getByTestId('toast');
      // As wide as its lines rounded up to whole pixels (src/sidepanel.css), so its ring is drawn on them
      expect(pill).toHaveClass('w-max', 'min-h-10', 'py-1.5', 'rounded-[20px]', 'toast-whole-pixels');
      expect(pill).not.toHaveClass('h-10');
      expect(pill).not.toHaveClass('rounded-full');
      const text = screen.getByTestId('toast-text');
      expect(text).toHaveClass('flex-col', 'items-start');
      expect(text).not.toHaveClass('items-center');
      // A word longer than the room breaks where it must, so no line runs past the pill
      const message = screen.getByTestId('toast-message');
      expect(message).toHaveClass('min-w-0', 'wrap-anywhere');
      expect(message).not.toHaveClass('truncate');
      expect(message).not.toHaveClass('shrink-0');
      const sub = screen.getByTestId('toast-sub');
      expect(sub).toHaveClass('min-w-0', 'wrap-anywhere');
      expect(sub).not.toHaveClass('truncate');
    };

    it('lays every Notification out as one read whole: the message wraps, the sub on lines of its own, nothing cut', () => {
      narrow = true;
      render(<ToastContainer toast={createToast({ type: 'error', message: "Couldn't import configuration", sub: 'Invalid configuration code. Please check the value and try again.' })} onDismiss={onDismiss} />);

      expectReadWhole();
    });

    it('keeps the room of a pill whose text gives way, short of the close button, and its action', () => {
      narrow = true;
      const onClick = vi.fn();
      render(<ToastContainer toast={createToast({ message: 'Category deleted', sub: 'Customer research, interviews and usability tests', action: { label: 'Undo', onClick } })} onDismiss={onDismiss} />);

      expectReadWhole();
      // The one read whole by choice (the Welcome's exit) gives that room up; laid out whole by the width, it keeps it
      expect(screen.getByTestId('toast')).toHaveClass('toast-clear-close', 'toast-room-clear-close', 'fixed', 'max-w-[calc(100%-32px)]');
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('leaves the width of the one read whole by choice to its lines: it stands at 16px already', () => {
      narrow = true;
      render(<ToastContainer toast={createToast({ message: '4 prompts added', sub: 'Open your AI chat and type //', whole: true })} onDismiss={onDismiss} />);

      const pill = screen.getByTestId('toast');
      expect(pill).toHaveClass('w-max', 'toast-clear-close');
      expect(pill).not.toHaveClass('toast-room-clear-close');
      expect(pill).not.toHaveClass('toast-whole-pixels');
    });

    it('from 360px, the one-line pill as before, its sub cut', () => {
      render(<ToastContainer toast={createToast({ sub: 'Weekly status update' })} onDismiss={onDismiss} />);

      expect(window.matchMedia).toHaveBeenCalledWith(NARROW);
      expect(screen.getByTestId('toast')).toHaveClass('h-10', 'rounded-full', 'toast-room-clear-close');
      expect(screen.getByTestId('toast')).not.toHaveClass('toast-whole-pixels');
      expect(screen.getByTestId('toast-text')).toHaveClass('items-center');
      expect(screen.getByTestId('toast-message')).toHaveClass('shrink-0', 'truncate');
      expect(screen.getByTestId('toast-message')).not.toHaveClass('wrap-anywhere');
      expect(screen.getByTestId('toast-sub')).toHaveClass('truncate');
      expect(screen.getByTestId('toast-sub')).not.toHaveClass('wrap-anywhere');
    });

    it('follows the side panel resized across 360px while the Notification shows', () => {
      render(<ToastContainer toast={createToast({ sub: 'Weekly status update' })} onDismiss={onDismiss} />);
      expect(screen.getByTestId('toast')).toHaveClass('h-10');

      resize(true);
      expectReadWhole();

      resize(false);
      expect(screen.getByTestId('toast')).toHaveClass('h-10', 'rounded-full');
      expect(screen.getByTestId('toast')).not.toHaveClass('toast-whole-pixels');
      expect(screen.getByTestId('toast-sub')).toHaveClass('truncate');
    });

    it('keeps the Welcome\'s pill in its flow, wrapped, and lays its text out whole: its sub under the message, its width on whole pixels', () => {
      narrow = true;
      render(<ToastContainer toast={createToast({ type: 'error', message: "Couldn't add the prompts", sub: 'Storage is full', duration: 0 })} onDismiss={onDismiss} wrap inFlow />);

      // As from 360px: in the flow, never wider than it, clear of no close button
      const pill = screen.getByTestId('toast');
      expect(pill).toHaveClass('relative', 'max-w-full', 'w-max', 'min-h-10');
      expect(pill).not.toHaveClass('toast-clear-close');
      expect(pill).not.toHaveClass('toast-room-clear-close');
      // What changes under 360px: the sub on lines of its own, whole, and the width rounded up to whole pixels
      expectReadWhole();
    });
  });

  // My-Prompt-Manager-5lf: the Welcome's Try again refused again, whose pressed button left with its Notification
  describe('focusAction: the action takes the keyboard as the Notification shows', () => {
    const failure = createToast({ type: 'error', message: "Couldn't add the prompts", duration: 0, action: { label: 'Try again', onClick: vi.fn() } });

    it('with the keyboard on no element, the action takes it', () => {
      (document.activeElement as HTMLElement | null)?.blur();
      expect(document.activeElement).toBe(document.body);

      render(<ToastContainer toast={{ ...failure, id: 'again', focusAction: true }} onDismiss={onDismiss} wrap />);

      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
    });

    it('the keyboard on an element already stays there', () => {
      render(
        <>
          <button type="button">Product</button>
          <ToastContainer toast={null} onDismiss={onDismiss} />
        </>
      );
      screen.getByRole('button', { name: 'Product' }).focus();

      render(<ToastContainer toast={{ ...failure, id: 'again', focusAction: true }} onDismiss={onDismiss} wrap />);

      expect(screen.getByRole('button', { name: 'Product' })).toHaveFocus();
    });

    it('left out, a Notification never takes the keyboard, even from the body', () => {
      (document.activeElement as HTMLElement | null)?.blur();

      render(<ToastContainer toast={failure} onDismiss={onDismiss} wrap />);

      expect(document.activeElement).toBe(document.body);
    });

    it('each new Notification that asks takes it, even one straight after another that did (a Try again refused twice in a row)', () => {
      (document.activeElement as HTMLElement | null)?.blur();
      const { rerender } = render(<ToastContainer toast={{ ...failure, id: 'again', focusAction: true }} onDismiss={onDismiss} wrap />);
      const second = screen.getByRole('button', { name: 'Try again' });
      expect(second).toHaveFocus();

      // Pressed, it leaves with its pill, the next one in the same render
      rerender(<ToastContainer toast={{ ...failure, id: 'third', focusAction: true }} onDismiss={onDismiss} wrap />);

      const third = screen.getByRole('button', { name: 'Try again' });
      expect(third).not.toBe(second);
      expect(third).toHaveFocus();
    });

    // A timed one: the Welcome's own has none (duration 0), where a pause changes nothing. Under
    // StrictMode, as the side panel runs in development, the effects run twice, and the action has the
    // keyboard before the hold listeners are put on the pill both times
    it.each([
      ['alone', false],
      ['under StrictMode, whose effects run twice', true]
    ] as const)('holds its time from that focus on, as from any other (%s): paused as its action takes the keyboard, resumed when the focus leaves', (_mode, strict) => {
      (document.activeElement as HTMLElement | null)?.blur();
      const onPause = vi.fn();
      const onResume = vi.fn();
      const pill = <ToastContainer toast={{ ...failure, id: 'timed', duration: 6000, focusAction: true }} onDismiss={onDismiss} onPause={onPause} onResume={onResume} wrap />;
      render(strict ? <StrictMode>{pill}</StrictMode> : pill);
      const action = screen.getByRole('button', { name: 'Try again' });
      expect(action).toHaveFocus();

      expect(onPause).toHaveBeenCalledWith('timed');
      expect(onResume).not.toHaveBeenCalled();
      action.blur();
      expect(onResume.mock.calls).toEqual([['timed']]);
    });

    it('takes it once, as the Notification shows: a render of the same Notification moves nothing', () => {
      (document.activeElement as HTMLElement | null)?.blur();
      const toast = { ...failure, id: 'again', focusAction: true };
      const { rerender } = render(<ToastContainer toast={toast} onDismiss={onDismiss} wrap />);
      screen.getByRole('button', { name: 'Try again' }).blur();

      rerender(<ToastContainer toast={{ ...toast }} onDismiss={onDismiss} wrap />);

      expect(document.activeElement).toBe(document.body);
    });
  });

  // My-Prompt-Manager-o9ro: the Welcome's Try again, pressed or closed by Escape, left the keyboard on
  // the document; its slot names the primary button, which takes it before the pill leaves
  describe('a slot\'s landing: the keyboard on the action as the Notification leaves goes there', () => {
    const failure = createToast({ type: 'error', message: "Couldn't add the prompts", duration: 0, action: { label: 'Try again', onClick: vi.fn() } });

    const tryAgain = (): HTMLElement => screen.getByRole('button', { name: 'Try again' });
    const primary = (): HTMLElement => screen.getByRole('button', { name: 'Add 9 prompts' });

    it('pressed with the keyboard on it, the landing takes the keyboard before the pill leaves', () => {
      render(<LandingScreen onDismiss={onDismiss} toast={failure} />);
      act(() => { tryAgain().focus(); });
      // Where the keyboard is as the screen is told the Notification goes
      let atDismiss: Element | null = null;
      onDismiss.mockImplementationOnce(() => { atDismiss = document.activeElement; });

      fireEvent.click(tryAgain());

      expect(primary()).toHaveFocus();
      // The pill is still in the document: the keyboard went straight from the action to the landing
      expect(screen.getByTestId('toast')).toBeInTheDocument();
      expect(onDismiss).toHaveBeenCalledWith('toast-1');
      expect(atDismiss).toBe(tryAgain());
    });

    it('Escape with the keyboard on its action: the landing takes the keyboard, and the screen is not asked for a place', () => {
      const onEscapeWithKeyboard = vi.fn();
      render(<LandingScreen onDismiss={onDismiss} toast={failure} onEscapeWithKeyboard={onEscapeWithKeyboard} />);
      act(() => { tryAgain().focus(); });

      fireEvent.keyDown(tryAgain(), { key: 'Escape' });

      expect(onDismiss).toHaveBeenCalledWith('toast-1');
      expect(primary()).toHaveFocus();
      expect(onEscapeWithKeyboard).not.toHaveBeenCalled();
    });

    it('with the keyboard elsewhere, pressed or closed by Escape, it moves nothing', () => {
      render(<LandingScreen onDismiss={onDismiss} toast={failure} />);
      const back = screen.getByRole('button', { name: 'Back' });
      act(() => { back.focus(); });

      fireEvent.click(tryAgain());
      fireEvent.keyDown(back, { key: 'Escape' });

      expect(back).toHaveFocus();
    });

    it('an action that moves the keyboard itself as it is pressed keeps that place', () => {
      const back = (): HTMLElement => screen.getByRole('button', { name: 'Back' });
      render(<LandingScreen onDismiss={onDismiss} toast={{ ...failure, action: { label: 'Try again', onClick: () => { back().focus(); } } }} />);
      act(() => { tryAgain().focus(); });

      fireEvent.click(tryAgain());

      expect(back()).toHaveFocus();
    });

    it.each([
      ['a slot that names none', true],
      ['no slot', false]
    ] as const)('with %s, the keyboard leaves with the pill as before, and Escape asks the screen for a place', (_where, inSlot) => {
      const onEscapeWithKeyboard = vi.fn();
      const toast = { ...failure, action: { label: 'Undo', onClick: vi.fn() } };
      const pill = <ToastContainer toast={toast} onDismiss={onDismiss} onEscapeWithKeyboard={onEscapeWithKeyboard} inFlow={inSlot} />;
      render(inSlot ? <NotificationSlot testId="slot">{pill}</NotificationSlot> : pill);
      const undo = screen.getByRole('button', { name: 'Undo' });
      act(() => { undo.focus(); });

      fireEvent.keyDown(undo, { key: 'Escape' });

      expect(undo).toHaveFocus();
      expect(onEscapeWithKeyboard).toHaveBeenCalledTimes(1);
    });

    it('a landing that cannot take the keyboard (disabled) is passed over: Escape asks the screen for a place, as with none', () => {
      const onEscapeWithKeyboard = vi.fn();
      render(<LandingScreen onDismiss={onDismiss} toast={failure} landingDisabled onEscapeWithKeyboard={onEscapeWithKeyboard} />);
      act(() => { tryAgain().focus(); });

      fireEvent.keyDown(tryAgain(), { key: 'Escape' });

      expect(primary()).not.toHaveFocus();
      expect(onEscapeWithKeyboard).toHaveBeenCalledTimes(1);
    });

    it('the next Notification that asks takes the keyboard back from the landing it was given to (a Try again refused again)', () => {
      const { rerender } = render(<LandingScreen onDismiss={onDismiss} toast={failure} />);
      act(() => { tryAgain().focus(); });
      fireEvent.click(tryAgain());
      rerender(<LandingScreen onDismiss={onDismiss} toast={null} />);
      expect(primary()).toHaveFocus();

      rerender(<LandingScreen onDismiss={onDismiss} toast={{ ...failure, id: 'again', focusAction: true }} />);

      expect(tryAgain()).toHaveFocus();
    });

    it('not once the user has moved the keyboard off the landing, even back onto it: it stays where the user put it', () => {
      const { rerender } = render(<LandingScreen onDismiss={onDismiss} toast={failure} />);
      act(() => { tryAgain().focus(); });
      fireEvent.click(tryAgain());
      rerender(<LandingScreen onDismiss={onDismiss} toast={null} />);
      expect(primary()).toHaveFocus();
      act(() => { screen.getByRole('button', { name: 'Back' }).focus(); });
      act(() => { primary().focus(); });

      rerender(<LandingScreen onDismiss={onDismiss} toast={{ ...failure, id: 'again', focusAction: true }} />);

      expect(primary()).toHaveFocus();
    });

    it('a Notification that does not ask leaves the keyboard on the landing', () => {
      const { rerender } = render(<LandingScreen onDismiss={onDismiss} toast={failure} />);
      act(() => { tryAgain().focus(); });
      fireEvent.click(tryAgain());
      rerender(<LandingScreen onDismiss={onDismiss} toast={null} />);

      rerender(<LandingScreen onDismiss={onDismiss} toast={{ ...failure, id: 'again' }} />);

      expect(primary()).toHaveFocus();
    });
  });

  // My-Prompt-Manager-og9g: App moves a Notification between a Section's room and the top of the screen as
  // the side panel is resized across 360px, a new pill in another place. With the keyboard on its Undo, the
  // Undo left the document, the keyboard fell on it, and the pill's leaving gave its time back. The old pill
  // gives its time back as it leaves and the new one, the keyboard on its action, holds it again, in the same
  // commit: the time stays held, as `timeOf` reads it, and runs on wherever the keyboard goes off it
  describe('shown anew elsewhere with the keyboard on its action', () => {
    const undoToast = createToast({ message: 'Category deleted', sub: 'Marketing', duration: 6000, action: { label: 'Undo', onClick: vi.fn() } });

    const undo = (): HTMLElement => screen.getByRole('button', { name: 'Undo' });

    beforeEach(() => {
      keyboardAtCommit.length = 0;
    });

    it.each([
      { from: 'the room', to: 'the top of the screen', inRoom: true },
      { from: 'the top of the screen', to: 'the room', inRoom: false }
    ])('from $from to $to: the new Undo takes the keyboard in the commit that moves it, and the time stays held', ({ inRoom }) => {
      const time = timeOf();
      const { rerender } = render(<Watch><Moving onDismiss={onDismiss} toast={undoToast} inRoom={inRoom} onPause={time.onPause} onResume={time.onResume} /></Watch>);
      act(() => { undo().focus(); });
      expect(time.held()).toBe(true);
      const before = screen.getByTestId('toast');
      keyboardAtCommit.length = 0;

      rerender(<Watch><Moving onDismiss={onDismiss} toast={undoToast} inRoom={!inRoom} onPause={time.onPause} onResume={time.onResume} /></Watch>);

      const after = screen.getByTestId('toast');
      expect(after).not.toBe(before);
      expect(screen.queryByTestId('room')?.contains(after) ?? false).toBe(!inRoom);
      expect(undo()).toHaveFocus();
      // Never on the document, at the commit that moved it
      expect(keyboardAtCommit).toEqual([undo()]);
      expect(time.held()).toBe(true);

      // The keyboard off it, its time runs on
      act(() => { screen.getByRole('button', { name: 'Edit category Research' }).focus(); });
      expect(time.held()).toBe(false);
    });

    it('and back again: the keyboard follows each move, and the time stays held', () => {
      const time = timeOf();
      const { rerender } = render(<Moving onDismiss={onDismiss} toast={undoToast} inRoom onPause={time.onPause} onResume={time.onResume} />);
      act(() => { undo().focus(); });

      rerender(<Moving onDismiss={onDismiss} toast={undoToast} inRoom={false} onPause={time.onPause} onResume={time.onResume} />);
      expect(undo()).toHaveFocus();
      rerender(<Moving onDismiss={onDismiss} toast={undoToast} inRoom onPause={time.onPause} onResume={time.onResume} />);

      expect(within(screen.getByTestId('room')).getByRole('button', { name: 'Undo' })).toHaveFocus();
      expect(time.held()).toBe(true);
    });

    it('in StrictMode too, whose second run of the effects keeps the pill in the document', () => {
      const time = timeOf();
      const { rerender } = render(<StrictMode><Moving onDismiss={onDismiss} toast={undoToast} inRoom onPause={time.onPause} onResume={time.onResume} /></StrictMode>);
      act(() => { undo().focus(); });

      rerender(<StrictMode><Moving onDismiss={onDismiss} toast={undoToast} inRoom={false} onPause={time.onPause} onResume={time.onResume} /></StrictMode>);

      expect(undo()).toHaveFocus();
      expect(time.held()).toBe(true);
      act(() => { screen.getByRole('button', { name: 'Edit category Research' }).focus(); });
      expect(time.held()).toBe(false);
    });

    // Review og9g r1: Cmd/Ctrl+K from Undo in Analytics' room. The new Undo took the keyboard, then the
    // search took it from it before its listeners were put on: in round 0 the old pill kept its time held
    // for the new one, which never heard the keyboard leave, and the Notification stayed for good
    it.each([
      { taker: 'a passive effect of the Section, which runs before the new pill listens (LibraryView\'s focusSearch)', searchTakes: 'passive' as const },
      { taker: 'a layout effect that runs after the new pill\'s own (one of App\'s)', searchTakes: 'layout' as const }
    ])('the keyboard taken from the new Undo by $taker: the time runs on', ({ searchTakes }) => {
      const time = timeOf();
      const { rerender } = render(<SectionChange onDismiss={onDismiss} toast={undoToast} inRoom searchTakes={null} onPause={time.onPause} onResume={time.onResume} />);
      act(() => { undo().focus(); });
      expect(time.held()).toBe(true);

      rerender(<SectionChange onDismiss={onDismiss} toast={undoToast} inRoom={false} searchTakes={searchTakes} onPause={time.onPause} onResume={time.onResume} />);

      expect(screen.getByRole('textbox', { name: 'Search' })).toHaveFocus();
      expect(screen.queryByTestId('room')).not.toBeInTheDocument();
      expect(time.held()).toBe(false);
    });

    it('with the keyboard elsewhere, the Notification moves and takes nothing', () => {
      const onPause = vi.fn();
      const onResume = vi.fn();
      const { rerender } = render(<Moving onDismiss={onDismiss} toast={undoToast} inRoom onPause={onPause} onResume={onResume} />);
      const row = screen.getByRole('button', { name: 'Edit category Research' });
      act(() => { row.focus(); });

      rerender(<Moving onDismiss={onDismiss} toast={undoToast} inRoom={false} onPause={onPause} onResume={onResume} />);

      expect(row).toHaveFocus();
      expect(onPause).not.toHaveBeenCalled();
      expect(onResume).not.toHaveBeenCalled();
    });

    it('replaced by the next Notification, or gone, the keyboard on its action goes nowhere: only the same Notification takes it back', () => {
      const onPause = vi.fn();
      const onResume = vi.fn();
      const { rerender } = render(<Moving onDismiss={onDismiss} toast={undoToast} inRoom onPause={onPause} onResume={onResume} />);
      act(() => { undo().focus(); });

      // Another Category deleted from elsewhere: its Notification in the same room
      rerender(<Moving onDismiss={onDismiss} toast={{ ...undoToast, id: 'toast-2', sub: 'Sales' }} inRoom onPause={onPause} onResume={onResume} />);
      expect(undo()).not.toHaveFocus();
      expect(document.activeElement).toBe(document.body);

      // Then moved: still not taken
      rerender(<Moving onDismiss={onDismiss} toast={{ ...undoToast, id: 'toast-2', sub: 'Sales' }} inRoom={false} onPause={onPause} onResume={onResume} />);
      expect(undo()).not.toHaveFocus();

      // Gone with the keyboard on its Undo, then shown again: a new Notification, which takes nothing
      act(() => { undo().focus(); });
      rerender(<Moving onDismiss={onDismiss} toast={null} inRoom={false} onPause={onPause} onResume={onResume} />);
      rerender(<Moving onDismiss={onDismiss} toast={{ ...undoToast, id: 'toast-3' }} inRoom onPause={onPause} onResume={onResume} />);
      expect(undo()).not.toHaveFocus();
    });

    it('taken out of the document for good with the keyboard on its action, gives its time back', () => {
      const time = timeOf();
      const { unmount } = render(<Moving onDismiss={onDismiss} toast={undoToast} inRoom onPause={time.onPause} onResume={time.onResume} />);
      act(() => { undo().focus(); });

      unmount();

      expect(time.held()).toBe(false);
    });
  });
});
