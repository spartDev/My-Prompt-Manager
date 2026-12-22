/**
 * The frame records the Packs selected as soon as they change, so a Welcome closed on its last step
 * resumes with them. The step contents with their Pack toggles are My-Prompt-Manager-ojz.8's: a
 * stand-in gives the toggle here.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PACKS } from '../../../welcome/packs';
import WelcomeHost from '../WelcomeHost';
import type { WelcomeStepProps } from '../WelcomeSteps';

vi.mock('../WelcomeSteps', async (importOriginal) => {
  const original = await importOriginal<typeof import('../WelcomeSteps')>();
  const StandIn = ({ state, onTogglePack }: WelcomeStepProps) => (
    <div>
      <h1 tabIndex={-1} data-welcome-title>
        Step {state.step + 1}
      </h1>
      <button type="button" aria-pressed={state.selectedPacks.includes('hiring')} onClick={() => { onTogglePack('hiring'); }}>
        Hiring
      </button>
    </div>
  );
  return { ...original, WelcomeStepContent: StandIn };
});

const DEFAULTS = PACKS.filter((pack) => pack.defaultSelected).map((pack) => pack.id);

describe('Welcome frame: the Packs selected', () => {
  it('records the step with the new selection when a Pack is toggled, and finishes with it', async () => {
    const saveStep = vi.fn();
    const onFinish = vi.fn();
    const user = userEvent.setup();
    render(<WelcomeHost step={2} saveStep={saveStep} finishWelcome={vi.fn()} onFinish={onFinish} />);

    await user.click(screen.getByRole('button', { name: 'Hiring' }));
    expect(screen.getByRole('button', { name: 'Hiring' })).toHaveAttribute('aria-pressed', 'true');
    expect(saveStep.mock.calls).toEqual([[2, [...DEFAULTS, 'hiring']]]);

    await user.click(screen.getByRole('button', { name: 'Hiring' }));
    expect(saveStep.mock.calls).toEqual([
      [2, [...DEFAULTS, 'hiring']],
      [2, DEFAULTS]
    ]);

    await user.click(screen.getByTestId('welcome-primary'));
    expect(onFinish).toHaveBeenCalledWith(DEFAULTS);
  });

  it('a Pack toggle is no step change: the step stays, nothing slides and the keyboard stays on the toggle', async () => {
    const user = userEvent.setup();
    render(<WelcomeHost step={2} saveStep={vi.fn()} finishWelcome={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Hiring' }));

    expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
    expect(screen.getByTestId('welcome-step').className).not.toMatch(/animate-welcome-step/);
    expect(screen.getByRole('button', { name: 'Hiring' })).toHaveFocus();
  });

  // My-Prompt-Manager-5lf, R3: App locks the Packs while they are being added
  it('while packsLocked, a Pack toggle does nothing: the selection, nothing recorded, nothing said; unlocked, it toggles', async () => {
    const saveStep = vi.fn();
    const onPacksChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<WelcomeHost step={2} saveStep={saveStep} finishWelcome={vi.fn()} onPacksChange={onPacksChange} packsLocked />);

    await user.click(screen.getByRole('button', { name: 'Hiring' }));

    expect(screen.getByRole('button', { name: 'Hiring' })).toHaveAttribute('aria-pressed', 'false');
    expect(saveStep).not.toHaveBeenCalled();
    expect(onPacksChange).not.toHaveBeenCalled();

    rerender(<WelcomeHost step={2} saveStep={saveStep} finishWelcome={vi.fn()} onPacksChange={onPacksChange} packsLocked={false} />);
    await user.click(screen.getByRole('button', { name: 'Hiring' }));

    expect(screen.getByRole('button', { name: 'Hiring' })).toHaveAttribute('aria-pressed', 'true');
    expect(onPacksChange).toHaveBeenCalledWith([...DEFAULTS, 'hiring']);
  });

  // My-Prompt-Manager-0sip: the step waits with the Packs, so a refused add shows on the step it was asked from
  it('while packsLocked, Back, a dot and ArrowLeft change no step and record nothing, Back and the dots waiting with the keyboard they have; unlocked, Back works', async () => {
    const saveStep = vi.fn();
    const onStepChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<WelcomeHost step={2} saveStep={saveStep} finishWelcome={vi.fn()} onStepChange={onStepChange} packsLocked />);
    const back = screen.getByRole('button', { name: 'Back' });
    const dots = [1, 2, 3].map((step) => screen.getByRole('button', { name: `Step ${String(step)} of 3` }));

    await user.click(dots[0] as HTMLElement);
    await user.click(back);
    await user.keyboard('{ArrowLeft}{Enter}');

    expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
    expect(saveStep).not.toHaveBeenCalled();
    expect(onStepChange).not.toHaveBeenCalled();
    expect(back).toHaveFocus();
    for (const control of [back, ...dots]) {
      expect(control).toHaveAttribute('aria-disabled', 'true');
      expect(control).not.toBeDisabled();
      expect(control).toHaveClass('aria-disabled:cursor-wait');
    }

    rerender(<WelcomeHost step={2} saveStep={saveStep} finishWelcome={vi.fn()} onStepChange={onStepChange} packsLocked={false} />);
    for (const control of [back, ...dots]) {
      expect(control).not.toHaveAttribute('aria-disabled');
    }
    await user.click(back);

    expect(screen.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '1');
    expect(saveStep.mock.calls).toEqual([[1]]);
    expect(onStepChange).toHaveBeenCalledWith(1);
  });

  it('Enter on a Pack toggle toggles it, and does not press the primary button', async () => {
    const onFinish = vi.fn();
    const user = userEvent.setup();
    render(<WelcomeHost step={2} saveStep={vi.fn()} finishWelcome={vi.fn()} onFinish={onFinish} />);
    screen.getByRole('button', { name: 'Hiring' }).focus();

    await user.keyboard('{Enter}');

    expect(screen.getByRole('button', { name: 'Hiring' })).toHaveAttribute('aria-pressed', 'true');
    expect(onFinish).not.toHaveBeenCalled();
  });
});
