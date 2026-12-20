// One entry point for "whatever the user pasted": JSON from an external AI, the structured editor
// text, or plain language. Returns the same shape every time so the UI has one code path.
import { assumptionsPanel, missingInformation, normaliseSpec, validateSpec } from './schema.js';
import { applyDefaults, parseRequest } from './parser.js';
import { looksStructured, parseStructured } from './textspec.js';
import { defaultMaterials } from './materials.js';

function extractJson(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = (fenced ? fenced[1] : text).trim();
  if (!candidate.startsWith('{')) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start < 0 || end <= start || !/"(geometry|part|features|material)"/.test(candidate))
      return null;
    return tryParse(candidate.slice(start, end + 1));
  }
  return tryParse(candidate);
}
function tryParse(s) {
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export function interpret(text, { materials = defaultMaterials } = {}) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) throw new Error('Write or paste a specification first');
  let spec;
  let kind;
  let issues = [];
  let warnings = [];
  const json = extractJson(trimmed);
  if (json) {
    kind = 'json';
    spec = normaliseSpec(json);
    // A material given by name only is looked up so its properties come from the database.
    if (spec.material && spec.material.youngs_modulus === undefined && spec.material.name) {
      const found = materials.find(spec.material.name);
      if (found) {
        const { matchedAlias, ...rest } = found;
        spec.material = { ...rest, ...spec.material, name: found.name };
        spec.provenance.material = {
          status: 'ASSUMED',
          source: 'database',
          evidence: `"${matchedAlias}" matched ${found.name}`,
        };
      } else
        issues.push(
          `Material "${spec.material.name}" is not in the database: give its properties`,
        );
    } else if (spec.material && !spec.provenance.material)
      spec.provenance.material = { status: 'KNOWN', source: 'import' };
    applyDefaults(spec);
  } else if (looksStructured(trimmed)) {
    kind = 'structured';
    ({ spec, issues } = parseStructured(trimmed, { materials }));
    applyDefaults(spec);
  } else {
    kind = 'text';
    ({ spec, warnings } = parseRequest(trimmed, { materials }));
  }
  const validation = validateSpec(spec);
  return {
    kind,
    spec,
    issues,
    warnings,
    validation,
    missing: missingInformation(spec),
    panel: assumptionsPanel(spec),
  };
}

// Re-evaluates an edited spec (from the form or JSON editor) without re-reading text.
export function reassess(spec) {
  const normalised = normaliseSpec(spec);
  return {
    kind: 'json',
    spec: normalised,
    issues: [],
    warnings: [],
    validation: validateSpec(normalised),
    missing: missingInformation(normalised),
    panel: assumptionsPanel(normalised),
  };
}
