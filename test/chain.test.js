import test from 'node:test';
import assert from 'node:assert/strict';
import { Assistant, fitTurns, TURN_BUDGET } from '../server/ai.js';
import { stagedPrefix } from '../src/staged.js';

const enc = new TextEncoder();
const sse = (events) => ({
  ok: true,
  status: 200,
  body: (async function* () {
    for (const e of events)
      yield enc.encode(`data: ${JSON.stringify({ choices: [{ delta: e }] })}\n`);
  })(),
});
const REPLY = JSON.stringify({ message: 'Made it.', script: 'return R.makeBaseBox(1, 1, 1);' });
const ask = (a, text = 'a plate') =>
  a.autodraw({ userId: 'u', messages: [{ role: 'user', content: text }], onDelta: () => {} });

test('Groq alone switches the assistant on', () => {
  const a = new Assistant({ groq: { key: 'g' } });
  assert.equal(a.enabled, true);
  assert.equal(a.info().provider, 'groq');
});

test('a model that stops hands its saved thinking to the next model', async () => {
  const calls = [];
  const fetcher = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    if (url.startsWith('https://sb.example')) {
      return {
        ok: true,
        status: 200,
        body: (async function* () {
          yield enc.encode(
            `data: ${JSON.stringify({ choices: [{ delta: { reasoning: 'THINK-ONE ' } }] })}\n`,
          );
          throw new Error('connection lost');
        })(),
      };
    }
    return sse([{ content: REPLY }]);
  };
  const a = new Assistant({
    deepseek: { key: 'd', base: 'https://sb.example/v1' },
    groq: { key: 'g', models: 'm-one' },
    fetcher,
  });
  const out = await ask(a);
  assert.equal(out.script, 'return R.makeBaseBox(1, 1, 1);');
  const second = calls.at(-1);
  assert.match(second.url, /api\.groq\.com/);
  assert.match(second.body.messages[0].content, /SAVED THINKING[\s\S]*THINK-ONE/);
  assert.equal(second.body.reasoning_effort, 'low');
});

test('thinking that never turns into a program is stopped and the model is asked to write', async () => {
  process.env.THINK_LIMIT_CHARS = '500';
  try {
    const calls = [];
    const fetcher = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      if (calls.length > 1) return sse([{ content: REPLY }]);
      return {
        ok: true,
        status: 200,
        body: (async function* () {
          for (;;) {
            if (init.signal.aborted) throw init.signal.reason;
            yield enc.encode(
              `data: ${JSON.stringify({ choices: [{ delta: { reasoning: 'x'.repeat(100) } }] })}\n`,
            );
            await new Promise((r) => setTimeout(r, 1));
          }
        })(),
      };
    };
    const a = new Assistant({ deepseek: { key: 'd', base: 'https://sb.example/v1' }, fetcher });
    const out = await ask(a);
    assert.equal(out.script, 'return R.makeBaseBox(1, 1, 1);');
    assert.deepEqual(calls[1].reasoning, { enabled: false });
    assert.match(calls[1].messages[0].content, /SAVED THINKING[\s\S]*xxxx/);
  } finally {
    delete process.env.THINK_LIMIT_CHARS;
  }
});

test('thinking saved by the page is passed on after a Stop', async () => {
  let system = '';
  const fetcher = async (url, init) => {
    system = JSON.parse(init.body).messages[0].content;
    return sse([{ content: REPLY }]);
  };
  const a = new Assistant({ groq: { key: 'g', models: 'm-one' }, fetcher });
  await a.autodraw({
    userId: 'u',
    messages: [{ role: 'user', content: 'a plate' }],
    thoughts: 'EARLIER-NOTES',
    onDelta: () => {},
  });
  assert.match(system, /EARLIER-NOTES/);
});

test('long earlier messages are not cut to 4000 characters and the first message is kept', () => {
  const spec = `spec ${'a'.repeat(50_000)}`;
  const chat = [{ role: 'user', content: spec }];
  for (let i = 0; i < 14; i++)
    chat.push({ role: i % 2 ? 'user' : 'assistant', content: `turn ${i}` });
  chat.push({ role: 'user', content: 'Fix the program.' });
  const turns = fitTurns(chat);
  assert.equal(turns[0].content, spec);
  assert.equal(turns.at(-1).content, 'Fix the program.');
  assert.ok(turns.length <= 12);
  const long = fitTurns([
    { role: 'user', content: 'b'.repeat(TURN_BUDGET) },
    { role: 'assistant', content: 'c'.repeat(9000) },
    { role: 'user', content: 'go' },
  ]);
  assert.ok(long[0].content.length > 4000);
  assert.equal(long[1].content.length, 4000);
});

test('a staged program is cut after the last finished part', () => {
  const program = [
    'const W = 10;',
    'const parts = [];',
    '// === PART: Base ===',
    'parts.push({ name: "Base", shape: R.makeBaseBox(W, W, W) });',
    '// === PART: Lid ===',
    'parts.push({ name: "Lid", sha',
  ].join('\n');
  const staged = stagedPrefix(program);
  assert.equal(staged.count, 1);
  assert.equal(staged.name, 'Base');
  assert.ok(!staged.code.includes('Lid'));
  assert.match(staged.code, /return \{ title: 'Drawing in progress', parts \};$/);
  assert.equal(stagedPrefix('const parts = [];\n// === PART: Only ==='), null);
  assert.equal(stagedPrefix('// === PART: A ===\n// === END ==='), null);
});
