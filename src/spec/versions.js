// Design version history (specification section 32): every real change to the specification makes a
// new version holding the parameters, the check results and a note; versions can be compared.
import { specKey } from './schema.js';
import { evaluateDesign } from './checks.js';

const clone = (v) => JSON.parse(JSON.stringify(v));

// Flat "path -> value" view used for diffs.
export function flatten(value, prefix = '', out = {}) {
  if (Array.isArray(value)) value.forEach((v, i) => flatten(v, `${prefix}[${i}]`, out));
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  else out[prefix] = value;
  return out;
}

export function diffSpecs(a, b) {
  const fa = flatten({ ...a, provenance: undefined });
  const fb = flatten({ ...b, provenance: undefined });
  const paths = [...new Set([...Object.keys(fa), ...Object.keys(fb)])]
    .filter((p) => p && !p.startsWith('provenance'))
    .sort();
  return paths.filter((p) => fa[p] !== fb[p]).map((p) => ({ path: p, from: fa[p], to: fb[p] }));
}

export class DesignHistory {
  constructor(versions = []) {
    this.versions = versions;
  }

  get latest() {
    return this.versions.at(-1) ?? null;
  }

  // Adds a version unless the specification is unchanged from the latest one. Returns the version or null.
  add(spec, { note = '', evaluation = evaluateDesign(spec), now = Date.now() } = {}) {
    const key = specKey(spec);
    if (this.latest?.key === key) return null;
    const version = {
      n: (this.latest?.n ?? 0) + 1,
      label: `V${(this.latest?.n ?? 0) + 1}`,
      key,
      created: now,
      note,
      spec: clone(spec),
      summary: {
        massKg: evaluation.mass?.massKg ?? null,
        factorOfSafety: evaluation.factorOfSafety ?? null,
        verdict: evaluation.verdict,
      },
      checks: clone(evaluation.checks ?? []),
    };
    this.versions.push(version);
    return version;
  }

  get(n) {
    const v = this.versions.find((x) => x.n === n);
    if (!v) throw new Error(`There is no version V${n}`);
    return v;
  }

  // Specification of an older version, ready to continue editing from (the history keeps both).
  restore(n) {
    return clone(this.get(n).spec);
  }

  compare(a, b) {
    const va = this.get(a);
    const vb = this.get(b);
    const num = (x, y) =>
      Number.isFinite(x) && Number.isFinite(y)
        ? { from: x, to: y, change: y - x, changePct: x === 0 ? null : ((y - x) / x) * 100 }
        : { from: x, to: y, change: null, changePct: null };
    return {
      from: va.label,
      to: vb.label,
      changes: diffSpecs(va.spec, vb.spec),
      mass: num(va.summary.massKg, vb.summary.massKg),
      factorOfSafety: num(va.summary.factorOfSafety, vb.summary.factorOfSafety),
    };
  }

  toJSON() {
    return this.versions;
  }
}
