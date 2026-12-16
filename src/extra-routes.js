// Routes and pages added after API-002, kept apart so that app.js stays small.
import { wallHeatFlow, finHeatFlow } from './thermal.js';
import { listMachine, machine } from './machine.js';
import { beamBuckling, beamFrequencies } from './modal.js';
import { chat } from './ai.js';

export const extraPages = [
  ['/app.js', 'app.js', 'text/javascript'],
  ['/logo.svg', 'logo.svg', 'image/svg+xml'],
  ['/modal', 'modal.html', 'text/html'],
  ['/modal.js', 'modal.js', 'text/javascript'],
  ['/thermal', 'thermal.html', 'text/html'],
  ['/thermal.js', 'thermal.js', 'text/javascript'],
  ['/machine', 'machine.html', 'text/html'],
  ['/machine.js', 'machine.js', 'text/javascript'],
];

const beamInput = (body) => ({
  length: body.length,
  E: body.E,
  rho: body.rho,
  shape: body.shape,
  dimensions: body.dimensions,
  supports: body.supports,
});

export const extraRoutes = [
  ['POST', '/api/chat', ({ body }) => chat(body)],
  ['POST', '/api/beam/modal', ({ body }) => beamFrequencies(beamInput(body), { modes: 5 })],
  ['POST', '/api/beam/buckling', ({ body }) => beamBuckling(beamInput(body))],
  ['POST', '/api/thermal/wall', ({ body }) => wallHeatFlow(body)],
  ['POST', '/api/thermal/fin', ({ body }) => finHeatFlow(body)],
  ['GET', '/api/machine', () => listMachine()],
  ['POST', '/api/machine/:id', ({ params, body }) => machine(params.id, body)],
];
