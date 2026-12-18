// Kernel Web Worker. Runs OpenCASCADE (WebAssembly) off the main thread so the page stays responsive.
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import { initKernel, Session } from './kernel.js';

const ALLOWED = new Set(['primitive', 'importStep', 'importStl', 'stlToSolid', 'display', 'measure', 'faceInfo', 'edgeInfo', 'relation', 'section', 'exportStep', 'exportStl', 'dispose', 'list', 'memory', 'buildModel']);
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
        await initKernel(opencascade, { locateFile: (file) => (file.endsWith('.wasm') ? wasmUrl : file) });
        session = new Session();
      }
      self.postMessage({ id, ok: true, result: { ready: true }, mem: session.memory() });
      return;
    }
    if (!session) throw new Error('The CAD kernel is not started');
    if (!ALLOWED.has(method)) throw new Error(`Unknown kernel method ${method}`);
    const result = await session[method](...args);
    // Mesh bodies keep their arrays inside the session, so those are copied rather than transferred.
    const transfer = method === 'display' && result.kind === 'mesh' ? [] : [...buffers(result)];
    self.postMessage({ id, ok: true, result, mem: session.memory() }, transfer);
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message ?? String(error) });
  }
};
