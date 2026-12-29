// DeepSeek (via SandBase) streaming, and compile/run of user drawing programs on Wandbox.
import { HttpError } from './auth.js';

export async function deepseekStream(
  o,
  { system, messages, onDelta, signal },
  fetcher = fetch,
) {
  const send = (extra) =>
    fetcher(`${o.base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${o.key}` },
      body: JSON.stringify({
        model: o.model,
        messages: [{ role: 'system', content: system }, ...messages],
        temperature: 0.25,
        stream: true,
        ...extra,
      }),
      signal: AbortSignal.any([AbortSignal.timeout(240000), ...(signal ? [signal] : [])]),
    });
  let res = await send({ reasoning: { enabled: true } });
  if (res.status === 400) res = await send({});
  if (!res.ok) {
    const error = new Error(`DeepSeek returned ${res.status}`);
    error.status = res.status;
    throw error;
  }
  let buffer = '';
  let reply = '';
  let problem = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      let delta;
      try {
        const data = JSON.parse(line.slice(5));
        // OpenRouter reports some failures inside a 200 answer.
        if (data.error?.message) problem = String(data.error.message).slice(0, 200);
        if (data.choices?.[0]?.finish_reason === 'length') {
          problem ||= 'the answer ran out of length';
          onDelta?.('cut', '');
        }
        delta = data.choices?.[0]?.delta;
      } catch {
        continue;
      }
      const thinking = delta?.reasoning_content ?? delta?.reasoning;
      if (typeof thinking === 'string' && thinking) onDelta?.('thinking', thinking);
      if (delta?.content) {
        reply += delta.content;
        onDelta?.('code', delta.content);
      }
    }
  }
  if (!reply) throw new Error(problem || 'the model returned no text');
  return reply;
}

const LANGS = {
  python: ['Python', 'cpython'],
  cpp: ['C++', 'gcc'],
  c: ['C', 'gcc'],
  rust: ['Rust', 'rust'],
};
let compilers = null;

export async function runProgram({ language, code }, fetcher = fetch) {
  const lang = LANGS[language];
  if (!lang) throw new HttpError(400, 'Unsupported language');
  if (typeof code !== 'string' || !code.trim() || code.length > 60_000_000)
    throw new HttpError(400, 'Paste a program of up to 60 million characters');
  const json = async (url, init) => {
    const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new HttpError(502, `The code runner answered ${res.status}`);
    return res.json();
  };
  compilers ??= await json('https://wandbox.org/api/list.json');
  const found = compilers
    .filter(
      (c) => c.language === lang[0] && c.name.startsWith(lang[1]) && !c.name.includes('head'),
    )
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))[0];
  if (!found) throw new HttpError(502, `No ${lang[0]} compiler is available right now`);
  const out = await json('https://wandbox.org/api/compile.json', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ compiler: found.name, code }),
  });
  if (String(out.status) !== '0')
    throw new HttpError(
      422,
      String(
        out.compiler_error || out.program_error || out.signal || 'The program failed',
      ).slice(0, 3000),
    );
  return { output: String(out.program_output ?? '').slice(0, 8_000_000), compiler: found.name };
}
