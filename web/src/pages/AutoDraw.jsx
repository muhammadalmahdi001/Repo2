// AutoDraw: describe anything (or upload a specification), the AI writes a CAD program, this browser
// builds it with OpenCASCADE and draws the engineering sheet. The server only relays the chat to Gemini.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../ui/app.jsx';
import { Icon } from '../ui/icons.jsx';
import Viewer from '../viewer/Viewer.jsx';
import { KernelClient } from '../kernel/client.js';
import { askAutodraw, loadSession } from '../lib/api.js';
import { DOC_ACCEPT, extractText } from '../lib/docs.js';
import { createDesignProject } from '../lib/useData.js';
import { humanSize, safeName, saveBytes } from '../lib/download.js';
import { buildSheet, toSvg } from '@solvers/drawing.js';
import { EXAMPLES } from '@solvers/cadexamples.js';
import { go } from '../App.jsx';

const SUGGESTIONS = [
  'A flanged pipe elbow, 50 mm bore, 4 bolt holes per flange',
  'A 20-tooth spur gear module 2, 15 mm thick, 10 mm bore with keyway',
  'A small centrifugal pump housing with inlet and outlet',
  'A two-spool turbofan engine with nacelle, fan, compressor, combustor and turbine',
];
const MAX_REPAIRS = 2;
const key = (user) => `cadbook-autodraw-${user.id}`;

function readSaved(user) {
  try {
    return JSON.parse(globalThis.localStorage.getItem(key(user)) ?? 'null');
  } catch {
    return null;
  }
}
function writeSaved(user, value) {
  try {
    globalThis.localStorage.setItem(key(user), JSON.stringify(value));
  } catch {
    /* storage may be blocked; the design still works */
  }
}

export default function AutoDraw({ config, seed, onSeedUsed }) {
  const { user, limits, ensureConsent, store } = useApp();
  const saved = useMemo(() => readSaved(user), [user]);
  const [messages, setMessages] = useState(saved?.messages ?? []);
  const [script, setScript] = useState(saved?.script ?? '');
  const [docs, setDocs] = useState([]);
  const [input, setInput] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [design, setDesign] = useState(null);
  const [svg, setSvg] = useState('');
  const [sheetMeta, setSheetMeta] = useState(null);
  const [centre, setCentre] = useState('drawing');
  const [panel, setPanel] = useState('parts');
  const [tab, setTab] = useState('chat');
  const [zoom, setZoom] = useState(false);
  const [draft, setDraft] = useState(saved?.script ?? '');
  const viewer = useRef(null);
  const msgsEnd = useRef(null);
  const fileRef = useRef(null);
  const kernelRef = useRef(null);
  const ai = config?.ai;

  useEffect(() => () => kernelRef.current?.kill(null), []);
  useEffect(() => {
    msgsEnd.current?.scrollIntoView({ block: 'end' });
  }, [messages, busy]);
  useEffect(() => {
    writeSaved(user, { messages: messages.slice(-30), script });
  }, [user, messages, script]);

  // A fresh worker for every run: a design that leaks memory is gone when the run ends.
  const makeKernel = useCallback(() => {
    kernelRef.current?.kill(null);
    kernelRef.current = new KernelClient({
      createWorker: () =>
        new Worker(new URL('../kernel/autodraw.worker.js', import.meta.url), {
          type: 'module',
        }),
      limits,
      hasConsent: () => true,
    });
    return kernelRef.current;
  }, [limits]);

  const show = useCallback(async (kernel, result) => {
    const visible = result.parts.filter((p) => !p.hidden);
    const scene = viewer.current?.scene;
    scene?.clear();
    for (const part of visible)
      scene?.addBody(
        await kernel.call('display', [part.id], { label: `Drawing ${part.name}` }),
      );
    scene?.setView('iso');
    const data = await kernel.call('sheetData', [visible.map((p) => p.id)], {
      label: 'Drawing the sheet',
    });
    const drawing = buildSheet(data);
    setSvg(toSvg(drawing, { bg: '#f2ead6', ink: '#1a140b', title: result.title }));
    setSheetMeta({
      scale: drawing.scaleLabel,
      size: drawing.size,
      trimmed: drawing.trimmed,
      rows: drawing.featureRows,
    });
  }, []);

  // Builds a program in the browser. Resolves to { ok, result } or { ok: false, error }.
  const run = useCallback(
    async (code) => {
      if (!(await ensureConsent()))
        return {
          ok: false,
          error: 'Permission to run on this device was not given.',
          consent: true,
        };
      const kernel = makeKernel();
      try {
        setStatus('Building the model in your browser');
        const result = await kernel.call('runScript', [code], { label: 'Building the model' });
        await show(kernel, result);
        setDesign(result);
        return { ok: true, result };
      } catch (e) {
        setDesign(null);
        return { ok: false, error: e.message ?? String(e) };
      }
    },
    [ensureConsent, makeKernel, show],
  );

  const send = useCallback(
    async (text, { code = script, forceError = '' } = {}) => {
      const content = text.trim();
      if (!content || busy) return;
      setBusy(true);
      setError('');
      let history = [...messages, { role: 'user', content }];
      setMessages(history);
      setInput('');
      try {
        const token = loadSession()?.token;
        let current = code;
        let runError = forceError;
        for (let attempt = 0; attempt <= MAX_REPAIRS; attempt++) {
          setStatus(
            attempt ? `Fixing the program (try ${attempt} of ${MAX_REPAIRS})` : 'Thinking',
          );
          const reply = await askAutodraw(token, {
            messages: history.map(({ role, content: c }) => ({ role, content: c })),
            script: current || null,
            error: runError || null,
            documents: docs.map(({ name, text: t }) => ({ name, text: t })),
          });
          if (!reply.script) {
            setMessages([...history, { role: 'assistant', content: reply.message }]);
            return;
          }
          current = reply.script;
          setScript(current);
          setDraft(current);
          const out = await run(current);
          if (out.ok) {
            setMessages([
              ...history,
              {
                role: 'assistant',
                content: reply.message,
                ok: true,
                parts: out.result.parts.length,
              },
            ]);
            setCentre('drawing');
            return;
          }
          if (out.consent) {
            setMessages([
              ...history,
              {
                role: 'assistant',
                content: `${reply.message}\n\nI wrote the program but it can only be built once you allow CADbook to run on this device.`,
              },
            ]);
            return;
          }
          runError = out.error;
          if (attempt === MAX_REPAIRS) {
            setMessages([
              ...history,
              {
                role: 'assistant',
                content: `${reply.message}\n\nThe program did not build: ${out.error}\nTell me what to change, or press Fix.`,
                failed: out.error,
              },
            ]);
          } else {
            history = [
              ...history,
              { role: 'assistant', content: reply.message },
              { role: 'user', content: 'Running that program failed. Fix it.' },
            ];
          }
        }
      } catch (e) {
        setError(e.message ?? String(e));
      } finally {
        setBusy(false);
        setStatus('');
      }
    },
    [busy, docs, messages, run, script],
  );

  // A template or example opens with its program already in place.
  useEffect(() => {
    if (!seed) return;
    onSeedUsed?.();
    setScript(seed.code);
    setDraft(seed.code);
    setMessages((m) => [
      ...m,
      { role: 'user', content: seed.ask },
      { role: 'assistant', content: 'Loaded the example program. Ask me to change anything.' },
    ]);
    setBusy(true);
    run(seed.code).then((out) => {
      if (!out.ok) setError(out.error);
      setBusy(false);
      setStatus('');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  // Re-draw a saved program when the screen opens.
  useEffect(() => {
    if (saved?.script && !seed) {
      const t = setTimeout(() => {
        if (viewer.current?.scene)
          run(saved.script).then((o) => !o.ok && !o.consent && setError(o.error));
      }, 400);
      return () => clearTimeout(t);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addDocs = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    setError('');
    for (const file of files.slice(0, 5 - docs.length)) {
      try {
        setStatus(`Reading ${file.name}`);
        const doc = await extractText(file);
        setDocs((d) => [...d.filter((x) => x.name !== doc.name), doc]);
      } catch (err) {
        setError(err.message);
      }
    }
    setStatus('');
  };

  const rerun = async () => {
    setBusy(true);
    setError('');
    setScript(draft);
    const out = await run(draft);
    if (!out.ok) setError(out.error);
    setBusy(false);
    setStatus('');
  };

  const kernelCall = async (method, args, label) => {
    const kernel = kernelRef.current ?? makeKernel();
    return kernel.call(method, args, { label });
  };
  const visibleIds = () => design.parts.filter((p) => !p.hidden).map((p) => p.id);
  const name = safeName(design?.title, 'design');
  const guard = (fn) => async () => {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e.message ?? String(e));
    }
  };
  const exportSvg = () => saveBytes(svg, `${name}-drawing.svg`, 'image/svg+xml');
  const exportPng = guard(async () => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error('Could not draw the sheet to an image'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 3508;
    canvas.height = 2480;
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    saveBytes(blob, `${name}-drawing.png`, 'image/png');
  });
  const exportStep = guard(async () =>
    saveBytes(
      await kernelCall('exportStep', [visibleIds()], 'Writing STEP'),
      `${name}.step`,
      'model/step',
    ),
  );
  const exportStl = guard(async () =>
    saveBytes(
      await kernelCall('exportStl', [visibleIds(), { binary: true }], 'Writing STL'),
      `${name}.stl`,
      'model/stl',
    ),
  );
  const open3d = guard(async () => {
    setBusy(true);
    try {
      const bytes = await kernelCall('exportStep', [visibleIds()], 'Preparing the project');
      const project = await createDesignProject(
        store,
        design.title || 'AutoDraw design',
        bytes,
      );
      go(`#/p/${project.id}`);
    } finally {
      setBusy(false);
    }
  });
  const reset = () => {
    kernelRef.current?.kill(null);
    viewer.current?.scene?.clear();
    setMessages([]);
    setScript('');
    setDraft('');
    setDesign(null);
    setSvg('');
    setSheetMeta(null);
    setError('');
    setDocs([]);
  };

  const features = sheetMeta?.rows ?? [];

  const off = ai && !ai.enabled;
  return (
    <div className="ad" data-tab={tab}>
      <div className="ad-tabs">
        <div className="seg block" style={{ width: '100%' }}>
          {[
            ['chat', 'Chat'],
            ['sheet', 'Drawing'],
            ['part', 'Parts'],
          ].map(([id, t]) => (
            <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
              {t}
            </button>
          ))}
        </div>
      </div>

      <section className="ad-col chat-col">
        <div className="ad-head">
          <Icon name="sparkle" />
          <h2>AutoDraw</h2>
          <button
            className="small ghost"
            onClick={reset}
            disabled={busy || (!messages.length && !script)}
          >
            New design
          </button>
        </div>
        {off && (
          <div className="ai-state">
            <Icon name="info" />
            <div>
              <b>The AI is not switched on yet.</b>
              <br />
              The server owner sets <code>GEMINI_API_KEY</code> (a free Gemini key) in the
              Render dashboard. You can still open the examples in the Library and edit their
              programs.
            </div>
          </div>
        )}
        <div className="chat">
          <div className="msgs">
            {!messages.length && (
              <div className="muted" style={{ padding: '4px 2px' }}>
                Describe any object, machine or assembly. Give sizes if you have them, or upload
                a specification (PDF or Word) and I will read it. I write a real CAD program,
                your browser builds it, and the drawing sheet is made from the solid.
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                <div className="bubble" style={{ whiteSpace: 'pre-wrap' }}>
                  {m.content}
                </div>
                {m.failed && (
                  <button
                    className="small"
                    style={{ marginTop: 6, alignSelf: 'flex-start' }}
                    disabled={busy}
                    onClick={() => send('Fix the program.', { forceError: m.failed })}
                  >
                    Fix
                  </button>
                )}
              </div>
            ))}
            {busy && (
              <div className="msg assistant">
                <div className="bubble">
                  <span className="muted">{status || 'Working'}…</span>
                </div>
              </div>
            )}
            <div ref={msgsEnd} />
          </div>
          {!messages.length && (
            <div className="suggest">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  className="small"
                  onClick={() => send(s)}
                  disabled={busy || off}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          {docs.length > 0 && (
            <div className="chips" style={{ padding: '0 12px' }}>
              {docs.map((d) => (
                <span
                  key={d.name}
                  className="chip"
                  title={d.note || `${d.chars.toLocaleString('en-US')} characters read`}
                >
                  <Icon name="file" size={14} /> {d.name}
                  <button
                    className="small ghost iconbtn"
                    style={{ minHeight: 22, width: 22 }}
                    aria-label={`Remove ${d.name}`}
                    onClick={() => setDocs(docs.filter((x) => x !== d))}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {error && (
            <div className="err" style={{ margin: '0 12px 8px' }}>
              {error}
            </div>
          )}
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <input
              ref={fileRef}
              type="file"
              accept={DOC_ACCEPT}
              multiple
              hidden
              onChange={addDocs}
            />
            <button
              type="button"
              className="iconbtn"
              title="Upload a specification (PDF, DOCX, TXT)"
              aria-label="Upload a specification"
              onClick={() => fileRef.current.click()}
              disabled={busy || docs.length >= 5}
            >
              <Icon name="upload" />
            </button>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={design ? 'Ask for a change…' : 'Describe what to design…'}
              rows={1}
              style={{ minHeight: 40 }}
              maxLength={4000}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
            />
            <button
              className="on iconbtn"
              aria-label="Send"
              disabled={busy || off || !input.trim()}
            >
              <Icon name="send" />
            </button>
          </form>
          {docs.length > 0 && (
            <p className="field-hint" style={{ padding: '0 14px 10px' }}>
              Document text is sent to Google Gemini with your next message. On the free Gemini
              tier, Google may use it to improve its products. Leave out anything confidential.
            </p>
          )}
        </div>
      </section>

      <section className="ad-col sheet-col">
        <div className="sheet-bar">
          <div className="seg">
            <button
              className={centre === 'drawing' ? 'on' : ''}
              onClick={() => setCentre('drawing')}
            >
              Drawing
            </button>
            <button
              className={centre === '3d' ? 'on' : ''}
              onClick={() => {
                setCentre('3d');
                setTimeout(() => {
                  viewer.current?.scene?.resize();
                  viewer.current?.scene?.setView('iso');
                }, 120);
              }}
            >
              3D
            </button>
          </div>
          <span className="grow" />
          <button className="small" onClick={exportSvg} disabled={!svg}>
            <Icon name="download" size={15} />
            SVG
          </button>
          <button className="small" onClick={exportPng} disabled={!svg}>
            PNG
          </button>
          <button className="small" onClick={exportStep} disabled={!design}>
            STEP
          </button>
          <button className="small" onClick={exportStl} disabled={!design}>
            STL
          </button>
          <button className="small on" onClick={open3d} disabled={!design || busy}>
            <Icon name="cube3d" size={15} />
            Open in 3D workspace
          </button>
        </div>
        <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
          <div
            className="sheet-stage"
            style={{
              position: 'absolute',
              inset: 0,
              visibility: centre === 'drawing' ? 'visible' : 'hidden',
            }}
          >
            {svg ? (
              <div
                className="paper"
                style={{ cursor: 'zoom-in' }}
                title="Click to enlarge"
                onClick={() => setZoom(true)}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            ) : (
              <div className="empty">
                <Icon name="ruler" size={30} />
                <h3>No design yet</h3>
                <p className="muted">
                  The engineering drawing appears here, with views, dimensions, hole table and
                  parts list.
                </p>
              </div>
            )}
          </div>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              visibility: centre === '3d' ? 'visible' : 'hidden',
            }}
          >
            <Viewer ref={viewer} />
          </div>
        </div>
        {design && sheetMeta && (
          <div className="sheet-meta">
            <span>
              Scale <b>{sheetMeta.scale}</b>
            </span>
            <span>
              Parts <b>{design.parts.filter((p) => !p.hidden).length}</b>
            </span>
            <span>
              Size <b>{sheetMeta.size.map((v) => Math.round(v * 10) / 10).join(' × ')}</b> mm
            </span>
            {sheetMeta.trimmed && (
              <span className="faint">Very detailed: the drawing shows part of the edges.</span>
            )}
          </div>
        )}
      </section>

      <section className="ad-col params-col">
        <div className="ad-head">
          <div className="seg">
            {[
              ['parts', 'Parts'],
              ['program', 'Program'],
            ].map(([id, t]) => (
              <button
                key={id}
                className={panel === id ? 'on' : ''}
                onClick={() => setPanel(id)}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        <div className="ad-body">
          {panel === 'parts' && !design && (
            <p className="muted" style={{ marginTop: 14 }}>
              Parts appear here after a design is built.
            </p>
          )}
          {panel === 'parts' && design && (
            <>
              <h3 style={{ marginTop: 14 }}>{design.title || 'Design'}</h3>
              {design.material && <p className="muted">Material: {design.material}</p>}
              <table>
                <thead>
                  <tr>
                    <th>Part</th>
                    <th className="num">Qty</th>
                    <th className="num">Volume cm³</th>
                  </tr>
                </thead>
                <tbody>
                  {design.parts
                    .filter((p) => !p.hidden)
                    .map((p) => (
                      <tr key={p.id}>
                        <td>
                          {p.name}
                          {p.material ? (
                            <div className="faint" style={{ fontSize: 12 }}>
                              {p.material}
                            </div>
                          ) : null}
                        </td>
                        <td className="num">{p.qty ?? 1}</td>
                        <td className="num">{(p.volume / 1000).toFixed(1)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {design.notes && (
                <div className="note" style={{ marginTop: 12 }}>
                  {design.notes}
                </div>
              )}
              <div className="note" style={{ marginTop: 12 }}>
                The AI describes geometry only. Volumes are computed from the solid; strength
                and behaviour are checked in Simulate. Check every design before it is made.
              </div>
              {features.length > 0 && (
                <p className="muted">{features.length} features detected.</p>
              )}
            </>
          )}
          {panel === 'program' && (
            <>
              <p className="muted" style={{ marginTop: 14 }}>
                This is the program the AI wrote (JavaScript for the replicad CAD library). Edit
                it yourself and press Build, or ask the AI to change it.
              </p>
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                spellCheck={false}
                style={{ minHeight: 320, fontFamily: 'var(--mono)', fontSize: 12.5 }}
                maxLength={40000}
              />
              <div className="row">
                <button
                  className="on"
                  onClick={rerun}
                  disabled={busy || !draft.trim() || (draft === script && !!design)}
                >
                  Build
                </button>
                <span className="faint">{humanSize(draft.length)}</span>
              </div>
              <details style={{ marginTop: 10 }}>
                <summary className="muted">Load an example program</summary>
                <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                  {EXAMPLES.map((ex) => (
                    <button
                      key={ex.id}
                      className="small"
                      style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                      onClick={() => {
                        setDraft(ex.code);
                        setScript(ex.code);
                        setMessages((m) => [
                          ...m,
                          { role: 'user', content: ex.ask },
                          { role: 'assistant', content: 'Loaded the example program.' },
                        ]);
                        run(ex.code).then((o) => !o.ok && setError(o.error));
                      }}
                    >
                      {ex.ask}
                    </button>
                  ))}
                </div>
              </details>
            </>
          )}
        </div>
      </section>
      {zoom && (
        <div
          className="overlay"
          role="dialog"
          aria-modal="true"
          onClick={() => setZoom(false)}
          style={{ padding: 16, overflow: 'auto', display: 'block' }}
        >
          <div
            className="paper"
            style={{ maxWidth: 'none', width: 'max(100%, 1400px)', cursor: 'zoom-out' }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      )}
    </div>
  );
}
