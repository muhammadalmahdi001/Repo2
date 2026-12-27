import { AIError, AIProvider, postJson } from '../provider.js';

// OpenAI Chat Completions, also used for any server that speaks the same protocol (see local.js).
export class OpenAIProvider extends AIProvider {
  constructor(options = {}) {
    super({
      id: 'openai',
      label: 'OpenAI',
      model: options.model ?? 'gpt-4.1-mini',
      vision: true,
      ...options,
    });
    this.baseUrl = (options.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  }

  async complete({ system, user, json = false, images = [], signal }) {
    this.requireKey();
    const content = images.length
      ? [
          { type: 'text', text: user },
          ...images.map((i) => ({
            type: 'image_url',
            image_url: { url: `data:${i.mime};base64,${i.data}` },
          })),
        ]
      : user;
    const data = await postJson(this.fetcher, `${this.baseUrl}/chat/completions`, {
      headers: { authorization: `Bearer ${this.apiKey}` },
      timeoutMs: this.timeoutMs,
      signal,
      body: {
        model: this.model,
        temperature: this.temperature,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content },
        ],
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      },
    });
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string') throw new AIError('bad-response', 'OpenAI returned no text');
    return text;
  }
}
