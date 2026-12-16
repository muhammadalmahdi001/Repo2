import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

test('modal and buckling over HTTP', async () => {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body) => {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  try {
    const beam = {
      length: 1000,
      E: 210000,
      rho: 7850,
      shape: 'rectangle',
      dimensions: { b: 20, h: 5 },
      supports: [{ type: 'fixed', x: 0 }],
    };
    const modal = await post('/api/beam/modal', { ...beam, length: 200 });
    assert.equal(modal.status, 200);
    assert.ok(Math.abs(modal.data.frequenciesHz[0] / 104.4 - 1) < 2e-3);
    const buckling = await post('/api/beam/buckling', beam);
    const I = (20 * 5 ** 3) / 12;
    assert.ok(
      Math.abs(buckling.data.criticalLoadsN[0] / ((Math.PI ** 2 * 210000 * I) / 4e6) - 1) <
        2e-3,
    );
    assert.equal((await post('/api/beam/modal', { ...beam, supports: [] })).status, 400);
    assert.equal((await fetch(`${base}/modal`)).status, 200);
  } finally {
    server.close();
  }
});

test('heat flow over HTTP', async () => {
  const server = createApp().listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${base}/api/thermal/wall`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        geometry: 'plane',
        area: 1e6,
        hInner: 1e9,
        hOuter: 1e9,
        tInner: 100,
        tOuter: 0,
        layers: [{ thickness: 100, k: 1 }],
      }),
    });
    assert.equal(response.status, 200);
    assert.ok(Math.abs((await response.json()).heatFlowW / 1000 - 1) < 1e-4);
    assert.equal((await fetch(`${base}/thermal`)).status, 200);
  } finally {
    server.close();
  }
});
