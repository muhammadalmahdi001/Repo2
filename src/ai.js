// Sends a chat to Gemini or DeepSeek with the caller's own key. The key is never stored or logged.
const SYSTEM =
  'You help interpret engineering results in CADbook. Use only the numbers given, state assumptions, and say when something needs verification.';

// Options: `system` replaces the default instructions; `json` asks the model for a JSON reply
// (Gemini: responseMimeType, DeepSeek: json_object); `temperature` lowers randomness.
// Errors carry the HTTP status of the provider in `error.status`.
export async function chat({ provider, key, model, messages, context = '', system: instructions, json = false, temperature }, fetcher = fetch) {
  if (!['gemini', 'deepseek'].includes(provider)) throw new Error('unknown provider');
  if (typeof key !== 'string' || !key.trim()) throw new Error('an API key is required');
  if (!/^[\w.-]+$/.test(model ?? '')) throw new Error('bad model name');
  if (!Array.isArray(messages) || !messages.length) throw new Error('messages are required');
  const system = `${instructions ?? SYSTEM}\n\n${context}`;
  const gemini = provider === 'gemini';
  const url = gemini
    ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
    : 'https://api.deepseek.com/chat/completions';
  const body = gemini
    ? {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(m.content) }],
        })),
        ...(json || temperature !== undefined
          ? { generationConfig: { ...(json ? { responseMimeType: 'application/json' } : {}), ...(temperature !== undefined ? { temperature } : {}) } }
          : {}),
      }
    : {
        model,
        messages: [{ role: 'system', content: system }, ...messages],
        ...(json ? { response_format: { type: 'json_object' } } : {}),
        ...(temperature !== undefined ? { temperature } : {}),
      };
  const res = await fetcher(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(gemini ? { 'x-goog-api-key': key.trim() } : { authorization: `Bearer ${key.trim()}` }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error?.message ?? `${provider} returned ${res.status}`);
    error.status = res.status;
    throw error;
  }
  const reply = gemini
    ? data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('')
    : data.choices?.[0]?.message?.content;
  if (!reply) throw new Error('the model returned no text');
  return { reply };
}
