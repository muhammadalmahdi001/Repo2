// Adds NVIDIA's Kimi model between DeepSeek (first) and Gemini (last). Loaded with `node --import`.
// The key is read from NVIDIA_API_KEY on the server and is never stored in the repository.
import { Assistant, AUTODRAW_PROMPT } from './ai.js';

const URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const original = Assistant.prototype.call;

async function kimi(self, messages, context, signal) {
  const timeout = AbortSignal.timeout(120_000);
  const model = process.env.NVIDIA_MODEL || 'moonshotai/kimi-k3.1-pro';
  const res = await self.fetcher(URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.NVIDIA_API_KEY.trim()}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: `${AUTODRAW_PROMPT}\n\n${context}` }, ...messages],
      max_tokens: 16384,
      reasoning_effort: 'low',
      stream: false,
    }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw Object.assign(new Error(`Kimi returned ${res.status}`), { status: res.status });
  const reply = (await res.json()).choices?.[0]?.message?.content;
  if (!reply) throw new Error('Kimi sent an empty reply');
  return { reply, model };
}

Assistant.prototype.call = async function call(messages, context, options = {}) {
  if (!process.env.NVIDIA_API_KEY) return original.call(this, messages, context, options);
  // The original method, limited to one provider by blanking the other's key.
  const only = (change) => original.call(Object.assign(Object.create(this), change), messages, context, options);
  if (this.deepseek.key) {
    try {
      return await only({ key: '' });
    } catch (error) {
      if (options.signal?.aborted) throw error;
    }
  }
  try {
    const result = await kimi(this, messages, context, options.signal);
    console.log(`Draw: answered by ${result.model}`);
    return result;
  } catch (error) {
    console.error(`Draw: Kimi failed (${error.status ?? error.name}): ${error.message.slice(0, 160)}`);
    if (options.signal?.aborted || !this.key) this.fail(error);
  }
  return only({ deepseek: { ...this.deepseek, key: '' } });
};
