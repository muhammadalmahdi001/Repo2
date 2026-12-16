import React, { useState } from 'react';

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
    <div className="login">
      <img src="/logo.svg" alt="CADbook" />
      <div className="tabs">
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
    </div>
  );
}
