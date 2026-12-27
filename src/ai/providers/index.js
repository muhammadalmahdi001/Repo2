import { ClaudeProvider } from './claude.js';
import { GeminiProvider } from './gemini.js';
import { LocalProvider } from './local.js';
import { OpenAIProvider } from './openai.js';
import { AIManager } from '../provider.js';

export { ClaudeProvider, GeminiProvider, LocalProvider, OpenAIProvider };

// Builds the manager from environment variables. Keys are read here, on the server, and never sent to a browser.
export function managerFromEnv(env = process.env, fetcher = globalThis.fetch) {
  const m = new AIManager();
  m.register(
    new GeminiProvider({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_ENGINEERING_MODEL,
      fetcher,
    }),
  );
  m.register(
    new OpenAIProvider({ apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL, fetcher }),
  );
  m.register(
    new ClaudeProvider({ apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL, fetcher }),
  );
  if (env.LOCAL_LLM_URL)
    m.register(
      new LocalProvider({ baseUrl: env.LOCAL_LLM_URL, model: env.LOCAL_LLM_MODEL, fetcher }),
    );
  const preferred = env.AI_PROVIDER;
  if (preferred && m.providers.has(preferred)) m.select(preferred);
  else m.select([...m.providers.values()].find((p) => p.configured)?.id ?? 'gemini');
  return m;
}
