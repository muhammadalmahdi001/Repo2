// Runs one heavy job at a time on the visitor's own device, inside a disposable Web Worker.
// Enforces: explicit consent, a single running job, a time limit, a memory limit and cancel.
// Killing the worker is the only reliable way to stop WebAssembly or a tight solver loop.
export class JobError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export class ComputeManager {
  constructor({ createWorker, hasConsent = () => true, limits, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
    Object.assign(this, { createWorker, hasConsent, limits, now, setTimer, clearTimer });
    this.current = null;
    this.history = [];
    this.listeners = new Set();
    this.counter = 0;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this.state());
  }

  state() {
    const job = this.current && { ...this.current.info };
    return { busy: Boolean(job), job, history: this.history.slice(-20) };
  }

  get busy() {
    return Boolean(this.current);
  }

  cancel() {
    if (!this.current) return false;
    this.current.finish(new JobError('cancelled', 'Cancelled'));
    return true;
  }

  // kind selects the worker script; payload goes to it; returns the worker's result.
  run(kind, payload, { label = kind, timeoutMs = this.limits.solverTimeoutSec * 1000, memoryLimitMB = this.limits.budgetMB, transfer = [], onProgress } = {}) {
    if (!this.hasConsent()) return Promise.reject(new JobError('consent', 'Run-on-this-device permission has not been given'));
    if (this.current) return Promise.reject(new JobError('busy', `Another job is running: ${this.current.info.label}`));
    const id = ++this.counter;
    const info = { id, kind, label, startedAt: this.now(), progress: 0, message: 'Starting', memoryMB: null };
    return new Promise((resolve, reject) => {
      let worker;
      let timer;
      let done = false;
      const finish = (error, result) => {
        if (done) return;
        done = true;
        this.clearTimer(timer);
        try {
          worker?.terminate();
        } catch {
          /* worker already gone */
        }
        this.current = null;
        this.history.push({ id, kind, label, startedAt: info.startedAt, endedAt: this.now(), status: error ? error.code ?? 'error' : 'done', message: error?.message ?? null });
        this.emit();
        error ? reject(error) : resolve(result);
      };
      this.current = { info, finish };
      try {
        worker = this.createWorker(kind);
      } catch (error) {
        return finish(new JobError('worker', `Could not start a worker: ${error.message}`));
      }
      timer = this.setTimer(() => finish(new JobError('timeout', `Stopped after ${Math.round(timeoutMs / 1000)} s (time limit)`)), timeoutMs);
      worker.onmessage = ({ data }) => {
        if (data.type === 'progress') {
          info.progress = data.fraction ?? info.progress;
          info.message = data.message ?? info.message;
          onProgress?.(info);
          this.emit();
        } else if (data.type === 'memory') {
          info.memoryMB = data.bytes / 1048576;
          if (info.memoryMB > memoryLimitMB)
            finish(new JobError('memory', `Stopped: used ${Math.round(info.memoryMB)} MB, limit ${memoryLimitMB} MB. Use a coarser mesh or a smaller model.`));
          else this.emit();
        } else if (data.type === 'done') finish(null, data.result);
        else if (data.type === 'error') finish(new JobError(data.code ?? 'failed', data.message ?? 'Job failed'));
      };
      worker.onerror = (event) => finish(new JobError('failed', event?.message ?? 'The worker crashed (it may have run out of memory)'));
      worker.postMessage({ type: 'start', payload, limits: { memoryLimitMB, timeoutMs } }, transfer);
      this.emit();
    });
  }
}
