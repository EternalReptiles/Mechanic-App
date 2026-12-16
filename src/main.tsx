import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { isNative } from './native';
import { liveUpdate } from './liveUpdate';
import './styles.css';
import { rememberReferral } from './pages/Refer';
import { keyboardFixes } from './keyboard';

rememberReferral();
keyboardFixes();

// The web app works offline through a service worker; the native app already has its files on the phone.
if (!isNative) registerSW({ immediate: true });
else void liveUpdate();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
