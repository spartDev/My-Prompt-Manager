import { type FC, useId } from 'react';

import { type Theme, useThemeContext } from '../../contexts/ThemeContext';

import SegmentedControl from './SegmentedControl';
import SettingsGroup from './SettingsGroup';
import SettingsRow from './SettingsRow';

const THEME_OPTIONS = [
  { value: 'light' as const, label: 'Light' },
  { value: 'dark' as const, label: 'Dark' },
  { value: 'system' as const, label: 'System' }
] as const;

const INTERFACE_MODE_OPTIONS = [
  { value: 'popup' as const, label: 'Popup' },
  { value: 'sidepanel' as const, label: 'Side panel' }
] as const;

interface AppearanceSectionProps {
  /**
   * The stored theme, once read: Settings shows its groups only then, so the control never shows a
   * theme the user did not choose (My-Prompt-Manager-67dy)
   */
  theme: Theme;
  interfaceMode: 'popup' | 'sidepanel';
  onInterfaceModeChange: (mode: 'popup' | 'sidepanel') => void;
  /**
   * The mode chosen is being saved: from the press until the save ends, or its failure's hold has
   * passed, and 3 s more after a save that worked (SettingsView)
   */
  interfaceModeChanging?: boolean;
}

/** The Appearance group: the theme, and how the toolbar icon opens the extension */
const AppearanceSection: FC<AppearanceSectionProps> = ({
  theme,
  interfaceMode,
  onInterfaceModeChange,
  interfaceModeChanging = false
}) => {
  const { setTheme } = useThemeContext();
  const themeLabelId = useId();
  const modeLabelId = useId();

  return (
    <SettingsGroup label="Appearance">
      {/* The theme saves on its own (ThemeContext), so a Settings save in progress does not lock it */}
      <SettingsRow
        label="Theme"
        labelId={themeLabelId}
        control={
          <SegmentedControl
            options={THEME_OPTIONS}
            value={theme}
            onChange={(value) => { void setTheme(value); }}
            labelledBy={themeLabelId}
          />
        }
      />
      {/* Locked while the mode chosen is saved, and no other save: it is stored under a key of its own, which
          no change of the Site settings writes (My-Prompt-Manager-6bvn); a save that fails frees it with a Notification */}
      <SettingsRow
        label="Open in"
        labelId={modeLabelId}
        control={
          <div className="flex items-center gap-2">
            {interfaceModeChanging && (
              <span
                data-testid="interface-mode-spinner"
                aria-hidden="true"
                className="size-3 text-accent border-2 border-current/30 border-t-current rounded-full animate-spin"
              />
            )}
            <SegmentedControl
              options={INTERFACE_MODE_OPTIONS}
              value={interfaceMode}
              onChange={onInterfaceModeChange}
              labelledBy={modeLabelId}
              locked={interfaceModeChanging}
            />
          </div>
        }
      />
    </SettingsGroup>
  );
};

export default AppearanceSection;
