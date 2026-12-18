import test from 'node:test';
import assert from 'node:assert/strict';
import { solveSketch, rank } from '../web/src/model/solver2d.js';
import { newSketch, addPoint, addLine, addCircle, addArc, addConstraint, addRectangle } from '../web/src/model/sketch.js';

const P = (s, id) => s.entities.find((e) => e.id === id);
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('rank of a simple matrix', () => {
  assert.equal(rank(Float64Array.from([1, 0, 0, 1]), 2, 2), 2);
  assert.equal(rank(Float64Array.from([1, 2, 2, 4]), 2, 2), 1);
  assert.equal(rank(new Float64Array(6), 2, 3), 0);
});

test('dimensioned rectangle is fully constrained and exact', () => {
  const s = newSketch();
  const r = addRectangle(s, 1, 2, 30, 18); // rough start
  addConstraint(s, { type: 'fixed', p: r.points[0], x: 0, y: 0 });
  addConstraint(s, { type: 'length', line: r.lines[0], value: 40 });
  addConstraint(s, { type: 'length', line: r.lines[1], value: 20 });
  const out = solveSketch(s);
  assert.equal(out.ok, true);
  assert.equal(out.state, 'fully-constrained');
  assert.equal(out.dof, 0);
  near(P(out.sketch, r.points[2]).x, 40);
  near(P(out.sketch, r.points[2]).y, 20);
});

test('rectangle without dimensions keeps its width, height and position free', () => {
  const s = newSketch();
  addRectangle(s, 0, 0, 10, 5);
  const out = solveSketch(s);
  assert.equal(out.state, 'under-constrained');
  assert.equal(out.dof, 4); // x, y, width, height
});

test('3-4-5 triangle from three lengths closes with a right angle', () => {
  const s = newSketch();
  const a = addPoint(s, 0, 0);
  const b = addPoint(s, 2.5, 0.2);
  const c = addPoint(s, 2.5, 3);
  const ab = addLine(s, a, b);
  const bc = addLine(s, b, c);
  const ca = addLine(s, c, a);
  addConstraint(s, { type: 'fixed', p: a, x: 0, y: 0 });
  addConstraint(s, { type: 'horizontal', line: ab });
  addConstraint(s, { type: 'length', line: ab, value: 3 });
  addConstraint(s, { type: 'length', line: bc, value: 4 });
  addConstraint(s, { type: 'length', line: ca, value: 5 });
  const out = solveSketch(s);
  assert.equal(out.state, 'fully-constrained');
  const B = P(out.sketch, b);
  const C = P(out.sketch, c);
  near(B.x, 3);
  near(B.y, 0);
  near(C.x, 3);
  near(Math.abs(C.y), 4);
});

test('circle tangent to both axes with a radius lands at (5,5)', () => {
  const s = newSketch();
  const o = addPoint(s, 0, 0);
  const px = addPoint(s, 50, 0);
  const py = addPoint(s, 0, 50);
  const lx = addLine(s, o, px);
  const ly = addLine(s, o, py);
  const centre = addPoint(s, 3, 2);
  const circle = addCircle(s, centre, 4);
  for (const [p, x, y] of [[o, 0, 0], [px, 50, 0], [py, 0, 50]]) addConstraint(s, { type: 'fixed', p, x, y });
  addConstraint(s, { type: 'tangent', a: lx, b: circle });
  addConstraint(s, { type: 'tangent', a: ly, b: circle });
  addConstraint(s, { type: 'radius', circle, value: 5 });
  const out = solveSketch(s);
  assert.equal(out.state, 'fully-constrained');
  near(P(out.sketch, centre).x, 5);
  near(P(out.sketch, centre).y, 5);
  near(P(out.sketch, circle).r, 5);
});

test('externally tangent circles keep the sum of their radii between centres', () => {
  const s = newSketch();
  const c1 = addPoint(s, 0, 0);
  const c2 = addPoint(s, 14, 0);
  const a = addCircle(s, c1, 6);
  const b = addCircle(s, c2, 5);
  addConstraint(s, { type: 'fixed', p: c1, x: 0, y: 0 });
  addConstraint(s, { type: 'horizontal', p: c1, q: c2 });
  addConstraint(s, { type: 'radius', circle: a, value: 6 });
  addConstraint(s, { type: 'radius', circle: b, value: 5 });
  addConstraint(s, { type: 'tangent', a, b });
  const out = solveSketch(s);
  assert.equal(out.state, 'fully-constrained');
  near(P(out.sketch, c2).x, 11);
});

test('angle constraint puts the end point where trigonometry says', () => {
  const s = newSketch();
  const o = addPoint(s, 0, 0);
  const e1 = addPoint(s, 10, 0);
  const e2 = addPoint(s, 6, 6);
  const base = addLine(s, o, e1);
  const arm = addLine(s, o, e2);
  addConstraint(s, { type: 'fixed', p: o, x: 0, y: 0 });
  addConstraint(s, { type: 'fixed', p: e1, x: 10, y: 0 });
  addConstraint(s, { type: 'angle', a: base, b: arm, value: 30 });
  addConstraint(s, { type: 'length', line: arm, value: 10 });
  const out = solveSketch(s);
  assert.equal(out.state, 'fully-constrained');
  near(P(out.sketch, e2).x, 10 * Math.cos(Math.PI / 6));
  near(P(out.sketch, e2).y, 5);
});

test('parallel, perpendicular, equal, midpoint and symmetric constraints', () => {
  const s = newSketch();
  const a = addPoint(s, 0, 0);
  const b = addPoint(s, 10, 1);
  const c = addPoint(s, 1, 5);
  const d = addPoint(s, 12, 7);
  const l1 = addLine(s, a, b);
  const l2 = addLine(s, c, d);
  addConstraint(s, { type: 'fixed', p: a, x: 0, y: 0 });
  addConstraint(s, { type: 'horizontal', line: l1 });
  addConstraint(s, { type: 'length', line: l1, value: 10 });
  addConstraint(s, { type: 'parallel', a: l1, b: l2 });
  addConstraint(s, { type: 'equal', a: l1, b: l2 });
  let out = solveSketch(s);
  near(P(out.sketch, d).y - P(out.sketch, c).y, 0);
  near(Math.abs(P(out.sketch, d).x - P(out.sketch, c).x), 10);

  const t = newSketch();
  const p = addPoint(t, 0, 0);
  const q = addPoint(t, 8, 2);
  const axis = addLine(t, addPoint(t, 0, -10), addPoint(t, 0, 10));
  addConstraint(t, { type: 'fixed', p: t.entities[2].id, x: 0, y: -10 });
  addConstraint(t, { type: 'fixed', p: t.entities[3].id, x: 0, y: 10 });
  addConstraint(t, { type: 'fixed', p, x: -4, y: 3 });
  addConstraint(t, { type: 'symmetric', p, q, line: axis });
  out = solveSketch(t);
  near(P(out.sketch, q).x, 4);
  near(P(out.sketch, q).y, 3);

  const u = newSketch();
  const m = addPoint(u, 1, 1);
  const e1 = addPoint(u, 0, 0);
  const e2 = addPoint(u, 10, 6);
  const line = addLine(u, e1, e2);
  addConstraint(u, { type: 'fixed', p: e1, x: 0, y: 0 });
  addConstraint(u, { type: 'fixed', p: e2, x: 10, y: 6 });
  addConstraint(u, { type: 'midpoint', p: m, line });
  out = solveSketch(u);
  near(P(out.sketch, m).x, 5);
  near(P(out.sketch, m).y, 3);
});

test('perpendicular lines and point-to-line distance', () => {
  const s = newSketch();
  const o = addPoint(s, 0, 0);
  const x = addPoint(s, 10, 0);
  const y = addPoint(s, 1, 8);
  const l1 = addLine(s, o, x);
  const l2 = addLine(s, o, y);
  addConstraint(s, { type: 'fixed', p: o, x: 0, y: 0 });
  addConstraint(s, { type: 'fixed', p: x, x: 10, y: 0 });
  addConstraint(s, { type: 'perpendicular', a: l1, b: l2 });
  addConstraint(s, { type: 'length', line: l2, value: 7 });
  const out = solveSketch(s);
  near(Math.abs(P(out.sketch, y).y), 7);
  near(P(out.sketch, y).x, 0);

  const t = newSketch();
  const a = addPoint(t, 0, 0);
  const b = addPoint(t, 10, 0);
  const p = addPoint(t, 3, 2);
  const line = addLine(t, a, b);
  addConstraint(t, { type: 'fixed', p: a, x: 0, y: 0 });
  addConstraint(t, { type: 'fixed', p: b, x: 10, y: 0 });
  addConstraint(t, { type: 'distance', p, line, value: 4 });
  addConstraint(t, { type: 'vdistance', p: a, q: p, value: 4 });
  assert.equal(solveSketch(t).dof, 1); // slides along the parallel line
});

test('arc: end points stay on one circle and radius can be dimensioned', () => {
  const s = newSketch();
  const c = addPoint(s, 0, 0);
  const a = addPoint(s, 9, 1);
  const b = addPoint(s, 0, 11);
  const arc = addArc(s, c, a, b);
  addConstraint(s, { type: 'fixed', p: c, x: 0, y: 0 });
  addConstraint(s, { type: 'radius', circle: arc, value: 10 });
  addConstraint(s, { type: 'horizontal', p: c, q: a });
  addConstraint(s, { type: 'vertical', p: c, q: b });
  const out = solveSketch(s);
  assert.equal(out.state, 'fully-constrained');
  near(P(out.sketch, a).x, 10);
  near(P(out.sketch, b).y, 10);
});

test('conflicting constraints are reported with the culprits', () => {
  const s = newSketch();
  const a = addPoint(s, 0, 0);
  const b = addPoint(s, 6, 1);
  const l = addLine(s, a, b);
  addConstraint(s, { type: 'fixed', p: a, x: 0, y: 0 });
  addConstraint(s, { type: 'horizontal', line: l });
  addConstraint(s, { type: 'vertical', line: l });
  addConstraint(s, { type: 'length', line: l, value: 10 });
  const out = solveSketch(s);
  assert.equal(out.ok, false);
  assert.equal(out.state, 'conflict');
  assert.ok(out.conflicts.length > 0);
});

test('redundant constraints are counted but still solve', () => {
  const s = newSketch();
  const r = addRectangle(s, 0, 0, 10, 5);
  addConstraint(s, { type: 'parallel', a: r.lines[0], b: r.lines[2] }); // already implied by H and H
  const out = solveSketch(s);
  assert.equal(out.ok, true);
  assert.equal(out.redundant, 1);
});

test('invalid constraint input is rejected with a clear message', () => {
  const s = newSketch();
  const a = addPoint(s, 0, 0);
  const b = addPoint(s, 1, 0);
  const l = addLine(s, a, b);
  addConstraint(s, { type: 'length', line: l, value: -3 });
  assert.throws(() => solveSketch(s), /positive/);
  const t = newSketch();
  addConstraint(t, { type: 'coincident', p: 'nope', q: 'nada' });
  assert.throws(() => solveSketch(t), /unknown entity/);
  const u = newSketch();
  addConstraint(u, { type: 'bogus' });
  assert.throws(() => solveSketch(u), /unknown type/);
});

test('dragging: a fixed drag point is honoured while the rest follows', () => {
  const s = newSketch();
  const r = addRectangle(s, 0, 0, 10, 5);
  const out = solveSketch(s, { fixPoints: { [r.points[2]]: [14, 9], [r.points[0]]: [0, 0] } });
  assert.equal(out.ok, true);
  near(P(out.sketch, r.points[1]).x, 14);
  near(P(out.sketch, r.points[3]).y, 9);
});

test('a 60-point polyline drawn near its dimensions solves quickly', () => {
  const s = newSketch();
  const ids = Array.from({ length: 60 }, (_, i) => addPoint(s, i * 2.2 + 0.1 * (i % 2), 0.15 * (i % 3)));
  addConstraint(s, { type: 'fixed', p: ids[0], x: 0, y: 0 });
  for (let i = 0; i < 59; i++) {
    const l = addLine(s, ids[i], ids[i + 1]);
    addConstraint(s, { type: 'length', line: l, value: 2 });
  }
  const t0 = Date.now();
  const out = solveSketch(s);
  assert.equal(out.ok, true);
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
  for (let i = 0; i < 59; i++) {
    const a = P(out.sketch, ids[i]);
    const b = P(out.sketch, ids[i + 1]);
    near(Math.hypot(b.x - a.x, b.y - a.y), 2, 1e-6);
  }
});

test('editing a dimension of a solved sketch re-solves in a few steps', () => {
  const s = newSketch();
  const r = addRectangle(s, 0, 0, 40, 20);
  addConstraint(s, { type: 'fixed', p: r.points[0], x: 0, y: 0 });
  addConstraint(s, { type: 'length', line: r.lines[0], value: 40 });
  const h = addConstraint(s, { type: 'length', line: r.lines[1], value: 20 });
  let out = solveSketch(s);
  assert.equal(out.dof, 0);
  const edited = JSON.parse(JSON.stringify(out.sketch));
  edited.constraints.find((c) => c.id === h).value = 35;
  out = solveSketch(edited);
  assert.equal(out.state, 'fully-constrained');
  assert.ok(out.iterations < 15, `${out.iterations} iterations`);
  near(P(out.sketch, r.points[2]).y, 35);
  near(P(out.sketch, r.points[2]).x, 40);
});

test('a chain drawn at twice its dimensions still converges', () => {
  const s = newSketch();
  const ids = Array.from({ length: 30 }, (_, i) => addPoint(s, i * 3 + (i % 2), (i % 3) * 0.5));
  addConstraint(s, { type: 'fixed', p: ids[0], x: 0, y: 0 });
  for (let i = 0; i < 29; i++) addConstraint(s, { type: 'length', line: addLine(s, ids[i], ids[i + 1]), value: 2 });
  assert.equal(solveSketch(s).ok, true);
});
