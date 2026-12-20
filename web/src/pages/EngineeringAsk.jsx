import React, { useEffect, useMemo, useRef, useState } from 'react';
import Viewer from '../viewer/Viewer.jsx';
import { Icon } from '../ui/icons.jsx';
import { useApp } from '../ui/app.jsx';
import { interpretRequest, loadSession } from '../lib/api.js';
import { humanSize, safeName, saveBytes } from '../lib/download.js';
import { newId } from '../lib/revisions.js';
import { interpret, reassess } from '@solvers/spec/interpret.js';
import { PART_TYPES } from '@solvers/spec/schema.js';
import { formatStructured } from '@solvers/spec/textspec.js';
import { buildFeatureModel } from '@solvers/spec/build.js';
import { evaluateDesign, reviewChecklist } from '@solvers/spec/checks.js';
import { DesignHistory } from '@solvers/spec/versions.js';
import { defaultMaterials, specMaterial } from '@solvers/spec/materials.js';
import { ENGINEERING_INTERPRETATION_PROMPT } from '@solvers/ai/prompt.js';
import { OFFLINE_MESSAGE } from '@solvers/ai/provider.js';

const EXAMPLES = [
  [
    'Mounting bracket',
    'Create a steel mounting bracket. Overall width 120 mm, height 100 mm, thickness 10 mm. Two mounting holes of 12 mm diameter spaced 80 mm apart. Apply a 5 kN downward load at the top mounting surface. Material is structural steel. Minimum factor of safety 2.5.',
  ],
  [
    'Shaft with torque',
    'Make the shaft 50 mm diameter and 400 mm long in 4140 steel. Torque 200 Nm and a 1 kN load at the free end. Factor of safety 2.',
  ],
  [
    'Cylindrical housing',
    'Create a cylindrical housing with outer diameter 160 mm, inner diameter 120 mm, length 200 mm in aluminium 6061 with internal pressure 5 MPa.',
  ],
  [
    'Round flange',
    'A round flange 200 mm outer diameter, 50 mm bore, 20 mm thick with 6 holes of 14 mm diameter on a 150 mm pitch circle diameter, in S355 steel.',
  ],
];
const TEMPLATE =
  'PART\nType: Shaft\n\nDIMENSIONS\nLength: 500 mm\nDiameter: 40 mm\n\nMATERIAL\nAISI 4140\n\nLOADS\nTorque: 200 Nm\n\nCONSTRAINTS\nFixed: base\n\nANALYSIS\nStatic + torsional stress\nFactor of safety: 2';
const STATUS_CLASS = { KNOWN: 'good', INFERRED: 'accent', ASSUMED: 'warn', UNKNOWN: '' };
const CHECK_MARK = { ok: '✓', warn: '!', fail: '✗', todo: '○' };
const fmt = (n, d = 4) => (Number.isFinite(n) ? Number(n.toPrecision(d)).toString() : '—');

export default function EngineeringAsk({ config }) {
  const { kernel, store, ensureConsent } = useApp();
  const viewer = useRef(null);
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [tab, setTab] = useState('spec');
  const [useAi, setUseAi] = useState(false);
  const [provider, setProvider] = useState('');
  const [userKey, setUserKey] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [json, setJson] = useState('');
  const [built, setBuilt] = useState(null);
  const history = useRef(new DesignHistory());
  const [versions, setVersions] = useState([]);
  const providers = config?.engineering?.providers ?? [];
  const aiAvailable = providers.some((p) => p.configured) || Boolean(userKey);

  const spec = result?.spec;
  const evaluation = useMemo(
    () => (spec && result.validation.ok ? evaluateDesign(spec) : null),
    [spec, result],
  );
  const checklist = useMemo(
    () => (spec ? reviewChecklist(spec, evaluation, { feaRun: false }) : []),
    [spec, evaluation],
  );

  const accept = (r, note) => {
    setResult(r);
    setJson(JSON.stringify({ ...r.spec, provenance: undefined }, null, 2));
    setBuilt(null);
    if (r.validation.ok && r.missing.every((m) => m.severity !== 'blocking')) {
      const v = history.current.add(r.spec, { note });
      if (v) setVersions([...history.current.versions]);
    }
  };

  const run = async () => {
    setError('');
    setNotice('');
    setBusy('Reading');
    try {
      let r;
      if (useAi && aiAvailable) {
        try {
          r = await interpretRequest(loadSession()?.token, {
            text,
            provider: provider || undefined,
            apiKey: userKey || undefined,
          });
        } catch (e) {
          // The server route itself failed: the page still works, offline.
          r = {
            ...interpret(text),
            ai: { used: false, message: OFFLINE_MESSAGE, reason: 'network' },
          };
        }
      } else
        r = {
          ...interpret(text),
          ai: {
            used: false,
            message: aiAvailable ? null : OFFLINE_MESSAGE,
            reason: 'not-requested',
          },
        };
      accept(r, 'Interpreted from the request');
      setTab('spec');
      if (r.ai?.message && useAi) setNotice(r.ai.message);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const applyEdit = (mutate, note) => {
    const next = structuredClone({ ...spec });
    mutate(next);
    next.provenance = { ...next.provenance };
    accept({ ...reassess(next), ai: result.ai }, note);
  };

  const setGeometry = (key, value) =>
    applyEdit((s) => {
      if (value === '') delete s.geometry[key];
      else s.geometry[key] = Number(value);
      s.provenance[`geometry.${key}`] = {
        status: value === '' ? 'UNKNOWN' : 'KNOWN',
        source: 'form',
      };
    }, `Edited ${key}`);

  const setPart = (type) =>
    applyEdit((s) => {
      s.part = { type };
      s.provenance['part.type'] = { status: 'KNOWN', source: 'form' };
    }, 'Changed part type');

  const setMaterial = (id) =>
    applyEdit((s) => {
      s.material = id ? specMaterial(defaultMaterials.get(id)) : null;
      s.provenance.material = id
        ? { status: 'KNOWN', source: 'form' }
        : { status: 'UNKNOWN', source: 'form' };
    }, 'Changed material');

  const setFos = (value) =>
    applyEdit((s) => {
      if (value === '') delete s.requirements.minimum_factor_of_safety;
      else s.requirements.minimum_factor_of_safety = Number(value);
    }, 'Changed required factor of safety');

  const applyJson = () => {
    try {
      accept({ ...reassess(JSON.parse(json)), ai: result?.ai }, 'Edited specification');
      setError('');
    } catch (e) {
      setError(`The specification text is not valid JSON: ${e.message}`);
    }
  };

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(ENGINEERING_INTERPRETATION_PROMPT);
      setNotice(
        'Prompt copied. Give it and your drawing to ChatGPT, Gemini or Claude, then paste its answer into the box above.',
      );
    } catch {
      setError(
        'Copying was blocked by the browser. Open the prompt below and copy it by hand.',
      );
      setTab('prompt');
    }
  };

  const guard = (fn) => async () => {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e.message ?? String(e));
    } finally {
      setBusy('');
    }
  };

  const build = guard(async () => {
    if (!(await ensureConsent()))
      throw new Error('Building the model needs permission to run on this device');
    setBusy('Building');
    const { model, notes, unsupported } = buildFeatureModel(spec);
    const out = await kernel.call('buildModel', [model], { label: 'Building the model' });
    const failed = out.status.find((s) => s.state === 'error');
    if (failed)
      throw new Error(
        `${model.features.find((f) => f.id === failed.id)?.name ?? failed.id}: ${failed.error}`,
      );
    const body = out.bodies[0];
    const display = await kernel.call('display', [body.id], { label: 'Preparing the view' });
    const scene = viewer.current?.scene;
    scene?.clear();
    scene?.addBody(display, { visible: true });
    scene?.setView('iso');
    setBuilt({
      kernelId: body.id,
      name: spec.project,
      features: model.features,
      notes,
      unsupported,
    });
    setTab('model');
  });

  const downloadStep = guard(async () => {
    setBusy('Writing STEP');
    const bytes = await kernel.call('exportStep', [[built.kernelId]], {
      label: 'Writing STEP',
    });
    saveBytes(bytes, `${safeName(spec.project)}.step`, 'model/step');
    setNotice(`Saved ${safeName(spec.project)}.step (${humanSize(bytes.byteLength)}).`);
  });

  const saveProject = guard(async () => {
    if (!store) throw new Error('Local storage is not ready yet');
    setBusy('Saving');
    const bytes = await kernel.call('exportStep', [[built.kernelId]], {
      label: 'Writing STEP',
    });
    const hash = await store.putBlob(bytes);
    const state = {
      bodies: [
        {
          id: newId(),
          name: spec.project,
          source: { type: 'step', hash, file: `${safeName(spec.project)}.step` },
          visible: true,
        },
      ],
      engineeringSpec: { ...spec, provenance: undefined },
      features: built.features,
    };
    const { project } = await store.createProject(spec.project.replace(/_/g, ' '), state);
    globalThis.location.hash = `#/p/${project.id}`;
  });

  const restore = (n) => {
    const old = history.current.restore(n);
    accept(reassess(old), `Restored V${n}`);
  };

  useEffect(() => () => viewer.current?.scene?.clear(), []);
  const blocking = result?.missing.filter((m) => m.severity === 'blocking') ?? [];
  const compare =
    versions.length > 1 ? history.current.compare(versions.at(-2).n, versions.at(-1).n) : null;

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Engineering Ask</div>
          <h1>Describe the part. The CAD engine builds it.</h1>
          <p>
            Write a request, paste a specification from another AI, or use the structured form.
            The specification is read by fixed rules, so this page works with no AI and no
            internet. AI only helps with wording; geometry and numbers always come from the CAD
            kernel and the calculation engine.
          </p>
        </div>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <h3>Request</h3>
          </div>
          <textarea
            rows={9}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Create a steel mounting bracket 120 mm wide, 100 mm high and 10 mm thick with two 12 mm holes 80 mm apart. It must carry 5 kN with a factor of safety of 2.5."
            aria-label="Engineering request"
          />
          <div className="row tight">
            {EXAMPLES.map(([label, example]) => (
              <button key={label} className="small" onClick={() => setText(example)}>
                {label}
              </button>
            ))}
            <button className="small" onClick={() => setText(TEMPLATE)}>
              Structured form
            </button>
          </div>
          <div className="row">
            <button className="on" disabled={!text.trim() || Boolean(busy)} onClick={run}>
              <Icon name="wand" />
              Create specification
            </button>
            <button onClick={copyPrompt}>
              <Icon name="copy" />
              Copy engineering interpretation prompt
            </button>
          </div>
          <details>
            <summary className="muted">AI help (optional)</summary>
            <div className="row">
              <label className="row tight nowrap">
                <input
                  type="checkbox"
                  checked={useAi}
                  onChange={(e) => setUseAi(e.target.checked)}
                  disabled={!aiAvailable}
                />{' '}
                Use AI to read the request
              </label>
              {providers.length > 0 && (
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                  aria-label="AI provider"
                >
                  <option value="">Server default</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                      {p.configured ? '' : ' (no key on server)'}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <input
              type="password"
              autoComplete="off"
              value={userKey}
              onChange={(e) => setUserKey(e.target.value)}
              placeholder="Or use your own API key for this session (not stored)"
              aria-label="Your API key"
            />
            {!aiAvailable && <p className="muted">{OFFLINE_MESSAGE}</p>}
          </details>
          {busy && (
            <p className="muted" role="status">
              {busy}…
            </p>
          )}
          {error && (
            <div className="err" role="alert">
              {error}
            </div>
          )}
          {notice && <div className="note">{notice}</div>}
        </section>

        <section className="card" style={{ padding: 0, overflow: 'hidden', minHeight: 320 }}>
          <div style={{ height: 380, position: 'relative' }}>
            <Viewer ref={viewer} />
          </div>
          {built ? (
            <div className="row" style={{ padding: '0 16px 14px' }}>
              <button onClick={downloadStep}>
                <Icon name="download" />
                STEP
              </button>
              <button className="on" onClick={saveProject}>
                <Icon name="save" />
                Save as project
              </button>
              <span className="muted">
                {built.features.length} features, all editable parameters
              </span>
            </div>
          ) : (
            <p className="muted" style={{ padding: '0 16px 14px' }}>
              {spec
                ? blocking.length
                  ? 'Fill in the missing information to build.'
                  : 'Press Build model.'
                : 'The model appears here.'}
            </p>
          )}
        </section>
      </div>

      {result && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="row tight">
            {[
              ['spec', 'Specification'],
              ['assumptions', 'Known / assumed'],
              ['checks', 'Calculations'],
              ['review', 'Review'],
              ['model', 'Model tree'],
              ['versions', `Versions (${versions.length})`],
              ['prompt', 'Prompt'],
            ].map(([id, label]) => (
              <button
                key={id}
                className={tab === id ? 'on small' : 'small'}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
            <span className="grow" />
            <span className="pill">
              <span className="dot" />
              {result.kind === 'json'
                ? 'JSON specification'
                : result.kind === 'structured'
                  ? 'Structured form'
                  : 'Plain request'}
            </span>
            <button
              className="on"
              disabled={blocking.length > 0 || !result.validation.ok || Boolean(busy)}
              onClick={build}
            >
              <Icon name="cube3d" />
              Build model
            </button>
          </div>

          {result.ai && !result.ai.used && result.ai.message && useAi && (
            <div className="note">{result.ai.message}</div>
          )}
          {result.issues.length > 0 && (
            <div className="err">
              {result.issues.map((i) => (
                <div key={i}>{i}</div>
              ))}
            </div>
          )}
          {result.warnings.length > 0 && (
            <div className="note">
              {result.warnings.map((i) => (
                <div key={i}>{i}</div>
              ))}
            </div>
          )}
          {result.validation.errors.length > 0 && (
            <div className="err">
              {result.validation.errors.map((e) => (
                <div key={e.path + e.message}>{e.message}</div>
              ))}
            </div>
          )}
          {blocking.length > 0 && (
            <div className="note">
              <b>Missing information</b> (not guessed; fill it in above or in the fields below)
              <ul>
                {blocking.map((m) => (
                  <li key={m.path}>{m.reason}</li>
                ))}
              </ul>
            </div>
          )}

          {tab === 'spec' && (
            <div>
              <div className="grid-2">
                <label>
                  Part type
                  <select
                    value={spec.part.type ?? ''}
                    onChange={(e) => setPart(e.target.value)}
                  >
                    <option value="">Choose…</option>
                    {Object.entries(PART_TYPES).map(([id, p]) => (
                      <option key={id} value={id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Material
                  <select
                    value={spec.material?.id ?? ''}
                    onChange={(e) => setMaterial(e.target.value)}
                  >
                    <option value="">None</option>
                    {defaultMaterials.list().map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                {(PART_TYPES[spec.part.type]?.fields ?? []).map((f) => (
                  <label key={f.key}>
                    {f.label} ({f.unit})
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={spec.geometry[f.key] ?? ''}
                      onChange={(e) => setGeometry(f.key, e.target.value)}
                      placeholder="UNKNOWN"
                    />
                  </label>
                ))}
                <label>
                  Required factor of safety
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={spec.requirements.minimum_factor_of_safety ?? ''}
                    onChange={(e) => setFos(e.target.value)}
                  />
                </label>
              </div>
              {PART_TYPES[spec.part.type]?.hint && (
                <p className="muted">{PART_TYPES[spec.part.type].hint}</p>
              )}
              <details>
                <summary>Full specification (JSON) and structured form</summary>
                <textarea
                  rows={14}
                  value={json}
                  onChange={(e) => setJson(e.target.value)}
                  spellCheck={false}
                  style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13 }}
                  aria-label="Specification JSON"
                />
                <div className="row">
                  <button className="small" onClick={applyJson}>
                    Apply edits
                  </button>
                  <button className="small" onClick={() => setText(formatStructured(spec))}>
                    Show as structured form
                  </button>
                </div>
              </details>
            </div>
          )}

          {tab === 'assumptions' && (
            <div>
              {['KNOWN', 'INFERRED', 'ASSUMED', 'UNKNOWN'].map((k) => (
                <div key={k}>
                  <h4>
                    <span className={`pill ${STATUS_CLASS[k]}`}>
                      <span className="dot" />
                      {k}
                    </span>{' '}
                    <span className="muted">{result.panel[k].length}</span>
                  </h4>
                  {result.panel[k].length === 0 ? (
                    <p className="muted">Nothing here.</p>
                  ) : (
                    <ul>
                      {result.panel[k].map((i) => (
                        <li key={i.path}>
                          {i.text}
                          {i.evidence && <span className="muted"> — {i.evidence}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === 'checks' &&
            (!evaluation ? (
              <p className="muted">
                {result.validation.ok
                  ? 'Calculations need a material, loads and a known part.'
                  : 'Fix the errors above first.'}
              </p>
            ) : (
              <div>
                {evaluation.mass && (
                  <p>
                    Volume {fmt(evaluation.mass.volumeMm3 / 1000)} cm³, mass{' '}
                    {fmt(evaluation.mass.massKg)} kg (density from the material record).
                  </p>
                )}
                {evaluation.verdict === 'NOT_ASSESSED' ? (
                  <div className="note">{evaluation.reason}</div>
                ) : (
                  <>
                    <p>
                      <b>Governing factor of safety: {fmt(evaluation.factorOfSafety)}</b>
                      {evaluation.required ? ` (required ${evaluation.required})` : ''} —{' '}
                      {evaluation.verdict === 'BELOW_REQUIREMENT'
                        ? 'BELOW the requirement'
                        : evaluation.verdict === 'MEETS_SCREENING_REQUIREMENT'
                          ? 'meets the screening requirement'
                          : 'no requirement set'}
                    </p>
                    {evaluation.checks.map((c) => (
                      <div key={c.id} className="card flat">
                        <h4>
                          {c.title}
                          {c.factorOfSafety ? ` — FoS ${fmt(c.factorOfSafety)}` : ''}
                        </h4>
                        <table>
                          <tbody>
                            {Object.entries(c.results).map(([k, v]) => (
                              <tr key={k}>
                                <th>{k.replace(/([A-Z])/g, ' $1').toLowerCase()}</th>
                                <td>{fmt(v)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <ul className="muted">
                          {c.assumptions.map((a) => (
                            <li key={a}>{a}</li>
                          ))}
                        </ul>
                        {c.warnings.map((w) => (
                          <div key={w} className="note">
                            {w}
                          </div>
                        ))}
                      </div>
                    ))}
                    <p className="muted">{evaluation.disclaimer}</p>
                  </>
                )}
              </div>
            ))}

          {tab === 'review' && (
            <div>
              <table>
                <tbody>
                  {checklist.map((i) => (
                    <tr key={i.id}>
                      <td style={{ width: 28 }}>{CHECK_MARK[i.status]}</td>
                      <td>{i.label}</td>
                      <td className="muted">{i.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted">
                Design assistance only. Nothing here is a certified design: a qualified engineer
                must review loads, material data and the finite-element study before real-world
                use.
              </p>
            </div>
          )}

          {tab === 'model' &&
            (built ? (
              <div>
                <table>
                  <tbody>
                    {built.features.map((f) => (
                      <tr key={f.id}>
                        <td>{f.name}</td>
                        <td className="muted">{f.type}</td>
                        <td className="muted">{f.from ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {built.notes.map((n) => (
                  <div key={n} className="note">
                    {n}
                  </div>
                ))}
                {built.unsupported.map((u) => (
                  <div key={u.path} className="err">
                    {u.path}: {u.reason}
                  </div>
                ))}
                <p className="muted">
                  Change a value in Specification and press Build model again: every feature is
                  rebuilt from the specification.
                </p>
              </div>
            ) : (
              <p className="muted">Build the model to see its feature tree.</p>
            ))}

          {tab === 'versions' && (
            <div>
              {compare && (
                <p>
                  {compare.from} → {compare.to}: mass {fmt(compare.mass.from)} →{' '}
                  {fmt(compare.mass.to)} kg, factor of safety {fmt(compare.factorOfSafety.from)}{' '}
                  → {fmt(compare.factorOfSafety.to)}. Changed:{' '}
                  {compare.changes.map((c) => c.path).join(', ') || 'nothing'}.
                </p>
              )}
              <table>
                <thead>
                  <tr>
                    <th>Version</th>
                    <th>Note</th>
                    <th>Mass (kg)</th>
                    <th>Factor of safety</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {versions.map((v) => (
                    <tr key={v.n}>
                      <td>{v.label}</td>
                      <td>{v.note}</td>
                      <td>{fmt(v.summary.massKg)}</td>
                      <td>{fmt(v.summary.factorOfSafety)}</td>
                      <td>
                        <button className="small" onClick={() => restore(v.n)}>
                          Restore
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {versions.length === 0 && (
                <p className="muted">
                  A version is saved each time a complete, valid specification changes.
                </p>
              )}
            </div>
          )}

          {tab === 'prompt' && (
            <textarea
              readOnly
              rows={16}
              value={ENGINEERING_INTERPRETATION_PROMPT}
              style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }}
              aria-label="Interpretation prompt"
            />
          )}
        </section>
      )}
    </main>
  );
}
