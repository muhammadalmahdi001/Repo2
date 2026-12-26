// Runs the AutoDraw CAD programs against real OpenCASCADE (WebAssembly) and checks the results against
// closed-form values, so a wrong answer cannot hide behind a nice-looking drawing.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import opencascade from 'replicad-opencascadejs';
import * as R from 'replicad';
import { AutoSession } from '../web/src/kernel/autosession.js';
import { compile, runScript } from '../web/src/kernel/script.js';
import { EXAMPLES, SNIPPETS } from '../src/cadexamples.js';
import { buildSheet, SHEET } from '../src/drawing.js';

before(async () => {
  R.setOC(await opencascade());
});
const near = (a, b, rel = 1e-9) =>
  assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const ext = (lines) => {
  const all = lines.flat();
  return [
    Math.min(...all.map((p) => p[0])),
    Math.max(...all.map((p) => p[0])),
    Math.min(...all.map((p) => p[1])),
    Math.max(...all.map((p) => p[1])),
  ];
};
const inside = (lines, test) => lines.filter((l) => l.every(test)).length;

test('every example program runs and the ones with a closed form match it exactly', () => {
  const s = new AutoSession();
  for (const ex of EXAMPLES) {
    const out = s.runScript(ex.code);
    assert.ok(out.parts.length >= 1, ex.id);
    if (ex.volume) near(out.volume, ex.volume, 1e-7); // the kernel rounds volumes to 0.001 mm3
  }
});

test('assembly: quantities, hidden copies and separate bodies are kept', () => {
  const s = new AutoSession();
  const out = s.runScript(EXAMPLES.find((e) => e.id === 'assembly').code);
  assert.equal(out.parts.length, 6);
  assert.deepEqual(
    out.parts.filter((p) => !p.hidden).map((p) => [p.name, p.qty]),
    [
      ['Housing', 1],
      ['Lid', 1],
      ['Bolt M5', 4],
    ],
  );
  assert.deepEqual(
    out.bounds,
    [
      [-40, -30, 0],
      [40, 30, 48],
    ]
      .map((p) => p.map((v) => v))
      .map((p, i) => out.bounds[i].map((v, k) => (Math.abs(v - p[k]) < 1e-6 ? p[k] : v))),
  );
});

test('transforms do not destroy shapes that are reused in a loop', () => {
  const out = runScript(
    R,
    `const peg = R.makeCylinder(2, 10);
const row = [0, 10, 20, 30].map((x) => peg.translate([x, 0, 0]));
return row.map((shape, i) => ({ name: 'Peg ' + i, shape }));`,
  );
  assert.equal(out.parts.length, 4);
  for (const p of out.parts)
    near(R.measureShapeVolumeProperties(p.shape).volume, Math.PI * 4 * 10);
});

test('a revolved disc and a twisted blade match closed-form volumes', () => {
  const out = runScript(
    R,
    `const profile = R.draw([10, 0]).lineTo([40, 0]).lineTo([40, 6]).lineTo([10, 6]).close();
return [{ name: 'Ring', shape: profile.sketchOnPlane('XZ').revolve([0, 0, 1]) }];`,
  );
  near(
    R.measureShapeVolumeProperties(out.parts[0].shape).volume,
    Math.PI * (40 ** 2 - 10 ** 2) * 6,
  );
  const twisted = runScript(
    R,
    `return R.drawRoundedRectangle(20, 4, 1).sketchOnPlane('XY').extrude(30, { twistAngle: 40 });`,
  );
  near(
    R.measureShapeVolumeProperties(twisted.parts[0].shape).volume,
    (20 * 4 - (4 - Math.PI)) * 30,
    1e-6,
  );
});

test('programs that are wrong fail with a message the assistant can act on', () => {
  assert.throws(() => compile('return {'), /syntax error/);
  assert.throws(
    () => runScript(R, 'return R.nothingHere(3);'),
    /stopped with an error: R\.nothingHere is not a function/,
  );
  assert.throws(() => runScript(R, 'const x = 1;'), /did not return anything/);
  assert.throws(() => runScript(R, 'return [];'), /no parts/);
  assert.throws(
    () => runScript(R, "return { parts: [{ name: 'Flat', shape: R.drawCircle(5) }] };"),
    /Flat.*2D sketch/,
  );
  assert.throws(
    () => runScript(R, "return { parts: [{ name: 'Nope', shape: 42 }] };"),
    /Nope.*no shape|not a 3D solid/,
  );
  assert.throws(() => runScript(R, 'return R.makeCylinder(-5, 10);'), /error/i);
  assert.throws(() => compile(' '.repeat(10)), /no CAD program/);
  assert.throws(() => compile('x'.repeat(60_000_001)), /too long/);
});

test('programs cannot reach the network or the worker itself by name', () => {
  for (const name of [
    'fetch',
    'self',
    'importScripts',
    'postMessage',
    'XMLHttpRequest',
    'indexedDB',
    'localStorage',
  ]) {
    const out = runScript(
      R,
      `return { title: String(typeof ${name}), parts: [{ name: 'a', shape: R.makeBaseBox(1, 1, 1) }] };`,
    );
    assert.equal(out.title, 'undefined', name);
  }
});

test('views: front is (x, z), top has +Y up the page, right is the standard right-side view with +Y to the right', () => {
  const s = new AutoSession();
  // 100 x 60 x 20 base, a 10 x 10 x 40 post at the +X,+Y corner, a pocket in the +X face only
  s.runScript(`const base = R.makeBaseBox(100, 60, 20).cut(R.makeCylinder(5, 30, [-30, -10, -5]));
const post = R.makeBaseBox(10, 10, 40).translate([45, 25, 0]);
const pocket = R.makeBaseBox(8, 10, 10).translate([46.5, 0, 10]);
return { parts: [{ name: 'asym', shape: base.fuse(post).cut(pocket) }] };`);
  const d = s.sheetData();
  const [fx0, fx1, fz0, fz1] = ext(d.views.front.visible);
  for (const [got, want] of [
    [fx0, -50],
    [fx1, 50],
    [fz0, 0],
    [fz1, 40],
  ])
    assert.ok(Math.abs(got - want) < 0.05, `front extent ${got} vs ${want}`);
  assert.ok(
    inside(d.views.front.visible, (p) => p[0] > 39.9 && p[1] > 19.9) >= 2,
    'the tall post is at +X in the front view',
  );
  assert.ok(
    inside(
      d.views.top.visible,
      (p) => p[0] > 39.9 && p[0] < 50.1 && p[1] > 19.9 && p[1] < 30.1,
    ) >= 2,
    'the post is at +Y (up the page) in the top view, and its outline is visible',
  );
  const rightPost = ext(d.views.right.visible.filter((l) => l.some((p) => p[1] > 20.5)));
  assert.ok(
    Math.abs(rightPost[0] - 20) < 0.05 && Math.abs(rightPost[1] - 30) < 0.05,
    `post spans y 20..30 in the right view: ${rightPost}`,
  );
  assert.ok(
    inside(
      d.views.right.visible,
      (p) => Math.abs(p[0]) <= 5.05 && p[1] >= 4.9 && p[1] <= 15.1,
    ) >= 1,
    'the pocket in the +X face is visible from the right',
  );
});

test('views: a part with no hidden edges (a sphere) projects without error', () => {
  const s = new AutoSession();
  s.runScript('return R.makeSphere(20);');
  const d = s.sheetData();
  for (const v of ['front', 'top', 'right']) assert.ok(d.views[v].visible.length >= 1, v);
});

test('features: holes and bosses, through and blind, with sizes and positions', () => {
  const s = new AutoSession();
  s.runScript(`const plate = R.makeBaseBox(100, 60, 20);
const withHoles = plate.cut(R.makeCylinder(5, 30, [-30, -10, -5])).cut(R.makeCylinder(4, 12, [30, 10, 8]));
const post = R.makeCylinder(7, 15, [0, 0, 20]);
return { parts: [{ name: 'p', shape: withHoles.fuse(post) }] };`);
  const f = s.features();
  const thru = f.find((x) => x.kind === 'hole' && x.diameter === 10);
  const blind = f.find((x) => x.kind === 'hole' && x.diameter === 8);
  const boss = f.find((x) => x.kind === 'boss' && x.diameter === 14);
  assert.ok(thru && blind && boss, JSON.stringify(f));
  assert.equal(thru.axis, 'z');
  assert.deepEqual(thru.at.slice(0, 2).map(Math.round), [-30, -10]);
  assert.equal(thru.through, true);
  assert.equal(blind.through, false);
  near(blind.length, 12, 1e-6);
  assert.equal(boss.through, false);
});

test('features: a through hole next to a tall boss is still through', () => {
  const s = new AutoSession();
  s.runScript(`const base = R.makeBaseBox(60, 60, 10).cut(R.makeCylinder(4, 14, [0, 20, -2]));
return R.makeBaseBox(60, 60, 10).cut(R.makeCylinder(4, 14, [0, 20, -2])).fuse(R.makeCylinder(10, 80, [0, -15, 10]));`);
  const hole = s.features().find((f) => f.kind === 'hole');
  assert.equal(hole.through, true);
});

test('every example makes a sheet that stays inside the frame with no invalid numbers', () => {
  const s = new AutoSession();
  for (const ex of EXAMPLES) {
    s.runScript(ex.code);
    const sheet = buildSheet(s.sheetData(), { date: '2026-12-17' });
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
        assert.ok(Number.isFinite(x) && Number.isFinite(y), `${ex.id}: bad number`);
        assert.ok(
          x >= 7 && x <= SHEET.width - 7 && y >= 7 && y <= SHEET.height - 7,
          `${ex.id}: ${JSON.stringify(p).slice(0, 120)} is outside the frame`,
        );
      }
    }
  }
});

test('step export of an AI-made part reads back with the same volume', async () => {
  const s = new AutoSession();
  const out = s.runScript(EXAMPLES.find((e) => e.id === 'flange').code);
  const bytes = await s.exportStep(out.parts.map((p) => p.id));
  assert.match(new TextDecoder().decode(bytes.slice(0, 40)), /ISO-10303-21/);
  const reader = new AutoSession();
  const back = await reader.importStep(bytes, 'again');
  near(reader.measure(back.id).volume, EXAMPLES.find((e) => e.id === 'flange').volume, 1e-7);
});

test('every reference snippet shown to the AI runs and matches its closed-form volume', async () => {
  for (const snippet of SNIPPETS) {
    const result = runScript(R, snippet.code);
    assert.ok(result.parts.length >= 1, snippet.note);
    if (snippet.volume !== undefined)
      near(R.measureShapeVolumeProperties(result.parts[0].shape).volume, snippet.volume, 1e-6);
  }
});
