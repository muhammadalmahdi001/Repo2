// What this device can safely do. Browsers only expose coarse hints, so limits are conservative.
// deviceMemory is capped at 8 GB and rounded by the browser; Safari and Firefox do not report it.
export const BYTES_PER_DOF = 9000; // measured budget for the current sparse-matrix solver; revisit when it changes

export function probeDevice(nav = globalThis.navigator ?? {}) {
  const ua = nav.userAgent ?? '';
  const mobile = nav.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/i.test(ua);
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac/i.test(ua)
          ? 'macOS'
          : /Linux|X11/i.test(ua)
            ? 'Linux'
            : 'Unknown';
  const reported = Number.isFinite(nav.deviceMemory) && nav.deviceMemory > 0 ? nav.deviceMemory : null;
  return {
    os,
    mobile: Boolean(mobile),
    cores: Number.isInteger(nav.hardwareConcurrency) && nav.hardwareConcurrency > 0 ? nav.hardwareConcurrency : 2,
    memoryGB: reported,
    memoryKnown: reported !== null,
  };
}

export function computeLimits(device) {
  const memoryGB = device.memoryGB ?? (device.mobile ? 2 : 4);
  const share = device.mobile ? 0.25 : 0.35;
  const budgetMB = Math.round(Math.min(Math.max(memoryGB * 1024 * share, 256), 3072));
  return {
    assumedMemoryGB: memoryGB,
    budgetMB,
    kernelTimeoutSec: device.mobile ? 120 : 60,
    solverTimeoutSec: device.mobile ? 300 : 900,
    maxFeaDofs: Math.floor((budgetMB * 1e6) / BYTES_PER_DOF),
    maxViewerTriangles: device.mobile ? 400_000 : 2_000_000,
    maxStlTriangles: device.mobile ? 600_000 : 3_000_000,
  };
}

export const CONSENT_VERSION = 1;
const KEY = 'cadbook.consent';

export function readConsent(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage.getItem(KEY));
    return value?.version === CONSENT_VERSION && value.granted === true ? value : null;
  } catch {
    return null;
  }
}

export function grantConsent(storage, device, limits, now = Date.now()) {
  const record = { version: CONSENT_VERSION, granted: true, at: now, device, limits };
  storage.setItem(KEY, JSON.stringify(record));
  return record;
}

export function revokeConsent(storage = globalThis.localStorage) {
  storage.removeItem(KEY);
}
