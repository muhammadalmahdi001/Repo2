import { AIError, AIProvider, postJson } from '../provider.js';

export class GeminiProvider extends AIProvider {
  constructor(options = {}) {
    super({
      id: 'gemini',
      label: 'Google Gemini',
      model: options.model ?? 'gemini-2.5-flash',
      vision: true,
      ...options,
    });
  }

  async complete({ system, user, json = false, images = [], signal }) {
    this.requireKey();
    const parts = [
      { text: user },
      ...images.map((i) => ({ inline_data: { mime_type: i.mime, data: i.data } })),
    ];
    const data = await postJson(
      this.fetcher,
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      {
        headers: { 'x-goog-api-key': this.apiKey },
        timeoutMs: this.timeoutMs,
        signal,
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: this.temperature,
            ...(json ? { responseMimeType: 'application/json' } : {}),
          },
        },
      },
    );
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
    if (!text)
      throw new AIError(
        'bad-response',
        data?.promptFeedback?.blockReason
          ? `Gemini blocked the request (${data.promptFeedback.blockReason})`
          : 'Gemini returned no text',
      );
    return text;
  }
}
