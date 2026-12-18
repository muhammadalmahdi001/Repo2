// Pure helpers for the sketch editor: what can be applied to a selection, hit testing, view maths.
import { deg } from '../model/vec.js';

const TAU = Math.PI * 2;
const byId = (sketch) => new Map(sketch.entities.map((e) => [e.id, e]));

export function pointsOf(sketch) {
  return new Map(sketch.entities.filter((e) => e.type === 'point').map((e) => [e.id, [e.x, e.y]]));
}

export function arcGeometry(sketch, arc) {
  const pts = pointsOf(sketch);
  const c = pts.get(arc.c);
  const a = pts.get(arc.a);
  const b = pts.get(arc.b);
  const r = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const ta = Math.atan2(a[1] - c[1], a[0] - c[0]);
  let sweep = (Math.atan2(b[1] - c[1], b[0] - c[0]) - ta) % TAU;
  if (sweep <= 1e-12) sweep += TAU;
  return { c, a, b, r, ta, sweep };
}

// SVG path for a counter-clockwise arc, given a function mapping sketch coordinates to screen pixels.
export function arcPath(geometry, toScreen) {
  const { a, b, r, sweep } = geometry;
  const A = toScreen(a);
  const B = toScreen(b);
  const scale = Math.hypot(toScreen([1, 0])[0] - toScreen([0, 0])[0], toScreen([1, 0])[1] - toScreen([0, 0])[1]);
  // y is flipped on screen, so counter-clockwise in the sketch is sweep-flag 0 in SVG.
  return `M ${A[0]} ${A[1]} A ${r * scale} ${r * scale} 0 ${sweep > Math.PI ? 1 : 0} 0 ${B[0]} ${B[1]}`;
}

export function lineLength(sketch, line) {
  const pts = pointsOf(sketch);
  const a = pts.get(line.a);
  const b = pts.get(line.b);
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function selectionParts(sketch, ids) {
  const map = byId(sketch);
  const parts = { points: [], lines: [], circles: [], arcs: [], round: [] };
  for (const id of ids) {
    const e = map.get(id);
    if (!e) continue;
    if (e.type === 'point') parts.points.push(e);
    else if (e.type === 'line') parts.lines.push(e);
    else if (e.type === 'circle') (parts.circles.push(e), parts.round.push(e));
    else if (e.type === 'arc') (parts.arcs.push(e), parts.round.push(e));
  }
  return parts;
}

// Geometric constraints that make sense for this selection (in selection order).
export function availableConstraints(sketch, ids) {
  const { points, lines, round } = selectionParts(sketch, ids);
  const out = [];
  const add = (type, label, spec) => out.push({ type, label, spec: { type, ...spec } });
  const only = (n) => ids.length === n;
  if (only(2) && points.length === 2) {
    add('coincident', 'Coincident', { p: points[0].id, q: points[1].id });
    add('horizontal', 'Horizontal', { p: points[0].id, q: points[1].id });
    add('vertical', 'Vertical', { p: points[0].id, q: points[1].id });
  }
  if (only(1) && points.length === 1) add('fixed', 'Fix in place', { p: points[0].id, x: points[0].x, y: points[0].y });
  if (only(1) && lines.length === 1) {
    add('horizontal', 'Horizontal', { line: lines[0].id });
    add('vertical', 'Vertical', { line: lines[0].id });
  }
  if (only(2) && lines.length === 2) {
    add('parallel', 'Parallel', { a: lines[0].id, b: lines[1].id });
    add('perpendicular', 'Perpendicular', { a: lines[0].id, b: lines[1].id });
    add('equal', 'Equal length', { a: lines[0].id, b: lines[1].id });
  }
  if (only(2) && points.length === 1 && lines.length === 1) {
    add('pointOnLine', 'Point on line', { p: points[0].id, line: lines[0].id });
    add('midpoint', 'Midpoint', { p: points[0].id, line: lines[0].id });
  }
  if (only(2) && points.length === 1 && round.length === 1) add('pointOnCircle', 'Point on circle', { p: points[0].id, circle: round[0].id });
  if (only(2) && lines.length === 1 && round.length === 1) add('tangent', 'Tangent', { a: lines[0].id, b: round[0].id });
  if (only(2) && round.length === 2) {
    add('tangent', 'Tangent', { a: round[0].id, b: round[1].id });
    add('equal', 'Equal radius', { a: round[0].id, b: round[1].id });
  }
  if (only(3) && points.length === 2 && lines.length === 1) add('symmetric', 'Symmetric about line', { p: points[0].id, q: points[1].id, line: lines[0].id });
  return out;
}

// Dimensions that make sense for this selection, with the current measured value as the default.
export function availableDimensions(sketch, ids) {
  const { points, lines, circles, arcs, round } = selectionParts(sketch, ids);
  const pts = pointsOf(sketch);
  const out = [];
  const add = (type, label, value, spec) => out.push({ type, label, value, spec: { type, ...spec, value } });
  const only = (n) => ids.length === n;
  if (only(1) && lines.length === 1) add('length', 'Length', lineLength(sketch, lines[0]), { line: lines[0].id });
  if (only(1) && (circles.length === 1 || arcs.length === 1)) {
    const r = circles.length ? circles[0].r : arcGeometry(sketch, arcs[0]).r;
    add('radius', 'Radius', r, { circle: round[0].id });
    add('diameter', 'Diameter', 2 * r, { circle: round[0].id });
  }
  if (only(2) && points.length === 2) {
    const [p, q] = [pts.get(points[0].id), pts.get(points[1].id)];
    add('distance', 'Distance', Math.hypot(q[0] - p[0], q[1] - p[1]), { p: points[0].id, q: points[1].id });
    add('hdistance', 'Horizontal distance', q[0] - p[0], { p: points[0].id, q: points[1].id });
    add('vdistance', 'Vertical distance', q[1] - p[1], { p: points[0].id, q: points[1].id });
  }
  if (only(2) && points.length === 1 && lines.length === 1) {
    const [a, b] = [pts.get(lines[0].a), pts.get(lines[0].b)];
    const p = pts.get(points[0].id);
    const d = [b[0] - a[0], b[1] - a[1]];
    const dist = Math.abs(d[0] * (p[1] - a[1]) - d[1] * (p[0] - a[0])) / Math.hypot(d[0], d[1]);
    add('distance', 'Distance to line', dist, { p: points[0].id, line: lines[0].id });
  }
  if (only(2) && lines.length === 2) {
    const dir = (l) => {
      const [a, b] = [pts.get(l.a), pts.get(l.b)];
      return [b[0] - a[0], b[1] - a[1]];
    };
    const [u, v] = [dir(lines[0]), dir(lines[1])];
    add('angle', 'Angle', deg(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])), { a: lines[0].id, b: lines[1].id });
  }
  return out;
}

const distToSegment = (p, a, b) => {
  const d = [b[0] - a[0], b[1] - a[1]];
  const l2 = d[0] * d[0] + d[1] * d[1];
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2));
  return Math.hypot(p[0] - (a[0] + t * d[0]), p[1] - (a[1] + t * d[1]));
};

// Nearest entity to a sketch-space point within `tolerance` (sketch units). Points win over curves.
export function hitTest(sketch, p, tolerance) {
  const pts = pointsOf(sketch);
  let best = null;
  const consider = (id, d, priority) => {
    if (d > tolerance) return;
    const score = d - priority * tolerance * 0.5;
    if (!best || score < best.score) best = { id, d, score };
  };
  for (const e of sketch.entities) {
    if (e.type === 'point') consider(e.id, Math.hypot(e.x - p[0], e.y - p[1]), 1);
    else if (e.type === 'line') consider(e.id, distToSegment(p, pts.get(e.a), pts.get(e.b)), 0);
    else if (e.type === 'circle') {
      const c = pts.get(e.c);
      consider(e.id, Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - e.r), 0);
    } else if (e.type === 'arc') {
      const g = arcGeometry(sketch, e);
      const angle = Math.atan2(p[1] - g.c[1], p[0] - g.c[0]);
      const along = (((angle - g.ta) % TAU) + TAU) % TAU;
      if (along <= g.sweep) consider(e.id, Math.abs(Math.hypot(p[0] - g.c[0], p[1] - g.c[1]) - g.r), 0);
    }
  }
  return best?.id ?? null;
}

// Round grid spacing (1, 2 or 5 times a power of ten) giving roughly 25 to 60 pixels between lines.
export function gridStep(pixelsPerUnit) {
  const target = 40 / pixelsPerUnit;
  const pow = 10 ** Math.floor(Math.log10(target));
  for (const m of [1, 2, 5, 10]) if (m * pow >= target * 0.62) return m * pow;
  return 10 * pow;
}

export const snapToGrid = (v, step) => Math.round(v / step) * step;

// Zoom keeping the sketch point under the cursor fixed. view = { cx, cy, scale } (pixels, pixels per unit).
export function zoomAt(view, px, py, factor) {
  const scale = Math.max(0.01, Math.min(5000, view.scale * factor));
  const u = (px - view.cx) / view.scale;
  const v = (view.cy - py) / view.scale;
  return { scale, cx: px - u * scale, cy: py + v * scale };
}

export function fitView(sketch, width, height, margin = 60) {
  const pts = [...pointsOf(sketch).values()];
  for (const e of sketch.entities)
    if (e.type === 'circle') {
      const c = pointsOf(sketch).get(e.c);
      pts.push([c[0] - e.r, c[1] - e.r], [c[0] + e.r, c[1] + e.r]);
    }
  if (!pts.length) return { cx: width / 2, cy: height / 2, scale: 8 };
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const w = Math.max(Math.max(...xs) - Math.min(...xs), 1e-6);
  const h = Math.max(Math.max(...ys) - Math.min(...ys), 1e-6);
  const scale = Math.max(0.05, Math.min((width - 2 * margin) / w, (height - 2 * margin) / h, 200));
  const mx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const my = (Math.max(...ys) + Math.min(...ys)) / 2;
  return { scale, cx: width / 2 - mx * scale, cy: height / 2 + my * scale };
}

// Label anchor for a dimension constraint, in sketch coordinates.
export function dimensionAnchor(sketch, c) {
  const pts = pointsOf(sketch);
  const map = byId(sketch);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (c.line && map.get(c.line)?.type === 'line' && !c.p) return mid(pts.get(map.get(c.line).a), pts.get(map.get(c.line).b));
  if (c.p && c.q) return mid(pts.get(c.p), pts.get(c.q));
  if (c.p && c.line) return pts.get(c.p);
  if (c.circle) {
    const e = map.get(c.circle);
    const centre = pts.get(e.c);
    const r = e.type === 'circle' ? e.r : arcGeometry(sketch, e).r;
    return [centre[0] + r * 0.7071, centre[1] + r * 0.7071];
  }
  if (c.a && c.b) {
    const [l1, l2] = [map.get(c.a), map.get(c.b)];
    return mid(pts.get(l1.b), pts.get(l2.b));
  }
  return null;
}

export const DIMENSION_UNITS = { angle: 'deg' };
