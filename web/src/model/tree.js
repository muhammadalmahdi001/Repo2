// Feature tree operations on plain data, plus undo/redo history. Pure functions and one small class.
import { FEATURE_TYPES, newFeature } from './features.js';

export const emptyModel = () => ({ features: [], counter: 0 });

const clone = (v) => JSON.parse(JSON.stringify(v));

export function addFeature(model, type, overrides = {}, at = model.features.length) {
  const next = clone(model);
  next.counter = (next.counter ?? 0) + 1;
  const label = FEATURE_TYPES[type]?.label ?? type;
  const f = newFeature(type, `f${next.counter}`, `${label} ${next.counter}`, overrides);
  next.features.splice(Math.max(0, Math.min(at, next.features.length)), 0, f);
  return { model: next, id: f.id };
}

export function updateFeature(model, id, patch) {
  const next = clone(model);
  const f = next.features.find((x) => x.id === id);
  if (!f) throw new Error(`No feature ${id}`);
  const { params, ...rest } = patch;
  Object.assign(f, rest);
  if (params) Object.assign(f.params, params);
  return next;
}

// Every feature (anywhere in the list) whose parameters refer to this feature's id.
export function referencedBy(model, id) {
  const hits = (f) => {
    for (const [k, v] of Object.entries(f.params)) {
      if (k === 'sketch' && f.type === 'sketch') continue; // a sketch's own geometry, not a reference
      if (v === id) return true;
      if (Array.isArray(v) && v.includes(id)) return true;
      if (v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).includes(id)) return true;
    }
    return false;
  };
  return model.features.filter((f) => f.id !== id && hits(f)).map((f) => f.id);
}

// Which later features depend on this one.
export function dependents(model, id) {
  const index = model.features.findIndex((f) => f.id === id);
  return referencedBy(model, id).filter((d) => model.features.findIndex((f) => f.id === d) > index);
}

export function removeFeature(model, id) {
  const deps = dependents(model, id);
  if (deps.length) throw new Error(`Cannot delete: ${deps.join(', ')} depend${deps.length === 1 ? 's' : ''} on it. Delete those first.`);
  const next = clone(model);
  next.features = next.features.filter((f) => f.id !== id);
  return next;
}

export function moveFeature(model, id, to) {
  const next = clone(model);
  const from = next.features.findIndex((f) => f.id === id);
  if (from < 0) throw new Error(`No feature ${id}`);
  const [f] = next.features.splice(from, 1);
  next.features.splice(Math.max(0, Math.min(to, next.features.length)), 0, f);
  const bad = next.features.flatMap((g, i) => referencedBy(next, g.id).filter((d) => next.features.findIndex((x) => x.id === d) < i).map((d) => `${d} must stay after ${g.id}`));
  if (bad.length) throw new Error(`Cannot move there: ${bad[0]}`);
  return next;
}

// Undo/redo over whole-model snapshots. Consecutive commits with the same merge key (for example,
// typing into one number field) replace each other, so one undo reverts the whole edit.
export class History {
  constructor(initial, limit = 100) {
    this.limit = limit;
    this.past = [];
    this.future = [];
    this.present = clone(initial);
    this.lastKey = null;
    this.lastLabel = null;
  }

  commit(next, label = 'Edit', mergeKey = null) {
    if (JSON.stringify(next) === JSON.stringify(this.present)) return false;
    if (mergeKey && mergeKey === this.lastKey && this.past.length) {
      this.present = clone(next);
    } else {
      this.past.push({ model: this.present, label: this.lastLabel });
      if (this.past.length > this.limit) this.past.shift();
      this.present = clone(next);
    }
    this.future = [];
    this.lastKey = mergeKey;
    this.lastLabel = label;
    return true;
  }

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  undo() {
    if (!this.canUndo) return null;
    const entry = this.past.pop();
    this.future.push({ model: this.present, label: this.lastLabel });
    this.present = entry.model;
    this.lastLabel = entry.label;
    this.lastKey = null;
    return this.present;
  }

  redo() {
    if (!this.canRedo) return null;
    const entry = this.future.pop();
    this.past.push({ model: this.present, label: this.lastLabel });
    this.present = entry.model;
    this.lastLabel = entry.label;
    this.lastKey = null;
    return this.present;
  }

  reset(model) {
    this.past = [];
    this.future = [];
    this.present = clone(model);
    this.lastKey = null;
    this.lastLabel = null;
  }
}
