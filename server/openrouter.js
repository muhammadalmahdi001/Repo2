// OpenRouter is CADbook's default model. If it fails, the earlier chain answers:
// DeepSeek (Sandbase), then NVIDIA, then Gemini. Loaded with `node --import`.
// The key is read from OPENROUTER_API_KEY on the server and is never stored in the repository.
import './kimi.js';
import { Assistant, AUTODRAW_PROMPT } from './ai.js';
import { deepseekStream } from './live.js';

const BASE = 'https://openrouter.ai/api/v1';
const fallback = Assistant.prototype.call;
const info = Assistant.prototype.info;
const enabled = Object.getOwnPropertyDescriptor(Assistant.prototype, 'enabled').get;

const apiKey = () => String(process.env.OPENROUTER_API_KEY ?? '').trim();
const modelName = () => process.env.OPENROUTER_MODEL || 'deepseek/deepseek-v4.1-flash';

Object.defineProperty(Assistant.prototype, 'enabled', {
  configurable: true,
  get() {
    return Boolean(apiKey()) || enabled.call(this);
  },
});

Assistant.prototype.info = function () {
  const base = info.call(this);
  return apiKey() ? { ...base, enabled: true, provider: 'openrouter', model: modelName() } : base;
};

Assistant.prototype.call = async function (messages, context, options = {}) {
  const key = apiKey();
  if (!key) return fallback.call(this, messages, context, options);
  const model = modelName();
  // Cap the reply so OpenRouter does not reserve credit for the model's full output limit.
  const fetcher = async (url, init) => {
    const res = await this.fetcher(url, { ...init, body: JSON.stringify({ ...JSON.parse(init.body), max_tokens: 16384 }) });
    if (!res.ok) console.error(`Draw: OpenRouter says: ${(await res.clone().text()).slice(0, 300)}`);
    return res;
  };
  options.onDelta?.('thinking', `Asking OpenRouter (${model})...\n`);
  try {
    const reply = await deepseekStream(
      { base: BASE, key, model },
      { system: `${AUTODRAW_PROMPT}\n\n${context}`, messages, onDelta: options.onDelta, signal: options.signal },
      fetcher,
    );
    console.log(`Draw: answered by OpenRouter ${model}`);
    return { reply, model };
  } catch (error) {
    console.error(`Draw: OpenRouter failed (${error.status ?? error.name})`);
    const others = this.deepseek.key || this.key || process.env.NVIDIA_API_KEY;
    if (options.signal?.aborted || !others) this.fail(error);
    options.onDelta?.('thinking', 'OpenRouter did not answer. Trying the backup models...\n');
    return fallback.call(this, messages, context, options);
  }
};

// Says in the server log whether OpenRouter accepts the key. The key itself is never printed.
export async function checkKey(fetcher = fetch, log = console.log) {
  if (!apiKey()) return log('OpenRouter: OPENROUTER_API_KEY is not set');
  try {
    const res = await fetcher(`${BASE}/key`, {
      headers: { authorization: `Bearer ${apiKey()}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return log(`OpenRouter: key rejected (${res.status})`);
    const { data } = await res.json();
    log(`OpenRouter: key accepted, default model ${modelName()}, limit remaining ${data?.limit_remaining ?? 'unlimited'}, free tier ${Boolean(data?.is_free_tier)}`);
  } catch (error) {
    log(`OpenRouter: could not check the key (${error.name})`);
  }
}

if (process.env.OPENROUTER_API_KEY) checkKey();

// Set OPENROUTER_SELFTEST=1 to draw one simple plate at startup and log the result.
export async function selfTest(assistant = new Assistant(), log = console.log) {
  const started = Date.now();
  const seconds = () => Math.round((Date.now() - started) / 1000);
  try {
    const messages = [{ role: 'user', content: 'A flat plate 100 x 60 x 10 mm with four 8 mm holes' }];
    const result = await assistant.autodraw({ userId: 'selftest', messages });
    log(`OpenRouter self-test: ${result.script ? 'valid drawing program' : 'NO drawing program'} from ${result.model} in ${seconds()} s`);
  } catch (error) {
    log(`OpenRouter self-test: failed after ${seconds()} s (${error.status ?? error.name}): ${error.message}`);
  }
}

if (process.env.OPENROUTER_SELFTEST === '1') selfTest();
