import test from 'node:test';
import assert from 'node:assert/strict';
import { newSketch, addPoint, addLine, addCircle, addArc, addRectangle } from '../web/src/model/sketch.js';
import { availableConstraints, availableDimensions, hitTest, gridStep, zoomAt, fitView, arcPath, arcGeometry, dimensionAnchor } from '../web/src/sketcher/logic.js';
import { solveSketch } from '../web/src/model/solver2d.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const types = (list) => list.map((c) => c.type).sort();

test('constraint choices depend on what is selected', () => {
  const s = newSketch();
  const r = addRectangle(s, 0, 0, 10, 5);
  const [a, b] = r.points;
  assert.deepEqual(types(availableConstraints(s, [a, b])), ['coincident', 'horizontal', 'vertical']);
  assert.deepEqual(types(availableConstraints(s, [a])), ['fixed']);
  assert.deepEqual(types(availableConstraints(s, [r.lines[0]])), ['horizontal', 'vertical']);
  assert.deepEqual(types(availableConstraints(s, [r.lines[0], r.lines[1]])), ['equal', 'parallel', 'perpendicular']);
  assert.deepEqual(types(availableConstraints(s, [a, r.lines[2]])), ['midpoint', 'pointOnLine']);
  const c = addCircle(s, addPoint(s, 20, 20), 4);
  assert.deepEqual(types(availableConstraints(s, [r.lines[0], c])), ['tangent']);
  const c2 = addCircle(s, addPoint(s, 40, 20), 4);
  assert.deepEqual(types(availableConstraints(s, [c, c2])), ['equal', 'tangent']);
  assert.deepEqual(types(availableConstraints(s, [a, c])), ['pointOnCircle']);
  assert.deepEqual(types(availableConstraints(s, [r.points[0], r.points[2], r.lines[1]])), ['symmetric']);
  assert.deepEqual(availableConstraints(s, []), []);
});

test('fixed constraint captures the current position', () => {
  const s = newSketch();
  const p = addPoint(s, 3.5, -2);
  const [c] = availableConstraints(s, [p]);
  assert.deepEqual(c.spec, { type: 'fixed', p, x: 3.5, y: -2 });
});

test('dimension choices carry the measured value', () => {
  const s = newSketch();
  const r = addRectangle(s, 0, 0, 30, 40);
  const len = availableDimensions(s, [r.lines[0]]);
  assert.equal(len[0].type, 'length');
  near(len[0].value, 30);
  const two = availableDimensions(s, [r.points[0], r.points[2]]);
  assert.deepEqual(two.map((d) => d.type), ['distance', 'hdistance', 'vdistance']);
  near(two[0].value, 50);
  near(two[1].value, 30);
  near(two[2].value, 40);
  const circle = addCircle(s, addPoint(s, 5, 5), 7);
  const round = availableDimensions(s, [circle]);
  near(round[0].value, 7);
  near(round[1].value, 14);
  const angle = availableDimensions(s, [r.lines[0], r.lines[1]]);
  near(angle[0].value, 90);
  const pointLine = availableDimensions(s, [r.points[2], r.lines[0]]);
  near(pointLine[0].value, 40);
  assert.deepEqual(availableDimensions(s, [r.points[0], r.points[1], r.points[2]]), []);
});

test('a dimension built from the choices solves to that value', () => {
  const s = newSketch();
  const r = addRectangle(s, 0, 0, 30, 40);
  const [dim] = availableDimensions(s, [r.lines[0]]);
  s.constraints.push({ id: 'd1', ...dim.spec, value: 55 });
  s.constraints.push({ id: 'd2', type: 'fixed', p: r.points[0], x: 0, y: 0 });
  const out = solveSketch(s);
  assert.equal(out.ok, true);
  near(out.sketch.entities.find((e) => e.id === r.points[1]).x, 55, 1e-6);
});

test('hit testing prefers points over lines and finds circles and arcs', () => {
  const s = newSketch();
  const r = addRectangle(s, 0, 0, 100, 50);
  assert.equal(hitTest(s, [1, 1], 3), r.points[0]);
  assert.equal(hitTest(s, [50, 1], 3), r.lines[0]);
  assert.equal(hitTest(s, [50, 25], 3), null);
  const c = addCircle(s, addPoint(s, 200, 200), 20);
  assert.equal(hitTest(s, [220, 200], 3), c);
  assert.equal(hitTest(s, [200, 200], 1), s.entities.find((e) => e.type === 'point' && e.x === 200).id);
  const a = addArc(s, addPoint(s, 0, 100), addPoint(s, 10, 100), addPoint(s, 0, 110));
  assert.equal(hitTest(s, [7.07, 107.07], 2), a, 'on the arc');
  assert.equal(hitTest(s, [-7.07, 92.93], 2), null, 'on the circle but outside the arc sweep');
});

test('grid spacing is a round number and zoom keeps the cursor point fixed', () => {
  for (const scale of [0.5, 1, 3, 8, 40, 300]) {
    const step = gridStep(scale);
    const mant = step / 10 ** Math.floor(Math.log10(step));
    assert.ok([1, 2, 5, 10].some((m) => Math.abs(mant - m) < 1e-9), `${step}`);
    assert.ok(step * scale >= 20 && step * scale <= 110, `${step * scale}px`);
  }
  const view = { cx: 100, cy: 300, scale: 4 };
  const zoomed = zoomAt(view, 250, 120, 2);
  near((250 - zoomed.cx) / zoomed.scale, (250 - view.cx) / view.scale);
  near((zoomed.cy - 120) / zoomed.scale, (view.cy - 120) / view.scale);
  assert.equal(zoomAt(view, 0, 0, 1e9).scale, 5000);
});

test('fit view centres the geometry', () => {
  const s = newSketch();
  addRectangle(s, 10, 10, 110, 60);
  const v = fitView(s, 800, 600);
  near(v.cx + 60 * v.scale, 400, 1e-6);
  near(v.cy - 35 * v.scale, 300, 1e-6);
  assert.deepEqual(fitView(newSketch(), 800, 600), { cx: 400, cy: 300, scale: 8 });
});

test('arc geometry: sweep and path flags', () => {
  const s = newSketch();
  const a = addArc(s, addPoint(s, 0, 0), addPoint(s, 10, 0), addPoint(s, 0, 10));
  const g = arcGeometry(s, s.entities.find((e) => e.id === a));
  near(g.r, 10);
  near(g.sweep, Math.PI / 2);
  const toScreen = ([x, y]) => [x * 2, -y * 2];
  assert.match(arcPath(g, toScreen), /^M 20 0 A 20 20 0 0 0 0 -20$/);
  const big = addArc(s, addPoint(s, 0, 0), addPoint(s, 0, 10), addPoint(s, 10, 0));
  const bg = arcGeometry(s, s.entities.find((e) => e.id === big));
  near(bg.sweep, (3 * Math.PI) / 2);
  assert.match(arcPath(bg, toScreen), / 0 1 0 /);
});

test('dimension label anchors', () => {
  const s = newSketch();
  const r = addRectangle(s, 0, 0, 10, 4);
  assert.deepEqual(dimensionAnchor(s, { type: 'length', line: r.lines[0] }), [5, 0]);
  assert.deepEqual(dimensionAnchor(s, { type: 'distance', p: r.points[0], q: r.points[2] }), [5, 2]);
  const c = addCircle(s, addPoint(s, 0, 0), 10);
  const [x, y] = dimensionAnchor(s, { type: 'radius', circle: c });
  near(Math.hypot(x, y), 10, 1e-3);
  assert.equal(dimensionAnchor(s, { type: 'horizontal' }), null);
});
