/**
 * CategoryBadge Component
 *
 * The Category chip of a Library card: a pale tint of the Category's color with text in that color,
 * AA-compliant in light and dark mode (getSoftBadgeColors). Display only: it is not a control.
 *
 * Usage:
 *   <CategoryBadge category={category} size="sm" />
 */

import type { CSSProperties, FC } from 'react';

import { DEFAULT_CATEGORY_COLOR, getSoftBadgeColors } from '../constants/colors';
import type { Category } from '../types';
import { cn } from '../utils/cn';

interface CategoryBadgeProps {
  /** Category object with name and optional color */
  category: Category;
  /** Size of the badge */
  size?: 'sm' | 'md';
  /** Additional CSS classes */
  className?: string;
}

export const CategoryBadge: FC<CategoryBadgeProps> = ({
  category,
  size = 'sm',
  className = ''
}) => {
  const color = category.color || DEFAULT_CATEGORY_COLOR;
  const light = getSoftBadgeColors(color, 'light');
  const dark = getSoftBadgeColors(color, 'dark');
  const softStyle = {
    '--badge-bg': light.background,
    '--badge-fg': light.text,
    '--badge-bg-dark': dark.background,
    '--badge-fg-dark': dark.text
  } as CSSProperties;

  // A block container (inline-block), not a flex one: a flex container never draws the ellipsis of
  // `truncate`, so a long name was cut mid-letter (My-Prompt-Manager-n4bu)
  return (
    <span
      className={cn(
        'inline-block max-w-full truncate align-middle rounded-full font-semibold transition-all duration-200',
        size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1 text-sm',
        'bg-[var(--badge-bg)] text-[var(--badge-fg)] dark:bg-[var(--badge-bg-dark)] dark:text-[var(--badge-fg-dark)]',
        className
      )}
      style={softStyle}
      title={`Category: ${category.name}`}
    >
      {category.name}
    </span>
  );
};

export default CategoryBadge;
