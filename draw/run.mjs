// Builds one AutoDraw program, or runs one "//solve" program. Run by python/draw.py inside Deno with no
// network, write, run or environment permission, because the program is untrusted AI output.
import opencascade from 'replicad-opencascadejs';
import { initKernel } from '../web/src/kernel/kernel.js';
import { AutoSession } from '../web/src/kernel/autosession.js';
import { buildSheet, toSvg } from '../src/final.js';

const say = console.log.bind(console);
console.log = console.info = console.warn = () => {}; // only our own lines go to stdout

const { script } = JSON.parse(await new Response(Deno.stdin.readable).text());
if (script.startsWith('//solve')) {
  const answer = await new Function(`"use strict";\n${script}`)();
  say(JSON.stringify({ title: 'Solution', answer }));
  Deno.exit(0);
}
const wasm = new URL(import.meta.resolve('replicad-opencascadejs/wasm'));
await initKernel(opencascade, { wasmBinary: await Deno.readFile(wasm) });
const session = new AutoSession();
const design = session.runScript(script);
const ids = design.parts.filter((p) => !p.hidden).map((p) => p.id);
const bytes = async (v) => new Uint8Array(v?.arrayBuffer ? await v.arrayBuffer() : (v?.buffer ?? v));
say(JSON.stringify({
  title: design.title,
  svg: toSvg(buildSheet(session.sheetData(ids)), { title: design.title }),
  step: new TextDecoder().decode(await bytes(await session.exportStep(ids))),
  stl: (await bytes(await session.exportStl(ids, { binary: true }))).toBase64(),
}));
