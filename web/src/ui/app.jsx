// App-wide services: device profile, the run-on-this-device consent, the CAD kernel, the solver job
// manager and the per-user project store. Also the consent dialog and the running-job bar.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { computeLimits, grantConsent, probeDevice, readConsent, revokeConsent } from '../lib/device.js';
import { Store } from '../lib/store.js';
import { KernelClient } from '../kernel/client.js';
import { ComputeManager } from '../compute/manager.js';

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

// Solver workers are registered here as they are built (see REGISTER.md).
const SOLVER_WORKERS = {};

export function AppProvider({ user, children }) {
  const device = useMemo(() => probeDevice(), []);
  const limits = useMemo(() => computeLimits(device), [device]);
  const [consent, setConsent] = useState(() => readConsent());
  const consentRef = useRef(consent);
  consentRef.current = consent;
  const [store, setStore] = useState(null);
  const [storeError, setStoreError] = useState(null);
  const [asking, setAsking] = useState(false);
  const answerRef = useRef(null);

  useEffect(() => {
    let alive = true;
    setStore(null);
    Store.open(globalThis.indexedDB, `cadbook-${user.id}`)
      .then((s) => alive && setStore(s))
      .catch((e) => alive && setStoreError(e.message ?? String(e)));
    return () => {
      alive = false;
    };
  }, [user.id]);

  const kernel = useMemo(
    () =>
      new KernelClient({
        createWorker: () => new Worker(new URL('../kernel/kernel.worker.js', import.meta.url), { type: 'module' }),
        limits,
        hasConsent: () => Boolean(consentRef.current),
      }),
    [limits]
  );
  const manager = useMemo(
    () =>
      new ComputeManager({
        limits,
        hasConsent: () => Boolean(consentRef.current),
        createWorker: (kind) => {
          const make = SOLVER_WORKERS[kind];
          if (!make) throw new Error(`The solver "${kind}" is not installed in this version`);
          return make();
        },
      }),
    [limits]
  );
  const [kernelState, setKernelState] = useState(kernel.state());
  const [solverState, setSolverState] = useState(manager.state());
  useEffect(() => kernel.subscribe(setKernelState), [kernel]);
  useEffect(() => manager.subscribe(setSolverState), [manager]);
  useEffect(() => () => kernel.kill(null), [kernel]);

  const ensureConsent = useCallback(
    () =>
      consentRef.current
        ? Promise.resolve(true)
        : new Promise((resolve) => {
            answerRef.current = resolve;
            setAsking(true);
          }),
    []
  );
  const answer = (ok) => {
    if (ok) {
      const record = grantConsent(globalThis.localStorage, device, limits);
      consentRef.current = record;
      setConsent(record);
    }
    setAsking(false);
    answerRef.current?.(ok);
    answerRef.current = null;
  };
  const revoke = () => {
    revokeConsent();
    consentRef.current = null;
    setConsent(null);
    kernel.kill(null);
  };
  const cancelAll = () => {
    kernel.cancel();
    manager.cancel();
  };

  const value = { user, device, limits, consent, ensureConsent, revoke, store, storeError, kernel, manager, kernelState, solverState, cancelAll };
  return (
    <AppCtx.Provider value={value}>
      {children}
      {asking && <ConsentDialog device={device} limits={limits} onAnswer={answer} />}
    </AppCtx.Provider>
  );
}

export function ConsentDialog({ device, limits, onAnswer }) {
  return (
    <div className="overlay" role="dialog" aria-modal="true">
      <div className="dialog">
        <h2>Run CAD and simulation on this device?</h2>
        <p>
          CADbook does its heavy work (the CAD kernel, meshing and solvers) <b>on your own {device.mobile ? 'phone or tablet' : 'computer'}</b>, not on the
          website's server. Your models stay in this browser.
        </p>
        <table>
          <tbody>
            <tr><th>Device</th><td>{device.os}, {device.cores} CPU threads</td></tr>
            <tr><th>Memory</th><td>{device.memoryKnown ? `${device.memoryGB} GB reported by the browser` : `not reported; assuming ${limits.assumedMemoryGB} GB`}</td></tr>
            <tr><th>Memory limit</th><td>{limits.budgetMB} MB for CAD and solvers combined</td></tr>
            <tr><th>Time limits</th><td>{limits.kernelTimeoutSec} s per CAD operation, {Math.round(limits.solverTimeoutSec / 60)} min per simulation</td></tr>
            <tr><th>Largest simulation</th><td>about {limits.maxFeaDofs.toLocaleString('en-US')} unknowns</td></tr>
          </tbody>
        </table>
        <div className="note">
          Only one heavy job runs at a time. A job stops by itself at the time or memory limit, and you can press Cancel at any moment.
          {device.mobile && ' Long jobs use battery and can warm the phone; keep this tab open while they run.'}
        </div>
        <p className="muted">You can withdraw this permission any time on the Projects page.</p>
        <div className="row">
          <button className="on" onClick={() => onAnswer(true)}>Allow on this device</button>
          <button onClick={() => onAnswer(false)}>Not now</button>
        </div>
      </div>
    </div>
  );
}

export function JobBar() {
  const { kernelState, solverState, cancelAll } = useApp();
  const solver = solverState.job;
  const label = solver ? `${solver.label}: ${solver.message}` : kernelState.busy ? kernelState.label : null;
  if (!label) return null;
  const memory = solver?.memoryMB ?? kernelState.memoryMB;
  return (
    <div className="jobbar" role="status">
      <span>{label}</span>
      {solver ? <span className="bar"><i style={{ width: `${Math.round((solver.progress ?? 0) * 100)}%` }} /></span> : <span className="grow" />}
      {memory ? <span>{Math.round(memory)} MB</span> : null}
      <button className="small" onClick={cancelAll}>Cancel</button>
    </div>
  );
}
