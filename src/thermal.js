// Steady heat flow by thermal resistances. Lengths in mm, k in W/(m K), h in W/(m2 K), T in deg C.
const fail = (condition, message) => {
  if (condition) throw new Error(message);
};
const positive = (value, name) =>
  fail(!(Number.isFinite(value) && value > 0), `${name} must be positive`);
const MM = 1e-3;

function layerResistances({ geometry, area, radius, length, layers }) {
  fail(!Array.isArray(layers) || !layers.length || layers.length > 20, 'add 1 to 20 layers');
  if (geometry === 'plane') positive(area, 'area');
  else {
    fail(geometry !== 'cylinder', 'geometry must be plane or cylinder');
    positive(radius, 'radius');
    positive(length, 'length');
  }
  let inner = radius;
  return layers.map(({ thickness, k }, i) => {
    positive(thickness, `layer ${i + 1} thickness`);
    positive(k, `layer ${i + 1} k`);
    if (geometry === 'plane')
      return { name: `layer ${i + 1}`, R: (thickness * MM) / (k * area * 1e-6) };
    const outer = inner + thickness;
    const R = Math.log(outer / inner) / (2 * Math.PI * k * length * MM);
    inner = outer;
    return { name: `layer ${i + 1}`, R };
  });
}

export function wallHeatFlow(input) {
  const { geometry, hInner, hOuter, tInner, tOuter, layers } = input;
  positive(hInner, 'hInner');
  positive(hOuter, 'hOuter');
  fail(!Number.isFinite(tInner) || !Number.isFinite(tOuter), 'temperatures must be numbers');
  const solid = layerResistances(input);
  const outerRadius = input.radius + (layers ?? []).reduce((s, l) => s + l.thickness, 0);
  const film = (h, radius) =>
    geometry === 'plane'
      ? 1 / (h * input.area * 1e-6)
      : 1 / (h * 2 * Math.PI * radius * MM * input.length * MM);
  const resistances = [
    { name: 'inner film', R: film(hInner, input.radius) },
    ...solid,
    { name: 'outer film', R: film(hOuter, outerRadius) },
  ];
  const total = resistances.reduce((sum, r) => sum + r.R, 0);
  const heatFlowW = (tInner - tOuter) / total;
  let temperature = tInner;
  const temperatures = [temperature];
  for (const r of resistances) {
    temperature -= heatFlowW * r.R;
    temperatures.push(temperature);
  }
  return { resistances, totalResistance: total, heatFlowW, temperatures };
}

// Straight rectangular fin with an insulated tip.
export function finHeatFlow({ k, h, length, thickness, width, tBase, tAir }) {
  for (const [value, name] of [
    [k, 'k'],
    [h, 'h'],
    [length, 'length'],
    [thickness, 'thickness'],
    [width, 'width'],
  ])
    positive(value, name);
  const area = thickness * width * 1e-6;
  const perimeter = 2 * (thickness + width) * MM;
  const m = Math.sqrt((h * perimeter) / (k * area));
  const mL = m * length * MM;
  const dT = tBase - tAir;
  return {
    m,
    efficiency: Math.tanh(mL) / mL,
    heatFlowW: Math.sqrt(h * perimeter * k * area) * dT * Math.tanh(mL),
    tipTemperature: tAir + dT / Math.cosh(mL),
  };
}
