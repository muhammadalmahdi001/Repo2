import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import Laptop from './pages/Laptop.jsx';
import Solver from './pages/Solver.jsx';
import { AppProvider } from './ui/app.jsx';
import { loadSession } from './lib/api.js';
import './styles.css';

// #/laptop has its own shell. Signed-out visitors get the normal sign-in screen first.
const session = location.hash.startsWith('#/laptop') && loadSession();
window.addEventListener('hashchange', () => location.hash.startsWith('#/laptop') !== Boolean(session) && loadSession() && location.reload());

function Shell() {
  const [hash, setHash] = React.useState(location.hash);
  React.useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const solving = hash === '#/laptop/solver';
  // Both pages stay mounted, so switching tabs keeps your work.
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <nav className="row" style={{ padding: '0 16px' }}>
        <a href="#/laptop">Draw and simulate</a>
        <a href="#/laptop/solver">Solver</a>
      </nav>
      <div style={{ flex: 1, minHeight: 0, display: solving ? 'none' : 'block' }}><Laptop token={session.token} /></div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: solving ? 'block' : 'none' }}><Solver token={session.token} /></div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  session ? (
    <AppProvider user={session.user}>
      <Shell />
    </AppProvider>
  ) : (
    <App />
  )
);
