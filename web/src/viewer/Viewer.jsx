import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { PartColorScene as CadScene } from './partcolors.js';

// React wrapper around CadScene. `labels` are {id, point, text} anchored in world space.
const Viewer = forwardRef(function Viewer({ onPick, onHover, labels = [], children }, ref) {
  const host = useRef(null);
  const scene = useRef(null);
  const labelEls = useRef(new Map());
  const labelsRef = useRef(labels);
  const callbacks = useRef({ onPick, onHover });
  const [edges, setEdges] = useState(true);
  const [error, setError] = useState(null);
  labelsRef.current = labels;
  callbacks.current = { onPick, onHover };

  useEffect(() => {
    let s;
    try {
      s = new CadScene(host.current, { onPick: (...a) => callbacks.current.onPick?.(...a), onHover: (...a) => callbacks.current.onHover?.(...a) });
    } catch (e) {
      setError(`3D graphics (WebGL) is not available in this browser: ${e.message}`);
      return undefined;
    }
    scene.current = s;
    s.onFrame(() => {
      for (const l of labelsRef.current) {
        const el = labelEls.current.get(l.id);
        if (!el) continue;
        const p = s.worldToScreen(l.point);
        el.style.display = p.visible ? 'block' : 'none';
        el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -130%)`;
      }
    });
    return () => {
      s.dispose();
      scene.current = null;
    };
  }, []);

  useImperativeHandle(ref, () => ({ get scene() { return scene.current; } }), []);
  useEffect(() => scene.current?.invalidate(), [labels]);

  const view = (name) => scene.current?.setView(name);
  return (
    <div className="stage">
      <div className="glhost" ref={host} />
      {error && <div className="err" style={{ position: 'absolute', inset: 12 }}>{error}</div>}
      <div className="vtools">
        {[['iso', 'Iso'], ['front', 'Front'], ['top', 'Top'], ['right', 'Right'], ['back', 'Back'], ['left', 'Left'], ['bottom', 'Bottom']].map(([n, t]) => (
          <button key={n} onClick={() => view(n)}>{t}</button>
        ))}
        <button className={edges ? 'on' : ''} onClick={() => { scene.current?.setEdgesVisible(!edges); setEdges(!edges); }}>Edges</button>
      </div>
      {labels.map((l) => (
        <div key={l.id} className="label" ref={(el) => (el ? labelEls.current.set(l.id, el) : labelEls.current.delete(l.id))} style={{ left: 0, top: 0 }}>
          {l.text}
        </div>
      ))}
      {children}
    </div>
  );
});

export default Viewer;
