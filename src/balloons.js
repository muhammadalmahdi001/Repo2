// Numbered balloons on the isometric view, matching the rows of the parts list.
import * as iso from './isoview.js';
export * from './isoview.js';

export function buildSheet(data, options = {}) {
  const bodies = options.bodies ?? globalThis.cadbookBodies?.() ?? [];
  const sheet = iso.buildSheet(data, { ...options, bodies });
  const listed = (data.parts ?? []).filter((p) => !p.hidden);
  // Balloon only when bodies and rows pair up one to one, so a number is never attached to the wrong part.
  if (!sheet.iso || bodies.length < 2 || bodies.length !== listed.length) return sheet;

  const project = ([x, y, z]) => [(x + y) / Math.SQRT2, (x - y - 2 * z) / Math.sqrt(6)];
  const clouds = bodies.map(({ positions: p }) =>
    Array.from({ length: p.length / 3 }, (_, i) => project([p[3 * i], p[3 * i + 1], p[3 * i + 2]])));
  const bounds = (pts) => [0, 1].map((j) => pts.reduce(([a, b], q) => [Math.min(a, q[j]), Math.max(b, q[j])], [Infinity, -Infinity]));
  const [mx, my] = bounds(clouds.flat());
  const [sx, sy] = bounds(sheet.iso.flatMap((t) => t.pts));
  const k = (sx[1] - sx[0]) / (mx[1] - mx[0]);
  const anchors = clouds.map((pts, i) => ({
    item: i + 1,
    at: [0, 1].map((j) => (j ? sy : sx)[0] + (pts.reduce((a, q) => a + q[j], 0) / pts.length - (j ? my : mx)[0]) * k),
  }));

  // A single column left of the view, in height order, so leaders do not pile up.
  let y = 0;
  const balloons = anchors.sort((a, b) => a.at[1] - b.at[1]).map((a) => {
    y = Math.max(a.at[1], y ? y + 7.5 : 16);
    return { ...a, c: [sx[0] - 6, y] };
  });
  return { ...sheet, balloons };
}

export function toSvg(drawing, options) {
  const marks = (drawing.balloons ?? []).map(({ item, at: [ax, ay], c: [cx, cy] }) =>
    `<g stroke="#000" stroke-width="0.25"><line x1="${cx}" y1="${cy}" x2="${ax}" y2="${ay}"/><circle cx="${ax}" cy="${ay}" r="0.6" fill="#000"/>` +
    `<circle cx="${cx}" cy="${cy}" r="3.2" fill="#fff"/><text x="${cx}" y="${cy + 1.1}" font-size="3" text-anchor="middle" stroke="none" fill="#000">${item}</text></g>`);
  return iso.toSvg(drawing, options).replace('</svg>', () => `${marks.join('\n')}\n</svg>`);
}
