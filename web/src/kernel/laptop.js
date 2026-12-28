// Same call() interface as KernelClient, but the paired laptop does the building. Anything the laptop
// did not send, and every run while it is offline, uses the browser kernel.
export async function laptopApi(path, body, method = body ? 'POST' : 'GET') {
  const token = JSON.parse(localStorage.getItem('cadbook.session') || '{}').token;
  const res = await fetch(`/api/laptop/${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

// The AI's plan arrives one JSON object per line; onEvent is awaited, so parts are sent in order.
export async function planStream(body, signal, onEvent) {
  const token = JSON.parse(localStorage.getItem('cadbook.session') || '{}').token;
  const res = await fetch('/api/laptop/plan', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `The server could not plan the drawing (${res.status}).`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) if (line) await onEvent(JSON.parse(line));
  }
}

const revive = (key, v) =>
  v?.$array ? new globalThis[v.$array](Uint8Array.from(atob(v.data), (c) => c.charCodeAt(0)).buffer) : v;

async function build(script, stopped) {
  const { id } = await laptopApi('jobs', { type: 'draw', script });
  for (;;) {
    await new Promise((done) => setTimeout(done, 1500));
    if (stopped()) throw new Error('Cancelled');
    const { job, online } = await laptopApi('status');
    if (job?.id !== id) throw new Error('The laptop job was lost. Try again.');
    if (job.status === 'failed') throw new Error(job.progress);
    if (job.status === 'done') return (await laptopApi(`files/${id}.json`)).result;
    if (job.status === 'queued' && !online) throw new Error('The laptop went offline. Try again.');
  }
}

export class LaptopKernel {
  constructor(browser) {
    this.browser = browser;
    this.made = null;
    this.script = '';
    this.local = false; // true once the browser kernel holds the current design
    this.stopped = false;
  }

  async call(method, args = [], options) {
    if (method === 'runScript') {
      this.script = args[0];
      this.made = null;
      this.local = false;
      const online = await laptopApi('status').then((s) => s.online, () => false);
      if (online) {
        const { model } = await build(this.script, () => this.stopped);
        // An agent installed before this version sends no model: build in the browser instead.
        if (model) {
          this.made = JSON.parse(model, revive);
          return this.made.design;
        }
      }
      this.local = true;
      return this.browser.call(method, args, options);
    }
    if (this.made) {
      if (method === 'display') return this.made.display[args[0]];
      if (method === 'sheetData') return this.made.sheet;
      if (method === 'exportStep') return new TextEncoder().encode(this.made.step).buffer;
      if (method === 'exportStl') return Uint8Array.from(atob(this.made.stl), (c) => c.charCodeAt(0)).buffer;
    }
    if (!this.local) {
      await this.browser.call('runScript', [this.script], options);
      this.local = true;
    }
    return this.browser.call(method, args, options);
  }

  kill(error) {
    this.stopped = true;
    this.browser.kill(error);
  }

  cancel() {
    this.stopped = true;
    laptopApi('jobs', null, 'DELETE').catch(() => {});
    return this.browser.cancel();
  }

  subscribe(fn) {
    return this.browser.subscribe(fn);
  }

  onReset(fn) {
    return this.browser.onReset(fn);
  }
}
