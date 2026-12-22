import React from 'react';
import ReactDOM from 'react-dom/client';

import App from './App';
import { applyThemeCopy } from './contexts/ThemeContext';
import './popup.css';
import './sidepanel.css';

// The theme's class before React's first commit, so no frame is drawn in another (My-Prompt-Manager-q813)
applyThemeCopy();

const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <App context="sidepanel" />
    </React.StrictMode>
  );
}