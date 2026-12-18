// Nominal densities used for mass estimates. These are typical handbook values, not certified data:
// check the supplier datasheet before relying on a mass.
export const MATERIALS = [
  { name: 'Steel (nominal)', density: 7.85, note: 'Carbon and low-alloy steel' },
  { name: 'Stainless steel (nominal)', density: 8.0, note: '304 / 316 class' },
  { name: 'Aluminium (nominal)', density: 2.7, note: '6061 / 6082 class' },
  { name: 'Titanium (nominal)', density: 4.51, note: 'Grade 2 / Ti-6Al-4V class' },
  { name: 'ABS plastic (nominal)', density: 1.05, note: 'Printing and moulding grades' },
  { name: 'PLA plastic (nominal)', density: 1.24, note: 'Desktop 3D printing' },
];

export const MATERIAL_OPTIONS = MATERIALS.map((m) => [m.name, m.density]);
