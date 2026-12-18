import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSheet,
  densityFor,
  fmtNum,
  groupFeatures,
  materialOf,
  partMass,
  scaleLabel,
  toSvg,
  SHEET,
} from '../src/drawing.js';

const box = (w, d, h) => ({
  visible: [
    [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
      [0, 0],
    ],
  ],
  hidden: [],
  trimmed: false,
});
const data = (w, d, h, extra = {}) => ({
  title: 'Test <part> & "co"',
  material: 'Aluminium 6061',
  notes: 'Break edges.',
  bounds: [
    [0, 0, 0],
    [w, d, h],
  ],
  parts: [
    {
      name: 'Body',
      qty: 1,
      material: '',
      volume: w * d * h,
      bounds: [
        [0, 0, 0],
        [w, d, h],
      ],
    },
  ],
  views: {
    front: box(w, d, h),
    top: {
      visible: [
        [
          [0, 0],
          [w, 0],
          [w, d],
          [0, d],
          [0, 0],
        ],
      ],
      hidden: [],
    },
    right: box(d, w, h),
  },
  features: [],
  ...extra,
});

test('numbers and scales read like drawings', () => {
  assert.equal(fmtNum(120), '120');
  assert.equal(fmtNum(12.3456), '12.35');
  assert.equal(fmtNum(0.12349), '0.123');
  assert.equal(scaleLabel(2), '2:1');
  assert.equal(scaleLabel(1), '1:1');
  assert.equal(scaleLabel(0.04), '1:25');
});

test('a standard scale is chosen that fits, from microscopic to huge parts', () => {
  for (const size of [0.5, 5, 50, 120, 800, 2500, 40000]) {
    const sheet = buildSheet(data(size, size / 2, size / 4));
    const [, ,] = sheet.size;
    assert.ok(
      [
        10, 5, 4, 2, 1, 0.5, 0.4, 0.25, 0.2, 0.1, 0.05, 0.04, 0.025, 0.02, 0.01, 0.005, 0.004,
        0.0025, 0.002, 0.001, 0.0005, 0.0004, 0.00025, 0.0002, 0.0001,
      ].includes(sheet.scale),
      `${size}: ${sheet.scale}`,
    );
    for (const p of sheet.prims) {
      const pts =
        p.t === 'line'
          ? [
              [p.x1, p.y1],
              [p.x2, p.y2],
            ]
          : p.t === 'poly'
            ? p.pts
            : [[p.x, p.y]];
      for (const [x, y] of pts) {
        assert.ok(Number.isFinite(x) && Number.isFinite(y), `${size}: bad number`);
        assert.ok(
          x >= 0 && x <= SHEET.width && y >= 0 && y <= SHEET.height,
          `${size}: ${JSON.stringify(p).slice(0, 100)} is off the sheet`,
        );
      }
    }
  }
});

test('overall dimensions, view names and the title block are on the sheet', () => {
  const sheet = buildSheet(data(120, 80, 10), { date: '2026-12-17' });
  const texts = sheet.prims.filter((p) => p.t === 'text').map((p) => p.text);
  for (const wanted of [
    '120',
    '80',
    '10',
    'TOP',
    'FRONT',
    'RIGHT',
    '2026-12-17',
    'SCALE 1:1',
    'OVERALL 120 × 80 × 10 MM',
  ])
    assert.ok(texts.includes(wanted), `missing ${wanted}`);
  assert.ok(texts.some((t) => t.startsWith('MATERIAL: ALUMINIUM')));
});

test('hidden lines are dashed and drawn before visible lines', () => {
  const d = data(100, 50, 20);
  d.views.front.hidden = [
    [
      [10, 5],
      [10, 15],
    ],
  ];
  const sheet = buildSheet(d);
  const hidden = sheet.prims.findIndex((p) => p.style === 'hidden');
  const lastVisible = sheet.prims.map((p) => p.style).lastIndexOf('visible');
  assert.ok(hidden >= 0 && hidden < lastVisible);
});

test('identical holes are grouped and tagged, blind holes show their depth', () => {
  const f = (x, extra = {}) => ({
    kind: 'hole',
    axis: 'z',
    diameter: 8,
    at: [x, 10, 5],
    length: 10,
    through: true,
    ...extra,
  });
  const groups = groupFeatures([
    f(10),
    f(20),
    f(30),
    f(40),
    f(50, { diameter: 12, through: false, length: 6 }),
    { kind: 'boss', axis: 'z', diameter: 30, at: [0, 0, 0], length: 20, through: false },
  ]);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].kind, 'hole');
  assert.equal(groups.find((g) => g.diameter === 8).items.length, 4);
  const boss = {
    kind: 'boss',
    axis: 'z',
    diameter: 30,
    at: [0, 0, 0],
    length: 20,
    through: false,
  };
  const sheet = buildSheet(
    data(100, 50, 20, {
      features: [
        f(10),
        f(20),
        f(30),
        f(40),
        f(50, { diameter: 12, through: false, length: 6 }),
        boss,
      ],
    }),
  );
  assert.deepEqual(
    sheet.featureRows.map((r) => r.join(' ')),
    ['H1 1 Ø12 HOLE 6 DEEP', 'H2 4 Ø8 HOLE THRU', 'B3 1 Ø30 BOSS L 20'],
  );
  const tags = sheet.prims.filter((p) => p.t === 'text' && /^H[12]$/.test(p.text));
  assert.equal(tags.length, 7); // 5 beside the holes in the views and 2 table ids
});

test('mass is estimated only where the material is known, and never from a mixed material', () => {
  assert.equal(densityFor('Aluminium 6061'), 2.7);
  assert.equal(densityFor('Stainless steel 316'), 8.0);
  assert.equal(densityFor('Inconel 718'), 8.2);
  assert.equal(densityFor('unobtainium'), null);
  assert.equal(materialOf({ material: '' }, 'Ti-6Al-4V / Inconel 718'), '');
  assert.equal(materialOf({ material: '' }, 'Steel S275'), 'Steel S275');
  assert.equal(materialOf({ material: 'Brass' }, 'Steel'), 'Brass');
  near(partMass({ volume: 1e6, material: 'Aluminium' }), 2.7);
  assert.equal(partMass({ volume: 1e6, material: '' }, ''), null);
});
function near(a, b) {
  assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
}

test('hidden parts are not listed, and quantities multiply the mass', () => {
  const d = data(50, 50, 50);
  d.parts = [
    { name: 'Bolt', qty: 4, material: 'Steel', volume: 1000, hidden: false },
    { name: 'Bolt copy', qty: 1, material: 'Steel', volume: 1000, hidden: true },
  ];
  const texts = buildSheet(d)
    .prims.filter((p) => p.t === 'text')
    .map((p) => p.text);
  assert.ok(texts.includes('Bolt'));
  assert.ok(!texts.includes('Bolt copy'));
  assert.ok(
    texts.some((t) => /TOTAL 0\.03\d* KG|TOTAL 0\.0314 KG/.test(t)),
    texts.filter((t) => /TOTAL/.test(t)).join('|'),
  );
});

test('SVG output escapes text and is self-contained', () => {
  const sheet = buildSheet(data(100, 50, 20));
  const svg = toSvg(sheet, { title: 'A <b> "c"' });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 420 297"/);
  assert.ok(svg.endsWith('</svg>'));
  assert.ok(!svg.includes('<part>') && !svg.includes('<b>'));
  assert.ok(svg.includes('TEST &lt;PART&gt; &amp; &quot;CO&quot;'));
  assert.ok(!svg.includes('NaN'));
});

test('a long note is wrapped and limited', () => {
  const sheet = buildSheet(data(100, 50, 20, { notes: 'word '.repeat(400) }));
  const notes = sheet.prims.filter((p) => p.t === 'text' && p.size === 2.6 && p.x === 14);
  assert.ok(notes.length <= 5);
});
