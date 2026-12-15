import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculate, listCalculators } from '../src/calculators.js';

const close = (actual, expected) =>
  assert.ok(Math.abs(actual / expected - 1) < 1e-3, `${actual}`);

test('every calculator runs with its defaults', () => {
  for (const { id } of listCalculators()) assert.ok(calculate(id).results);
});

test('results match hand calculations', () => {
  close(calculate('cantilever').results.deflectionMm, 0.761905);
  close(calculate('axialBar').results.stressMPa, 50);
  close(calculate('boltPreload').results.preloadN, 15625);
  close(calculate('planeStress').results.principal1MPa, 100);
  close(calculate('beamFrequency').results.frequencyHz, 104.4);
});

test('bad input is rejected', () => {
  assert.throws(() => calculate('axialBar', { A: 0 }), /positive/);
  assert.throws(() => calculate('nope'), /unknown calculator/);
});
