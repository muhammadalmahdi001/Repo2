// Drawing sheet builder. Takes the data produced by the CAD kernel (projected views, bounds, features,
// parts) and lays out an A3 landscape sheet: three views at a standard scale, overall dimensions, a hole
// and feature table, a parts list with estimated mass, notes and a title block. Pure JavaScript with no
// browser or Node APIs, so it is tested in Node and drawn in the browser, and exported as SVG, PDF or PNG
// from the same list of primitives.

export const SHEET = { width: 420, height: 297 };
export const LINE_STYLES = {
  visible: { width: 0.5 },
  hidden: { width: 0.25, dash: [2.2, 1.1] },
  center: { width: 0.18, dash: [8, 1.5, 1.5, 1.5] },
  thin: { width: 0.25 },
  dim: { width: 0.18 },
  frame: { width: 0.7 },
};
const SCALES = [
  10, 5, 4, 2, 1, 0.5, 0.4, 0.25, 0.2, 0.1, 0.05, 0.04, 0.025, 0.02, 0.01, 0.005, 0.004, 0.0025,
  0.002, 0.001, 0.0005, 0.0004, 0.00025, 0.0002, 0.0001,
];

// Typical handbook densities in g/cm3 (not certified data), matched by words in the material name.
const DENSITIES = [
  [/inconel|nickel alloy|haynes|waspaloy/i, 8.2],
  [/ti-?6al|titanium/i, 4.43],
  [/stainless|a2-70|a4-80|304|316/i, 8.0],
  [/alumin|6061|7075|2024|5083/i, 2.7],
  [/steel|s275|s355|4140|4340|iron|c45/i, 7.85],
  [/cast iron/i, 7.2],
  [/brass/i, 8.5],
  [/bronze/i, 8.8],
  [/copper/i, 8.96],
  [/magnesium/i, 1.74],
  [/abs/i, 1.05],
  [/pla/i, 1.24],
  [/nylon|pa ?6|pa ?12/i, 1.14],
  [/carbon fib|cfrp/i, 1.6],
  [/glass|gfrp/i, 1.9],
  [/rubber/i, 1.1],
];
export function densityFor(material) {
  const text = String(material ?? '');
  for (const [pattern, density] of DENSITIES) if (pattern.test(text)) return density;
  return null;
}

export function fmtNum(v) {
  const a = Math.abs(v);
  const digits = a >= 100 ? 1 : a >= 1 ? 2 : 3;
  return String(Number(v.toFixed(digits)));
}

export function scaleLabel(s) {
  if (s >= 1) return `${fmtNum(s)}:1`;
  return `1:${fmtNum(1 / s)}`;
}

function wrapText(text, width, maxLines) {
  const words = String(text ?? '')
    .split(/\s+/)
    .filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    if (line && `${line} ${word}`.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, width - 1)}…`;
  }
  return lines;
}

class Sheet {
  constructor() {
    this.prims = [];
  }
  line(x1, y1, x2, y2, style = 'visible') {
    this.prims.push({ t: 'line', x1, y1, x2, y2, style });
  }
  poly(pts, closed = false, style = 'visible', fill = false) {
    this.prims.push({ t: 'poly', pts, closed, style, fill });
  }
  text(x, y, text, { size = 3, anchor = 'start', rot = 0, weight = 'normal' } = {}) {
    this.prims.push({ t: 'text', x, y, text: String(text), size, anchor, rot, weight });
  }
  rect(x, y, w, h, style = 'visible') {
    this.poly(
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
      true,
      style,
    );
  }
  arrow(x, y, dx, dy) {
    const len = 2.4;
    const half = 0.8;
    this.poly(
      [
        [x, y],
        [x + dx * len - dy * half, y + dy * len + dx * half],
        [x + dx * len + dy * half, y + dy * len - dx * half],
      ],
      true,
      'dim',
      true,
    );
  }
  hdim(xa, xb, yFeat, yLine, label) {
    const sign = yLine >= yFeat ? 1 : -1;
    for (const x of [xa, xb]) this.line(x, yFeat + sign, x, yLine + sign * 1.6, 'dim');
    const inside = xb - xa >= 7;
    this.line(inside ? xa : xa - 4, yLine, inside ? xb : xb + 4, yLine, 'dim');
    this.arrow(xa, yLine, inside ? 1 : -1, 0);
    this.arrow(xb, yLine, inside ? -1 : 1, 0);
    this.text((xa + xb) / 2, yLine - 1.2, label, { size: 3, anchor: 'middle' });
  }
  vdim(ya, yb, xFeat, xLine, label) {
    const sign = xLine >= xFeat ? 1 : -1;
    for (const y of [ya, yb]) this.line(xFeat + sign, y, xLine + sign * 1.6, y, 'dim');
    const inside = yb - ya >= 7;
    this.line(xLine, inside ? ya : ya - 4, xLine, inside ? yb : yb + 4, 'dim');
    this.arrow(xLine, ya, 0, inside ? 1 : -1);
    this.arrow(xLine, yb, 0, inside ? -1 : 1);
    this.text(sign < 0 ? xLine - 1.2 : xLine + 3.8, (ya + yb) / 2, label, {
      size: 3,
      anchor: 'middle',
      rot: -90,
    });
  }
}

// Groups identical features so "four 8 mm holes" is one row.
export function groupFeatures(features) {
  const groups = new Map();
  for (const f of features) {
    const key = [f.kind, f.axis, f.diameter, f.through ? 'thru' : f.length].join('|');
    if (!groups.has(key))
      groups.set(key, {
        kind: f.kind,
        axis: f.axis,
        diameter: f.diameter,
        through: f.through,
        length: f.length,
        items: [],
      });
    groups.get(key).items.push(f);
  }
  return [...groups.values()].sort((a, b) =>
    a.kind === b.kind ? b.diameter - a.diameter : a.kind === 'hole' ? -1 : 1,
  );
}

// A part's own material, else the design's material when that names a single material.
export function materialOf(part, designMaterial) {
  if (part.material) return part.material;
  const d = String(designMaterial ?? '').trim();
  return d && !/[\/,;&]| and /i.test(d) ? d : '';
}

export function partMass(part, designMaterial) {
  const density = densityFor(materialOf(part, designMaterial));
  return density === null ? null : ((part.volume / 1000) * density) / 1000; // mm3 -> cm3 -> g -> kg
}

export function buildSheet(data, { date = new Date().toISOString().slice(0, 10) } = {}) {
  const sh = new Sheet();
  const [lo, hi] = data.bounds;
  const W = Math.max(hi[0] - lo[0], 1e-6);
  const D = Math.max(hi[1] - lo[1], 1e-6);
  const H = Math.max(hi[2] - lo[2], 1e-6);
  const title = String(data.title || 'Untitled design');

  // frame and title block
  sh.rect(8, 8, SHEET.width - 16, SHEET.height - 16, 'frame');
  const tb = { x: SHEET.width - 8 - 150, y: SHEET.height - 8 - 40, w: 150, h: 40 };
  sh.rect(tb.x, tb.y, tb.w, tb.h, 'frame');
  sh.line(tb.x, tb.y + 16, tb.x + tb.w, tb.y + 16, 'thin');
  sh.line(tb.x, tb.y + 27, tb.x + tb.w, tb.y + 27, 'thin');
  sh.line(tb.x + 90, tb.y + 16, tb.x + 90, tb.y + 27, 'thin');
  sh.line(tb.x + 118, tb.y + 16, tb.x + 118, tb.y + 27, 'thin');

  // layout
  const area = { x: 12, y: 12, w: 282, h: 233 };
  const margin = { left: 20, right: 8, top: 14, bottom: 14 };
  const gapX = 26;
  const gapY = 20;
  const fitW = (area.w - margin.left - margin.right - gapX) / (W + D);
  const fitH = (area.h - margin.top - margin.bottom - gapY) / (D + H);
  const fit = Math.min(fitW, fitH);
  const s = SCALES.find((v) => v <= fit + 1e-12) ?? SCALES[SCALES.length - 1];
  const used = {
    w: margin.left + s * (W + D) + gapX + margin.right,
    h: margin.top + s * (D + H) + gapY + margin.bottom,
  };
  const fx = area.x + margin.left + Math.max((area.w - used.w) / 2, 0);
  const topBottom = area.y + margin.top + s * D + Math.max((area.h - used.h) / 2, 0);
  const frontTop = topBottom + gapY;
  const fy = frontTop + s * H;
  const rx = fx + s * W + gapX;

  const mapTop = ([x, y]) => [fx + s * (x - lo[0]), topBottom - s * (y - lo[1])];
  const mapFront = ([x, z]) => [fx + s * (x - lo[0]), fy - s * (z - lo[2])];
  const mapRight = ([y, z]) => [rx + s * (y - lo[1]), fy - s * (z - lo[2])];
  const drawView = (view, map) => {
    for (const line of view?.hidden ?? []) sh.poly(line.map(map), false, 'hidden');
    for (const line of view?.visible ?? []) sh.poly(line.map(map), false, 'visible');
  };
  drawView(data.views?.top, mapTop);
  drawView(data.views?.front, mapFront);
  drawView(data.views?.right, mapRight);

  // holes: centre marks and tags in the view where their circle is seen
  const groups = groupFeatures(data.features ?? []);
  let tagCount = 0;
  const holeRows = [];
  groups.forEach((g, gi) => {
    const tag = `${g.kind === 'hole' ? 'H' : 'B'}${gi + 1}`;
    g.tag = tag;
    holeRows.push([
      tag,
      String(g.items.length),
      `Ø${fmtNum(g.diameter)}`,
      g.kind === 'hole' ? 'HOLE' : 'BOSS',
      g.kind === 'hole'
        ? g.through
          ? 'THRU'
          : `${fmtNum(g.length)} DEEP`
        : `L ${fmtNum(g.length)}`,
    ]);
    if (g.kind !== 'hole') return;
    for (const f of g.items) {
      if (tagCount >= 80) return;
      const c =
        g.axis === 'z'
          ? mapTop([f.at[0], f.at[1]])
          : g.axis === 'x'
            ? mapRight([f.at[1], f.at[2]])
            : mapFront([f.at[0], f.at[2]]);
      const r = (s * g.diameter) / 2;
      const arm = Math.min(r + 3, r * 1.6 + 1.5);
      sh.line(c[0] - arm, c[1], c[0] + arm, c[1], 'center');
      sh.line(c[0], c[1] - arm, c[0], c[1] + arm, 'center');
      if (r > 0.6) sh.text(c[0] + r * 0.72 + 0.8, c[1] - r * 0.72 - 0.8, tag, { size: 2.3 });
      tagCount++;
    }
  });

  // overall dimensions
  const topEdge = topBottom - s * D;
  sh.hdim(fx, fx + s * W, topEdge, topEdge - 9, fmtNum(W));
  sh.vdim(topEdge, topBottom, fx, fx - 9, fmtNum(D));
  sh.vdim(frontTop, fy, fx, fx - 9, fmtNum(H));
  sh.hdim(rx, rx + s * D, fy, fy + 9, fmtNum(D));
  const caption = (x, y, text) =>
    sh.text(x, y, text, { size: 2.8, anchor: 'middle', weight: 'bold' });
  caption(fx + (s * W) / 2, topBottom + 6, 'TOP');
  caption(fx + (s * W) / 2, fy + 6, 'FRONT');
  caption(rx + (s * D) / 2, fy + 15, 'RIGHT');

  // tables in the right column
  const col = {
    x: area.x + area.w + 6,
    y: area.y,
    w: SHEET.width - 8 - 6 - (area.x + area.w + 6),
  };
  const rowH = 4.6;
  let y = col.y + 3;
  const table = (heading, head, rows, widths, maxRows) => {
    sh.text(col.x, y, heading, { size: 3, weight: 'bold' });
    y += 2;
    sh.line(col.x, y, col.x + col.w, y, 'thin');
    const xs = widths.reduce(
      (acc, w, i) => (acc.push(i ? acc[i - 1] + widths[i - 1] : 0), acc),
      [],
    );
    y += 3.6;
    head.forEach((c, k) => sh.text(col.x + xs[k], y, c, { size: 2.1, weight: 'bold' }));
    y += 1.6;
    sh.line(col.x, y, col.x + col.w, y, 'thin');
    const shown = rows.slice(0, maxRows);
    shown.forEach((row) => {
      y += rowH;
      row.forEach((c, k) =>
        sh.text(col.x + xs[k], y, String(c).slice(0, Math.floor((widths[k] - 1) / 1.25)), {
          size: 2.3,
        }),
      );
    });
    y += 1.8;
    sh.line(col.x, y, col.x + col.w, y, 'thin');
    if (shown.length < rows.length) {
      y += 3.8;
      sh.text(col.x, y, `+ ${rows.length - shown.length} more`, { size: 2.3 });
    }
    y += 9;
  };
  const room = Math.floor((tb.y - 8 - col.y - 4) / rowH);
  const listed = (data.parts ?? []).filter((p) => !p.hidden);
  const featureRows = Math.min(
    holeRows.length,
    listed.length ? Math.max(Math.floor(room * 0.4), 3) : room - 5,
  );
  if (holeRows.length)
    table(
      'HOLES AND FEATURES',
      ['ID', 'QTY', 'DIA', 'TYPE', 'DEPTH'],
      holeRows,
      [10, 9, 17, 14, col.w - 50],
      featureRows,
    );
  const partRows = listed.map((p, i) => {
    const m = partMass(p, data.material);
    return [
      String(i + 1),
      p.name,
      String(p.qty ?? 1),
      materialOf(p, data.material).slice(0, 14) || '-',
      m === null ? '-' : fmtNum(m * (p.qty ?? 1)),
    ];
  });
  if (partRows.length) {
    const left = Math.floor((tb.y - 8 - y - 16) / rowH);
    table(
      'PARTS LIST',
      ['#', 'NAME', 'QTY', 'MATERIAL', 'KG*'],
      partRows,
      [7, col.w - 7 - 10 - 28 - 12, 10, 28, 12],
      Math.max(left, 2),
    );
    const masses = listed.map((p) => partMass(p, data.material));
    if (masses.every((m) => m !== null)) {
      const total = masses.reduce((a, m, i) => a + m * (listed[i].qty ?? 1), 0);
      sh.text(col.x, y - 4, `* ESTIMATED FROM NOMINAL DENSITY. TOTAL ${fmtNum(total)} KG`, {
        size: 2,
      });
    } else sh.text(col.x, y - 4, '* ESTIMATED FROM NOMINAL DENSITY WHERE KNOWN', { size: 2 });
  }

  // notes
  const notes = ['ALL DIMENSIONS IN MM UNLESS STATED.', ...wrapText(data.notes ?? '', 110, 4)];
  notes.slice(0, 5).forEach((line, i) => sh.text(14, tb.y + 6 + i * 4.8, line, { size: 2.6 }));

  // title block text
  sh.text(tb.x + 3, tb.y + 11, title.toUpperCase().slice(0, 36), { size: 5, weight: 'bold' });
  sh.text(
    tb.x + 3,
    tb.y + 23,
    `MATERIAL: ${(data.material || '-').toUpperCase().slice(0, 34)}`,
    { size: 2.6 },
  );
  sh.text(tb.x + 93, tb.y + 23, `SCALE ${scaleLabel(s)}`, { size: 2.6 });
  sh.text(tb.x + 121, tb.y + 23, 'SHEET 1/1', { size: 2.6 });
  sh.text(tb.x + 3, tb.y + 32, `OVERALL ${fmtNum(W)} × ${fmtNum(D)} × ${fmtNum(H)} MM`, {
    size: 2.6,
  });
  sh.text(tb.x + tb.w - 3, tb.y + 32, date, { size: 2.6, anchor: 'end' });
  sh.text(tb.x + 3, tb.y + 37, 'GENERATED BY CADBOOK AUTODRAW. CHECK BEFORE MANUFACTURE.', {
    size: 2,
  });

  return {
    width: SHEET.width,
    height: SHEET.height,
    scale: s,
    scaleLabel: scaleLabel(s),
    prims: sh.prims,
    featureRows: holeRows,
    size: [W, D, H],
    trimmed: ['front', 'top', 'right'].some((k) => data.views?.[k]?.trimmed),
  };
}

const esc = (v) =>
  String(v).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );
const n3 = (v) => Number(v.toFixed(3));

export function toSvg(drawing, { bg = '#ffffff', ink = '#000000', title = 'Drawing' } = {}) {
  const out = [];
  for (const p of drawing.prims) {
    const st = LINE_STYLES[p.style] ?? LINE_STYLES.thin;
    const dash = st.dash ? ` stroke-dasharray="${st.dash.join(' ')}"` : '';
    if (p.t === 'line')
      out.push(
        `<line x1="${n3(p.x1)}" y1="${n3(p.y1)}" x2="${n3(p.x2)}" y2="${n3(p.y2)}" stroke-width="${st.width}"${dash}/>`,
      );
    else if (p.t === 'poly') {
      const pts = p.pts.map(([x, y]) => `${n3(x)},${n3(y)}`).join(' ');
      out.push(
        `<${p.closed ? 'polygon' : 'polyline'} points="${pts}" fill="${p.fill ? ink : 'none'}" stroke-width="${st.width}" stroke-linejoin="round"${dash}/>`,
      );
    } else if (p.t === 'text') {
      const anchor = p.anchor === 'middle' ? 'middle' : p.anchor === 'end' ? 'end' : 'start';
      const rot = p.rot ? ` transform="rotate(${p.rot} ${n3(p.x)} ${n3(p.y)})"` : '';
      out.push(
        `<text x="${n3(p.x)}" y="${n3(p.y)}" font-size="${p.size}" text-anchor="${anchor}" font-weight="${p.weight}" stroke="none" fill="${ink}"${rot}>${esc(p.text)}</text>`,
      );
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${drawing.width} ${drawing.height}" width="${drawing.width}mm" height="${drawing.height}mm" role="img" aria-label="${esc(title)}" font-family="Helvetica, Arial, sans-serif">`,
    `<rect width="${drawing.width}" height="${drawing.height}" fill="${bg}"/>`,
    `<g stroke="${ink}" fill="none" stroke-linecap="butt">`,
    ...out,
    '</g>',
    '</svg>',
  ].join('\n');
}
