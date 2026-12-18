import React, { useState } from 'react';
import { Icon, BlueprintArt } from '../ui/icons.jsx';

export default function Login({ config, onSession, api }) {
  const modes = [];
  if (config.registration !== 'closed') modes.push(['register', 'Create account']);
  modes.unshift(['signin', 'Sign in']);
  if (config.accessCode) modes.push(['code', 'Access code']);
  const [mode, setMode] = useState('signin');
  const [form, setForm] = useState({ name: '', email: '', password: '', code: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result =
        mode === 'register' ? await api.register(form) : mode === 'code' ? await api.loginWithCode({ name: form.name, code: form.code }) : await api.login(form);
      onSession(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-brand">
        <div className="auth-art"><BlueprintArt /></div>
        <div className="logo" role="img" aria-label="CADbook" />
        <div className="pitch">
          <h1>Design anything. <em>Just describe it.</em></h1>
          <p className="lead">CADbook turns a description or a specification into a 3D model and an engineering drawing.</p>
          <ul className="auth-points">
            <li><Icon name="sparkle" />AI that writes real CAD, for any object</li>
            <li><Icon name="upload" />Upload PDF or Word specifications</li>
            <li><Icon name="chip" />Heavy work runs on your own device</li>
          </ul>
        </div>
        <span />
      </div>
      <div className="auth-form"><div className="auth-card">
      <h2>{mode === 'register' ? 'Create your account' : 'Welcome back'}</h2>
      <div className="seg block" style={{ margin: '14px 0' }}>
        {modes.map(([id, text]) => (
          <button key={id} className={mode === id ? 'on' : ''} type="button" onClick={() => { setMode(id); setError(''); }}>{text}</button>
        ))}
      </div>
      <form className="card" onSubmit={submit}>
        {(mode === 'register' || mode === 'code') && (
          <label>Name<input value={form.name} onChange={set('name')} autoComplete="name" required maxLength={60} /></label>
        )}
        {mode !== 'code' && (
          <>
            <label>Email<input type="email" value={form.email} onChange={set('email')} autoComplete="email" required /></label>
            <label>Password<input type="password" value={form.password} onChange={set('password')} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required minLength={mode === 'register' ? 8 : 1} /></label>
          </>
        )}
        {mode === 'code' && <label>Access code<input type="password" value={form.code} onChange={set('code')} required /></label>}
        {error && <div className="err">{error}</div>}
        <div className="row"><button className="on" disabled={busy}>{busy ? 'Please wait' : mode === 'register' ? 'Create account' : 'Continue'}</button></div>
        {config.persistentAccounts === false && mode !== 'code' && (
          <p className="muted">This server keeps accounts in memory only, so they may need to be created again after the server restarts. Your projects stay in your own browser.</p>
        )}
        {config.offline && <p className="muted">The login server could not be reached.</p>}
      </form>
      <p className="muted">CADbook runs CAD and simulation on your own device. The server only hosts this app and checks your login.</p>
      </div></div>
    </div>
  );
}
