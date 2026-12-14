import { test } from 'node:test';
import assert from 'node:assert';
import { analyze, boxStl } from '../src/engine.js';

const bar = { length: 100, width: 10, height: 10, E: 200000, nu: 0, force: [1000, 0, 0] };

test('axial bar is close to PL/AE', () => {
  const { maxDisplacement } = analyze(bar);
  assert.ok(Math.abs(maxDisplacement / 0.005 - 1) < 0.05);
});

test('box STL has 12 facets', () => {
  assert.strictEqual(boxStl(bar).match(/facet normal/g).length, 12);
});
