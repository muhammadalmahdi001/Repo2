import React, { useCallback, useEffect, useRef, useState } from 'react';
import Viewer from '../viewer/Viewer.jsx';
import ModelPanel from './ModelPanel.jsx';
import { emptyModel, History, updateFeature } from '../model/tree.js';
import { useApp } from '../ui/app.jsx';
import { fmt, massGrams, pointDistance, sectionPlane } from '../viewer/pick.js';
import { humanSize, readFile, safeName, saveBytes } from '../lib/download.js';
import { diffStates, newId } from '../lib/revisions.js';
import { packProject } from '../lib/projectfile.js';

const MATERIALS = [['Steel (nominal)', 7.85], ['Stainless steel (nominal)', 8.0], ['Aluminium (nominal)', 2.7], ['Titanium (nominal)', 4.51], ['ABS plastic (nominal)', 1.05], ['PLA plastic (nominal)', 1.24]];
const QUALITY = { coarse: { tolerance: 0.2, angularTolerance: 0.3 }, normal: { tolerance: 0.05, angularTolerance: 0.1 }, fine: { tolerance: 0.01, angularTolerance: 0.05 } };

const serialise = (bodies, model) => ({ bodies: bodies.map(({ uid, name, source, visible }) => ({ id: uid, name, source, visible })), model });
const fromState = (state) => (state?.bodies ?? []).map((b) => ({ uid: b.id, name: b.name, source: b.source, visible: b.visible !== false }));

export default function Workspace({ projectId }) {
  const { store, kernel, limits, device, ensureConsent } = useApp();
  const viewer = useRef(null);
  const kmap = useRef(new Map()); // uid -> { kernelId, display }
  const [project, setProject] = useState(null);
  const [bodies, setBodies] = useState([]);
  const bodiesRef = useRef([]);
  bodiesRef.current = bodies;
  const [activeUid, setActive] = useState(null);
  const activeUidRef = useRef(null);
  activeUidRef.current = activeUid;
  const [panel, setPanel] = useState('model');
  const [model, setModel] = useState(emptyModel());
  const modelRef = useRef(model);
  modelRef.current = model;
  const histRef = useRef(new History(emptyModel()));
  const [buildStatus, setBuildStatus] = useState([]);
  const [building, setBuilding] = useState(false);
  const [modelBodies, setModelBodies] = useState([]); // [{ uid, name, kernelId }]
  const [pickTarget, setPickTarget] = useState(null);
  const [rollback, setRollback] = useState(null);
  const [selectedFeature, setSelectedFeature] = useState(null);
  const [buildNonce, setBuildNonce] = useState(0);
  const buildSeq = useRef(0);
  const prevModelIds = useRef([]);
  const [status, setStatus] = useState({ loading: true, error: '', notice: '' });
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState('none');
  const [points, setPoints] = useState([]);
  const [picks, setPicks] = useState([]);
  const [hover, setHover] = useState(null);
  const [relation, setRelation] = useState(null);
  const [section, setSection] = useState({ on: false, axis: 'x', offset: 0, flip: false });
  const [range, setRange] = useState([-100, 100]);
  const [density, setDensity] = useState(7.85);
  const [measured, setMeasured] = useState(null);
  const [log, setLog] = useState([]);
  const [message, setMessage] = useState('');
  const [shape, setShape] = useState({ kind: 'box', length: 100, width: 50, height: 20, radius: 10 });
  const [exportOpts, setExportOpts] = useState({ format: 'step', scope: 'all', quality: 'normal' });
  const fileRef = useRef(null);
  const scene = () => viewer.current?.scene;
  const fail = (e) => setStatus((s) => ({ ...s, loading: false, error: e?.message ?? String(e) }));
  const guard = (fn) => async (...a) => {
    setStatus((s) => ({ ...s, error: '' }));
    try {
      return await fn(...a);
    } catch (e) {
      if (e.code === 'cancelled') setStatus((s) => ({ ...s, notice: 'Cancelled' }));
      else fail(e);
    }
  };

  // ---- building bodies in the kernel ----
  const build = useCallback(
    async (spec) => {
      const s = spec.source;
      let summary;
      if (s.type === 'primitive') summary = await kernel.call('primitive', [s.kind, s.params, spec.name], { label: `Building ${spec.name}` });
      else if (s.type === 'step' || s.type === 'stl') {
        const bytes = new Uint8Array(await store.getBlob(s.hash));
        summary = await kernel.call(s.type === 'step' ? 'importStep' : 'importStl', [bytes, spec.name], { label: `Reading ${spec.name}`, transfer: [bytes.buffer] });
      } else if (s.type === 'section') {
        const parent = kmap.current.get(s.of);
        if (!parent) throw new Error('The body this cut came from is missing');
        summary = await kernel.call('section', [parent.kernelId, { origin: s.origin, normal: s.normal }], { label: 'Cutting' });
      } else throw new Error(`Unknown body source ${s.type}`);
      const display = await kernel.call('display', [summary.id], { label: `Preparing ${spec.name}` });
      const triangles = display.indices.length / 3;
      if (triangles > limits.maxViewerTriangles) {
        await kernel.call('dispose', [summary.id]);
        throw new Error(`${spec.name} has ${triangles.toLocaleString('en-US')} triangles; this device is limited to ${limits.maxViewerTriangles.toLocaleString('en-US')}`);
      }
      return { kernelId: summary.id, display, summary };
    },
    [kernel, store, limits]
  );

  const place = useCallback((spec, built) => {
    kmap.current.set(spec.uid, built);
    scene()?.addBody(built.display, { visible: spec.visible });
  }, []);

  const rebuild = useCallback(
    async (specs) => {
      scene()?.clear();
      kmap.current.clear();
      const failed = [];
      for (const spec of specs) {
        try {
          place(spec, await build(spec));
        } catch (e) {
          failed.push(`${spec.name}: ${e.message}`);
          if (e.code === 'cancelled' || e.code === 'timeout' || e.code === 'memory') break;
        }
      }
      scene()?.setView('iso');
      if (failed.length) setStatus((s) => ({ ...s, error: `Could not load: ${failed.join('; ')}` }));
    },
    [build, place]
  );

  const loadHead = useCallback(
    async (project) => {
      const rev = (await store.revisions(project.id)).find((r) => r.id === project.head);
      const specs = fromState(rev?.state);
      setBodies(specs);
      setActive(specs[0]?.uid ?? null);
      const savedModel = rev?.state?.model ?? emptyModel();
      setModel(savedModel);
      histRef.current.reset(savedModel);
      setSelectedFeature(null);
      setRollback(null);
      setPickTarget(null);
      if ((specs.length || savedModel.features.length) && !(await ensureConsent())) {
        setStatus({ loading: false, error: '', notice: 'Permission to run on this device is needed to open the models.' });
        return;
      }
      await rebuild(specs);
      setBuildNonce((n) => n + 1);
      setLog(await store.log(project.id));
      setDirty(false);
      setStatus((s) => ({ ...s, loading: false }));
    },
    [store, rebuild, ensureConsent]
  );

  useEffect(() => {
    if (!store) return undefined;
    let alive = true;
    (async () => {
      const p = await store.getProject(projectId);
      if (!alive) return;
      if (!p) return fail(new Error('This project was not found in this browser'));
      setProject(p);
      await loadHead(p);
    })().catch(fail);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, projectId]);

  useEffect(
    () =>
      kernel.onReset((err) => {
        kmap.current.clear();
        setMeasured(null);
        setRelation(null);
        setStatus((s) => ({ ...s, notice: err.code === 'reset' ? '' : `${err.message}. The CAD kernel was restarted and your bodies are being reloaded.` }));
        if (err.code !== 'reset') setTimeout(() => rebuild(bodiesRef.current).then(() => setBuildNonce((n) => n + 1)).catch(fail), 0);
      }),
    [kernel, rebuild]
  );

  // Leaving the workspace frees everything this project put in the kernel.
  useEffect(() => () => kernel.kill(null), [kernel]);

  const changeModel = (next, label, mergeKey = null) => {
    if (histRef.current.commit(next, label, mergeKey)) {
      setModel(histRef.current.present);
      setDirty(true);
    }
  };
  const historyApi = {
    undo: () => {
      const m = histRef.current.undo();
      if (m) (setModel(m), setDirty(true));
    },
    redo: () => {
      const m = histRef.current.redo();
      if (m) (setModel(m), setDirty(true));
    },
    canUndo: histRef.current.canUndo,
    canRedo: histRef.current.canRedo,
  };

  // Rebuild the parametric model in the kernel whenever it changes (debounced; stale results are dropped).
  useEffect(() => {
    if (!store || status.loading) return undefined;
    const seq = ++buildSeq.current;
    const timer = setTimeout(async () => {
      const stale = () => seq !== buildSeq.current;
      try {
        const current = modelRef.current;
        if (!current.features.length && !prevModelIds.current.length) return setBuildStatus([]);
        if (current.features.length && !(await ensureConsent())) return;
        setBuilding(true);
        const out = await kernel.call('buildModel', [current, { upTo: rollback ?? undefined }], { label: 'Rebuilding model' });
        if (stale()) return;
        const loaded = [];
        for (const b of out.bodies) {
          const display = await kernel.call('display', [b.id], { label: 'Preparing view' });
          if (stale()) return;
          if (display.indices.length / 3 > limits.maxViewerTriangles) throw new Error(`${b.name} has too many triangles for this device`);
          loaded.push({ uid: `model:${b.key}`, name: b.name, kernelId: b.id, display, summary: b });
        }
        for (const id of prevModelIds.current) scene()?.removeBody(id);
        for (const key of [...kmap.current.keys()]) if (key.startsWith('model:')) kmap.current.delete(key);
        const hadBodies = kmap.current.size > 0 || prevModelIds.current.length > 0;
        for (const b of loaded) {
          kmap.current.set(b.uid, { kernelId: b.kernelId, display: b.display, summary: b.summary });
          scene()?.addBody(b.display, { visible: true });
        }
        prevModelIds.current = loaded.map((b) => b.kernelId);
        setModelBodies(loaded.map(({ uid, name, kernelId }) => ({ uid, name, kernelId })));
        setBuildStatus(out.status);
        if (!hadBodies && loaded.length) scene()?.setView('iso');
        if (activeUidRef.current?.startsWith('model:') && !loaded.some((b) => b.uid === activeUidRef.current)) setActive(null);
      } catch (e) {
        if (!stale() && e.code !== 'cancelled' && e.code !== 'reset') fail(e);
      } finally {
        if (!stale()) setBuilding(false);
      }
    }, 220);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, rollback, buildNonce, store, status.loading]);

  useEffect(() => {
    const warn = (e) => {
      if (dirty) e.preventDefault();
    };
    globalThis.addEventListener('beforeunload', warn);
    return () => globalThis.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // ---- adding things ----
  const addSpec = async (spec) => {
    if (!(await ensureConsent())) throw new Error('Permission to run on this device is needed');
    const built = await build(spec);
    place(spec, built);
    setBodies((b) => [...b, spec]);
    setActive(spec.uid);
    setDirty(true);
    if (kmap.current.size === 1) scene()?.setView('iso');
  };

  const importFile = guard(async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    for (const file of files) {
      const ext = file.name.split('.').pop().toLowerCase();
      const type = ext === 'step' || ext === 'stp' ? 'step' : ext === 'stl' ? 'stl' : null;
      if (!type) throw new Error(`${file.name}: choose a .step, .stp or .stl file`);
      const maxBytes = device.mobile ? 100e6 : 400e6;
      if (file.size > maxBytes) throw new Error(`${file.name} is ${humanSize(file.size)}; this device is limited to ${humanSize(maxBytes)} per file`);
      setStatus((s) => ({ ...s, notice: `Importing ${file.name}` }));
      const hash = await store.putBlob(await readFile(file));
      await addSpec({ uid: newId(), name: file.name.replace(/\.[^.]+$/, ''), source: { type, hash, file: file.name }, visible: true });
    }
    setStatus((s) => ({ ...s, notice: '' }));
  });

  const addShape = guard(async () => {
    const { kind, length, width, height, radius } = shape;
    const params = kind === 'box' ? { length, width, height } : kind === 'cylinder' ? { radius, height } : { radius };
    await addSpec({ uid: newId(), name: kind[0].toUpperCase() + kind.slice(1), source: { type: 'primitive', kind, params }, visible: true });
  });

  const removeBody = guard(async (uid) => {
    if (bodiesRef.current.some((b) => b.source.type === 'section' && b.source.of === uid)) throw new Error('Delete the cuts made from this body first');
    const built = kmap.current.get(uid);
    if (built) {
      scene()?.removeBody(built.kernelId);
      await kernel.call('dispose', [built.kernelId]);
      kmap.current.delete(uid);
    }
    setBodies((b) => b.filter((x) => x.uid !== uid));
    if (activeUid === uid) setActive(null);
    setPicks([]);
    setDirty(true);
  });

  const toggle = (uid) => {
    const next = bodies.map((b) => (b.uid === uid ? { ...b, visible: !b.visible } : b));
    setBodies(next);
    const built = kmap.current.get(uid);
    if (built) scene()?.setVisible(built.kernelId, next.find((b) => b.uid === uid).visible);
    setDirty(true);
  };
  const renameBody = (uid) => {
    const name = globalThis.prompt('Body name', bodies.find((b) => b.uid === uid)?.name);
    if (name?.trim()) {
      setBodies(bodies.map((b) => (b.uid === uid ? { ...b, name: name.trim() } : b)));
      setDirty(true);
    }
  };

  // ---- measuring ----
  const uidOf = (kernelId) => [...kmap.current.entries()].find(([, v]) => v.kernelId === kernelId)?.[0];
  const resetMeasure = () => {
    setPoints([]);
    setPicks([]);
    setRelation(null);
  };
  useEffect(resetMeasure, [mode]);

  const builtOf = (kernelId) => [...kmap.current.values()].find((v) => v.kernelId === kernelId);
  const applyPick = (hit) => {
    const f = modelRef.current.features.find((x) => x.id === pickTarget.featureId);
    if (!f) return setPickTarget(null);
    const { key, type } = pickTarget;
    let ref;
    if (type === 'edges') {
      const t = hit.edge;
      const e = t && builtOf(t.body)?.display.edges?.[t.index];
      if (!e?.mid) return;
      ref = { point: e.mid, type: e.type };
    } else {
      const t = hit.face;
      if (!t || t.kind !== 'brep' || t.index < 0) return;
      const fc = builtOf(t.body)?.display.faces?.[t.index];
      if (!fc || fc.type !== 'PLANE' || !fc.normal) throw new Error('Pick a flat face');
      ref = { point: fc.center, normal: fc.normal };
    }
    let value;
    if (type === 'face') value = ref;
    else if (type === 'planeFace') value = { face: ref };
    else {
      const list = f.params[key] ?? [];
      const same = (a, b) => Math.hypot(...a.point.map((v, i) => v - b.point[i])) < 1e-6;
      value = list.some((x) => same(x, ref)) ? list.filter((x) => !same(x, ref)) : [...list, ref];
    }
    changeModel(updateFeature(modelRef.current, f.id, { params: { [key]: value } }), 'Pick reference');
    if (type === 'face' || type === 'planeFace') {
      setPickTarget(null);
      setRollback(null);
    }
  };

  const onPick = guard(async (hit) => {
    if (pickTarget) return applyPick(hit);
    if (mode === 'point') {
      if (!hit.point) return;
      setPoints((p) => (p.length >= 2 ? [hit.point] : [...p, hit.point]));
    } else if (mode === 'face' || mode === 'edge') {
      const target = mode === 'face' ? hit.face : hit.edge;
      if (!target || target.index < 0 || (mode === 'face' && target.kind !== 'brep')) return;
      const ref = { body: target.body, type: mode, index: target.index };
      setRelation(null);
      setPicks((p) => (p.length >= 2 ? [ref] : [...p, ref]));
    } else if (hit.face) {
      const uid = uidOf(hit.face.body);
      if (uid) setActive(uid);
    }
  });

  const onHover = (hit) => {
    const m = pickTarget ? (pickTarget.type === 'edges' ? 'edge' : 'face') : mode;
    if (!hit || (m !== 'face' && m !== 'edge')) return setHover(null);
    const t = m === 'face' ? hit.face : hit.edge;
    setHover(t && t.index >= 0 && (m === 'edge' || t.kind === 'brep') ? { body: t.body, type: m, index: t.index, slot: 'hover' } : null);
  };

  useEffect(() => {
    const items = [...picks.map((p, i) => ({ ...p, slot: i === 0 ? 'a' : 'b' }))];
    if (hover && !picks.some((p) => p.body === hover.body && p.index === hover.index && p.type === hover.type)) items.push(hover);
    // References stored in the selected feature (faces and edges it was told to use).
    const f = panel === 'model' ? model.features.find((x) => x.id === selectedFeature) : null;
    if (f) {
      const nearest = (type, point) => {
        let best = null;
        for (const v of kmap.current.values()) {
          (type === 'face' ? v.display.faces : v.display.edges)?.forEach((x, i) => {
            const at = type === 'face' ? x.center : x.mid;
            if (!at) return;
            const d = Math.hypot(at[0] - point[0], at[1] - point[1], at[2] - point[2]);
            if (!best || d < best.d) best = { d, body: v.kernelId, type, index: i, slot: 'a' };
          });
        }
        return best && best.d < 1e-3 ? best : null;
      };
      for (const [key, v] of Object.entries(f.params)) {
        const list = Array.isArray(v) ? v : v && typeof v === 'object' && v.face ? [v.face] : v && v.point ? [v] : [];
        for (const r of list) {
          if (!r?.point) continue;
          const hit = nearest(r.normal || (r.type === undefined && key !== 'edges') ? 'face' : 'edge', r.point);
          if (hit) items.push(hit);
        }
      }
    }
    scene()?.setHighlights(items);
  }, [picks, hover, section, model, selectedFeature, panel, modelBodies]);

  useEffect(() => {
    if (picks.length !== 2) return undefined;
    let alive = true;
    kernel
      .call('relation', [picks[0], picks[1]], { label: 'Measuring' })
      .then((r) => alive && setRelation(r))
      .catch((e) => alive && e.code !== 'cancelled' && fail(e));
    return () => {
      alive = false;
    };
  }, [picks, kernel]);

  const p2p = points.length === 2 ? pointDistance(points[0], points[1]) : null;
  useEffect(() => {
    if (mode === 'point') scene()?.setMarkers(points, points.length === 2 ? points : null);
    else if (relation?.pointA && relation?.pointB) scene()?.setMarkers([relation.pointA, relation.pointB], [relation.pointA, relation.pointB]);
    else scene()?.setMarkers([]);
  }, [points, relation, mode]);

  const labels = [];
  if (p2p) labels.push({ id: 'p2p', text: `${fmt(p2p.distance)} mm`, point: points[0].map((v, i) => (v + points[1][i]) / 2) });
  if (relation?.pointA && relation?.pointB && relation.distance !== null)
    labels.push({ id: 'rel', text: `${fmt(relation.distance)} mm`, point: relation.pointA.map((v, i) => (v + relation.pointB[i]) / 2) });

  // ---- section view ----
  const syncRange = (axis) => {
    const box = scene()?.bounds();
    if (!box) return;
    const k = { x: 0, y: 1, z: 2 }[axis];
    const lo = box.min.getComponent(k);
    const hi = box.max.getComponent(k);
    setRange([lo, hi]);
    return [lo, hi];
  };
  useEffect(() => {
    if (!section.on) return scene()?.setSection(null);
    scene()?.setSection(sectionPlane(section));
  }, [section]);
  const changeAxis = (axis) => {
    const r = syncRange(axis);
    setSection((s) => ({ ...s, axis, offset: r ? (r[0] + r[1]) / 2 : 0 }));
  };
  const toggleSection = () => {
    if (!section.on) {
      const r = syncRange(section.axis);
      setSection((s) => ({ ...s, on: true, offset: r ? (r[0] + r[1]) / 2 : 0 }));
    } else setSection((s) => ({ ...s, on: false }));
  };
  const keepCut = guard(async () => {
    const uid = activeUid;
    if (uid?.startsWith('model:')) throw new Error('Model bodies are cut by adding a Sketch and an Extrude (cut) feature in the Model tab');
    const parent = kmap.current.get(uid);
    const body = bodies.find((b) => b.uid === uid);
    if (!parent || parent.display.kind !== 'brep') throw new Error('Select a solid (STEP or modelled) body first; STL meshes cannot be cut into new solids');
    const plane = sectionPlane(section);
    await addSpec({ uid: newId(), name: `${body.name} cut`, source: { type: 'section', of: uid, ...plane }, visible: true });
    setSection((s) => ({ ...s, on: false }));
  });

  // ---- properties ----
  const measureActive = guard(async () => {
    const built = kmap.current.get(activeUid);
    if (!built) throw new Error('Select a body first');
    setMeasured({ uid: activeUid, ...(await kernel.call('measure', [built.kernelId], { label: 'Measuring' })) });
  });
  const faceInfo = mode === 'face' ? picks.map((p) => [...kmap.current.values()].find((v) => v.kernelId === p.body)?.display.faces?.[p.index]) : [];
  const edgeInfo = mode === 'edge' ? picks.map((p) => [...kmap.current.values()].find((v) => v.kernelId === p.body)?.display.edges?.[p.index]) : [];

  // ---- export ----
  const doExport = guard(async () => {
    const everything = [...bodies, ...modelBodies.map((b) => ({ uid: b.uid, name: b.name, visible: true }))];
    const pool = exportOpts.scope === 'active' ? everything.filter((b) => b.uid === activeUid) : everything.filter((b) => b.visible);
    const ids = pool.map((b) => kmap.current.get(b.uid)?.kernelId).filter(Boolean);
    if (!ids.length) throw new Error('Nothing to export: show or select a body');
    const f = exportOpts.format;
    const bytes = f === 'step' ? await kernel.call('exportStep', [ids], { label: 'Writing STEP' }) : await kernel.call('exportStl', [ids, { binary: f === 'stl', ...QUALITY[exportOpts.quality] }], { label: 'Writing STL' });
    const name = `${safeName(project.name)}.${f === 'step' ? 'step' : 'stl'}`;
    const mime = f === 'step' ? 'model/step' : 'model/stl';
    await store.addOutput(projectId, { kind: f === 'step' ? 'step' : 'stl', name, mime, data: bytes, meta: { bodies: pool.length } });
    saveBytes(bytes, name, mime);
    setStatus((s) => ({ ...s, notice: `Exported ${name} (${humanSize(bytes.byteLength)}). It is also in Downloads on the Projects page.` }));
  });
  const png = guard(async () => {
    const url = scene().toPng();
    const bytes = Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));
    const name = `${safeName(project.name)}.png`;
    await store.addOutput(projectId, { kind: 'image', name, mime: 'image/png', data: bytes });
    saveBytes(bytes, name, 'image/png');
  });

  // ---- revisions ----
  const save = guard(async () => {
    const { project: p } = await store.saveRevision(projectId, serialise(bodies, model), message || 'Saved');
    setProject(p);
    setLog(await store.log(projectId));
    setMessage('');
    setDirty(false);
  });
  const restore = guard(async (rev) => {
    if (dirty && !globalThis.confirm('Unsaved changes will be lost. Restore this revision?')) return;
    const { project: p } = await store.restoreRevision(projectId, rev.id);
    setProject(p);
    setStatus((s) => ({ ...s, loading: true }));
    await loadHead(p);
  });
  const saveFile = guard(async () => {
    const bytes = await packProject({ project, revisions: await store.revisions(projectId), blobs: await store.blobsFor(projectId) });
    saveBytes(bytes, `${safeName(project.name)}.cadbook`);
  });

  const tabs = [['model', 'Model'], ['bodies', 'Bodies'], ['measure', 'Measure'], ['section', 'Section'], ['export', 'Export'], ['history', 'History']];
  const activeModel = modelBodies.find((b) => b.uid === activeUid);
  const active = bodies.find((b) => b.uid === activeUid) ?? (activeModel ? { uid: activeModel.uid, name: activeModel.name } : undefined);
  const num = (key) => (e) => setShape({ ...shape, [key]: Number(e.target.value) });

  return (
    <div className="ws">
      <Viewer ref={viewer} onPick={onPick} onHover={onHover} labels={labels}>
        {status.loading && <div className="note" style={{ position: 'absolute', left: 8, bottom: 8, background: '#fff' }}>Loading project</div>}
      </Viewer>
      <aside className="side">
        <div className="row tight"><b className="grow">{project?.name ?? ''}{dirty ? ' *' : ''}</b><button className="small" onClick={save} disabled={!dirty}>Save</button></div>
        {status.error && <div className="err">{status.error}</div>}
        {status.notice && <div className="note">{status.notice}</div>}
        <div className="tabs">{tabs.map(([id, t]) => <button key={id} className={`small ${panel === id ? 'on' : ''}`} onClick={() => setPanel(id)}>{t}</button>)}</div>

        {panel === 'model' && (
          <ModelPanel model={model} onChange={changeModel} status={buildStatus} building={building} history={historyApi} pickTarget={pickTarget} setPickTarget={setPickTarget} rollback={rollback} setRollback={setRollback} selectedId={selectedFeature} setSelectedId={setSelectedFeature} />
        )}

        {panel === 'bodies' && (
          <>
            <div className="drop">
              <button className="on" onClick={() => fileRef.current.click()}>Import STEP or STL</button>
              <input ref={fileRef} type="file" multiple hidden onChange={importFile} />
              <p className="muted">STEP gives an exact solid. STL is a triangle mesh: it can be viewed, measured, sectioned and re-exported, but not edited as a solid.</p>
            </div>
            <h3 style={{ marginTop: 14 }}>Add a shape</h3>
            <div className="row">
              <select value={shape.kind} onChange={(e) => setShape({ ...shape, kind: e.target.value })}><option value="box">Box</option><option value="cylinder">Cylinder</option><option value="sphere">Sphere</option></select>
              <button onClick={addShape}>Add</button>
            </div>
            <div className="row">
              {shape.kind === 'box' && ['length', 'width', 'height'].map((k) => <label key={k} className="grow">{k} mm<input type="number" min="0.001" step="any" value={shape[k]} onChange={num(k)} /></label>)}
              {shape.kind !== 'box' && <label className="grow">radius mm<input type="number" min="0.001" step="any" value={shape.radius} onChange={num('radius')} /></label>}
              {shape.kind === 'cylinder' && <label className="grow">height mm<input type="number" min="0.001" step="any" value={shape.height} onChange={num('height')} /></label>}
            </div>
            <h3 style={{ marginTop: 14 }}>Bodies ({bodies.length})</h3>
            {!bodies.length && <p className="muted">Nothing here yet.</p>}
            {bodies.map((b) => {
              const built = kmap.current.get(b.uid);
              return (
                <div key={b.uid} className={`item ${b.uid === activeUid ? 'active' : ''}`}>
                  <button className="small" title="Show or hide" onClick={() => toggle(b.uid)}>{b.visible ? 'Hide' : 'Show'}</button>
                  <span className="name" onClick={() => setActive(b.uid)} title={b.name}>{b.name}<span className="muted"> {built ? (built.display.kind === 'mesh' ? `mesh, ${built.summary.triangles.toLocaleString('en-US')} tri` : `${built.summary.faces} faces`) : 'not loaded'}</span></span>
                  <button className="small" onClick={() => renameBody(b.uid)}>Rename</button>
                  <button className="small" onClick={() => removeBody(b.uid)}>Delete</button>
                </div>
              );
            })}
            {modelBodies.length > 0 && <h3 style={{ marginTop: 14 }}>From the model ({modelBodies.length})</h3>}
            {modelBodies.map((b) => (
              <div key={b.uid} className={`item ${b.uid === activeUid ? 'active' : ''}`}>
                <span className="name" onClick={() => setActive(b.uid)} title={b.name}>{b.name}<span className="muted"> parametric</span></span>
              </div>
            ))}
            {active && (
              <>
                <h3 style={{ marginTop: 14 }}>Properties: {active.name}</h3>
                <div className="row">
                  <label className="grow">Material (nominal density)<select value={density} onChange={(e) => setDensity(Number(e.target.value))}>{MATERIALS.map(([n, d]) => <option key={n} value={d}>{n}, {d} g/cm3</option>)}</select></label>
                </div>
                <button onClick={measureActive}>Calculate properties</button>
                {measured?.uid === activeUid && (
                  <dl className="kv" style={{ marginTop: 8 }}>
                    <dt>Volume</dt><dd>{fmt(measured.volume, 4)} mm3</dd>
                    <dt>Surface area</dt><dd>{fmt(measured.area, 4)} mm2</dd>
                    <dt>Size X, Y, Z</dt><dd>{measured.bounds[1].map((v, i) => fmt(v - measured.bounds[0][i], 4)).join(' x ')} mm</dd>
                    <dt>Centre of mass</dt><dd>{measured.centerOfMass ? measured.centerOfMass.map((v) => fmt(v, 4)).join(', ') : '-'}</dd>
                    <dt>Mass</dt><dd>{fmt(massGrams(measured.volume, density), 5)} g</dd>
                    {measured.kind === 'brep' ? <><dt>Faces / edges</dt><dd>{measured.faces} / {measured.edges}</dd></> : <><dt>Closed mesh</dt><dd>{measured.closed ? 'yes' : 'no: volume is not reliable'}</dd></>}
                  </dl>
                )}
              </>
            )}
          </>
        )}

        {panel === 'measure' && (
          <>
            <div className="row tight">{[['none', 'Select'], ['point', 'Two points'], ['face', 'Faces'], ['edge', 'Edges']].map(([id, t]) => <button key={id} className={`small ${mode === id ? 'on' : ''}`} onClick={() => setMode(id)}>{t}</button>)}</div>
            {mode === 'none' && <p className="muted">Tap a body to select it. Pick a measuring mode to measure.</p>}
            {mode === 'point' && (
              <>
                <p className="muted">Tap two points on the model. Points are read from the displayed surface, so accuracy depends on the mesh quality; use Faces or Edges for exact values on solids.</p>
                {p2p && <dl className="kv"><dt>Distance</dt><dd>{fmt(p2p.distance, 4)} mm</dd><dt>dX, dY, dZ</dt><dd>{p2p.delta.map((v) => fmt(v, 4)).join(', ')}</dd></dl>}
              </>
            )}
            {mode === 'face' && (
              <>
                <p className="muted">Tap one face for its properties, or two for distance and angle. Solid bodies only.</p>
                {faceInfo.map((f, i) => f && (
                  <dl className="kv" key={i}><dt>Face {i === 0 ? 'A' : 'B'}</dt><dd>{f.type.toLowerCase()}</dd><dt>Area</dt><dd>{fmt(f.area, 4)} mm2</dd>{f.radius !== null && <><dt>Radius</dt><dd>{fmt(f.radius, 5)} mm</dd></>}{f.normal && <><dt>Normal</dt><dd>{f.normal.map((v) => fmt(v, 3)).join(', ')}</dd></>}<dt>Centre</dt><dd>{f.center.map((v) => fmt(v, 3)).join(', ')}</dd></dl>
                ))}
              </>
            )}
            {mode === 'edge' && (
              <>
                <p className="muted">Tap one edge for its length and radius, or two for the distance between them.</p>
                {edgeInfo.map((x, i) => x && (
                  <dl className="kv" key={i}><dt>Edge {i === 0 ? 'A' : 'B'}</dt><dd>{x.type.toLowerCase()}</dd><dt>Length</dt><dd>{fmt(x.length, 5)} mm</dd>{x.radius !== null && <><dt>Radius</dt><dd>{fmt(x.radius, 5)} mm</dd></>}</dl>
                ))}
              </>
            )}
            {relation && (
              <dl className="kv" style={{ borderTop: '2px solid #000', marginTop: 8, paddingTop: 6 }}>
                <dt>Minimum distance</dt><dd>{fmt(relation.distance, 5)} mm</dd>
                {relation.angle !== null && <><dt>Angle between planes</dt><dd>{fmt(relation.angle, 4)} deg</dd></>}
              </dl>
            )}
            {(points.length > 0 || picks.length > 0) && <button className="small" onClick={resetMeasure}>Clear</button>}
          </>
        )}

        {panel === 'section' && (
          <>
            <p className="muted">Cuts the view with a plane so you can see inside. The part on the arrow side is hidden.</p>
            <div className="row"><button className={section.on ? 'on' : ''} onClick={toggleSection} disabled={!bodies.length && !modelBodies.length}>{section.on ? 'Section on' : 'Section off'}</button></div>
            {section.on && (
              <>
                <div className="row tight">{['x', 'y', 'z'].map((a) => <button key={a} className={`small ${section.axis === a ? 'on' : ''}`} onClick={() => changeAxis(a)}>{a.toUpperCase()} plane</button>)}<button className={`small ${section.flip ? 'on' : ''}`} onClick={() => setSection({ ...section, flip: !section.flip })}>Flip side</button></div>
                <label>Position {section.axis.toUpperCase()} (mm)<input type="number" step="any" value={Number(section.offset.toFixed(4))} onChange={(e) => setSection({ ...section, offset: Number(e.target.value) })} /></label>
                <input type="range" style={{ width: '100%', padding: 0 }} min={range[0]} max={range[1]} step={(range[1] - range[0]) / 400 || 1} value={section.offset} onChange={(e) => setSection({ ...section, offset: Number(e.target.value) })} />
                <div className="row"><button onClick={keepCut}>Keep the cut as a new body</button></div>
                <p className="muted">Uses the selected body. This makes a real solid with the cut face, which you can measure and export.</p>
              </>
            )}
          </>
        )}

        {panel === 'export' && (
          <>
            <label>Format<select value={exportOpts.format} onChange={(e) => setExportOpts({ ...exportOpts, format: e.target.value })}><option value="step">STEP (exact solids)</option><option value="stl">STL binary (mesh)</option><option value="stlascii">STL text (mesh)</option></select></label>
            <label>What<select value={exportOpts.scope} onChange={(e) => setExportOpts({ ...exportOpts, scope: e.target.value })}><option value="all">All visible bodies</option><option value="active">Selected body only</option></select></label>
            {exportOpts.format !== 'step' && <label>Mesh quality<select value={exportOpts.quality} onChange={(e) => setExportOpts({ ...exportOpts, quality: e.target.value })}><option value="coarse">Coarse (small file)</option><option value="normal">Normal</option><option value="fine">Fine (large file)</option></select></label>}
            <div className="row"><button className="on" onClick={doExport} disabled={!bodies.length && !modelBodies.length}>Export</button><button onClick={png} disabled={!bodies.length && !modelBodies.length}>Picture (PNG)</button></div>
            <p className="muted">STL meshes cannot be written as STEP. Exports are saved to your device and listed under Downloads on the Projects page.</p>
          </>
        )}

        {panel === 'history' && (
          <>
            <div className="row"><input className="grow" placeholder="What changed?" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={200} /><button onClick={save} disabled={!dirty}>Save revision</button></div>
            <div className="row"><button className="small" onClick={saveFile}>Save project as file</button></div>
            {log.map((r, i) => {
              const prev = log[i + 1];
              const d = diffStates(prev?.state, r.state);
              return (
                <div className="item" key={r.id} style={{ alignItems: 'flex-start' }}>
                  <div className="grow"><b>{r.message}</b>{i === 0 ? ' (current)' : ''}<div className="muted">{new Date(r.ts).toLocaleString()}{prev ? ` | +${d.added.length} -${d.removed.length} ~${d.changed.length}` : ''}</div></div>
                  {i > 0 && <button className="small" onClick={() => restore(r)}>Restore</button>}
                </div>
              );
            })}
          </>
        )}
      </aside>
    </div>
  );
}
