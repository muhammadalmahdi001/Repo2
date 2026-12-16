import test from 'node:test';
import assert from 'node:assert/strict';
import { probeDevice, computeLimits, readConsent, grantConsent, revokeConsent, CONSENT_VERSION, BYTES_PER_DOF } from '../web/src/lib/device.js';

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
};

test('Android phone is recognised as mobile with reported memory', () => {
  const d = probeDevice({
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36',
    deviceMemory: 4,
    hardwareConcurrency: 8,
  });
  assert.deepEqual(d, { os: 'Android', mobile: true, cores: 8, memoryGB: 4, memoryKnown: true });
});

test('desktop browsers without deviceMemory get conservative defaults', () => {
  const d = probeDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', hardwareConcurrency: 10 });
  assert.equal(d.os, 'macOS');
  assert.equal(d.mobile, false);
  assert.equal(d.memoryKnown, false);
  assert.equal(computeLimits(d).assumedMemoryGB, 4);
  assert.equal(probeDevice({ userAgent: 'iPhone OS 17' }).os, 'iOS');
  assert.equal(probeDevice({}).cores, 2);
});

test('limits scale with memory, and phones get smaller shares than desktops', () => {
  const phone = computeLimits({ mobile: true, memoryGB: 2, cores: 8 });
  const desktop = computeLimits({ mobile: false, memoryGB: 8, cores: 8 });
  assert.equal(phone.budgetMB, 512);
  assert.equal(desktop.budgetMB, 2867);
  assert.ok(desktop.maxFeaDofs > phone.maxFeaDofs * 5);
  assert.equal(phone.maxFeaDofs, Math.floor((512 * 1e6) / BYTES_PER_DOF));
  assert.ok(phone.kernelTimeoutSec > desktop.kernelTimeoutSec);
  assert.equal(computeLimits({ mobile: true, memoryGB: 0.25 }).budgetMB, 256);
  assert.equal(computeLimits({ mobile: false, memoryGB: 64 }).budgetMB, 3072);
});

test('consent is stored per version and can be revoked', () => {
  const storage = memoryStorage();
  assert.equal(readConsent(storage), null);
  const device = { os: 'Android' };
  const record = grantConsent(storage, device, { budgetMB: 512 }, 1234);
  assert.equal(record.at, 1234);
  assert.equal(readConsent(storage).limits.budgetMB, 512);
  storage.setItem('cadbook.consent', JSON.stringify({ version: CONSENT_VERSION + 1, granted: true }));
  assert.equal(readConsent(storage), null);
  grantConsent(storage, device, {});
  revokeConsent(storage);
  assert.equal(readConsent(storage), null);
  storage.setItem('cadbook.consent', '{broken');
  assert.equal(readConsent(storage), null);
});
