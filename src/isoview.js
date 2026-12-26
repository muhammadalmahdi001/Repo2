// Shaded isometric view in the free top-right quadrant of the sheet, one colour per part.
import * as sw from './swsheet.js';
export * from './swsheet.js';

const unit = (v) => v.map((c) => c / (Math.hypot(...v) || 1));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const [RIGHT, UP, EYE, LIGHT] = [[1, 1, 0], [-1, 1, 2], [1, -1, 1], [0.3, -0.6, 0.75]].map(unit);

export function buildSheet(data, options = {}) {
  const sheet = sw.buildSheet(data, options);
  const bodies = options.bodies ?? globalThis.cadbookBodies?.() ?? [];
  const tris = [];
  for (const { positions: p, indices, color } of bodies) {
    for (let i = 0; i < indices.length; i += 3) {
      const v = [0, 1, 2].map((k) => Array.from({ length: 3 }, (_, j) => p[indices[i + k] * 3 + j]));
      const [a, b] = [1, 2].map((k) => v[k].map((c, j) => c - v[0][j]));
      const n = unit([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]);
      if (dot(n, EYE) <= 0) continue; // back face
      const shade = 0.55 + 0.45 * Math.max(dot(n, LIGHT), 0);
      tris.push({
        pts: v.map((q) => [dot(q, RIGHT), -dot(q, UP)]),
        depth: v.reduce((s, q) => s + dot(q, EYE), 0),
        fill: '#' + [16, 8, 0].map((bit) => Math.round(((color >> bit) & 255) * shade).toString(16).padStart(2, '0')).join(''),
      });
    }
  }
  if (!tris.length || tris.length > 40000) return sheet;

  // Same layout arithmetic as the base builder, to find the space above the right-hand view.
  const [W, D, H] = sheet.size;
  const s = sheet.scale;
  const fx = 32 + Math.max((282 - (54 + s * (W + D))) / 2, 0);
  const topBottom = 26 + s * D + Math.max((233 - (48 + s * (D + H))) / 2, 0);
  const box = { x: fx + s * W + 20, y: 14, w: 0, h: topBottom };
  box.w = 292 - box.x;
  if (box.w < 25 || box.h < 25) return sheet;
  const xs = tris.flatMap((t) => t.pts.map((q) => q[0]));
  const ys = tris.flatMap((t) => t.pts.map((q) => q[1]));
  const lo = [xs.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.min(a, b))];
  const span = [xs.reduce((a, b) => Math.max(a, b)) - lo[0], ys.reduce((a, b) => Math.max(a, b)) - lo[1]];
  const k = Math.min(box.w / span[0], box.h / span[1]);
  tris.sort((a, b) => a.depth - b.depth);
  const iso = tris.map((t) => ({
    fill: t.fill,
    pts: t.pts.map(([x, y]) => [box.x + (x - lo[0]) * k, box.y + (y - lo[1]) * k]),
  }));
  return { ...sheet, iso };
}

export function toSvg(drawing, options) {
  const shapes = (drawing.iso ?? []).map((t) =>
    `<polygon points="${t.pts.map((q) => q.map((c) => c.toFixed(2)).join(',')).join(' ')}" fill="${t.fill}" stroke="${t.fill}" stroke-width="0.08"/>`);
  return sw.toSvg(drawing, options).replace('</svg>', () => `${shapes.join('\n')}\n</svg>`);
}
