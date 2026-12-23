import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type FC, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { describe, expect, it, vi } from 'vitest';

import { returnKeyboardToOpenDialog, useModalFocus } from '../useModalFocus';

interface ConfirmationProps {
  onClose: () => void;
  /** True while the confirmed action runs: every button is disabled */
  busy?: boolean;
}

/** A confirmation wired the way ConfirmDialog wires it: Cancel takes the focus first */
const Confirmation: FC<ConfirmationProps> = ({ onClose, busy = false }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useModalFocus({ isOpen: true, onClose, containerRef: panelRef, initialFocusRef: cancelRef });

  return (
    <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Confirmation">
      <button type="button" onClick={onClose} disabled={busy}>Confirm</button>
      <button ref={cancelRef} type="button" onClick={onClose} disabled={busy}>Cancel</button>
    </div>
  );
};

/**
 * A warning wired the way StorageWarning wires it: it pauses beneath its confirmation, inert,
 * and the confirmation is a portal, outside the warning's DOM
 */
const Warning: FC<{ onClose: () => void }> = ({ onClose }) => {
  const [confirming, setConfirming] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);
  useModalFocus({ isOpen: !confirming, onClose, containerRef: panelRef, initialFocusRef: continueRef });

  return (
    <div inert={confirming}>
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Warning">
        <button ref={continueRef} type="button" onClick={onClose}>Continue</button>
        <button type="button" onClick={() => { setConfirming(true); }}>Clear</button>
      </div>
      {confirming && createPortal(<Confirmation onClose={() => { setConfirming(false); }} />, document.body)}
    </div>
  );
};

/** A page with a button that opens the warning, and one after it that the trap must not reach */
const Page: FC<{ onWarningClose?: () => void }> = ({ onWarningClose }) => {
  const [open, setOpen] = useState(false);
  const close = () => { setOpen(false); onWarningClose?.(); };

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); }}>Save</button>
      {open && <Warning onClose={close} />}
      <button type="button">After</button>
    </>
  );
};

const button = (name: string) => screen.getByRole('button', { name });

describe('useModalFocus', () => {
  it('moves the focus in on open, keeps Tab and Shift+Tab inside, and gives it back to the opener on Escape', async () => {
    const user = userEvent.setup();
    const onWarningClose = vi.fn();
    render(<Page onWarningClose={onWarningClose} />);

    await user.click(button('Save'));

    expect(button('Continue')).toHaveFocus();
    await user.tab();
    expect(button('Clear')).toHaveFocus();
    await user.tab();
    expect(button('Continue')).toHaveFocus();
    await user.tab({ shift: true });
    expect(button('Clear')).toHaveFocus();

    await user.keyboard('{Escape}');

    expect(onWarningClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button('Save')).toHaveFocus();
  });

  it('holds the focus on the panel while every control is disabled', async () => {
    const user = userEvent.setup();
    render(<Confirmation onClose={vi.fn()} busy />);

    await user.tab();

    expect(screen.getByRole('dialog', { name: 'Confirmation' })).toHaveFocus();
  });

  // StorageWarning beneath its Clear All Data confirmation: the warning pauses, and the
  // confirmation gives the focus back to the button that opened it, not to the warning's opener
  it('pauses beneath a confirmation, and resumes where the confirmation leaves the focus', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(button('Save'));

    await user.click(button('Clear'));
    const confirmation = screen.getByRole('dialog', { name: 'Confirmation' });
    expect(within(confirmation).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.tab();
    expect(within(confirmation).getByRole('button', { name: 'Confirm' })).toHaveFocus();
    await user.tab();
    expect(within(confirmation).getByRole('button', { name: 'Cancel' })).toHaveFocus();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog', { name: 'Confirmation' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Warning' })).toBeInTheDocument();
    expect(button('Clear')).toHaveFocus();
    await user.tab();
    expect(button('Continue')).toHaveFocus();
  });

  it('keeps its opener through a confirmation, and gives the focus back to it on close', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(button('Save'));
    await user.click(button('Clear'));
    await user.keyboard('{Escape}');
    expect(button('Clear')).toHaveFocus();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button('Save')).toHaveFocus();
  });
});

/**
 * The Escapes that reach the window, where the Notification hears them (ToastContainer), by the text of the
 * element they were pressed on; and every Escape pressed, read on the window's capture phase, so that once the
 * key has gone through it says whether its default was prevented
 */
const watchEscapes = (): { onTheWindow: string[]; pressed: KeyboardEvent[]; stop: () => void } => {
  const onTheWindow: string[] = [];
  const pressed: KeyboardEvent[] = [];
  const hear = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') { onTheWindow.push(event.target instanceof Element ? event.target.textContent : String(event.target)); }
  };
  const note = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') { pressed.push(event); }
  };
  window.addEventListener('keydown', hear);
  window.addEventListener('keydown', note, true);
  return {
    onTheWindow,
    pressed,
    stop: () => {
      window.removeEventListener('keydown', hear);
      window.removeEventListener('keydown', note, true);
    }
  };
};

// My-Prompt-Manager-lvsq: one Escape, one layer. The Notification closes on an Escape that reaches the window,
// and shows above a dialog: an Escape the dialog takes from inside it went on to the window too, and closed the
// Notification with the dialog, the Undo of a deleted Category with it
describe('useModalFocus: an Escape from inside the dialog is its own (My-Prompt-Manager-lvsq)', () => {
  it('closes the dialog and goes no further: the window does not hear it, and its default is prevented', async () => {
    const user = userEvent.setup();
    const onWarningClose = vi.fn();
    render(<Page onWarningClose={onWarningClose} />);
    await user.click(button('Save'));
    expect(button('Continue')).toHaveFocus();
    const escapes = watchEscapes();

    try {
      await user.keyboard('{Escape}');
    } finally {
      escapes.stop();
    }

    expect(onWarningClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(escapes.onTheWindow).toEqual([]);
    expect(escapes.pressed).toHaveLength(1);
    expect(escapes.pressed[0]?.defaultPrevented).toBe(true);
  });

  // A Category sheet busy saving, or the storage warning while its data clears: its onClose does nothing
  it('keeps it when its onClose does nothing (a busy dialog): the dialog stays, and the window does not hear it', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Confirmation onClose={onClose} />);
    expect(button('Cancel')).toHaveFocus();
    const escapes = watchEscapes();

    try {
      await user.keyboard('{Escape}');
    } finally {
      escapes.stop();
    }

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'Confirmation' })).toBeInTheDocument();
    expect(button('Cancel')).toHaveFocus();
    expect(escapes.onTheWindow).toEqual([]);
  });

  it('from a confirmation over its paused warning: the confirmation alone closes, and the window does not hear it', async () => {
    const user = userEvent.setup();
    const onWarningClose = vi.fn();
    render(<Page onWarningClose={onWarningClose} />);
    await user.click(button('Save'));
    await user.click(button('Clear'));
    const escapes = watchEscapes();

    try {
      await user.keyboard('{Escape}');
    } finally {
      escapes.stop();
    }

    expect(screen.queryByRole('dialog', { name: 'Confirmation' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Warning' })).toBeInTheDocument();
    expect(onWarningClose).not.toHaveBeenCalled();
    expect(escapes.onTheWindow).toEqual([]);
  });

  // The Notification's Undo above a Category sheet: Escape there closes the Notification, and the sheet with it
  // (My-Prompt-Manager-3k82, docs/DESIGN_GUIDELINES.md, When the control with the keyboard leaves)
  it('from outside the dialog, it closes the dialog and goes on to the window, as before', async () => {
    const user = userEvent.setup();
    const onWarningClose = vi.fn();
    render(<Page onWarningClose={onWarningClose} />);
    await user.click(button('Save'));
    act(() => { button('After').focus(); });
    const escapes = watchEscapes();

    try {
      await user.keyboard('{Escape}');
    } finally {
      escapes.stop();
    }

    expect(onWarningClose).toHaveBeenCalledTimes(1);
    expect(escapes.onTheWindow).toEqual(['After']);
    expect(escapes.pressed[0]?.defaultPrevented).toBe(false);
  });
});

/** A sheet that opens on its name, with a control the page can take away while the keyboard is outside */
const Sheet: FC = () => {
  const [extra, setExtra] = useState(true);
  const panelRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  useModalFocus({ isOpen: true, onClose: vi.fn(), containerRef: panelRef, initialFocusRef: nameRef });

  return (
    <>
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Sheet">
        <input ref={nameRef} aria-label="Name" />
        {extra && <button type="button">Extra</button>}
      </div>
      <button type="button" onClick={() => { setExtra(false); }}>Outside</button>
    </>
  );
};

// My-Prompt-Manager-zqfe: the Notification's Undo, above a Category sheet, reached with the pointer
describe('returnKeyboardToOpenDialog', () => {
  it('with no dialog open, moves nothing and says so', () => {
    render(<Page />);
    act(() => { button('After').focus(); });

    let returned = true;
    act(() => { returned = returnKeyboardToOpenDialog(); });

    expect(returned).toBe(false);
    expect(button('After')).toHaveFocus();
  });

  it('gives the keyboard back from outside to the control of the dialog that had it last, and leaves it where it is inside', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(button('Save'));
    await user.tab();
    expect(button('Clear')).toHaveFocus();
    act(() => { button('After').focus(); });

    let returned = false;
    act(() => { returned = returnKeyboardToOpenDialog(); });

    expect(returned).toBe(true);
    expect(button('Clear')).toHaveFocus();
    act(() => { returnKeyboardToOpenDialog(); });
    expect(button('Clear')).toHaveFocus();
  });

  it('gives it to the control the dialog opens on when the one that had it has gone', async () => {
    const user = userEvent.setup();
    render(<Sheet />);
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
    await user.tab();
    expect(button('Extra')).toHaveFocus();

    await user.click(button('Outside'));
    expect(screen.queryByRole('button', { name: 'Extra' })).not.toBeInTheDocument();
    act(() => { returnKeyboardToOpenDialog(); });

    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
  });

  it('gives it to the dialog on top: a confirmation, over its paused warning', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(button('Save'));
    await user.click(button('Clear'));
    const confirmation = screen.getByRole('dialog', { name: 'Confirmation' });
    act(() => { button('After').focus(); });

    act(() => { returnKeyboardToOpenDialog(); });

    expect(within(confirmation).getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });
});
