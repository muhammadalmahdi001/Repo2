import { AIError, AIProvider, postJson } from '../provider.js';

export class ClaudeProvider extends AIProvider {
  constructor(options = {}) {
    super({
      id: 'claude',
      label: 'Anthropic Claude',
      model: options.model ?? 'claude-sonnet-5-5',
      vision: true,
      ...options,
    });
  }

  async complete({ system, user, json = false, images = [], signal }) {
    this.requireKey();
    const content = images.length
      ? [
          ...images.map((i) => ({
            type: 'image',
            source: { type: 'base64', media_type: i.mime, data: i.data },
          })),
          { type: 'text', text: user },
        ]
      : user;
    const data = await postJson(this.fetcher, 'https://api.anthropic.com/v1/messages', {
      headers: { 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
      timeoutMs: this.timeoutMs,
      signal,
      body: {
        model: this.model,
        max_tokens: 4000,
        temperature: this.temperature,
        system: json ? `${system}\nReply with the JSON object only.` : system,
        messages: [{ role: 'user', content }],
      },
    });
    const text = data?.content
      ?.filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('');
    if (!text) throw new AIError('bad-response', 'Claude returned no text');
    return text;
  }
}
