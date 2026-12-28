// Solver: type a problem, the AI writes the calculation, the paired laptop runs it.
import React, { useState } from 'react';
import { streamAutodraw } from '../lib/api.js';

const SOLVE = 'Solve this, do not draw. Set "script" to a plain JavaScript program whose first line is //solve, using no imports, that calculates numerically and returns an object with the keys method (string), assumptions (array), steps (array of strings) and results (array of {quantity, value, unit}). Problem: ';
const EXAMPLES = [
  'Max deflection of a 2 m simply supported steel beam, 50 x 100 mm, with 5 kN at mid-span',
  'Power transmitted by a 40 mm shaft at 900 rpm with 45 MPa allowable shear stress',
  'Crank angle 0 to 360 deg: output angle of a four-bar with links 200, 80, 180, 160 mm',
];
const words = (key) => key.replace(/([a-z])([A-Z])|_/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

// Lists of records become tables, so results read like a report instead of raw data.
function Value({ value }) {
  if (Array.isArray(value)) {
    if (value.length && value.every((v) => v && typeof v === 'object' && !Array.isArray(v))) {
      const keys = [...new Set(value.flatMap(Object.keys))];
      return (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', textAlign: 'left' }}>
            <thead><tr>{keys.map((k) => <th key={k}>{words(k)}</th>)}</tr></thead>
            <tbody>{value.map((row, i) => <tr key={i}>{keys.map((k) => <td key={k}><Value value={row[k]} /></td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    }
    return <ol>{value.map((v, i) => <li key={i}><Value value={v} /></li>)}</ol>;
  }
  if (value && typeof value === 'object') return Object.entries(value).map(([k, v]) => <div key={k}><b>{words(k)}: </b><Value value={v} /></div>);
  return typeof value === 'number' ? Number(value.toPrecision(6)) : String(value ?? '');
}

export default function Solver({ token }) {
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [history, setHistory] = useState([]);

  async function api(path, body) {
    const res = await fetch(`/api/laptop/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  }

  async function solve() {
    setError('');
    setStatus('AI is writing the calculation…');
    try {
      if (!(await api('status')).online) throw new Error('Your laptop is not connected. Start the laptop agent first.');
      const reply = await streamAutodraw(token, { messages: [{ role: 'user', content: SOLVE + problem }], script: null }, () => {});
      if (!reply.script?.startsWith('//solve')) throw new Error(reply.message || 'No calculation came back.');
      const { id } = await api('jobs', { type: 'draw', script: reply.script });
      setStatus('Running on your laptop…');
      for (;;) {
        await new Promise((done) => setTimeout(done, 2000));
        const { job } = await api('status');
        if (job?.id !== id) throw new Error('The job was lost. Try again.');
        if (job.status === 'failed') throw new Error(job.progress);
        if (job.status === 'done') break;
      }
      const { result } = await api(`files/${id}.json`);
      setHistory((h) => [{ id, problem, answer: result.answer, note: reply.message, script: reply.script }, ...h]);
    } catch (e) {
      setError(e.message);
    }
    setStatus('');
  }

  return (
    <div style={{ maxWidth: 900, margin: '0 auto', padding: 16 }}>
      <h2>Solver</h2>
      <div className="card">
        <textarea rows={4} style={{ width: '100%' }} value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="Describe the problem, with values and units" />
        <div className="row">
          {EXAMPLES.map((x) => <button key={x} className="small" onClick={() => setProblem(x)}>{x.slice(0, 32)}…</button>)}
        </div>
        <button disabled={Boolean(status) || !problem.trim()} onClick={solve}>{status || 'Solve on laptop'}</button>
      </div>
      {error && <div className="note" role="alert">{error}</div>}
      {history.map((item) => (
        <div className="card" key={item.id}>
          <h3>{item.problem}</h3>
          <p className="muted">{item.note}</p>
          <Value value={item.answer} />
          <details><summary>Program the laptop ran</summary><pre style={{ whiteSpace: 'pre-wrap' }}>{item.script}</pre></details>
        </div>
      ))}
    </div>
  );
}
