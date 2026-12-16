import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, CSP, CSP_WORKER, WORKER_FILE } from '../server/index.js';

let root;
let server;
let base;

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'cadbook-csp-'));
  await mkdir(join(root, 'dist', 'assets'), { recursive: true });
  await writeFile(join(root, 'dist', 'index.html'), '<!doctype html>');
  await writeFile(join(root, 'dist', 'assets', 'kernel.worker-AbC_123.js'), 'self.x=1');
  await writeFile(join(root, 'dist', 'assets', 'index-AbC.js'), 'x=1');
  const made = await createApp({ dist: join(root, 'dist'), dataDir: join(root, 'data'), env: { AUTH_SECRET: 's' } });
  server = made.server;
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

test('OpenCASCADE needs eval, so only worker scripts may use it', async () => {
  assert.ok(!CSP.includes('unsafe-eval'));
  assert.match(CSP_WORKER, /'wasm-unsafe-eval' 'unsafe-eval'/);
  assert.ok(WORKER_FILE.test('/x/assets/kernel.worker-BGiqFKzL.js'));
  assert.ok(!WORKER_FILE.test('/x/assets/index-BWV5DDu3.js'));
  const worker = await fetch(`${base}/assets/kernel.worker-AbC_123.js`);
  assert.equal(worker.headers.get('content-security-policy'), CSP_WORKER);
  for (const path of ['/', '/assets/index-AbC.js']) assert.equal((await fetch(base + path)).headers.get('content-security-policy'), CSP);
});
