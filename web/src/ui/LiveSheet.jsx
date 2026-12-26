// Draws an SVG sheet stroke by stroke with a moving pen. Strokes already on the previous sheet stay put.
import React, { useEffect, useRef, useState } from 'react';

export default function LiveSheet({ svg, onZoom }) {
  const host = useRef(null);
  const previous = useRef(new Set());
  const control = useRef({ paused: false, speed: 1, finish: false });
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [progress, setProgress] = useState([0, 0]);
  const [run, setRun] = useState(0);
  Object.assign(control.current, { paused, speed });

  useEffect(() => {
    host.current.innerHTML = svg;
    const root = host.current.querySelector('svg');
    const all = [...root.querySelectorAll('g line, g polyline, g polygon, g circle, g text')];
    const keys = all.map((el) => el.outerHTML);
    const queue = all.filter((el, i) => !previous.current.has(keys[i]));
    const lengths = queue.map((el) =>
      el.tagName === 'text' || el.classList.contains('dot') ? 0 : el.getTotalLength(),
    );
    const view = root.viewBox.baseVal;
    const step = view.width / 500;
    const total = lengths.reduce((s, l) => s + Math.max(l, step * 4), 0);
    const rate = Math.max(total / 1500, step); // about 25 seconds at 1x
    const pen = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    pen.setAttribute('r', view.width / 180);
    pen.setAttribute('fill', '#d9480f');
    root.appendChild(pen);
    queue.forEach((el) => (el.style.visibility = 'hidden'));
    control.current.finish = false;
    let index = 0;
    let done = 0;
    let frame;
    const tick = () => {
      const c = control.current;
      let budget = c.finish ? Infinity : c.paused ? 0 : rate * c.speed;
      while (budget > 0 && index < queue.length) {
        const el = queue[index];
        const length = lengths[index];
        const cost = Math.max(length, step * 4);
        const used = Math.min(budget, cost - done);
        done += used;
        budget -= used;
        el.style.visibility = '';
        const solid = length > 0 && !el.hasAttribute('stroke-dasharray');
        if (solid) {
          el.style.strokeDasharray = `${length} ${length}`;
          el.style.strokeDashoffset = Math.max(length - done, 0);
        }
        if (length > 0 && !c.finish) {
          const p = el.getPointAtLength(Math.min(done, length));
          pen.setAttribute('cx', p.x);
          pen.setAttribute('cy', p.y);
        }
        if (done >= cost - 1e-9) {
          el.style.strokeDasharray = '';
          el.style.strokeDashoffset = '';
          index++;
          done = 0;
        }
      }
      setProgress([index, queue.length]);
      if (index < queue.length) frame = requestAnimationFrame(tick);
      else {
        pen.remove();
        previous.current = new Set(keys);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [svg, run]);

  return (
    <>
      <div className="row" style={{ padding: 6 }}>
        <button className="small" onClick={() => setPaused(!paused)}>
          {paused ? 'Resume' : 'Pause'}
        </button>
        <select
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
          style={{ width: 'auto' }}
        >
          {[0.1, 0.25, 1, 4].map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <button className="small" onClick={() => (control.current.finish = true)}>
          Finish
        </button>
        <button
          className="small"
          onClick={() => {
            previous.current = new Set();
            setPaused(false);
            setRun(run + 1);
          }}
        >
          Replay
        </button>
        <span className="faint">
          {progress[0]} / {progress[1]} strokes
        </span>
      </div>
      <div className="paper" style={{ cursor: 'zoom-in' }} onClick={onZoom} ref={host} />
    </>
  );
}
