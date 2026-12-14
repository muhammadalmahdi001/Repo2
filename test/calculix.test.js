import { test } from 'node:test';
import assert from 'node:assert';
import { boxMesh } from '../src/engine.js';
import { analyzeQuadratic, toQuadratic } from '../src/quadratic.js';
import { solveCalculix } from '../src/calculix.js';
import { orient } from '../src/orient.js';

const beam = { length: 100, width: 10, height: 10, E: 200000, nu: 0.3, force: [0, 0, -100] };

test('CADbook agrees with CalculiX on the same mesh', async (t) => {
  const mesh = orient(toQuadratic(boxMesh(beam, [10, 2, 2])));
  let reference;
  try {
    reference = await solveCalculix(mesh, beam);
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('ccx is not installed');
    throw error;
  }
  const own = analyzeQuadratic(beam, mesh);
  t.diagnostic(`CADbook ${own.maxDisplacement} mm, ${own.maxVonMises} MPa`);
  t.diagnostic(`CalculiX ${reference.maxDisplacement} mm, ${reference.maxVonMises} MPa`);
  for (const key of ['maxDisplacement', 'maxVonMises'])
    assert.ok(Math.abs(own[key] / reference[key] - 1) < 0.01, key);
});
