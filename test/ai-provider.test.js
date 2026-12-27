import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AIError,
  AIManager,
  CAPABILITIES,
  OFFLINE_MESSAGE,
  interpretWithFallback,
} from '../src/ai/provider.js';
import {
  ClaudeProvider,
  GeminiProvider,
  LocalProvider,
  OpenAIProvider,
  managerFromEnv,
} from '../src/ai/providers/index.js';
import { ENGINEERING_INTERPRETATION_PROMPT, SPEC_FORMAT_EXAMPLE } from '../src/ai/prompt.js';
import { interpret } from '../src/spec/interpret.js';
import { createApp } from '../server/index.js';

const SPEC = {
  project: 'p',
  part: { type: 'plate' },
  geometry: { width: 100, height: 50, thickness: 5 },
  material: { name: 'Steel' },
};
const reply = (json, status = 200) => ({ ok: status < 400, status, json: async () => json });
const recorder = (answer) => {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return typeof answer === 'function' ? answer(url, init) : answer;
  };
  return { fetcher, calls };
};

test('the copy prompt asks for UNKNOWN instead of guesses and ships a format that parses', () => {
  assert.match(ENGINEERING_INTERPRETATION_PROMPT, /Do not guess missing dimensions/);
  assert.match(ENGINEERING_INTERPRETATION_PROMPT, /"UNKNOWN"/);
  for (const word of [
    'tolerances',
    'fits',
    'surface finishes',
    'threads',
    'section details',
    'assembly relationships',
  ])
    assert.match(ENGINEERING_INTERPRETATION_PROMPT, new RegExp(word));
  const r = interpret(
    ENGINEERING_INTERPRETATION_PROMPT.slice(
      ENGINEERING_INTERPRETATION_PROMPT.indexOf('{\n  "project"'),
    ),
  );
  assert.equal(r.kind, 'json');
  assert.equal(r.validation.ok, true);
  assert.deepEqual(r.missing, []);
  assert.equal(SPEC_FORMAT_EXAMPLE.part.type, 'bracket');
});

test('each vendor builds its own request and reads its own reply', async () => {
  const oa = recorder(reply({ choices: [{ message: { content: JSON.stringify(SPEC) } }] }));
  const p1 = new OpenAIProvider({ apiKey: 'k1', fetcher: oa.fetcher });
  assert.equal((await p1.generate_engineering_spec('a plate')).spec.geometry.width, 100);
  assert.equal(oa.calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(oa.calls[0].headers.authorization, 'Bearer k1');
  assert.deepEqual(oa.calls[0].body.response_format, { type: 'json_object' });

  const ge = recorder(
    reply({ candidates: [{ content: { parts: [{ text: JSON.stringify(SPEC) }] } }] }),
  );
  const p2 = new GeminiProvider({ apiKey: 'k2', model: 'm', fetcher: ge.fetcher });
  assert.equal((await p2.generate_engineering_spec('a plate')).spec.geometry.height, 50);
  assert.match(ge.calls[0].url, /models\/m:generateContent$/);
  assert.equal(ge.calls[0].headers['x-goog-api-key'], 'k2');
  assert.ok(!ge.calls[0].url.includes('k2'), 'the key is a header, never in the URL');

  const cl = recorder(
    reply({ content: [{ type: 'text', text: `\`\`\`json\n${JSON.stringify(SPEC)}\n\`\`\`` }] }),
  );
  const p3 = new ClaudeProvider({ apiKey: 'k3', fetcher: cl.fetcher });
  assert.equal((await p3.generate_engineering_spec('a plate')).spec.geometry.thickness, 5);
  assert.equal(cl.calls[0].headers['x-api-key'], 'k3');
  assert.equal(cl.calls[0].headers['anthropic-version'], '2023-06-01');

  const lo = recorder(reply({ choices: [{ message: { content: JSON.stringify(SPEC) } }] }));
  const p4 = new LocalProvider({ baseUrl: 'http://127.0.0.1:1234/v1', fetcher: lo.fetcher });
  await p4.generate_engineering_spec('a plate');
  assert.equal(lo.calls[0].url, 'http://127.0.0.1:1234/v1/chat/completions');
});

test('drawings go to vision-capable providers as images', async () => {
  const cl = recorder(reply({ content: [{ type: 'text', text: JSON.stringify(SPEC) }] }));
  const p = new ClaudeProvider({ apiKey: 'k', fetcher: cl.fetcher });
  const r = await p.interpret_drawing([{ mime: 'image/png', data: 'AAAA' }]);
  assert.equal(r.spec.part.type, 'plate');
  assert.equal(cl.calls[0].body.messages[0].content[0].type, 'image');
  const text = new LocalProvider({ fetcher: cl.fetcher });
  await assert.rejects(
    () => text.interpret_drawing([{ mime: 'image/png', data: 'A' }]),
    (e) => e.code === 'unsupported',
  );
});

test('AI output is untrusted: made-up fields do not pass validation and suggestions are filtered', async () => {
  const bad = {
    ...SPEC,
    geometry: { width: -5, height: 'UNKNOWN', thickness: 5 },
    features: [{ type: 'warp-drive' }],
  };
  const p = new OpenAIProvider({
    apiKey: 'k',
    fetcher: recorder(reply({ choices: [{ message: { content: JSON.stringify(bad) } }] }))
      .fetcher,
  });
  const r = await p.generate_engineering_spec('x');
  assert.equal(r.validation.ok, false);
  assert.ok(r.missing.some((m) => m.path === 'geometry.height'));
  const s = new OpenAIProvider({
    apiKey: 'k',
    fetcher: recorder(
      reply({
        choices: [
          {
            message: {
              content: JSON.stringify({
                suggestions: [
                  { path: 'geometry.thickness', value: 12, reason: 'stiffer' },
                  { path: 'x', value: 'rm -rf' },
                  { path: 'y', value: -3 },
                ],
              }),
            },
          },
        ],
      }),
    ).fetcher,
  });
  assert.deepEqual(await s.suggest_modifications(SPEC, {}), [
    { path: 'geometry.thickness', value: 12, reason: 'stiffer' },
  ]);
});

test('every failure becomes OFFLINE with a clear message and nothing throws', async () => {
  const none = new AIManager({ providers: [new OpenAIProvider({})] });
  const a = await none.run('generate_engineering_spec', 'x');
  assert.deepEqual(
    [a.ok, a.offline, a.reason, a.message],
    [false, true, 'no-key', OFFLINE_MESSAGE],
  );
  const cases = [
    [() => reply({ error: { message: 'quota' } }, 429), 'quota'],
    [() => reply({ error: { message: 'bad key' } }, 401), 'auth'],
    [() => reply({ error: 'down' }, 503), 'provider'],
    [
      () => {
        throw new Error('ECONNREFUSED');
      },
      'network',
    ],
    [() => reply({ choices: [{ message: { content: 'not json at all' } }] }), 'bad-response'],
  ];
  for (const [answer, code] of cases) {
    const m = new AIManager({
      providers: [new OpenAIProvider({ apiKey: 'k', fetcher: recorder(answer).fetcher })],
    });
    const out = await m.run('generate_engineering_spec', 'a plate');
    assert.equal(out.offline, true, code);
    assert.equal(out.reason, code);
  }
  const hang = new OpenAIProvider({
    apiKey: 'k',
    timeoutMs: 20,
    fetcher: (url, init) =>
      new Promise((_, rej) =>
        init.signal.addEventListener('abort', () => rej(new Error('aborted'))),
      ),
  });
  const t = await new AIManager({ providers: [hang] }).run('generate_engineering_spec', 'x');
  assert.equal(t.reason, 'timeout');
});

test('with AI down the same request still becomes a specification (offline engineering mode)', async () => {
  const down = new AIManager({
    providers: [
      new OpenAIProvider({ apiKey: 'k', fetcher: recorder(() => reply({}, 503)).fetcher }),
    ],
  });
  const r = await interpretWithFallback(down, 'steel plate 100 x 50 x 5 mm with a 10 kN load');
  assert.equal(r.ai.used, false);
  assert.equal(r.ai.message, OFFLINE_MESSAGE);
  assert.equal(r.spec.geometry.width, 100);
  assert.equal(r.source.provider, 'offline-parser');
  const nokey = await interpretWithFallback(
    new AIManager({ providers: [new ClaudeProvider({})] }),
    'shaft 20 mm diameter 100 mm long',
  );
  assert.equal(nokey.ai.reason, 'no-key');
  assert.equal(nokey.spec.part.type, 'shaft');
  const up = new AIManager({
    providers: [
      new OpenAIProvider({
        apiKey: 'k',
        fetcher: recorder(reply({ choices: [{ message: { content: JSON.stringify(SPEC) } }] }))
          .fetcher,
      }),
    ],
  });
  assert.equal((await interpretWithFallback(up, 'anything')).ai.used, true);
});

test('capabilities, selection and environment setup', () => {
  assert.equal(CAPABILITIES.length, 9);
  const m = managerFromEnv({
    ANTHROPIC_API_KEY: 'a',
    AI_PROVIDER: 'claude',
    LOCAL_LLM_URL: 'http://127.0.0.1:1/v1',
  });
  assert.equal(m.selected, 'claude');
  assert.deepEqual(
    m.list().map((p) => p.id),
    ['gemini', 'openai', 'claude', 'local'],
  );
  assert.equal(managerFromEnv({ OPENAI_API_KEY: 'o' }).selected, 'openai');
  assert.throws(() => m.select('nope'), /Unknown AI provider/);
  assert.ok(!JSON.stringify(m.list()).includes('"a"'), 'listing never carries keys');
  for (const p of m.list()) assert.ok(!('apiKey' in p));
  assert.equal(new AIError('x', 'y').code, 'x');
});

// ---- the server route
const roots = [];
const servers = [];
after(async () => {
  for (const s of servers) s.close();
  for (const r of roots) await rm(r, { recursive: true, force: true });
});
async function start({ env = {}, fetcher } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cadbook-eng-'));
  roots.push(root);
  await mkdir(join(root, 'dist'), { recursive: true });
  await writeFile(join(root, 'dist', 'index.html'), '<!doctype html>');
  const made = await createApp({
    dist: join(root, 'dist'),
    dataDir: join(root, 'data'),
    env: { AUTH_SECRET: 's', ...env },
    aiFetcher: fetcher ?? (async () => reply({}, 503)),
  });
  servers.push(made.server);
  await new Promise((r) => made.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${made.server.address().port}`;
  const { token } = await (
    await fetch(`${url}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'e@example.com', password: 'correct horse', name: 'Eng' }),
    })
  ).json();
  const ask = (body, auth = true) =>
    fetch(`${url}/api/ai/interpret`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(auth ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  return { url, ask };
}

test('/api/ai/interpret works with no AI at all and never leaks keys', async () => {
  const s = await start({ env: { OPENAI_API_KEY: 'sk-secret-server-key' } });
  assert.equal((await s.ask({ text: 'x' }, false)).status, 401);
  const res = await s.ask({ text: 'steel plate 100 x 50 x 5 mm with a 10 kN load' });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(
    body.spec.geometry.width,
    100,
    'the AI answered 503, the deterministic reader took over',
  );
  assert.equal(body.ai.used, false);
  const config = await (await fetch(`${s.url}/api/config`)).text();
  assert.ok(!config.includes('sk-secret-server-key'));
  assert.ok(JSON.parse(config).engineering.providers.find((p) => p.id === 'openai').configured);
  assert.equal((await s.ask({ text: '' })).status, 400);
  assert.equal((await s.ask({ text: 'x'.repeat(20001) })).status, 413);
});

test('/api/ai/interpret uses a visitor-supplied key for one request only', async () => {
  const seen = [];
  const fetcher = async (url, init) => {
    seen.push({ url, headers: init.headers });
    return reply({ content: [{ type: 'text', text: JSON.stringify(SPEC) }] });
  };
  const s = await start({ fetcher });
  const res = await s.ask({ text: 'a plate', provider: 'claude', apiKey: 'sk-ant-visitor' });
  const body = await res.json();
  assert.equal(body.ai.used, true);
  assert.equal(seen[0].headers['x-api-key'], 'sk-ant-visitor');
  assert.ok(!JSON.stringify(body).includes('sk-ant-visitor'));
  assert.equal((await s.ask({ text: 'a plate', provider: 'local', apiKey: 'k' })).status, 400);
  const after = await (await s.ask({ text: 'shaft 20 mm diameter 100 mm long' })).json();
  assert.equal(after.ai.used, false, 'the key was not kept');
});
