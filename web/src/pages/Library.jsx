import React from 'react';
import { EXAMPLES } from '@solvers/cadexamples.js';
import { MATERIALS } from '../lib/materials.js';
import { Icon } from '../ui/icons.jsx';

const TITLES = {
  plate: 'Mounting plate',
  flange: 'Round flange',
  shaft: 'Stepped shaft with keyway',
  rotor: 'Turbine rotor',
  assembly: 'Housing with bolted lid',
  turbofan: 'Turbofan engine (simplified)',
};

export default function Library({ onOpen }) {
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Library</div>
          <h1>Examples and materials</h1>
          <p>
            These are worked examples, not a list of what AutoDraw can do. It can design
            anything that OpenCASCADE can model. Open one to see its program and change it.
          </p>
        </div>
      </div>
      <div className="pgrid">
        {EXAMPLES.map((ex) => (
          <div key={ex.id} className="pcard">
            <div className="top">
              <div className="tile">
                <Icon name="box" />
              </div>
              <div>
                <div className="name">{TITLES[ex.id] ?? ex.id}</div>
              </div>
            </div>
            <p className="muted">{ex.ask}</p>
            <div className="actions-row">
              <button className="on small" onClick={() => onOpen(ex)}>
                Open in AutoDraw
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="section-head">
        <h2>Materials</h2>
      </div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>Material</th>
              <th className="num">Density g/cm³</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {MATERIALS.map((m) => (
              <tr key={m.name}>
                <td>{m.name}</td>
                <td className="num">{m.density}</td>
                <td>{m.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">
          Nominal handbook values for mass estimates. Check the supplier datasheet before
          relying on one.
        </p>
      </div>
    </main>
  );
}
