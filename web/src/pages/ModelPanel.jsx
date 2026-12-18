import React, { useMemo, useState } from 'react';
import SketchEditor from '../sketcher/SketchEditor.jsx';
import { FEATURE_TYPES, paramVisible, validateFeature } from '../model/features.js';
import { addFeature, moveFeature, removeFeature, updateFeature } from '../model/tree.js';
import { fmt } from '../viewer/pick.js';

const GROUPS = [['sketch', 'Sketch based'], ['base', 'Base shapes'], ['dress', 'Dress-up'], ['pattern', 'Patterns and bodies']];
const marks = { ok: 'OK', error: 'ERROR', skipped: 'skipped', suppressed: 'off', 'rolled-back': 'later' };
const point = (p) => (p ? p.map((v) => fmt(v, 3)).join(', ') : '-');

export default function ModelPanel({ model, onChange, status, building, history, pickTarget, setPickTarget, rollback, setRollback, selectedId, setSelectedId }) {
  const [adding, setAdding] = useState('extrude');
  const [editing, setEditing] = useState(null); // feature id of the sketch being edited
  const [error, setError] = useState('');
  const selected = model.features.find((f) => f.id === selectedId) ?? null;
  const statusOf = (id) => status.find((s) => s.id === id);
  const sketches = (before) => model.features.slice(0, before < 0 ? model.features.length : before).filter((f) => f.type === 'sketch');
  const guard = (fn) => () => {
    setError('');
    try {
      fn();
    } catch (e) {
      setError(e.message);
    }
  };

  const bodyKeys = useMemo(() => model.features.filter((f) => (f.type === 'primitive' ? (f.params.mode ?? 'new') === 'new' : f.params.mode === 'new')).map((f) => f), [model]);

  const add = guard(() => {
    const { model: next, id } = addFeature(model, adding);
    onChange(next, `Add ${FEATURE_TYPES[adding].label}`);
    setSelectedId(id);
    if (adding === 'sketch') setEditing(id);
  });
  const set = (id, key, value, merge = true) => onChange(updateFeature(model, id, { params: { [key]: value } }), `Edit ${key}`, merge ? `${id}:${key}` : null);
  const index = selected ? model.features.indexOf(selected) : -1;
  const problems = selected ? validateFeature(selected, model) : [];

  function field(f, p) {
    const v = f.params[p.key];
    const label = <span>{p.label}</span>;
    switch (p.type) {
      case 'number':
        return (
          <label key={p.key}>{label}
            <input type="number" step="any" value={Number.isFinite(v) ? v : ''} onChange={(e) => set(f.id, p.key, e.target.value === '' ? null : Number(e.target.value))} />
          </label>
        );
      case 'bool':
        return (
          <label key={p.key} style={{ display: 'flex', gap: 8, alignItems: 'center', textTransform: 'none', letterSpacing: 0, fontSize: 15 }}>
            <input type="checkbox" style={{ width: 22, minHeight: 22 }} checked={Boolean(v)} onChange={(e) => set(f.id, p.key, e.target.checked, false)} />{p.label}
          </label>
        );
      case 'select':
        return (
          <label key={p.key}>{label}
            <select value={v ?? p.default} onChange={(e) => set(f.id, p.key, e.target.value, false)}>{p.options.map(([val, text]) => <option key={val} value={val}>{text}</option>)}</select>
          </label>
        );
      case 'vector':
        return (
          <label key={p.key}>{label}
            <div className="row tight">{[0, 1, 2].map((i) => <input key={i} type="number" step="any" value={Number.isFinite(v?.[i]) ? v[i] : ''} onChange={(e) => { const next = [...(v ?? [0, 0, 0])]; next[i] = e.target.value === '' ? null : Number(e.target.value); set(f.id, p.key, next); }} />)}</div>
          </label>
        );
      case 'sketch':
        return (
          <label key={p.key}>{label}
            <select value={v ?? ''} onChange={(e) => set(f.id, p.key, e.target.value, false)}>
              <option value="">Choose a sketch</option>
              {sketches(index).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        );
      case 'sketches': {
        const list = v ?? [];
        return (
          <div key={p.key}><label>{label}</label>
            {list.map((id, i) => (
              <div className="item" key={`${id}${i}`}>
                <span className="name">{i + 1}. {model.features.find((x) => x.id === id)?.name ?? id}</span>
                <button className="small" disabled={i === 0} onClick={() => { const n = [...list]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; set(f.id, p.key, n, false); }}>Up</button>
                <button className="small" onClick={() => set(f.id, p.key, list.filter((_, k) => k !== i), false)}>Remove</button>
              </div>
            ))}
            <select value="" onChange={(e) => e.target.value && set(f.id, p.key, [...list, e.target.value], false)}>
              <option value="">Add a sketch</option>
              {sketches(index).filter((s) => !list.includes(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        );
      }
      case 'plane': {
        const onFace = typeof v === 'object' && v !== null;
        const picking = pickTarget?.featureId === f.id && pickTarget.key === p.key;
        return (
          <div key={p.key}>
            <label>{label}
              <select value={onFace ? 'face' : v ?? 'XY'} onChange={(e) => (e.target.value === 'face' ? (setPickTarget({ featureId: f.id, key: p.key, type: 'planeFace' }), setRollback(index)) : set(f.id, p.key, e.target.value, false))}>
                <option value="XY">XY (top)</option><option value="XZ">XZ (front)</option><option value="YZ">YZ (side)</option><option value="face">A face of the model</option>
              </select>
            </label>
            {(onFace || picking) && <div className="row"><button className={`small ${picking ? 'on' : ''}`} onClick={() => { setPickTarget(picking ? null : { featureId: f.id, key: p.key, type: 'planeFace' }); setRollback(picking ? null : index); }}>{picking ? 'Tap a flat face in the 3D view' : 'Pick another face'}</button>{onFace && <span className="muted">face at {point(v.face.point)}</span>}</div>}
          </div>
        );
      }
      case 'face': {
        const picking = pickTarget?.featureId === f.id && pickTarget.key === p.key;
        return (
          <div key={p.key}><label>{label}</label>
            <div className="row"><button className={`small ${picking ? 'on' : ''}`} onClick={() => { setPickTarget(picking ? null : { featureId: f.id, key: p.key, type: 'face' }); setRollback(picking ? null : index); }}>{picking ? 'Tap a flat face in the 3D view' : v ? 'Pick another face' : 'Pick a face'}</button>{v && <span className="muted">face at {point(v.point)}</span>}</div>
          </div>
        );
      }
      case 'edges':
      case 'faces': {
        const picking = pickTarget?.featureId === f.id && pickTarget.key === p.key;
        const list = v ?? [];
        return (
          <div key={p.key}><label>{label} ({list.length})</label>
            <div className="row"><button className={`small ${picking ? 'on' : ''}`} onClick={() => { setPickTarget(picking ? null : { featureId: f.id, key: p.key, type: p.type }); setRollback(picking ? null : index); }}>{picking ? `Tap ${p.type} in the 3D view, then Done` : `Pick ${p.type}`}</button>{list.length > 0 && <button className="small" onClick={() => set(f.id, p.key, [], false)}>Clear</button>}</div>
            {list.map((r, i) => <div className="muted" key={i}>{p.type === 'edges' ? `${(r.type ?? 'edge').toLowerCase()} at ${point(r.point)}` : `face at ${point(r.point)}`}</div>)}
          </div>
        );
      }
      case 'feature':
        return (
          <label key={p.key}>{label}
            <select value={v ?? (p.allowBody ? 'body' : '')} onChange={(e) => set(f.id, p.key, e.target.value, false)}>
              {p.allowBody ? <option value="body">The whole solid</option> : <option value="">Choose a feature</option>}
              {model.features.slice(0, index).filter((x) => ['extrude', 'revolve', 'sweep', 'loft', 'hole', 'primitive'].includes(x.type)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        );
      case 'body':
        return (
          <label key={p.key}>{label}
            <select value={v ?? ''} onChange={(e) => set(f.id, p.key, e.target.value, false)}>
              <option value="">Choose a body</option>
              {bodyKeys.filter((x) => model.features.indexOf(x) < index).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        );
      case 'axis': {
        const sk = model.features.find((x) => x.id === f.params.sketch);
        const lines = sk ? sk.params.sketch.entities.filter((e) => e.type === 'line') : [];
        const mode = typeof v === 'object' && v ? 'line' : v ?? 'Y';
        return (
          <div key={p.key}>
            <label>{label}
              <select value={mode} onChange={(e) => set(f.id, p.key, e.target.value === 'line' ? { line: lines[0]?.id } : e.target.value, false)}>
                <option value="X">Sketch X axis</option><option value="Y">Sketch Y axis</option><option value="line" disabled={!lines.length}>A line in the sketch</option>
              </select>
            </label>
            {mode === 'line' && <select value={v.line ?? ''} onChange={(e) => set(f.id, p.key, { line: e.target.value }, false)}>{lines.map((l) => <option key={l.id} value={l.id}>{l.id}{l.construction ? ' (construction)' : ''}</option>)}</select>}
          </div>
        );
      }
      case 'axisline': {
        const axis = v ?? { origin: [0, 0, 0], direction: [0, 0, 1] };
        const vec3 = (key, text) => (
          <label key={key}>{text}
            <div className="row tight">{[0, 1, 2].map((i) => <input key={i} type="number" step="any" value={Number.isFinite(axis[key][i]) ? axis[key][i] : ''} onChange={(e) => { const next = { ...axis, [key]: [...axis[key]] }; next[key][i] = e.target.value === '' ? null : Number(e.target.value); set(f.id, p.key, next); }} />)}</div>
          </label>
        );
        return <div key={p.key}>{vec3('origin', 'Axis point (x, y, z)')}{vec3('direction', 'Axis direction (x, y, z)')}</div>;
      }
      default:
        return null;
    }
  }

  return (
    <>
      {editing && (
        <SketchEditor
          title={`Editing ${model.features.find((f) => f.id === editing)?.name}`}
          initial={model.features.find((f) => f.id === editing).params.sketch}
          onCancel={() => setEditing(null)}
          onDone={(sketch) => {
            onChange(updateFeature(model, editing, { params: { sketch } }), 'Edit sketch');
            setEditing(null);
          }}
        />
      )}
      <div className="row tight">
        <button className="small" onClick={history.undo} disabled={!history.canUndo}>Undo</button>
        <button className="small" onClick={history.redo} disabled={!history.canRedo}>Redo</button>
        <span className="muted grow">{building ? 'Rebuilding' : `${model.features.length} feature${model.features.length === 1 ? '' : 's'}`}</span>
      </div>
      <div className="row tight">
        <select className="grow" value={adding} onChange={(e) => setAdding(e.target.value)}>
          {GROUPS.map(([g, text]) => <optgroup key={g} label={text}>{Object.entries(FEATURE_TYPES).filter(([, d]) => d.group === g).map(([t, d]) => <option key={t} value={t}>{d.label}</option>)}</optgroup>)}
        </select>
        <button className="small on" onClick={add}>Add</button>
      </div>
      {error && <div className="err">{error}</div>}
      {!model.features.length && <p className="muted">The model is empty. Add a Sketch and then an Extrude, or start from a Base shape.</p>}
      {model.features.map((f, i) => {
        const st = statusOf(f.id);
        return (
          <div key={f.id}>
            <div className={`item ${f.id === selectedId ? 'active' : ''}`}>
              <span className="name" onClick={() => { setSelectedId(f.id === selectedId ? null : f.id); setPickTarget(null); }} title={f.name}>{i + 1}. {f.name}<span className="muted"> {FEATURE_TYPES[f.type]?.label}</span></span>
              <span className="muted">{st ? marks[st.state] ?? st.state : ''}</span>
              <button className="small" title="Move up" disabled={i === 0} onClick={guard(() => onChange(moveFeature(model, f.id, i - 1), 'Move'))}>Up</button>
              <button className="small" title="Move down" disabled={i === model.features.length - 1} onClick={guard(() => onChange(moveFeature(model, f.id, i + 1), 'Move'))}>Dn</button>
            </div>
            {st?.state === 'error' && <div className="err">{st.error}</div>}
            {st?.warning && <div className="note">{st.warning}</div>}
          </div>
        );
      })}
      {selected && (
        <div className="card" style={{ marginTop: 10 }}>
          <label>Name<input value={selected.name} onChange={(e) => onChange(updateFeature(model, selected.id, { name: e.target.value }), 'Rename', `${selected.id}:name`)} /></label>
          {FEATURE_TYPES[selected.type].params.filter((p) => paramVisible(p, selected.params)).map((p) => field(selected, p))}
          {selected.type === 'sketch' && (
            <div className="row">
              <button className="on" onClick={() => setEditing(selected.id)}>Edit sketch</button>
              <span className="muted">{selected.params.sketch.entities.length} items, {selected.params.sketch.constraints.length} constraints{statusOf(selected.id)?.constraint ? `, ${statusOf(selected.id).constraint.replace('-', ' ')}` : ''}</span>
            </div>
          )}
          {problems.length > 0 && <div className="note">{problems.join('. ')}</div>}
          <div className="row">
            <button className={`small ${rollback === index ? 'on' : ''}`} title="Show the model as it was before this feature" onClick={() => setRollback(rollback === index ? null : index)}>Show model before this</button>
            <button className="small" onClick={() => onChange(updateFeature(model, selected.id, { suppressed: !selected.suppressed }), 'Suppress')}>{selected.suppressed ? 'Unsuppress' : 'Suppress'}</button>
            <button className="small" onClick={guard(() => { onChange(removeFeature(model, selected.id), 'Delete feature'); setSelectedId(null); setRollback(null); setPickTarget(null); })}>Delete</button>
          </div>
          {pickTarget && <div className="row"><button className="small on" onClick={() => { setPickTarget(null); setRollback(null); }}>Done picking</button></div>}
        </div>
      )}
    </>
  );
}
