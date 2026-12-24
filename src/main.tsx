import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './styles/site.css';
import './styles/homeScreen.css';
import App from './App';
import { openLastScreen } from './lib/homeScreen';

openLastScreen();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
