import { test } from 'node:test';
import assert from 'node:assert';
import { boxMesh } from '../src/engine.js';
import { toQuadratic } from '../src/quadratic.js';
import * as m from '../src/meshtools.js';

const box = m.orientMesh(boxMesh({ length: 100, width: 10, height: 10 }, [2, 1, 1]));
const near = (a, b) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${a} ${b}`);

test('surface, mass properties and refinement', () => {
  near(m.surfaceArea(m.boundaryFaces(box)), 4200);
  const props = m.massProperties(box, 1);
  near(props.volume, 10000);
  near(props.centroid[0], 50);
  near(props.inertia[0][0], (10000 * 200) / 12);
  const fine = m.refine(box);
  assert.strictEqual(fine.tets.length, box.tets.length * 8);
  near(m.massProperties(fine, 1).volume, 10000);
  near(m.surfaceArea(m.boundaryFaces(fine)), 4200);
  assert.strictEqual(m.connectedComponents(fine).count, 1);
  assert.ok(m.qualityReport(box).worst > 0);
});

test('loads add up', () => {
  const mesh = toQuadratic(box);
  const end = m.facesByDirection(m.boundaryFaces(mesh), [1, 0, 0]);
  near(m.resultant(m.tractionLoads(end, [0, 0, -100]))[2], -100);
  near(m.resultant(m.pressureLoads(end, 2))[0], -200);
  near(m.resultant(m.gravityLoads(mesh, 1, [0, 0, -1]))[2], -10000);
});

test('STL export is watertight', () => {
  for (const mesh of [box, toQuadratic(box)])
    assert.ok(m.isWatertight(m.parseStl(m.toStl(mesh))));
});
