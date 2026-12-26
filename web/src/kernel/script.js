// Runs a CAD program written by the AutoDraw assistant. Environment-neutral: the replicad module is
// passed in, so this runs in the kernel worker in the browser and in Node tests.
//
// SECURITY NOTE: the program is untrusted text from an AI model (or from a document it read). It runs
// only inside a Web Worker, which has no page, no cookies and no sign-in token, and the page's
// content-security-policy limits that worker's network access to this server. The names below are
// hidden from the program as a second layer; this is NOT a complete sandbox, so no secrets must ever
// be given to the worker.
const HIDDEN = [
  'self',
  'globalThis',
  'window',
  'document',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'importScripts',
  'postMessage',
  'indexedDB',
  'localStorage',
  'sessionStorage',
  'caches',
  'navigator',
  'Worker',
  'SharedWorker',
  'BroadcastChannel',
  'require',
  'process',
];

export const LIMITS = { maxParts: 300, maxCodeChars: 60_000_000 };

// replicad's translate/rotate/mirror/scale destroy the shape they are called on, so a program that
// reuses a blade or a bolt in a loop fails with "This object has been deleted". Programs are written
// as if shapes were values, so these methods are made to work on a copy instead. The extra copies are
// released when the kernel worker is restarted, which the page does for every run.
export function installValueSemantics(R) {
  const proto = R.Shape?.prototype;
  if (!proto || proto.__valueSemantics) return;
  for (const name of [
    'translate',
    'translateX',
    'translateY',
    'translateZ',
    'rotate',
    'mirror',
    'scale',
  ]) {
    const original = proto[name];
    if (typeof original === 'function') {
      proto[name] = function (...args) {
        return original.apply(this.clone(), args);
      };
    }
  }
  Object.defineProperty(proto, '__valueSemantics', { value: true });
}

const clean = (v, max) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, max);

export function compile(code) {
  const source = String(code ?? '');
  if (!source.trim()) throw new Error('There is no CAD program to run');
  if (source.length > LIMITS.maxCodeChars)
    throw new Error(`The CAD program is too long (limit ${LIMITS.maxCodeChars} characters)`);
  try {
    return new Function('R', ...HIDDEN, `"use strict";\n${source}`);
  } catch (error) {
    throw new Error(`The CAD program has a syntax error: ${error.message}`);
  }
}

function toPart(R, item, index) {
  const base = item && typeof item === 'object' && !R.isShape3D(item) ? item : { shape: item };
  const shape = base.shape;
  const label = base.name ? `"${clean(base.name, 40)}"` : `part ${index + 1}`;
  if (!shape || typeof shape !== 'object')
    throw new Error(
      `${label} has no shape. Each part needs a 3D shape, for example { name: 'Body', shape: body }.`,
    );
  if (shape instanceof R.Sketch || shape instanceof R.Drawing || shape instanceof R.DrawingPen)
    throw new Error(
      `${label} is a 2D sketch. Turn it into a solid first with .extrude(height) or .revolve().`,
    );
  if (!R.isShape3D(shape))
    throw new Error(
      `${label} is not a 3D solid (got ${shape.constructor?.name ?? typeof shape}).`,
    );
  const qty = Number.isInteger(base.qty) && base.qty > 0 && base.qty < 100000 ? base.qty : 1;
  return {
    name: clean(base.name, 60) || `Part ${index + 1}`,
    shape,
    qty,
    material: clean(base.material, 60),
    hidden: base.hidden === true,
  };
}

// Returns { title, material, notes, parts: [{ name, shape, qty, material, hidden }] }.
export function runScript(R, code) {
  installValueSemantics(R);
  const fn = compile(code);
  let value;
  try {
    value = fn(R, ...HIDDEN.map(() => undefined));
  } catch (error) {
    throw new Error(`The CAD program stopped with an error: ${error?.message ?? error}`);
  }
  if (value === undefined || value === null)
    throw new Error(
      'The CAD program did not return anything. End it with: return { title, parts: [{ name, shape }] }',
    );
  let meta = {};
  let items;
  if (Array.isArray(value)) items = value;
  else if (value && typeof value === 'object' && Array.isArray(value.parts)) {
    meta = value;
    items = value.parts;
  } else items = [value];
  if (!items.length) throw new Error('The CAD program returned no parts');
  if (items.length > LIMITS.maxParts)
    throw new Error(`Too many parts (${items.length}); the limit is ${LIMITS.maxParts}`);
  return {
    title: clean(meta.title, 80) || 'Untitled design',
    material: clean(meta.material, 80),
    notes: clean(meta.notes, 500),
    parts: items.map((item, i) => toPart(R, item, i)),
  };
}
