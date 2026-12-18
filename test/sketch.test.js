import test from 'node:test';
import assert from 'node:assert/strict';
import { newSketch, addPoint, addLine, addCircle, addArc, addConstraint, addRectangle, removeEntities, standardFrame, faceFrame, toWorld, chains, loops, regions, pathOf } from '../web/src/model/sketch.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('rectangle loop has the right area and one region', () => {
  const s = newSketch();
  addRectangle(s, 0, 0, 40, 20);
  const l = loops(s);
  assert.equal(l.length, 1);
  near(l[0].area, 800);
  assert.equal(regions(l).length, 1);
  assert.equal(regions(l)[0].holes.length, 0);
});

test('nesting: a circle inside a rectangle becomes a hole, and an island inside the hole is a new region', () => {
  const s = newSketch();
  addRectangle(s, 0, 0, 100, 100);
  addCircle(s, addPoint(s, 50, 50), 30);
  addCircle(s, addPoint(s, 50, 50), 10);
  const r = regions(loops(s));
  assert.equal(r.length, 2);
  const outer = r.find((x) => x.outer.kind === 'path');
  assert.equal(outer.holes.length, 1);
  near(outer.holes[0].radius, 30);
  const island = r.find((x) => x.outer.kind === 'circle');
  near(island.outer.radius, 10);
});

test('side-by-side loops are separate regions', () => {
  const s = newSketch();
  addRectangle(s, 0, 0, 10, 10);
  addRectangle(s, 20, 0, 30, 10);
  assert.equal(regions(loops(s)).length, 2);
});

test('open profile is reported with its location', () => {
  const s = newSketch();
  const a = addPoint(s, 0, 0);
  const b = addPoint(s, 10, 0);
  const c = addPoint(s, 10, 10);
  addLine(s, a, b);
  addLine(s, b, c);
  assert.throws(() => loops(s), /not closed near \(0\.000, 0\.000\) and \(10\.000, 10\.000\)/);
  assert.throws(() => loops(newSketch()), /no closed profile/);
});

test('a corner shared by three lines is a branch error', () => {
  const s = newSketch();
  const o = addPoint(s, 0, 0);
  for (const [x, y] of [[5, 0], [0, 5], [-5, 0]]) addLine(s, o, addPoint(s, x, y));
  assert.throws(() => chains(s), /branches/);
});

test('construction geometry is ignored by profiles', () => {
  const s = newSketch();
  addRectangle(s, 0, 0, 10, 10);
  addLine(s, addPoint(s, 0, 0, true), addPoint(s, 10, 10, true), true);
  assert.equal(loops(s).length, 1);
});

test('lines and an arc close into a D shape; the arc is oriented correctly', () => {
  const s = newSketch();
  const a = addPoint(s, 0, -10);
  const b = addPoint(s, 0, 10);
  const c = addPoint(s, 0, 0);
  addLine(s, b, a); // flat side, listed against the arc direction on purpose
  addArc(s, c, a, b); // counter-clockwise from bottom to top: the right-hand bulge
  const l = loops(s);
  assert.equal(l.length, 1);
  near(l[0].area, (Math.PI * 100) / 2, 1.5); // half disc, area of the sampled polygon
  const xs = l[0].polygon.map((p) => p[0]);
  assert.ok(Math.max(...xs) > 9.9 && Math.min(...xs) > -1e-9);
});

test('path extraction for sweeps', () => {
  const s = newSketch();
  const a = addPoint(s, 0, 0);
  const b = addPoint(s, 0, 40);
  const c = addPoint(s, 40, 40);
  addLine(s, a, b);
  addLine(s, b, c);
  const p = pathOf(s);
  assert.equal(p.closed, false);
  assert.equal(p.segments.length, 2);
  assert.deepEqual(p.start, [0, 0]);
  assert.deepEqual(p.end, [40, 40]);
  const closed = newSketch();
  addRectangle(closed, 0, 0, 1, 1);
  assert.equal(pathOf(closed).closed, true);
  assert.throws(() => pathOf(newSketch()), /one connected chain/);
});

test('removing a point removes the lines and constraints that use it', () => {
  const s = newSketch();
  const r = addRectangle(s, 0, 0, 10, 10);
  const before = s.entities.length;
  removeEntities(s, [r.lines[0]]);
  assert.equal(s.entities.filter((e) => e.type === 'line').length, 3);
  assert.ok(s.entities.length < before);
  assert.ok(!s.constraints.some((c) => c.line === r.lines[0]));
  assert.ok(s.entities.some((e) => e.id === r.points[0]), 'a corner still used by another line survives');
  const t = newSketch();
  const p = addPoint(t, 0, 0);
  const q = addPoint(t, 1, 1);
  addLine(t, p, q);
  addConstraint(t, { type: 'fixed', p, x: 0, y: 0 });
  removeEntities(t, [p]);
  assert.equal(t.entities.filter((e) => e.type === 'line').length, 0);
  assert.equal(t.constraints.length, 0);
});

test('plane frames: standard planes and face planes', () => {
  const xy = standardFrame('XY', 5);
  assert.deepEqual(toWorld(xy, 2, 3), [2, 3, 5]);
  const xz = standardFrame('XZ');
  assert.deepEqual(xz.n, [0, -1, 0]);
  assert.deepEqual(toWorld(xz, 4, 7), [4, 0, 7]);
  const yz = standardFrame('YZ');
  assert.deepEqual(toWorld(yz, 4, 7), [0, 4, 7]);
  assert.throws(() => standardFrame('AB'), /Unknown plane/);
  const top = faceFrame([10, 20, 30], [0, 0, 1]);
  assert.deepEqual(top.origin, [0, 0, 30]);
  assert.deepEqual(toWorld(top, 1, 2), [1, 2, 30]);
  const side = faceFrame([50, 3, 3], [1, 0, 0]);
  assert.deepEqual(side.origin, [50, 0, 0]);
  assert.deepEqual(toWorld(side, 2, 5), [50, 2, 5]);
});
