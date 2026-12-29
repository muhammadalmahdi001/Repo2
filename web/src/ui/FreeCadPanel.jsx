import React, { useEffect, useRef, useState } from 'react';
import { laptopApi, planStream } from '../kernel/laptop.js';
import { saveBytes } from '../lib/download.js';

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export default function FreeCadPanel() {
  const [ask, setAsk] = useState('');
  const [author, setAuthor] = useState('');
  const [checker, setChecker] = useState('Dr. E. Cheruiyot');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState(null);
  const [reg, setReg] = useState('');
  const [report, setReport] = useState('');
  const previous = useRef(null);
  const [log, setLog] = useState([]);
  const [thinking, setThinking] = useState('');
  const [view, setView] = useState(null);
  const running = useRef(null);
  const thoughts = useRef(null);

  useEffect(() => {
    const box = thoughts.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [thinking]);

  const say = (line) => setLog((lines) => [...lines, line]);

  // The exact-format report: the laptop builds the PDF and attaches the FreeCAD sheets.
  async function makePdf() {
    setBusy(true);
    try {
      if (!author.trim() || !reg.trim()) throw new Error('Enter your name and registration number.');
      setStatus('The AI is writing the report…');
      const { title, steps, parts, notes } = previous.current;
      const { text } = await laptopApi('report', { title, script: JSON.stringify({ steps, parts, notes }), brief: ask });
      const { id } = await laptopApi('jobs', { type: 'report', name: author, reg, lecturer: checker, title, text });
      for (;;) {
        await new Promise((done) => setTimeout(done, 1500));
        const { job } = await laptopApi('status');
        if (job?.id !== id) throw new Error('The job was lost. Try again.');
        if (job.status === 'failed') throw new Error(job.progress);
        if (job.status === 'done') break;
        setStatus(job.progress || 'Waiting for your laptop…');
      }
      saveBytes(bytes((await laptopApi(`files/${id}.json`)).result.pdf), 'report.pdf', 'application/pdf');
      setStatus('Report downloaded. Check every dimension and calculation.');
    } catch (error) {
      setStatus(error.message);
    }
    setBusy(false);
  }

  // Reads the plan as the AI writes it. Each finished part goes to FreeCAD at once.
  async function draw() {
    const stop = new AbortController();
    running.current = stop;
    setBusy(true);
    setLog([]);
    setThinking('');
    setView(null);
    setMade(null);
    setReport('');
    const plan = { title: 'Drawing', steps: [], parts: {}, notes: [], thinking: '', request: ask };
    const last = previous.current;
    if (last?.unfinished) Object.assign(plan, { thinking: last.thinking, request: last.request });
    let id = null;
    let shot = 0;
    let watching = true;
    let failed = null;
    const send = async (item) => laptopApi('feed', { id, item });

    // Follows what FreeCAD is doing while the AI is still writing.
    async function watch() {
      while (watching && !stop.signal.aborted) {
        await new Promise((done) => setTimeout(done, 1500));
        if (!id) continue;
        const { job } = await laptopApi(`status?shot=${shot}`);
        if (job?.id !== id) throw new Error('The job was lost. Try again.');
        if (job.status === 'failed') throw new Error(job.progress);
        if (job.image) {
          shot = job.shot;
          setView({ image: job.image, shown: job.shown });
        }
        if (job.status === 'done') return;
        setStatus(job.progress || 'Waiting for your laptop…');
      }
    }

    try {
      if (!(await laptopApi('status')).online) throw new Error('Your laptop is not connected.');
      setStatus('Asking the AI…');
      const watcher = watch().catch((error) => {
        failed = error;
        stop.abort();
      });
      let warning = '';
      let message = '';
      let finished = false;
      await planStream({ request: ask, previous: previous.current }, stop.signal, async (event) => {
        if (event.type === 'thinking') {
          plan.thinking = (plan.thinking + event.text).slice(-12000);
          setThinking((t) => (t + event.text).slice(-20000));
        }
        else if (event.type === 'writing') setStatus((s) => (id ? s : 'The AI is writing the first part…'));
        else if (event.type === 'note') say(event.text);
        else if (event.type === 'title') {
          plan.title = event.title;
          say(`${event.title}. ${event.thinking}`);
        } else if (event.type === 'part') {
          if (!id) ({ id } = await laptopApi('jobs', { type: 'freecad', live: true, title: plan.title, author, checker, ask: plan.request }));
          const { name, material, notes, steps } = event;
          await send({ name, material, notes, steps });
          plan.steps.push(...steps);
          plan.parts[name] = { material, notes };
          say(`✓ ${name} confirmed and sent to FreeCAD. ${event.thinking}`);
        } else if (event.type === 'done') {
          ({ warning, message } = event);
          plan.notes = event.notes;
          await send({ end: true, notes: event.notes, warning });
          finished = true;
          say('All parts written. FreeCAD now makes the assembly and drawing sheets.');
        } else if (event.type === 'error') throw new Error(event.text);
      });
      if (!finished) throw new Error('The connection to the AI was cut. Try again.');
      await watcher;
      if (failed) throw failed;
      if (stop.signal.aborted) throw new Error('Stopped.');
      const { result } = await laptopApi(`files/${id}.json`);
      previous.current = { ...plan, unfinished: Boolean(warning) };
      setMade(result);
      try {
        localStorage.setItem('cadbook.report', JSON.stringify({ name: author, reg }));
      } catch {
        // Without storage the report page asks for the name and number.
      }
      setReport(id);
      setStatus(`${message} ${result.warning ?? ''}`);
    } catch (error) {
      // Keep the thinking and drawn parts, so pressing Draw again carries on from here.
      if (plan.steps.length || plan.thinking) previous.current = { ...plan, unfinished: true };
      setStatus(stop.signal.aborted ? (failed?.message ?? 'Stopped.') : error.message);
      if (id) await laptopApi('jobs', undefined, 'DELETE').catch(() => {});
    }
    watching = false;
    setBusy(false);
  }

  return (
    <details className="note">
      <summary>Draw in FreeCAD on your laptop</summary>
      <textarea rows={2} style={{ width: '100%' }} value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="What to draw or change, with sizes in mm" />
      <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Your name (title block and report)" />{' '}
      <input value={reg} onChange={(e) => setReg(e.target.value)} placeholder="Registration number (report)" />{' '}
      <input value={checker} onChange={(e) => setChecker(e.target.value)} placeholder="Checked by" />{' '}
      <button className="small" disabled={busy || !ask.trim()} onClick={draw}>Draw in FreeCAD</button>{' '}
      {previous.current && <button className="small" disabled={busy} onClick={() => { previous.current = null; setMade(null); setReport(''); setStatus(''); }}>New design</button>}{' '}
      {made && (
        <>
          <button className="small" disabled={busy} onClick={makePdf}>Egerton report (PDF)</button>{' '}
          <button className="small" onClick={() => saveBytes(bytes(made.fcstd), 'model.FCStd', 'application/octet-stream')}>FreeCAD file</button>{' '}
          <button className="small" onClick={() => saveBytes(made.step, 'model.step', 'model/step')}>STEP</button>{' '}
          {made.pdf && <button className="small" onClick={() => saveBytes(bytes(made.pdf), 'drawing.pdf', 'application/pdf')}>Drawing PDF</button>}
        </>
      )}
      {busy && <button className="small" onClick={() => running.current?.abort()}>Stop</button>}
      {status && <p role="status">{status}</p>}
      {report && (
        <iframe title="Egerton University report" src={`/report.html?drawing=${report}.json&auto=1`} style={{ width: '100%', height: '70vh', background: '#fff' }} />
      )}
      {thinking && (
        <>
          <strong>What the AI is thinking</strong>
          <pre ref={thoughts} style={{ whiteSpace: 'pre-wrap', maxHeight: 220, overflow: 'auto' }}>{thinking}</pre>
        </>
      )}
      {log.length > 0 && (
        <ol>
          {log.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ol>
      )}
      {view && (
        <figure style={{ margin: 0 }}>
          <img alt={`FreeCAD view of ${view.shown}`} style={{ maxWidth: '100%', background: '#fff' }} src={`data:image/png;base64,${view.image}`} />
          <figcaption>FreeCAD: {view.shown}</figcaption>
        </figure>
      )}
    </details>
  );
}
