// Tells a laptop run (server/local.js, with the Python solver) from the browser-only app
// (Android, Render). Only the laptop start answers /api/local; everywhere else it is a 404.
export async function detectDevice() {
  const android = /Android/i.test(globalThis.navigator?.userAgent ?? '');
  try {
    const res = await fetch('/api/local', { cache: 'no-store' });
    const info = res.ok ? await res.json() : null;
    if (info?.laptop) return { kind: 'laptop', solver: Boolean(info.solver) };
  } catch {
    /* no laptop server: stay in browser mode */
  }
  return { kind: android ? 'android' : 'browser', solver: false };
}
