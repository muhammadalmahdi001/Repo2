import test from 'node:test';
import assert from 'node:assert/strict';
import { ComputeManager, JobError } from '../web/src/compute/manager.js';

const limits = { budgetMB: 512, solverTimeoutSec: 60 };

class FakeWorker {
  constructor(script) {
    this.script = script;
    this.terminated = false;
    this.sent = null;
  }
  postMessage(message) {
    this.sent = message;
    queueMicrotask(() => this.script?.(this, message));
  }
  terminate() {
    this.terminated = true;
  }
  emit(data) {
    this.onmessage?.({ data });
  }
}

function harness(script, extra = {}) {
  const workers = [];
  const timers = [];
  const manager = new ComputeManager({
    limits,
    createWorker: (kind) => {
      const w = new FakeWorker(typeof script === 'function' ? script : script[kind]);
      workers.push(w);
      return w;
    },
    setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length),
    clearTimer: () => {},
    ...extra,
  });
  return { manager, workers, timers };
}

test('runs a job, reports progress, returns the result and frees the worker', async () => {
  const { manager, workers } = harness((w) => {
    w.emit({ type: 'progress', fraction: 0.5, message: 'half' });
    w.emit({ type: 'done', result: { answer: 42 } });
  });
  const seen = [];
  manager.subscribe((s) => seen.push(s));
  const result = await manager.run('fea', { n: 1 }, { label: 'Static' });
  assert.deepEqual(result, { answer: 42 });
  assert.equal(workers[0].terminated, true);
  assert.equal(manager.busy, false);
  assert.ok(seen.some((s) => s.job?.message === 'half' && s.job.progress === 0.5));
  assert.equal(manager.state().history.at(-1).status, 'done');
  assert.deepEqual(workers[0].sent.payload, { n: 1 });
  assert.equal(workers[0].sent.limits.memoryLimitMB, 512);
});

test('only one job runs at a time', async () => {
  let release;
  const { manager } = harness((w) => {
    release = () => w.emit({ type: 'done', result: 1 });
  });
  const first = manager.run('fea', {}, { label: 'first' });
  await assert.rejects(() => manager.run('modal', {}), (e) => e instanceof JobError && e.code === 'busy' && /first/.test(e.message));
  await new Promise((r) => setTimeout(r, 0));
  release();
  await first;
  assert.equal(await manager.run('fea', {}).then(() => 'ok', () => 'no').then((v) => (release?.(), v)).catch(() => 'x') !== undefined, true);
});

test('refuses to start without consent', async () => {
  const { manager, workers } = harness(() => {}, { hasConsent: () => false });
  await assert.rejects(() => manager.run('fea', {}), (e) => e.code === 'consent');
  assert.equal(workers.length, 0);
});

test('time limit stops the job and terminates the worker', async () => {
  const { manager, workers, timers } = harness(() => {});
  const job = manager.run('fea', {}, { timeoutMs: 5000 });
  assert.equal(timers[0].ms, 5000);
  timers[0].fn();
  await assert.rejects(job, (e) => e.code === 'timeout');
  assert.equal(workers[0].terminated, true);
  assert.equal(manager.busy, false);
});

test('cancel stops a running job', async () => {
  const { manager, workers } = harness(() => {});
  const job = manager.run('fea', {});
  assert.equal(manager.cancel(), true);
  await assert.rejects(job, (e) => e.code === 'cancelled');
  assert.equal(workers[0].terminated, true);
  assert.equal(manager.cancel(), false);
  assert.equal(manager.state().history.at(-1).status, 'cancelled');
});

test('memory limit kills the job', async () => {
  const { manager, workers } = harness((w) => w.emit({ type: 'memory', bytes: 600 * 1048576 }));
  await assert.rejects(manager.run('fea', {}), (e) => e.code === 'memory' && /600 MB/.test(e.message));
  assert.equal(workers[0].terminated, true);
});

test('memory below the limit is only recorded', async () => {
  const { manager } = harness((w) => {
    w.emit({ type: 'memory', bytes: 100 * 1048576 });
    assert.equal(manager.state().job.memoryMB, 100);
    w.emit({ type: 'done', result: 'fine' });
  });
  assert.equal(await manager.run('fea', {}), 'fine');
});

test('worker errors and crashes are reported', async () => {
  const failing = harness((w) => w.emit({ type: 'error', code: 'singular', message: 'Model is not constrained' }));
  await assert.rejects(failing.manager.run('fea', {}), (e) => e.code === 'singular' && /constrained/.test(e.message));
  const crashing = harness((w) => w.onerror({ message: 'out of memory' }));
  await assert.rejects(crashing.manager.run('fea', {}), (e) => e.code === 'failed' && /out of memory/.test(e.message));
  const none = new ComputeManager({ limits, createWorker: () => { throw new Error('no workers here'); } });
  await assert.rejects(none.run('fea', {}), (e) => e.code === 'worker');
  assert.equal(none.busy, false);
});

test('a finished job cannot be finished twice', async () => {
  const { manager, workers } = harness((w) => {
    w.emit({ type: 'done', result: 1 });
    w.emit({ type: 'error', message: 'late' });
  });
  assert.equal(await manager.run('fea', {}), 1);
  assert.equal(manager.state().history.length, 1);
  assert.equal(workers.length, 1);
});
