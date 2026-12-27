// Adds NVIDIA's Kimi model between DeepSeek (first) and Gemini (last). Loaded with `node --import`.
// The key is read from NVIDIA_API_KEY on the server and is never stored in the repository.
import { Assistant, AUTODRAW_PROMPT } from './ai.js';
import { deepseekStream } from './live.js';

const BASE = 'https://integrate.api.nvidia.com/v1';
const original = Assistant.prototype.call;

// Gemini's ordinary call is silent until the end. This streams it, shows its thought summaries and code live,
// then hands the finished reply back in the shape the caller expects.
const liveGemini = (fetcher, onDelta) => async (url, init) => {
  const body = JSON.parse(init.body);
  body.generationConfig = { ...body.generationConfig, thinkingConfig: { includeThoughts: true } };
  const res = await fetcher(url.replace(':generateContent', ':streamGenerateContent?alt=sse'), { ...init, body: JSON.stringify(body) });
  if (!res.ok) {
    onDelta?.('thinking', `Gemini is unavailable (${res.status}).\n`);
    return res;
  }
  let text = '';
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      for (const part of JSON.parse(line.slice(5)).candidates?.[0]?.content?.parts ?? []) {
        if (!part.text) continue;
        if (part.thought) onDelta?.('thinking', part.text);
        else {
          text += part.text;
          onDelta?.('code', part.text);
        }
      }
    }
  }
  return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
};

// Streams the answer, so a long program is not cut off while the model is still writing it.
// Gives up only after 90 s of silence (or the helper's overall limit of 240 s).
async function kimi(self, messages, context, { signal, onDelta }) {
  const model = process.env.NVIDIA_MODEL || 'moonshotai/kimi-k3.1-pro';
  const idle = new AbortController();
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(new DOMException('no output for 90 s', 'TimeoutError')), 90_000);
  };
  // NVIDIA takes reasoning_effort, not the `reasoning` object, and needs room for a whole program.
  const fetcher = (url, init) => {
    const { reasoning, ...body } = JSON.parse(init.body);
    const think = /deepseek/i.test(model) ? { chat_template_kwargs: { thinking: true } } : {};
    return self.fetcher(url, { ...init, body: JSON.stringify({ ...body, ...think, reasoning_effort: 'low', max_tokens: 16384 }) });
  };
  alive();
  try {
    const reply = await deepseekStream(
      { base: BASE, key: process.env.NVIDIA_API_KEY.trim(), model },
      {
        system: `${AUTODRAW_PROMPT}\n\n${context}`,
        messages,
        signal: AbortSignal.any([idle.signal, ...(signal ? [signal] : [])]),
        onDelta: (...delta) => {
          alive();
          onDelta?.(...delta);
        },
      },
      fetcher,
    );
    return { reply, model };
  } finally {
    clearTimeout(timer);
  }
}

Assistant.prototype.call = async function call(messages, context, options = {}) {
  if (!process.env.NVIDIA_API_KEY) return original.call(this, messages, context, options);
  // The original method, limited to one provider by blanking the other's key.
  const only = (change) => original.call(Object.assign(Object.create(this), change), messages, context, options);
  const say = (line) => options.onDelta?.('thinking', `${line}\n`);
  if (this.deepseek.key) {
    say('Asking DeepSeek (Sandbase)...');
    try {
      return await only({ key: '' });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      say('DeepSeek on Sandbase did not answer.');
    }
  }
  say(`Asking NVIDIA (${process.env.NVIDIA_MODEL || 'Kimi'}). This can wait up to 90 seconds...`);
  try {
    const result = await kimi(this, messages, context, options);
    console.log(`Draw: answered by ${result.model}`);
    return result;
  } catch (error) {
    console.error(`Draw: NVIDIA failed (${error.status ?? error.name}): ${error.message.replace('DeepSeek', 'NVIDIA').slice(0, 160)}`);
    if (options.signal?.aborted || !this.key) this.fail(error);
  }
  say('NVIDIA did not answer. Asking Gemini...');
  // Gemini last. Overload (503) is usually brief, so wait and try once more before giving up.
  const gemini = () => only({ deepseek: { ...this.deepseek, key: '' }, fetcher: liveGemini(this.fetcher, options.onDelta) });
  try {
    return await gemini();
  } catch (error) {
    if (options.signal?.aborted) throw error;
    await new Promise((done) => setTimeout(done, Number(process.env.GEMINI_RETRY_MS ?? 15_000)));
    return gemini();
  }
};
