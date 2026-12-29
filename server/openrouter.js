// OpenRouter is CADbook's default model. If it fails or runs out, the next OpenRouter model, then
// DeepSeek (Sandbase), NVIDIA and Gemini continue from the work already done. Loaded with `node --import`.
// The key is read from OPENROUTER_API_KEY on the server and is never stored in the repository.
import { Assistant, AUTODRAW_PROMPT } from './ai.js';
import { deepseekStream } from './live.js';

const BASE = 'https://openrouter.ai/api/v1';
const fallback = Assistant.prototype.call;
const info = Assistant.prototype.info;
const enabled = Object.getOwnPropertyDescriptor(Assistant.prototype, 'enabled').get;

const apiKey = () => String(process.env.OPENROUTER_API_KEY ?? '').trim();
const modelName = () => process.env.OPENROUTER_MODEL || 'deepseek/deepseek-v4.1-flash';
// OPENROUTER_MODELS: optional comma-separated backups, tried in order after the main model.
const models = () => [...new Set([modelName(), ...String(process.env.OPENROUTER_MODELS ?? '').split(',').map((m) => m.trim()).filter(Boolean)])];
const maxTokens = () => Number(process.env.OPENROUTER_MAX_TOKENS) || 32000;

// Built-in drawing instructions, sent to every model with every request.
const RULES = `
DRAWING METHOD. These override anything above that allows simplifying or limits the calls.
Stages, in order:
1. List each requested part, feature, count and dimension once.
2. Fix the datum and axes; put all dimensions in named constants.
3. Base solids (extrude, revolve, loft, sweep).
4. Added material: bosses, ribs, webs.
5. Cuts: bores, holes, slots, keyways, pockets.
6. Patterns and repeated features, using loops.
7. Threads and gear teeth with true geometry (for example makeHelix and sweeps).
8. Fillets and chamfers last.
9. Place the parts of an assembly, one named entry each.
10. Check the list from stage 1 against the program.
FULL DETAIL: never simplify, omit, merge or use a placeholder. If something cannot be built, name it in "message".
NO INVENTION: use the dimensions given. Mark every value you had to choose as ASSUMED in "message"; if a missing value would change the design, ask instead (script null). Never invent standards, material properties, test results or API calls you are unsure exist. State only results that were supplied to you.
SAVE TOKENS: think briefly, do not restate the request or repeat finished reasoning, keep code compact.`;

const AUDIT = 'Check the program against every requirement: each part, feature, count and dimension. If nothing is missing, merged or simplified, reply with only OK. Otherwise reply with the same JSON format and the complete corrected program.';
const hasScript = (reply) => /"script"\s*:\s*"/.test(String(reply));
// A reply that starts a program but is not complete JSON was cut off.
function cutOff(reply) {
  if (!hasScript(reply)) return false;
  try {
    JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
    return false;
  } catch {
    return true;
  }
}

// Work from unfinished requests, so trying again later continues instead of starting over.
const unfinished = new Map();
const handoff = (notes) =>
  notes.thinking || notes.code
    ? `\n\nWORK ALREADY DONE by an earlier model on this same request. Do not redo it. Verify it briefly, keep what is right, fix what is wrong and finish. Reply with one complete JSON object from the start.\nREASONING SO FAR:\n${notes.thinking.slice(-12000)}\nPARTIAL REPLY:\n${notes.code.slice(0, 60000)}`
    : '';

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
  const id = JSON.stringify([messages, context]);
  const notes = unfinished.get(id) ?? { thinking: '', code: '' };
  const say = (line) => options.onDelta?.('thinking', `${line}\n`);
  // Shows the live stream and records it. Each model's partial reply replaces a shorter earlier one.
  const recorder = () => {
    let code = '';
    return (type, text) => {
      if (type === 'thinking') notes.thinking = (notes.thinking + text).slice(-20000);
      else if (type === 'code' && (code += text).length > notes.code.length) notes.code = code;
      options.onDelta?.(type, text);
    };
  };
  const withRules = () => `${RULES}\n\n${context}${handoff(notes)}`;
  const key = apiKey();
  const fetcher = async (url, init) => {
    const res = await this.fetcher(url, { ...init, body: JSON.stringify({ ...JSON.parse(init.body), max_tokens: maxTokens() }) });
    if (!res.ok) console.error(`Draw: OpenRouter says: ${(await res.clone().text()).slice(0, 300)}`);
    return res;
  };
  let failure = null;
  for (const model of key ? models() : []) {
    const system = `${AUTODRAW_PROMPT}\n${withRules()}`;
    const ask = (turns, onDelta) => deepseekStream({ base: BASE, key, model }, { system, messages: turns, onDelta, signal: options.signal }, fetcher);
    say(`Asking OpenRouter (${model})...`);
    try {
      let reply = await ask(messages, recorder());
      if (cutOff(reply)) throw new Error('the reply was cut off');
      if (hasScript(reply)) {
        say('Checking every part against your request...');
        try {
          const checked = await ask([...messages, { role: 'assistant', content: reply }, { role: 'user', content: AUDIT }]);
          if (hasScript(checked) && !cutOff(checked)) reply = checked;
        } catch (error) {
          if (options.signal?.aborted) throw error;
          console.error(`Draw: check pass failed (${error.status ?? error.name}); keeping the first program`);
        }
      }
      unfinished.delete(id);
      console.log(`Draw: answered by OpenRouter ${model}`);
      return { reply, model };
    } catch (error) {
      console.error(`Draw: OpenRouter ${model} failed (${error.status ?? error.name})`);
      failure = error;
      if (options.signal?.aborted) break;
      say(`${model} stopped. Passing its work to the next model...`);
    }
  }
  try {
    const others = this.deepseek.key || this.key || this.groq.key || this.nvidia.key;
    if (key && (options.signal?.aborted || !others)) this.fail(failure);
    const result = await fallback.call(this, messages, withRules(), { ...options, onDelta: recorder() });
    unfinished.delete(id);
    return result;
  } catch (error) {
    unfinished.set(id, notes);
    if (unfinished.size > 20) unfinished.delete(unfinished.keys().next().value);
    throw error;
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
