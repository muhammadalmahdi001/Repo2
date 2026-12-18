// Sketch data model and geometry extraction. Pure functions (no OpenCASCADE).
import { add, cross3, dist, dot, mul, sub, unit } from './vec.js';
import { solveSketch } from './solver2d.js';

export const newSketch = () => ({ entities: [], constraints: [], counter: 0 });

function nextId(sketch, prefix) {
  sketch.counter = (sketch.counter ?? sketch.entities.length + sketch.constraints.length) + 1;
  return `${prefix}${sketch.counter}`;
}

export function addPoint(sketch, x, y, construction = false) {
  const e = { id: nextId(sketch, 'p'), type: 'point', x, y };
  if (construction) e.construction = true;
  sketch.entities.push(e);
  return e.id;
}

export function addLine(sketch, a, b, construction = false) {
  const e = { id: nextId(sketch, 'l'), type: 'line', a, b };
  if (construction) e.construction = true;
  sketch.entities.push(e);
  return e.id;
}

export function addCircle(sketch, c, r, construction = false) {
  const e = { id: nextId(sketch, 'c'), type: 'circle', c, r };
  if (construction) e.construction = true;
  sketch.entities.push(e);
  return e.id;
}

// Arc runs counter-clockwise from point a to point b about centre point c.
export function addArc(sketch, c, a, b, construction = false) {
  const e = { id: nextId(sketch, 'a'), type: 'arc', c, a, b };
  if (construction) e.construction = true;
  sketch.entities.push(e);
  return e.id;
}

export function addConstraint(sketch, constraint) {
  const c = { id: nextId(sketch, 'k'), ...constraint };
  sketch.constraints.push(c);
  return c.id;
}

// Rectangle with shared corner points and horizontal/vertical constraints. Returns ids.
export function addRectangle(sketch, x1, y1, x2, y2) {
  const p = [addPoint(sketch, x1, y1), addPoint(sketch, x2, y1), addPoint(sketch, x2, y2), addPoint(sketch, x1, y2)];
  const l = [addLine(sketch, p[0], p[1]), addLine(sketch, p[1], p[2]), addLine(sketch, p[2], p[3]), addLine(sketch, p[3], p[0])];
  addConstraint(sketch, { type: 'horizontal', line: l[0] });
  addConstraint(sketch, { type: 'vertical', line: l[1] });
  addConstraint(sketch, { type: 'horizontal', line: l[2] });
  addConstraint(sketch, { type: 'vertical', line: l[3] });
  return { points: p, lines: l };
}

const refsOf = (c) => Object.entries(c).filter(([k, v]) => typeof v === 'string' && !['id', 'type'].includes(k)).map(([, v]) => v);

// Removes entities and everything that depends on them (lines on those points, constraints on any of them).
export function removeEntities(sketch, ids) {
  const dead = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of sketch.entities) {
      if (dead.has(e.id)) continue;
      const uses = [e.a, e.b, e.c].filter((v) => typeof v === 'string');
      if (uses.some((u) => dead.has(u))) {
        dead.add(e.id);
        grew = true;
      }
    }
  }
  // Points that were only used by removed geometry go too, unless something else still uses them.
  const used = new Set();
  for (const e of sketch.entities)
    if (!dead.has(e.id)) [e.a, e.b, e.c].forEach((u) => typeof u === 'string' && used.add(u));
  for (const id of [...dead]) {
    const e = sketch.entities.find((x) => x.id === id);
    if (e && e.type !== 'point') [e.a, e.b, e.c].forEach((u) => typeof u === 'string' && !used.has(u) && !ids.includes(u) && dead.add(u));
  }
  sketch.entities = sketch.entities.filter((e) => !dead.has(e.id));
  sketch.constraints = sketch.constraints.filter((c) => !refsOf(c).some((r) => dead.has(r)));
  return [...dead];
}

export const removeConstraint = (sketch, id) => {
  sketch.constraints = sketch.constraints.filter((c) => c.id !== id);
};

// ---------------------------------------------------------------- planes
export function standardFrame(name, offset = 0) {
  const frames = {
    XY: { x: [1, 0, 0], n: [0, 0, 1] },
    XZ: { x: [1, 0, 0], n: [0, -1, 0] },
    YZ: { x: [0, 1, 0], n: [1, 0, 0] },
  };
  const f = frames[name];
  if (!f) throw new Error(`Unknown plane ${name}`);
  return makeFrame(mul(f.n, offset), f.x, f.n);
}

export function makeFrame(origin, xDir, normal) {
  const n = unit(normal);
  const x = unit(xDir);
  return { origin, x, n, y: cross3(n, x) };
}

// Frame for a sketch on a model face: origin is where the world origin projects onto the face plane.
export function faceFrame(point, normal) {
  const n = unit(normal);
  const origin = mul(n, dot(n, point));
  const gx = [1, 0, 0];
  const useY = Math.abs(dot(n, gx)) > 0.99;
  const seed = useY ? [0, 1, 0] : gx;
  return makeFrame(origin, sub(seed, mul(n, dot(n, seed))), n);
}

export const toWorld = (frame, u, v) => add(add(frame.origin, mul(frame.x, u)), mul(frame.y, v));

// ---------------------------------------------------------------- geometry extraction
const TAU = Math.PI * 2;

function arcInfo(a, b, c) {
  const ta = Math.atan2(a[1] - c[1], a[0] - c[0]);
  const tb = Math.atan2(b[1] - c[1], b[0] - c[0]);
  let sweep = (tb - ta) % TAU;
  if (sweep <= 1e-12) sweep += TAU;
  const r = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const tm = ta + sweep / 2;
  return { r, ta, sweep, mid: [c[0] + r * Math.cos(tm), c[1] + r * Math.sin(tm)] };
}

function segmentsOf(sketch) {
  const pts = new Map(sketch.entities.filter((e) => e.type === 'point').map((e) => [e.id, [e.x, e.y]]));
  const out = [];
  for (const e of sketch.entities) {
    if (e.construction) continue;
    if (e.type === 'line') out.push({ id: e.id, type: 'line', start: pts.get(e.a), end: pts.get(e.b) });
    else if (e.type === 'arc') {
      const c = pts.get(e.c);
      const a = pts.get(e.a);
      const b = pts.get(e.b);
      const info = arcInfo(a, b, c);
      out.push({ id: e.id, type: 'arc', start: a, end: b, mid: info.mid, center: c, radius: info.r, ta: info.ta, sweep: info.sweep });
    } else if (e.type === 'circle') out.push({ id: e.id, type: 'circle', center: pts.get(e.c), radius: e.r });
  }
  return out;
}

function sketchScale(sketch) {
  let s = 1;
  for (const e of sketch.entities) if (e.type === 'point') s = Math.max(s, Math.abs(e.x), Math.abs(e.y));
  return s;
}

// Groups line and arc segments into chains by shared end points. Circles are returned separately.
export function chains(sketch) {
  const segs = segmentsOf(sketch);
  const circles = segs.filter((s) => s.type === 'circle');
  const open = segs.filter((s) => s.type !== 'circle');
  const tol = 1e-6 * sketchScale(sketch);
  const clusters = [];
  const clusterOf = (p) => {
    let i = clusters.findIndex((c) => dist(c, p) <= tol);
    if (i < 0) {
      clusters.push(p);
      i = clusters.length - 1;
    }
    return i;
  };
  const ends = open.map((s) => [clusterOf(s.start), clusterOf(s.end)]);
  const incident = clusters.map(() => []);
  ends.forEach(([a, b], i) => {
    incident[a].push(i);
    incident[b].push(i);
  });
  incident.forEach((list, c) => {
    if (list.length > 2) throw new Error(`The sketch profile branches at (${clusters[c][0].toFixed(3)}, ${clusters[c][1].toFixed(3)}); each corner can join only two segments`);
  });
  const used = new Array(open.length).fill(false);
  const walk = (startCluster, firstSeg) => {
    const chain = [];
    let cluster = startCluster;
    let seg = firstSeg;
    while (seg !== undefined && !used[seg]) {
      used[seg] = true;
      const reversed = ends[seg][0] !== cluster || (ends[seg][0] === ends[seg][1] && false);
      const from = reversed ? ends[seg][1] : ends[seg][0];
      const to = reversed ? ends[seg][0] : ends[seg][1];
      chain.push({ ...open[seg], reversed, from: clusters[from], to: clusters[to] });
      cluster = to;
      seg = incident[to].find((s) => !used[s]);
    }
    return { segments: chain, closed: chain.length > 0 && dist(chain[0].from, chain.at(-1).to) <= tol, start: clusters[startCluster], end: cluster === undefined ? null : clusters[cluster] };
  };
  const result = [];
  incident.forEach((list, c) => {
    if (list.length === 1 && !used[list[0]]) result.push(walk(c, list[0]));
  });
  open.forEach((_, i) => {
    if (!used[i]) {
      const c = ends[i][0];
      result.push(walk(c, i));
    }
  });
  return { chains: result, circles };
}

function sampleSegment(seg, steps = 16) {
  if (seg.type === 'line') return [seg.from];
  const pts = [];
  const dir = seg.reversed ? -1 : 1;
  const t0 = seg.reversed ? seg.ta + seg.sweep : seg.ta;
  for (let i = 0; i < steps; i++) {
    const t = t0 + (dir * seg.sweep * i) / steps;
    pts.push([seg.center[0] + seg.radius * Math.cos(t), seg.center[1] + seg.radius * Math.sin(t)]);
  }
  return pts;
}

const shoelace = (poly) => poly.reduce((s, p, i) => {
  const q = poly[(i + 1) % poly.length];
  return s + p[0] * q[1] - q[0] * p[1];
}, 0) / 2;

function inside(poly, p) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

// Closed profiles of a sketch. Throws, naming the place, if any non-construction geometry is left open.
export function loops(sketch) {
  const { chains: found, circles } = chains(sketch);
  const result = [];
  for (const ch of found) {
    if (!ch.closed) throw new Error(`The sketch profile is not closed near (${ch.start[0].toFixed(3)}, ${ch.start[1].toFixed(3)}) and (${ch.end[0].toFixed(3)}, ${ch.end[1].toFixed(3)})`);
    const polygon = ch.segments.flatMap((s) => sampleSegment(s));
    result.push({ kind: 'path', segments: ch.segments, polygon, area: Math.abs(shoelace(polygon)) });
  }
  for (const c of circles) {
    const polygon = Array.from({ length: 96 }, (_, i) => [c.center[0] + c.radius * Math.cos((TAU * i) / 96), c.center[1] + c.radius * Math.sin((TAU * i) / 96)]);
    result.push({ kind: 'circle', center: c.center, radius: c.radius, polygon, area: Math.PI * c.radius * c.radius });
  }
  if (!result.length) throw new Error('The sketch has no closed profile');
  return result;
}

// Nested loops become regions: an outer loop with the loops directly inside it as holes.
export function regions(loopList) {
  const sorted = [...loopList].sort((a, b) => b.area - a.area);
  const holeOf = (small, big) => {
    const n = small.polygon.length;
    const step = Math.max(1, Math.floor(n / 12));
    let hits = 0;
    let tests = 0;
    for (let i = 0; i < n; i += step, tests++) if (inside(big.polygon, small.polygon[i])) hits++;
    return hits > tests / 2;
  };
  const parent = sorted.map((s, i) => {
    let best = -1;
    for (let j = i - 1; j >= 0; j--) if (holeOf(s, sorted[j])) {
      best = j;
      break;
    }
    return best;
  });
  const depth = sorted.map((_, i) => {
    let d = 0;
    for (let p = parent[i]; p >= 0; p = parent[p]) d++;
    return d;
  });
  const out = [];
  sorted.forEach((loop, i) => {
    if (depth[i] % 2 === 0) out.push({ outer: loop, holes: sorted.filter((_, k) => parent[k] === i && depth[k] % 2 === 1) });
  });
  return out;
}

// An open path (for sweeps): exactly one chain of connected segments.
export function pathOf(sketch) {
  const { chains: found, circles } = chains(sketch);
  if (circles.length || found.length !== 1) throw new Error('A sweep path must be one connected chain of lines and arcs');
  return found[0];
}

// Solve, then return the solved sketch or throw an error that explains the problem.
export function solvedOrThrow(sketch) {
  const result = solveSketch(sketch);
  if (!result.ok) throw new Error(`The sketch constraints conflict${result.conflicts.length ? ` (${result.conflicts.join(', ')})` : ''}`);
  return result;
}
