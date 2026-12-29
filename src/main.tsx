import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// TV screens only show the timer, so leave them as a plain web page.
const isTVMode = new URLSearchParams(window.location.search).get('mode') === 'tv';

if (import.meta.env.PROD && !isTVMode && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`)
    .catch((error) => console.error('Service worker registration failed:', error));
}
