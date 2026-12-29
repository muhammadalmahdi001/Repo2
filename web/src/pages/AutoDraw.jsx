// AutoDraw: describe anything (or upload a specification), the AI writes a CAD program, this browser
// builds it with OpenCASCADE and draws the engineering sheet. The server only relays the chat to Gemini.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../ui/app.jsx';
import { Icon } from '../ui/icons.jsx';
import Viewer from '../viewer/Viewer.jsx';
import { KernelClient } from '../kernel/client.js';
import { LaptopKernel } from '../kernel/laptop.js';
import { streamAutodraw, loadSession } from '../lib/api.js';
import { DOC_ACCEPT, extractText } from '../lib/docs.js';
import { createDesignProject } from '../lib/useData.js';
import { humanSize, safeName, saveBytes } from '../lib/download.js';
import { buildSheet, toSvg } from '@solvers/drawing.js';
import { EXAMPLES } from '@solvers/cadexamples.js';
import { go } from '../App.jsx';
import LiveSheet from '../ui/LiveSheet.jsx';
import { LANGUAGES, runDrawing } from '../lib/plotrun.js';
import { plotToSvg } from '@solvers/plot.js';
import { stagedPrefix } from '@solvers/staged.js';

// The program inside a half-received JSON reply.
function peek(raw) {
  const m = /"script"\s*:\s*"/.exec(raw);
  if (!m) return '';
  const body = raw.slice(m.index + m[0].length).split(/(?<!\\)"\s*}/)[0];
  return body.replace(/\\(n|t|"|\\)/g, (_, c) => ({ n: '\n', t: '\t' })[c] ?? c);
}

const SUGGESTIONS = [
  'A flanged pipe elbow, 50 mm bore, 4 bolt holes per flange',
  'A 20-tooth spur gear module 2, 15 mm thick, 10 mm bore with keyway',
  'A small centrifugal pump housing with inlet and outlet',
  'A two-spool turbofan engine with nacelle, fan, compressor, combustor and turbine',
];
const MAX_REPAIRS = 2;
const BIG_PASTE = 100_000; // longer pastes are held aside, because a text box that size freezes phones
const SHOW_ALL = 100_000; // a message up to this long is shown whole; the AI always gets all of it
const key = (user) => `cadbook-autodraw-${user.id}`;

function readSaved(user) {
  try {
    return JSON.parse(globalThis.localStorage.getItem(key(user)) ?? 'null');
  } catch {
    return null;
  }
}
// What you typed is kept in full (long specifications included); only if the browser refuses do the
// saved copies get shorter. The AI's own replies are kept short.
function writeSaved(user, value) {
  for (const cap of [150_000, 20_000, 2_000]) {
    try {
      globalThis.localStorage.setItem(
        key(user),
        JSON.stringify({
          ...value,
          messages: value.messages.map((m) => ({
            ...m,
            content: m.content.slice(0, m.role === 'user' ? cap : 4000),
          })),
        }),
      );
      return;
    } catch {
      /* too big, or storage is blocked: try a shorter copy */
    }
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
  const [live, setLive] = useState({ thinking: '', raw: '' });
  const [queued, setQueued] = useState('');
  const [stopped, setStopped] = useState(false);
  const [language, setLanguage] = useState('javascript');
  const [code, setCode] = useState(LANGUAGES.javascript[1]);
  const [bigText, setBigText] = useState('');
  const [bigCode, setBigCode] = useState('');
  const holdBig = (set) => (e) => {
    const text = e.clipboardData.getData('text');
    if (text.length <= BIG_PASTE) return;
    e.preventDefault();
    set((held) => held + text);
  };
  const heldChip = (text, clear) =>
    text && (
      <button type="button" className="small" onClick={() => clear('')}>
        Pasted {text.length.toLocaleString('en-US')} characters ✕
      </button>
    );
  const abort = useRef(null);
  const partial = useRef('');
  // The AI's thinking is kept, so a Stop, an error or a model that gives up does not lose it: the next
  // request (and the next model) continues from it.
  const thoughts = useRef(saved?.thoughts ?? '');
  const thinkRef = useRef('');
  // Parts that are drawn while the program is still being written.
  const stage = useRef({ done: 0, next: null, job: null, checked: 0 });
  useEffect(() => () => abort.current?.abort(), []);
  const stop = () => abort.current?.abort();

  const drawCode = async () => {
    setBusy(true);
    setError('');
    setStatus('Running your program');
    try {
      setSvg(plotToSvg(await runDrawing(language, bigCode || code)));
      setDesign(null);
      setSheetMeta(null);
      setCentre('drawing');
      setTab('sheet');
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
    setStatus('');
  };

  useEffect(() => () => kernelRef.current?.kill(null), []);
  useEffect(() => {
    msgsEnd.current?.scrollIntoView({ block: 'end' });
  }, [messages, busy]);
  useEffect(() => {
    writeSaved(user, {
      messages: messages.slice(-30),
      script: script.length < 1_000_000 ? script : '',
      thoughts: thoughts.current,
    });
  }, [user, messages, script, stopped, error]);

  // A fresh worker for every run: a design that leaks memory is gone when the run ends.
  const makeKernel = useCallback(() => {
    kernelRef.current?.kill(null);
    kernelRef.current = new LaptopKernel(new KernelClient({
      createWorker: () =>
        new Worker(new URL('../kernel/autodraw.worker.js', import.meta.url), {
          type: 'module',
        }),
      limits,
      hasConsent: () => true,
    }));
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
    async (code, { draft = false } = {}) => {
      if (!(await ensureConsent()))
        return {
          ok: false,
          error: 'Permission to run on this device was not given.',
          consent: true,
        };
      const kernel = makeKernel();
      try {
        if (!draft) setStatus('Building the model in your browser');
        const result = await kernel.call('runScript', [code], { label: 'Building the model' });
        await show(kernel, result);
        setDesign(result);
        return { ok: true, result };
      } catch (e) {
        // A half-written program may fail; the finished one is built and checked as before.
        if (!draft) setDesign(null);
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
      setStopped(false);
      const carried = partial.current;
      partial.current = '';
      thinkRef.current = thoughts.current;
      stage.current.done = 0;
      stage.current.next = null;
      let raw = '';
      // Draws each part as soon as the model has finished writing it.
      const drawAsItArrives = (program) => {
        const st = stage.current;
        const found = stagedPrefix(program);
        if (!found || found.count <= st.done) return;
        st.next = found;
        if (st.job) return;
        st.job = (async () => {
          try {
            while (st.next && st.next.count > st.done) {
              const part = st.next;
              st.next = null;
              st.done = part.count;
              setStatus(`Drawing part ${part.count}: ${part.name}`);
              const out = await run(part.code, { draft: true });
              if (out.consent) st.done = Infinity;
            }
          } finally {
            st.job = null;
          }
        })();
      };
      abort.current = new AbortController();
      try {
        const token = loadSession()?.token;
        let current = code;
        let runError = forceError;
        for (let attempt = 0; attempt <= MAX_REPAIRS; attempt++) {
          setStatus(
            attempt ? `Fixing the program (try ${attempt} of ${MAX_REPAIRS})` : 'Thinking',
          );
          raw = '';
          stage.current.done = 0;
          stage.current.next = null;
          setLive({ thinking: '', raw: '' });
          const reply = await streamAutodraw(
            token,
            {
              partial: carried || null,
              // Everything you wrote is sent in full: the recent messages plus the first one (the
              // specification). The server shares out the room and reads very long ones in parts.
              messages: (history.findIndex((m) => m.role === 'user') < history.length - 8
                ? [history.find((m) => m.role === 'user'), ...history.slice(-8)]
                : history.slice(-8)
              ).map(({ role, content: c }) => ({ role, content: c })),
              thoughts: thinkRef.current || null,
              script: current || null,
              error: runError || null,
              documents: docs.map(({ name, text: t }) => ({ name, text: t })),
            },
            (type, delta) => {
              if (type === 'restart') {
                // A different model took over and writes the program again from the start.
                raw = '';
                stage.current.done = 0;
                stage.current.next = null;
                setLive((l) => ({ ...l, raw: '' }));
                return;
              }
              if (type === 'note') {
                setLive((l) => ({ ...l, thinking: `${l.thinking}\n— ${delta} —\n` }));
                return;
              }
              if (type === 'code') {
                raw += delta;
                if (Date.now() - stage.current.checked > 400) {
                  stage.current.checked = Date.now();
                  drawAsItArrives(peek(raw));
                }
              } else thinkRef.current = (thinkRef.current + delta).slice(-40_000);
              setLive((l) =>
                type === 'code' ? { ...l, raw } : { ...l, thinking: l.thinking + delta },
              );
            },
            abort.current.signal,
          );
          if (!reply.script) {
            thoughts.current = '';
            setMessages([...history, { role: 'assistant', content: reply.message }]);
            return;
          }
          current = reply.script;
          setScript(current);
          setDraft(current);
          await stage.current.job;
          const out = await run(current);
          if (out.ok) {
            thoughts.current = '';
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
        if (abort.current.signal.aborted) {
          partial.current = peek(raw) || carried;
          thoughts.current = thinkRef.current;
          setStopped(true);
        } else {
          thoughts.current = thinkRef.current;
          setError(e.message ?? String(e));
        }
      } finally {
        setBusy(false);
        setStatus('');
      }
    },
    [busy, docs, messages, run, script],
  );

  useEffect(() => {
    if (busy || !queued) return;
    setQueued('');
    send(queued);
  }, [busy, queued, send]);

  // Sending while it is still working interrupts it and applies the correction.
  const submit = () => {
    const text = [input, bigText].filter(Boolean).join('\n');
    if (!text.trim()) return;
    setBigText('');
    setInput('');
    if (!busy) return send(text);
    setQueued(text);
    stop();
  };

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
      const project = await createDesignProject(store, design.title || 'Drawing', bytes);
      go(`#/p/${project.id}`);
    } finally {
      setBusy(false);
    }
  });
  const reset = () => {
    kernelRef.current?.kill(null);
    viewer.current?.scene?.clear();
    setMessages([]);
    setLive({ thinking: '', raw: '' });
    setStopped(false);
    partial.current = '';
    thoughts.current = '';
    thinkRef.current = '';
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
          <h2>Draw</h2>
          <button
            className="small ghost"
            onClick={reset}
            disabled={busy || (!messages.length && !script)}
          >
            New design
          </button>
        </div>
        {off && <div className="err">Drawing from a description is unavailable.</div>}
        <div className="chat">
          <div className="msgs">
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                <div
                  className="bubble"
                  style={{
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    maxHeight: 360,
                    overflow: 'auto',
                  }}
                >
                  {m.content.length > SHOW_ALL
                    ? `${m.content.slice(0, 20_000)}\n… ${(m.content.length - 20_000).toLocaleString('en-US')} more characters are not shown here. The AI receives all ${m.content.length.toLocaleString('en-US')}.`
                    : m.content}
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
            {(live.thinking || live.raw) && (
              <details className="msg assistant" open>
                <summary>Live workspace</summary>
                {[live.thinking, peek(live.raw)].map(
                  (t, i) =>
                    t && (
                      <pre
                        key={i}
                        ref={(el) => el && (el.scrollTop = el.scrollHeight)}
                        style={{
                          maxHeight: 180,
                          overflow: 'auto',
                          whiteSpace: 'pre-wrap',
                          fontSize: 12,
                          opacity: i ? 1 : 0.7,
                        }}
                      >
                        {t}
                      </pre>
                    ),
                )}
              </details>
            )}
            {busy && (
              <button className="small" onClick={stop}>
                Stop
              </button>
            )}
            {stopped && !busy && (
              <button className="small on" onClick={() => send(input || 'Continue.')}>
                Continue
              </button>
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
          {heldChip(bigText, setBigText)}
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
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
              placeholder={
                busy
                  ? 'Type a correction…'
                  : design
                    ? 'Ask for a change…'
                    : 'Describe what to draw…'
              }
              rows={1}
              style={{ minHeight: 40 }}
              onPaste={holdBig(setBigText)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <button
              className="on iconbtn"
              aria-label="Send"
              disabled={off || !(input.trim() || bigText)}
            >
              <Icon name="send" />
            </button>
          </form>
          {docs.length > 0 && (
            <p className="field-hint" style={{ padding: '0 14px 10px' }}>
              Documents are sent to an external model. Leave out confidential files.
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
              <LiveSheet svg={svg} onZoom={() => setZoom(true)} />
            ) : (
              <div className="empty">
                <Icon name="ruler" size={30} />
                <h3>No drawing yet</h3>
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
              ['code', 'My code'],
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
              {features.length > 0 && (
                <p className="muted">{features.length} features detected.</p>
              )}
            </>
          )}
          {panel === 'code' && (
            <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
              <select
                value={language}
                onChange={(e) => {
                  setLanguage(e.target.value);
                  setCode(LANGUAGES[e.target.value][1]);
                }}
              >
                {Object.entries(LANGUAGES).map(([id, [label]]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
              <textarea
                value={code}
                onChange={(e) => setCode(e.target.value)}
                spellCheck={false}
                onPaste={holdBig(setBigCode)}
                style={{ minHeight: 280, fontFamily: 'var(--mono)', fontSize: 12.5 }}
              />
              <span className="faint">
                {language === 'javascript' ? 'Call' : 'Print'}: LINE x1 y1 x2 y2 · CIRCLE x y r
                · ARC x y r a b · RECT x y w h · POLY x y … · DOT x y · TEXT x y words · COLOR
                name
                {language !== 'javascript' && ' · runs on wandbox.org'}
              </span>
              {heldChip(bigCode, setBigCode)}
              <button
                className="on"
                onClick={drawCode}
                disabled={busy || !(bigCode || code).trim()}
              >
                Draw
              </button>
            </div>
          )}
          {panel === 'program' && (
            <>
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                spellCheck={false}
                style={{ minHeight: 320, fontFamily: 'var(--mono)', fontSize: 12.5 }}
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
