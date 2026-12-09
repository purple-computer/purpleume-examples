import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { Family } from './Family';
import './style.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Family />
  </StrictMode>,
);
