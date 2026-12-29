// The AI turns a request into drawing steps: plain data that the laptop checks and FreeCAD draws.
// The reply is streamed, so the page can show the AI's thinking and each part is drawn as soon as
// it is written, before the next one.
import { deepseekStream } from './live.js';

const BASE = 'https://openrouter.ai/api/v1';

const PROMPT = `You plan 3D mechanical parts for FreeCAD. FreeCAD draws each part the moment you finish writing it, then makes the assembly at the end.
Write a sequence of separate JSON objects, one after another, and nothing else:
1. {"title":"...","thinking":"the parts you will make, in order, and the main sizes"}
2. One object per part, the main body first:
{"part":"name","thinking":"what this part does, how you chose each size, how it mates with the parts already drawn","material":"...","notes":["manufacturing note"],"steps":[...]}
3. {"done":true,"message":"what you made and every size you assumed","notes":["assembly or loading step"]}
Decide the main sizes, then write the first part at once. Settle small details inside each part; do not design everything before writing. Never merge, omit or simplify a part that was asked for.
Name every part as it should appear in the parts list. Give short manufacturing notes (stock, machining, fits, heat treatment).
Each step is one of
{"op":"add"|"cut","shape":"box","at":[x,y,z],"size":[dx,dy,dz]}
{"op":"add"|"cut","shape":"cylinder","at":[x,y,z],"d":diameter,"h":length,"axis":"x"|"y"|"z"}
{"op":"add"|"cut","shape":"cone","at":[x,y,z],"d":start diameter,"d2":end diameter,"h":length,"axis":"z"}
{"op":"add"|"cut","shape":"prism","at":[x,y,z],"points":[[x,y],...],"h":height}  (any outline, for angles and slopes)
{"op":"add"|"cut","shape":"revolve","at":[x,y,z],"points":[[radius,z],...]}  (turned or curved profile about Z; approximate curves with many points)
{"op":"add"|"cut","shape":"thread","at":[x,y,z],"d":major diameter,"pitch":p,"h":length,"axis":"z"}  (cut it into a hole for an internal thread)
{"shape":"fillet"|"chamfer","r":size,"edges":"vertical"|"top"|"bottom"|"all"}  (put these before holes are cut)
Where a diameter has a fit or tolerance, add "fit" to that cylinder step, e.g. "H7", "g6" or "±0.08".
Units are mm, Z is up. "at" is the minimum corner of a box, or the centre of a cylinder's starting face.
The first step of each part must be "add". Extend cuts 1 mm past the faces they pass through.
Give separate parts separate names, placed where they assemble. Write every repeated hole as its own step.
When changing a current design, write every part of the new design again, changed or not.`;

// Hands over each complete top-level {...} object in a stream of text, whatever surrounds it.
export function objectReader(onObject) {
  let text = '';
  let depth = 0;
  let quoted = false;
  let escaped = false;
  return (chunk) => {
    for (const ch of chunk) {
      if (!depth && ch !== '{') continue;
      text += ch;
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') quoted = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && !--depth) {
        let value = null;
        try {
          value = JSON.parse(text);
        } catch {
          /* a malformed object is skipped; the caller reports a plan with no parts */
        }
        text = '';
        if (value) onObject(value);
      }
    }
  };
}

// Streams one answer from OpenRouter. An empty or refused answer is tried again with the reasoning
// switched off, then on each backup model in OPENROUTER_MODELS.
// With "complete" given, an answer that stops part way is carried on by the next attempt: user() is
// asked again, so it can say what has been done so far.
export async function ask({ system, user, maxTokens, onDelta, signal, complete }, env, fetcher) {
  if (!env.OPENROUTER_API_KEY) throw new Error('The AI is not set up on the server (OPENROUTER_API_KEY).');
  const models = [env.OPENROUTER_MODEL || 'deepseek/deepseek-v4.1-flash', ...String(env.OPENROUTER_MODELS ?? '').split(',')]
    .map((m) => m.trim())
    .filter(Boolean);
  let failure;
  let wrote = false;
  for (const model of new Set(models)) {
    for (const reasoning of [{ effort: 'low' }, { enabled: false }]) {
      const tuned = (url, init) => {
        const body = JSON.parse(init.body);
        return fetcher(url, { ...init, body: JSON.stringify({ ...body, ...(body.reasoning && { reasoning }), max_tokens: maxTokens }) });
      };
      try {
        const reply = await deepseekStream(
          { base: BASE, key: env.OPENROUTER_API_KEY.trim(), model },
          {
            system,
            messages: [{ role: 'user', content: typeof user === 'function' ? user(model) : user }],
            signal,
            onDelta: (type, text) => {
              if (type === 'code') wrote = true;
              onDelta?.(type, text);
            },
          },
          tuned,
        );
        if (complete && !complete()) throw new Error('it stopped before finishing');
        return reply;
      } catch (error) {
        failure = error;
        // Without a handover, what was already written must not be written a second time.
        if ((wrote && !complete) || signal?.aborted || [401, 402, 403].includes(error.status)) break;
        onDelta?.('note', `${model} stopped (${reason(error)}).`);
      }
    }
    if ((wrote && !complete) || signal?.aborted || [401, 402, 403].includes(failure?.status)) break;
  }
  throw new Error(`The AI could not finish: ${reason(failure)}.`);
}

function reason(error) {
  if (error?.status === 401 || error?.status === 403) return 'OpenRouter rejected the server key';
  if (error?.status === 402) return 'the OpenRouter account has no credit';
  if (error?.status === 429) return 'the free quota is used up, try again in a minute';
  if (error?.name === 'TimeoutError') return 'it took too long';
  return String(error?.message ?? 'no answer').replace('DeepSeek', 'OpenRouter');
}

// emit receives {type: 'thinking' | 'writing' | 'note' | 'title' | 'part' | 'done', ...}.
export async function streamPlan({ request, previous }, emit, env = process.env, fetcher = fetch, signal) {
  const wanted = String(request ?? '').slice(0, 4000);
  if (!wanted.trim()) throw new Error('Say what to draw.');
  const drawn = new Map(); // parts already sent to FreeCAD, by name
  let thinking = previous?.unfinished ? String(previous.thinking ?? '').slice(-12000) : '';
  let title = 'Drawing';
  let done = null;
  const part = (name, steps, info = {}) => {
    name = name.slice(0, 40);
    if (drawn.has(name)) return; // the next model repeated a part that is already drawn
    const made = {
      name,
      thinking: String(info.thinking ?? ''),
      material: String(info.material ?? ''),
      notes: Array.isArray(info.notes) ? info.notes : [],
      steps: steps.map((s) => ({ ...s, part: name })),
    };
    drawn.set(name, made);
    emit({ type: 'part', ...made });
  };
  const take = (value) => {
    if (value.done) done = value;
    else if (value.part && Array.isArray(value.steps) && value.steps.length) part(String(value.part), value.steps, value);
    else if (Array.isArray(value.steps)) {
      // A model that ignored the format and sent the whole plan as one object.
      for (const name of new Set(value.steps.map((s) => String(s.part || 'Part'))))
        part(name, value.steps.filter((s) => String(s.part || 'Part') === name), value.parts?.[name]);
      title = String(value.title ?? title);
      done = value;
    } else if (value.title) {
      title = String(value.title);
      emit({ type: 'title', title, thinking: String(value.thinking ?? '') });
    }
  };
  const read = objectReader(take);
  // An unfinished drawing from last time: redraw its parts from the saved steps, at no AI cost.
  if (previous?.unfinished) {
    title = String(previous.title ?? title);
    emit({ type: 'title', title, thinking: 'Continuing the unfinished drawing.' });
    for (const name of new Set((previous.steps ?? []).map((s) => String(s.part))))
      part(name, previous.steps.filter((s) => String(s.part) === name), previous.parts?.[name]);
  }
  const start = previous?.unfinished
    ? `${String(previous.request ?? '').slice(0, 4000)}\nThe user now says: ${wanted}`
    : previous
      ? `Current design:\n${JSON.stringify(previous).slice(0, 40000)}\nChange it: ${wanted}`
      : wanted;
  // What each model is told, including everything an earlier one thought and drew.
  const handover = () => {
    if (!thinking && !drawn.size) return start;
    const done = [...drawn.values()].map((p) => JSON.stringify({ part: p.name, thinking: p.thinking, steps: p.steps }));
    return [
      start,
      'An earlier model was working on this and stopped. Continue from where it stopped; do not start again.',
      thinking && `ITS THINKING:\n${thinking.slice(-12000)}`,
      done.length
        ? `PARTS ALREADY DRAWN in FreeCAD (keep their sizes and positions, do NOT write them again):\n${done.join('\n').slice(0, 60000)}\nWrite only the parts still missing, then the {"done":true} object.`
        : 'No part is drawn yet.',
    ]
      .filter(Boolean)
      .join('\n\n');
  };
  let reader = read;
  let failure = null;
  try {
    await ask(
      {
        system: PROMPT,
        user: (model) => {
          reader = objectReader(take); // drops a half-written object from the last model
          if (thinking || drawn.size) emit({ type: 'note', text: `${model} is continuing from the earlier thinking and ${drawn.size} drawn part(s).` });
          return handover();
        },
        complete: () => Boolean(done),
        maxTokens: 32000,
        signal,
        onDelta: (type, text) => {
          if (type === 'code') {
            emit({ type: 'writing', text });
            reader(text);
          } else {
            if (type === 'thinking') thinking = (thinking + text).slice(-20000);
            emit({ type, text });
          }
        },
      },
      env,
      fetcher,
    );
  } catch (error) {
    failure = error;
  }
  if (!drawn.size) throw failure ?? new Error('The AI did not return usable drawing steps. Try wording it again.');
  const warning = done ? '' : `The AI stopped early, so only ${drawn.size} part(s) were drawn. Press Draw again to continue. ${failure?.message ?? ''}`.trim();
  emit({ type: 'done', title, message: String(done?.message ?? ''), notes: Array.isArray(done?.notes) ? done.notes : [], warning });
}
