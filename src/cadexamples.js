// Example CAD programs for the AutoDraw assistant. Each `code` is the body of a function that receives
// the replicad module as `R` and returns a part, a list of parts or { title, material, notes, parts }.
// They are shown to the AI as worked examples AND executed against real OpenCASCADE in
// test/autokernel.test.js, so every example in the prompt is known to run. Units are millimetres,
// Z is up. makeBaseBox and makeCylinder are centred on X and Y and sit on Z = 0.

export const EXAMPLES = [
  {
    id: 'plate',
    ask: 'Mounting plate 120 x 80 x 10, rounded corners R8, four 8 mm holes 15 mm in from the edges, aluminium.',
    // 120 x 80 x 10 with R8 corners, minus four 8 mm through holes
    volume: 120 * 80 * 10 - (4 - Math.PI) * 64 * 10 - 4 * Math.PI * 16 * 10,
    code: `const plate0 = R.makeBaseBox(120, 80, 10).fillet(8, (e) => e.inDirection('Z'));
let plate = plate0;
for (const [x, y] of [[-45, -25], [45, -25], [-45, 25], [45, 25]]) {
  plate = plate.cut(R.makeCylinder(4, 14, [x, y, -2], [0, 0, 1])); // cutters stick out of both faces
}
return { title: 'Mounting plate', material: 'Aluminium 6061', notes: 'Break all sharp edges 0.5 mm.', parts: [{ name: 'Plate', shape: plate }] };`,
  },
  {
    id: 'flange',
    ask: 'Round flange 100 mm diameter, 12 mm thick, 30 mm centre bore, six 8 mm bolt holes on a 70 mm circle.',
    volume: Math.PI * 50 ** 2 * 12 - Math.PI * 15 ** 2 * 12 - 6 * Math.PI * 4 ** 2 * 12,
    code: `let flange = R.makeCylinder(50, 12).cut(R.makeCylinder(15, 16, [0, 0, -2]));
for (let i = 0; i < 6; i++) {
  const a = (i * 2 * Math.PI) / 6;
  flange = flange.cut(R.makeCylinder(4, 16, [35 * Math.cos(a), 35 * Math.sin(a), -2]));
}
return { title: 'Round flange', material: 'Mild steel', parts: [{ name: 'Flange', shape: flange }] };`,
  },
  {
    id: 'shaft',
    ask: 'Stepped shaft: 25 mm for 40 mm, 32 mm for 60 mm, 25 mm for 40 mm, with an 8 mm wide, 7 mm deep, 30 mm long keyway on the first step.',
    // revolved volume minus the part of the keyway box that lies inside the 25 mm step
    volume: (() => {
      const r = 12.5;
      const f = (x) => (x / 2) * Math.sqrt(r * r - x * x) + ((r * r) / 2) * Math.asin(x / r);
      const area = 2 * (f(4) - 5.5 * 4);
      return Math.PI * (r * r * 80 + 16 * 16 * 60) - area * 30;
    })(),
    code: `// Half profile in the XZ plane (x = radius, y = position along the shaft), revolved about the Z axis.
const profile = R.draw([0, 0]).lineTo([12.5, 0]).lineTo([12.5, 40]).lineTo([16, 40]).lineTo([16, 100])
  .lineTo([12.5, 100]).lineTo([12.5, 140]).lineTo([0, 140]).close();
let shaft = profile.sketchOnPlane('XZ').revolve([0, 0, 1]);
// Keyway: 8 wide (X) x 9 tall (Y, so it leaves the surface) x 30 long (Z), cut 7 mm deep into the +Y side.
shaft = shaft.cut(R.makeBaseBox(8, 9, 30).translate([0, 12.5 - 7 + 4.5, 5]));
return { title: 'Stepped shaft', material: 'Steel 4140', parts: [{ name: 'Shaft', shape: shaft }] };`,
  },
  {
    id: 'rotor',
    ask: 'Turbine rotor: 120 mm disc, 14 mm thick, 24 twisted blades 40 mm long.',
    code: `// Disc by revolving a profile, then 24 blades placed on a polar pattern and fused.
const disc = R.draw([15, 0]).lineTo([60, 0]).lineTo([60, 8]).lineTo([34, 14]).lineTo([15, 14]).close()
  .sketchOnPlane('XZ').revolve([0, 0, 1]);
const blade = R.drawRoundedRectangle(14, 2.5, 1).sketchOnPlane('XY', 4)
  .extrude(10, { twistAngle: 30 }).translate([60, 0, 0]);
// Many copies: collect them in one compound and fuse once (much faster than fusing one at a time).
const blades = R.makeCompound(Array.from({ length: 24 }, (_, i) => blade.rotate((i * 360) / 24, [0, 0, 0], [0, 0, 1])));
const rotor = disc.fuse(blades);
return { title: 'Turbine rotor', material: 'Inconel 718', notes: 'Blade count and twist are illustrative.', parts: [{ name: 'Rotor', shape: rotor }] };`,
  },
  {
    id: 'assembly',
    ask: 'A small housing with a bolted lid: box 80 x 60 x 40, 4 mm walls, lid 80 x 60 x 4, four M5 bolts.',
    code: `const wall = 4;
const housing = R.makeBaseBox(80, 60, 40).cut(R.makeBaseBox(80 - 2 * wall, 60 - 2 * wall, 40).translate([0, 0, wall]));
const lid = R.makeBaseBox(80, 60, 4).translate([0, 0, 40]);
const bolt = R.makeCylinder(2.5, 12, [0, 0, 36]).fuse(R.makeCylinder(4.2, 3, [0, 0, 44]));
const bolts = [[-34, -24], [34, -24], [-34, 24], [34, 24]].map(([x, y]) => bolt.translate([x, y, 0]));
return {
  title: 'Housing with lid',
  material: 'Aluminium 6061',
  parts: [
    { name: 'Housing', shape: housing, material: 'Aluminium 6061' },
    { name: 'Lid', shape: lid, material: 'Aluminium 6061' },
    { name: 'Bolt M5', shape: bolts[0], qty: 4, material: 'Steel A2-70' },
    ...bolts.slice(1).map((b, i) => ({ name: 'Bolt M5 #' + (i + 2), shape: b, hidden: true })),
  ],
};`,
  },
  {
    id: 'turbofan',
    ask: 'A simplified two-spool turbofan engine, about 2.5 m long: nacelle, fan with 18 blades, compressor and turbine discs on a shaft, combustor casing and exhaust cone.',
    code: `// Axis of the engine is Z (flow towards +Z). Everything is built from revolved profiles and polar patterns.
const rev = (pts) => { const p = R.draw(pts[0]); pts.slice(1).forEach((q) => p.lineTo(q)); return p.close().sketchOnPlane('XZ').revolve([0, 0, 1]); };
const ring = (rIn, rOut, z0, z1) => rev([[rIn, z0], [rOut, z0], [rOut, z1], [rIn, z1]]);
const polar = (shape, n) => { let out = null; for (let i = 0; i < n; i++) { const s = shape.rotate((i * 360) / n, [0, 0, 0], [0, 0, 1]); out = out ? out.fuse(s) : s; } return out; };

const nacelle = rev([[560, 0], [600, 0], [600, 900], [520, 2200], [430, 2500], [410, 2500], [500, 2200], [560, 900]]);  // thin outer duct
const core = ring(300, 330, 900, 2300);                                                                                    // core casing
const shaft = R.makeCylinder(60, 2500, [0, 0, 0]);
const fanHub = rev([[60, 150], [220, 150], [260, 330], [60, 330]]);
const fanBlade = R.drawRoundedRectangle(110, 14, 6).sketchOnPlane('XY', 190).extrude(120, { twistAngle: 35 }).translate([220, 0, 0]);
const fan = fanHub.fuse(polar(fanBlade, 18));
const discs = [1000, 1150, 1300, 1450].map((z) => ring(60, 260 - (z - 1000) * 0.1, z, z + 40));
const turbine = [1900, 2000, 2100].map((z) => ring(60, 250, z, z + 35));
const cone = rev([[0, 2300], [60, 2300], [60, 2500], [0, 2750]]);
return {
  title: 'Turbofan engine (simplified)',
  material: 'Ti-6Al-4V / Inconel 718',
  notes: 'Illustrative geometry: stage counts, blade shapes and sizes are simplified.',
  parts: [
    { name: 'Nacelle', shape: nacelle }, { name: 'Core casing', shape: core }, { name: 'Shaft', shape: shaft },
    { name: 'Fan rotor', shape: fan }, { name: 'Compressor discs', shape: discs.reduce((a, b) => a.fuse(b)) },
    { name: 'Turbine discs', shape: turbine.reduce((a, b) => a.fuse(b)) }, { name: 'Exhaust cone', shape: cone },
  ],
};`,
  },
];

// Short API patterns shown to the AI as its reference. Every one is executed in test/autokernel.test.js
// as a complete program, so the reference cannot list a call that does not work. `volume` is the
// closed-form value where there is one.
export const SNIPPETS = [
  {
    note: 'Box centred on X and Y, sitting on Z = 0',
    code: 'return R.makeBaseBox(20, 10, 5);',
    volume: 1000,
  },
  {
    note: 'Box from one corner to the opposite corner',
    code: 'return R.makeBox([0, 0, 0], [10, 20, 30]);',
    volume: 6000,
  },
  {
    note: 'Cylinder: radius, height, base centre, axis direction (default 0,0,1)',
    code: 'return R.makeCylinder(5, 20, [10, 0, 0], [0, 0, 1]);',
    volume: Math.PI * 25 * 20,
  },
  {
    note: 'Sphere centred on the origin',
    code: 'return R.makeSphere(10);',
    volume: (4 / 3) * Math.PI * 1000,
  },
  {
    note: '2D shapes, put on a plane and extruded (the plane is "XY", "XZ" or "YZ", with an optional offset)',
    code: "return R.drawRoundedRectangle(30, 20, 4).sketchOnPlane('XY').extrude(8);",
  },
  {
    note: 'A 2D drawing pen: straight segments, arcs and a spline, then close',
    code: "return R.draw([0, 0]).hLine(20).threePointsArcTo([30, 10], [27, 3]).vLine(10).tangentArcTo([20, 30]).lineTo([0, 30]).close().sketchOnPlane('XY').extrude(4);",
  },
  {
    note: 'Ellipse and regular polygon (radius, number of sides)',
    code: "return R.drawEllipse(10, 5).sketchOnPlane('XY').extrude(5).fuse(R.drawPolysides(8, 6).sketchOnPlane('XY', 5).extrude(5));",
  },
  {
    note: 'Subtract and add in 2D before extruding',
    code: "return R.drawRectangle(30, 30).cut(R.drawCircle(8)).fuse(R.drawRectangle(8, 50)).sketchOnPlane('XY').extrude(5);",
  },
  {
    note: 'Twisted or tapered extrusion',
    code: "return R.drawRectangle(20, 20).sketchOnPlane('XY').extrude(20, { twistAngle: 45 }).fuse(R.drawRectangle(20, 20).sketchOnPlane('XY', 20).extrude(20, { extrusionProfile: { profile: 'linear', endFactor: 0.5 } }));",
  },
  {
    note: 'Revolve a half profile drawn on XZ (x = radius, y = height) around the Z axis: shafts, discs, bottles, nozzles',
    code: "return R.draw([0, 0]).lineTo([10, 0]).lineTo([10, 20]).lineTo([4, 30]).lineTo([0, 30]).close().sketchOnPlane('XZ').revolve([0, 0, 1]);",
  },
  {
    note: 'Loft between two profiles on different planes (cones, transitions, ducts)',
    code: "return R.drawCircle(10).sketchOnPlane('XY').loftWith(R.drawRoundedRectangle(14, 8, 2).sketchOnPlane('XY', 30));",
  },
  {
    note: 'Booleans: fuse (add), cut (subtract), intersect',
    code: 'return R.makeBaseBox(20, 20, 20).cut(R.makeCylinder(4, 30, [0, 0, -5])).fuse(R.makeSphere(6)).intersect(R.makeSphere(16));',
  },
  {
    note: 'Fillet and chamfer with an edge finder: inDirection, inPlane, ofCurveType, not',
    code: "return R.makeBaseBox(30, 30, 20).fillet(3, (e) => e.inDirection('Z')).chamfer(1, (e) => e.inPlane('XY', 20));",
  },
  {
    note: 'Shell: hollow a solid, opening the face found by the finder',
    code: "return R.makeBaseBox(40, 40, 30).shell(2, (f) => f.inPlane('XY', 30));",
  },
  {
    note: 'Move, rotate (degrees, origin, axis), mirror and scale: these return new shapes and never damage the original',
    code: "const a = R.makeBaseBox(10, 10, 10); return R.makeCompound([a, a.translate([20, 0, 0]), a.rotate(45, [0, 0, 0], [0, 0, 1]).translate([0, 20, 0]), a.mirror('YZ').translate([-20, 0, 0]), a.scale(0.5).translate([0, -20, 0])]);",
  },
  {
    note: 'A polar pattern: many copies in a compound, fused once (much faster than fusing one by one)',
    code: 'const tooth = R.makeBaseBox(4, 6, 10).translate([22, 0, 0]); const copies = Array.from({ length: 20 }, (_, i) => tooth.rotate((i * 360) / 20, [0, 0, 0], [0, 0, 1])); return R.makeCylinder(20, 10).fuse(R.makeCompound(copies));',
  },
  {
    note: 'Return an assembly: named parts, a quantity for the parts list, optional material, hidden:true for extra copies that only add geometry',
    code: "const b = R.makeCylinder(2, 10); return { title: 'Demo', material: 'Steel', notes: 'Example.', parts: [{ name: 'Plate', shape: R.makeBaseBox(40, 20, 4) }, { name: 'Pin', shape: b, qty: 2, material: 'Steel' }, { name: 'Pin 2', shape: b.translate([10, 0, 0]), hidden: true }] };",
  },
];
