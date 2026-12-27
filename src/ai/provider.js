// AI provider abstraction. The rest of the application talks to AIManager, never to one vendor.
// Everything an AI returns is untrusted text: specifications still go through interpret()/validateSpec,
// and numbers always come from the deterministic engine. If a provider is missing, unreachable, out of
// quota or slow, AIManager reports OFFLINE and the caller keeps working without it.
import { SYSTEM_PROMPTS } from './prompt.js';
import { interpret } from '../spec/interpret.js';

export const OFFLINE_MESSAGE =
  'AI unavailable — Engineering CAD mode remains fully operational.';

export class AIError extends Error {
  constructor(code, message, { status = null, retryable = false } = {}) {
    super(message);
    this.code = code; // 'no-key' | 'network' | 'timeout' | 'quota' | 'auth' | 'bad-response' | 'unsupported' | 'provider'
    this.status = status;
    this.retryable = retryable;
  }
}

export const CAPABILITIES = [
  'interpret_text',
  'interpret_drawing',
  'extract_dimensions',
  'extract_requirements',
  'generate_engineering_spec',
  'review_design',
  'suggest_modifications',
  'explain_simulation',
  'generate_documentation',
];

const classify = (status) =>
  status === 401 || status === 403
    ? 'auth'
    : status === 429
      ? 'quota'
      : status === 408 || status === 504
        ? 'timeout'
        : 'provider';

// Shared HTTP call with a time limit. Vendors only describe the request and read the reply.
export async function postJson(
  fetcher,
  url,
  { headers = {}, body, timeoutMs = 30000, signal } = {},
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  signal?.addEventListener('abort', () => controller.abort(), { once: true });
  let res;
  try {
    res = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (e) {
    if (controller.signal.aborted)
      throw new AIError(
        'timeout',
        `The AI provider did not answer within ${Math.round(timeoutMs / 1000)} s`,
        { retryable: true },
      );
    throw new AIError('network', 'The AI provider could not be reached', { retryable: true });
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const code = classify(res.status);
    throw new AIError(
      code,
      data?.error?.message ?? data?.error ?? `The AI provider answered ${res.status}`,
      {
        status: res.status,
        retryable: code === 'quota' || code === 'timeout' || res.status >= 500,
      },
    );
  }
  if (data === null)
    throw new AIError('bad-response', 'The AI provider sent something that is not JSON');
  return data;
}

// Base class: a vendor implements complete(); the engineering capabilities are built on it once.
export class AIProvider {
  constructor({
    id,
    label,
    model,
    apiKey = null,
    temperature = 0.1,
    fetcher = globalThis.fetch,
    timeoutMs = 30000,
    vision = false,
  } = {}) {
    Object.assign(this, { id, label, model, apiKey, temperature, fetcher, timeoutMs, vision });
  }

  get configured() {
    return Boolean(this.apiKey);
  }

  info() {
    return {
      id: this.id,
      label: this.label,
      model: this.model,
      configured: this.configured,
      vision: this.vision,
      capabilities: this.vision
        ? CAPABILITIES
        : CAPABILITIES.filter((c) => c !== 'interpret_drawing'),
    };
  }

  // eslint-disable-next-line no-unused-vars
  async complete({ system, user, json = false, images = [], signal }) {
    throw new AIError('unsupported', `${this.label} does not implement complete()`);
  }

  requireKey() {
    if (!this.configured) throw new AIError('no-key', `${this.label} has no API key`);
  }

  async json(system, user, images) {
    const text = await this.complete({ system, user, json: true, images });
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
    const raw = (fence ? fence[1] : text).trim();
    try {
      return JSON.parse(raw);
    } catch {
      const a = raw.indexOf('{');
      const b = raw.lastIndexOf('}');
      if (a >= 0 && b > a)
        try {
          return JSON.parse(raw.slice(a, b + 1));
        } catch {
          /* fall through */
        }
      throw new AIError('bad-response', 'The AI did not return valid JSON');
    }
  }

  async interpret_text(text) {
    return this.generate_engineering_spec(text);
  }

  // Returns a specification result built by the deterministic validator from the AI's JSON.
  async generate_engineering_spec(text) {
    const raw = await this.json(SYSTEM_PROMPTS.interpret, `Request:\n${text}`);
    const result = interpret(JSON.stringify(raw));
    result.source = { provider: this.id, model: this.model };
    return result;
  }

  async interpret_drawing(images, note = '') {
    if (!this.vision) throw new AIError('unsupported', `${this.label} cannot read images`);
    const raw = await this.json(
      SYSTEM_PROMPTS.interpret,
      `Convert the attached engineering drawing into the specification. ${note}`,
      images,
    );
    const result = interpret(JSON.stringify(raw));
    result.source = { provider: this.id, model: this.model };
    return result;
  }

  async extract_dimensions(text) {
    const r = await this.generate_engineering_spec(text);
    return { geometry: r.spec.geometry, features: r.spec.features, missing: r.missing };
  }

  async extract_requirements(text) {
    const r = await this.generate_engineering_spec(text);
    return {
      requirements: r.spec.requirements,
      loads: r.spec.loads,
      constraints: r.spec.constraints,
      analysis: r.spec.analysis,
    };
  }

  async review_design(spec, evaluation) {
    return this.complete({
      system: SYSTEM_PROMPTS.review,
      user: JSON.stringify({ spec: { ...spec, provenance: undefined }, evaluation }),
    });
  }

  async suggest_modifications(spec, evaluation) {
    const raw = await this.json(
      SYSTEM_PROMPTS.suggest,
      JSON.stringify({ spec: { ...spec, provenance: undefined }, evaluation }),
    );
    // Suggestions are data: keep only well-formed ones that point at a numeric field that exists.
    const list = Array.isArray(raw?.suggestions) ? raw.suggestions : [];
    return list
      .filter((s) => typeof s?.path === 'string' && Number.isFinite(s.value) && s.value > 0)
      .slice(0, 10)
      .map((s) => ({
        path: s.path,
        value: s.value,
        reason: String(s.reason ?? '').slice(0, 300),
      }));
  }

  async explain_simulation(results) {
    return this.complete({ system: SYSTEM_PROMPTS.explain, user: JSON.stringify(results) });
  }

  async generate_documentation(spec, evaluation) {
    return this.complete({
      system: SYSTEM_PROMPTS.document,
      user: JSON.stringify({ spec: { ...spec, provenance: undefined }, evaluation }),
    });
  }
}

// Holds the configured providers, picks one, and turns every failure into an OFFLINE outcome.
export class AIManager {
  constructor({ providers = [], selected = null } = {}) {
    this.providers = new Map(providers.map((p) => [p.id, p]));
    this.selected = selected ?? providers[0]?.id ?? null;
    this.last = null;
  }

  register(provider) {
    this.providers.set(provider.id, provider);
    this.selected ??= provider.id;
    return this;
  }

  list() {
    return [...this.providers.values()].map((p) => ({
      ...p.info(),
      selected: p.id === this.selected,
    }));
  }

  select(id) {
    if (!this.providers.has(id)) throw new Error(`Unknown AI provider ${id}`);
    this.selected = id;
  }

  get available() {
    const p = this.providers.get(this.selected);
    return Boolean(p?.configured);
  }

  // Runs one capability. Never throws for AI problems: returns { ok:false, offline:true, reason, message }.
  async run(capability, ...args) {
    if (!CAPABILITIES.includes(capability))
      throw new Error(`Unknown AI capability ${capability}`);
    const p = this.providers.get(this.selected);
    if (!p) return this.fail(new AIError('no-key', 'No AI provider is selected'));
    if (!p.configured) return this.fail(new AIError('no-key', `${p.label} has no API key`));
    try {
      const value = await p[capability](...args);
      this.last = { ok: true, provider: p.id };
      return { ok: true, offline: false, value, provider: p.id, model: p.model };
    } catch (e) {
      return this.fail(
        e instanceof AIError ? e : new AIError('provider', e?.message ?? String(e)),
      );
    }
  }

  fail(error) {
    this.last = { ok: false, code: error.code };
    return {
      ok: false,
      offline: true,
      reason: error.code,
      detail: error.message,
      message: OFFLINE_MESSAGE,
    };
  }
}

// Text -> specification, using AI when it works and the deterministic reader when it does not.
export async function interpretWithFallback(manager, text) {
  const deterministic = () => ({ ...interpret(text), source: { provider: 'offline-parser' } });
  if (!manager?.available)
    return {
      ...deterministic(),
      ai: { used: false, message: OFFLINE_MESSAGE, reason: 'no-key' },
    };
  const out = await manager.run('generate_engineering_spec', text);
  if (out.ok)
    return { ...out.value, ai: { used: true, provider: out.provider, model: out.model } };
  return {
    ...deterministic(),
    ai: { used: false, message: out.message, reason: out.reason, detail: out.detail },
  };
}
