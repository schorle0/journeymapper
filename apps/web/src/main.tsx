// First, before the model builds its schemas: the app's CSP refuses the eval Zod would probe for.
import '@journeymapper/model/csp';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import { App } from './App';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('The page has no element with the id "root" to render the app into.');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
