// Simulate: real solvers that run in this browser. Beam statics, natural frequencies and buckling use the
// finite-element beam code in src/, checked against textbook formulas in the test suite. The quick checks are
// closed-form formulas. There is no CFD, combustion or full 3D simulation here yet, and the screen says so.
import React, { useMemo, useState } from 'react';
import { analyzeBeam } from '@solvers/beam.js';
import { beamBuckling, beamFrequencies } from '@solvers/modal.js';
import { SHAPES, sectionProperties } from '@solvers/sections.js';
import { calculate, listCalculators } from '@solvers/calculators.js';
import { MATERIALS } from '../lib/materials.js';
import { Icon } from '../ui/icons.jsx';

const SUPPORTS = {
  cantilever: {
    label: 'Cantilever (fixed at left end)',
    make: () => [{ x: 0, type: 'fixed' }],
  },
  simple: {
    label: 'Simply supported',
    make: (L) => [
      { x: 0, type: 'pin' },
      { x: L, type: 'pin' },
    ],
  },
  propped: {
    label: 'Fixed left, pinned right',
    make: (L) => [
      { x: 0, type: 'fixed' },
      { x: L, type: 'pin' },
    ],
  },
  fixedfixed: {
    label: 'Fixed at both ends',
    make: (L) => [
      { x: 0, type: 'fixed' },
      { x: L, type: 'fixed' },
    ],
  },
};
// Young's modulus in MPa for the nominal materials (handbook values; check the datasheet).
const E_OF = {
  'Steel (nominal)': 210000,
  'Stainless steel (nominal)': 193000,
  'Aluminium (nominal)': 69000,
  'Titanium (nominal)': 110000,
  'ABS plastic (nominal)': 2300,
  'PLA plastic (nominal)': 3500,
};
const num = (v) => (Number.isFinite(v) ? Number(v.toPrecision(5)) : v);

function Plot({ data, field, unit, color }) {
  const w = 560,
    h = 150,
    pad = 30;
  const xs = data.map((d) => d.x);
  const ys = data.map((d) => d[field]);
  const lo = Math.min(0, ...ys),
    hi = Math.max(0, ...ys);
  const span = hi - lo || 1;
  const X = (x) => pad + ((x - xs[0]) / (xs.at(-1) - xs[0] || 1)) * (w - pad - 8);
  const Y = (y) => 10 + (1 - (y - lo) / span) * (h - 24);
  const path = data
    .map((d, i) => `${i ? 'L' : 'M'}${X(d.x).toFixed(1)},${Y(d[field]).toFixed(1)}`)
    .join(' ');
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      style={{
        width: '100%',
        background: 'var(--bg-2)',
        borderRadius: 10,
        border: '1px solid var(--line)',
      }}
      role="img"
      aria-label={`${field} along the beam`}
    >
      <line x1={pad} x2={w - 8} y1={Y(0)} y2={Y(0)} stroke="var(--line-3)" />
      <path d={path} fill="none" stroke={color} strokeWidth="2" />
      <text x={pad} y={h - 4} fill="var(--muted)" fontSize="10">
        0
      </text>
      <text x={w - 8} y={h - 4} fill="var(--muted)" fontSize="10" textAnchor="end">
        {num(xs.at(-1))} mm
      </text>
      <text x={4} y={14} fill="var(--muted)" fontSize="10">
        {num(hi)} {unit}
      </text>
      <text x={4} y={h - 14} fill="var(--muted)" fontSize="10">
        {num(lo)}
      </text>
    </svg>
  );
}

function BeamLab() {
  const [f, setF] = useState({
    length: 1000,
    material: MATERIALS[0].name,
    shape: 'rectangle',
    support: 'cantilever',
    load: 'point',
    F: 100,
    w: 1,
    at: 1000,
  });
  const [dims, setDims] = useState({ ...SHAPES.rectangle.defaults });
  const [out, setOut] = useState(null);
  const [error, setError] = useState('');
  const mat = MATERIALS.find((m) => m.name === f.material);
  const set = (k) => (e) =>
    setF({ ...f, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value });
  const pickShape = (e) => {
    setF({ ...f, shape: e.target.value });
    setDims({ ...SHAPES[e.target.value].defaults });
  };
  const run = (e) => {
    e.preventDefault();
    setError('');
    try {
      const base = {
        length: f.length,
        E: E_OF[f.material],
        shape: f.shape,
        dimensions: dims,
        supports: SUPPORTS[f.support].make(f.length),
      };
      const loads =
        f.load === 'point'
          ? [{ type: 'point', x: Math.min(f.at, f.length), F: f.F }]
          : [{ type: 'udl', from: 0, to: f.length, w: f.w }];
      const beam = analyzeBeam({ ...base, loads });
      const section = sectionProperties(f.shape, dims);
      const freq = beamFrequencies({ ...base, rho: mat.density * 1000 }, { modes: 3 });
      let buckling = null;
      try {
        buckling = beamBuckling(base, { modes: 1 });
      } catch {
        buckling = null;
      }
      setOut({ beam, section, freq, buckling });
    } catch (err) {
      setOut(null);
      setError(err.message);
    }
  };
  const stress = out ? (Math.abs(out.beam.maxMoment) * out.section.fibreY) / out.beam.I : null;
  return (
    <div
      className="two"
      style={{ gridTemplateColumns: 'minmax(280px, 380px) 1fr', alignItems: 'start' }}
    >
      <form className="card" onSubmit={run}>
        <h3>Beam</h3>
        <label>
          Length mm
          <input
            type="number"
            min="1"
            step="any"
            value={f.length}
            onChange={set('length')}
            required
          />
        </label>
        <label>
          Material
          <select value={f.material} onChange={set('material')}>
            {MATERIALS.map((m) => (
              <option key={m.name}>{m.name}</option>
            ))}
          </select>
        </label>
        <label>
          Cross-section
          <select value={f.shape} onChange={pickShape}>
            {Object.keys(SHAPES).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <div className="two">
          {Object.keys(dims).map((k) => (
            <label key={k}>
              {k} mm
              <input
                type="number"
                min="0.1"
                step="any"
                value={dims[k]}
                onChange={(e) => setDims({ ...dims, [k]: Number(e.target.value) })}
                required
              />
            </label>
          ))}
        </div>
        <label>
          Supports
          <select value={f.support} onChange={set('support')}>
            {Object.entries(SUPPORTS).map(([id, s]) => (
              <option key={id} value={id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Load
          <select value={f.load} onChange={set('load')}>
            <option value="point">Point load</option>
            <option value="udl">Uniform load along the beam</option>
          </select>
        </label>
        {f.load === 'point' ? (
          <div className="two">
            <label>
              Force N (down)
              <input type="number" step="any" value={f.F} onChange={set('F')} required />
            </label>
            <label>
              At x mm
              <input
                type="number"
                min="0"
                step="any"
                value={f.at}
                onChange={set('at')}
                required
              />
            </label>
          </div>
        ) : (
          <label>
            Load N per mm (down)
            <input type="number" step="any" value={f.w} onChange={set('w')} required />
          </label>
        )}
        <div className="row">
          <button className="on">Run</button>
        </div>
        <p className="field-hint">
          Elastic Euler–Bernoulli beam. The stiffness E is a nominal handbook value for the
          chosen material.
        </p>
      </form>
      <div>
        {error && <div className="err">{error}</div>}
        {!out && !error && (
          <div className="empty">
            <Icon name="chip" size={30} />
            <h3>Run a beam</h3>
            <p className="muted">
              Deflection, bending moment, shear, natural frequencies and buckling load.
            </p>
          </div>
        )}
        {out && (
          <>
            <div className="stats">
              <div className="stat">
                <div className="muted">Max deflection</div>
                <b>{num(Math.abs(out.beam.maxDeflection))} mm</b>
              </div>
              <div className="stat">
                <div className="muted">Max bending moment</div>
                <b>{num(Math.abs(out.beam.maxMoment))} N·mm</b>
              </div>
              <div className="stat">
                <div className="muted">Max shear</div>
                <b>{num(Math.abs(out.beam.maxShear))} N</b>
              </div>
              {stress !== null && (
                <div className="stat">
                  <div className="muted">Max bending stress</div>
                  <b>{num(stress)} MPa</b>
                </div>
              )}
              <div className="stat">
                <div className="muted">Natural frequencies</div>
                <b>{out.freq.frequenciesHz.map((v) => num(v)).join(', ')} Hz</b>
              </div>
              <div className="stat">
                <div className="muted">Axial buckling load</div>
                <b>
                  {out.buckling ? `${num(out.buckling.criticalLoadsN[0])} N` : 'not applicable'}
                </b>
              </div>
            </div>
            <div className="card flat" style={{ marginTop: 14 }}>
              <h3>Deflection</h3>
              <Plot
                data={out.beam.diagram}
                field="deflection"
                unit="mm"
                color="var(--accent)"
              />
              <h3 style={{ marginTop: 14 }}>Bending moment</h3>
              <Plot data={out.beam.diagram} field="moment" unit="N·mm" color="var(--sage)" />
              <h3 style={{ marginTop: 14 }}>Shear force</h3>
              <Plot data={out.beam.diagram} field="shear" unit="N" color="var(--rose)" />
            </div>
            <div className="note" style={{ marginTop: 12 }}>
              Stress is peak bending stress from the moment and the section's outer fibre. It
              ignores stress concentrations at holes and joints, fatigue and local buckling. The
              result is a first check, not a certificate.
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Checks() {
  const list = useMemo(() => listCalculators(), []);
  const [id, setId] = useState(list[0].id);
  const current = list.find((c) => c.id === id);
  const [values, setValues] = useState({});
  const [out, setOut] = useState(null);
  const [error, setError] = useState('');
  const pick = (e) => {
    setId(e.target.value);
    setValues({});
    setOut(null);
    setError('');
  };
  const run = (e) => {
    e.preventDefault();
    try {
      setOut(calculate(id, values));
      setError('');
    } catch (err) {
      setOut(null);
      setError(err.message);
    }
  };
  return (
    <div
      className="two"
      style={{ gridTemplateColumns: 'minmax(280px, 380px) 1fr', alignItems: 'start' }}
    >
      <form className="card" onSubmit={run}>
        <h3>Quick check</h3>
        <label>
          Calculation
          <select value={id} onChange={pick}>
            {list.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <div className="two">
          {Object.entries(current.inputs).map(([k, [unit, fallback]]) => (
            <label key={k}>
              {k} ({unit})
              <input
                type="number"
                step="any"
                placeholder={String(fallback)}
                value={values[k] ?? ''}
                onChange={(e) =>
                  setValues({
                    ...values,
                    [k]: e.target.value === '' ? undefined : Number(e.target.value),
                  })
                }
              />
            </label>
          ))}
        </div>
        <div className="row">
          <button className="on">Calculate</button>
        </div>
        <p className="field-hint">
          Empty boxes use the example value shown. Units: mm, N, MPa.
        </p>
      </form>
      <div>
        {error && <div className="err">{error}</div>}
        {out && (
          <div className="card">
            <h3>{current.title}</h3>
            <dl className="kv">
              {Object.entries(out.results).map(([k, v]) => (
                <React.Fragment key={k}>
                  <dt>{k}</dt>
                  <dd>{num(v)}</dd>
                </React.Fragment>
              ))}
            </dl>
          </div>
        )}
      </div>
    </div>
  );
}

export default function Simulate() {
  const [tab, setTab] = useState('beam');
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Simulate</div>
          <h1>Check how it behaves</h1>
          <p>
            Solvers run on your own device. Each one is verified against textbook theory in the
            test suite.
          </p>
        </div>
        <div className="seg">
          <button className={tab === 'beam' ? 'on' : ''} onClick={() => setTab('beam')}>
            Beam
          </button>
          <button className={tab === 'checks' ? 'on' : ''} onClick={() => setTab('checks')}>
            Quick checks
          </button>
        </div>
      </div>
      {tab === 'beam' ? <BeamLab /> : <Checks />}
      <div className="note" style={{ marginTop: 22 }}>
        <b>What is not here yet.</b> Fluid flow (CFD), combustion, heat transfer in 3D,
        multi-body motion and 3D finite-element analysis of your AutoDraw solids are not built
        into CADbook yet, so a jet engine or any complex product can be drawn and checked part
        by part, but not simulated as a whole. Nothing on this screen is made up: if a solver is
        missing, it is not offered.
      </div>
    </main>
  );
}
