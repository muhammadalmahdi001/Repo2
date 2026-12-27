// Tells which solver this visit can use: the laptop start (server/local.js, answers /api/local), the
// laptop helper used from the hosted site, or only the browser.
const HELPER = 'http://127.0.0.1:8765';
const KEY = 'cadbook.laptopHelper';

// The helper is only looked for after a visit to ?laptop=1 (the Windows setup opens it), so other
// visitors never get a "allow local network access" question. ?laptop=0 turns it off.
function wantsHelper() {
  try {
    const asked = new URLSearchParams(globalThis.location?.search ?? '').get('laptop');
    if (asked === '1') globalThis.localStorage.setItem(KEY, '1');
    if (asked === '0') globalThis.localStorage.removeItem(KEY);
    return globalThis.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export async function detectDevice() {
  const android = /Android/i.test(globalThis.navigator?.userAgent ?? '');
  try {
    const res = await fetch('/api/local', { cache: 'no-store' });
    const info = res.ok ? await res.json() : null;
    if (info?.laptop) return { kind: 'laptop', solver: Boolean(info.solver) };
  } catch {
    /* no laptop server */
  }
  if (!android && wantsHelper()) {
    const solver = await fetch(`${HELPER}/materials`, { cache: 'no-store' }).then(
      (res) => res.ok,
      () => false
    );
    return { kind: 'laptop', solver };
  }
  return { kind: android ? 'android' : 'browser', solver: false };
}
