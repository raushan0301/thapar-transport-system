import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import warmUpApi from './utils/warmUpApi';

warmUpApi();
sessionStorage.removeItem('ttms-main-tries'); // this file has arrived, see public/index.html

// Scrolling the page with the mouse over a number box must not change the number, for example a
// rate or a meter reading: the box lets go, and the page scrolls
document.addEventListener('wheel', ({ target }) => {
  if (target.type === 'number' && target === document.activeElement) target.blur();
}, { passive: true, capture: true });

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Makes the site installable as an app (home screen icon, full screen)
if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
