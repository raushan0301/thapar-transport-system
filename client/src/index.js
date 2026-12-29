import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import warmUpApi from './utils/warmUpApi';

warmUpApi();
sessionStorage.removeItem('ttms-main-tries'); // this file has arrived, see public/index.html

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
