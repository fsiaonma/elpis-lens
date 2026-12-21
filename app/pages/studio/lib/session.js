/**
 * Read-only lookups over a session. Components share these instead of each
 * re-deriving how steps, states, signals and findings point at one another.
 */
export function indexSession(session) {
  const by = (list) => new Map((list || []).map((item) => [item.id, item]));
  return {
    steps: by(session?.steps),
    states: by(session?.states),
    signals: by(session?.signals),
    notes: by(session?.notes),
    network: by(session?.network),
    console: by(session?.console),
    findings: by(session?.findings),
    suggestions: by(session?.suggestions),
    tasks: by(session?.tasks),
  };
}

/** Findings whose evidence includes a given step. */
export function findingsByStep(session) {
  const map = new Map();
  for (const finding of session?.findings || []) {
    for (const stepId of finding.stepIds || []) {
      if (!map.has(stepId)) map.set(stepId, []);
      map.get(stepId).push(finding);
    }
  }
  return map;
}

const pct = (value) => `${Math.max(0, Math.min(100, value)).toFixed(2)}%`;

/** Place a viewport-relative box over a screenshot of that viewport. */
export function boxStyle(box, viewport) {
  if (!box || !viewport?.w || !viewport?.h) return null;
  const left = (box.x / viewport.w) * 100;
  const top = (box.y / viewport.h) * 100;
  const width = (box.w / viewport.w) * 100;
  const height = (box.h / viewport.h) * 100;
  // A box entirely outside the captured viewport cannot be shown on this screenshot.
  if (left >= 100 || top >= 100 || left + width <= 0 || top + height <= 0) return null;
  const l = Math.max(0, left);
  const tp = Math.max(0, top);
  return {
    left: pct(l),
    top: pct(tp),
    width: pct(Math.min(100 - l, width - (l - left))),
    height: pct(Math.min(100 - tp, height - (tp - top))),
    low: tp < 7,
  };
}

export function centerStyle(box, viewport) {
  if (!box || !viewport?.w || !viewport?.h) return null;
  const x = ((box.x + box.w / 2) / viewport.w) * 100;
  const y = ((box.y + box.h / 2) / viewport.h) * 100;
  if (x < 0 || x > 100 || y < 0 || y > 100) return null;
  return { left: pct(x), top: pct(y) };
}

/**
 * Frames for replaying steps: the page before each action (with the tap target),
 * then the page after it (with whatever was marked there).
 */
export function framesOf(session, stepIds, annotations = []) {
  const index = new Map((session?.steps || []).map((step) => [step.id, step]));
  const signals = new Map((session?.signals || []).map((signal) => [signal.id, signal]));
  const frames = [];
  for (const id of stepIds || []) {
    const step = index.get(id);
    if (!step) continue;
    const viewport = step.viewport;
    const marksOn = (side) => annotations.filter((item) => item.stepId === id && item.on === side).map((item) => ({ box: item.box, label: item.label }));
    const box = step.action?.target?.box;
    if (step.shotBefore && (box || marksOn('before').length)) {
      frames.push({ step, side: 'before', file: step.shotBefore, viewport, tap: box || null, marks: marksOn('before') });
    }
    let marks = marksOn('after');
    if (!marks.length && !annotations.length) {
      marks = step.signalIds
        .map((signalId) => signals.get(signalId))
        .filter((signal) => signal?.box)
        .slice(0, 4)
        .map((signal) => ({ box: signal.box, label: '' }));
    }
    frames.push({ step, side: 'after', file: step.shot, viewport, tap: null, marks });
  }
  return frames;
}

/** A short line on how an action turned out, from recorded facts only. */
export function outcomeFacts(step) {
  const o = step?.outcome;
  if (!o) return [];
  const facts = [];
  if (o.blocked) facts.push({ key: 'blocked', text: o.blocked, tone: 'warn' });
  if (!o.ok && o.error) facts.push({ key: 'error', text: o.error, tone: 'bad' });
  return facts;
}
