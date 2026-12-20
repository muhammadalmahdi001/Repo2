// Deterministic natural-language reader for engineering requests. It needs no network and no AI.
// Every value it extracts is tagged KNOWN (written in the text), INFERRED (read from convention or
// context) or ASSUMED (filled in by a documented default); anything required but absent is left out
// and reported as missing information. It never invents a dimension.
import {
  DIRECTIONS,
  PART_ALIASES,
  PART_TYPES,
  STATUS,
  emptySpec,
  mark,
  put,
} from './schema.js';
import {
  NUMBER_WORD_PATTERN,
  QUANTITY_SOURCE,
  convert,
  parseNumber,
  quantityOf,
  wordToNumber,
} from './units.js';
import { GENERIC_ALIASES, defaultMaterials, specMaterial } from './materials.js';

// ISO 273 medium-series clearance holes for metric bolts (mm).
export const ISO273_MEDIUM = {
  3: 3.4,
  4: 4.5,
  5: 5.5,
  6: 6.6,
  8: 9,
  10: 11,
  12: 13.5,
  14: 15.5,
  16: 17.5,
  20: 22,
  24: 26,
  30: 33,
};

const DIM_WORDS = 'wide|width|high|tall|height|thick|thickness|long|length|deep|depth';
const BEFORE_LABEL =
  /(outer diameter|outside diameter|inner diameter|inside diameter|bore diameter|pitch circle diameter|bolt circle diameter|overall width|overall height|overall length|overall thickness|plate thickness|wall thickness|width|height|thickness|length|diameter|radius|depth|leg a|leg b|od|id|pcd|bore)\s*(?:of|is|=|:|to|at|about|approximately|approx\.?|around)?\s*(?:of\s+)?$/i;
const AFTER_LABEL =
  /^\s*(?:overall\s+|in\s+|of\s+)?(wide|width|high|tall|height|thick|thickness|long|length|deep|depth|outer diameter|outside diameter|inner diameter|inside diameter|diameter|dia\.?|radius|od|id|bore)\b/i;
const ROLE = {
  wide: 'width',
  width: 'width',
  high: 'height',
  tall: 'height',
  height: 'height',
  thick: 'thickness',
  thickness: 'thickness',
  long: 'length',
  length: 'length',
  deep: 'depth',
  depth: 'depth',
  diameter: 'diameter',
  dia: 'diameter',
  'dia.': 'diameter',
  radius: 'radius',
  od: 'outer_diameter',
  'outer diameter': 'outer_diameter',
  'outside diameter': 'outer_diameter',
  id: 'inner_diameter',
  'inner diameter': 'inner_diameter',
  'inside diameter': 'inner_diameter',
  bore: 'bore_diameter',
  'bore diameter': 'bore_diameter',
  'overall width': 'width',
  'overall height': 'height',
  'overall length': 'length',
  'overall thickness': 'thickness',
  'plate thickness': 'thickness',
  'wall thickness': 'wall',
  pcd: 'pcd',
  'pitch circle diameter': 'pcd',
  'bolt circle diameter': 'pcd',
  'leg a': 'leg_a',
  'leg b': 'leg_b',
};

const roleOf = (label) => ROLE[label.toLowerCase().replace(/\s+/g, ' ')] ?? null;

class Reader {
  constructor(text, materials) {
    this.text = String(text)
      .replace(/[×✕]/g, 'x')
      .replace(/[–—]/g, '-')
      .replace(/\u00a0/g, ' ');
    this.materials = materials;
    this.spec = emptySpec('untitled');
    this.claimed = [];
    this.notes = [];
    this.warnings = [];
    this.quantities = this.scan();
  }

  scan() {
    const out = [];
    const re = new RegExp(QUANTITY_SOURCE, 'gi');
    for (const m of this.text.matchAll(re)) {
      const unit = m[2];
      const quantity = quantityOf(unit);
      const value = parseNumber(m[1]);
      if (!quantity || value === null) continue;
      out.push({
        value,
        unit,
        quantity,
        internal: convert(value, unit, quantity),
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
      });
    }
    return out;
  }

  free(start, end) {
    return !this.claimed.some(([a, b]) => start < b && end > a);
  }
  claim(start, end) {
    this.claimed.push([start, end]);
  }
  claimQ(q) {
    this.claim(q.start, q.end);
  }

  // Window of text around a position, never crossing a sentence break.
  breakBefore(i) {
    const m = [...this.text.slice(0, i).matchAll(/[;\n]|\.(?=\s|$)/g)].pop();
    return m ? m.index + 1 : 0;
  }
  breakAfter(i) {
    const m = /[;\n]|\.(?=\s|$)/.exec(this.text.slice(i));
    return m ? i + m.index : this.text.length;
  }
  before(i, n = 50) {
    return this.text.slice(Math.max(this.breakBefore(i), i - n), i);
  }
  after(i, n = 60) {
    return this.text.slice(i, Math.min(this.breakAfter(i), i + n));
  }
  evidence(start, end) {
    return this.text
      .slice(Math.max(0, start - 12), Math.min(this.text.length, end + 12))
      .replace(/\s+/g, ' ')
      .trim();
  }
}

// ------------------------------------------------------------------ part type
function readPartType(r) {
  const t = r.text.toLowerCase().replace(/[-_]/g, ' ');
  let best = null;
  for (const [alias, type] of Object.entries(PART_ALIASES)) {
    const a = alias.replace(/[-_]/g, ' ');
    const m = new RegExp(`\\b${a.replace(/ /g, '\\s+')}s?\\b`).exec(t);
    if (!m) continue;
    // Longest alias wins ("mounting bracket" over "bracket"); earlier mention breaks ties.
    if (!best || a.length > best.len || (a.length === best.len && m.index < best.index))
      best = { type, len: a.length, index: m.index, text: m[0] };
  }
  if (!best) return;
  let type = best.type;
  if (type === 'shaft' && /\b(hollow|tubular)\b/.test(t)) type = 'tube';
  put(r.spec, 'part.type', type, STATUS.KNOWN, 'text', best.text);
  const nameMatch = /(?:called|named)\s+"?([\w -]{2,40})"?/i.exec(r.text);
  r.spec.project = nameMatch
    ? nameMatch[1].trim().replace(/\s+/g, '_').toLowerCase()
    : `${type}_${Date.now().toString(36).slice(-4)}`;
}

// ------------------------------------------------------------------ requirements
function readRequirements(r) {
  const fos =
    /(?:minimum\s+|min\.?\s+|at least\s+)?(?:factor of safety|safety factor|fos|f\.o\.s\.?)\s*(?:of|is|=|>=|>|≥|:|at least|minimum of|min\.?|above|greater than)?\s*(?:of\s+)?(\d+(?:\.\d+)?)/i.exec(
      r.text,
    );
  if (fos) {
    put(
      r.spec,
      'requirements.minimum_factor_of_safety',
      Number(fos[1]),
      STATUS.KNOWN,
      'text',
      r.evidence(fos.index, fos.index + fos[0].length),
    );
    r.claim(fos.index, fos.index + fos[0].length);
  }
  const defl = new RegExp(
    `(?:max(?:imum)?\\s+)?deflection\\s*(?:of|<=|<|under|below|less than|no more than|not exceeding|limit(?:ed)? to)?\\s*${QUANTITY_SOURCE}`,
    'i',
  ).exec(r.text);
  if (defl && quantityOf(defl[2]) === 'length') {
    put(
      r.spec,
      'requirements.max_deflection',
      convert(parseNumber(defl[1]), defl[2], 'length'),
      STATUS.KNOWN,
      'text',
      r.evidence(defl.index, defl.index + defl[0].length),
    );
    r.claim(defl.index, defl.index + defl[0].length);
  }
  if (
    /\b(minimum mass|minimise (?:the )?(?:mass|weight)|minimize (?:the )?(?:mass|weight)|lightest|lightweight|light weight|reduce weight)\b/i.test(
      r.text,
    )
  )
    put(
      r.spec,
      'requirements.objective',
      'minimise_mass',
      STATUS.KNOWN,
      'text',
      'minimise mass',
    );
  const temp = /operating temperature\s*(?:of|is|=|:)?\s*(-?\d+(?:\.\d+)?)\s*°?\s*C\b/i.exec(
    r.text,
  );
  if (temp)
    put(
      r.spec,
      'requirements.operating_temperature',
      Number(temp[1]),
      STATUS.KNOWN,
      'text',
      temp[0],
    );
}

// ------------------------------------------------------------------ material
function readMaterial(r) {
  const found = r.materials.find(r.text.replace(/\b(\d+)\s*(?:mm|kn|mpa)\b/gi, ' '));
  const yieldMatch = new RegExp(
    `yield(?:\\s+strength)?\\s*(?:of|is|=|:)?\\s*${QUANTITY_SOURCE}`,
    'i',
  ).exec(r.text);
  const modulusMatch = new RegExp(
    `(?:young'?s\\s+)?modulus\\s*(?:of|is|=|:)?\\s*${QUANTITY_SOURCE}`,
    'i',
  ).exec(r.text);
  if (!found && !yieldMatch) return;
  if (found) {
    const m = r.materials.get(found.id);
    r.spec.material = specMaterial(m);
    const generic = GENERIC_ALIASES.has(found.matchedAlias.toLowerCase());
    if (generic) {
      mark(
        r.spec,
        'material',
        STATUS.ASSUMED,
        'text',
        `The text says "${found.matchedAlias}" without a grade; typical ${m.name} values are used`,
      );
      r.notes.push(
        `Material "${found.matchedAlias}" has no grade: ${m.name} was assumed. Give the grade (for example S355 or 6061-T6) to use exact values.`,
      );
    } else mark(r.spec, 'material', STATUS.KNOWN, 'text', found.matchedAlias);
  }
  for (const [match, key, quantity] of [
    [yieldMatch, 'yield_strength', 'stress'],
    [modulusMatch, 'youngs_modulus', 'stress'],
  ]) {
    if (!match || quantityOf(match[2]) !== quantity) continue;
    r.spec.material = r.spec.material ?? {
      name: 'Custom material',
      source: 'stated in the request',
      nominal: true,
    };
    r.spec.material[key] = convert(parseNumber(match[1]), match[2], 'stress');
    mark(r.spec, `material.${key}`, STATUS.KNOWN, 'text', match[0]);
    if (!r.spec.provenance.material)
      mark(r.spec, 'material', STATUS.KNOWN, 'text', 'values stated in the request');
    r.claim(match.index, match.index + match[0].length);
  }
}

// ------------------------------------------------------------------ loads and supports
const LOCATIONS = [
  [/\b(top|upper)\b/, 'top_surface'],
  [/\b(bottom|lower|underside)\b/, 'bottom_surface'],
  [/\b(free end|tip|far end|end of the (?:beam|shaft))\b/, 'free_end'],
  [/\b(mid[- ]?span|centre|center|middle|midpoint)\b/, 'centre'],
  [/\b(?:mounting |bolt |fixing )?holes?\b/, 'mounting_holes'],
  [/\b(base|foot|root)\b/, 'base'],
  [/\b(left)\b/, 'left_end'],
  [/\b(right)\b/, 'right_end'],
  [/\b(inner|inside|bore)\b/, 'inner_surface'],
  [/\b(outer|outside)\b/, 'outer_surface'],
  [/\b(end)\b/, 'end'],
];
const locationOf = (s) => LOCATIONS.find(([re]) => re.test(s.toLowerCase()))?.[1];

function readLoads(r) {
  for (const q of r.quantities) {
    if (!r.free(q.start, q.end)) continue;
    const around =
      `${r.before(q.start, 45)} ${r.text.slice(q.end, r.breakAfter(q.end)).slice(0, 60)}`.toLowerCase();
    const near = r.text
      .slice(Math.max(0, q.start - 40), Math.min(r.text.length, q.end + 40))
      .toLowerCase();
    let load = null;
    if (q.quantity === 'force' && !/\bpreload\b/.test(near))
      load = { type: 'force', value: q.internal, unit: 'N' };
    else if (q.quantity === 'moment')
      load = {
        type:
          /bending|moment/.test(near) && !/torque|torsion|twist/.test(near)
            ? 'moment'
            : 'torque',
        value: q.internal,
        unit: 'N·mm',
      };
    else if (
      q.quantity === 'stress' &&
      /pressure|pressur/.test(near) &&
      !/yield|modulus|strength|stress limit/.test(near)
    )
      load = { type: 'pressure', value: q.internal, unit: 'MPa' };
    else if (q.quantity === 'speed')
      load = { type: 'rotation', value: q.internal, unit: 'rpm' };
    if (!load) continue;
    const dirWord = Object.keys(DIRECTIONS)
      .filter((k) => !k.startsWith('+') && !k.startsWith('-'))
      .find((k) => new RegExp(`\\b${k}\\b`).test(around));
    if (dirWord && load.type === 'force')
      load.direction = dirWord === 'downwards' || dirWord === 'down' ? 'downward' : dirWord;
    const loc =
      locationOf(
        r.text
          .slice(q.end, Math.min(r.breakAfter(q.end), q.end + 80))
          .replace(/^.*?\b(at|on|to|over|across|from)\b/, '$1'),
      ) ?? undefined;
    const index = r.spec.loads.length;
    r.spec.loads.push({ ...load, original: q.text });
    mark(r.spec, `loads[${index}].value`, STATUS.KNOWN, 'text', r.evidence(q.start, q.end));
    if (load.direction)
      mark(r.spec, `loads[${index}].direction`, STATUS.KNOWN, 'text', load.direction);
    if (loc) {
      r.spec.loads[index].location = loc;
      mark(
        r.spec,
        `loads[${index}].location`,
        STATUS.INFERRED,
        'text',
        `from the wording near "${q.text}"`,
      );
    }
    r.claimQ(q);
  }
}

function readConstraints(r) {
  const re =
    /\b(fixed|clamped|built[- ]in|encastre|rigidly (?:held|supported|mounted)|pinned|simply supported|bolted)\b\s*(?:at|on|along|to|by|through|via)?\s*(?:the\s+)?([a-z ]{0,32})/gi;
  for (const m of r.text.matchAll(re)) {
    const word = m[1].toLowerCase();
    const type = /pinned|simply/.test(word) ? 'pinned' : 'fixed';
    const loc = locationOf(m[2]) ?? undefined;
    const c = { type };
    if (loc) c.location = loc;
    const i = r.spec.constraints.length;
    r.spec.constraints.push(c);
    mark(r.spec, `constraints[${i}].type`, STATUS.KNOWN, 'text', m[0].trim());
    if (loc) mark(r.spec, `constraints[${i}].location`, STATUS.KNOWN, 'text', m[2].trim());
  }
}

// ------------------------------------------------------------------ holes
const COUNT_WORD = new RegExp(`^(?:${NUMBER_WORD_PATTERN})$`, 'i');

function maskQuantities(r, from, to, text) {
  let out = text;
  for (const q of [...r.quantities]
    .filter((x) => x.start >= from && x.end <= to)
    .sort((a, b) => b.start - a.start))
    out = `${out.slice(0, q.start - from)} Q ${out.slice(q.end - from)}`;
  return out;
}

function readHoles(r) {
  const re = /\bholes?\b/gi;
  const hits = [...r.text.matchAll(re)];
  let previousEnd = 0;
  for (const hit of hits) {
    if (hit.index < previousEnd) continue; // already covered by the previous group's trailing description
    const lo = Math.max(r.breakBefore(hit.index), hit.index - 60, previousEnd);
    const hi = Math.min(r.breakAfter(hit.index), hit.index + 100);
    const beforeText = r.text.slice(lo, hit.index);
    const nextHole = hits.find((h) => h.index > hit.index);
    const stop = nextHole ? Math.min(hi, nextHole.index) : hi;
    const cut = /\b(fillet|chamfer|apply|load|force|material|fixed|using|use steel)\b/i.exec(
      r.text.slice(hit.index + hit[0].length, stop),
    );
    const afterEnd = cut ? hit.index + hit[0].length + cut.index : stop;
    const feature = { type: 'hole', through: true };
    const marks = [];

    // count: nearest number or number word before "holes"
    const masked = maskQuantities(r, lo, hit.index, beforeText);
    const tokens = masked.trim().split(/\s+/).filter(Boolean);
    for (let i = tokens.length - 1; i >= Math.max(0, tokens.length - 6); i--) {
      const tk = tokens[i].replace(/x$/i, '');
      if (/^\d+$/.test(tk) || COUNT_WORD.test(tk)) {
        const n = wordToNumber(tk);
        if (Number.isInteger(n) && n >= 1) {
          feature.quantity = n;
          marks.push(['quantity', STATUS.KNOWN, tokens.slice(i).join(' ')]);
        }
        break;
      }
    }

    // diameter directly before "holes": "12 mm mounting holes", "12 mm diameter holes"
    const beforeQs = r.quantities.filter(
      (q) =>
        q.start >= lo &&
        q.end <= hit.index &&
        q.quantity === 'length' &&
        r.free(q.start, q.end),
    );
    const lastQ = beforeQs.at(-1);
    if (lastQ) {
      const gap = r.text.slice(lastQ.end, hit.index);
      const words = gap.trim().split(/\s+/).filter(Boolean);
      const okWords =
        words.length <= 3 &&
        !new RegExp(`\\b(${DIM_WORDS})\\b`, 'i').test(gap) &&
        !/\b(and|with|has|have|the|of|each)\b/i.test(gap.replace(/\bdia(meter)?\b/i, ''));
      if (okWords) {
        feature.diameter = lastQ.internal;
        marks.push([
          'diameter',
          STATUS.KNOWN,
          r.evidence(lastQ.start, hit.index + hit[0].length),
        ]);
        r.claimQ(lastQ);
      }
    }
    const thread =
      /\bM(\d{1,2})\b/.exec(beforeText) ??
      /\bM(\d{1,2})\b/.exec(r.text.slice(hit.index, afterEnd));
    if (thread && feature.diameter === undefined && ISO273_MEDIUM[Number(thread[1])]) {
      feature.diameter = ISO273_MEDIUM[Number(thread[1])];
      feature.thread = `M${thread[1]}`;
      marks.push([
        'diameter',
        STATUS.ASSUMED,
        `ISO 273 medium clearance hole for M${thread[1]} (${feature.diameter} mm)`,
      ]);
    }

    // description after "holes": diameter, spacing, pitch circle, edge distance
    const afterQs = r.quantities.filter(
      (q) =>
        q.start >= hit.index &&
        q.end <= afterEnd &&
        q.quantity === 'length' &&
        r.free(q.start, q.end),
    );
    for (const q of afterQs) {
      const b = r.text.slice(Math.max(hit.index, q.start - 40), q.start).toLowerCase();
      const a = r.text.slice(q.end, Math.min(afterEnd, q.end + 40)).toLowerCase();
      let role = null;
      if (
        /^\s*(pcd|pitch circle|bolt circle|bcd)/.test(a) ||
        /(pcd|pitch circle(?: diameter)?|bolt circle(?: diameter)?|bcd)\s*(?:of|=|:)?\s*$/.test(
          b,
        )
      )
        role = 'pcd';
      else if (
        /^\s*(apart|spacing|pitch|between|centre|center|c\/c)/.test(a) ||
        /(spaced|spacing|pitch|centres?|centers?|apart)\s*(?:of|at|by)?\s*$/.test(b)
      )
        role = 'spacing';
      else if (/^\s*(?:from|off)\s+(?:the\s+)?(?:edge|side|end|corner)/.test(a)) role = 'edge';
      else if (/^\s*(?:in\s+)?(diameter|dia\b)/.test(a) || /(diameter|dia\.?|of)\s*$/.test(b))
        role = 'diameter';
      if (role === 'spacing') {
        feature.spacing = q.internal;
        marks.push(['spacing', STATUS.KNOWN, r.evidence(q.start, q.end)]);
      } else if (role === 'pcd') {
        feature.pitch_circle_diameter = q.internal;
        marks.push(['pitch_circle_diameter', STATUS.KNOWN, r.evidence(q.start, q.end)]);
      } else if (role === 'edge') {
        feature.edge_distance = q.internal;
        marks.push(['edge_distance', STATUS.KNOWN, r.evidence(q.start, q.end)]);
      } else if (role === 'diameter' && feature.diameter === undefined) {
        feature.diameter = q.internal;
        marks.push(['diameter', STATUS.KNOWN, r.evidence(q.start, q.end)]);
      } else continue;
      r.claimQ(q);
    }
    if (
      feature.diameter === undefined &&
      afterQs.length === 1 &&
      !afterQs[0].claimedByRole &&
      r.free(afterQs[0].start, afterQs[0].end)
    ) {
      const q = afterQs[0];
      feature.diameter = q.internal;
      marks.push([
        'diameter',
        STATUS.INFERRED,
        `${r.evidence(q.start, q.end)} (read as the hole diameter)`,
      ]);
      r.claimQ(q);
    }

    // Only keep a group that says something: a bare mention such as "holes are drilled" is ignored.
    if (
      feature.diameter === undefined &&
      feature.quantity === undefined &&
      feature.spacing === undefined &&
      feature.pitch_circle_diameter === undefined
    )
      continue;
    if (feature.pitch_circle_diameter !== undefined)
      feature.type = feature.type === 'hole' ? 'bolt_circle' : feature.type;
    if (feature.quantity === undefined) {
      feature.quantity = feature.spacing !== undefined ? 2 : 1;
      marks.push([
        'quantity',
        STATUS.INFERRED,
        feature.spacing !== undefined
          ? 'spacing given between holes, so a pair'
          : 'a single hole',
      ]);
    }
    if (/\bcounterbor/i.test(r.text.slice(lo, afterEnd))) feature.counterbore = true;
    const index = r.spec.features.length;
    r.spec.features.push(feature);
    for (const [key, status, ev] of marks)
      mark(r.spec, `features[${index}].${key}`, status, 'text', ev);
    previousEnd = afterEnd;
  }
}

// ------------------------------------------------------------------ fillets, chamfers
function readEdgeFeatures(r) {
  for (const [kind, word, key] of [
    ['fillet', 'fillets?|rounded? (?:corners|edges)|radiused|rounded', 'radius'],
    ['chamfer', 'chamfers?|chamfered|bevel(?:led|ed)?', 'distance'],
  ]) {
    const patterns = [
      new RegExp(`${QUANTITY_SOURCE}\\s*(?:radius\\s*)?(?:${word})`, 'gi'),
      new RegExp(
        `(?:${word})\\s*(?:of|radius|distance|size|=|:)?\\s*(?:of\\s+)?${QUANTITY_SOURCE}`,
        'gi',
      ),
    ];
    for (const re of patterns) {
      for (const m of r.text.matchAll(re)) {
        const unit = m[0].match(new RegExp(QUANTITY_SOURCE, 'i'));
        if (!unit || quantityOf(unit[2]) !== 'length') continue;
        const q = r.quantities.find(
          (x) =>
            x.start >= m.index && x.end <= m.index + m[0].length && x.quantity === 'length',
        );
        if (!q || !r.free(q.start, q.end)) continue;
        const f = {
          type: kind,
          [key]: q.internal,
          target: /\ball\b.*\bedges\b/i.test(r.after(q.end, 40)) ? 'all_edges' : 'corners',
        };
        const i = r.spec.features.length;
        r.spec.features.push(f);
        mark(r.spec, `features[${i}].${key}`, STATUS.KNOWN, 'text', r.evidence(q.start, q.end));
        mark(
          r.spec,
          `features[${i}].target`,
          STATUS.ASSUMED,
          'default',
          'No edges were named: the four plan corners (edges parallel to the thickness) are used',
        );
        r.claimQ(q);
      }
    }
  }
}

// ------------------------------------------------------------------ dimensions
function setGeometry(r, key, value, status, evidence) {
  if (r.spec.geometry[key] !== undefined) {
    if (Math.abs(r.spec.geometry[key] - value) > 1e-9)
      r.warnings.push(
        `"${key.replace(/_/g, ' ')}" appears twice with different values (${r.spec.geometry[key]} and ${value} mm); the first was used`,
      );
    return false;
  }
  put(r.spec, `geometry.${key}`, value, status, 'text', evidence);
  return true;
}

function mapRole(role, type, spec) {
  const g = spec.geometry;
  if (role === 'pcd' || role === 'depth' || role === 'wall') return role;
  if (role === 'radius') return 'radius';
  if (type === 'plate' || type === 'bracket') return role === 'length' ? 'width' : role;
  if (type === 'tube' || type === 'housing')
    return role === 'diameter'
      ? g.outer_diameter === undefined
        ? 'outer_diameter'
        : 'inner_diameter'
      : role;
  if (type === 'flange') return role === 'diameter' ? 'outer_diameter' : role;
  if (type === 'l_bracket')
    return role === 'width' ? 'leg_a' : role === 'height' ? 'leg_b' : role;
  if (type === 'block' && role === 'diameter') return null;
  return role;
}

function readDimensions(r) {
  const type = r.spec.part.type;
  // Sizes given as 120 x 100 x 10 mm
  const triple = new RegExp(
    `(\\d+(?:\\.\\d+)?)\\s*(?:(mm|cm|m|inch(?:es)?)\\s*)?x\\s*(\\d+(?:\\.\\d+)?)\\s*(?:(mm|cm|m|inch(?:es)?)\\s*)?(?:x\\s*(\\d+(?:\\.\\d+)?)\\s*)?(mm|cm|m|inch(?:es)?)?`,
    'gi',
  );
  for (const m of r.text.matchAll(triple)) {
    const end = m.index + m[0].length;
    if (
      /^\s*(?:[a-z-]+\s+){0,2}(?:holes?|bolts?|screws?|fillets?|chamfers?|ribs?)/i.test(
        r.text.slice(end, end + 30),
      )
    )
      continue;
    if (!r.free(m.index, end)) continue;
    const unit = m[6] ?? m[4] ?? m[2];
    const nums = [m[1], m[3], m[5]].filter(Boolean).map(Number);
    const mm = nums.map((n) => (unit ? convert(n, unit, 'length') : n));
    const order = {
      plate: ['width', 'height', 'thickness'],
      bracket: ['width', 'height', 'thickness'],
      block: ['length', 'width', 'height'],
      l_bracket: ['leg_a', 'leg_b', 'thickness'],
    }[type];
    if (!order || nums.length < 2) continue;
    order
      .slice(0, nums.length)
      .forEach((key, i) =>
        setGeometry(
          r,
          key,
          mm[i],
          STATUS.INFERRED,
          `"${m[0].trim()}" read in the order ${order.slice(0, nums.length).join(' x ')}`,
        ),
      );
    if (!unit) r.warnings.push(`"${m[0].trim()}" has no unit: millimetres were assumed`);
    r.claim(m.index, end);
  }
  for (const q of r.quantities) {
    if (q.quantity !== 'length' || !r.free(q.start, q.end)) continue;
    const beforeText = r.before(q.start, 40);
    let b = BEFORE_LABEL.exec(beforeText);
    // "50 mm diameter 400 mm long": the word "diameter" belongs to the quantity in front of it.
    if (b) {
      const labelStart = q.start - beforeText.length + b.index;
      const prev = r.quantities.find(
        (x) => x.end <= labelStart && /^\s*$/.test(r.text.slice(x.end, labelStart)),
      );
      // ...unless that quantity already has a label of its own ("outer diameter 160 mm inner diameter 120 mm").
      if (prev && !BEFORE_LABEL.test(r.before(prev.start, 40))) b = null;
    }
    const a = AFTER_LABEL.exec(r.after(q.end, 30));
    const label = b?.[1] ?? a?.[1];
    if (!label) continue;
    let role = roleOf(label);
    if (!role) continue;
    if (/^(?:outer|outside)/i.test(label) && b) role = 'outer_diameter';
    role = mapRole(role, type, r.spec);
    if (!role) continue;
    const value = q.internal;
    if (role === 'radius') {
      if (['shaft', 'cylinder'].includes(type))
        setGeometry(
          r,
          'diameter',
          value * 2,
          STATUS.INFERRED,
          `${r.evidence(q.start, q.end)} (radius doubled)`,
        );
      else if (['tube', 'housing', 'flange'].includes(type))
        setGeometry(
          r,
          'outer_diameter',
          value * 2,
          STATUS.INFERRED,
          `${r.evidence(q.start, q.end)} (radius doubled)`,
        );
      else continue;
    } else if (role === 'wall') {
      r.notes.push(
        `Wall thickness ${value} mm was given; the inner diameter is derived from it when the outer diameter is known.`,
      );
      r.wall = value;
    } else if (['depth', 'pcd'].includes(role)) continue;
    else if (!setGeometry(r, role, value, STATUS.KNOWN, r.evidence(q.start, q.end))) continue;
    r.claimQ(q);
  }
  // Labelled bare numbers: "width 120" (no unit) are read as millimetres, and flagged as assumed.
  const bare = new RegExp(
    `\\b(${BEFORE_LABEL.source.slice(1, BEFORE_LABEL.source.indexOf(')'))})\\s*(?:of|is|=|:)?\\s*(\\d+(?:\\.\\d+)?)(?![\\d.]*\\s*(?:x\\b|mm\\b|cm\\b|m\\b|inch|ft\\b|µm|°|"))`,
    'gi',
  );
  for (const m of r.text.matchAll(bare)) {
    if (!r.free(m.index, m.index + m[0].length)) continue;
    const role = mapRole(roleOf(m[1]) ?? '', type, r.spec);
    if (!role || ['depth', 'pcd', 'radius', 'wall'].includes(role)) continue;
    if (
      setGeometry(
        r,
        role,
        Number(m[2]),
        STATUS.ASSUMED,
        `${m[0].trim()} (no unit given, millimetres assumed)`,
      )
    )
      r.claim(m.index, m.index + m[0].length);
  }
  if (
    r.wall !== undefined &&
    r.spec.geometry.outer_diameter !== undefined &&
    r.spec.geometry.inner_diameter === undefined
  )
    setGeometry(
      r,
      'inner_diameter',
      r.spec.geometry.outer_diameter - 2 * r.wall,
      STATUS.INFERRED,
      `outer diameter minus twice the ${r.wall} mm wall`,
    );
}

// ------------------------------------------------------------------ analysis request and defaults
function readAnalysis(r) {
  const t = r.text.toLowerCase();
  const wanted = [];
  if (/\b(modal|natural frequenc|vibrat|resonan|eigenfrequenc)/.test(t)) wanted.push('modal');
  if (/\b(buckl)/.test(t)) wanted.push('buckling');
  if (/\b(thermal|temperature distribution|heat transfer)\b/.test(t)) wanted.push('thermal');
  if (
    /\b(static|stress|withstand|support|carry|can (?:it|this|the \w+) (?:take|hold|survive)|check whether|safe|strength|deflect|factor of safety|fos)\b/.test(
      t,
    ) ||
    r.spec.loads.length
  )
    wanted.push('static');
  for (const kind of [...new Set(wanted)]) {
    r.spec.analysis.push({ type: kind });
    mark(
      r.spec,
      `analysis[${r.spec.analysis.length - 1}].type`,
      wanted.length &&
        kind === 'static' &&
        !/\b(static|stress|withstand|support|carry|check whether|strength)\b/.test(t)
        ? STATUS.INFERRED
        : STATUS.KNOWN,
      'text',
      kind,
    );
  }
}

// Fills in the documented defaults, each one recorded as ASSUMED so the user sees it. Exported so the
// structured editor applies the same rules.
export function applyDefaults(spec) {
  const g = spec.geometry ?? {};
  const type = spec.part?.type;
  const planar = ['plate', 'bracket'].includes(type);
  spec.features.forEach((f, i) => {
    if (f.type !== 'hole' && f.type !== 'bolt_circle') return;
    if (
      f.at === undefined &&
      planar &&
      Number.isFinite(g.width) &&
      Number.isFinite(g.height) &&
      !f.positions
    ) {
      const edge = f.edge_distance;
      const y = edge !== undefined ? edge : g.height / 2;
      f.at = [g.width / 2, y];
      mark(
        spec,
        `features[${i}].at`,
        STATUS.ASSUMED,
        'default',
        edge !== undefined
          ? `Row centred on the width, ${edge} mm from the lower edge`
          : 'Hole group centred on the plate (no position was given)',
      );
    }
    if (
      f.at === undefined &&
      type === 'l_bracket' &&
      Number.isFinite(g.leg_a) &&
      !f.positions
    ) {
      f.at = [g.leg_a / 2, f.edge_distance ?? (g.thickness ?? 0) / 2];
      mark(
        spec,
        `features[${i}].at`,
        STATUS.ASSUMED,
        'default',
        'Holes placed on the horizontal leg, centred',
      );
    }
    if (f.pitch_circle_diameter !== undefined && f.type === 'hole') f.type = 'bolt_circle';
  });
  const hasLoad = spec.loads.length > 0;
  if (hasLoad && !spec.constraints.length) {
    const hasHoles = spec.features.some((f) => f.type === 'hole' || f.type === 'bolt_circle');
    spec.constraints.push(
      hasHoles
        ? { type: 'fixed', location: 'mounting_holes' }
        : { type: 'fixed', location: 'base' },
    );
    mark(
      spec,
      'constraints[0]',
      STATUS.ASSUMED,
      'default',
      hasHoles
        ? 'A load was given with no supports: the part is held fixed at its holes'
        : 'A load was given with no supports: the part is held fixed at its base',
    );
  }
  if (hasLoad && !spec.analysis.length) {
    spec.analysis.push({ type: 'static' });
    mark(
      spec,
      'analysis[0].type',
      STATUS.INFERRED,
      'default',
      'A load was given, so a static strength check is set up',
    );
  }
  spec.loads.forEach((l, i) => {
    if (l.type === 'force' && l.direction === undefined) {
      l.direction = 'downward';
      mark(
        spec,
        `loads[${i}].direction`,
        STATUS.ASSUMED,
        'default',
        'No direction was given: downward (-Y) is assumed',
      );
    }
  });
  return spec;
}

// Reads a request. Returns { spec, missing-free spec, notes, warnings }; callers run missingInformation().
export function parseRequest(text, { materials = defaultMaterials } = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Write a request first');
  if (text.length > 20000) throw new Error('The request is too long (limit 20,000 characters)');
  const r = new Reader(text, materials);
  readPartType(r);
  readRequirements(r);
  readMaterial(r);
  readHoles(r);
  readEdgeFeatures(r);
  readLoads(r);
  readConstraints(r);
  readDimensions(r);
  readAnalysis(r);
  applyDefaults(r.spec);
  r.spec.notes.push(...r.notes);
  if (!r.spec.part.type)
    r.warnings.push(
      'No part type was recognised. Name it (plate, bracket, shaft, housing, flange, tube, block, L-bracket).',
    );
  return { spec: r.spec, warnings: r.warnings, partTypes: Object.keys(PART_TYPES) };
}
