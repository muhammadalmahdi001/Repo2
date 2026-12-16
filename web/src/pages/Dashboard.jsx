import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../ui/app.jsx';
import { go } from '../App.jsx';
import { humanSize, safeName, saveBytes, readFile } from '../lib/download.js';
import { packProject, unpackProject } from '../lib/projectfile.js';

const when = (ts) => new Date(ts).toLocaleString();

export default function Dashboard({ config }) {
  const { store, storeError, device, limits, consent, revoke, ensureConsent, kernelState, solverState } = useApp();
  const [projects, setProjects] = useState([]);
  const [outputs, setOutputs] = useState([]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  const refresh = useCallback(async () => {
    if (!store) return;
    setProjects(await store.listProjects());
    setOutputs(await store.allOutputs());
  }, [store]);
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, [refresh]);

  const guard = (fn) => async (...args) => {
    setError('');
    try {
      await fn(...args);
    } catch (e) {
      setError(e.message ?? String(e));
    }
  };

  const create = guard(async (e) => {
    e.preventDefault();
    const { project } = await store.createProject(name);
    setName('');
    go(`#/p/${project.id}`);
  });
  const remove = guard(async (p) => {
    if (!globalThis.confirm(`Delete "${p.name}" and all its revisions from this browser? This cannot be undone.`)) return;
    await store.deleteProject(p.id);
    await refresh();
  });
  const rename = guard(async (p) => {
    const next = globalThis.prompt('Project name', p.name);
    if (next?.trim()) {
      await store.renameProject(p.id, next);
      await refresh();
    }
  });
  const exportFile = guard(async (p) => {
    const bytes = await packProject({ project: p, revisions: await store.revisions(p.id), blobs: await store.blobsFor(p.id) });
    saveBytes(bytes, `${safeName(p.name)}.cadbook`);
  });
  const importFile = guard(async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const imported = await store.importProject(await unpackProject(await readFile(file)));
    await refresh();
    go(`#/p/${imported.id}`);
  });
  const download = guard(async (o) => {
    const row = await store.getOutput(o.id);
    saveBytes(new Uint8Array(row.data), o.name, o.mime);
  });
  const dropOutput = guard(async (o) => {
    await store.deleteOutput(o.id);
    await refresh();
  });

  const names = new Map(projects.map((p) => [p.id, p.name]));
  return (
    <main className="page">
      {(error || storeError) && <div className="err">{error || `This browser cannot store projects: ${storeError}`}</div>}
      <div className="card">
        <h2>New project</h2>
        <form className="row" onSubmit={create}>
          <input className="grow" placeholder="Project name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
          <button className="on" disabled={!store}>Create</button>
          <button type="button" onClick={() => fileRef.current.click()} disabled={!store}>Open .cadbook file</button>
          <input ref={fileRef} type="file" hidden onChange={importFile} />
        </form>
      </div>

      <h2>Projects</h2>
      {!projects.length && <p className="muted">No projects yet. Create one above, then import a STEP or STL file or add a shape.</p>}
      <div className="cards">
        {projects.map((p) => (
          <div className="card" key={p.id}>
            <h3>{p.name}</h3>
            <p className="muted">Updated {when(p.updated)}</p>
            <div className="row tight">
              <button className="on small" onClick={() => go(`#/p/${p.id}`)}>Open</button>
              <button className="small" onClick={() => rename(p)}>Rename</button>
              <button className="small" onClick={() => exportFile(p)}>Save as file</button>
              <button className="small" onClick={() => remove(p)}>Delete</button>
            </div>
          </div>
        ))}
      </div>

      <h2>Downloads</h2>
      <p className="muted">Files you export (STEP, STL, drawings, reports) are kept here so you can download them again.</p>
      {outputs.length ? (
        <div className="card" style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th>File</th><th>Project</th><th>Size</th><th>Made</th><th /></tr></thead>
            <tbody>
              {outputs.map((o) => (
                <tr key={o.id}>
                  <td>{o.name}</td>
                  <td>{names.get(o.projectId) ?? 'deleted project'}</td>
                  <td className="num">{humanSize(o.size)}</td>
                  <td>{when(o.ts)}</td>
                  <td><div className="row tight"><button className="small" onClick={() => download(o)}>Download</button><button className="small" onClick={() => dropOutput(o)}>Remove</button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted">Nothing exported yet.</p>}

      <h2>This device</h2>
      <div className="card">
        <dl className="kv">
          <dt>Device</dt><dd>{device.os}, {device.cores} threads{device.mobile ? ', mobile' : ''}</dd>
          <dt>Memory</dt><dd>{device.memoryKnown ? `${device.memoryGB} GB reported` : `not reported (assuming ${limits.assumedMemoryGB} GB)`}</dd>
          <dt>Work memory limit</dt><dd>{limits.budgetMB} MB</dd>
          <dt>Limits</dt><dd>{limits.kernelTimeoutSec} s CAD, {Math.round(limits.solverTimeoutSec / 60)} min simulation</dd>
          <dt>Run on this device</dt><dd>{consent ? `allowed ${when(consent.at)}` : 'not allowed yet'}</dd>
          <dt>Running now</dt><dd>{solverState.job?.label ?? (kernelState.busy ? kernelState.label : 'nothing')}</dd>
          <dt>Server</dt><dd>{config.offline ? 'unreachable' : `v${config.version}, does no CAD work`}</dd>
        </dl>
        <div className="row">
          {consent ? <button onClick={revoke}>Withdraw permission</button> : <button onClick={ensureConsent}>Allow on this device</button>}
        </div>
        <p className="muted">Projects, revisions and downloads are stored in this browser only. Use "Save as file" to back them up or move them to another device.</p>
      </div>
    </main>
  );
}
