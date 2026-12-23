import type { FC } from 'react';

import { FILL_EDGE_FORCED_COLORS } from '../../../theme/forcedColors';

export interface ChartTooltipProps {
  /** What the hovered bar stands for, in words: a date, a time of day */
  label: string;
  /** The hovered bar's Insertions */
  count: number;
}

/**
 * The tooltip of the Analytics charts: a dark pill like the hero, the hovered bar's label and its
 * Insertions. In forced colors, which force its fill to Canvas, a 1px edge in CanvasText keeps its shape.
 */
const ChartTooltip: FC<ChartTooltipProps> = ({ label, count }) => (
  <div
    data-testid="chart-tooltip"
    className={`px-3 py-1.5 rounded-full bg-inverse shadow-md text-[11.5px] font-bold text-on-inverse-strong whitespace-nowrap ${FILL_EDGE_FORCED_COLORS}`}
  >
    <span className="font-semibold text-on-inverse">{label}</span>
    {' '}
    {String(count)} {count === 1 ? 'use' : 'uses'}
  </div>
);

export default ChartTooltip;
