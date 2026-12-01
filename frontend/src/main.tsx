import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { keepFresh } from './lib/pwa';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from index.html');

keepFresh();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
