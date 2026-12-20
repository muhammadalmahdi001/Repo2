// Offline structured editor format: PART / DIMENSIONS / MATERIAL / FEATURES / LOADS / CONSTRAINTS /
// ANALYSIS / DRAWING sections with "Key: value" lines. It is the same specification as the JSON, in
// a form a person can type without any AI. parseStructured() and formatStructured() round-trip.
import {
  DIRECTIONS,
  PART_TYPES,
  STATUS,
  canonicalPartType,
  emptySpec,
  isUnknownToken,
  mark,
  put,
} from './schema.js';
import { GENERIC_ALIASES, defaultMaterials, specMaterial } from './materials.js';
import { QUANTITY_SOURCE, convert, formatNumber, parseNumber, quantityOf } from './units.js';

const SECTION_NAMES = {
  part: 'part',
  dimensions: 'dimensions',
  dimension: 'dimensions',
  geometry: 'dimensions',
  material: 'material',
  features: 'features',
  feature: 'features',
  assembly: 'assembly',
  load: 'loads',
  loads: 'loads',
  constraint: 'constraints',
  constraints: 'constraints',
  supports: 'constraints',
  analysis: 'analysis',
  simulation: 'analysis',
  requirements: 'requirements',
  requirement: 'requirements',
  drawing: 'drawing',
  notes: 'notes',
};

export const looksStructured = (text) =>
  /^\s*(part|dimensions?|geometry|material|features?|loads?|constraints?|analysis|simulation|drawing)\s*:?\s*$/im.test(
    text,
  ) && /^\s*part\s*:?\s*$/im.test(text);

const KEY_ROLE = {
  length: 'length',
  width: 'width',
  height: 'height',
  thickness: 'thickness',
  diameter: 'diameter',
  'outer diameter': 'outer_diameter',
  od: 'outer_diameter',
  'inner diameter': 'inner_diameter',
  id: 'inner_diameter',
  'bore diameter': 'bore_diameter',
  bore: 'bore_diameter',
  'leg a': 'leg_a',
  'leg b': 'leg_b',
  radius: 'radius',
  depth: 'depth',
};

function quantityIn(text, quantity) {
  const m = new RegExp(`^\\s*${QUANTITY_SOURCE}\\s*$`, 'i').exec(text.trim());
  if (m) {
    if (quantityOf(m[2]) !== quantity) throw new Error(`"${text.trim()}" is not a ${quantity}`);
    return { value: convert(parseNumber(m[1]), m[2], quantity), bare: false };
  }
  const n = parseNumber(text.trim());
  if (n === null) throw new Error(`"${text.trim()}" is not a number with a unit`);
  return { value: n, bare: true };
}

// "diameter 12 mm, quantity 2, spacing 80 mm, at 60, 50"
const ATTRIBUTES = [
  ['pitch circle diameter', 'pitch_circle_diameter', 'length'],
  ['pcd', 'pitch_circle_diameter', 'length'],
  ['bore diameter', 'bore_diameter', 'length'],
  ['bore depth', 'bore_depth', 'length'],
  ['edge distance', 'edge_distance', 'length'],
  ['diameter', 'diameter', 'length'],
  ['dia', 'diameter', 'length'],
  ['quantity', 'quantity', 'count'],
  ['qty', 'quantity', 'count'],
  ['count', 'quantity', 'count'],
  ['spacing', 'spacing', 'length'],
  ['pitch', 'spacing', 'length'],
  ['radius', 'radius', 'length'],
  ['distance', 'distance', 'length'],
  ['depth', 'depth', 'length'],
  ['width', 'width', 'length'],
  ['length', 'length', 'length'],
  ['value', 'value', 'any'],
  ['direction', 'direction', 'text'],
  ['location', 'location', 'text'],
  ['at', 'at', 'pair'],
];

function parseAttributes(line, spec, path) {
  const issues = [];
  const out = {};
  const keyRe = new RegExp(
    `\\b(${ATTRIBUTES.map(([k]) => k.replace(/ /g, '\\s+')).join('|')})\\b\\s*(?:=|:)?\\s*`,
    'gi',
  );
  const marks = [...line.matchAll(keyRe)];
  const lead = marks.length ? line.slice(0, marks[0].index) : line;
  const leadClean = lead.replace(/[,;]\s*$/, '').trim();
  if (leadClean) out.__lead = leadClean;
  marks.forEach((m, i) => {
    const raw = line
      .slice(m.index + m[0].length, marks[i + 1]?.index ?? line.length)
      .replace(/[,;]\s*$/, '')
      .trim();
    const [, key, kind] = ATTRIBUTES.find(
      ([k]) =>
        k.replace(/ /g, '\\s+') && new RegExp(`^${k.replace(/ /g, '\\s+')}$`, 'i').test(m[1]),
    );
    try {
      if (kind === 'length') out[key] = quantityIn(raw, 'length').value;
      else if (kind === 'count') out[key] = Number(raw);
      else if (kind === 'pair')
        out[key] = raw
          .split(/[\s,]+/)
          .filter(Boolean)
          .slice(0, 2)
          .map(Number);
      else if (kind === 'text') out[key] = raw.toLowerCase().replace(/\s+/g, '_');
      else out[key] = raw;
    } catch (e) {
      issues.push(`${path}: ${e.message}`);
    }
  });
  return { out, issues };
}

export function parseStructured(text, { materials = defaultMaterials } = {}) {
  const spec = emptySpec('structured');
  const issues = [];
  let section = null;
  const nameLine = /^\s*(?:project|name)\s*:\s*(.+)$/i.exec(text);
  if (nameLine) spec.project = nameLine[1].trim().replace(/\s+/g, '_').toLowerCase();
  const lines = String(text).split(/\r?\n/);
  lines.forEach((raw, n) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const head = /^([A-Za-z ]+?)\s*:?\s*$/.exec(line);
    if (head && SECTION_NAMES[head[1].trim().toLowerCase()]) {
      section = SECTION_NAMES[head[1].trim().toLowerCase()];
      return;
    }
    const where = `line ${n + 1}`;
    const kv = /^([^:]+?)\s*:\s*(.*)$/.exec(line);
    try {
      switch (section) {
        case 'part': {
          const value = kv ? kv[2] : line;
          if (kv && !/^type$/i.test(kv[1].trim())) {
            if (/^name$|^project$/i.test(kv[1].trim()))
              spec.project = value.trim().replace(/\s+/g, '_').toLowerCase();
            break;
          }
          const type = canonicalPartType(value);
          if (!type)
            issues.push(
              `${where}: part type "${value}" is not one of ${Object.keys(PART_TYPES).join(', ')}`,
            );
          else put(spec, 'part.type', type, STATUS.KNOWN, 'structured editor', line);
          break;
        }
        case 'dimensions': {
          if (!kv) throw new Error(`write "Name: value mm" (${line})`);
          const role = KEY_ROLE[kv[1].trim().toLowerCase()];
          if (!role) throw new Error(`"${kv[1].trim()}" is not a dimension name`);
          if (isUnknownToken(kv[2])) {
            spec.provenance[`geometry.${role}`] = {
              status: STATUS.UNKNOWN,
              source: 'structured editor',
            };
            break;
          }
          const { value, bare } = quantityIn(kv[2], 'length');
          put(
            spec,
            `geometry.${role}`,
            value,
            bare ? STATUS.ASSUMED : STATUS.KNOWN,
            'structured editor',
            bare ? `${line} (no unit: millimetres assumed)` : line,
          );
          break;
        }
        case 'material': {
          const name = kv ? kv[2] : line;
          const found = materials.find(name);
          if (!found)
            throw new Error(
              `material "${name}" is not in the database; add it as a custom material or paste its properties`,
            );
          spec.material = specMaterial(materials.get(found.id));
          if (GENERIC_ALIASES.has(found.matchedAlias.toLowerCase()))
            mark(
              spec,
              'material',
              STATUS.ASSUMED,
              'structured editor',
              `"${found.matchedAlias}" has no grade: ${found.name} typical values are used`,
            );
          else mark(spec, 'material', STATUS.KNOWN, 'structured editor', line);
          break;
        }
        case 'features': {
          if (!kv) throw new Error('write "Hole: diameter 12 mm, quantity 2, spacing 80 mm"');
          const type = kv[1].trim().toLowerCase().replace(/\s+/g, '_');
          const kind = {
            hole: 'hole',
            holes: 'hole',
            fillet: 'fillet',
            chamfer: 'chamfer',
            counterbore: 'counterbore',
            bolt_circle: 'bolt_circle',
            keyway: 'keyway',
          }[type];
          if (!kind) throw new Error(`unknown feature "${kv[1].trim()}"`);
          const { out, issues: attrIssues } = parseAttributes(kv[2], spec, where);
          issues.push(...attrIssues);
          const feature = {
            type: kind,
            ...Object.fromEntries(Object.entries(out).filter(([k]) => k !== '__lead')),
          };
          if (out.__lead) {
            const q = new RegExp(`^${QUANTITY_SOURCE}$`, 'i').exec(out.__lead.trim());
            if (q) {
              const key =
                kind === 'fillet' ? 'radius' : kind === 'chamfer' ? 'distance' : 'diameter';
              feature[key] = convert(parseNumber(q[1]), q[2], 'length');
            }
          }
          if (feature.pitch_circle_diameter !== undefined && kind === 'hole')
            feature.type = 'bolt_circle';
          if (feature.type === 'hole' && feature.quantity === undefined) feature.quantity = 1;
          if (feature.type === 'bolt_circle' && feature.quantity === undefined)
            throw new Error('a bolt circle needs a quantity');
          const i = spec.features.length;
          spec.features.push(feature);
          for (const k of Object.keys(feature))
            if (k !== 'type')
              mark(spec, `features[${i}].${k}`, STATUS.KNOWN, 'structured editor', line);
          break;
        }
        case 'loads': {
          if (!kv) throw new Error('write "Force: 5 kN downward" or "Torque: 200 Nm"');
          const kind = kv[1].trim().toLowerCase();
          const type = {
            force: 'force',
            load: 'force',
            torque: 'torque',
            moment: 'moment',
            pressure: 'pressure',
            'rotational speed': 'rotation',
            rpm: 'rotation',
          }[kind];
          if (!type) throw new Error(`unknown load "${kv[1].trim()}"`);
          const q = new RegExp(QUANTITY_SOURCE, 'i').exec(kv[2]);
          if (!q) throw new Error('a load needs a value with a unit, for example 5 kN');
          const quantity = quantityOf(q[2]);
          const expected = {
            force: 'force',
            torque: 'moment',
            moment: 'moment',
            pressure: 'stress',
            rotation: 'speed',
          }[type];
          if (quantity !== expected)
            throw new Error(`${type} needs a ${expected} unit, not "${q[2]}"`);
          const load = {
            type,
            value: convert(parseNumber(q[1]), q[2], quantity),
            unit: {
              force: 'N',
              torque: 'N·mm',
              moment: 'N·mm',
              pressure: 'MPa',
              rotation: 'rpm',
            }[type],
            original: q[0],
          };
          const rest = kv[2].replace(q[0], ' ').toLowerCase();
          const dir = Object.keys(DIRECTIONS).find((d) =>
            new RegExp(`(^|[\\s,])${d.replace('+', '\\+')}($|[\\s,])`).test(rest),
          );
          if (dir && type === 'force')
            load.direction = dir === 'down' || dir === 'downwards' ? 'downward' : dir;
          const at = /\b(?:at|on)\s+(?:the\s+)?([a-z ]+)$/.exec(rest.trim());
          if (at) load.location = at[1].trim().replace(/\s+/g, '_');
          const i = spec.loads.length;
          spec.loads.push(load);
          mark(spec, `loads[${i}].value`, STATUS.KNOWN, 'structured editor', line);
          if (load.direction)
            mark(spec, `loads[${i}].direction`, STATUS.KNOWN, 'structured editor', line);
          if (load.location)
            mark(spec, `loads[${i}].location`, STATUS.KNOWN, 'structured editor', line);
          break;
        }
        case 'constraints': {
          const m = /^(fixed|pinned|roller|symmetry|frictionless)\s*(?::|at|on)?\s*(.*)$/i.exec(
            line,
          );
          if (!m) throw new Error('write "Fixed: mounting holes"');
          const c = { type: m[1].toLowerCase() };
          if (m[2].trim()) c.location = m[2].trim().toLowerCase().replace(/\s+/g, '_');
          const i = spec.constraints.length;
          spec.constraints.push(c);
          mark(spec, `constraints[${i}].type`, STATUS.KNOWN, 'structured editor', line);
          break;
        }
        case 'analysis': {
          const lower = line.toLowerCase();
          const fos = /(?:factor of safety|fos)\s*[:=>≥]*\s*(\d+(?:\.\d+)?)/.exec(lower);
          if (fos)
            put(
              spec,
              'requirements.minimum_factor_of_safety',
              Number(fos[1]),
              STATUS.KNOWN,
              'structured editor',
              line,
            );
          for (const [re, type] of [
            [/static|stress/, 'static'],
            [/modal|frequen/, 'modal'],
            [/buckl/, 'buckling'],
            [/thermal|temperature/, 'thermal'],
          ])
            if (re.test(lower) && !spec.analysis.some((a) => a.type === type)) {
              spec.analysis.push({ type });
              mark(
                spec,
                `analysis[${spec.analysis.length - 1}].type`,
                STATUS.KNOWN,
                'structured editor',
                line,
              );
            }
          if (/torsion/.test(lower)) spec.analysis.forEach((a) => (a.torsion = true));
          break;
        }
        case 'requirements': {
          if (!kv) throw new Error('write "Minimum factor of safety: 2.5"');
          const key = kv[1].trim().toLowerCase();
          if (/factor of safety|fos/.test(key))
            put(
              spec,
              'requirements.minimum_factor_of_safety',
              Number(kv[2]),
              STATUS.KNOWN,
              'structured editor',
              line,
            );
          else if (/deflection/.test(key))
            put(
              spec,
              'requirements.max_deflection',
              quantityIn(kv[2], 'length').value,
              STATUS.KNOWN,
              'structured editor',
              line,
            );
          else if (/mass|weight/.test(key))
            put(
              spec,
              'requirements.objective',
              'minimise_mass',
              STATUS.KNOWN,
              'structured editor',
              line,
            );
          else throw new Error(`unknown requirement "${kv[1].trim()}"`);
          break;
        }
        case 'drawing': {
          if (kv && /views?/i.test(kv[1]))
            spec.drawing.views = kv[2]
              .split(/[,;]+/)
              .map((v) => v.trim().toLowerCase())
              .filter(Boolean);
          else if (kv)
            spec.drawing[kv[1].trim().toLowerCase().replace(/\s+/g, '_')] = kv[2].trim();
          break;
        }
        case 'notes':
          spec.notes.push(line);
          break;
        case 'assembly':
          throw new Error(
            'assemblies are not supported in this version; build parts one at a time',
          );
        default:
          if (!kv || !/^(project|name)$/i.test(kv[1].trim()))
            throw new Error('start with a heading such as PART');
      }
    } catch (e) {
      issues.push(`${where}: ${e.message}`);
    }
  });
  return { spec, issues };
}

const fmt = (n) => formatNumber(n, 6);

// The structured text for any specification (the editor shows this next to the JSON).
export function formatStructured(spec) {
  const out = [];
  out.push(
    'PART',
    `Type: ${spec.part?.type ? (PART_TYPES[spec.part.type]?.label ? spec.part.type : spec.part.type) : 'UNKNOWN'}`,
  );
  if (spec.project) out.push(`Name: ${spec.project}`);
  out.push('', 'DIMENSIONS');
  const fields =
    PART_TYPES[spec.part?.type]?.fields ??
    Object.keys(spec.geometry ?? {}).map((key) => ({ key, label: key }));
  for (const f of fields)
    out.push(
      `${f.key.replace(/_/g, ' ')}: ${spec.geometry?.[f.key] === undefined ? 'UNKNOWN' : `${fmt(spec.geometry[f.key])} mm`}`,
    );
  if (spec.material) out.push('', 'MATERIAL', `${spec.material.name}`);
  if (spec.features.length) {
    out.push('', 'FEATURES');
    for (const f of spec.features) {
      const kind = f.type === 'bolt_circle' ? 'bolt circle' : f.type;
      const attrs = [];
      for (const [k, v] of Object.entries(f)) {
        if (['type', 'through', 'thread', 'target'].includes(k) || v === undefined) continue;
        attrs.push(
          k === 'at'
            ? `at ${v.map(fmt).join(', ')}`
            : `${k.replace(/_/g, ' ')} ${typeof v === 'number' ? (k === 'quantity' ? v : `${fmt(v)} mm`) : v}`,
        );
      }
      out.push(`${kind[0].toUpperCase()}${kind.slice(1)}: ${attrs.join(', ')}`);
    }
  }
  if (spec.loads.length) {
    out.push('', 'LOADS');
    for (const l of spec.loads) {
      const label = l.type[0].toUpperCase() + l.type.slice(1);
      const unit =
        { force: 'N', torque: 'N·mm', moment: 'N·mm', pressure: 'MPa', rotation: 'rpm' }[
          l.type
        ] ?? l.unit;
      out.push(
        `${label}: ${fmt(l.value)} ${unit}${l.direction ? ` ${Array.isArray(l.direction) ? l.direction.join(',') : l.direction}` : ''}${l.location ? ` at ${String(l.location).replace(/_/g, ' ')}` : ''}`,
      );
    }
  }
  if (spec.constraints.length) {
    out.push('', 'CONSTRAINTS');
    for (const c of spec.constraints)
      out.push(
        `${c.type[0].toUpperCase()}${c.type.slice(1)}${c.location ? `: ${String(c.location).replace(/_/g, ' ')}` : ''}`,
      );
  }
  const analysis = spec.analysis.map((a) => a.type);
  const fos = spec.requirements?.minimum_factor_of_safety;
  if (analysis.length || fos) {
    out.push('', 'ANALYSIS');
    if (analysis.length) out.push(analysis.join(' + '));
    if (fos) out.push(`Factor of safety: ${fos}`);
  }
  if (spec.requirements?.max_deflection)
    out.push('', 'REQUIREMENTS', `Max deflection: ${fmt(spec.requirements.max_deflection)} mm`);
  if (spec.drawing?.views?.length)
    out.push('', 'DRAWING', `Views: ${spec.drawing.views.join(', ')}`);
  return out.join('\n');
}
