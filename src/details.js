// One detail sheet per part, laid out with the assembly sheet in a square grid so the A3 aspect is kept.
import * as sw from './swsheet.js';
import * as iso from './isoview.js';
import * as base from './exploded.js';
export * from './exploded.js';

const VIEWS = { front: [0, 2, 1, -1], top: [0, 1, 2, 1], right: [1, 2, 0, 1] }; // u, v, depth axis, towards viewer

// Splits each model edge into short pieces and hides a piece when a triangle lies in front of its middle.
function project({ positions: p, indices, edges }, [u, v, w, sign]) {
  const at = (i) => [p[3 * i + u], p[3 * i + v], sign * p[3 * i + w]];
  const tris = Array.from({ length: indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => at(indices[3 * t + k])));
  const covered = ([x, y, z]) => tris.some(([a, b, c]) => {
    const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(det) < 1e-9) return false;
    const l = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / det;
    const m = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / det;
    return l > 1e-6 && m > 1e-6 && 1 - l - m > 1e-6 && l * a[2] + m * b[2] + (1 - l - m) * c[2] > z + 0.05;
  });
  const view = { visible: [], hidden: [] };
  for (let i = 0; i + 5 < edges.length; i += 6) {
    const [a, b] = [0, 3].map((o) => [edges[i + o + u], edges[i + o + v], sign * edges[i + o + w]]);
    const mix = (t) => a.map((c, j) => c + (b[j] - c) * t);
    for (let n = 0; n < 8; n++) {
      const ends = [mix(n / 8), mix((n + 1) / 8)];
      view[covered(mix((n + 0.5) / 8)) ? 'hidden' : 'visible'].push(ends.map((q) => [q[0], q[1]]));
    }
  }
  return view;
}

export function buildSheet(data, options = {}) {
  const bodies = options.bodies ?? globalThis.cadbookBodies?.() ?? [];
  const sheet = base.buildSheet(data, { ...options, bodies });
  const listed = (data.parts ?? []).filter((p) => !p.hidden);
  const work = bodies.reduce((s, b) => s + (b.edges?.length ?? 0) * b.indices.length, 0);
  if (bodies.length < 2 || bodies.length !== listed.length || bodies.length > 15 || work > 4e8) return sheet;

  const details = bodies.map((body, i) => {
    if (!body.edges) return null;
    const bounds = [Math.min, Math.max].map((f) => [0, 1, 2].map((j) =>
      body.positions.reduce((m, val, k) => (k % 3 === j ? f(m, val) : m), body.positions[j])));
    return iso.buildSheet({
      title: listed[i].name,
      material: listed[i].material || data.material,
      drawingNo: `CB-${String(i + 2).padStart(3, '0')}`,
      bounds,
      views: Object.fromEntries(Object.entries(VIEWS).map(([name, axes]) => [name, project(body, axes)])),
      parts: [],
      features: [],
    }, { ...options, bodies: [body] });
  }).filter(Boolean);
  return { ...sheet, details };
}

export function toSvg(drawing, options) {
  if (!drawing.details?.length) return base.toSvg(drawing, options);
  const sheets = [drawing, ...drawing.details];
  const cols = Math.ceil(Math.sqrt(sheets.length));
  const cells = sheets.map((sheet, i) => {
    const prims = sheet.prims.map((p) => (p.text === 'SHEET 1 OF 1' ? { ...p, text: `SHEET ${i + 1} OF ${sheets.length}` } : p));
    const svg = (i ? iso : base).toSvg({ ...sheet, prims }, options);
    return svg.replace(/width="[\d.]+mm" height="[\d.]+mm"/, () =>
      `x="${(i % cols) * sw.SHEET.width}" y="${Math.floor(i / cols) * sw.SHEET.height}" width="${sw.SHEET.width}" height="${sw.SHEET.height}"`);
  });
  const [w, h] = [sw.SHEET.width * cols, sw.SHEET.height * cols];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}mm" height="${h}mm">\n${cells.join('\n')}\n</svg>`;
}
