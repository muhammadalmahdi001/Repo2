// Exploded isometric view in the free space under the parts list.
import * as iso from './isoview.js';
import * as base from './balloons.js';
export * from './balloons.js';

export function buildSheet(data, options = {}) {
  const bodies = options.bodies ?? globalThis.cadbookBodies?.() ?? [];
  const sheet = base.buildSheet(data, { ...options, bodies });
  if (!sheet.iso || bodies.length < 2) return sheet;

  // Lift each part by its height rank, lowest first.
  const midZ = (b) => b.positions.reduce((s, v, i) => (i % 3 === 2 ? s + v : s), 0) / (b.positions.length / 3);
  const lift = sheet.size[2] * 0.7;
  const moved = [...bodies].sort((a, b) => midZ(a) - midZ(b)).map((b, rank) => ({
    ...b,
    positions: Array.from(b.positions, (v, i) => (i % 3 === 2 ? v + rank * lift : v)),
  }));
  const view = iso.buildSheet(data, { ...options, bodies: moved }).iso;

  const tableEnd = sheet.prims.reduce((y, p) => (p.t === 'text' && p.x >= 298 && p.x < 410 && p.y < 240 ? Math.max(y, p.y) : y), 20);
  const box = { x: 312, y: tableEnd + 14, w: 94, h: 236 - tableEnd };
  if (!view || box.h < 40) return sheet;
  const pts = view.flatMap((t) => t.pts);
  const [x, y] = [0, 1].map((j) => pts.reduce(([a, b], q) => [Math.min(a, q[j]), Math.max(b, q[j])], [Infinity, -Infinity]));
  const k = Math.min(box.w / (x[1] - x[0]), box.h / (y[1] - y[0]));
  const placed = view.map((t) => ({
    fill: t.fill,
    pts: t.pts.map(([a, b]) => [box.x + (a - x[0]) * k, box.y + (b - y[0]) * k]),
  }));
  const caption = { t: 'text', x: 359, y: tableEnd + 10, text: 'EXPLODED VIEW', size: 2.8, anchor: 'middle', weight: 'bold', rot: 0 };
  return { ...sheet, prims: [...sheet.prims, caption], iso: [...sheet.iso, ...placed] };
}
