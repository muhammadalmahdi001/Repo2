import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { History } from '../model/tree.js';
import { solveSketch, DIMENSIONS } from '../model/solver2d.js';
import { addArc, addCircle, addConstraint, addLine, addPoint, addRectangle, removeConstraint, removeEntities } from '../model/sketch.js';
import { arcGeometry, arcPath, availableConstraints, availableDimensions, dimensionAnchor, fitView, gridStep, hitTest, pointsOf, snapToGrid, zoomAt } from './logic.js';
import { fmt } from '../viewer/pick.js';

const TOOLS = [['select', 'Select'], ['line', 'Line'], ['rect', 'Rectangle'], ['circle', 'Circle'], ['arc', 'Arc']];
const HINTS = {
  select: 'Tap geometry to select it (tap again to deselect). Drag a point to move it. Drag empty space to pan.',
  line: 'Tap to start a line, tap for each next point. Press Finish (or Esc) to stop.',
  rect: 'Tap two opposite corners.',
  circle: 'Tap the centre, then tap a point on the circle.',
  arc: 'Tap the centre, the start point, then the end point (counter-clockwise from start to end).',
};
const MARK = { horizontal: 'H', vertical: 'V', parallel: '||', perpendicular: '_|_', equal: '=', tangent: 'T', fixed: 'fix', midpoint: 'mid', pointOnLine: 'on', pointOnCircle: 'on', symmetric: 'sym', coincident: '' };
const LABEL = { coincident: 'Coincident', horizontal: 'Horizontal', vertical: 'Vertical', parallel: 'Parallel', perpendicular: 'Perpendicular', equal: 'Equal', fixed: 'Fixed', pointOnLine: 'Point on line', pointOnCircle: 'Point on circle', midpoint: 'Midpoint', tangent: 'Tangent', symmetric: 'Symmetric', distance: 'Distance', hdistance: 'Horizontal distance', vdistance: 'Vertical distance', length: 'Length', radius: 'Radius', diameter: 'Diameter', angle: 'Angle' };

function solveOrKeep(sketch) {
  try {
    const r = solveSketch(sketch);
    return { sketch: r.ok ? r.sketch : sketch, info: { ok: r.ok, state: r.state, dof: r.dof, redundant: r.redundant, conflicts: r.conflicts, error: null } };
  } catch (e) {
    return { sketch, info: { ok: false, state: 'error', dof: 0, redundant: 0, conflicts: [], error: e.message } };
  }
}

export default function SketchEditor({ initial, title, onDone, onCancel }) {
  const histRef = useRef(null);
  if (!histRef.current) histRef.current = new History(solveOrKeep(JSON.parse(JSON.stringify(initial))).sketch);
  const [sketch, setSketch] = useState(histRef.current.present);
  const [info, setInfo] = useState(() => solveOrKeep(histRef.current.present).info);
  const [tool, setTool] = useState('select');
  const [construction, setConstruction] = useState(false);
  const [auto, setAuto] = useState(true);
  const [snap, setSnap] = useState(true);
  const [selection, setSelection] = useState([]);
  const [draft, setDraft] = useState(null); // { points: [snap results], cursor }
  const [cursor, setCursor] = useState(null);
  const [drag, setDrag] = useState(null); // { id, preview }
  const [dimEdit, setDimEdit] = useState(null); // { spec, label, value }
  const [size, setSize] = useState({ w: 800, h: 500 });
  const [measured, setMeasured] = useState(false);
  const [view, setView] = useState({ cx: 400, cy: 250, scale: 8 });
  const stage = useRef(null);
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const fitted = useRef(false);

  const shown = drag?.preview ?? sketch;
  const toScreen = useCallback((p) => [view.cx + p[0] * view.scale, view.cy - p[1] * view.scale], [view]);
  const toSketch = useCallback((x, y) => [(x - view.cx) / view.scale, (view.cy - y) / view.scale], [view]);
  const step = gridStep(view.scale);

  const commit = useCallback((next, label, mergeKey = null) => {
    const solved = solveOrKeep(next);
    histRef.current.commit(solved.sketch, label, mergeKey);
    setSketch(solved.sketch);
    setInfo(solved.info);
  }, []);
  const undo = () => {
    const prev = histRef.current.undo();
    if (prev) {
      setSketch(prev);
      setInfo(solveOrKeep(prev).info);
      setSelection([]);
      setDraft(null);
    }
  };
  const redo = () => {
    const next = histRef.current.redo();
    if (next) {
      setSketch(next);
      setInfo(solveOrKeep(next).info);
    }
  };

  useEffect(() => {
    const el = stage.current;
    const ro = new ResizeObserver(() => {
      setSize({ w: el.clientWidth, h: el.clientHeight });
      setMeasured(true);
    });
    ro.observe(el);
    const wheel = (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setView((v) => zoomAt(v, e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', wheel);
    };
  }, []);
  useEffect(() => {
    // Fit once, after the container has been measured for real (not with the placeholder size).
    if (!fitted.current && measured && size.w > 50) {
      fitted.current = true;
      setView(fitView(sketch, size.w, size.h));
    }
  }, [size, sketch, measured]);
  useEffect(() => {
    const key = (e) => {
      if (e.target.tagName === 'INPUT') return;
      if (e.key === 'Escape') {
        setDraft(null);
        setSelection([]);
        setDimEdit(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selection.length) removeSelection();
      else if ((e.ctrlKey || e.metaKey) && e.key === 'z') (e.preventDefault(), e.shiftKey ? redo() : undo());
      else if ((e.ctrlKey || e.metaKey) && e.key === 'y') (e.preventDefault(), redo());
    };
    globalThis.addEventListener('keydown', key);
    return () => globalThis.removeEventListener('keydown', key);
  });

  const removeSelection = () => {
    if (!selection.length) return;
    const next = JSON.parse(JSON.stringify(sketch));
    removeEntities(next, selection);
    commit(next, 'Delete');
    setSelection([]);
  };

  // ---- pointer handling ----
  const local = (e) => {
    const r = stage.current.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const snapAt = (px, py) => {
    const raw = toSketch(px, py);
    const pts = pointsOf(shown);
    let best = null;
    for (const [id, p] of pts) {
      const d = Math.hypot(p[0] - raw[0], p[1] - raw[1]) * view.scale;
      if (d < 14 && (!best || d < best.d)) best = { id, pos: p, d };
    }
    if (best) return { id: best.id, pos: best.pos };
    return { pos: snap ? [snapToGrid(raw[0], step), snapToGrid(raw[1], step)] : raw };
  };

  const onPointerDown = (e) => {
    stage.current.setPointerCapture?.(e.pointerId);
    const [px, py] = local(e);
    pointers.current.set(e.pointerId, { x: px, y: py });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), mid: [(a.x + b.x) / 2, (a.y + b.y) / 2] };
      setDrag(null);
      return;
    }
    const raw = toSketch(px, py);
    const hit = hitTest(shown, raw, 12 / view.scale);
    gesture.current = { kind: 'press', x: px, y: py, hit, moved: false, view };
    if (tool === 'select' && hit && shown.entities.find((x) => x.id === hit)?.type === 'point') gesture.current.kind = 'point';
  };

  const onPointerMove = (e) => {
    const [px, py] = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: px, y: py });
    const g = gesture.current;
    if (g?.kind === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      setView((v) => {
        const z = zoomAt(v, mid[0], mid[1], d / g.d);
        return { ...z, cx: z.cx + mid[0] - g.mid[0], cy: z.cy + mid[1] - g.mid[1] };
      });
      gesture.current = { ...g, d, mid };
      return;
    }
    setCursor(snapAt(px, py).pos);
    if (!g) return;
    const moved = Math.hypot(px - g.x, py - g.y) > 5;
    if (moved) g.moved = true;
    if (!g.moved) return;
    if (g.kind === 'point') {
      const raw = toSketch(px, py);
      const r = (() => {
        try {
          return solveSketch(sketch, { fixPoints: { [g.hit]: raw } });
        } catch {
          return null;
        }
      })();
      if (r?.ok) setDrag({ id: g.hit, preview: r.sketch });
    } else if (g.kind === 'press' && (tool === 'select' || !g.hit)) {
      // drag on empty space pans
      if (tool === 'select') setView({ ...g.view, cx: g.view.cx + px - g.x, cy: g.view.cy + py - g.y });
    }
  };

  const onPointerUp = (e) => {
    const [px, py] = local(e);
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g?.kind === 'pinch') {
      if (pointers.current.size < 2) gesture.current = null;
      return;
    }
    gesture.current = null;
    if (!g) return;
    if (g.kind === 'point' && g.moved) {
      if (drag?.preview) commit(drag.preview, 'Move point');
      setDrag(null);
      return;
    }
    if (g.moved && tool === 'select') return;
    handleClick(px, py, g.hit);
  };

  const finishDraft = () => setDraft(null);

  function handleClick(px, py, hit) {
    if (tool === 'select') {
      if (!hit) return setSelection([]);
      setSelection((s) => (s.includes(hit) ? s.filter((x) => x !== hit) : [...s, hit]));
      return;
    }
    const s = snapAt(px, py);
    const points = [...(draft?.points ?? []), s];
    const next = JSON.parse(JSON.stringify(sketch));
    const ensure = (sn) => sn.id ?? addPoint(next, sn.pos[0], sn.pos[1], construction);
    if (tool === 'line') {
      if (points.length === 1) return setDraft({ points });
      const [a, b] = points.slice(-2);
      const [ida, idb] = [ensure(a), ensure(b)];
      if (ida === idb) return;
      const line = addLine(next, ida, idb, construction);
      if (auto) {
        const dx = Math.abs(b.pos[0] - a.pos[0]);
        const dy = Math.abs(b.pos[1] - a.pos[1]);
        if (dy < dx * 0.07 && dx > 0) addConstraint(next, { type: 'horizontal', line });
        else if (dx < dy * 0.07 && dy > 0) addConstraint(next, { type: 'vertical', line });
      }
      commit(next, 'Line');
      // continue the chain from the end point (it now exists, so reuse its id)
      setDraft({ points: [{ id: idb, pos: b.pos }] });
    } else if (tool === 'rect') {
      if (points.length === 1) return setDraft({ points });
      const [a, b] = points;
      if (Math.abs(a.pos[0] - b.pos[0]) < 1e-9 || Math.abs(a.pos[1] - b.pos[1]) < 1e-9) return setDraft(null);
      addRectangle(next, a.pos[0], a.pos[1], b.pos[0], b.pos[1]);
      if (construction) next.entities.filter((e) => !sketch.entities.some((o) => o.id === e.id)).forEach((e) => (e.construction = true));
      commit(next, 'Rectangle');
      setDraft(null);
    } else if (tool === 'circle') {
      if (points.length === 1) return setDraft({ points });
      const [c, edge] = points;
      const r = Math.hypot(edge.pos[0] - c.pos[0], edge.pos[1] - c.pos[1]);
      if (r < 1e-9) return setDraft(null);
      addCircle(next, ensure(c), r, construction);
      commit(next, 'Circle');
      setDraft(null);
    } else if (tool === 'arc') {
      if (points.length < 3) return setDraft({ points });
      const [c, a, endClick] = points;
      const r = Math.hypot(a.pos[0] - c.pos[0], a.pos[1] - c.pos[1]);
      const ang = Math.atan2(endClick.pos[1] - c.pos[1], endClick.pos[0] - c.pos[0]);
      if (r < 1e-9) return setDraft(null);
      const idc = ensure(c);
      const ida = ensure(a);
      const idb = addPoint(next, c.pos[0] + r * Math.cos(ang), c.pos[1] + r * Math.sin(ang), construction);
      addArc(next, idc, ida, idb, construction);
      commit(next, 'Arc');
      setDraft(null);
    }
  }

  // ---- constraints and dimensions ----
  const constraints = useMemo(() => availableConstraints(sketch, selection), [sketch, selection]);
  const dimensions = useMemo(() => availableDimensions(sketch, selection), [sketch, selection]);
  const applyConstraint = (spec) => {
    const next = JSON.parse(JSON.stringify(sketch));
    addConstraint(next, spec);
    commit(next, LABEL[spec.type]);
    setSelection([]);
  };
  const applyDimension = (spec, value) => {
    if (!Number.isFinite(value) || (spec.type !== 'angle' && spec.type !== 'hdistance' && spec.type !== 'vdistance' && !(value > 0))) return;
    const next = JSON.parse(JSON.stringify(sketch));
    addConstraint(next, { ...spec, value });
    commit(next, LABEL[spec.type]);
    setSelection([]);
    setDimEdit(null);
  };
  const editValue = (id, value) => {
    if (!Number.isFinite(value)) return;
    const next = JSON.parse(JSON.stringify(sketch));
    const c = next.constraints.find((x) => x.id === id);
    if (c) c.value = value;
    commit(next, 'Edit dimension', `dim:${id}`);
  };
  const dropConstraint = (id) => {
    const next = JSON.parse(JSON.stringify(sketch));
    removeConstraint(next, id);
    commit(next, 'Delete constraint');
  };
  const toggleConstruction = () => {
    if (!selection.length) return;
    const next = JSON.parse(JSON.stringify(sketch));
    for (const e of next.entities) if (selection.includes(e.id) && e.type !== 'point') e.construction = !e.construction;
    commit(next, 'Construction');
  };

  // ---- drawing ----
  const pts = pointsOf(shown);
  const P = (id) => toScreen(pts.get(id));
  const gridLines = [];
  {
    const [x0, y0] = toSketch(0, size.h);
    const [x1, y1] = toSketch(size.w, 0);
    for (let x = Math.ceil(x0 / step) * step, n = 0; x <= x1 && n < 400; x += step, n++) gridLines.push(['v', x, Math.abs(x) < step / 2]);
    for (let y = Math.ceil(y0 / step) * step, n = 0; y <= y1 && n < 400; y += step, n++) gridLines.push(['h', y, Math.abs(y) < step / 2]);
  }
  const stroke = (e) => (selection.includes(e.id) ? { stroke: '#000', strokeWidth: 4 } : e.construction ? { stroke: '#777', strokeWidth: 1.5, strokeDasharray: '6 4' } : { stroke: '#000', strokeWidth: 2 });
  const draftShape = () => {
    if (!draft || !cursor) return null;
    const first = draft.points[0];
    const a = toScreen(first.pos);
    const c = toScreen(cursor);
    if (tool === 'line') return <line x1={a[0]} y1={a[1]} x2={c[0]} y2={c[1]} stroke="#555" strokeWidth="2" strokeDasharray="4 3" />;
    if (tool === 'rect') return <rect x={Math.min(a[0], c[0])} y={Math.min(a[1], c[1])} width={Math.abs(c[0] - a[0])} height={Math.abs(c[1] - a[1])} fill="none" stroke="#555" strokeWidth="2" strokeDasharray="4 3" />;
    if (tool === 'circle') return <circle cx={a[0]} cy={a[1]} r={Math.hypot(c[0] - a[0], c[1] - a[1])} fill="none" stroke="#555" strokeWidth="2" strokeDasharray="4 3" />;
    if (tool === 'arc') {
      if (draft.points.length === 1) return <line x1={a[0]} y1={a[1]} x2={c[0]} y2={c[1]} stroke="#555" strokeDasharray="4 3" />;
      const r = Math.hypot(...draft.points[1].pos.map((v, i) => v - first.pos[i])) * view.scale;
      return <circle cx={a[0]} cy={a[1]} r={r} fill="none" stroke="#999" strokeDasharray="3 3" />;
    }
    return null;
  };
  const labelFor = (c) => {
    const anchor = dimensionAnchor(shown, c);
    if (!anchor) return null;
    const [x, y] = toScreen(anchor);
    return (
      <g key={c.id} transform={`translate(${x},${y - 10})`} style={{ cursor: 'pointer' }} onPointerDown={(e) => e.stopPropagation()} onClick={() => setDimEdit({ id: c.id, label: LABEL[c.type], value: c.value, existing: true })}>
        <rect x="-30" y="-12" width="60" height="18" fill="#fff" stroke={info.conflicts.includes(c.id) ? '#000' : '#666'} strokeWidth={info.conflicts.includes(c.id) ? 3 : 1} rx="3" />
        <text textAnchor="middle" y="2" fontSize="12" fill="#000">{`${c.type === 'radius' ? 'R' : c.type === 'diameter' ? 'D' : ''}${fmt(c.value, 4)}${c.type === 'angle' ? '°' : ''}`}</text>
      </g>
    );
  };
  const markerFor = (c) => {
    const m = MARK[c.type];
    if (!m) return null;
    const e = shown.entities.find((x) => x.id === (c.line ?? c.a ?? c.p));
    let at = null;
    if (e?.type === 'line') at = [(pts.get(e.a)[0] + pts.get(e.b)[0]) / 2, (pts.get(e.a)[1] + pts.get(e.b)[1]) / 2];
    else if (e?.type === 'point') at = [e.x, e.y];
    else if (e?.type === 'circle' || e?.type === 'arc') at = pts.get(e.c);
    if (!at) return null;
    const [x, y] = toScreen(at);
    return <text key={`m${c.id}`} x={x + 6} y={y - 6} fontSize="11" fill="#555">{m}</text>;
  };

  const statusText = info.error ? `Problem: ${info.error}` : !info.ok ? `Conflicting constraints${info.conflicts.length ? `: ${info.conflicts.join(', ')}` : ''}` : info.state === 'fully-constrained' ? 'Fully constrained' : `${info.dof} degree${info.dof === 1 ? '' : 's'} of freedom left`;
  const dims = shown.constraints.filter((c) => DIMENSIONS.has(c.type));

  return (
    <div className="overlay" style={{ padding: 0, alignItems: 'stretch' }}>
      <div className="dialog" style={{ maxWidth: 'none', width: '100%', height: '100%', maxHeight: 'none', borderRadius: 0, display: 'flex', flexDirection: 'column', padding: 8 }}>
        <div className="row tight" style={{ flexWrap: 'wrap' }}>
          <b className="grow">{title}</b>
          <button className="small" onClick={undo} disabled={!histRef.current.canUndo}>Undo</button>
          <button className="small" onClick={redo} disabled={!histRef.current.canRedo}>Redo</button>
          <button className="small" onClick={() => setView(fitView(sketch, size.w, size.h))}>Fit</button>
          <button className="small on" disabled={!info.ok} onClick={() => onDone(sketch)}>Done</button>
          <button className="small" onClick={onCancel}>Cancel</button>
        </div>
        <div className="row tight">
          {TOOLS.map(([id, t]) => <button key={id} className={`small ${tool === id ? 'on' : ''}`} onClick={() => { setTool(id); setDraft(null); }}>{t}</button>)}
          {draft && tool === 'line' && <button className="small" onClick={finishDraft}>Finish line</button>}
          <button className={`small ${construction ? 'on' : ''}`} title="New geometry is a guide only" onClick={() => setConstruction(!construction)}>Construction</button>
          <button className={`small ${auto ? 'on' : ''}`} title="Make near-horizontal/vertical lines exactly so" onClick={() => setAuto(!auto)}>Auto H/V</button>
          <button className={`small ${snap ? 'on' : ''}`} onClick={() => setSnap(!snap)}>Grid snap</button>
        </div>
        <div className="muted" style={{ margin: '2px 0' }}>{HINTS[tool]}</div>
        <div style={{ display: 'flex', flex: 1, minHeight: 0, gap: 8, flexWrap: 'wrap' }}>
          <div ref={stage} style={{ flex: '1 1 420px', minHeight: 240, border: '2px solid #000', position: 'relative', touchAction: 'none', background: '#fff' }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={() => tool === 'line' && finishDraft()}>
            <svg width={size.w} height={size.h} style={{ display: 'block' }}>
              {gridLines.map(([k, v, axis]) => (k === 'v' ? <line key={`v${v}`} x1={toScreen([v, 0])[0]} x2={toScreen([v, 0])[0]} y1="0" y2={size.h} stroke={axis ? '#000' : '#ddd'} strokeWidth={axis ? 1.5 : 1} /> : <line key={`h${v}`} y1={toScreen([0, v])[1]} y2={toScreen([0, v])[1]} x1="0" x2={size.w} stroke={axis ? '#000' : '#ddd'} strokeWidth={axis ? 1.5 : 1} />))}
              {shown.entities.map((e) => {
                if (e.type === 'line') return <line key={e.id} x1={P(e.a)[0]} y1={P(e.a)[1]} x2={P(e.b)[0]} y2={P(e.b)[1]} {...stroke(e)} />;
                if (e.type === 'circle') return <circle key={e.id} cx={P(e.c)[0]} cy={P(e.c)[1]} r={e.r * view.scale} fill="none" {...stroke(e)} />;
                if (e.type === 'arc') return <path key={e.id} d={arcPath(arcGeometry(shown, e), toScreen)} fill="none" {...stroke(e)} />;
                return null;
              })}
              {shown.entities.filter((e) => e.type === 'point').map((e) => {
                const [x, y] = toScreen([e.x, e.y]);
                const on = selection.includes(e.id);
                return <rect key={e.id} x={x - (on ? 6 : 4)} y={y - (on ? 6 : 4)} width={on ? 12 : 8} height={on ? 12 : 8} fill={on ? '#000' : '#fff'} stroke="#000" strokeWidth="2" />;
              })}
              {shown.constraints.map(markerFor)}
              {dims.map(labelFor)}
              {draftShape()}
              {cursor && tool !== 'select' && <circle cx={toScreen(cursor)[0]} cy={toScreen(cursor)[1]} r="4" fill="none" stroke="#000" />}
            </svg>
            <div className="muted" style={{ position: 'absolute', left: 6, bottom: 4, background: '#fff', padding: '0 4px' }}>grid {fmt(step)} mm{cursor ? `   x ${fmt(cursor[0], 3)}  y ${fmt(cursor[1], 3)}` : ''}</div>
          </div>
          <div style={{ flex: '0 1 300px', minWidth: 240, overflow: 'auto', maxHeight: '100%' }}>
            <div className={info.ok ? 'note' : 'err'}>{statusText}{info.ok && info.redundant > 0 ? ` (${info.redundant} redundant)` : ''}</div>
            <h3>Selected</h3>
            {!selection.length && <p className="muted">Select geometry to add constraints or dimensions.</p>}
            <div className="row tight">
              {constraints.map((c) => <button key={c.type + c.label} className="small" onClick={() => applyConstraint(c.spec)}>{c.label}</button>)}
              {dimensions.map((d) => <button key={d.type + d.label} className="small" onClick={() => setDimEdit({ spec: d.spec, label: d.label, value: Number(d.value.toFixed(4)) })}>Dimension: {d.label}</button>)}
              {selection.length > 0 && <button className="small" onClick={toggleConstruction}>Construction on/off</button>}
              {selection.length > 0 && <button className="small" onClick={removeSelection}>Delete</button>}
            </div>
            {selection.length > 0 && !constraints.length && !dimensions.length && <p className="muted">Nothing applies to this combination.</p>}
            {dimEdit && (
              <div className="card" style={{ marginTop: 8 }}>
                <label>{dimEdit.label}{dimEdit.label === 'Angle' ? ' (deg)' : ' (mm)'}
                  <input type="number" step="any" autoFocus value={dimEdit.value} onChange={(e) => setDimEdit({ ...dimEdit, value: e.target.value === '' ? '' : Number(e.target.value) })} />
                </label>
                <div className="row">
                  <button className="on small" onClick={() => (dimEdit.existing ? (editValue(dimEdit.id, dimEdit.value), setDimEdit(null)) : applyDimension(dimEdit.spec, dimEdit.value))}>OK</button>
                  <button className="small" onClick={() => setDimEdit(null)}>Cancel</button>
                </div>
              </div>
            )}
            <h3 style={{ marginTop: 12 }}>Constraints ({sketch.constraints.length})</h3>
            {sketch.constraints.map((c) => (
              <div key={c.id} className="item" style={info.conflicts.includes(c.id) ? { borderWidth: 3 } : undefined}>
                <span className="name">{LABEL[c.type] ?? c.type}</span>
                {DIMENSIONS.has(c.type) && <input type="number" step="any" style={{ width: 90, minHeight: 30, padding: '2px 6px' }} value={c.value} onChange={(e) => editValue(c.id, Number(e.target.value))} />}
                <button className="small" onClick={() => dropConstraint(c.id)}>Delete</button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
