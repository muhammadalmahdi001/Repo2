// AutoDraw kernel worker: OpenCASCADE (WebAssembly) plus the CAD-program runner, off the main thread.
// It is separate from kernel.worker.js so the workspace kernel is untouched. The page keeps this worker
// only while the AutoDraw screen is open and restarts it for every run, which frees all its memory.
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import { initKernel } from './kernel.js';
import { AutoSession } from './autosession.js';

const ALLOWED = new Set([
  'runScript',
  'sheetData',
  'display',
  'measure',
  'exportStep',
  'exportStl',
  'dispose',
  'list',
  'memory',
]);
let session = null;

function buffers(value, found = new Set(), depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return found;
  if (ArrayBuffer.isView(value)) found.add(value.buffer);
  else if (Array.isArray(value)) value.forEach((v) => buffers(v, found, depth + 1));
  else Object.values(value).forEach((v) => buffers(v, found, depth + 1));
  return found;
}

self.onmessage = async ({ data: { id, method, args = [] } }) => {
  try {
    if (method === 'init') {
      if (!session) {
        await initKernel(opencascade, {
          locateFile: (file) => (file.endsWith('.wasm') ? wasmUrl : file),
        });
        session = new AutoSession();
      }
      self.postMessage({ id, ok: true, result: { ready: true }, mem: session.memory() });
      return;
    }
    if (!session) throw new Error('The CAD kernel is not started');
    if (!ALLOWED.has(method)) throw new Error(`Unknown kernel method ${method}`);
    const result = await session[method](...args);
    self.postMessage({ id, ok: true, result, mem: session.memory() }, [...buffers(result)]);
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message ?? String(error) });
  }
};
