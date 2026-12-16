import test from 'node:test';
import assert from 'node:assert/strict';
import { faceOfTriangle, edgeOfVertex, rangeIndex, sectionPlane, threePlane, pointDistance, unionBounds, fmt, massGrams } from '../web/src/viewer/pick.js';

const faces = [{ start: 0, count: 6 }, { start: 6, count: 12 }, { start: 18, count: 3 }];

test('triangle index maps to the right face group', () => {
  assert.equal(faceOfTriangle(faces, 0), 0);
  assert.equal(faceOfTriangle(faces, 1), 0);
  assert.equal(faceOfTriangle(faces, 2), 1);
  assert.equal(faceOfTriangle(faces, 5), 1);
  assert.equal(faceOfTriangle(faces, 6), 2);
  assert.equal(faceOfTriangle(faces, 7), -1);
  assert.equal(rangeIndex([], 3), -1);
});

test('line vertex maps to the right edge group', () => {
  const edges = [{ start: 0, count: 2 }, { start: 2, count: 250 }];
  assert.equal(edgeOfVertex(edges, 1), 0);
  assert.equal(edgeOfVertex(edges, 2), 1);
  assert.equal(edgeOfVertex(edges, 251), 1);
  assert.equal(edgeOfVertex(edges, 252), -1);
});

test('section plane: kernel and three.js conventions agree on the removed side', () => {
  const k = sectionPlane({ axis: 'z', offset: 5, flip: false });
  assert.deepEqual(k, { origin: [0, 0, 5], normal: [0, 0, 1] });
  const t = threePlane(k);
  const distance = (p) => t.normal[0] * p[0] + t.normal[1] * p[1] + t.normal[2] * p[2] - t.constant;
  // three.js plane: Plane.distanceToPoint = normal . p + constant, and negative means clipped.
  const threeDistance = (p) => t.normal[0] * p[0] + t.normal[1] * p[1] + t.normal[2] * p[2] + t.constant * 0 + -(-t.constant) * 0;
  void threeDistance;
  const signed = (p) => t.normal[0] * p[0] + t.normal[1] * p[1] + t.normal[2] * p[2] + t.constant;
  assert.ok(signed([0, 0, 9]) < 0, 'point on the +normal side is removed');
  assert.ok(signed([0, 0, 1]) > 0, 'point on the -normal side is kept');
  assert.ok(Math.abs(signed([3, 4, 5])) < 1e-12, 'points on the plane stay on it');
  void distance;
  assert.deepEqual(sectionPlane({ axis: 'x', offset: 2, flip: true }), { origin: [2, 0, 0], normal: [-1, 0, 0] });
  assert.throws(() => sectionPlane({ axis: 'w' }), /axis/);
});

test('point distance, bounds union and formatting', () => {
  assert.deepEqual(pointDistance([0, 0, 0], [3, 4, 0]), { distance: 5, delta: [3, 4, 0] });
  assert.deepEqual(unionBounds([[[0, 0, 0], [1, 1, 1]], [[-1, 2, 0], [0.5, 3, 4]]]), [[-1, 0, 0], [1, 3, 4]]);
  assert.equal(unionBounds([]), null);
  assert.equal(fmt(1234.56789, 2), '1,234.57');
  assert.equal(fmt(null), '-');
  assert.equal(fmt(0), '0');
  assert.match(fmt(1e-5), /e-5/);
  assert.equal(massGrams(1000, 7.85), 7.85);
});
