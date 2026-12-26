// SolidWorks-style A3 sheet format (zoned border, full title block) over the base drawing builder.
import * as base from './drawing.js';
export * from './drawing.js';

export function buildSheet(data, options = {}) {
  const sheet = base.buildSheet(data, options);
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  // Drop the base title block; views, tables and notes stay.
  const prims = sheet.prims.filter((p) => {
    const pts = p.pts ?? (p.t === 'line' ? [[p.x1, p.y1], [p.x2, p.y2]] : [[p.x, p.y]]);
    return !pts.every(([x, y]) => x >= 262 && y >= 249);
  });
  const line = (x1, y1, x2, y2, style = 'thin') => prims.push({ t: 'line', x1, y1, x2, y2, style });
  const text = (x, y, value, size = 2, weight = 'normal', anchor = 'start') =>
    prims.push({ t: 'text', x, y, text: String(value), size, weight, anchor, rot: 0 });
  const box = (x, y, w, h, style = 'thin') => {
    line(x, y, x + w, y, style);
    line(x, y + h, x + w, y + h, style);
    line(x, y, x, y + h, style);
    line(x + w, y, x + w, y + h, style);
  };

  // Zones: 8 to 1 across, F to A down.
  box(3, 3, 414, 291);
  for (let i = 0; i < 8; i++) {
    const x = 8 + i * 50.5;
    if (i) for (const y of [3, 289]) line(x, y, x, y + 5);
    for (const y of [6.5, 292.5]) text(x + 25, y, 8 - i, 2.5, 'normal', 'middle');
  }
  for (let i = 0; i < 6; i++) {
    const y = 8 + i * (281 / 6);
    if (i) for (const x of [3, 412]) line(x, y, x + 5, y);
    for (const x of [5.5, 414.5]) text(x, y + 24, 'FEDCBA'[i], 2.5, 'normal', 'middle');
  }

  // Title block: tolerances | approvals | title, drawing number, scale.
  box(212, 249, 200, 40, 'frame');
  line(272, 249, 272, 289);
  line(322, 249, 322, 289);
  ['UNLESS OTHERWISE SPECIFIED:', 'DIMENSIONS ARE IN MILLIMETRES', 'SURFACE FINISH: Ra 3.2 µm',
    'TOLERANCES (ISO 2768-m)', 'DEBURR AND BREAK SHARP EDGES'].forEach((s, i) => text(214, 253 + i * 4, s));
  line(212, 273, 272, 273);
  text(214, 277, 'MATERIAL:');
  text(214, 283, String(data.material || '-').toUpperCase().slice(0, 34), 2.4, 'bold');
  ['NAME / DATE', 'DRAWN', "CHK'D", "APPV'D", 'MFG', 'Q.A.'].forEach((s, i) => {
    if (i) line(272, 249 + i * (40 / 6), 322, 249 + i * (40 / 6));
    text(274, 253.3 + i * (40 / 6), s);
  });
  text(286, 260, `${String(data.author ?? '').slice(0, 14)} ${date}`.trim());
  for (const y of [268, 278]) line(322, y, 412, y);
  text(325, 254, data.organisation || 'CADBOOK', 3, 'bold');
  text(325, 263, String(data.title || 'Untitled design').toUpperCase().slice(0, 34), 3.6, 'bold');
  [[322, 'SIZE', 'A3'], [336, 'DWG. NO.', data.drawingNo || 'CB-001'], [392, 'REV', data.revision || 'A']]
    .forEach(([x, label, value]) => {
      line(x, 268, x, 278);
      text(x + 2, 271, label, 1.8);
      text(x + 2, 276, value, 3, 'bold');
    });
  text(325, 283, `SCALE: ${sheet.scaleLabel}`, 2.4);
  text(362, 283, 'SHEET 1 OF 1', 2.4);
  text(325, 287.5, 'DO NOT SCALE DRAWING', 2, 'bold');

  // Third-angle symbol: the base layout puts the top view above the front view.
  const circle = (cx, cy, r) => prims.push({
    t: 'poly', closed: true, fill: false, style: 'thin',
    pts: Array.from({ length: 32 }, (_, i) => [cx + r * Math.cos(i * Math.PI / 16), cy + r * Math.sin(i * Math.PI / 16)]),
  });
  circle(394, 284, 1.5);
  circle(394, 284, 3);
  prims.push({ t: 'poly', closed: true, fill: false, style: 'thin', pts: [[400, 282.5], [408, 281], [408, 287], [400, 285.5]] });
  return { ...sheet, prims };
}
