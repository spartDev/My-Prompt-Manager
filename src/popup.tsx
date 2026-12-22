import { createRoot } from 'react-dom/client';

import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { applyThemeCopy } from './contexts/ThemeContext';
import './popup.css';

// The theme's class before React's first commit, so no frame is drawn in another (My-Prompt-Manager-q813)
applyThemeCopy();

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}