import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxMesh } from '../src/engine.js';
import { boundaryFaces } from '../src/meshtools.js';
import { groupFaces, setupConditions, checkSetup } from '../src/faces.js';

const mesh = boxMesh({ length: 40, width: 20, height: 10 }, [4, 2, 1]);

test('a box has six faces', () => {
  assert.equal(groupFaces(boundaryFaces(mesh)).count, 6);
});

test('face force is conserved over the nodes', () => {
  const setup = { fixed: [0], loads: [{ group: 1, force: [0, 0, -100] }] };
  const { fixedNodes, loads } = setupConditions(mesh, setup);
  const total = [...loads.values()].reduce((sum, v) => sum + v[2], 0);
  assert.ok(fixedNodes.length >= 3);
  assert.ok(Math.abs(total + 100) < 1e-9);
});

test('a setup without supports is rejected', () => {
  assert.throws(() => checkSetup({ E: 1, nu: 0.3, fixed: [], loads: [] }), /supported/);
});
