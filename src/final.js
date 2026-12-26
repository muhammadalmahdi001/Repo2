// First-angle layout, one-sheet-per-page PDF and a report template.
import * as base from './machining.js';
export * from './machining.js';

function firstAngle(sheet) {
  const [W, D, H] = sheet.size;
  const s = sheet.scale;
  const fx = 32 + Math.max((282 - (54 + s * (W + D))) / 2, 0);
  const topY = 26 + s * D + Math.max((233 - (48 + s * (D + H))) / 2, 0);
  const rx = fx + s * W + 26;
  const prims = sheet.prims.map((p) => {
    const pts = p.pts ?? (p.t === 'line' ? [[p.x1, p.y1], [p.x2, p.y2]] : [[p.x, p.y]]);
    let dx = 0;
    let dy = 0;
    if (p.t === 'poly' && pts.every(([x, y]) => x > 385 && y > 278)) dx = pts.length === 4 ? -12 : 10; // projection symbol
    else if (!pts.every(([x, y]) => x > 9 && x < 298 && y > 9 && y < 246)) return p;
    else if (pts.every(([x]) => x >= rx - 8)) [dx, dy] = [fx - rx, -(s * D + 20)]; // right view goes left of front
    else {
      dx = s * D + 26;
      dy = pts.every(([, y]) => y <= topY + 8) ? s * H + 20 : -(s * D + 20); // plan goes below front
    }
    if (p.pts) return { ...p, pts: p.pts.map(([x, y]) => [x + dx, y + dy]) };
    return p.t === 'line' ? { ...p, x1: p.x1 + dx, y1: p.y1 + dy, x2: p.x2 + dx, y2: p.y2 + dy } : { ...p, x: p.x + dx, y: p.y + dy };
  });

  // The isometric view moves to the space that is now free, below the side view.
  const main = (sheet.iso ?? []).filter((t) => t.pts[0][0] < 298);
  let { iso, balloons } = sheet;
  if (main.length) {
    const all = main.flatMap((t) => t.pts);
    const [x, y] = [0, 1].map((j) => all.reduce(([a, b], q) => [Math.min(a, q[j]), Math.max(b, q[j])], [Infinity, -Infinity]));
    const box = { x: 14, y: topY - s * D + s * H + 18, w: fx + s * D - 8, h: 0 };
    box.h = 243 - box.y;
    const k = Math.max(Math.min(box.w / (x[1] - x[0]), box.h / (y[1] - y[0])), 0.01);
    const move = ([a, b]) => [box.x + (a - x[0]) * k, box.y + (b - y[0]) * k];
    iso = sheet.iso.map((t) => (t.pts[0][0] < 298 ? { ...t, pts: t.pts.map(move) } : t));
    balloons = balloons?.map((b) => ({ ...b, at: move(b.at), c: move(b.c) }));
  }
  return { ...sheet, prims, iso, balloons };
}

let last = null;
export function buildSheet(data, options) {
  const sheet = base.buildSheet(data, options);
  const out = firstAngle(sheet);
  if (sheet.details) out.details = sheet.details.map(firstAngle);
  last = { data, sheet: out };
  return out;
}

const pages = () => {
  const all = [last.sheet, ...(last.sheet.details ?? [])];
  return all.map((sheet, i) => base.toSvg({
    ...sheet,
    details: [],
    prims: sheet.prims.map((p) => (p.text === 'SHEET 1 OF 1' ? { ...p, text: `SHEET ${i + 1} OF ${all.length}` } : p)),
  }));
};

const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function reportHtml(data, sheets) {
  const parts = (data.parts ?? []).filter((p) => !p.hidden);
  const rows = parts.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.name)}</td><td>1</td><td>${esc(p.material || data.material)}</td></tr>`).join('');
  const table = `<table><tr><th>Item</th><th>Description</th><th>Qty</th><th>Material</th></tr>${rows}</table>`;
  const sections = [
    ['Introduction', '[State the purpose of the design.]'],
    ['Component analysis and assumptions', '[Give the dimensions taken from the brief and every assumption made.]'],
    ['Design approach', '[Explain location, clamping and guiding.]'],
    ['Description and calculations', '[Describe the assembly. Add force, clamping and tolerance calculations.]'],
    ['Parts list, materials and manufacture', table],
    ['Operation and maintenance', '[Loading sequence, speeds and inspection.]'],
    ['Conclusion', '[Summarise what was designed and what must be confirmed.]'],
    ['References', '[List the books and standards you used.]'],
  ];
  return `<section class="cover"><h1>[UNIVERSITY]</h1><h2>[FACULTY AND DEPARTMENT]</h2><h2>[COURSE CODE AND TITLE]<br>ASSIGNMENT</h2>
<h2>${esc(data.title || 'Design report').toUpperCase()}</h2><p>Name: ________<br>Registration No.: ________<br>Lecturer: ________</p><h3>[MONTH AND YEAR]</h3></section>
<section><h2>TABLE OF CONTENTS</h2>${sections.map(([t], i) => `<p>${i + 1}. ${t.toUpperCase()}</p>`).join('')}<p>APPENDIX A: DRAWING SHEETS</p></section>
<section>${sections.map(([t, body], i) => `<h3>${i + 1}. ${t.toUpperCase()}</h3><div>${body}</div>`).join('')}<h3>APPENDIX A: DRAWING SHEETS</h3><p>${sheets} A3 sheets follow, first angle projection.</p></section>`;
}

function print(body) {
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<!doctype html><title>${esc(last.data.title || 'CADbook')}</title><style>
@page{size:A4;margin:25mm}@page a3{size:A3 landscape;margin:0}body{font:12pt/1.5 "Times New Roman",serif;margin:0}
section{break-after:page}.cover{text-align:center}.sheet{page:a3;width:420mm;height:296mm;break-after:page}.sheet svg{width:420mm;height:296mm}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:2mm;text-align:left}</style>${body}`);
  w.document.close();
  w.focus();
  w.print();
}

const sheetPages = (all) => all.map((svg) => `<div class="sheet">${svg}</div>`).join('');
globalThis.cadbookPdf = () => last && print(sheetPages(pages()));
globalThis.cadbookReport = () => {
  if (!last) return;
  const all = pages();
  print(reportHtml(last.data, all.length) + sheetPages(all));
};
