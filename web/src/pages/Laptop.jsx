// Laptop control: the AI writes, the paired laptop draws, simulates and solves.
import React, { useEffect, useRef, useState } from 'react';
import { streamAutodraw } from '../lib/api.js';
import { saveBytes } from '../lib/download.js';

const SIDES = ['x-min', 'x-max', 'y-min', 'y-max', 'z-min', 'z-max'];
const MATERIALS = ['s235', 's355', 'ss304', 'al6061', 'al7075', 'ti64', 'brass'];
const KINDS = { static: 'Strength', modal: 'Vibration', buckling: 'Buckling', thermal: 'Heat' };
const SOLVE = 'Solve this, do not draw. Set "script" to a plain JavaScript program whose first line is //solve, using no imports, that calculates numerically and returns an object with the method, assumptions, steps and results with units. Problem: ';
const HIDE = new Set(['surface', 'points', 'disp', 'stress', 'triangles']);
const show = (value) => JSON.stringify(value, (k, v) => (HIDE.has(k) ? undefined : v), 2);

export default function Laptop({ token }) {
  const [laptop, setLaptop] = useState({});
  const [command, setCommand] = useState('');
  const [input, setInput] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [part, setPart] = useState(null); // { script, step, stl, svg, title }
  const [result, setResult] = useState('');
  const [setup, setSetup] = useState({ analysis: 'static', material: 's235', fix: 'x-min', at: 'x-max', fx: 0, fy: 0, fz: -100, hot: 100, cold: 20 });
  const script = useRef(null);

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

  useEffect(() => {
    let timer;
    let live = true;
    const poll = async () => {
      try {
        setLaptop(await api('status'));
      } catch (e) {
        setError(e.message);
      }
      if (live) timer = setTimeout(poll, 5000);
    };
    poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);

  // Queues a job on the laptop and waits for its result.
  async function onLaptop(request) {
    const { id } = await api('jobs', request);
    for (;;) {
      await new Promise((done) => setTimeout(done, 2000));
      const { job } = await api('status');
      if (job?.id !== id) throw new Error('The job was lost. Try again.');
      if (job.status === 'failed') throw new Error(job.progress);
      if (job.status === 'done') return (await api(`files/${id}.json`)).result;
      setBusy(job.status === 'queued' ? 'Waiting for your laptop…' : job.progress || 'Running on your laptop…');
    }
  }

  async function run(work) {
    setError('');
    setBusy('Working…');
    try {
      await work();
    } catch (e) {
      setError(e.message);
    }
    setBusy('');
  }

  async function write(content, current) {
    setBusy('AI is working…');
    const reply = await streamAutodraw(token, { messages: [{ role: 'user', content }], script: current }, () => {});
    setNote(reply.message);
    return reply.script;
  }

  const draw = () =>
    run(async () => {
      const next = await write(input, script.current);
      if (!next) return;
      const drawn = await onLaptop({ type: 'draw', script: next });
      script.current = next;
      setPart({ ...drawn, script: next });
      setResult('');
    });

  // The AI writes the calculation; the laptop runs it in a sandbox.
  const solve = () =>
    run(async () => {
      const next = await write(SOLVE + input, null);
      if (!next) return;
      if (!next.startsWith('//solve')) throw new Error('The AI did not return a calculation. Try wording it again.');
      const out = await onLaptop({ type: 'draw', script: next });
      setResult(`${show(out.answer)}\n\nProgram used:\n${next}`);
    });

  const simulate = () =>
    run(async () => {
      const out = await onLaptop({ type: 'converge', analysis: setup.analysis, material: setup.material, step: part.step, fix: [setup.fix], load: [setup.at], force: [setup.fx, setup.fy, setup.fz].map(Number), pressure: 0, hot: setup.hot, cold: setup.cold, size: '' });
      setResult(show(out));
    });

  const explain = () =>
    run(async () => {
      await write(`Explain this drawing and these laptop results in plain words. Do not draw or change anything.\nSetup: ${JSON.stringify(setup)}\nResults: ${result.slice(0, 6000)}`, script.current);
    });

  const pair = () =>
    api('pair', {}).then(({ key }) => setCommand(`powershell -NoProfile -ExecutionPolicy Bypass -Command "$env:CADBOOK_KEY='${key}'; irm https://raw.githubusercontent.com/muhammadalmahdi001/Repo2/main/install.ps1 | iex"`), (e) => setError(e.message));

  const choose = (key, label, options) => (
    <label>
      {label}{' '}
      <select value={setup[key]} onChange={(e) => setSetup({ ...setup, [key]: e.target.value })}>
        {options.map((o) => <option key={o} value={o}>{KINDS[o] ?? o}</option>)}
      </select>
    </label>
  );
  const number = (key, label) => (
    <label>
      {label}{' '}
      <input type="number" style={{ width: 80 }} value={setup[key]} onChange={(e) => setSetup({ ...setup, [key]: e.target.value })} />
    </label>
  );
  const loaded = ['static', 'buckling'].includes(setup.analysis);

  return (
    <div style={{ height: '100%', overflow: 'auto', padding: 16, maxWidth: 1000, margin: '0 auto' }}>
      <div className="row">
        <a href="/" onClick={() => setTimeout(() => location.reload())}>← CADbook</a>
        <h2>Laptop</h2>
        <span className="muted">{laptop.online || laptop.job?.status === 'running' ? '● Connected' : '○ Not connected'}</span>
        <button className="small" onClick={pair}>Pair or update laptop</button>
      </div>
      {command && (
        <div className="note">
          Paste this into cmd on your laptop. Keep it private.
          <textarea readOnly rows={3} style={{ width: '100%' }} value={command} />
        </div>
      )}
      {error && <div className="note" role="alert">{error}</div>}
      {busy && <div className="note">{busy}</div>}

      <div className="card">
        <h3>1. Draw or solve</h3>
        <textarea rows={3} style={{ width: '100%' }} value={input} onChange={(e) => setInput(e.target.value)} placeholder="A part to draw or change, or a problem to solve" />
        <div className="row">
          <button disabled={Boolean(busy) || !input.trim()} onClick={draw}>Draw on laptop</button>
          <button disabled={Boolean(busy) || !input.trim()} onClick={solve}>Solve on laptop</button>
          <button className="small" disabled={Boolean(busy) || !(part || result)} onClick={explain}>Explain</button>
        </div>
        {note && <p>{note}</p>}
      </div>

      <div className="card">
        <h3>2. Simulate on laptop</h3>
        {part?.svg && (
          <>
            <img alt={part.title} style={{ width: '100%', background: '#fff' }} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(part.svg)}`} />
            <div className="row">
              <button className="small" onClick={() => saveBytes(part.svg, 'drawing.svg', 'image/svg+xml')}>Drawing</button>
              <button className="small" onClick={() => saveBytes(part.step, 'model.step', 'model/step')}>STEP</button>
              <button className="small" onClick={() => saveBytes(Uint8Array.from(atob(part.stl), (c) => c.charCodeAt(0)), 'model.stl', 'model/stl')}>STL</button>
            </div>
          </>
        )}
        <label className="muted">
          Or use a STEP file{' '}
          <input type="file" accept=".step,.stp" onChange={async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            script.current = null;
            setPart({ step: await file.text() });
          }} />
        </label>
        <div className="row">
          {choose('analysis', 'Test', Object.keys(KINDS))}
          {choose('material', 'Material', MATERIALS)}
          {choose('fix', setup.analysis === 'thermal' ? 'Cold side' : 'Fixed side', SIDES)}
          {setup.analysis !== 'modal' && choose('at', setup.analysis === 'thermal' ? 'Hot side' : 'Loaded side', SIDES)}
          {loaded && number('fx', 'Force X (N)')}
          {loaded && number('fy', 'Y')}
          {loaded && number('fz', 'Z')}
          {setup.analysis === 'thermal' && number('hot', 'Hot °C')}
          {setup.analysis === 'thermal' && number('cold', 'Cold °C')}
          <button disabled={!part || Boolean(busy)} onClick={simulate}>Run on laptop</button>
        </div>
        {result && <pre style={{ whiteSpace: 'pre-wrap' }}>{result}</pre>}
      </div>
    </div>
  );
}
