import { OpenAIProvider } from './openai.js';

// A local model served over the OpenAI-compatible protocol (Ollama, LM Studio, llama.cpp server).
// The address comes from the operator's configuration, never from a request, so the server cannot be
// pointed at arbitrary internal hosts by a visitor.
export class LocalProvider extends OpenAIProvider {
  constructor(options = {}) {
    super({
      ...options,
      baseUrl: options.baseUrl ?? 'http://127.0.0.1:11434/v1',
      model: options.model ?? 'llama3.1',
      apiKey: options.apiKey ?? 'local',
    });
    this.id = 'local';
    this.label = 'Local model';
    this.vision = Boolean(options.vision);
    this.timeoutMs = options.timeoutMs ?? 120000;
  }
}
