import test from 'node:test';
import assert from 'node:assert/strict';

delete process.env.OPENROUTER_API_KEY;
delete process.env.NVIDIA_API_KEY;
const { Assistant } = await import('../server/ai.js');
await import('../server/openrouter.js');

const stream = (text) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n`);

test('OpenRouter is used first when its key is set', async (t) => {
  process.env.OPENROUTER_API_KEY = 'test-key';
  t.after(() => delete process.env.OPENROUTER_API_KEY);
  const urls = [];
  const a = new Assistant({ deepseek: { key: 'd' }, fetcher: async (url) => (urls.push(url), stream('ok')) });
  assert.equal(a.info().provider, 'openrouter');
  assert.equal((await a.call([{ role: 'user', content: 'hi' }], '')).reply, 'ok');
  assert.deepEqual(urls, ['https://openrouter.ai/api/v1/chat/completions']);
});

test('the backup answers when OpenRouter fails', async (t) => {
  process.env.OPENROUTER_API_KEY = 'test-key';
  t.after(() => delete process.env.OPENROUTER_API_KEY);
  const fetcher = async (url) => (url.includes('openrouter') ? new Response('', { status: 402 }) : stream('backup'));
  const a = new Assistant({ deepseek: { key: 'd' }, fetcher });
  assert.equal((await a.call([{ role: 'user', content: 'hi' }], '')).reply, 'backup');
});
