import React from 'react';
import { useApp } from '../ui/app.jsx';
import { when } from '../lib/useData.js';

export default function Device({ config }) {
  const { device, limits, consent, revoke, ensureConsent, kernelState, solverState } = useApp();
  const ai = config.ai;
  return (
    <main className="page narrow">
      <div className="page-head">
        <div>
          <div className="eyebrow">Settings</div>
          <h1>This device</h1>
          <p>CADbook does its heavy work here, not on the server.</p>
        </div>
      </div>
      <div className="card">
        <dl className="kv">
          <dt>Device</dt>
          <dd>
            {device.os}, {device.cores} threads{device.mobile ? ', mobile' : ''}
          </dd>
          <dt>Memory</dt>
          <dd>
            {device.memoryKnown
              ? `${device.memoryGB} GB reported`
              : `not reported (assuming ${limits.assumedMemoryGB} GB)`}
          </dd>
          <dt>Work memory limit</dt>
          <dd>{limits.budgetMB} MB</dd>
          <dt>Time limits</dt>
          <dd>
            {limits.kernelTimeoutSec} s CAD, {Math.round(limits.solverTimeoutSec / 60)} min
            simulation
          </dd>
          <dt>Run on this device</dt>
          <dd>{consent ? `allowed ${when(consent.at)}` : 'not allowed yet'}</dd>
          <dt>Running now</dt>
          <dd>
            {solverState.job?.label ?? (kernelState.busy ? kernelState.label : 'nothing')}
          </dd>
          <dt>Server</dt>
          <dd>{config.offline ? 'unreachable' : `v${config.version}, does no CAD work`}</dd>
          <dt>AI assistant</dt>
          <dd>{ai?.enabled ? `on (${ai.model})` : 'off: no GEMINI_API_KEY on the server'}</dd>
        </dl>
        <div className="row">
          {consent ? (
            <button onClick={revoke}>Withdraw permission</button>
          ) : (
            <button className="on" onClick={ensureConsent}>
              Allow on this device
            </button>
          )}
        </div>
      </div>
      <div className="note" style={{ marginTop: 14 }}>
        The AI runs on Google Gemini through the server, which keeps the key secret. When you
        use it, your messages and any document text you upload are sent to Google. On the free
        Gemini tier Google may use them to improve its products, so do not upload confidential
        specifications.
      </div>
    </main>
  );
}
