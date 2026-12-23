/**
 * CategoryBadge Component Tests
 *
 * The Category chip of a Library card: its colors in both modes, its size, and that it is display only.
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { getSoftBadgeColors, PRESET_COLORS } from '../../constants/colors';
import type { Category } from '../../types';
import { CategoryBadge } from '../CategoryBadge';

const expectSoftColors = (badge: HTMLElement, color: string) => {
  const light = getSoftBadgeColors(color, 'light');
  const dark = getSoftBadgeColors(color, 'dark');
  expect(badge.style.getPropertyValue('--badge-bg')).toBe(light.background);
  expect(badge.style.getPropertyValue('--badge-fg')).toBe(light.text);
  expect(badge.style.getPropertyValue('--badge-bg-dark')).toBe(dark.background);
  expect(badge.style.getPropertyValue('--badge-fg-dark')).toBe(dark.text);
};

describe('CategoryBadge', () => {
  describe('Colors', () => {
    it('should use the accessible soft colors for light and dark mode', () => {
      const category: Category = { id: '1', name: 'Development', color: '#16A34A' };
      render(<CategoryBadge category={category} />);

      expectSoftColors(screen.getByText('Development'), '#16A34A');
    });

    it('should use the soft colors of each preset', () => {
      PRESET_COLORS.forEach(preset => {
        const { unmount } = render(
          <CategoryBadge category={{ id: preset.value, name: preset.name, color: preset.value }} />
        );
        expectSoftColors(screen.getByText(preset.name), preset.value);
        unmount();
      });
    });

    // My-Prompt-Manager-pvb5: grey, as the Prompt selector draws it, not Ocean Blue
    it.each([
      ['stored without a color', undefined],
      ['stored with an empty color', '']
    ])('should be grey when the Category is %s, from the tokens in both modes', (_case, color) => {
      render(<CategoryBadge category={{ id: '1', name: 'Uncolored', ...(color === undefined ? {} : { color }) }} />);

      const badge = screen.getByText('Uncolored');
      for (const suffix of ['', '-dark']) {
        expect(badge.style.getPropertyValue(`--badge-bg${suffix}`)).toBe('color-mix(in srgb, var(--text-color-tertiary) 13%, transparent)');
        expect(badge.style.getPropertyValue(`--badge-fg${suffix}`)).toBe('var(--text-color-secondary)');
      }
    });
  });

  describe('Size', () => {
    // One size, the card footer's: the chip has no size to choose
    it('should render the small chip of a card footer', () => {
      render(<CategoryBadge category={{ id: '1', name: 'Test', color: '#3B82F6' }} />);

      expect(screen.getByText('Test')).toHaveClass('px-2.5', 'py-1', 'text-xs');
    });
  });

  describe('Accessibility', () => {
    const category: Category = { id: '1', name: 'Test Category', color: '#3B82F6' };

    // ARIA 1.2 prohibits aria-label on a plain span, so screen readers would ignore one: the name is its text
    it('should be read by its name', () => {
      render(<CategoryBadge category={category} />);

      const badge = screen.getByText('Test Category');
      expect(badge).not.toHaveAttribute('aria-label');
      expect(badge).not.toHaveAttribute('role');
    });

    // A badge that took focus would need a focus style (DESIGN_GUIDELINES, Accessibility): it is not a control
    it('should not be a control nor a Tab stop', async () => {
      const user = userEvent.setup();
      render(
        <>
          <button type="button">Before</button>
          <CategoryBadge category={category} />
          <button type="button">After</button>
        </>
      );

      expect(screen.getByText('Test Category')).not.toHaveAttribute('tabindex');
      expect(screen.queryByRole('button', { name: /Test Category/ })).not.toBeInTheDocument();

      await user.tab();
      expect(screen.getByRole('button', { name: 'Before' })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    });

    it('should give the whole name in its title, for a name cut by its ellipsis', () => {
      render(<CategoryBadge category={category} />);

      expect(screen.getByText('Test Category')).toHaveAttribute('title', 'Category: Test Category');
    });
  });

  describe('Custom Styling', () => {
    it('should accept custom className', () => {
      render(<CategoryBadge category={{ id: '1', name: 'Test', color: '#3B82F6' }} className="custom-class" />);

      expect(screen.getByText('Test')).toHaveClass('custom-class', 'truncate');
    });
  });
});
