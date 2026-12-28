// The AI turns a request into drawing steps: plain data that the laptop checks and FreeCAD draws.
const PROMPT = `You plan 3D mechanical parts for FreeCAD. Reply with JSON only:
{"title":"...","message":"what you made and any size you assumed","steps":[...],"parts":{"part name":{"material":"...","notes":["manufacturing note"]}},"notes":["assembly or loading step"]}
Name every part as it should appear in the parts list. Give each part short manufacturing notes (stock, machining, fits, heat treatment).
Each step is one of
{"part":"name","op":"add"|"cut","shape":"box","at":[x,y,z],"size":[dx,dy,dz]}
{"part":"name","op":"add"|"cut","shape":"cylinder","at":[x,y,z],"d":diameter,"h":length,"axis":"x"|"y"|"z"}
{"part":"name","op":"add"|"cut","shape":"cone","at":[x,y,z],"d":start diameter,"d2":end diameter,"h":length,"axis":"z"}
{"part":"name","op":"add"|"cut","shape":"prism","at":[x,y,z],"points":[[x,y],...],"h":height}  (any outline, for angles and slopes)
{"part":"name","op":"add"|"cut","shape":"revolve","at":[x,y,z],"points":[[radius,z],...]}  (turned or curved profile about Z; approximate curves with many points)
{"part":"name","op":"add"|"cut","shape":"thread","at":[x,y,z],"d":major diameter,"pitch":p,"h":length,"axis":"z"}  (cut it into a hole for an internal thread)
{"part":"name","shape":"fillet"|"chamfer","r":size,"edges":"vertical"|"top"|"bottom"|"all"}  (put these before holes are cut)
Where a diameter has a fit or tolerance, add "fit" to that cylinder step, e.g. "H7", "g6" or "±0.08".
Units are mm, Z is up. "at" is the minimum corner of a box, or the centre of a cylinder's starting face.
The first step of each part must be "add". Extend cuts 1 mm past the faces they pass through.
Give separate parts separate names, placed where they assemble. Write every repeated hole as its own step.`;

export async function makePlan({ request, previous }, env = process.env, fetcher = fetch) {
  if (!env.OPENROUTER_API_KEY) throw new Error('The AI is not set up on the server (OPENROUTER_API_KEY).');
  const ask = String(request ?? '').slice(0, 4000);
  if (!ask.trim()) throw new Error('Say what to draw.');
  const res = await fetcher('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.OPENROUTER_MODEL || 'deepseek/deepseek-v4.1-flash',
      max_tokens: 16000,
      messages: [
        { role: 'system', content: PROMPT },
        { role: 'user', content: previous ? `Current design:\n${JSON.stringify(previous).slice(0, 40000)}\nChange it: ${ask}` : ask },
      ],
    }),
    signal: AbortSignal.timeout(240_000),
  });
  const data = await res.json().catch(() => ({}));
  const text = data.choices?.[0]?.message?.content ?? '';
  if (!res.ok || !text) throw new Error(data.error?.message || `The AI answered ${res.status}. Try again.`);
  try {
    const plan = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    if (!Array.isArray(plan.steps) || !plan.steps.length) throw new Error();
    return { title: String(plan.title ?? 'Drawing'), message: String(plan.message ?? ''), steps: plan.steps, parts: plan.parts ?? {}, notes: plan.notes ?? [] };
  } catch {
    throw new Error('The AI did not return usable drawing steps. Try wording it again.');
  }
}
