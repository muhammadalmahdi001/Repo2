import { test } from 'node:test';
import assert from 'node:assert/strict';
import { machine, listMachine } from '../src/machine.js';

const close = (a, b, tol = 1e-4) => assert.ok(Math.abs(a / b - 1) < tol, `${a} vs ${b}`);

test('every machine calculator runs with its defaults', () => {
  for (const { id } of listMachine()) assert.ok(machine(id).results);
});

test('results match hand calculations', () => {
  const gear = machine('spurGear').results;
  close(gear.centreDistanceMm, 70);
  close(gear.ratio, 2.5);
  close(gear.outputRpm, 600);
  close(machine('bearingLife').results.l10Hours, 125e6 / (60 * 1500));
  close(machine('pressFit').results.pressureMPa, 78.75);
  const bolt = machine('boltJoint').results;
  close(bolt.boltForceN, 22500);
  close(bolt.jointForceN, -12500);
  close(bolt.separationLoadN, 20000 / 0.75);
  close(machine('shaftFatigue').results.safetyFactor, 1 / (0.4 + 100 / 600));
  const key = machine('key').results;
  close(key.shearStressMPa, 8000 / 240);
  close(key.bearingStressMPa, 16000 / 210);
});

test('bad input is rejected', () => {
  assert.throws(() => machine('spurGear', { z1: 4 }), /at least 8/);
  assert.throws(() => machine('pressFit', { D: 40 }), /bore < d < D/);
  assert.throws(() => machine('key', { L: 0 }), /positive/);
  assert.throws(() => machine('nope'), /unknown calculator/);
});
