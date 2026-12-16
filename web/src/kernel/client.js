// Main-thread handle to the kernel worker: one request at a time per call id, time limit, memory
// limit and cancel. Cancelling or a limit breach kills the worker, which frees all WebAssembly memory;
// listeners are told so the workspace can rebuild its bodies from the saved sources.
import { JobError } from '../compute/manager.js';

export class KernelClient {
  constructor({ createWorker, limits, hasConsent = () => true }) {
    Object.assign(this, { createWorker, limits, hasConsent });
    this.worker = null;
    this.pending = new Map();
    this.nextId = 1;
    this.ready = null;
    this.listeners = new Set();
    this.resetListeners = new Set();
    this.memoryBytes = null;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onReset(fn) {
    this.resetListeners.add(fn);
    return () => this.resetListeners.delete(fn);
  }

  state() {
    const labels = [...this.pending.values()].map((p) => p.label);
    return { busy: labels.length > 0, label: labels[0] ?? null, memoryMB: this.memoryBytes ? this.memoryBytes / 1048576 : null };
  }

  emit() {
    for (const fn of this.listeners) fn(this.state());
  }

  start() {
    if (!this.hasConsent()) return Promise.reject(new JobError('consent', 'Run-on-this-device permission has not been given'));
    if (this.ready) return this.ready;
    this.worker = this.createWorker();
    this.worker.onmessage = ({ data }) => this.receive(data);
    this.worker.onerror = (event) => this.kill(new JobError('failed', event?.message ?? 'The CAD kernel crashed (it may have run out of memory)'));
    this.ready = this.call('init', [], { label: 'Starting CAD kernel', timeoutMs: this.limits.kernelTimeoutSec * 1000 * 2 });
    this.ready.catch(() => {});
    return this.ready;
  }

  receive({ id, ok, result, error, mem }) {
    const entry = this.pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    if (mem?.wasmBytes) this.memoryBytes = mem.wasmBytes;
    const limit = this.limits.budgetMB * 1048576;
    if (mem?.wasmBytes > limit) {
      entry.reject(new JobError('memory', `Stopped: the kernel used ${Math.round(mem.wasmBytes / 1048576)} MB, limit ${this.limits.budgetMB} MB. Remove bodies or use a smaller model.`));
      this.kill(null);
      return;
    }
    ok ? entry.resolve(result) : entry.reject(new Error(error));
    this.emit();
  }

  async call(method, args = [], { label = method, timeoutMs = this.limits.kernelTimeoutSec * 1000, transfer = [] } = {}) {
    if (method !== 'init') await this.start();
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.kill(new JobError('timeout', `Stopped after ${Math.round(timeoutMs / 1000)} s (time limit)`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, label });
      this.worker.postMessage({ id, method, args }, transfer);
      this.emit();
    });
  }

  // Terminates the worker, rejecting everything in flight. The next call starts a fresh kernel.
  kill(error) {
    const err = error ?? new JobError('reset', 'The CAD kernel was restarted');
    try {
      this.worker?.terminate();
    } catch {
      /* already gone */
    }
    this.worker = null;
    this.ready = null;
    this.memoryBytes = null;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
    this.emit();
    for (const fn of this.resetListeners) fn(err);
  }

  cancel() {
    if (!this.pending.size) return false;
    this.kill(new JobError('cancelled', 'Cancelled'));
    return true;
  }
}
