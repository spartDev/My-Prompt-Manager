/**
 * The colors of the editor's Category chips: a Category's dot, and the chip chosen in its Category's color
 * (the chip rule). A Category with no color is grey, as the Prompt selector draws it (My-Prompt-Manager-pvb5).
 * The shortcut the new Category row's Cancel announces (My-Prompt-Manager-rwsc).
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { getSoftBadgeColors } from '../../../constants/colors';
import { CATEGORY_COLOR_FORCED_COLORS, NO_CATEGORY_COLOR_FORCED_COLORS } from '../../../theme/forcedColors';
import type { Category } from '../../../types';
import CategoryChips from '../CategoryChips';

const plain: Category = { id: 'plain', name: 'Plain' };
const work: Category = { id: 'work', name: 'Work', color: '#0F766E' };

const renderChips = (value: string) =>
  render(<CategoryChips label="Category" categories={[plain, work]} value={value} onChange={vi.fn()} />);

const chip = (name: string) => within(screen.getByRole('radiogroup', { name: 'Category' })).getByRole('radio', { name });
const dotOf = (name: string) => chip(name).querySelector<HTMLElement>('[style*="background-color"]');

describe('CategoryChips colors', () => {
  it('draws the dot of a Category with no color grey, the tertiary text token', () => {
    renderChips('Work');

    expect(dotOf('Plain')?.style.backgroundColor).toBe('var(--text-color-tertiary)');
    // In forced colors the grey, a token, is forced to an empty ring
    expect(dotOf('Plain')).not.toHaveClass('forced-color-adjust-none');
    expect(dotOf('Plain')).toHaveClass(...NO_CATEGORY_COLOR_FORCED_COLORS.split(' '));
  });

  it('draws the dot of a Category with a color in its color', () => {
    // Chosen, a chip shows its check in place of its dot
    renderChips('Plain');

    expect(dotOf('Work')?.style.backgroundColor).toBe('#0F766E');
    // In forced colors a Category's own color is kept
    expect(dotOf('Work')).toHaveClass(...CATEGORY_COLOR_FORCED_COLORS.split(' '));
  });

  it('draws the chosen chip of a Category with no color grey: the tertiary at 13%, its name in text-secondary, its border the tertiary', () => {
    renderChips('Plain');

    const chosen = chip('Plain');
    expect(chosen).toHaveAttribute('aria-checked', 'true');
    for (const suffix of ['', '-dark']) {
      expect(chosen.style.getPropertyValue(`--chip-bg${suffix}`)).toBe('color-mix(in srgb, var(--text-color-tertiary) 13%, transparent)');
      expect(chosen.style.getPropertyValue(`--chip-fg${suffix}`)).toBe('var(--text-color-secondary)');
    }
    expect(chosen.style.getPropertyValue('--chip-border')).toBe('var(--text-color-tertiary)');
  });

  it('draws the chosen chip of a Category with a color by the chip rule, its border its color', () => {
    renderChips('Work');

    const chosen = chip('Work');
    const light = getSoftBadgeColors('#0F766E', 'light');
    const dark = getSoftBadgeColors('#0F766E', 'dark');
    expect(chosen.style.getPropertyValue('--chip-bg')).toBe(light.background);
    expect(chosen.style.getPropertyValue('--chip-fg')).toBe(light.text);
    expect(chosen.style.getPropertyValue('--chip-bg-dark')).toBe(dark.background);
    expect(chosen.style.getPropertyValue('--chip-fg-dark')).toBe(dark.text);
    expect(chosen.style.getPropertyValue('--chip-border')).toBe('#0F766E');
  });
});

describe('CategoryChips new Category row', () => {
  it('announces Escape on its Cancel, as the editor does on its own', () => {
    render(<CategoryChips label="Category" categories={[plain, work]} value="Work" onChange={vi.fn()} onCreateCategory={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'New category' }));

    expect(screen.getByRole('button', { name: 'Cancel new category' })).toHaveAttribute('aria-keyshortcuts', 'Escape');
  });
});
