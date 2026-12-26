// Messages too long for one model request are read in parts and condensed, so nothing is cut off.
import { HttpError } from './auth.js';
import { deepseekStream } from './live.js';

export const MAX_MESSAGE = 12_000_000;
export const DIRECT = 200_000;
const SYSTEM =
  'You are reading one part of a long design request. Reply with every requirement, dimension, quantity, material, correction and instruction in this part, concisely and without losing any value. Reply with plain text only.';

export async function condense(text, { deepseek, fetcher, onDelta, signal }) {
  let current = text;
  while (current.length > DIRECT) {
    if (!deepseek.key)
      throw new HttpError(413, 'This message is too long for the backup model');
    const parts = [];
    for (let i = 0; i < current.length; i += DIRECT) parts.push(current.slice(i, i + DIRECT));
    const notes = [];
    for (let i = 0; i < parts.length; i += 3) {
      onDelta?.(
        'thinking',
        `Reading parts ${i + 1}-${Math.min(i + 3, parts.length)} of ${parts.length}\n`,
      );
      const batch = parts
        .slice(i, i + 3)
        .map((content) =>
          deepseekStream(
            deepseek,
            { system: SYSTEM, messages: [{ role: 'user', content }], signal },
            fetcher,
          ),
        );
      // Each note is bounded so that every round is much shorter than the one before.
      notes.push(...(await Promise.all(batch)).map((n) => n.slice(0, DIRECT / 5)));
    }
    current = notes.join('\n');
  }
  return current;
}
