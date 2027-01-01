import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installCursorDot, installMagnet } from './lib/pointerFx';
import './index.css';

installMagnet();
installCursorDot();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
