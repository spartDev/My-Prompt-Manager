import type { FC, ReactNode } from 'react';
import { createContext, useContext } from 'react';

import { applyThemeCopy, type Theme, useTheme } from '../hooks/useTheme';

export type { Theme };
// Each page's entry calls it before createRoot (My-Prompt-Manager-q813)
export { applyThemeCopy };

interface ThemeContextType {
  /** The theme stored; null until it is read (useTheme), which Settings waits for */
  theme: Theme | null;
  /** The theme the page is drawn in: the copy's, or the system's, until the stored theme is read (useTheme) */
  resolvedTheme: 'light' | 'dark';
  setTheme: (theme: Theme) => Promise<void>;
  toggleTheme: () => Promise<void>;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

interface ThemeProviderProps {
  children: ReactNode;
}

export const ThemeProvider: FC<ThemeProviderProps> = ({ children }) => {
  const themeValues = useTheme();

  return (
    <ThemeContext.Provider value={themeValues}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useThemeContext = (): ThemeContextType => {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useThemeContext must be used within a ThemeProvider');
  }
  return context;
};