import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beamFrequencies, beamBuckling } from '../src/modal.js';

const close = (a, b, tol = 2e-3) => assert.ok(Math.abs(a / b - 1) < tol, `${a} vs ${b}`);
const beam = { length: 1000, E: 210000, I: 1e5, A: 600, rho: 7850 };
const EI = beam.E * beam.I;
const rhoA = beam.rho * 1e-12 * beam.A;

test('cantilever frequencies', () => {
  const [f1, f2] = beamFrequencies({
    ...beam,
    supports: [{ type: 'fixed', x: 0 }],
  }).frequenciesHz;
  const f = (k) => ((k * k) / (2 * Math.PI)) * Math.sqrt(EI / (rhoA * beam.length ** 4));
  close(f1, f(1.875104));
  close(f2, f(4.694091));
});

test('pinned beam frequencies', () => {
  const supports = [
    { type: 'pin', x: 0 },
    { type: 'pin', x: 1000 },
  ];
  const [f1, f2] = beamFrequencies({ ...beam, supports }).frequenciesHz;
  const f = (n) => ((n * n * Math.PI) / 2) * Math.sqrt(EI / (rhoA * beam.length ** 4));
  close(f1, f(1));
  close(f2, f(2));
});

test('Euler buckling loads', () => {
  const pinned = [
    { type: 'pin', x: 0 },
    { type: 'pin', x: 1000 },
  ];
  close(
    beamBuckling({ ...beam, supports: pinned }).criticalLoadsN[0],
    (Math.PI ** 2 * EI) / 1e6,
  );
  const cantilever = [{ type: 'fixed', x: 0 }];
  close(
    beamBuckling({ ...beam, supports: cantilever }).criticalLoadsN[0],
    (Math.PI ** 2 * EI) / 4e6,
  );
});

test('a single pin is a mechanism', () => {
  assert.throws(() => beamBuckling({ ...beam, supports: [{ type: 'pin', x: 0 }] }), /hold/);
});
