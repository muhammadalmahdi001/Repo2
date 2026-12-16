// Routes and pages added after API-002, kept apart so that app.js stays small.
import { beamBuckling, beamFrequencies } from './modal.js';

export const extraPages = [
  ['/modal', 'modal.html', 'text/html'],
  ['/modal.js', 'modal.js', 'text/javascript'],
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
  ['POST', '/api/beam/modal', ({ body }) => beamFrequencies(beamInput(body), { modes: 5 })],
  ['POST', '/api/beam/buckling', ({ body }) => beamBuckling(beamInput(body))],
];
