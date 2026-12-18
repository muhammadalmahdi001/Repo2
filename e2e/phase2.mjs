// Phase 2 browser test: draw and dimension a sketch, extrude it, put a hole on a picked face,
// undo/redo, edit a parameter so the hole's face moves, save, reload.
//   npm run build && AUTH_SECRET=x PORT=3111 node server/index.js &
//   node e2e/phase2.mjs
import { launch, BASE } from './lib.mjs';

const { browser, page, logs } = await launch();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = () => page.evaluate(() => document.body.innerText);
async function clickText(t, sel = 'button') {
  const ok = await page.evaluate((t, sel) => {
    const el = [...document.querySelectorAll(sel)].find((b) => b.textContent.trim() === t && !b.disabled);
    if (!el) return false;
    el.click();
    return true;
  }, t, sel);
  if (!ok) throw new Error(`no enabled ${sel} "${t}"; page: ${(await text()).slice(0, 400)}`);
}
async function waitText(re, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (re.test(await text())) return;
    await sleep(200);
  }
  throw new Error(`timeout ${re}; page: ${(await text()).slice(0, 600)}\nlogs: ${logs.slice(-6).join('\n')}`);
}
const step = (n) => console.log('OK', n);
async function typeInto(el, value) {
  await el.focus();
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.type(String(value));
}
async function setNumber(label, value) {
  const h = await page.evaluateHandle((l) => [...document.querySelectorAll('aside label')].find((x) => x.textContent.trim().toLowerCase().startsWith(l.toLowerCase()))?.querySelector('input'), label);
  const el = h.asElement();
  if (!el) throw new Error(`no field ${label}`);
  await typeInto(el, value);
  await sleep(500);
}
async function selectByOption(optionText, value) {
  const h = await page.evaluateHandle((o) => [...document.querySelectorAll('aside select')].find((s) => [...s.options].some((x) => x.text.includes(o))), optionText);
  const el = h.asElement();
  if (!el) throw new Error(`no select with ${optionText}`);
  await el.select(value);
}
const volume = async () => {
  await clickText('Bodies');
  await page.evaluate(() => [...document.querySelectorAll('.item .name')].find((x) => x.textContent.includes('parametric'))?.click());
  await sleep(300);
  await clickText('Calculate properties');
  await sleep(800);
  const m = (await text()).match(/Volume\s*([\d,.]+) mm3/);
  await clickText('Model');
  return m ? Number(m[1].replace(/,/g, '')) : null;
};

await page.goto(BASE, { waitUntil: 'networkidle0' });
await clickText('Create account');
await page.type('input[autocomplete=name]', 'T');
await page.type('input[type=email]', `m${Date.now()}@example.com`);
await page.type('input[type=password]', 'password-123');
await clickText('Create account', 'form button');
await waitText(/New project/);
await page.type('input[placeholder="Project name"]', 'Model');
await clickText('Create');
await waitText(/The model is empty/);
step('project with empty model');

await selectByOption('Sketch', 'sketch');
await clickText('Add');
await waitText(/Run CAD and simulation on this device/);
await clickText('Allow on this device');
await waitText(/Select geometry to add constraints/);
step('consent asked, sketch editor opened');
const box = await (await page.$('.dialog svg')).boundingBox();
const cx = box.x + box.width / 2;
const cy = box.y + box.height / 2;
await clickText('Rectangle');
await page.mouse.click(cx - 80, cy - 40);
await page.mouse.click(cx + 80, cy + 40);
await sleep(300);
await clickText('Select');
await page.mouse.click(cx - 80, cy + 40); // bottom-left corner
await sleep(200);
await clickText('Fix in place');
await page.mouse.click(cx, cy + 40); // bottom line
await sleep(200);
await clickText('Dimension: Length');
await typeInto(await page.$('.dialog input[type=number]'), 40);
await clickText('OK');
await sleep(300);
await page.mouse.click(cx + 240, cy); // right line, now at x = 30
await sleep(200);
await clickText('Dimension: Length');
await typeInto(await page.$('.dialog input[type=number]'), 25);
await clickText('OK');
await waitText(/Fully constrained/);
step('rectangle drawn, fixed and dimensioned: Fully constrained');
await clickText('Done');
await waitText(/constraints/i);

await selectByOption('Extrude', 'extrude');
await clickText('Add');
await selectByOption('Choose a sketch', 'f1');
await setNumber('Distance', 10);
await waitText(/OK[\s\S]*OK/);
await sleep(1500);
let v = await volume();
if (Math.abs(v - 10000) > 1) throw new Error(`extrude volume wrong: ${v}`);
step('extrude 40 x 25 x 10 = 10,000 mm3 (sketch dimensions drive the solid)');

await selectByOption('Extrude', 'hole');
await clickText('Add');
await clickText('Pick a face');
await sleep(300);
const cb = await (await page.$('canvas')).boundingBox();
await page.mouse.click(cb.x + cb.width * 0.5, cb.y + cb.height * 0.5);
await waitText(/face at/);
step('face picked in the 3D view');
await sleep(2000);
v = await volume();
const withHole = 10000 - Math.PI * 9 * 10;
if (Math.abs(v - withHole) > 0.01) throw new Error(`hole volume wrong: ${v} vs ${withHole}`);
step('through hole d=6 removes exactly pi*r^2*h');

await clickText('Undo');
await sleep(2000);
v = await volume();
if (Math.abs(v - 10000) > 1) throw new Error(`undo failed: ${v}`);
step('undo removed the hole feature');
await clickText('Redo');
await sleep(2000);
v = await volume();
if (Math.abs(v - withHole) > 0.01) throw new Error(`redo failed: ${v}`);
step('redo restored it');

await page.evaluate(() => [...document.querySelectorAll('.item .name')].find((x) => x.textContent.includes('Extrude 2'))?.click());
await sleep(300);
await setNumber('Distance', 20);
await sleep(2500);
v = await volume();
const edited = 40 * 25 * 20 - Math.PI * 9 * 20;
if (Math.abs(v - edited) > 0.01) throw new Error(`parametric edit wrong: ${v} vs ${edited}`);
step('editing the extrude distance rebuilt the part and the hole followed the moved face');

await clickText('History');
await page.type('input[placeholder="What changed?"]', 'bracket');
await clickText('Save revision');
await waitText(/bracket/);
step('revision saved');
await page.reload({ waitUntil: 'networkidle0' });
await waitText(/3 features/, 90000);
await sleep(2500);
v = await volume();
if (Math.abs(v - edited) > 0.01) throw new Error(`reload volume wrong: ${v}`);
step('after reload the model is restored and rebuilt from the saved feature tree');

const errors = logs.filter((l) => /error|pageerror/i.test(l) && !/Download the React/.test(l));
console.log(`console errors: ${errors.join('\n') || 'none'}`);
await browser.close();
if (errors.length) process.exit(1);
