import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../ui/app.jsx';

// Projects and exported files of the signed-in user, kept in this browser.
export function useData() {
  const { store } = useApp();
  const [projects, setProjects] = useState([]);
  const [outputs, setOutputs] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    if (!store) return;
    try {
      setProjects(await store.listProjects());
      setOutputs(await store.allOutputs());
      setLoaded(true);
    } catch (e) {
      setError(e.message ?? String(e));
    }
  }, [store]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  return { projects, outputs, loaded, error, setError, refresh };
}

export const when = (ts) =>
  new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function ago(ts, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return 'just now';
  const units = [
    ['minute', 60],
    ['hour', 3600],
    ['day', 86400],
    ['week', 604800],
    ['month', 2592000],
  ];
  let label = 'moment';
  let n = 0;
  for (const [name, size] of units) if (s >= size) [label, n] = [name, Math.floor(s / size)];
  return `${n} ${label}${n === 1 ? '' : 's'} ago`;
}

// Create a project that already contains one AutoDraw design, stored as an exact STEP solid, then return it.
export async function createDesignProject(store, name, stepBytes) {
  const hash = await store.putBlob(stepBytes);
  const state = {
    bodies: [
      {
        id: globalThis.crypto.randomUUID(),
        name,
        source: { type: 'step', hash, file: `${name}.step` },
        visible: true,
      },
    ],
  };
  const { project } = await store.createProject(name, state);
  return project;
}
