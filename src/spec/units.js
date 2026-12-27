// Units for the engineering specification. Internal units are mm, N, MPa, kg, degrees, N*mm.
// Everything parsed from text or typed into the editor is converted here, once, and the original
// text is kept in the provenance record so the user can always see what was written.

const LENGTH = {
  mm: 1,
  millimetre: 1,
  millimeter: 1,
  millimetres: 1,
  millimeters: 1,
  cm: 10,
  centimetre: 10,
  centimeter: 10,
  centimetres: 10,
  centimeters: 10,
  m: 1000,
  metre: 1000,
  meter: 1000,
  metres: 1000,
  meters: 1000,
  in: 25.4,
  inch: 25.4,
  inches: 25.4,
  '"': 25.4,
  ft: 304.8,
  foot: 304.8,
  feet: 304.8,
  um: 0.001,
  µm: 0.001,
  micron: 0.001,
  microns: 0.001,
};
const FORCE = {
  n: 1,
  newton: 1,
  newtons: 1,
  kn: 1000,
  kilonewton: 1000,
  kilonewtons: 1000,
  mn: 1e6,
  meganewton: 1e6,
  lbf: 4.4482216152605,
  kgf: 9.80665,
  tonne: 9806.65,
  tonnes: 9806.65,
};
const STRESS = {
  pa: 1e-6,
  kpa: 1e-3,
  mpa: 1,
  gpa: 1000,
  psi: 0.006894757293168,
  ksi: 6.894757293168,
  'n/mm2': 1,
  'n/mm^2': 1,
  'n/mm²': 1,
  bar: 0.1,
};
const MOMENT = {
  nmm: 1,
  'n·mm': 1,
  'n.mm': 1,
  nm: 1000,
  'n·m': 1000,
  'n.m': 1000,
  knm: 1e6,
  'kn·m': 1e6,
  'kn.m': 1e6,
  'lbf·ft': 1355.8179483314,
  lbfft: 1355.8179483314,
  'lbf.ft': 1355.8179483314,
  'lbf·in': 112.9848290276,
  lbfin: 112.9848290276,
};
const MASS = {
  kg: 1,
  g: 0.001,
  gram: 0.001,
  grams: 0.001,
  kilogram: 1,
  kilograms: 1,
  lb: 0.45359237,
  lbs: 0.45359237,
  t: 1000,
};
const ANGLE = { deg: 1, degree: 1, degrees: 1, '°': 1, rad: 180 / Math.PI };
const TEMPERATURE = { c: 1, '°c': 1, degc: 1, k: 1 };
const SPEED = { rpm: 1, 'rev/min': 1 };

export const QUANTITIES = {
  length: { table: LENGTH, base: 'mm' },
  force: { table: FORCE, base: 'N' },
  stress: { table: STRESS, base: 'MPa' },
  moment: { table: MOMENT, base: 'N·mm' },
  mass: { table: MASS, base: 'kg' },
  angle: { table: ANGLE, base: 'deg' },
  temperature: { table: TEMPERATURE, base: '°C' },
  speed: { table: SPEED, base: 'rpm' },
};

const normalise = (u) => String(u).trim().toLowerCase().replace(/\s+/g, '');

// Which physical quantity a unit symbol belongs to, or null.
export function quantityOf(unit) {
  const key = normalise(unit);
  for (const [name, { table }] of Object.entries(QUANTITIES))
    if (Object.hasOwn(table, key)) return name;
  return null;
}

export function convert(value, unit, quantity) {
  const q = QUANTITIES[quantity];
  if (!q) throw new Error(`Unknown quantity ${quantity}`);
  const factor = q.table[normalise(unit)];
  if (factor === undefined) throw new Error(`"${unit}" is not a ${quantity} unit`);
  if (!Number.isFinite(value)) throw new Error('The value must be a number');
  if (quantity === 'temperature' && normalise(unit) === 'k') return value - 273.15;
  return value * factor;
}

export const toMm = (value, unit = 'mm') => convert(value, unit, 'length');
export const toNewton = (value, unit = 'N') => convert(value, unit, 'force');
export const toMPa = (value, unit = 'MPa') => convert(value, unit, 'stress');
export const toNmm = (value, unit = 'N·mm') => convert(value, unit, 'moment');
export const toKg = (value, unit = 'kg') => convert(value, unit, 'mass');
export const toDeg = (value, unit = 'deg') => convert(value, unit, 'angle');

// The unit that text means when it gives a bare number: the specification's declared unit.
export const isLengthUnit = (u) => quantityOf(u) === 'length';

const WORD_NUMBERS = {
  zero: 0,
  one: 1,
  a: 1,
  an: 1,
  single: 1,
  two: 2,
  pair: 2,
  twin: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  sixteen: 16,
  twenty: 20,
  'a pair of': 2,
  double: 2,
  triple: 3,
};
export const wordToNumber = (w) => {
  const k = String(w).trim().toLowerCase();
  if (Object.hasOwn(WORD_NUMBERS, k)) return WORD_NUMBERS[k];
  const n = Number(k);
  return Number.isFinite(n) ? n : null;
};
export const NUMBER_WORD_PATTERN =
  'zero|one|an?|single|two|pair of|twin|three|four|five|six|seven|eight|nine|ten|eleven|twelve|sixteen|twenty';

// Regular expression source for "number + unit" such as 12 mm, 5kN, 0.5 in, 200 N·m.
// Longest alternatives first, so "N·m" is not read as "N" followed by junk.
const UNIT_ALTERNATIVES = [
  'kN·m',
  'N·mm',
  'lbf·ft',
  'kNm',
  'Nmm',
  'N·m',
  'N\\.m',
  'Nm',
  'millimet(?:re|er)s?',
  'centimet(?:re|er)s?',
  'met(?:re|er)s?',
  'inch(?:es)?',
  'kilonewtons?',
  'newtons?',
  'tonnes?',
  'microns?',
  'deg(?:rees?)?',
  'degC',
  'feet',
  'foot',
  'mm',
  'cm',
  'ft',
  'µm',
  'um',
  'kN',
  'MN',
  'kgf',
  'lbf',
  'MPa',
  'GPa',
  'kPa',
  'Pa',
  'psi',
  'ksi',
  'bar',
  'rpm',
  'rad',
  'kg',
  'lbs?',
  '°C',
  '°',
  'm',
  'N',
  'g',
  'K',
];
export const QUANTITY_SOURCE = `(-?\\d+(?:[.,]\\d+)?|-?\\.\\d+)\\s*(${UNIT_ALTERNATIVES.join('|')})(?![A-Za-z])`;

export function parseNumber(text) {
  const n = Number(String(text).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// Parses "12 mm", "5 kN", "200 Nm" into { value, unit, quantity, si } (si is the internal-unit value).
export function parseQuantity(text) {
  const m = new RegExp(`^\\s*${QUANTITY_SOURCE}\\s*$`, 'i').exec(String(text));
  if (!m) return null;
  const value = parseNumber(m[1]);
  const unit = m[2];
  // "N" and "n" differ from "m"/"M" only by case in a few symbols; keep SI capitalisation where it matters.
  const quantity = quantityOf(unit);
  if (!quantity || value === null) return null;
  return { value, unit, quantity, internal: convert(value, unit, quantity) };
}

export const formatNumber = (n, digits = 4) => {
  if (!Number.isFinite(n)) return String(n);
  const r = Number(n.toPrecision(digits));
  return String(r);
};
