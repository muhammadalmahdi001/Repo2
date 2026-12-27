// Prompts. ENGINEERING_INTERPRETATION_PROMPT is what the "Copy engineering interpretation prompt"
// button puts on the clipboard so a person can give a drawing to ChatGPT, Gemini or Claude and paste
// the structured answer into Engineering Ask.
import { PART_TYPES } from '../spec/schema.js';

export const SPEC_FORMAT_EXAMPLE = {
  project: 'mounting_bracket',
  units: 'mm',
  part: { type: 'bracket' },
  material: {
    name: 'Structural steel S355',
    youngs_modulus: 210000,
    poisson_ratio: 0.3,
    yield_strength: 355,
  },
  geometry: { width: 120, height: 100, thickness: 10 },
  features: [
    { type: 'hole', diameter: 12, quantity: 2, spacing: 80 },
    { type: 'fillet', radius: 5 },
  ],
  loads: [
    { type: 'force', value: 5000, unit: 'N', direction: 'downward', location: 'top_surface' },
  ],
  constraints: [{ type: 'fixed', location: 'mounting_holes' }],
  requirements: { minimum_factor_of_safety: 2.5 },
  analysis: [{ type: 'static' }],
  notes: ['Any drawing note that does not fit a field goes here, copied exactly.'],
};

const partList = Object.entries(PART_TYPES)
  .map(
    ([id, p]) =>
      `  - ${id}: ${p.label}. Fields: ${p.fields.map((f) => f.key).join(', ')}. ${p.hint}`,
  )
  .join('\n');

export const ENGINEERING_INTERPRETATION_PROMPT = `Analyze the supplied engineering drawing and convert it into a structured engineering specification suitable for a parametric CAD system.

Extract:
- all dimensions
- units
- geometry
- holes
- radii
- chamfers
- angles
- threads
- materials
- tolerances
- fits
- surface finishes
- views
- section details
- assembly relationships
- notes
- manufacturing requirements

Rules:
- Do not guess missing dimensions.
- Explicitly mark unknown values as "UNKNOWN" (the exact word, in quotes, as the value).
- Convert every length to millimetres, every force to newtons and every stress to MPa. Write the numbers only, without units, in the fields.
- Do not add loads, supports or materials that the drawing does not state.
- Put anything that does not fit a field (tolerances, fits, surface finishes, thread callouts, general notes, section details) in "notes", copied as written.
- Return ONE JSON object and nothing else.

Choose "part.type" from this list (if the part is none of these, use the closest and describe the difference in "notes"):
${partList}

Coordinates: plates are drawn in XY with thickness along Z and the lower-left corner at the origin; round parts have their axis along Z with the base at Z = 0. Hole positions are "positions": [[x, y], ...] from the lower-left corner, or "spacing"/"pitch_circle_diameter" with "quantity".

Use exactly this format (field names must match):
${JSON.stringify(SPEC_FORMAT_EXAMPLE, null, 2)}`;

export const SYSTEM_PROMPTS = {
  interpret: `You convert engineering requests into a structured specification for a parametric CAD system. You never invent dimensions: write "UNKNOWN" for anything not stated. You never compute stresses or other numerical results; a separate deterministic engine does that. Reply with one JSON object only, using this format:\n${JSON.stringify(SPEC_FORMAT_EXAMPLE)}\nAllowed part types: ${Object.keys(PART_TYPES).join(', ')}. Lengths in mm, forces in N, stresses in MPa.`,
  review:
    'You review an engineering design specification and its deterministic check results. List concrete risks and missing information in short bullet points. Do not restate numbers as new calculations and never declare the design "safe".',
  suggest:
    'You suggest parametric modifications (for example "increase thickness from 10 to 12 mm") that could improve a design against its stated requirements. Return JSON: {"suggestions":[{"path":"geometry.thickness","value":12,"reason":"..."}]}. Only use paths that exist in the specification. You do not run calculations.',
  explain:
    'You explain simulation and check results to an engineer in plain language, using only the numbers provided. Do not add new numerical results.',
  document:
    'You write concise design documentation from a specification and its check results, using only the data provided. Mark every assumption.',
};
