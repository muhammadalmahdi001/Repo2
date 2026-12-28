// Laptop control: the AI draws any part in this browser, the paired laptop tests it, the AI explains it.
import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../ui/app.jsx';
import Viewer from '../viewer/Viewer.jsx';
import { KernelClient } from '../kernel/client.js';
import { streamAutodraw } from '../lib/api.js';
import { DOC_ACCEPT, extractText } from '../lib/docs.js';
import { saveBytes } from '../lib/download.js';
import { buildSheet, toSvg } from '@solvers/drawing.js';

const SIDES = ['x-min', 'x-max', 'y-min', 'y-max', 'z-min', 'z-max'];

export default function Laptop({ token }) {
  const { limits, ensureConsent } = useApp();
  const [laptop, setLaptop] = useState({});
  const [command, setCommand] = useState('');
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [docs, setDocs] = useState([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [part, setPart] = useState(null); // { script, step, svg, rows }
  const [load, setLoad] = useState({ fix: 'x-min', at: 'x-max', fx: 0, fy: 0, fz: -100 });
  const [waiting, setWaiting] = useState('');
  const [runs, setRuns] = useState(null);
  const viewer = useRef(null);
  const kernel = useRef(null);

  async function api(path, body, method = body ? 'POST' : 'GET') {
    const res = await fetch(`/api/laptop/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  }

  useEffect(() => () => kernel.current?.kill(null), []);
  useEffect(() => {
    let timer;
    let live = true;
    const poll = async () => {
      try {
        const s = await api('status');
        setLaptop(s);
        if (waiting && s.job?.id === waiting && ['done', 'failed'].includes(s.job.status)) {
          if (s.job.status === 'done') setRuns((await api(`files/${waiting}.json`)).result.runs);
          else setError(s.job.progress);
          setWaiting('');
        }
      } catch (e) {
        setError(e.message);
      }
      if (live) timer = setTimeout(poll, 2500);
    };
    poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [waiting]);

  async function build(script) {
    if (!(await ensureConsent())) throw new Error('Allow CADbook to run on this device to draw the part.');
    kernel.current?.kill(null);
    const k = (kernel.current = new KernelClient({
      createWorker: () => new Worker(new URL('../kernel/autodraw.worker.js', import.meta.url), { type: 'module' }),
      limits,
    }));
    const result = await k.call('runScript', [script]);
    const ids = result.parts.filter((p) => !p.hidden).map((p) => p.id);
    const scene = viewer.current?.scene;
    scene?.clear();
    for (const id of ids) scene?.addBody(await k.call('display', [id]));
    scene?.setView('iso');
    const sheet = buildSheet(await k.call('sheetData', [ids]));
    const step = await new Blob([await k.call('exportStep', [ids])]).text();
    setPart({ script, step, svg: toSvg(sheet, { bg: '#f2ead6', ink: '#1a140b', title: result.title }), rows: sheet.featureRows });
    setRuns(null);
  }

  // One chat for both jobs: the AI returns a program to draw or change, or an answer about the part.
  async function send(text) {
    if (!text.trim() || busy) return;
    setBusy('AI is working…');
    setError('');
    setInput('');
    let history = [...messages, { role: 'user', content: text }];
    setMessages(history);
    try {
      const facts = part && { drawingFeatures: part.rows, support: load, results: runs };
      const documents = [...docs, ...(facts ? [{ name: 'drawing and laptop results', text: JSON.stringify(facts) }] : [])];
      let script = part?.script ?? null;
      let failure = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const reply = await streamAutodraw(token, { messages: history.slice(-8), script, error: failure, documents }, () => {});
        history = [...history, { role: 'assistant', content: reply.message }];
        setMessages(history);
        if (!reply.script) break;
        try {
          setBusy('Drawing the part…');
          await build(reply.script);
          break;
        } catch (e) {
          script = reply.script;
          failure = e.message;
          if (attempt === 2) throw e;
          history = [...history, { role: 'user', content: 'That program failed. Fix it.' }];
        }
      }
    } catch (e) {
      setError(e.message);
    }
    setBusy('');
  }

  async function simulate() {
    setError('');
    setRuns(null);
    try {
      const { id } = await api('jobs', { type: 'converge', step: part.step, material: 's235', fix: [load.fix], load: [load.at], force: [load.fx, load.fy, load.fz].map(Number), pressure: 0, size: '' });
      setWaiting(id);
    } catch (e) {
      setError(e.message);
    }
  }

  const pair = () =>
    api('pair', {}).then(({ key }) => setCommand(`powershell -NoProfile -ExecutionPolicy Bypass -Command "$env:CADBOOK_KEY='${key}'; irm https://raw.githubusercontent.com/muhammadalmahdi001/Repo2/main/install.ps1 | iex"`), (e) => setError(e.message));
  const field = (key, label, options) => (
    <label>
      {label}{' '}
      {options ? (
        <select value={load[key]} onChange={(e) => setLoad({ ...load, [key]: e.target.value })}>
          {options.map((o) => <option key={o}>{o}</option>)}
        </select>
      ) : (
        <input type="number" style={{ width: 90 }} value={load[key]} onChange={(e) => setLoad({ ...load, [key]: e.target.value })} />
      )}
    </label>
  );

  return (
    <div style={{ height: '100%', overflow: 'auto', padding: 16, maxWidth: 1100, margin: '0 auto' }}>
      <div className="row">
        <a href="/" onClick={() => setTimeout(() => location.reload())}>← CADbook</a>
        <h2>Laptop</h2>
        <span className="muted">{laptop.online || laptop.job?.status === 'running' ? '● Connected' : '○ Not connected'}</span>
        <button className="small" onClick={pair}>Pair a laptop</button>
      </div>
      {command && (
        <div className="note">
          Paste this into cmd on your laptop. Keep it private.
          <textarea readOnly rows={3} style={{ width: '100%' }} value={command} />
        </div>
      )}
      {error && <div className="note" role="alert">{error}</div>}

      <div className="card">
        <h3>1. Draw with AI, or ask about the drawing</h3>
        {messages.map((m, i) => (
          <p key={i}><b>{m.role === 'user' ? 'You' : 'AI'}:</b> {m.content}</p>
        ))}
        <textarea rows={3} style={{ width: '100%' }} value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. A flange with 6 holes, or: explain this drawing" />
        <div className="row">
          <button disabled={Boolean(busy)} onClick={() => send(input)}>{busy || 'Send'}</button>
          <button className="small" disabled={!part || Boolean(busy)} onClick={() => send('Interpret this drawing: features, sizes, how to make it, and any laptop results. Do not change the part.')}>Interpret drawing</button>
          <label className="muted">
            Specification file{' '}
            <input type="file" accept={DOC_ACCEPT} onChange={async (e) => {
              const file = e.target.files[0];
              if (!file) return;
              try {
                const out = await extractText(file);
                setDocs([{ name: file.name, text: typeof out === 'string' ? out : out.text }]);
              } catch (x) {
                setError(x.message);
              }
            }} />
          </label>
        </div>
      </div>

      <div className="card">
        <h3>2. Part and drawing</h3>
        <div style={{ height: 360, position: 'relative' }}><Viewer ref={viewer} /></div>
        {part && (
          <>
            <img alt="Engineering drawing" style={{ width: '100%' }} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(part.svg)}`} />
            <div className="row">
              <button className="small" onClick={() => saveBytes(part.step, 'part.step', 'model/step')}>Download STEP</button>
              <button className="small" onClick={() => saveBytes(part.svg, 'drawing.svg', 'image/svg+xml')}>Download drawing</button>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h3>3. Strength test on the laptop (steel S235)</h3>
        <div className="row">
          {field('fix', 'Fixed side', SIDES)}
          {field('at', 'Loaded side', SIDES)}
          {field('fx', 'Force X (N)')}
          {field('fy', 'Y')}
          {field('fz', 'Z')}
          <button disabled={!part || Boolean(waiting)} onClick={simulate}>Run on laptop</button>
        </div>
        <label className="muted">
          Or test a STEP file{' '}
          <input type="file" accept=".step,.stp" onChange={async (e) => {
            const file = e.target.files[0];
            if (file) setPart({ script: null, step: await file.text(), svg: '', rows: [] });
          }} />
        </label>
        {waiting && <p>{laptop.job?.progress || 'Waiting for your laptop…'}</p>}
        {runs && (
          <table>
            <thead><tr><th>Elements</th><th>Max deflection (mm)</th><th>Max stress (MPa)</th></tr></thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.elements}><td>{r.elements}</td><td>{r.maxDisplacement.toFixed(3)}</td><td>{r.maxVonMises.toFixed(1)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
