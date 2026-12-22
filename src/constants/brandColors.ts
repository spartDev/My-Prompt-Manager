/**
 * Platform Brand Colors Configuration
 * 
 * Centralized configuration for platform-specific brand colors used in UI components.
 * This provides type-safe, maintainable color schemes for each supported platform.
 * 
 * Brand colors are defined directly on PlatformDefinition.brandColors so that
 * each platform remains the single source of truth for its UI styling.
 */

import { getPlatformByHostname } from '../config/platforms';
import { PLATFORM_LOGO_FORCED_COLORS } from '../theme/forcedColors';

/**
 * Brand color scheme for platform UI elements
 */
export interface BrandColorScheme {
  /** CSS classes for enabled state */
  enabled: string;
  /** CSS classes for disabled state */
  disabled: string;
}

/**
 * Disabled state shared by every site, Platform or custom: it is not brand data
 */
const DISABLED_STATE = 'bg-muted text-tertiary';

/**
 * Enabled colors of a custom or unrecognized site
 */
const DEFAULT_ENABLED = 'bg-accent-subtle text-accent';

/**
 * Get brand colors for a given hostname
 *
 * A Platform's are kept in forced colors (PLATFORM_LOGO_FORCED_COLORS); the tokens of a custom site are
 * forced as every token is, its initial with them.
 *
 * @param hostname - The platform hostname (e.g., 'claude.ai')
 * @returns The platform's brand color when enabled (the accent for custom sites), and the shared disabled state
 */
export const getBrandColors = (hostname: string): BrandColorScheme => {
  const brand = getPlatformByHostname(hostname)?.brandColors?.enabled;
  return {
    enabled: brand ? `${brand} ${PLATFORM_LOGO_FORCED_COLORS}` : DEFAULT_ENABLED,
    disabled: DISABLED_STATE
  };
};

