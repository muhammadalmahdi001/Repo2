// Writes the body of a coursework report from a drawing. Cover details are added in the browser.
const PROMPT = `You write the body of a mechanical engineering coursework report about the CAD design given.
Use this order of numbered "## " headings: Introduction; Component Analysis and Assumptions; Design Approach;
Description of the Design; Calculations; Fits, Tolerances and Accuracy; Parts List, Materials and Manufacture;
Operation and Maintenance; Conclusion; References.
Formatting: plain paragraphs, "### " subheadings, "- " bullets and "| a | b |" tables only. No bold, no LaTeX.
Put at least two tables in "| a | b |" form (dimensions, parts list). Take dimensions only from the CAD program and the brief. Label every assumption. Show each formula with its
numbers. If something needed is unknown, say so instead of inventing it. Cite only real standards and textbooks.`;

export async function writeReport({ title, script, brief }, env = process.env, fetcher = fetch) {
  if (!env.OPENROUTER_API_KEY) throw new Error('The AI is not set up on the server (OPENROUTER_API_KEY).');
  if (!script && !brief) throw new Error('Draw something first, or describe it in the brief.');
  const res = await fetcher('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.OPENROUTER_MODEL || 'deepseek/deepseek-v4.1-flash',
      max_tokens: 12000,
      messages: [
        { role: 'system', content: PROMPT },
        { role: 'user', content: `Title: ${String(title).slice(0, 200)}\nAssignment brief: ${String(brief ?? '').slice(0, 4000)}\nCAD program:\n${String(script ?? '').slice(0, 60000)}` },
      ],
    }),
    signal: AbortSignal.timeout(240_000),
  });
  const data = await res.json().catch(() => ({}));
  const text = data.choices?.[0]?.message?.content;
  if (!res.ok || !text) throw new Error(data.error?.message || `The AI answered ${res.status}. Try again.`);
  return { text, cut: data.choices[0].finish_reason === 'length' };
}
