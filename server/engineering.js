// Engineering Ask on the server: interprets a request with the chosen AI provider when one is
// available, and with the deterministic reader when not. The browser can also run the deterministic
// reader by itself (src/spec/interpret.js), so this route is optional help, never a dependency.
import { HttpError, Limiter } from './auth.js';
import {
  ClaudeProvider,
  GeminiProvider,
  OpenAIProvider,
  managerFromEnv,
} from '../src/ai/providers/index.js';
import { interpretWithFallback, AIManager } from '../src/ai/provider.js';

const BYOK = { openai: OpenAIProvider, gemini: GeminiProvider, claude: ClaudeProvider };

export class EngineeringService {
  constructor({
    env = process.env,
    fetcher = globalThis.fetch,
    perUser = { max: 12, windowMs: 60_000 },
  } = {}) {
    this.manager = managerFromEnv(env, fetcher);
    this.fetcher = fetcher;
    this.limiter = new Limiter(perUser.max, perUser.windowMs);
  }

  info() {
    // Never includes keys; only whether the server has one configured.
    return {
      providers: this.manager
        .list()
        .map(({ id, label, model, configured, vision }) => ({
          id,
          label,
          model,
          configured,
          vision,
        })),
      selected: this.manager.selected,
    };
  }

  async interpret({ userId, text, provider, apiKey, model }) {
    if (typeof text !== 'string' || !text.trim())
      throw new HttpError(400, 'Write a request first');
    if (text.length > 20000)
      throw new HttpError(413, 'The request is too long (limit 20,000 characters)');
    if (this.limiter.blocked(userId))
      throw new HttpError(429, 'Too many requests. Wait a minute and try again.');
    this.limiter.hit(userId);
    let manager = this.manager;
    if (typeof apiKey === 'string' && apiKey.trim()) {
      // A visitor's own key is used for this one request only: not stored, not logged.
      const Vendor = BYOK[provider];
      if (!Vendor)
        throw new HttpError(400, 'Your own key can be used with openai, gemini or claude');
      if (apiKey.length > 300) throw new HttpError(400, 'That does not look like an API key');
      manager = new AIManager({
        providers: [
          new Vendor({
            apiKey: apiKey.trim(),
            model: typeof model === 'string' ? model.slice(0, 80) : undefined,
            fetcher: this.fetcher,
          }),
        ],
      });
    } else if (provider && manager.providers.has(provider)) {
      manager = new AIManager({ providers: [manager.providers.get(provider)] });
    }
    const result = await interpretWithFallback(manager, text);
    return result;
  }
}
