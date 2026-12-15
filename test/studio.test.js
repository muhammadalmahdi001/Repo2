import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

test('studio page and script are served', async () => {
  const server = createApp().listen(0);
  try {
    for (const path of ['/studio', '/studio.js']) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
      assert.equal(response.status, 200);
    }
  } finally {
    server.close();
  }
});
