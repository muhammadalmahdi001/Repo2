import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBeam } from '../src/beam.js';
import { sectionProperties, SHAPES } from '../src/sections.js';

const close = (a, b) => assert.ok(Math.abs(a / b - 1) < 1e-4, `${a} vs ${b}`);
const base = { length: 1000, E: 200000, I: 1e6 };

test('simply supported beam with uniform load', () => {
  const r = analyzeBeam({
    ...base,
    supports: [
      { type: 'pin', x: 0 },
      { type: 'pin', x: 1000 },
    ],
    loads: [{ type: 'udl', from: 0, to: 1000, w: 2 }],
  });
  close(r.reactions[0].force, 1000);
  close(r.maxMoment, 250000);
  close(r.maxDeflection, -(5 * 2 * 1000 ** 4) / (384 * 200000 * 1e6));
});

test('propped cantilever reactions', () => {
  const r = analyzeBeam({
    ...base,
    supports: [
      { type: 'fixed', x: 0 },
      { type: 'pin', x: 1000 },
    ],
    loads: [{ type: 'udl', from: 0, to: 1000, w: 2 }],
  });
  close(r.reactions[0].force, 1250);
  close(r.reactions[1].force, 750);
});

test('a single pin is a mechanism', () => {
  const loads = [{ type: 'point', x: 500, F: 1 }];
  assert.throws(
    () => analyzeBeam({ ...base, supports: [{ type: 'pin', x: 0 }], loads }),
    /hold/,
  );
});

test('sections', () => {
  for (const shape of Object.keys(SHAPES)) assert.ok(sectionProperties(shape).Ix > 0);
  close(sectionProperties('rectangle').Ix, (20 * 40 ** 3) / 12);
});
