import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';

test('projects, jobs, comparison and report', async () => {
  const dataFolder = await mkdtemp(join(tmpdir(), 'cadbook-test-'));
  const server = createApp({ dataFolder });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (path, body) => {
    const options = body && {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    };
    const res = await fetch(base + path, options);
    const json = res.headers.get('content-type').startsWith('application/json');
    return { status: res.status, data: await (json ? res.json() : res.text()) };
  };
  try {
    const { data: project } = await call('/projects', { name: '<b>', part: 'lbracket' });
    const path = `/projects/${project.id}`;
    await call(`${path}/revisions`, { parameters: { thickness: 8 } });
    const load = { size: 6, E: 200000, nu: 0.3, force: [0, 0, -100] };
    for (const n of [1, 2]) {
      let { data: job } = await call(`${path}/revisions/${n}/analyze`, load);
      while (job.status === 'queued' || job.status === 'running') {
        await new Promise((done) => setTimeout(done, 100));
        ({ data: job } = await call(`/jobs/${job.id}`));
      }
      assert.strictEqual(job.status, 'done', job.error);
    }
    const { data: diff } = await call(`${path}/compare/1/2`);
    assert.ok(diff.results[0].percent < 0, 'a thicker bracket should deflect less');
    const { data: html } = await call(`${path}/revisions/2/report`);
    assert.ok(!html.includes('<b>'));
    assert.strictEqual((await call('/projects/nope')).status, 400);
    assert.strictEqual((await call('/nothing')).status, 404);
  } finally {
    server.close();
    await rm(dataFolder, { recursive: true, force: true });
  }
});
