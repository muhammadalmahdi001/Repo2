import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import opencascade from 'replicad-opencascadejs';
import * as R from 'replicad';
import { initKernel } from '../web/src/kernel/kernel.js';
import { evaluateModel } from '../web/src/model/evaluate.js';
import { newFeature } from '../web/src/model/features.js';
import { newSketch, addPoint, addLine, addCircle, addArc, addRectangle, addConstraint } from '../web/src/model/sketch.js';

before(async () => {
  await initKernel(opencascade);
});

const vol = (shape) => R.measureShapeVolumeProperties(shape).volume;
const near = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const mk = (type, id, params = {}) => newFeature(type, id, id, params);
const build = (features, options) => evaluateModel({ features }, options);
const ok = (out) => {
  const bad = out.status.find((s) => s.state === 'error');
  assert.ok(!bad, bad && `${bad.id}: ${bad.error}`);
  return out;
};

const rectSketch = (x1, y1, x2, y2) => {
  const s = newSketch();
  addRectangle(s, x1, y1, x2, y2);
  return s;
};
const circleSketch = (cx, cy, r) => {
  const s = newSketch();
  addCircle(s, addPoint(s, cx, cy), r);
  return s;
};
const topFace = (z, x = 0, y = 0) => ({ face: { point: [x, y, z], normal: [0, 0, 1] } });

test('extrude a rectangle: exact volume and mode handling', () => {
  const out = ok(build([mk('sketch', 's', { sketch: rectSketch(0, 0, 40, 20) }), mk('extrude', 'e', { sketch: 's', distance: 10, mode: 'new' })]));
  assert.equal(out.bodies.length, 1);
  near(vol(out.bodies[0].shape), 8000);
  const symmetric = ok(build([mk('sketch', 's', { sketch: rectSketch(0, 0, 40, 20) }), mk('extrude', 'e', { sketch: 's', distance: 10, symmetric: true })]));
  assert.deepEqual(symmetric.bodies[0].shape.boundingBox.bounds.map((p) => p[2]), [-5, 5]);
  const reverse = ok(build([mk('sketch', 's', { sketch: rectSketch(0, 0, 40, 20) }), mk('extrude', 'e', { sketch: 's', distance: 10, reverse: true })]));
  assert.deepEqual(reverse.bodies[0].shape.boundingBox.bounds.map((p) => p[2]), [-10, 0]);
});

test('extrude a profile with a hole (nested circle) gives the exact ring volume', () => {
  const s = rectSketch(0, 0, 100, 100);
  addCircle(s, addPoint(s, 50, 50), 10);
  const out = ok(build([mk('sketch', 's', { sketch: s }), mk('extrude', 'e', { sketch: 's', distance: 5 })]));
  near(vol(out.bodies[0].shape), (10000 - Math.PI * 100) * 5);
});

test('an arc profile (D shape) extrudes to the exact half-disc volume', () => {
  const s = newSketch();
  const a = addPoint(s, 0, -10);
  const b = addPoint(s, 0, 10);
  const c = addPoint(s, 0, 0);
  addLine(s, b, a);
  addArc(s, c, a, b);
  const out = ok(build([mk('sketch', 's', { sketch: s }), mk('extrude', 'e', { sketch: 's', distance: 4 })]));
  near(vol(out.bodies[0].shape), (Math.PI * 100 * 4) / 2, 1e-9);
});

test('sketch on a face and cut through all: block minus cylinder', () => {
  const out = ok(
    build([
      mk('primitive', 'base', { kind: 'box', length: 100, width: 100, height: 20 }),
      mk('sketch', 's', { sketch: circleSketch(10, 5, 8), plane: topFace(20) }),
      mk('extrude', 'cut', { sketch: 's', mode: 'cut', through: true }),
    ])
  );
  near(vol(out.bodies[0].shape), 200000 - Math.PI * 64 * 20);
});

test('extrude cut to a depth, then join: volumes add up exactly', () => {
  const out = ok(
    build([
      mk('primitive', 'base', { kind: 'box', length: 60, width: 60, height: 20 }),
      mk('sketch', 's', { sketch: rectSketch(-10, -10, 10, 10), plane: topFace(20) }),
      mk('extrude', 'pocket', { sketch: 's', distance: 5, reverse: true, mode: 'cut' }),
      mk('extrude', 'boss', { sketch: 's', distance: 8, mode: 'join' }),
    ])
  );
  near(vol(out.bodies[0].shape), 72000 - 400 * 5 + 400 * 8);
});

test('revolve matches Pappus: area times the path of its centroid', () => {
  const s = rectSketch(10, 0, 20, 10);
  const full = ok(build([mk('sketch', 's', { sketch: s }), mk('revolve', 'r', { sketch: 's', axis: 'Y', mode: 'new' })]));
  near(vol(full.bodies[0].shape), Math.PI * (400 - 100) * 10);
  const half = ok(build([mk('sketch', 's', { sketch: s }), mk('revolve', 'r', { sketch: 's', axis: 'Y', angle: 180, mode: 'new' })]));
  near(vol(half.bodies[0].shape), (Math.PI * 300 * 10) / 2);
  const t = newSketch();
  addRectangle(t, 10, 0, 20, 10);
  const axisLine = addLine(t, addPoint(t, 0, -5, true), addPoint(t, 0, 15, true), true);
  const custom = ok(build([mk('sketch', 's', { sketch: t }), mk('revolve', 'r', { sketch: 's', axis: { line: axisLine }, mode: 'new' })]));
  near(vol(custom.bodies[0].shape), Math.PI * 300 * 10);
});

test('sweep: straight pipe and a 90 degree bend follow the closed-form volumes', () => {
  const profile = circleSketch(0, 0, 3);
  const straight = newSketch();
  addLine(straight, addPoint(straight, 0, 0), addPoint(straight, 0, 50));
  const out = ok(build([mk('sketch', 'prof', { sketch: profile }), mk('sketch', 'path', { sketch: straight, plane: 'XZ' }), mk('sweep', 'sw', { profile: 'prof', path: 'path', mode: 'new' })]));
  near(vol(out.bodies[0].shape), Math.PI * 9 * 50, 1e-9);

  // Quarter circle of radius 30 about (30, 0), starting at the origin and heading down (-z).
  const bend = newSketch();
  const a = addPoint(bend, 0, 0);
  const b = addPoint(bend, 30, -30);
  const c = addPoint(bend, 30, 0);
  addArc(bend, c, a, b);
  const swept = ok(build([mk('sketch', 'prof', { sketch: profile }), mk('sketch', 'path', { sketch: bend, plane: 'XZ' }), mk('sweep', 'sw', { profile: 'prof', path: 'path', mode: 'new' })]));
  near(vol(swept.bodies[0].shape), Math.PI * 9 * ((Math.PI / 2) * 30), 1e-9); // Pappus: area times centroid path length

  const elbow = newSketch();
  const p0 = addPoint(elbow, 0, 0);
  const p1 = addPoint(elbow, 0, 40);
  const p2 = addPoint(elbow, 40, 40);
  addLine(elbow, p0, p1);
  addLine(elbow, p1, p2);
  const bent = ok(build([mk('sketch', 'prof', { sketch: profile }), mk('sketch', 'path', { sketch: elbow, plane: 'XZ' }), mk('sweep', 'sw', { profile: 'prof', path: 'path', mode: 'new' })]));
  near(vol(bent.bodies[0].shape), Math.PI * 9 * 80, 1e-6);
});

test('loft between a square and a smaller square is the frustum volume', () => {
  const out = ok(
    build([
      mk('sketch', 'a', { sketch: rectSketch(-10, -10, 10, 10) }),
      mk('sketch', 'b', { sketch: rectSketch(-5, -5, 5, 5), offset: 30 }),
      mk('loft', 'l', { sketches: ['a', 'b'], ruled: true, mode: 'new' }),
    ])
  );
  near(vol(out.bodies[0].shape), (30 / 3) * (400 + 100 + 200), 1e-9);
  const three = ok(build([mk('sketch', 'a', { sketch: rectSketch(-10, -10, 10, 10) }), mk('sketch', 'b', { sketch: circleSketch(0, 0, 8), offset: 20 }), mk('sketch', 'c', { sketch: circleSketch(0, 0, 4), offset: 40 }), mk('loft', 'l', { sketches: ['a', 'b', 'c'], mode: 'new' })]));
  assert.ok(vol(three.bodies[0].shape) > 0);
});

test('holes: simple, counterbore and countersink match their analytic volumes', () => {
  const base = mk('primitive', 'base', { kind: 'box', length: 40, width: 40, height: 20 });
  const simple = ok(build([base, mk('hole', 'h', { face: topFace(20).face, diameter: 10, through: true })]));
  near(vol(simple.bodies[0].shape), 32000 - Math.PI * 25 * 20);
  const blind = ok(build([base, mk('hole', 'h', { face: topFace(20).face, diameter: 10, through: false, depth: 8 })]));
  near(vol(blind.bodies[0].shape), 32000 - Math.PI * 25 * 8);
  const bore = ok(build([base, mk('hole', 'h', { face: topFace(20).face, diameter: 6, through: true, style: 'counterbore', boreDiameter: 10, boreDepth: 4 })]));
  near(vol(bore.bodies[0].shape), 32000 - Math.PI * 9 * 20 - Math.PI * (25 - 9) * 4);
  const sink = ok(build([base, mk('hole', 'h', { face: topFace(20).face, diameter: 6, through: true, style: 'countersink', sinkDiameter: 12, sinkAngle: 90 })]));
  const frustum = (Math.PI / 3) * 3 * (36 + 18 + 9);
  near(vol(sink.bodies[0].shape), 32000 - frustum - Math.PI * 9 * 17, 1e-9);
  const offCentre = ok(build([base, mk('hole', 'h', { face: topFace(20).face, diameter: 4, through: true, u: 10, v: -5 })]));
  near(vol(offCentre.bodies[0].shape), 32000 - Math.PI * 4 * 20);
});

const verticalEdges = [[20, 20], [-20, 20], [20, -20], [-20, -20]].map(([x, y]) => ({ point: [x, y, 10], type: 'LINE' }));

test('fillet and chamfer: exact removed volume on the four vertical edges', () => {
  const base = mk('primitive', 'base', { kind: 'box', length: 40, width: 40, height: 20 });
  const fillet = ok(build([base, mk('fillet', 'f', { edges: verticalEdges, radius: 3 })]));
  near(vol(fillet.bodies[0].shape), 32000 - 4 * (1 - Math.PI / 4) * 9 * 20, 1e-9);
  const chamfer = ok(build([base, mk('chamfer', 'c', { edges: verticalEdges, distance: 2 })]));
  near(vol(chamfer.bodies[0].shape), 32000 - 4 * 0.5 * 4 * 20, 1e-9);
});

test('shell with the top face open leaves the exact wall volume', () => {
  const out = ok(build([mk('primitive', 'base', { kind: 'box', length: 40, width: 40, height: 20 }), mk('shell', 'sh', { faces: [{ point: [0, 0, 20], normal: [0, 0, 1] }], thickness: 2 })]));
  near(vol(out.bodies[0].shape), 32000 - 36 * 36 * 18);
});

test('linear pattern repeats a hole', () => {
  const out = ok(
    build([
      mk('primitive', 'base', { kind: 'box', length: 100, width: 40, height: 20 }),
      mk('hole', 'h', { face: topFace(20).face, diameter: 6, through: true, u: -30, v: 0 }),
      mk('linearPattern', 'p', { source: 'h', count: 4, spacing: 20, direction: [1, 0, 0] }),
    ])
  );
  near(vol(out.bodies[0].shape), 80000 - 4 * Math.PI * 9 * 20, 1e-9);
});

test('circular pattern puts holes around an axis', () => {
  const out = ok(
    build([
      mk('primitive', 'base', { kind: 'cylinder', radius: 40, height: 10 }),
      mk('hole', 'h', { face: topFace(10).face, diameter: 4, through: true, u: 25, v: 0 }),
      mk('circularPattern', 'p', { source: 'h', count: 6, angle: 360 }),
    ])
  );
  near(vol(out.bodies[0].shape), Math.PI * 1600 * 10 - 6 * Math.PI * 4 * 10, 1e-9);
});

test('mirror a feature and mirror the whole body', () => {
  const out = ok(
    build([
      mk('sketch', 's', { sketch: rectSketch(10, 0, 30, 20) }),
      mk('extrude', 'e', { sketch: 's', distance: 5, mode: 'new' }),
      mk('mirror', 'm', { source: 'body', plane: 'YZ' }),
    ])
  );
  near(vol(out.bodies[0].shape), 2 * 20 * 20 * 5);
  const feature = ok(
    build([
      mk('primitive', 'base', { kind: 'box', length: 100, width: 40, height: 20 }),
      mk('hole', 'h', { face: topFace(20).face, diameter: 6, through: true, u: 25, v: 0 }),
      mk('mirror', 'm', { source: 'h', plane: 'YZ' }),
    ])
  );
  near(vol(feature.bodies[0].shape), 80000 - 2 * Math.PI * 9 * 20, 1e-9);
});

test('booleans on separate bodies: union, cut and intersect', () => {
  const a = mk('primitive', 'a', { kind: 'box', length: 20, width: 20, height: 20 });
  const b = mk('primitive', 'b', { kind: 'box', length: 20, width: 20, height: 20, position: [10, 0, 0] });
  const run = (op) => ok(build([a, b, mk('boolean', 'x', { a: 'a', b: 'b', op })]));
  const union = run('union');
  assert.equal(union.bodies.length, 1);
  near(vol(union.bodies[0].shape), 30 * 20 * 20);
  near(vol(run('cut').bodies[0].shape), 10 * 20 * 20);
  near(vol(run('intersect').bodies[0].shape), 10 * 20 * 20);
  assert.equal(ok(build([a, b])).bodies.length, 2);
});

test('errors are specific, stop the build, and keep the last good body', () => {
  const open = newSketch();
  addLine(open, addPoint(open, 0, 0), addPoint(open, 10, 0));
  const out = build([
    mk('primitive', 'base', { kind: 'box', length: 20, width: 20, height: 20 }),
    mk('sketch', 's', { sketch: open }),
    mk('extrude', 'e', { sketch: 's', distance: 5 }),
    mk('fillet', 'f', { edges: verticalEdges, radius: 1 }),
  ]);
  assert.deepEqual(out.status.map((s) => s.state), ['ok', 'ok', 'error', 'skipped']);
  assert.match(out.status[2].error, /no closed profile|not closed/);
  assert.equal(out.bodies.length, 1);
  near(vol(out.bodies[0].shape), 8000);

  const missing = build([mk('extrude', 'e', { sketch: 'nope', distance: 5 })]);
  assert.match(missing.status[0].error, /does not exist/);
  const farEdge = build([mk('primitive', 'b', { kind: 'box', length: 20, width: 20, height: 20 }), mk('fillet', 'f', { edges: [{ point: [900, 900, 900], type: 'LINE' }], radius: 1 })]);
  assert.match(farEdge.status[1].error, /no longer exists/);
  const huge = build([mk('primitive', 'b', { kind: 'box', length: 20, width: 20, height: 20 }), mk('fillet', 'f', { edges: [{ point: [10, 10, 10], type: 'LINE' }], radius: 50 })]);
  assert.match(huge.status[1].error, /radius/);
  const same = build([mk('primitive', 'b', { kind: 'box', length: 20, width: 20, height: 20 }), mk('fillet', 'f', { edges: [{ point: [10, 10, 10], type: 'LINE' }, { point: [10, 10, 9], type: 'LINE' }], radius: 1 })]);
  assert.match(same.status[1].error, /same edge/);
  const noFace = build([mk('primitive', 'b', { kind: 'box', length: 20, width: 20, height: 20 }), mk('hole', 'h', { face: { point: [0, 0, 500], normal: [0, 0, 1] }, diameter: 4 })]);
  assert.match(noFace.status[1].error, /no longer exists/);
});

test('cuts that miss the solid are reported as warnings, not silently accepted', () => {
  const out = ok(
    build([
      mk('primitive', 'base', { kind: 'box', length: 20, width: 20, height: 20 }),
      mk('sketch', 's', { sketch: rectSketch(100, 100, 110, 110) }),
      mk('extrude', 'e', { sketch: 's', distance: 5, mode: 'cut' }),
    ])
  );
  assert.match(out.status[2].warning, /did not remove/);
});

test('suppressed features are skipped and rollback stops early', () => {
  const features = [mk('primitive', 'base', { kind: 'box', length: 20, width: 20, height: 20 }), mk('hole', 'h', { face: topFace(20).face, diameter: 4, through: true })];
  const suppressed = build([features[0], { ...features[1], suppressed: true }]);
  assert.equal(suppressed.status[1].state, 'suppressed');
  near(vol(suppressed.bodies[0].shape), 8000);
  const rolled = build(features, { upTo: 1 });
  assert.equal(rolled.status[1].state, 'rolled-back');
  near(vol(rolled.bodies[0].shape), 8000);
});

test('parametric edit: change the box and the hole and fillet follow', () => {
  const features = (length, height) => [
    mk('primitive', 'base', { kind: 'box', length, width: 40, height }),
    mk('hole', 'h', { face: topFace(20).face, diameter: 8, through: true }),
    mk('fillet', 'f', { edges: verticalEdges, radius: 3 }),
  ];
  near(vol(ok(build(features(40, 20))).bodies[0].shape), 32000 - Math.PI * 16 * 20 - 4 * (1 - Math.PI / 4) * 9 * 20, 1e-9);
  // 60 long and 30 tall: the top face moved 10 mm and the four vertical edges moved 10 mm sideways.
  const edited = ok(build(features(60, 30)));
  near(vol(edited.bodies[0].shape), 60 * 40 * 30 - Math.PI * 16 * 30 - 4 * (1 - Math.PI / 4) * 9 * 30, 1e-9);
});

test('a sketch driven by dimensions: change a dimension and the solid follows', () => {
  const make = (w) => {
    const s = newSketch();
    const r = addRectangle(s, 0, 0, 30, 15);
    addConstraint(s, { type: 'fixed', p: r.points[0], x: 0, y: 0 });
    addConstraint(s, { type: 'length', line: r.lines[0], value: w });
    addConstraint(s, { type: 'length', line: r.lines[1], value: 10 });
    return s;
  };
  const volumeFor = (w) => vol(ok(build([mk('sketch', 's', { sketch: make(w) }), mk('extrude', 'e', { sketch: 's', distance: 6, mode: 'new' })])).bodies[0].shape);
  near(volumeFor(40), 40 * 10 * 6);
  near(volumeFor(55), 55 * 10 * 6);
});

test('a conflicting sketch is reported by the sketch feature', () => {
  const s = newSketch();
  const a = addPoint(s, 0, 0);
  const b = addPoint(s, 5, 1);
  const l = addLine(s, a, b);
  addConstraint(s, { type: 'fixed', p: a, x: 0, y: 0 });
  addConstraint(s, { type: 'horizontal', line: l });
  addConstraint(s, { type: 'vertical', line: l });
  addConstraint(s, { type: 'length', line: l, value: 9 });
  const out = build([mk('sketch', 's', { sketch: s })]);
  assert.equal(out.status[0].state, 'error');
  assert.match(out.status[0].error, /conflict/);
});
