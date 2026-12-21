/**
 * The demo's stand-in for app/pages/studio/lib/api.js (swapped in by scripts/build-demo.js).
 *
 * There is no backend and no model here. Everything is answered from one recorded
 * session (demo/data). "Start" replays that recording on a compressed clock so the
 * live view, the activity feed and the report appear the way they did in the real run.
 */
import { t } from '../app/pages/studio/lib/i18n';
import recordedEvents from './data/events.json';
import memory from './data/memory.json';
import recorded from './data/session.json';

const REPLAY_ID = 'demo-replay';
/** Recorded time is divided by this; a single wait is never longer than MAX_GAP. */
const SPEED = 14;
const MIN_GAP = 25;
const MAX_GAP = 1400;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readOnly = () =>
  new Error(
    t(
      '演示版是只读的回放，没有后端和模型。在本地运行 Elpis Lens 后可以使用这个功能。',
      'This demo is a read-only replay with no backend or model. Run Elpis Lens locally to use this.',
    ),
  );
const reject = async () => {
  await wait(200);
  throw readOnly();
};

function summary(session, active) {
  return {
    id: session.id,
    productKey: session.productKey,
    name: session.name,
    url: session.input.url,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    status: session.status,
    mode: session.mode,
    mock: session.mock,
    device: session.input.device,
    headline: session.report?.headline,
    steps: session.steps.length,
    states: session.states.length,
    findings: session.findings.length,
    bugs: session.findings.filter((finding) => finding.perspective === 'engineering').length,
    suggestions: session.suggestions.length,
    cover: session.steps.find((step) => step.shot)?.shot,
    active,
  };
}

/* ───────────── replay ───────────── */

const replay = {
  started: false,
  done: false,
  cursor: 0, // events already played
  run: 0, // bumps on every restart so an old loop stops
  offset: 0, // recorded clock → now
  frame: null,
  replays: 0,
  listeners: new Set(),
};

const emit = (name, data) => replay.listeners.forEach((handlers) => handlers[name]?.(data));
const shifted = (event) => ({ ...event, at: event.at + replay.offset });
const playedEvents = () => recordedEvents.slice(0, replay.cursor);

const frameCache = new Map();
function loadFrame(file) {
  if (!frameCache.has(file)) {
    frameCache.set(
      file,
      fetch(`./shots/${file}`)
        .then((res) => (res.ok ? res.blob() : Promise.reject(new Error(file))))
        .then(
          (blob) =>
            new Promise((resolve, rejectRead) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result).split(',')[1]);
              reader.onerror = rejectRead;
              reader.readAsDataURL(blob);
            }),
        )
        .catch(() => ''),
    );
  }
  return frameCache.get(file);
}

async function showFrame(file, source) {
  if (!file) return;
  const image = await loadFrame(file);
  if (!image) return;
  const { w, h } = recorded.steps[0]?.viewport || { w: 1280, h: 800 };
  replay.frame = { image, w, h, source };
  emit('frame', replay.frame);
}

/** The session as it stood after the events played so far. */
function partialSession() {
  if (replay.done) return { ...recorded, id: REPLAY_ID };
  const played = playedEvents();
  const now = played.length ? played[played.length - 1].at : recorded.createdAt;
  const seen = new Set(played.filter((event) => event.type === 'result' && event.stepId).map((event) => event.stepId));
  const steps = recorded.steps.filter((step) => seen.has(step.id));
  const phaseOf = (key) => recorded.phases.find((phase) => phase.key === key) || {};
  const exploreStarted = phaseOf('explore').startedAt <= now;
  const exploreEnded = phaseOf('explore').endedAt <= now;
  const taskTexts = played.filter((event) => event.type === 'task').map((event) => event.text);
  const added = taskTexts.filter((text) => text.startsWith('追加体验任务')).length;
  let explorerTasks = 0;
  const progress = played.length / recordedEvents.length;

  return {
    ...recorded,
    id: REPLAY_ID,
    status: 'running',
    createdAt: recorded.createdAt + replay.offset,
    updatedAt: now + replay.offset,
    stoppedBy: undefined,
    report: undefined,
    learnings: [],
    phases: recorded.phases.map((phase) => {
      if (!phase.startedAt || phase.startedAt > now) return { key: phase.key, status: 'pending' };
      if (phase.endedAt && phase.endedAt <= now && phase.key !== played[played.length - 1]?.phase) return phase;
      return { key: phase.key, status: 'running', startedAt: phase.startedAt };
    }),
    understanding:
      phaseOf('understand').endedAt <= now
        ? recorded.understanding
        : { ...recorded.understanding, summary: '', goals: [], audience: [], modules: [], flows: [], expectedBehaviors: [], unknowns: [] },
    tasks: recorded.tasks
      .filter((task) => {
        if (!exploreStarted) return false;
        if (task.origin === 'planner') return true;
        explorerTasks += 1;
        return explorerTasks <= added || exploreEnded;
      })
      .map((task) => {
        const ended = exploreEnded || taskTexts.some((text) => text.startsWith('任务结束') && text.includes(task.title));
        if (ended) return task;
        const begun = task.stepIds.some((id) => seen.has(id)) || taskTexts.some((text) => text.startsWith('开始体验任务') && text.includes(task.title));
        return { ...task, status: begun ? 'running' : 'pending', outcome: undefined, stepIds: task.stepIds.filter((id) => seen.has(id)) };
      }),
    steps,
    states: recorded.states.filter((state) => seen.has(state.firstStepId)),
    edges: recorded.edges.filter((edge) => seen.has(edge.stepId)),
    notes: recorded.notes.filter((note) => note.at <= now),
    issues: recorded.issues.filter((issue) => seen.has(issue.stepId)),
    signals: recorded.signals.filter((signal) => seen.has(signal.stepId)),
    network: recorded.network.filter((item) => item.startedAt <= now),
    console: recorded.console.filter((item) => item.at <= now),
    perf: recorded.perf.slice(0, steps.filter((step) => step.perf).length),
    findings: recorded.findings.filter((finding) => finding.createdAt <= now),
    suggestions: recorded.suggestions.filter((suggestion) => (suggestion.createdAt || Infinity) <= now),
    runs: recorded.runs.filter((run) => run.at <= now),
    usage: Object.fromEntries(Object.entries(recorded.usage).map(([key, value]) => [key, Math.round(value * progress)])),
  };
}

const SYNC_ON = new Set(['phase', 'result', 'task', 'note', 'finding']);

async function play(run) {
  while (replay.run === run && replay.cursor < recordedEvents.length) {
    const event = recordedEvents[replay.cursor];
    replay.cursor += 1;
    emit('activity', shifted(event));

    const step = event.stepId && recorded.steps.find((item) => item.id === event.stepId);
    if (step && event.type === 'action') await showFrame(step.shotBefore, 'live');
    if (step && event.type === 'result') await showFrame(step.shot, 'live');
    if (event.phase === 'verify' && event.type === 'system') {
      if (event.text.startsWith('开始重放')) {
        replay.replays += 1;
        await showFrame(`rp${replay.replays}_1.jpg`, 'replay');
      } else if (/^rp\d+$/.test(event.refId || '')) {
        await showFrame(`${event.refId}_2.jpg`, 'replay');
      }
    }
    if (replay.run !== run) return;
    if (SYNC_ON.has(event.type) || replay.cursor % 20 === 0) emit('sync', partialSession());

    const next = recordedEvents[replay.cursor];
    if (next) await wait(Math.min(MAX_GAP, Math.max(MIN_GAP, (next.at - event.at) / SPEED)));
  }
  if (replay.run === run) finish();
}

function finish() {
  if (replay.done) return;
  replay.done = true;
  replay.run += 1;
  replay.cursor = recordedEvents.length;
  emit('sync', partialSession());
  emit('done', {});
}

function startReplay() {
  replay.started = true;
  replay.done = false;
  replay.cursor = 0;
  replay.replays = 0;
  replay.frame = null;
  replay.run += 1;
  replay.offset = Date.now() - recorded.createdAt;
  play(replay.run);
}

/* ───────────── the studio's API ───────────── */

export const fetchConfig = async () => ({
  name: 'Elpis Lens',
  llmEnabled: true,
  model: recorded.model,
  mock: false,
  lang: /^zh/i.test(navigator.language || '') ? 'zh' : 'en',
  budget: recorded.input.budget,
  running: replay.started && !replay.done ? [REPLAY_ID] : [],
  demo: { url: recorded.input.url, device: recorded.input.device, scope: recorded.input.scope, sessionId: recorded.id, steps: recorded.steps.length, model: recorded.model },
});

export const fetchSessions = async () => {
  const list = [summary(recorded, false)];
  if (replay.started && !replay.done) list.unshift(summary(partialSession(), true));
  return list;
};

export const fetchSession = async (id) => {
  if (id === recorded.id) return recorded;
  if (id === REPLAY_ID) {
    // opened directly (a shared link or a reload): start the replay
    if (!replay.started) startReplay();
    return partialSession();
  }
  throw new Error(t('没有这次体验', 'Session not found'));
};

export const fetchEvents = async (id) => {
  if (id === REPLAY_ID) return playedEvents().slice(-600).map(shifted);
  return recordedEvents.slice(-600);
};

/** Whatever was typed, the demo can only replay the session it has. */
export const startSession = async () => {
  await wait(350);
  startReplay();
  return { id: REPLAY_ID };
};

/** "Stop" during the replay skips to the end of the recording. */
export const stopSession = async (id) => {
  if (id === REPLAY_ID && replay.started) finish();
  return {};
};

export const continueSession = reject;
export const regressSession = reject;
export const takeoverSession = reject;
export const resumeSession = reject;
export const sendInputs = reject;
export const deleteSession = reject;
export const askFinding = reject;
export const verifyFinding = reject;
export const sendFindingFeedback = reject;
export const sendSuggestionFeedback = reject;
export const deleteMemory = reject;
export const deleteLearning = reject;

export const fetchTrace = async () => {
  await wait(200);
  throw new Error(
    t(
      '演示版不包含模型调用轨迹（轨迹里有完整的页面内容）。在本地运行后，这里可以逐步查看每个 Agent 的输入、工具调用和输出。',
      'The demo does not ship model traces (they contain full page content). When you run it locally, every agent input, tool call and output is listed here.',
    ),
  );
};

const memories = memory ? [memory] : [];
export const fetchMemoryList = async () =>
  memories.map((item) => ({
    productKey: item.productKey,
    name: item.name,
    url: item.url,
    updatedAt: item.updatedAt,
    sessions: item.sessions.length,
    learnings: item.learnings.length,
    findings: item.findings.length,
    open: item.findings.filter((finding) => ['open', 'recurring', 'regressed'].includes(finding.status)).length,
    replayable: item.findings.filter((finding) => finding.status !== 'dismissed' && finding.repro?.signatures.length).length,
  }));

export const fetchMemory = async (key) => {
  const found = memories.find((item) => item.productKey === key);
  if (!found) throw new Error(t('没有这个产品的认知', 'No memory for this product'));
  return found;
};

export const shotUrl = (id, file) => (file ? `./shots/${encodeURIComponent(file)}` : '');

export function openStream(id, handlers) {
  if (id !== REPLAY_ID || !replay.started) {
    handlers.closed?.();
    return () => {};
  }
  replay.listeners.add(handlers);
  // what the server sends on connect: the current session and the last frame
  Promise.resolve().then(() => {
    if (!replay.listeners.has(handlers)) return;
    handlers.sync?.(partialSession());
    if (replay.frame) handlers.frame?.(replay.frame);
    if (replay.done) handlers.done?.({});
  });
  return () => replay.listeners.delete(handlers);
}
