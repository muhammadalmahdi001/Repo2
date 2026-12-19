// Engineering material database. Every property carries a source note. Values are typical handbook
// numbers for the named grade or class; they are NOT certified data. Check the supplier datasheet or
// the governing standard before relying on a result. Units: density kg/m3, moduli and strengths MPa,
// conductivity W/(m.K), expansion 1/K x 1e-6, specific heat J/(kg.K), temperature limits deg C.

const HB =
  "Typical handbook values (Shigley's Mechanical Engineering Design, Appendix A; Ashby, Materials Selection in Mechanical Design)";
const EN10025 = 'EN 10025-2 minimum yield for t <= 16 mm; E, nu, rho typical';
const MATWEB =
  'Typical supplier datasheet values for the named temper (cross-checked against MMPDS / ASM Handbook)';

export const BUILTIN_MATERIALS = [
  {
    id: 'steel-s235',
    name: 'Structural steel S235',
    aliases: ['structural steel', 'mild steel', 'steel', 's235', 'low carbon steel'],
    category: 'steel',
    density: 7850,
    youngs_modulus: 210000,
    poisson_ratio: 0.3,
    yield_strength: 235,
    ultimate_strength: 360,
    thermal_conductivity: 50,
    thermal_expansion: 12,
    specific_heat: 470,
    fatigue_limit: 160,
    max_temperature: 400,
    source: EN10025,
    nominal: false,
  },
  {
    id: 'steel-s355',
    name: 'Structural steel S355',
    aliases: ['s355', 'high strength structural steel'],
    category: 'steel',
    density: 7850,
    youngs_modulus: 210000,
    poisson_ratio: 0.3,
    yield_strength: 355,
    ultimate_strength: 510,
    thermal_conductivity: 50,
    thermal_expansion: 12,
    specific_heat: 470,
    fatigue_limit: 230,
    max_temperature: 400,
    source: EN10025,
    nominal: false,
  },
  {
    id: 'steel-a36',
    name: 'ASTM A36 steel',
    aliases: ['a36', 'astm a36'],
    category: 'steel',
    density: 7850,
    youngs_modulus: 200000,
    poisson_ratio: 0.26,
    yield_strength: 250,
    ultimate_strength: 400,
    thermal_conductivity: 51.9,
    thermal_expansion: 11.7,
    specific_heat: 486,
    fatigue_limit: 170,
    max_temperature: 400,
    source: 'ASTM A36 minimum yield and tensile; E, nu typical (Shigley Table A-20)',
    nominal: false,
  },
  {
    id: 'steel-1045',
    name: 'AISI 1045 steel (hot rolled)',
    aliases: ['1045', 'aisi 1045', 'c45', 'medium carbon steel'],
    category: 'steel',
    density: 7850,
    youngs_modulus: 205000,
    poisson_ratio: 0.29,
    yield_strength: 310,
    ultimate_strength: 565,
    thermal_conductivity: 49.8,
    thermal_expansion: 11.9,
    specific_heat: 486,
    fatigue_limit: 250,
    max_temperature: 400,
    source: 'Shigley Table A-20 (hot rolled)',
    nominal: false,
  },
  {
    id: 'steel-4140',
    name: 'AISI 4140 steel (Q&T 540 C)',
    aliases: ['4140', 'aisi 4140', '42crmo4', 'alloy steel'],
    category: 'steel',
    density: 7850,
    youngs_modulus: 205000,
    poisson_ratio: 0.29,
    yield_strength: 655,
    ultimate_strength: 1020,
    thermal_conductivity: 42.6,
    thermal_expansion: 12.3,
    specific_heat: 473,
    fatigue_limit: 450,
    max_temperature: 450,
    source: 'Shigley Table A-21 (quenched and tempered at 540 C)',
    nominal: false,
  },
  {
    id: 'stainless-304',
    name: 'Stainless steel 304',
    aliases: ['stainless steel', 'stainless', '304', 'aisi 304', '1.4301'],
    category: 'stainless',
    density: 8000,
    youngs_modulus: 193000,
    poisson_ratio: 0.29,
    yield_strength: 215,
    ultimate_strength: 505,
    thermal_conductivity: 16.2,
    thermal_expansion: 17.2,
    specific_heat: 500,
    fatigue_limit: 240,
    max_temperature: 800,
    source: 'ASTM A240 minimum properties (annealed); E, nu typical',
    nominal: false,
  },
  {
    id: 'stainless-316',
    name: 'Stainless steel 316',
    aliases: ['316', 'aisi 316', '316l', '1.4401', 'marine stainless'],
    category: 'stainless',
    density: 8000,
    youngs_modulus: 193000,
    poisson_ratio: 0.3,
    yield_strength: 205,
    ultimate_strength: 515,
    thermal_conductivity: 16.3,
    thermal_expansion: 16,
    specific_heat: 500,
    fatigue_limit: 240,
    max_temperature: 800,
    source: 'ASTM A240 minimum properties (annealed); E, nu typical',
    nominal: false,
  },
  {
    id: 'al-6061-t6',
    name: 'Aluminium 6061-T6',
    aliases: ['aluminium', 'aluminum', '6061', '6061-t6', 'al 6061', 'alu'],
    category: 'aluminium',
    density: 2700,
    youngs_modulus: 68900,
    poisson_ratio: 0.33,
    yield_strength: 276,
    ultimate_strength: 310,
    thermal_conductivity: 167,
    thermal_expansion: 23.6,
    specific_heat: 896,
    fatigue_limit: 96,
    max_temperature: 150,
    source: MATWEB,
    nominal: false,
  },
  {
    id: 'al-7075-t6',
    name: 'Aluminium 7075-T6',
    aliases: ['7075', '7075-t6', 'al 7075', 'aerospace aluminium'],
    category: 'aluminium',
    density: 2810,
    youngs_modulus: 71700,
    poisson_ratio: 0.33,
    yield_strength: 503,
    ultimate_strength: 572,
    thermal_conductivity: 130,
    thermal_expansion: 23.4,
    specific_heat: 960,
    fatigue_limit: 159,
    max_temperature: 120,
    source: MATWEB,
    nominal: false,
  },
  {
    id: 'al-6082-t6',
    name: 'Aluminium 6082-T6',
    aliases: ['6082', '6082-t6'],
    category: 'aluminium',
    density: 2710,
    youngs_modulus: 70000,
    poisson_ratio: 0.33,
    yield_strength: 250,
    ultimate_strength: 290,
    thermal_conductivity: 170,
    thermal_expansion: 23.4,
    specific_heat: 897,
    fatigue_limit: 90,
    max_temperature: 150,
    source: 'EN 755-2 minimum properties for 6082-T6 (t <= 5 mm); E, nu typical',
    nominal: false,
  },
  {
    id: 'ti-6al-4v',
    name: 'Titanium Ti-6Al-4V',
    aliases: ['titanium', 'ti-6al-4v', 'ti6al4v', 'grade 5 titanium'],
    category: 'titanium',
    density: 4430,
    youngs_modulus: 113800,
    poisson_ratio: 0.342,
    yield_strength: 880,
    ultimate_strength: 950,
    thermal_conductivity: 6.7,
    thermal_expansion: 8.6,
    specific_heat: 526,
    fatigue_limit: 510,
    max_temperature: 350,
    source: 'ASM Handbook Vol. 2 / MMPDS annealed bar',
    nominal: false,
  },
  {
    id: 'cast-iron-gg25',
    name: 'Grey cast iron EN-GJL-250',
    aliases: ['cast iron', 'grey cast iron', 'gray cast iron', 'gj250', 'en-gjl-250'],
    category: 'cast iron',
    density: 7200,
    youngs_modulus: 110000,
    poisson_ratio: 0.26,
    yield_strength: 165,
    ultimate_strength: 250,
    thermal_conductivity: 46,
    thermal_expansion: 10.5,
    specific_heat: 460,
    fatigue_limit: 100,
    max_temperature: 350,
    source:
      'EN 1561 (tensile 250 MPa); yield is a 0.1% proof estimate; brittle, compression strength is about 3x tension',
    nominal: false,
  },
  {
    id: 'brass-cz121',
    name: 'Brass CuZn39Pb3',
    aliases: ['brass', 'cz121'],
    category: 'copper alloy',
    density: 8500,
    youngs_modulus: 97000,
    poisson_ratio: 0.34,
    yield_strength: 200,
    ultimate_strength: 430,
    thermal_conductivity: 121,
    thermal_expansion: 20.5,
    specific_heat: 380,
    fatigue_limit: 140,
    max_temperature: 200,
    source: HB,
    nominal: true,
  },
  {
    id: 'copper-c11000',
    name: 'Copper C11000 (annealed)',
    aliases: ['copper', 'c11000'],
    category: 'copper alloy',
    density: 8940,
    youngs_modulus: 117000,
    poisson_ratio: 0.34,
    yield_strength: 69,
    ultimate_strength: 221,
    thermal_conductivity: 388,
    thermal_expansion: 17,
    specific_heat: 385,
    fatigue_limit: 70,
    max_temperature: 200,
    source: HB,
    nominal: true,
  },
  {
    id: 'abs',
    name: 'ABS plastic',
    aliases: ['abs'],
    category: 'polymer',
    density: 1050,
    youngs_modulus: 2300,
    poisson_ratio: 0.35,
    yield_strength: 40,
    ultimate_strength: 44,
    thermal_conductivity: 0.17,
    thermal_expansion: 90,
    specific_heat: 1400,
    fatigue_limit: null,
    max_temperature: 80,
    source: 'Typical moulding-grade datasheet values; strongly rate and temperature dependent',
    nominal: true,
  },
  {
    id: 'pla',
    name: 'PLA plastic',
    aliases: ['pla'],
    category: 'polymer',
    density: 1240,
    youngs_modulus: 3500,
    poisson_ratio: 0.36,
    yield_strength: 50,
    ultimate_strength: 55,
    thermal_conductivity: 0.13,
    thermal_expansion: 68,
    specific_heat: 1800,
    fatigue_limit: null,
    max_temperature: 55,
    source:
      'Typical filament datasheet values; printed parts are anisotropic and weaker than these',
    nominal: true,
  },
  {
    id: 'nylon-pa6',
    name: 'Nylon PA6 (dry)',
    aliases: ['nylon', 'pa6', 'polyamide'],
    category: 'polymer',
    density: 1140,
    youngs_modulus: 3000,
    poisson_ratio: 0.39,
    yield_strength: 80,
    ultimate_strength: 80,
    thermal_conductivity: 0.25,
    thermal_expansion: 80,
    specific_heat: 1700,
    fatigue_limit: null,
    max_temperature: 100,
    source: 'Typical dry-as-moulded datasheet values; properties fall with moisture',
    nominal: true,
  },
  {
    id: 'concrete-c30',
    name: 'Concrete C30/37',
    aliases: ['concrete', 'c30'],
    category: 'concrete',
    density: 2400,
    youngs_modulus: 33000,
    poisson_ratio: 0.2,
    yield_strength: 30,
    ultimate_strength: 30,
    thermal_conductivity: 1.7,
    thermal_expansion: 10,
    specific_heat: 880,
    fatigue_limit: null,
    max_temperature: 300,
    source:
      'EN 1992-1-1 Table 3.1 (compressive strength; tension is about 10% and ignored here)',
    nominal: true,
  },
];

const LABELS = {
  density: 'kg/m3',
  youngs_modulus: 'MPa',
  poisson_ratio: '-',
  yield_strength: 'MPa',
  ultimate_strength: 'MPa',
  thermal_conductivity: 'W/(m.K)',
  thermal_expansion: '1e-6/K',
  specific_heat: 'J/(kg.K)',
  fatigue_limit: 'MPa',
  max_temperature: 'deg C',
};
export const PROPERTY_UNITS = LABELS;
export const REQUIRED_MECHANICAL = [
  'density',
  'youngs_modulus',
  'poisson_ratio',
  'yield_strength',
];

// Words that name a family of materials rather than a grade. A match on one of these means the grade
// was not stated, so the parser records the choice as an assumption.
export const GENERIC_ALIASES = new Set([
  'steel',
  'structural steel',
  'mild steel',
  'low carbon steel',
  'medium carbon steel',
  'alloy steel',
  'stainless steel',
  'stainless',
  'aluminium',
  'aluminum',
  'alu',
  'titanium',
  'cast iron',
  'grey cast iron',
  'gray cast iron',
  'brass',
  'copper',
  'nylon',
  'polyamide',
  'concrete',
  'high strength structural steel',
  'marine stainless',
  'aerospace aluminium',
]);

const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export class MaterialDatabase {
  constructor(builtin = BUILTIN_MATERIALS) {
    this.items = new Map();
    for (const m of builtin) this.items.set(m.id, { ...m, custom: false });
  }

  list() {
    return [...this.items.values()];
  }

  get(id) {
    return this.items.get(id) ?? null;
  }

  // Finds a material from free text. A named grade beats a family word, and a longer name beats a
  // shorter one, so "stainless steel 304" is not read as "steel" and "4140 steel" is not "steel".
  find(text) {
    const q = ` ${slug(text)} `;
    let best = null;
    for (const m of this.items.values()) {
      for (const a of [m.name, m.id, ...m.aliases]) {
        const key = ` ${slug(a)} `;
        if (!q.includes(key)) continue;
        const score = (GENERIC_ALIASES.has(a.toLowerCase()) ? 0 : 1000) + key.length;
        if (!best || score > best.score) best = { material: m, score, alias: a };
      }
    }
    return best ? { ...best.material, matchedAlias: best.alias } : null;
  }

  // Custom materials need the four mechanical properties and a source.
  add(material) {
    const problems = validateMaterial(material);
    if (problems.length) throw new Error(problems.join('; '));
    const id = material.id ?? slug(material.name).replace(/ /g, '-');
    if (this.items.has(id) && !this.items.get(id).custom)
      throw new Error(`"${id}" is a built-in material and cannot be replaced`);
    const stored = {
      aliases: [],
      category: 'custom',
      ...material,
      id,
      custom: true,
      nominal: material.nominal ?? true,
    };
    this.items.set(id, stored);
    return stored;
  }

  remove(id) {
    const m = this.items.get(id);
    if (!m) return false;
    if (!m.custom) throw new Error('Built-in materials cannot be removed');
    return this.items.delete(id);
  }
}

export function validateMaterial(m) {
  const problems = [];
  if (!m?.name || !String(m.name).trim()) problems.push('A material needs a name');
  for (const key of REQUIRED_MECHANICAL) {
    const v = m?.[key];
    if (!Number.isFinite(v) || v <= 0)
      problems.push(`${key} must be a positive number (${LABELS[key]})`);
  }
  if (Number.isFinite(m?.poisson_ratio) && (m.poisson_ratio <= 0 || m.poisson_ratio >= 0.5))
    problems.push('poisson_ratio must be between 0 and 0.5');
  if (
    Number.isFinite(m?.yield_strength) &&
    Number.isFinite(m?.ultimate_strength) &&
    m.ultimate_strength < m.yield_strength
  )
    problems.push('ultimate_strength cannot be below yield_strength');
  if (!m?.source || !String(m.source).trim())
    problems.push('Say where the numbers come from (source)');
  return problems;
}

export const defaultMaterials = new MaterialDatabase();

// Spec-format material record (field names from the specification document) from a database entry.
export function specMaterial(m) {
  return {
    id: m.id,
    name: m.name,
    density: m.density,
    youngs_modulus: m.youngs_modulus,
    poisson_ratio: m.poisson_ratio,
    yield_strength: m.yield_strength,
    ultimate_strength: m.ultimate_strength,
    source: m.source,
    nominal: Boolean(m.nominal),
  };
}
