import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/index.js';

test('the hosted site serves the solver pages and may reach the laptop helper', async (t) => {
  const { server } = await createApp({ env: {} });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/solver', '/thermal', '/design']) {
    const reply = await fetch(base + path);
    const text = await reply.text();
    assert.equal(reply.status, 200);
    assert.ok(text.indexOf('/helper-route.js') < text.indexOf('/viewer.js'));
    assert.match(reply.headers.get('content-security-policy'), /connect-src 'self' http:\/\/127\.0\.0\.1:8765/);
  }
  assert.equal((await fetch(`${base}/helper-route.js`)).status, 200);
});
