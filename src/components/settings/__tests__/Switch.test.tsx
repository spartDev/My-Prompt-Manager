import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import Switch from '../Switch';

describe('Switch', () => {
  it('reports its state with aria-checked', () => {
    const { rerender } = render(<Switch checked={false} onChange={vi.fn()} ariaLabel="Debug mode" />);
    expect(screen.getByRole('switch', { name: 'Debug mode' })).toHaveAttribute('aria-checked', 'false');

    rerender(<Switch checked onChange={vi.fn()} ariaLabel="Debug mode" />);
    expect(screen.getByRole('switch', { name: 'Debug mode' })).toHaveAttribute('aria-checked', 'true');
  });

  it('asks for the opposite state when clicked', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<Switch checked={false} onChange={onChange} ariaLabel="Debug mode" />);

    await user.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith(true);

    rerender(<Switch checked onChange={onChange} ariaLabel="Debug mode" />);
    await user.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('toggles from the keyboard with Space and Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch checked={false} onChange={onChange} ariaLabel="Debug mode" />);

    await user.tab();
    expect(screen.getByRole('switch')).toHaveFocus();
    await user.keyboard(' ');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('takes its name from the visible label it is linked to', () => {
    render(
      <>
        <span id="notifications-label">Show notifications</span>
        <Switch checked onChange={vi.fn()} labelledBy="notifications-label" ariaLabel="ignored" />
      </>
    );

    const toggle = screen.getByRole('switch', { name: 'Show notifications' });
    expect(toggle).not.toHaveAttribute('aria-label');
  });

  // My-Prompt-Manager-6bvn: disabled while its change saved, it lost the keyboard to the document in
  // Chrome. Busy, as the Loading State says: aria-disabled, never disabled, at full strength
  it('busy: aria-disabled, never disabled, keeps the keyboard; a click, Space or Enter asks for nothing', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch checked={false} onChange={onChange} busy ariaLabel="Debug mode" />);
    const toggle = screen.getByRole('switch', { name: 'Debug mode' });

    expect(toggle).toBeEnabled();
    expect(toggle).toHaveAttribute('aria-disabled', 'true');
    // One busy pattern for every control that keeps the keyboard: aria-disabled and the spinner, no aria-busy
    expect(toggle).not.toHaveAttribute('aria-busy');
    await user.tab();
    expect(toggle).toHaveFocus();
    await user.click(toggle);
    await user.keyboard(' ');
    await user.keyboard('{Enter}');
    expect(onChange).not.toHaveBeenCalled();
    expect(toggle).toHaveFocus();
  });

  // My-Prompt-Manager-6bvn: never disabled, it keeps the keyboard, so an Enter held down would toggle it at
  // each repeat its save lets through
  it('toggles once for an Enter held down, its repeats ignored, and again for a fresh Enter; once for a held Space, which acts on its keyup', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch checked={false} onChange={onChange} ariaLabel="Debug mode" />);
    const toggle = screen.getByRole('switch', { name: 'Debug mode' });
    await user.tab();

    await user.keyboard('{Enter>6/}');
    expect(onChange).toHaveBeenCalledTimes(1);
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledTimes(2);

    await user.keyboard('[Space>6/]');
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(toggle).toHaveFocus();
  });

  // Copilot on PR #892: a button presses on Space's keyup when a keydown of it, a repeat too, armed it.
  // A Space pressed while the switch waits, let go once the other request has ended, would turn the
  // site on from a press that was refused
  it.each([
    ['waits', { waiting: true }],
    ['is busy', { busy: true }],
    ['is unavailable', { unavailable: true }]
  ] as const)('a Space pressed while it %s toggles nothing, its repeats and its keyup once the wait ends either; a fresh Space does', async (_case, during) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<Switch checked={false} onChange={onChange} {...during} ariaLabel="Chat" />);
    const toggle = screen.getByRole('switch', { name: 'Chat' });
    await user.tab();
    await user.keyboard('[Space>]');

    rerender(<Switch checked={false} onChange={onChange} ariaLabel="Chat" />);
    expect(toggle).not.toHaveAttribute('aria-disabled');
    // The key's auto-repeat, which would arm the switch again: happy-dom arms nothing with a dispatched
    // keydown, so the proof is defaultPrevented; user-event's keyup clicks if its own keydown was not
    const repeat = new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true, cancelable: true });
    act(() => { toggle.dispatchEvent(repeat); });
    await user.keyboard('[/Space]');

    expect(onChange).not.toHaveBeenCalled();
    expect(repeat.defaultPrevented).toBe(true);

    await user.keyboard('[Space]');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  // My-Prompt-Manager-64ld: a host to grant's switch, held on by the Custom site kept at the host
  it('unavailable: on, aria-disabled and never disabled, keeps the keyboard; a click, Space or Enter asks for nothing', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch checked onChange={onChange} unavailable ariaLabel="copilot.com" />);
    const toggle = screen.getByRole('switch', { name: 'copilot.com' });

    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(toggle).toHaveAttribute('aria-disabled', 'true');
    expect(toggle).toBeEnabled();
    await user.tab();
    expect(toggle).toHaveFocus();
    await user.click(toggle);
    await user.keyboard(' ');
    await user.keyboard('{Enter}');
    expect(onChange).not.toHaveBeenCalled();
    expect(toggle).toHaveFocus();
  });

  it('unavailable, it says so by its colors, as an unavailable primary button does: no opacity, the default cursor, no spinner; GrayText in forced colors; busy meanwhile, it shows busy', () => {
    const { rerender } = render(<Switch checked onChange={vi.fn()} unavailable ariaLabel="copilot.com" />);
    const toggle = screen.getByRole('switch');
    const knob = toggle.firstElementChild;

    expect(toggle).toHaveClass('bg-accent-unavailable', 'cursor-default', 'focus-interactive');
    expect(toggle).not.toHaveClass('bg-accent');
    expect(toggle).not.toHaveClass('aria-disabled:cursor-wait');
    expect(toggle.className).not.toMatch(/opacity/);
    expect(knob).toHaveClass('bg-(--text-color-on-accent-unavailable)', 'translate-x-[18px]');
    expect(knob).not.toHaveClass('bg-(--text-color-on-accent)');
    expect(screen.queryByTestId('switch-spinner')).not.toBeInTheDocument();
    expect(toggle).toHaveClass('forced-colors:aria-disabled:not-focus:outline-[GrayText]', 'forced-colors:aria-disabled:bg-[GrayText]');
    expect(knob).toHaveClass('forced-colors:group-aria-disabled:bg-[Canvas]');

    // Its own change still answered: the switch of a host whose grant has just come
    rerender(<Switch checked onChange={vi.fn()} unavailable busy ariaLabel="copilot.com" />);
    expect(toggle).toHaveClass('bg-accent', 'aria-disabled:cursor-wait');
    expect(knob).toHaveClass('bg-(--text-color-on-accent)');
    expect(screen.getByTestId('switch-spinner')).toBeInTheDocument();
  });

  it('busy, it shows a spinner in its knob, the busy cursor, and is never dimmed; idle, none of it', () => {
    const { rerender } = render(<Switch checked onChange={vi.fn()} busy ariaLabel="Debug mode" />);
    const toggle = screen.getByRole('switch');
    const knob = toggle.firstElementChild;

    const spinner = screen.getByTestId('switch-spinner');
    expect(knob).toContainElement(spinner);
    // The accent of the on track, on the knob's white: 7.10:1 in light, 4.92:1 in dark; one color in
    // forced colors, so not drawn there
    expect(spinner).toHaveClass('text-(--background-color-accent)', 'border-t-current', 'animate-spin', 'forced-colors:hidden');
    expect(toggle).toHaveClass('aria-disabled:cursor-wait');
    expect(toggle.className).not.toMatch(/opacity/);
    // Its colors at full strength: the accent track when on
    expect(toggle).toHaveClass('bg-accent');

    rerender(<Switch checked onChange={vi.fn()} ariaLabel="Debug mode" />);
    expect(screen.queryByTestId('switch-spinner')).not.toBeInTheDocument();
    expect(toggle).not.toHaveAttribute('aria-disabled');
  });

  it('busy, in forced colors: GrayText for its edge, its track on and its knob off, Canvas for its knob on, its edge left to the focus ring with the keyboard', () => {
    const { rerender } = render(<Switch checked onChange={vi.fn()} busy ariaLabel="Debug mode" />);
    const toggle = screen.getByRole('switch');

    expect(toggle).toHaveClass('forced-colors:aria-disabled:not-focus:outline-[GrayText]', 'forced-colors:aria-disabled:bg-[GrayText]');
    expect(toggle.firstElementChild).toHaveClass('forced-colors:group-aria-disabled:bg-[Canvas]');

    rerender(<Switch checked={false} onChange={vi.fn()} busy ariaLabel="Debug mode" />);
    expect(toggle.firstElementChild).toHaveClass('forced-colors:group-aria-disabled:bg-[GrayText]');
  });

  it('colors and moves from the tokens: accent when on, field outline when off, knob on the spring', () => {
    const { rerender } = render(<Switch checked={false} onChange={vi.fn()} ariaLabel="Debug mode" />);
    const toggle = screen.getByRole('switch');
    const knob = toggle.firstElementChild;

    expect(toggle).toHaveClass('bg-(--border-color-input)', 'duration-(--duration-track)');
    expect(knob).toHaveClass('translate-x-0', 'duration-(--duration-spring)', 'ease-spring');

    rerender(<Switch checked onChange={vi.fn()} ariaLabel="Debug mode" />);
    expect(toggle).toHaveClass('bg-accent');
    expect(knob).toHaveClass('translate-x-[18px]');
  });
});
