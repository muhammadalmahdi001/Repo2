import React, { useRef, useState } from 'react';
import { laptopApi } from '../kernel/laptop.js';
import { saveBytes } from '../lib/download.js';

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export default function FreeCadPanel() {
  const [ask, setAsk] = useState('');
  const [author, setAuthor] = useState('');
  const [checker, setChecker] = useState('Dr. E. Cheruiyot');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState(null);
  const previous = useRef(null);

  async function draw() {
    setBusy(true);
    try {
      if (!(await laptopApi('status')).online) throw new Error('Your laptop is not connected.');
      setStatus('The AI is planning…');
      const plan = await laptopApi('plan', { request: ask, previous: previous.current });
      const { id } = await laptopApi('jobs', { type: 'freecad', title: plan.title, author, checker, steps: plan.steps, parts: plan.parts, notes: plan.notes });
      for (;;) {
        await new Promise((done) => setTimeout(done, 1500));
        const { job } = await laptopApi('status');
        if (job?.id !== id) throw new Error('The job was lost. Try again.');
        if (job.status === 'failed') throw new Error(job.progress);
        if (job.status === 'done') break;
        setStatus(job.progress || 'Waiting for your laptop…');
      }
      const { result } = await laptopApi(`files/${id}.json`);
      previous.current = { title: plan.title, steps: plan.steps, parts: plan.parts, notes: plan.notes };
      setMade(result);
      setStatus(`${plan.message} ${result.warning ?? ''}`);
    } catch (error) {
      setStatus(error.message);
    }
    setBusy(false);
  }

  return (
    <details className="note">
      <summary>Draw in FreeCAD on your laptop</summary>
      <textarea rows={2} style={{ width: '100%' }} value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="What to draw or change, with sizes in mm" />
      <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Name for the title block" />{' '}
      <input value={checker} onChange={(e) => setChecker(e.target.value)} placeholder="Checked by" />{' '}
      <button className="small" disabled={busy || !ask.trim()} onClick={draw}>Draw in FreeCAD</button>{' '}
      {previous.current && <button className="small" disabled={busy} onClick={() => { previous.current = null; setMade(null); setStatus(''); }}>New design</button>}{' '}
      {made && (
        <>
          <button className="small" onClick={() => saveBytes(bytes(made.fcstd), 'model.FCStd', 'application/octet-stream')}>FreeCAD file</button>{' '}
          <button className="small" onClick={() => saveBytes(made.step, 'model.step', 'model/step')}>STEP</button>{' '}
          {made.pdf && <button className="small" onClick={() => saveBytes(bytes(made.pdf), 'drawing.pdf', 'application/pdf')}>Drawing PDF</button>}
        </>
      )}
      {status && <p>{status}</p>}
    </details>
  );
}
