import test from 'node:test';
import assert from 'node:assert/strict';
import { objectReader, streamPlan } from '../server/plan.js';

const sse = (...deltas) =>
  new Response(deltas.map((d) => `data: ${JSON.stringify(d)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
const delta = (value) => ({ choices: [{ delta: value }] });
const env = { OPENROUTER_API_KEY: 'k' };
const box = { op: 'add', shape: 'box', at: [0, 0, 0], size: [1, 1, 1] };

test('objects are read across chunks, with braces inside text', () => {
  const found = [];
  const read = objectReader((v) => found.push(v));
  for (const ch of '```\n{"a":"}{\\"","b":{"c":1}}\n{"d":2}') read(ch);
  assert.deepEqual(found, [{ a: '}{"', b: { c: 1 } }, { d: 2 }]);
});

test('thinking and each part are sent as they arrive', async () => {
  const events = [];
  const fetcher = async () =>
    sse(
      delta({ reasoning: 'the base first' }),
      delta({ content: '{"title":"Jig","thinking":"two parts"}\n' }),
      delta({ content: JSON.stringify({ part: 'Base', thinking: 't', steps: [box] }) }),
      delta({ content: JSON.stringify({ part: 'Pin', steps: [box] }) }),
      delta({ content: '{"done":true,"message":"ok","notes":[]}' }),
    );
  await streamPlan({ request: 'a jig' }, (e) => events.push(e), env, fetcher);
  assert.deepEqual(events.filter((e) => e.type !== 'writing').map((e) => e.type), ['thinking', 'title', 'part', 'part', 'done']);
  assert.equal(events.find((e) => e.type === 'part').steps[0].part, 'Base');
});

test('a 200 answer with no text is retried without reasoning', async () => {
  const bodies = [];
  const events = [];
  const fetcher = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return bodies.length === 1
      ? sse(delta({ reasoning: 'long thought' }))
      : sse(delta({ content: JSON.stringify({ title: 'P', steps: [{ ...box, part: 'Plate' }] }) }));
  };
  await streamPlan({ request: 'a plate' }, (e) => events.push(e), env, fetcher);
  assert.deepEqual(bodies[1].reasoning, { enabled: false });
  assert.equal(events.at(-1).type, 'done');
});

test('the reason inside a 200 answer is reported, not the number 200', async () => {
  const fetcher = async () => sse({ error: { message: 'Provider overloaded' } });
  await assert.rejects(streamPlan({ request: 'x' }, () => {}, env, fetcher), /Provider overloaded/);
});
