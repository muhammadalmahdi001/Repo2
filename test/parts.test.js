import { test } from 'node:test';
import assert from 'node:assert';
import { PARTS, meshPart, analyzePart, exportStep } from '../src/parts.js';
import { massProperties } from '../src/meshtools.js';

for (const [name, part] of Object.entries(PARTS))
  test(`${name}: meshed volume matches the exact volume`, async () => {
    const mesh = await meshPart(name, {}, 5);
    const ratio = massProperties(mesh, 1).volume / part.volume(part.defaults);
    assert.ok(Math.abs(ratio - 1) < 0.015, `${ratio}`);
  });

test('bracket analysis and STEP export', async () => {
  const input = { name: 'lbracket', size: 5, E: 200000, nu: 0.3, force: [0, 0, -100] };
  const result = await analyzePart(input);
  assert.ok(result.maxDisplacement > 0 && result.maxVonMises > 0);
  assert.match(await exportStep('lbracket'), /ISO-10303-21/);
});
