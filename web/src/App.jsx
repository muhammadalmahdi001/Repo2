import Laptop from './pages/Laptop.jsx';
import Solver from './pages/Solver.jsx';
import LaptopStatus from './ui/LaptopStatus.jsx';
import FreeCadPanel from './ui/FreeCadPanel.jsx';
import React, { useEffect, useState } from 'react';
import { clearSession, getConfig, loadSession, login, loginWithCode, register, saveSession, whoami } from './lib/api.js';
import { detectDevice } from './lib/local.js';
import { AppProvider, JobBar } from './ui/app.jsx';
import Login from './pages/Login.jsx';
import Home from './pages/Home.jsx';
import Projects from './pages/Projects.jsx';
import AutoDraw from './pages/AutoDraw.jsx';
import Library from './pages/Library.jsx';
import Simulate from './pages/Simulate.jsx';
import Device from './pages/Device.jsx';
import EngineeringAsk from './pages/EngineeringAsk.jsx';
import { Icon } from './ui/icons.jsx';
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
  const [seed, setSeed] = useState(null);
  const [device, setDevice] = useState({ kind: 'browser', solver: false });
  const hash = useHash();

  useEffect(() => {
    getConfig().then(setConfig).catch(() => setConfig({ offline: true, registration: 'open', accessCode: false }));
    detectDevice().then(setDevice);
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

  if (checking || !config) return <div className="auth-form" style={{ height: '100%' }}><p className="muted">Loading</p></div>;
  if (!session) return <Login config={config} onSession={finish} api={{ login, register, loginWithCode }} />;

  const match = /^#\/p\/([\w-]+)/.exec(hash);
  const route = match ? 'workspace' : (/^#\/(\w+)/.exec(hash)?.[1] ?? 'home');
  // On a laptop with the Python solver running, a Solver entry opens the full solver pages.
  const NAV = [
    ['home', 'home', 'Home'],
    ['ask', 'wand', 'Ask'],
    ['autodraw', 'ruler', 'Draw'],
    ['projects', 'folder', 'Projects'],
    ['simulate', 'chip', 'Simulate'],
    ['library', 'library', 'Library'],
    ['solver', 'chip', 'Solver'],
    ['device', 'info', 'Settings'],
  ];
  const openExample = (ex) => {
    setSeed(ex);
    go('#/autodraw');
  };
  const initials = session.user.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const page =
    route === 'workspace' ? <Workspace key={match[1]} projectId={match[1]} /> :
    route === 'ask' ? <EngineeringAsk config={config} /> :
    route === 'autodraw' ? <AutoDraw config={config} seed={seed} onSeedUsed={() => setSeed(null)} /> :
    route === 'projects' ? <Projects /> :
    route === 'simulate' ? <><Simulate /><Laptop token={session.token} embedded /></> :
    route === 'solver' ? <Solver token={session.token} /> :
    route === 'library' ? <Library onOpen={openExample} /> :
    route === 'device' ? <Device config={config} /> :
    <Home config={config} />;
  const deviceLabel =
    device.kind === 'laptop'
      ? device.solver ? 'Laptop with Python solver' : 'Laptop, Python solver not running'
      : device.kind === 'android' ? 'Android, in the browser' : 'In the browser';
  return (
    <AppProvider key={session.user.id} user={session.user}>
      <div className="shell">
        <aside className="nav">
          <div className="logo brand" role="img" aria-label="CADbook" />
          <nav className="nav-list">
            {NAV.map(([id, icon, label, href]) => (
              <a key={id} href={href ?? (id === 'home' ? '#/' : `#/${id}`)} className={`item ${route === id || (route === 'workspace' && id === 'projects') ? 'on' : ''}`}><Icon name={icon} />{label}</a>
            ))}
          </nav>
          <div className="spacer" />
          <div className="nav-foot">
            <div className="muted" style={{ fontSize: 12, padding: '0 4px 6px' }}>{deviceLabel}</div>
            <div className="userchip"><div className="avatar">{initials}</div><div className="grow"><b>{session.user.name}</b></div></div>
            <button className="small" onClick={signOut}><Icon name="signout" size={16} />Sign out</button>
          </div>
        </aside>
        <div className="main">
          <JobBar />
          {(route === 'autodraw' || route === 'device') && <LaptopStatus />}
          {route === 'autodraw' && <FreeCadPanel />}
          {route === 'simulate' && device.solver && (
            <div className="note" style={{ margin: '12px 16px 0' }}>
              This laptop has the Python solver. For full 3D analysis, thermal stress and sizing, open the <a href="/solver">Solver</a>, <a href="/thermal">Thermal</a> or <a href="/design">Design</a> page.
            </div>
          )}
          {route === 'simulate' && device.kind === 'laptop' && !device.solver && (
            <div className="note" style={{ margin: '12px 16px 0' }}>
              The Python solver is not running on this laptop, so only the in-browser checks are available. Start it with start-windows.bat.
            </div>
          )}
          <div className="content">{page}</div>
          <nav className="tabbar" style={{ gridTemplateColumns: "repeat(6, 1fr)" }}>
            {NAV.slice(0, 6).map(([id, icon, label]) => <a key={id} href={id === 'home' ? '#/' : `#/${id}`} className={route === id ? 'on' : ''}><Icon name={icon} /><span>{label}</span></a>)}
          </nav>
        </div>
      </div>
    </AppProvider>
  );
}
