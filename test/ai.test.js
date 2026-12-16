import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chat } from '../src/ai.js';

const ask = { key: 'k', model: 'm', messages: [{ role: 'user', content: 'hi' }] };
const reply = (data) => async () => ({ ok: true, json: async () => data });

test('reads replies from both providers', async () => {
  const gemini = reply({ candidates: [{ content: { parts: [{ text: 'a' }] } }] });
  const deepseek = reply({ choices: [{ message: { content: 'b' } }] });
  assert.equal((await chat({ ...ask, provider: 'gemini' }, gemini)).reply, 'a');
  assert.equal((await chat({ ...ask, provider: 'deepseek' }, deepseek)).reply, 'b');
});

test('rejects a missing key and an unsafe model name', async () => {
  await assert.rejects(chat({ ...ask, provider: 'gemini', key: '' }), /key/);
  await assert.rejects(chat({ ...ask, provider: 'gemini', model: '../x' }), /model/);
});
