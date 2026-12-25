import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './styles/site.css';
import './styles/homeScreen.css';
import { App } from './App';
import { openLastScreen } from './lib/homeScreen';
import { fetchFirstPart } from './parts';

openLastScreen();
fetchFirstPart();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
