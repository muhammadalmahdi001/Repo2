import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wallHeatFlow, finHeatFlow } from '../src/thermal.js';

const close = (a, b, tol = 1e-4) => assert.ok(Math.abs(a / b - 1) < tol, `${a} vs ${b}`);
const base = { hInner: 1e9, hOuter: 1e9, tInner: 100, tOuter: 0 };

test('plane wall', () => {
  const r = wallHeatFlow({
    ...base,
    geometry: 'plane',
    area: 1e6,
    layers: [{ thickness: 100, k: 1 }],
  });
  close(r.heatFlowW, 1000);
  assert.ok(Math.abs(r.temperatures.at(-1)) < 1e-3);
});

test('layers add in series and interface temperatures fall', () => {
  const r = wallHeatFlow({
    ...base,
    geometry: 'plane',
    area: 1e6,
    layers: [
      { thickness: 100, k: 1 },
      { thickness: 100, k: 3 },
    ],
  });
  close(r.heatFlowW, 100 / (0.1 + 0.1 / 3));
  assert.ok(r.temperatures[1] > r.temperatures[2]);
});

test('pipe wall', () => {
  const r = wallHeatFlow({
    ...base,
    geometry: 'cylinder',
    radius: 50,
    length: 1000,
    layers: [{ thickness: 50, k: 50 }],
  });
  close(r.heatFlowW, (100 * 2 * Math.PI * 50) / Math.log(2));
});

test('fins', () => {
  const short = finHeatFlow({
    k: 200,
    h: 10,
    length: 1,
    thickness: 3,
    width: 50,
    tBase: 80,
    tAir: 20,
  });
  assert.ok(short.efficiency > 0.999);
  const long = finHeatFlow({
    k: 200,
    h: 10,
    length: 1000,
    thickness: 3,
    width: 50,
    tBase: 80,
    tAir: 20,
  });
  assert.ok(long.efficiency < 0.5 && long.tipTemperature < 21);
});

test('bad input is rejected', () => {
  assert.throws(
    () =>
      wallHeatFlow({ ...base, geometry: 'plane', area: 0, layers: [{ thickness: 1, k: 1 }] }),
    /area/,
  );
  assert.throws(
    () => wallHeatFlow({ ...base, geometry: 'cube', layers: [{ thickness: 1, k: 1 }] }),
    /geometry/,
  );
});
