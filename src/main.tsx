import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Shared styles come first so each screen's own stylesheet can override them.
import './styles/global.css';
import './styles/app.css';
import { App } from './app/App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
