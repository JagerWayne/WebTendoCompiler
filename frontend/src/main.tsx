import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { PinGate } from './components/PinGate';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PinGate>
      <App />
    </PinGate>
  </StrictMode>,
);
