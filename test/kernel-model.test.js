import test from 'node:test';
import assert from 'node:assert/strict';
import opencascade from 'replicad-opencascadejs';
import { initKernel, Session } from '../web/src/kernel/kernel.js';

const near = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test('buildModel registers result bodies, replaces them on rebuild, and exposes edge midpoints', async () => {
  await initKernel(opencascade);
  const s = new Session();
  const features = (h) => [{ id: 'p', type: 'primitive', name: 'Block', suppressed: false, params: { kind: 'box', length: 40, width: 20, height: h, mode: 'new' } }];
  const first = s.buildModel({ features: features(10) });
  assert.equal(first.bodies.length, 1);
  assert.equal(first.status[0].state, 'ok');
  near(s.measure(first.bodies[0].id).volume, 8000);
  const second = s.buildModel({ features: features(30) });
  assert.equal(s.list().length, 1, 'the previous build was disposed');
  near(s.measure(second.bodies[0].id).volume, 24000);
  const edge = s.display(second.bodies[0].id).edges[0];
  assert.equal(edge.mid.length, 3);
  const bad = s.buildModel({ features: [{ id: 'x', type: 'extrude', name: 'E', params: { sketch: 'none', distance: 1 } }] });
  assert.equal(bad.bodies.length, 0);
  assert.equal(bad.status[0].state, 'error');
});
