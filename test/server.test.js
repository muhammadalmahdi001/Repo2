import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { createApp } from '../server/index.js';
import { signToken, verifyToken, Limiter } from '../server/auth.js';

let root;
let base;
let server;
let auth;

async function start(env = {}) {
  const made = await createApp({ dist: join(root, 'dist'), dataDir: join(root, `data-${Math.random()}`), env: { AUTH_SECRET: 'test-secret', ...env } });
  await new Promise((r) => made.server.listen(0, '127.0.0.1', r));
  return { ...made, url: `http://127.0.0.1:${made.server.address().port}` };
}

const post = (url, path, body, headers = {}) =>
  fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'cadbook-'));
  await mkdir(join(root, 'dist', 'assets'), { recursive: true });
  await writeFile(join(root, 'dist', 'index.html'), '<!doctype html><title>CADbook</title>');
  await writeFile(join(root, 'dist', 'logo.svg'), '<svg/>');
  const big = 'x'.repeat(5000);
  await writeFile(join(root, 'dist', 'assets', 'app.js'), big);
  await writeFile(join(root, 'dist', 'assets', 'app.js.br'), brotliCompressSync(Buffer.from(big)));
  await writeFile(join(root, 'secret.txt'), 'outside');
  ({ server, auth, url: base } = await start());
});

after(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

test('health and config say that compute happens on the client', async () => {
  assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), { ok: true });
  const config = await (await fetch(`${base}/api/config`)).json();
  assert.equal(config.compute, 'client');
  assert.equal(config.registration, 'open');
  assert.equal(config.stableSessions, true);
  assert.equal(config.persistentAccounts, true);
});

test('register, sign in, and read the profile with the token', async () => {
  const reg = await post(base, '/api/auth/register', { email: 'Ada@Example.com', password: 'correct horse', name: 'Ada' });
  assert.equal(reg.status, 200);
  const { token, user } = await reg.json();
  assert.equal(user.email, 'ada@example.com');
  assert.equal(user.mode, 'account');
  const me = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal((await me.json()).user.name, 'Ada');
  const login = await post(base, '/api/auth/login', { email: 'ada@example.com', password: 'correct horse' });
  assert.equal(login.status, 200);
  assert.equal((await post(base, '/api/auth/login', { email: 'ada@example.com', password: 'wrong password' })).status, 401);
  assert.equal((await post(base, '/api/auth/login', { email: 'nobody@example.com', password: 'whatever123' })).status, 401);
  assert.equal((await post(base, '/api/auth/register', { email: 'ada@example.com', password: 'another one 1', name: 'Dup' })).status, 409);
});

test('passwords are stored hashed, never in plain text', async () => {
  await post(base, '/api/auth/register', { email: 'hash@example.com', password: 'plain-secret-123', name: 'H' });
  const stored = JSON.stringify([...auth.users.values()]);
  assert.ok(!stored.includes('plain-secret-123'));
  assert.match(auth.users.get('hash@example.com').password, /^[0-9a-f]{32}:[0-9a-f]{64}$/);
});

test('input validation', async () => {
  for (const body of [
    { email: 'nope', password: 'longenough1', name: 'A' },
    { email: 'a@b.co', password: 'short', name: 'A' },
    { email: 'a@b.co', password: 'longenough1', name: '' },
    { email: 'a@b.co', password: 'longenough1', name: 'x'.repeat(61) },
  ])
    assert.equal((await post(base, '/api/auth/register', body)).status, 400);
  const bad = await fetch(`${base}/api/auth/login`, { method: 'POST', body: '{not json' });
  assert.equal(bad.status, 400);
});

test('missing, forged and expired tokens are refused', async () => {
  assert.equal((await fetch(`${base}/api/auth/me`)).status, 401);
  assert.equal((await fetch(`${base}/api/auth/me`, { headers: { authorization: 'Bearer v1.abc.def' } })).status, 401);
  const forged = signToken({ sub: 'x', name: 'x', exp: Date.now() + 1e6 }, 'other-secret');
  assert.equal((await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${forged}` } })).status, 401);
  const expired = signToken({ sub: 'x', name: 'x', exp: 1000 }, 'test-secret');
  assert.equal(verifyToken(expired, 'test-secret', 5000), null);
  assert.ok(verifyToken(expired, 'test-secret', 500));
});

test('repeated failures are rate limited', async () => {
  const s = await start();
  for (let i = 0; i < 10; i++) assert.equal((await post(s.url, '/api/auth/login', { email: 'x@y.co', password: 'badbadbad1' })).status, 401);
  assert.equal((await post(s.url, '/api/auth/login', { email: 'x@y.co', password: 'badbadbad1' })).status, 429);
  s.server.close();
  const t = [0];
  const limiter = new Limiter(2, 1000, () => t[0]);
  limiter.hit('k');
  limiter.hit('k');
  assert.equal(limiter.blocked('k'), true);
  t[0] = 1500;
  assert.equal(limiter.blocked('k'), false);
});

test('access-code mode signs people in by name without accounts', async () => {
  const s = await start({ ACCESS_CODE: 'open-sesame', REGISTRATION: 'closed' });
  assert.equal((await (await fetch(`${s.url}/api/config`)).json()).accessCode, true);
  assert.equal((await post(s.url, '/api/auth/code', { name: 'Guest', code: 'wrong' })).status, 401);
  const ok = await post(s.url, '/api/auth/code', { name: 'Guest', code: 'open-sesame' });
  assert.equal(ok.status, 200);
  const { token, user } = await ok.json();
  assert.equal(user.mode, 'code');
  assert.equal((await (await fetch(`${s.url}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } })).json()).user.name, 'Guest');
  assert.equal((await post(s.url, '/api/auth/register', { email: 'a@b.co', password: 'longenough1', name: 'A' })).status, 403);
  s.server.close();
  const plain = await start();
  assert.equal((await post(plain.url, '/api/auth/code', { name: 'G', code: 'x' })).status, 404);
  plain.server.close();
});

test('accounts survive a server restart when the data folder persists', async () => {
  const dataDir = join(root, 'persist');
  const first = await createApp({ dist: join(root, 'dist'), dataDir, env: { AUTH_SECRET: 's' } });
  await first.auth.register({ email: 'keep@example.com', password: 'longenough1', name: 'Keep' });
  const second = await createApp({ dist: join(root, 'dist'), dataDir, env: { AUTH_SECRET: 's' } });
  assert.equal((await second.auth.login({ email: 'keep@example.com', password: 'longenough1' })).user.name, 'Keep');
});

test('static files: index, SPA fallback, brotli, caching and security headers', async () => {
  const index = await fetch(base);
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-security-policy'), /wasm-unsafe-eval/);
  assert.equal(index.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(index.headers.get('cache-control'), 'no-cache');
  const route = await fetch(`${base}/workspace/abc`);
  assert.equal(route.status, 200);
  assert.match(await route.text(), /CADbook/);
  const js = await fetch(`${base}/assets/app.js`, { headers: { 'accept-encoding': 'br' } });
  assert.equal(js.headers.get('content-encoding'), 'br');
  assert.match(js.headers.get('cache-control'), /immutable/);
  assert.equal((await fetch(`${base}/assets/app.js`, { headers: { 'accept-encoding': 'identity' } })).headers.get('content-encoding'), null);
  assert.equal((await fetch(`${base}/assets/missing.js`)).status, 404);
  assert.equal((await fetch(`${base}/logo.svg`)).headers.get('content-type'), 'image/svg+xml');
});

test('path traversal cannot leave the web folder', async () => {
  const raw = await new Promise((resolve) => {
    import('node:net').then(({ connect }) => {
      const port = server.address().port;
      const socket = connect(port, '127.0.0.1', () => socket.write('GET /../secret.txt HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
      let data = '';
      socket.on('data', (d) => (data += d));
      socket.on('close', () => resolve(data));
    });
  });
  assert.ok(!raw.includes('outside'));
  assert.equal((await fetch(`${base}/%2e%2e/secret.txt`)).status === 200 && (await (await fetch(`${base}/%2e%2e/secret.txt`)).text()).includes('outside'), false);
  assert.equal((await fetch(`${base}/api/unknown`)).status, 404);
  assert.equal((await fetch(base, { method: 'DELETE' })).status, 405);
});
