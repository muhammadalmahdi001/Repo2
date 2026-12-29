// Writes the body of a coursework report from a drawing. Cover details are added in the browser.
import { ask } from './plan.js';

const PROMPT = `You write the body of a mechanical engineering coursework report about the CAD design given.
Use this order of numbered "## " headings: Introduction; Component Analysis and Assumptions; Design Approach;
Description of the Design; Calculations; Fits, Tolerances and Accuracy; Parts List, Materials and Manufacture;
Operation and Maintenance; Conclusion; References.
Formatting: plain paragraphs, "### " subheadings, "- " bullets and "| a | b |" tables only. No bold, no LaTeX.
Put at least two tables in "| a | b |" form (dimensions, parts list). Take dimensions only from the CAD program and the brief. Label every assumption. Show each formula with its
numbers. If something needed is unknown, say so instead of inventing it. Cite only real standards and textbooks.`;

export async function writeReport({ title, script, brief }, env = process.env, fetcher = fetch) {
  if (!script && !brief) throw new Error('Draw something first, or describe it in the brief.');
  let cut = false;
  const text = await ask(
    {
      system: PROMPT,
      user: `Title: ${String(title).slice(0, 200)}\nAssignment brief: ${String(brief ?? '').slice(0, 4000)}\nCAD program:\n${String(script ?? '').slice(0, 60000)}`,
      maxTokens: 12000,
      onDelta: (type, part) => {
        if (type === 'cut') cut = true;
      },
    },
    env,
    fetcher,
  );
  return { text, cut };
}
