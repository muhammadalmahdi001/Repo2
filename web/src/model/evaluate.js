// Parametric feature evaluator. Takes a feature list and builds solids with OpenCASCADE (replicad).
// Runs inside the kernel worker, and in Node for tests.
//
// References to faces and edges are geometric, not topological: a reference stores where the face or
// edge was (a point, and a normal for faces) and is re-resolved on the model as it is at that step by
// picking the nearest matching face or edge. That survives ordinary parameter edits; if an edit moves
// geometry too far, the feature reports that its reference was lost instead of silently using another.
import * as R from 'replicad';
import { add, dist, dot, len, mul, rad, sub, unit } from './vec.js';
import { faceFrame, loops, pathOf, regions, solvedOrThrow, standardFrame, toWorld } from './sketch.js';

const planeOf = (frame) => new R.Plane(frame.origin, frame.x, frame.n);
const vec = (v) => [v.x, v.y, v.z];

function need(cond, message) {
  if (!cond) throw new Error(message);
}
const number = (f, key, { positive = false, min = null, integer = false } = {}) => {
  const v = f.params[key];
  need(Number.isFinite(v), `${f.name}: ${key} must be a number`);
  if (positive) need(v > 0, `${f.name}: ${key} must be greater than zero`);
  if (min !== null) need(v >= min, `${f.name}: ${key} must be at least ${min}`);
  if (integer) need(Number.isInteger(v), `${f.name}: ${key} must be a whole number`);
  return v;
};

function volumeOf(shape) {
  return R.measureShapeVolumeProperties(shape).volume;
}

function bboxDiagonal(ctx) {
  let d = 1;
  for (const shape of ctx.bodies.values()) {
    const [lo, hi] = shape.boundingBox.bounds;
    d = Math.max(d, dist(lo, hi));
  }
  return d;
}

// ---------------------------------------------------------------- sketches to drawings
function loopDrawing(loop) {
  if (loop.kind === 'circle') return R.drawCircle(loop.radius).translate(loop.center[0], loop.center[1]);
  let pen = R.draw(loop.segments[0].from);
  loop.segments.forEach((s, i) => {
    const last = i === loop.segments.length - 1;
    if (s.type === 'line') {
      if (!last) pen = pen.lineTo(s.to); // the closing line is added by close()
    } else pen = pen.threePointsArcTo(s.to, s.mid);
  });
  return pen.close();
}

function regionDrawing(region) {
  let drawing = loopDrawing(region.outer);
  for (const hole of region.holes) drawing = drawing.cut(loopDrawing(hole));
  return drawing;
}

function sketchRecord(ctx, id) {
  const rec = ctx.sketches.get(id);
  need(rec, `Sketch "${id}" does not exist or comes later in the tree`);
  return rec;
}

function profileSolids(ctx, rec, make) {
  const found = regions(loops(rec.sketch));
  const solids = found.map((region) => make(regionDrawing(region).sketchOnPlane(planeOf(rec.frame))));
  ctx.garbage.push(...solids.slice(1));
  return solids.reduce((a, b) => a.fuse(b));
}

// ---------------------------------------------------------------- references
function planarFaceRef(ctx, ref, who) {
  const shape = ctx.bodies.get(ctx.current);
  need(shape, `${who}: there is no solid yet to place this on`);
  need(ref?.point && ref?.normal, `${who}: pick a face first`);
  const diag = bboxDiagonal(ctx);
  let best = null;
  for (const face of shape.faces) {
    if (face.geomType !== 'PLANE') continue;
    const n = vec(face.normalAt());
    if (dist(n, unit(ref.normal)) > 0.3) continue;
    const c = vec(face.center);
    const score = Math.abs(dot(n, sub(ref.point, c))) + 0.1 * dist(c, ref.point);
    if (!best || score < best.score) best = { face, n, c, score, planeMiss: Math.abs(dot(n, sub(ref.point, c))) };
  }
  // Generous on purpose: making a part taller moves the top face a long way, and the face is still
  // the right one. Same-facing faces are ranked by distance, so the nearest one wins.
  need(best && best.planeMiss <= 0.5 * diag + 1e-6, `${who}: the face it was placed on no longer exists in the model`);
  return best;
}

function resolveFrame(ctx, plane, offset, who) {
  if (typeof plane === 'string') return standardFrame(plane, offset ?? 0);
  const best = planarFaceRef(ctx, plane?.face, who);
  return faceFrame(best.c, best.n);
}

function edgeRefs(ctx, refs, who) {
  need(Array.isArray(refs) && refs.length, `${who}: pick at least one edge`);
  const shape = ctx.bodies.get(ctx.current);
  need(shape, `${who}: there is no solid yet`);
  const diag = bboxDiagonal(ctx);
  const edges = shape.edges.map((e) => ({ e, mid: vec(e.pointAt(0.5)), type: e.geomType }));
  const mids = [];
  for (const ref of refs) {
    const same = edges.filter((x) => !ref.type || x.type === ref.type);
    let best = null;
    for (const x of same) {
      const d = dist(x.mid, ref.point);
      if (!best || d < best.d) best = { ...x, d };
    }
    need(best && best.d <= 0.3 * diag + 1e-6, `${who}: a selected edge no longer exists (it moved ${best ? best.d.toFixed(2) : '?'} mm)`);
    need(!mids.some((m) => dist(m, best.mid) < 1e-6 * Math.max(diag, 1)), `${who}: two selected edges now resolve to the same edge; pick them again`);
    mids.push(best.mid);
  }
  return mids;
}

function edgeFilter(mids, diag) {
  const tol = 1e-6 * Math.max(diag, 1);
  return (finder) => finder.when(({ element }) => mids.some((m) => dist(m, vec(element.pointAt(0.5))) < tol));
}

// ---------------------------------------------------------------- combining
function commit(ctx, f, tool, mode, info = {}) {
  const key = f.params.target ?? ctx.current;
  ctx.tools.set(f.id, { tool, mode, key });
  ctx.allTools.push(tool);
  if (mode === 'new' || (mode === 'join' && !ctx.bodies.has(key))) {
    ctx.bodies.set(f.id, tool);
    ctx.names.set(f.id, f.name);
    ctx.order.push(f.id);
    ctx.current = f.id;
    ctx.tools.get(f.id).owned = true;
    return info;
  }
  const target = ctx.bodies.get(key);
  need(target, `${f.name}: there is no solid to ${mode === 'cut' ? 'cut from' : 'combine with'} yet`);
  const before = volumeOf(target);
  const result = mode === 'join' ? target.fuse(tool) : mode === 'cut' ? target.cut(tool) : target.intersect(tool);
  const after = volumeOf(result);
  need(Number.isFinite(after) && after > 1e-9, `${f.name}: the result would be empty`);
  if (mode === 'cut' && Math.abs(before - after) < 1e-9 * Math.max(before, 1)) info.warning = 'The cut did not remove any material';
  if (mode === 'join' && Math.abs(after - before) < 1e-9 * Math.max(before, 1)) info.warning = 'The added shape did not change the solid (it is already inside it)';
  ctx.garbage.push(target);
  ctx.bodies.set(key, result);
  info.volume = after;
  return info;
}

const MODES = ['new', 'join', 'cut', 'intersect'];
function modeOf(f) {
  const m = f.params.mode ?? 'join';
  need(MODES.includes(m), `${f.name}: unknown mode ${m}`);
  return m;
}

// ---------------------------------------------------------------- feature handlers
const HANDLERS = {
  sketch(ctx, f) {
    need(f.params.sketch, `${f.name}: the sketch is empty`);
    const solved = solvedOrThrow(f.params.sketch);
    const frame = resolveFrame(ctx, f.params.plane ?? 'XY', f.params.offset, f.name);
    ctx.sketches.set(f.id, { frame, sketch: solved.sketch, state: solved.state, dof: solved.dof });
    return { dof: solved.dof, constraint: solved.state };
  },

  primitive(ctx, f) {
    const p = f.params;
    let shape;
    if (p.kind === 'box') shape = R.makeBaseBox(number(f, 'length', { positive: true }), number(f, 'width', { positive: true }), number(f, 'height', { positive: true }));
    else if (p.kind === 'cylinder') shape = R.makeCylinder(number(f, 'radius', { positive: true }), number(f, 'height', { positive: true }));
    else if (p.kind === 'sphere') shape = R.makeSphere(number(f, 'radius', { positive: true }));
    else throw new Error(`${f.name}: unknown shape ${p.kind}`);
    const at = p.position ?? [0, 0, 0];
    if (at.some((v) => v !== 0)) shape = shape.translate(at[0], at[1], at[2]);
    return commit(ctx, f, shape, p.mode ?? 'new');
  },

  extrude(ctx, f) {
    const rec = sketchRecord(ctx, f.params.sketch);
    const mode = modeOf(f);
    let d = f.params.through ? bboxDiagonal(ctx) * 3 : number(f, 'distance', { positive: true });
    const symmetric = f.params.symmetric || f.params.through;
    const n = rec.frame.n;
    let tool = profileSolids(ctx, rec, (sk) => sk.extrude(d));
    const shift = symmetric ? -d / 2 : f.params.reverse ? -d : 0;
    if (shift !== 0) tool = tool.translate(...mul(n, shift));
    return commit(ctx, f, tool, mode);
  },

  revolve(ctx, f) {
    const rec = sketchRecord(ctx, f.params.sketch);
    const mode = modeOf(f);
    const angle = f.params.angle ?? 360;
    need(angle > 0 && angle <= 360, `${f.name}: the angle must be between 0 and 360 degrees`);
    const axis = f.params.axis ?? 'Y';
    let a;
    let b;
    if (axis === 'X') [a, b] = [[0, 0], [1, 0]];
    else if (axis === 'Y') [a, b] = [[0, 0], [0, 1]];
    else if (axis.line) {
      const pts = new Map(rec.sketch.entities.filter((e) => e.type === 'point').map((e) => [e.id, [e.x, e.y]]));
      const line = rec.sketch.entities.find((e) => e.id === axis.line && e.type === 'line');
      need(line, `${f.name}: the axis line no longer exists in the sketch`);
      [a, b] = [pts.get(line.a), pts.get(line.b)];
    } else throw new Error(`${f.name}: choose a revolve axis`);
    const o = toWorld(rec.frame, a[0], a[1]);
    const dir = sub(toWorld(rec.frame, b[0], b[1]), o);
    need(len(dir) > 1e-9, `${f.name}: the axis has no length`);
    const tool = profileSolids(ctx, rec, (sk) => sk.revolve(unit(dir), { origin: o, angle }));
    return commit(ctx, f, tool, mode);
  },

  sweep(ctx, f) {
    const profile = sketchRecord(ctx, f.params.profile);
    const path = sketchRecord(ctx, f.params.path);
    const mode = modeOf(f);
    const chain = pathOf(path.sketch);
    let pen = R.draw(chain.segments[0].from);
    chain.segments.forEach((s) => {
      if (s.type === 'line') pen = pen.lineTo(s.to);
      else pen = pen.threePointsArcTo(s.to, s.mid);
    });
    const pathSketch = (chain.closed ? pen.close() : pen.done()).sketchOnPlane(planeOf(path.frame));
    const spine = R.assembleWire(pathSketch.wire.edges);
    const found = regions(loops(profile.sketch));
    need(found.length === 1 && !found[0].holes.length, `${f.name}: sweeping needs a profile that is a single closed region without holes`);
    const prof = regionDrawing(found[0]).sketchOnPlane(planeOf(profile.frame)).face().outerWire();
    const oc = R.getOC();
    const maker = new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped);
    maker.SetTransitionMode(oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RightCorner);
    maker.Add(prof.wrapped, false, false);
    maker.Build();
    maker.MakeSolid();
    const tool = R.castAndDelete(maker.Shape());
    maker.delete();
    need(volumeOf(tool) > 1e-9, `${f.name}: the sweep produced nothing; check that the profile is perpendicular to the path start`);
    return commit(ctx, f, tool, mode);
  },

  loft(ctx, f) {
    const ids = f.params.sketches ?? [];
    need(ids.length >= 2, `${f.name}: a loft needs at least two sketches`);
    const mode = modeOf(f);
    const drawings = ids.map((id) => {
      const rec = sketchRecord(ctx, id);
      const found = regions(loops(rec.sketch));
      need(found.length === 1 && !found[0].holes.length, `${f.name}: every loft profile must be a single closed region without holes`);
      return regionDrawing(found[0]).sketchOnPlane(planeOf(rec.frame));
    });
    const tool = drawings[0].loftWith(drawings.slice(1), { ruled: Boolean(f.params.ruled) });
    return commit(ctx, f, tool, mode);
  },

  hole(ctx, f) {
    const p = f.params;
    const best = planarFaceRef(ctx, p.face, f.name);
    const frame = faceFrame(best.c, best.n);
    const dia = number(f, 'diameter', { positive: true });
    const through = Boolean(p.through);
    const depth = through ? bboxDiagonal(ctx) * 3 : number(f, 'depth', { positive: true });
    const here = toWorld(frame, p.u ?? 0, p.v ?? 0);
    const eps = 1;
    const down = mul(best.n, -1);
    let tool = R.makeCylinder(dia / 2, depth + eps, add(here, mul(best.n, eps)), down);
    if (p.style === 'counterbore') {
      const cb = number(f, 'boreDiameter', { positive: true });
      const cd = number(f, 'boreDepth', { positive: true });
      need(cb > dia, `${f.name}: the counterbore must be wider than the hole`);
      tool = tool.fuse(R.makeCylinder(cb / 2, cd + eps, add(here, mul(best.n, eps)), down));
    } else if (p.style === 'countersink') {
      const cs = number(f, 'sinkDiameter', { positive: true });
      const angle = p.sinkAngle ?? 90;
      need(cs > dia, `${f.name}: the countersink must be wider than the hole`);
      need(angle > 10 && angle < 170, `${f.name}: the countersink angle must be between 10 and 170 degrees`);
      const t = Math.tan(rad(angle / 2));
      const dc = (cs / 2 - dia / 2) / t;
      const planeCone = new R.Plane(here, frame.x, frame.y); // sketch v axis points into the material
      const cone = R.draw([0, -eps]).lineTo([cs / 2 + eps * t, -eps]).lineTo([dia / 2, dc]).lineTo([0, dc]).close().sketchOnPlane(planeCone).revolve(down, { origin: here });
      tool = tool.fuse(cone);
    } else need(!p.style || p.style === 'simple', `${f.name}: unknown hole style ${p.style}`);
    return commit(ctx, f, tool, 'cut');
  },

  fillet(ctx, f) {
    const r = number(f, 'radius', { positive: true });
    const diag = bboxDiagonal(ctx);
    const mids = edgeRefs(ctx, f.params.edges, f.name);
    const target = ctx.bodies.get(ctx.current);
    let result;
    try {
      result = target.fillet(r, edgeFilter(mids, diag));
    } catch (e) {
      throw new Error(`${f.name}: the fillet failed. The radius (${r}) is probably too large for the selected edges`);
    }
    ctx.garbage.push(target);
    ctx.bodies.set(ctx.current, result);
    return { volume: volumeOf(result) };
  },

  chamfer(ctx, f) {
    const d = number(f, 'distance', { positive: true });
    const diag = bboxDiagonal(ctx);
    const mids = edgeRefs(ctx, f.params.edges, f.name);
    const target = ctx.bodies.get(ctx.current);
    let result;
    try {
      result = target.chamfer(d, edgeFilter(mids, diag));
    } catch (e) {
      throw new Error(`${f.name}: the chamfer failed. The distance (${d}) is probably too large for the selected edges`);
    }
    ctx.garbage.push(target);
    ctx.bodies.set(ctx.current, result);
    return { volume: volumeOf(result) };
  },

  shell(ctx, f) {
    const t = number(f, 'thickness', { positive: true });
    const target = ctx.bodies.get(ctx.current);
    need(target, `${f.name}: there is no solid to shell`);
    const faces = f.params.faces ?? [];
    need(faces.length, `${f.name}: pick at least one face to leave open`);
    const centres = faces.map((ref) => planarFaceRef(ctx, ref, f.name).c);
    const diag = bboxDiagonal(ctx);
    let result;
    try {
      result = target.shell(t, (finder) => finder.when(({ element }) => centres.some((c) => dist(c, vec(element.center)) < 1e-6 * Math.max(diag, 1))));
    } catch (e) {
      throw new Error(`${f.name}: the shell failed. The wall thickness (${t}) is probably too large`);
    }
    need(volumeOf(result) > 1e-9, `${f.name}: the shell is empty`);
    ctx.garbage.push(target);
    ctx.bodies.set(ctx.current, result);
    return { volume: volumeOf(result) };
  },

  linearPattern(ctx, f) {
    const src = ctx.tools.get(f.params.source);
    need(src, `${f.name}: choose the feature to repeat (it must come earlier)`);
    const count = number(f, 'count', { integer: true, min: 2 });
    need(count <= 500, `${f.name}: at most 500 copies`);
    const spacing = number(f, 'spacing', { positive: true });
    const dir = unit(f.params.direction ?? [1, 0, 0]);
    let info = {};
    for (let i = 1; i < count; i++) {
      const copy = src.tool.clone().translate(...mul(dir, spacing * i));
      info = commit(ctx, { ...f, params: { ...f.params, target: src.key } }, copy, src.mode === 'new' ? 'join' : src.mode, {});
    }
    return info;
  },

  circularPattern(ctx, f) {
    const src = ctx.tools.get(f.params.source);
    need(src, `${f.name}: choose the feature to repeat (it must come earlier)`);
    const count = number(f, 'count', { integer: true, min: 2 });
    need(count <= 500, `${f.name}: at most 500 copies`);
    const total = f.params.angle ?? 360;
    need(total > 0 && total <= 360, `${f.name}: the total angle must be between 0 and 360 degrees`);
    const step = total === 360 ? 360 / count : total / (count - 1);
    const axis = f.params.axis ?? { origin: [0, 0, 0], direction: [0, 0, 1] };
    let info = {};
    for (let i = 1; i < count; i++) {
      const copy = src.tool.clone().rotate(step * i, axis.origin ?? [0, 0, 0], unit(axis.direction));
      info = commit(ctx, { ...f, params: { ...f.params, target: src.key } }, copy, src.mode === 'new' ? 'join' : src.mode, {});
    }
    return info;
  },

  mirror(ctx, f) {
    const plane = f.params.plane ?? 'YZ';
    need(['XY', 'XZ', 'YZ'].includes(plane), `${f.name}: unknown mirror plane ${plane}`);
    const normal = { XY: [0, 0, 1], XZ: [0, 1, 0], YZ: [1, 0, 0] }[plane];
    const origin = mul(normal, f.params.offset ?? 0);
    if (!f.params.source || f.params.source === 'body') {
      const target = ctx.bodies.get(ctx.current);
      need(target, `${f.name}: there is no solid to mirror`);
      const mirrored = target.clone().mirror(plane, origin);
      const merged = target.fuse(mirrored);
      ctx.garbage.push(target, mirrored);
      ctx.bodies.set(ctx.current, merged);
      return { volume: volumeOf(merged) };
    }
    const src = ctx.tools.get(f.params.source);
    need(src, `${f.name}: choose the feature to mirror (it must come earlier)`);
    const copy = src.tool.clone().mirror(plane, origin);
    return commit(ctx, { ...f, params: { ...f.params, target: src.key } }, copy, src.mode === 'new' ? 'join' : src.mode, {});
  },

  boolean(ctx, f) {
    const a = ctx.bodies.get(f.params.a);
    const b = ctx.bodies.get(f.params.b);
    need(a && b && f.params.a !== f.params.b, `${f.name}: choose two different bodies`);
    const op = f.params.op ?? 'union';
    need(['union', 'cut', 'intersect'].includes(op), `${f.name}: unknown operation ${op}`);
    const result = op === 'union' ? a.fuse(b) : op === 'cut' ? a.cut(b) : a.intersect(b);
    need(volumeOf(result) > 1e-9, `${f.name}: the result is empty`);
    ctx.garbage.push(a, b);
    ctx.bodies.set(f.params.a, result);
    ctx.bodies.delete(f.params.b);
    ctx.order = ctx.order.filter((k) => k !== f.params.b);
    ctx.current = f.params.a;
    return { volume: volumeOf(result) };
  },
};

export const FEATURE_HANDLERS = Object.keys(HANDLERS);

// Evaluates features in order. Stops at the first error: later features are reported as skipped and
// the bodies from the last good state are returned, so the user still sees something.
export function evaluateModel(model, { upTo = Infinity } = {}) {
  const ctx = { bodies: new Map(), names: new Map(), order: [], current: null, tools: new Map(), sketches: new Map(), garbage: [], allTools: [] };
  const status = [];
  let failed = false;
  model.features.forEach((f, i) => {
    if (failed) return status.push({ id: f.id, state: 'skipped' });
    if (i >= upTo) return status.push({ id: f.id, state: 'rolled-back' });
    if (f.suppressed) return status.push({ id: f.id, state: 'suppressed' });
    const handler = HANDLERS[f.type];
    if (!handler) {
      failed = true;
      return status.push({ id: f.id, state: 'error', error: `Unknown feature type ${f.type}` });
    }
    try {
      status.push({ id: f.id, state: 'ok', ...handler(ctx, f) });
    } catch (e) {
      failed = true;
      status.push({ id: f.id, state: 'error', error: e.message ?? String(e) });
    }
  });
  const bodies = ctx.order.filter((k) => ctx.bodies.has(k)).map((key) => ({ key, name: ctx.names.get(key) ?? key, shape: ctx.bodies.get(key) }));
  const keep = new Set(bodies.map((b) => b.shape));
  for (const g of ctx.garbage)
    if (!keep.has(g))
      try {
        g.delete();
      } catch {
        /* already released */
      }
  for (const tool of ctx.allTools)
    if (!keep.has(tool))
      try {
        tool.delete();
      } catch {
        /* already released */
      }
  return { bodies, status };
}
