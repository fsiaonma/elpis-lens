/**
 * The studio's only way to reach the backend.
 */
async function request(url, options) {
  const res = await fetch(url, options);
  let json = null;
  try {
    json = await res.json();
  } catch {
    throw new Error(`HTTP ${res.status}`);
  }
  if (!json?.success) throw new Error(json?.message || `HTTP ${res.status}`);
  return json.data;
}

const post = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const q = (value) => encodeURIComponent(value);

export const fetchConfig = () => request('/api/lens/config');
export const fetchSessions = () => request('/api/lens/sessions');
export const fetchSession = (id) => request(`/api/lens/session?id=${q(id)}`);
export const fetchEvents = (id) => request(`/api/lens/session/events?id=${q(id)}`);
export const startSession = (body) => request('/api/lens/session/start', post(body));
export const continueSession = (body) => request('/api/lens/session/continue', post(body));
export const regressSession = (body) => request('/api/lens/session/regress', post(body));
export const stopSession = (id, force = false) => request('/api/lens/session/stop', post({ id, force }));
export const takeoverSession = (id) => request('/api/lens/session/takeover', post({ id }));
export const resumeSession = (id) => request('/api/lens/session/resume', post({ id }));
export const sendInputs = (id, inputs) => request('/api/lens/session/input', post({ id, inputs }));
export const deleteSession = (id) => request('/api/lens/session/delete', post({ id }));
export const fetchTrace = (id, runId) => request(`/api/lens/session/trace?id=${q(id)}&runId=${q(runId)}`);

export const askFinding = (body) => request('/api/lens/finding/ask', post(body));
export const verifyFinding = (body) => request('/api/lens/finding/verify', post(body));
export const sendFindingFeedback = (body) => request('/api/lens/finding/feedback', post(body));
export const sendSuggestionFeedback = (body) => request('/api/lens/suggestion/feedback', post(body));

export const fetchMemoryList = () => request('/api/lens/memory/list');
export const fetchMemory = (key) => request(`/api/lens/memory?key=${q(key)}`);
export const deleteMemory = (key) => request('/api/lens/memory/delete', post({ key }));
export const deleteLearning = (key, at) => request('/api/lens/memory/learning', post({ key, at }));

export const shotUrl = (id, file) => (file ? `/api/lens/session/shot?id=${q(id)}&file=${q(file)}` : '');

/**
 * Live updates over SSE. Events: sync (session), activity, frame, done.
 * Returns a function that closes the stream.
 */
export function openStream(id, handlers) {
  const source = new EventSource(`/api/lens/session/stream?id=${q(id)}`);
  const on = (name) =>
    source.addEventListener(name, (event) => {
      try {
        handlers[name]?.(JSON.parse(event.data));
      } catch {
        /* a malformed event is dropped */
      }
    });
  on('sync');
  on('activity');
  on('frame');
  on('done');
  source.addEventListener('done', () => source.close());
  source.onerror = () => {
    // EventSource retries on its own; when the session has ended the server closes
    // the stream after "done", so a closed state here means there is nothing more.
    if (source.readyState === EventSource.CLOSED) handlers.closed?.();
  };
  return () => source.close();
}
