import React, { useEffect, useState } from 'react';
import { clearSession, getConfig, loadSession, login, loginWithCode, register, saveSession, whoami } from './lib/api.js';
import { AppProvider, JobBar } from './ui/app.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Workspace from './pages/Workspace.jsx';

function useHash() {
  const [hash, setHash] = useState(globalThis.location.hash);
  useEffect(() => {
    const on = () => setHash(globalThis.location.hash);
    globalThis.addEventListener('hashchange', on);
    return () => globalThis.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export const go = (path) => {
  globalThis.location.hash = path;
};

export default function App() {
  const [config, setConfig] = useState(null);
  const [session, setSession] = useState(() => loadSession());
  const [checking, setChecking] = useState(Boolean(loadSession()));
  const hash = useHash();

  useEffect(() => {
    getConfig().then(setConfig).catch(() => setConfig({ offline: true, registration: 'open', accessCode: false }));
  }, []);

  useEffect(() => {
    if (!session) return setChecking(false);
    whoami(session.token)
      .catch((e) => {
        if (e.status === 401) {
          clearSession();
          setSession(null);
        }
      })
      .finally(() => setChecking(false));
    // only verify the stored session once, at start
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = (result) => {
    saveSession(result);
    setSession(result);
  };
  const signOut = () => {
    clearSession();
    setSession(null);
    go('#/');
  };

  if (checking || !config) return <div className="login"><img src="/logo.svg" alt="CADbook" /><p className="muted" style={{ textAlign: 'center' }}>Loading</p></div>;
  if (!session) return <Login config={config} onSession={finish} api={{ login, register, loginWithCode }} />;

  const match = /^#\/p\/([\w-]+)/.exec(hash);
  return (
    <AppProvider key={session.user.id} user={session.user}>
      <div className="app">
        <header className="top">
          <img src="/logo.svg" alt="CADbook" />
          <nav>
            <button className={!match ? 'on' : ''} onClick={() => go('#/')}>Projects</button>
            {match && <button className="on">Workspace</button>}
          </nav>
          <span className="who">{session.user.name}<button className="small" onClick={signOut}>Sign out</button></span>
        </header>
        <JobBar />
        {match ? <Workspace key={match[1]} projectId={match[1]} /> : <Dashboard config={config} />}
      </div>
    </AppProvider>
  );
}
