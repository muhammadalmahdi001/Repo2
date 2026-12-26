import React from 'react';
import { useApp } from '../ui/app.jsx';
import { useData, ago } from '../lib/useData.js';
import { Icon, BlueprintArt } from '../ui/icons.jsx';
import { go } from '../App.jsx';

export default function Home({ config }) {
  const { user, consent } = useApp();
  const { projects, loaded } = useData();
  const ai = config.ai;
  const recent = projects.slice(0, 3);
  return (
    <main className="page">
      <section className="hero">
        <div className="hero-art">
          <BlueprintArt />
        </div>
        <div className="eyebrow">Welcome back, {user.name.split(' ')[0]}</div>
        <h1>Design anything. Just describe it.</h1>
        <p className="lead">
          Describe it or upload a specification.
        </p>
        <div className="row">
          <button className="on" onClick={() => go('#/autodraw')}>
            <Icon name="ruler" />
            Start drawing
          </button>
          <button onClick={() => go('#/projects')}>Open a project</button>
        </div>
      </section>
      <div className="actions">
        {[
          [
            'ruler',
            'Draw',
            'Describe or upload a spec, get a model and a drawing.',
            '#/autodraw',
          ],
          [
            'chip',
            'Simulate',
            'Beam, vibration, buckling and quick engineering checks.',
            '#/simulate',
          ],
          ['library', 'Library', 'Worked examples, materials and your downloads.', '#/library'],
        ].map(([icon, title, text, to]) => (
          <button key={title} className="action" onClick={() => go(to)}>
            <Icon name={icon} size={22} />
            <b>{title}</b>
            <span className="muted">{text}</span>
          </button>
        ))}
      </div>
      <div className="section-head">
        <h2>Recent projects</h2>
      </div>
      {loaded && !recent.length && (
        <div className="empty">
          <Icon name="folder" size={28} />
          <p className="muted">
            No projects yet. 
          </p>
        </div>
      )}
      <div className="pgrid">
        {recent.map((p) => (
          <div key={p.id} className="pcard">
            <div className="top" onClick={() => go(`#/p/${p.id}`)}>
              <div className="tile">
                <Icon name="cube3d" />
              </div>
              <div>
                <div className="name">{p.name}</div>
                <div className="when">Updated {ago(p.updated)}</div>
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="section-head">
        <h2>Status</h2>
      </div>
      <div className="stats">
        <div className="stat">
          <div className="muted">Drawing service</div>
          <span className={`pill ${ai?.enabled ? 'good' : 'warn'}`}>
            <span className="dot" />
            {ai?.enabled ? 'On' : 'Off'}
          </span>
        </div>
        <div className="stat">
          <div className="muted">Run on this device</div>
          <span className={`pill ${consent ? 'good' : 'warn'}`}>
            <span className="dot" />
            {consent ? 'Allowed' : 'Not yet allowed'}
          </span>
        </div>
        <div className="stat">
          <div className="muted">Projects</div>
          <b>{projects.length}</b>
        </div>
      </div>
    </main>
  );
}
