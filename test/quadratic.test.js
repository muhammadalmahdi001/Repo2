import { test } from 'node:test';
import assert from 'node:assert';
import { analyzeQuadratic } from '../src/quadratic.js';
import { gmshBoxMesh } from '../src/gmsh.js';

const beam = { length: 100, width: 10, height: 10, E: 200000, nu: 0.3, force: [0, 0, -100] };
// Timoshenko tip deflection: PL^3/3EI plus shear PL/kGA.
const inertia = (10 * 10 ** 3) / 12;
const expected =
  (100 * 100 ** 3) / (3 * 200000 * inertia) + (100 * 100) / ((5 / 6) * (200000 / 2.6) * 100);
const check = (result) =>
  assert.ok(
    Math.abs(result.maxDisplacement / expected - 1) < 0.05,
    `${result.maxDisplacement} vs ${expected}`
  );

test('quadratic cantilever matches beam theory within 5%', () => {
  check(analyzeQuadratic(beam));
});

test('gmsh cantilever matches beam theory within 5%', async (t) => {
  let mesh;
  try {
    mesh = await gmshBoxMesh(beam, 5);
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('gmsh is not installed');
    throw error;
  }
  check(analyzeQuadratic(beam, mesh));
});
