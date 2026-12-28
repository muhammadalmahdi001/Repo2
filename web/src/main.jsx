import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import Laptop from './pages/Laptop.jsx';
import { AppProvider } from './ui/app.jsx';
import { loadSession } from './lib/api.js';
import './styles.css';

// #/laptop has its own shell. Signed-out visitors get the normal sign-in screen first.
const session = location.hash.startsWith('#/laptop') && loadSession();
window.addEventListener('hashchange', () => location.hash.startsWith('#/laptop') !== Boolean(session) && loadSession() && location.reload());

createRoot(document.getElementById('root')).render(
  session ? (
    <AppProvider user={session.user}>
      <Laptop token={session.token} />
    </AppProvider>
  ) : (
    <App />
  )
);
