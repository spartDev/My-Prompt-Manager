import React, { useCallback } from 'react';
import ReactDOM from 'react-dom/client';

import { AnalyticsDashboard } from './components/analytics';
import ErrorBoundary from './components/ErrorBoundary';
import { applyThemeCopy, ThemeProvider } from './contexts/ThemeContext';
import './popup.css';

// The theme's class before React's first commit, so no frame is drawn in another (My-Prompt-Manager-q813)
applyThemeCopy();

/**
 * Analytics page wrapper
 */
function AnalyticsPage(): React.ReactElement {
  const handleBack = useCallback((): void => {
    // Close the tab when back is clicked
    window.close();
  }, []);

  return (
    <AnalyticsDashboard onBack={handleBack} />
  );
}

const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        <ThemeProvider>
          <AnalyticsPage />
        </ThemeProvider>
      </ErrorBoundary>
    </React.StrictMode>
  );
}
