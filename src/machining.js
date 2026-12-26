// Detail sheets: half-section on the front view, hole call-outs, PCD and manufacturing data.
// Sizes come from the model. Fits are not in the model, so none are stated.
import * as base from './details.js';
export * from './details.js';

const n = (v) => Number(v.toFixed(2));
const CROSS = [[1, 2], [0, 2], [0, 1]]; // the two axes across a hole, by hole axis

// Segments where the mesh meets the plane y = c, as [x, z] pairs.
function cut({ positions: p, indices }, c) {
  const out = [];
  for (let t = 0; t < indices.length; t += 3) {
    const v = [0, 1, 2].map((k) => [0, 1, 2].map((j) => p[3 * indices[t + k] + j]));
    const pts = [];
    v.forEach((a, k) => {
      const b = v[(k + 1) % 3];
      if (a[1] > c !== b[1] > c) {
        const f = (c - a[1]) / (b[1] - a[1]);
        pts.push([a[0] + (b[0] - a[0]) * f, a[2] + (b[2] - a[2]) * f]);
      }
    });
    if (pts.length === 2) out.push(pts);
  }
  return out;
}

// Outlines of curved faces, which are not model edges: mesh edges where the surface turns away from view.
function outlines({ positions: p, indices }, [u, v, w, sign]) {
  const at = (i) => [p[3 * i + u], p[3 * i + v], sign * p[3 * i + w]];
  const seen = new Map();
  const tris = [];
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [at(indices[t]), at(indices[t + 1]), at(indices[t + 2])];
    tris.push([a, b, c]);
    // Facing comes from the true 3D normal along the view axis.
    const q = [0, 1, 2].map((k) => [0, 1, 2].map((j) => p[3 * indices[t + k] + j]));
    const [i, j] = CROSS[w];
    const turn = (q[1][i] - q[0][i]) * (q[2][j] - q[0][j]) - (q[1][j] - q[0][j]) * (q[2][i] - q[0][i]);
    const facing = turn * (w === 1 ? -sign : sign) > 1e-7;
    for (const [m, n2] of [[a, b], [b, c], [c, a]]) {
      const key = [m, n2].map((x) => x.map((y) => y.toFixed(3)).join()).sort().join('|');
      const e = seen.get(key) ?? { ends: [m, n2], faces: [] };
      e.faces.push(facing);
      seen.set(key, e);
    }
  }
  const covered = ([x, y, z]) => tris.some(([a, b, c]) => {
    const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(det) < 1e-9) return false;
    const l = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / det;
    const m = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / det;
    return l > 1e-6 && m > 1e-6 && 1 - l - m > 1e-6 && l * a[2] + m * b[2] + (1 - l - m) * c[2] > z + 0.05;
  });
  return [...seen.values()]
    .filter((e) => e.faces.length === 2 && e.faces[0] !== e.faces[1])
    .map((e) => ({ ends: e.ends, hidden: covered(e.ends[0].map((x, k) => (x + e.ends[1][k]) / 2)) }));
}

// A hole belongs to a part when the part has surface points on that cylinder.
const owns = ({ positions: p }, f) => {
  const k = 'xyz'.indexOf(f.axis);
  const [a, b] = CROSS[k];
  let hits = 0;
  for (let i = 0; i < p.length && hits < 6; i += 3)
    if (Math.abs(Math.hypot(p[i + a] - f.at[a], p[i + b] - f.at[b]) - f.diameter / 2) < 0.02 &&
      Math.abs(p[i + k] - f.at[k]) <= f.length / 2 + 0.1) hits++;
  return hits >= 6;
};

function annotate(sheet, body, features) {
  const [W, D, H] = sheet.size;
  const s = sheet.scale;
  const lo = [0, 1, 2].map((j) => body.positions.reduce((m, v, i) => (i % 3 === j ? Math.min(m, v) : m), Infinity));
  const fx = 32 + Math.max((282 - (54 + s * (W + D))) / 2, 0);
  const topY = 26 + s * D + Math.max((233 - (48 + s * (D + H))) / 2, 0);
  const fy = topY + 20 + s * H;
  const mid = fx + (s * W) / 2;
  const holes = features.filter((f) => f.kind === 'hole' && owns(body, f));
  const down = holes.filter((f) => f.axis === 'z');

  // Half-section: right half of the front view is cut, and hidden lines are left out.
  const inFront = (pts) => pts.every(([x, y]) => x >= fx - 0.1 && x <= fx + s * W + 0.1 && y >= fy - s * H - 0.1 && y <= fy + 0.1);
  const prims = sheet.prims.filter((p) => !(p.t === 'poly' && inFront(p.pts) &&
    (p.style === 'hidden' || (p.style === 'visible' && p.pts.some(([x]) => x > mid + 0.1)))));
  const line = (a, b, style) => prims.push({ t: 'line', x1: a[0], y1: a[1], x2: b[0], y2: b[1], style });
  const text = (x, y, value, size = 2.3, weight = 'normal') =>
    prims.push({ t: 'text', x, y, text: value, size, weight, anchor: 'start', rot: 0 });
  const front = ([x, z]) => [fx + s * (x - lo[0]), fy - s * (z - lo[2])];
  const c = (down[0]?.at[1] ?? lo[1] + D / 2) + 1e-4;
  const segments = cut(body, c);
  const half = lo[0] + W / 2;
  for (const [a, b] of segments) {
    if (Math.max(a[0], b[0]) <= half) continue;
    const clip = (q, r) => (q[0] >= half ? q : [half, q[1] + ((r[1] - q[1]) * (half - q[0])) / (r[0] - q[0])]);
    line(front(clip(a, b)), front(clip(b, a)), 'visible');
  }
  const step = 2.5 / s; // 2.5 mm apart on paper
  for (let k = lo[0] + lo[2] + step / 2; k < lo[0] + lo[2] + W + H; k += step) {
    const xs = segments
      .filter(([a, b]) => a[0] + a[1] > k !== b[0] + b[1] > k)
      .map(([a, b]) => a[0] + ((b[0] - a[0]) * (k - a[0] - a[1])) / (b[0] + b[1] - a[0] - a[1]))
      .sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(xs[i], half);
      if (xs[i + 1] > from) line(front([from, k - from]), front([xs[i + 1], k - xs[i + 1]]), 'dim');
    }
  }
  // Curved outlines: left half of the front view, and the whole right view.
  for (const { ends: [a, b], hidden } of outlines(body, [0, 2, 1, -1]))
    if (!hidden && Math.max(a[0], b[0]) <= half + 0.01) line(front(a), front(b), 'visible');
  const rx = fx + s * W + 26;
  for (const { ends, hidden } of outlines(body, [1, 2, 0, 1])) {
    const [a, b] = ends.map(([y, z]) => [rx + s * (y - lo[1]), fy - s * (z - lo[2])]);
    line(a, b, hidden ? 'hidden' : 'visible');
  }
  line([mid, fy - s * H - 3], [mid, fy + 3], 'center');
  text(mid + 2, fy - s * H - 2, 'HALF SECTION A-A', 2.3, 'bold');

  // Hole centre marks, call-outs and pitch circle on the top view.
  const top = ([x, y]) => [fx + s * (x - lo[0]), topY - s * (y - lo[1])];
  const groups = base.groupFeatures(holes);
  for (const g of groups) {
    if (g.axis !== 'z') continue;
    const r = (s * g.diameter) / 2;
    for (const f of g.items) {
      const [x, y] = top(f.at);
      line([x - r - 2, y], [x + r + 2, y], 'center');
      line([x, y - r - 2], [x, y + r + 2], 'center');
    }
  }

  const notes = [`1. FINISH TO ${n(W)} x ${n(D)} x ${n(H)}. ALLOW STOCK TO MACHINE.`];
  for (const g of groups) {
    const call = `${g.items.length} x Ø${n(g.diameter)} ${g.through ? 'THRU' : `x ${n(g.length)} DEEP`}`;
    const [a, b] = CROSS['xyz'.indexOf(g.axis)];
    const centre = [a, b].map((j) => g.items.reduce((t, f) => t + f.at[j], 0) / g.items.length);
    const radii = g.items.map((f) => Math.hypot(f.at[a] - centre[0], f.at[b] - centre[1]));
    const pcd = g.items.length > 2 && radii[0] > 0.1 && radii.every((r) => Math.abs(r - radii[0]) < 0.02);
    notes.push(`${notes.length + 1}. DRILL ${call}, ALONG ${g.axis.toUpperCase()}${pcd ? `, ON PCD ${n(2 * radii[0])}` : ''}.`);
    for (const f of g.items.slice(0, 6))
      notes.push(`   AT ${'XYZ'[a]} ${n(f.at[a] - lo[a])}, ${'XYZ'[b]} ${n(f.at[b] - lo[b])}`);
    if (g.items.length > 6) notes.push(`   + ${g.items.length - 6} MORE, SEE MODEL`);
    if (pcd && g.axis === 'z') {
      const ring = Array.from({ length: 49 }, (_, i) =>
        top([centre[0] + radii[0] * Math.cos((i * Math.PI) / 24), centre[1] + radii[0] * Math.sin((i * Math.PI) / 24)]));
      prims.push({ t: 'poly', pts: ring, closed: true, fill: false, style: 'center' });
    }
  }
  notes.push(`${notes.length + 1}. DEBURR, BREAK SHARP EDGES 0.3 x 45°.`, 'POSITIONS FROM THE MINIMUM CORNER. FITS: NOT SPECIFIED.');
  text(300, 120, 'MANUFACTURING DATA', 3, 'bold');
  notes.slice(0, 27).forEach((value, i) => text(300, 126 + i * 4.2, value));
  return { ...sheet, prims };
}

export function buildSheet(data, options = {}) {
  const bodies = options.bodies ?? globalThis.cadbookBodies?.() ?? [];
  const sheet = base.buildSheet(data, { ...options, bodies });
  if (!sheet.details) return sheet;
  const parts = bodies.filter((b) => b.edges);
  return { ...sheet, details: sheet.details.map((d, i) => annotate(d, parts[i], data.features ?? [])) };
}
