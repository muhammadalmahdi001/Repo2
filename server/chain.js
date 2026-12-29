// The model chain behind Draw: SandBase (DeepSeek) -> NVIDIA (Kimi) -> Groq -> Gemini.
// All of them share one "trail": the thinking and the program text written so far. When a model stops
// (error, silence, or thinking for too long without writing), the next one is handed the trail and
// continues from it instead of starting again. The browser keeps the trail too, so a Stop or a failed
// request does not lose it either.
import { chat } from '../src/ai.js';
import { deepseekStream } from './live.js';

export const STAGED = `

STAGED BUILD (the page draws each part as soon as you finish writing it). Write the program in this shape, even where the examples above return their parts directly:
1. Constants and helper functions first.
2. Then the line: const parts = [];
3. Then one block per component. Each block starts with a marker line  // === PART: <name> ===  and ends with  parts.push({ name, shape, qty, material, hidden });  A block may use only the constants and the blocks before it.
4. Last, a line  // === END ===  and then  return { title, material, notes, parts };
Write the blocks in the order they should be drawn, the main body first. Think briefly: decide the main sizes, then start writing the program at once and settle the small details while you write each block. Do not plan the whole design before writing.`;

export const RETRY_NEXT_MODEL = new Set([404, 429, 500, 503, 504]);
const TRAIL_MAX = 40_000;
const num = (v, fallback) => (Number(v) > 0 ? Number(v) : fallback);
const tail = (text, max) => (text.length > max ? `…${text.slice(-max)}` : text);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export const newTrail = (thinking = '') => ({
  thinking: tail(String(thinking ?? ''), TRAIL_MAX),
  code: '',
  prior: '',
});

export function handoff(trail) {
  const parts = [];
  if (trail.thinking.trim())
    parts.push(
      `YOUR SAVED THINKING ABOUT THIS REQUEST (an earlier attempt wrote it; continue from it, do not start again, do not repeat it):\n${tail(trail.thinking, TRAIL_MAX)}`,
    );
  if (trail.prior.trim())
    parts.push(
      `REPLY WRITTEN SO FAR (it may stop in the middle; continue the same program and give the COMPLETE JSON reply):\n${tail(trail.prior, 60_000)}`,
    );
  if (parts.length) parts.push('Stop thinking now and write the program.');
  return parts.join('\n\n');
}

// Gemini's normal call is silent until the end. This streams it, shows its thought summaries and the
// code live, then hands the finished reply back in the shape chat() expects.
export const liveGemini = (fetcher, onDelta) => async (url, init) => {
  const body = JSON.parse(init.body);
  body.generationConfig = {
    ...body.generationConfig,
    thinkingConfig: { includeThoughts: true },
  };
  const res = await fetcher(url.replace(':generateContent', ':streamGenerateContent?alt=sse'), {
    ...init,
    body: JSON.stringify(body),
  });
  if (!res.ok) return res;
  let text = '';
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      let data;
      try {
        data = JSON.parse(line.slice(5));
      } catch {
        continue;
      }
      for (const part of data.candidates?.[0]?.content?.parts ?? []) {
        if (!part.text) continue;
        if (part.thought) onDelta('thinking', part.text);
        else {
          text += part.text;
          onDelta('code', part.text);
        }
      }
    }
  }
  return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
};

// Rewrites the request body of the OpenAI-style providers. deepseekStream always sends a `reasoning`
// object first; a plain retry after a 400 has none and is left alone.
const tuned = (fetcher, tune, off) => (url, init) => {
  const body = JSON.parse(init.body);
  if (body.reasoning === undefined) return fetcher(url, init);
  const { reasoning, ...rest } = body;
  return fetcher(url, { ...init, body: JSON.stringify(tune(rest, off)) });
};

export function providers(a) {
  const list = [];
  const d = a.deepseek;
  if (d.key)
    list.push({
      name: 'SandBase',
      base: d.base,
      key: d.key,
      model: d.model,
      tune: (b, off) => ({
        ...b,
        reasoning: off ? { enabled: false } : { effort: process.env.SANDBASE_EFFORT || 'low' },
        max_tokens: 16384,
      }),
    });
  const n = a.nvidia;
  if (n.key)
    list.push({
      name: 'NVIDIA',
      base: n.base,
      key: n.key,
      model: n.model,
      tune: (b, off) => ({
        ...b,
        ...(/deepseek/i.test(n.model) ? { chat_template_kwargs: { thinking: !off } } : {}),
        ...(off ? {} : { reasoning_effort: 'low' }),
        max_tokens: 16384,
      }),
    });
  const g = a.groq;
  if (g.key)
    for (const model of g.models)
      list.push({
        name: `Groq ${model}`,
        base: g.base,
        key: g.key,
        model,
        tune: (b, off) => ({
          ...b,
          reasoning_effort: 'low',
          include_reasoning: !off,
          max_completion_tokens: 16384,
        }),
      });
  for (const p of list)
    p.run = ({ sig, onD, system, context, messages, off }) =>
      deepseekStream(
        { base: p.base, key: p.key, model: p.model },
        { system: `${system}\n\n${context}`, messages, onDelta: onD, signal: sig },
        tuned(a.fetcher, p.tune, off),
      );
  if (a.key)
    list.push({
      name: 'Gemini',
      model: a.models[0],
      run: async (ctx) => {
        try {
          return await geminiRun(a, ctx);
        } catch (error) {
          // Overload (503) is usually brief: wait and try once more before giving up.
          if (!ctx.live || ctx.sig.aborted || error.status !== 503) throw error;
          await sleep(Number(process.env.GEMINI_RETRY_MS ?? 15_000));
          return geminiRun(a, ctx);
        }
      },
    });
  return list;
}

async function geminiRun(a, { sig, onD, live, system, context, messages }) {
  const withSignal = (url, init) =>
    a.fetcher(url, {
      ...init,
      signal: AbortSignal.any([sig, ...(init.signal ? [init.signal] : [])]),
    });
  const fetcher = live ? liveGemini(withSignal, onD) : withSignal;
  let last = null;
  for (const model of a.models) {
    try {
      const { reply } = await chat(
        {
          provider: 'gemini',
          key: a.key,
          model,
          messages,
          context,
          system,
          json: true,
          temperature: 0.25,
        },
        fetcher,
      );
      return reply;
    } catch (error) {
      console.error(
        `Draw: Gemini ${model} failed (${error.status ?? error.name}): ${String(error.message).slice(0, 160)}`,
      );
      last = error;
      if (sig.aborted || !(RETRY_NEXT_MODEL.has(error.status) || error.name === 'TimeoutError'))
        break;
    }
  }
  throw last ?? new Error('Gemini is not set up');
}

async function attempt(p, { system, context, messages, trail, onDelta, signal, off }) {
  const stop = new AbortController();
  const sig = AbortSignal.any([stop.signal, ...(signal ? [signal] : [])]);
  const idle = num(process.env.AI_IDLE_MS, 90_000);
  const limit = num(process.env.THINK_LIMIT_CHARS, 12_000);
  let timer;
  let thought = 0;
  let budget = false;
  let wrote = false;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => stop.abort(new DOMException(`no output for ${idle / 1000} s`, 'TimeoutError')),
      idle,
    );
  };
  const onD = (type, text) => {
    alive();
    if (type === 'cut') return;
    if (type === 'thinking') {
      trail.thinking += text;
      if (trail.thinking.length > TRAIL_MAX * 2)
        trail.thinking = tail(trail.thinking, TRAIL_MAX);
      thought += text.length;
      if (!wrote && !off && thought > limit) {
        budget = true;
        stop.abort(new DOMException('thinking budget used', 'AbortError'));
      }
    } else {
      wrote = true;
      trail.code += text;
    }
    onDelta?.(type, text);
  };
  const carried = handoff(trail);
  if (carried) onDelta?.('note', 'Continuing from the saved thinking.');
  trail.code = '';
  alive();
  try {
    const reply = await p.run({
      sig,
      onD,
      live: Boolean(onDelta),
      system,
      context: carried ? `${context}\n\n${carried}` : context,
      messages,
      off,
    });
    return { reply, model: p.model };
  } catch (error) {
    if (budget) error.thinkBudget = true;
    if (trail.code.length > 200) trail.prior = trail.code;
    if (wrote) onDelta?.('restart', '');
    trail.code = '';
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function runChain(
  a,
  messages,
  context,
  { system, onDelta, signal, trail = newTrail() } = {},
) {
  const note = (line) => onDelta?.('note', line);
  const list = providers(a);
  let last = null;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    for (const off of [false, true]) {
      try {
        note(`Asking ${p.name}${off ? ' to write the program now' : ''}...`);
        return await attempt(p, { system, context, messages, trail, onDelta, signal, off });
      } catch (error) {
        last = error;
        if (signal?.aborted) throw error;
        console.error(
          `Draw: ${p.name} failed (${error.status ?? error.name}): ${String(error.message).slice(0, 160)}`,
        );
        if (error.thinkBudget && !off) {
          note(`${p.name} thought for a long time without writing. Its thinking is saved.`);
          continue;
        }
        note(
          `${p.name} did not answer.${list[i + 1] ? ` Handing the saved thinking to ${list[i + 1].name}.` : ''}`,
        );
        break;
      }
    }
  }
  return a.fail(last);
}
