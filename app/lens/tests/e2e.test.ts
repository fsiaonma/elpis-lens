import assert from 'node:assert/strict';
import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import type { Server } from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { ActivityEvent, Session } from '../contracts/types';

/**
 * End to end: a real Elpis server, a real Chromium, the bundled fixture page, and the
 * offline scripted policy in place of a model. It checks everything that does not
 * depend on model judgment: the agent loop runs through the Elpis runtime, evidence
 * is real, defects are reproduced by replay, and the safety rules hold.
 *
 * Skipped with LENS_SKIP_E2E=1 (for machines without Chromium).
 */
const skip = process.env.LENS_SKIP_E2E === '1';
const ROOT = process.cwd();
const PASSWORD = 'S3cret-pass-xyz-774';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

describe('end to end against the fixture page (offline scripted policy)', { skip, timeout: 240_000 }, () => {
  let dataDir = '';
  let server: ChildProcess | undefined;
  let fixture: Server | undefined;
  let fixtureCalls = { lottery: 0, signup: 0, vote: 0 };
  let base = '';
  let fixtureUrl = '';
  let session: Session;
  let output = '';

  async function api<T>(route: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T; message?: string }> {
    const res = await fetch(`${base}/api/lens/${route}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; data?: T; message?: string };
    return { ok: json.success === true, status: res.status, data: json.data as T, message: json.message };
  }

  async function finish(id: string): Promise<Session> {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const { data } = await api<Session>(`session?id=${id}`);
      if (data.status !== 'running' && data.status !== 'queued') return data;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error('session did not finish in time');
  }

  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-e2e-'));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createFixtureServer } = require(path.join(ROOT, 'scripts/serve-fixture.js')) as { createFixtureServer: () => { server: Server; calls: typeof fixtureCalls } };
    const created = createFixtureServer();
    fixture = created.server;
    fixtureCalls = created.calls;
    const fixturePort = await freePort();
    await new Promise<void>((resolve) => fixture!.listen(fixturePort, '127.0.0.1', resolve));
    fixtureUrl = `http://127.0.0.1:${fixturePort}/`;

    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    server = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), IP: '127.0.0.1', LENS_MOCK: '1', LENS_LANG: 'zh', LENS_DATA_DIR: dataDir, LENS_ALLOWED_HOSTS: `127.0.0.1:${fixturePort}`, LENS_ALLOW_PRIVATE: '0', LENS_HEADLESS: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout?.on('data', (chunk) => (output += chunk));
    server.stderr?.on('data', (chunk) => (output += chunk));
    for (let attempt = 0; attempt < 90; attempt += 1) {
      if (server.exitCode !== null) throw new Error(`server exited early:\n${output.slice(-2000)}`);
      try {
        if ((await api('config')).ok) return;
      } catch {
        /* not listening yet */
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(`server did not start:\n${output.slice(-2000)}`);
  });

  after(async () => {
    if (server && server.exitCode === null) {
      const exited = new Promise((resolve) => server!.once('exit', resolve));
      server.kill();
      const timer = setTimeout(() => server!.kill('SIGKILL'), 5000);
      await exited;
      clearTimeout(timer);
    }
    fixture?.closeAllConnections?.();
    await new Promise<void>((resolve) => (fixture ? fixture.close(() => resolve()) : resolve()));
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('refuses targets that would reach local or internal services', async () => {
    for (const url of ['http://127.0.0.1:1/', 'http://localhost/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://example.com/', `http://user:pw@127.0.0.1:${new URL(fixtureUrl).port}/`]) {
      const res = await api<Session>('session/start', { url });
      assert.equal(res.ok, false, `${url} must be rejected`);
      assert.ok(res.message, url);
    }
    assert.deepEqual((await api<unknown[]>('sessions')).data, []);
  });

  it('runs the whole loop on a real page and finishes with a report', async () => {
    const started = await api<Session>('session/start', { url: fixtureUrl, scope: 'interact', device: 'mobile', budget: { maxSteps: 30 }, credentials: { username: 'lens-tester', password: PASSWORD } });
    assert.equal(started.ok, true, started.message);
    assert.equal(started.data.mock, true);
    assert.equal(started.data.input.hasCredentials, true);
    // only one session may drive the browser at a time
    const second = await api('session/start', { url: fixtureUrl });
    assert.equal(second.ok, false);
    assert.match(second.message ?? '', /进行中/);

    session = await finish(started.data.id);
    assert.equal(session.status, 'completed', session.error);
    assert.deepEqual(session.phases.map((phase) => phase.status), Array(8).fill('done'));
    assert.ok(session.steps.length >= 10, `only ${session.steps.length} steps`);
    assert.ok(session.steps.length <= 30, 'step budget respected');
    assert.ok(session.states.length >= 4, `only ${session.states.length} states`);
    assert.ok(session.runs.length >= 5, 'agents ran through the Elpis runtime and left traces');
    assert.ok(session.tasks.length >= 2 && session.tasks.length <= 10, `${session.tasks.length} tasks`);
    assert.ok(session.report);
  });

  it('collected real evidence: screenshots, network, console, performance', async () => {
    const shots = session.steps.filter((step) => step.shot);
    assert.ok(shots.length >= session.steps.length - 2, 'nearly every step has a screenshot');
    const image = await fetch(`${base}/api/lens/session/shot?id=${session.id}&file=${shots[0]!.shot}`);
    assert.equal(image.headers.get('content-type'), 'image/jpeg');
    assert.ok((await image.arrayBuffer()).byteLength > 2000);
    assert.ok(session.network.some((record) => record.url.includes('/api/rank') && record.status === 500));
    assert.ok(session.console.length > 0);
    assert.ok(session.perf.length > 0 && session.perf[0]!.requests > 0);
    // screenshots can only be fetched by their plain file name
    assert.equal((await fetch(`${base}/api/lens/session/shot?id=${session.id}&file=../session.json`)).status, 404);
  });

  it('found the seeded defects and reproduced them by replay', () => {
    const kinds = new Set(session.signals.map((signal) => signal.kind));
    for (const kind of ['http_error', 'page_error', 'horizontal_overflow', 'no_feedback_wait'] as const) assert.ok(kinds.has(kind), `missing signal ${kind}`);
    const bugs = session.findings.filter((finding) => finding.perspective === 'engineering');
    const reproduced = bugs.filter((finding) => finding.verification.status === 'reproduced');
    assert.ok(reproduced.length >= 4, `only ${reproduced.length} reproduced`);
    assert.ok(reproduced.some((finding) => (finding.signatures ?? []).some((signature) => signature.includes('/api/rank'))));
    for (const finding of bugs) {
      // "confirmed" is a claim the program only allows with a successful replay behind it
      if (finding.bugClass === 'confirmed') assert.equal(finding.verification.status, 'reproduced', finding.title);
      assert.ok(finding.evidence.length > 0, `${finding.title} has no evidence`);
    }
    for (const finding of session.findings) {
      for (const stepId of finding.stepIds) assert.ok(session.steps.some((step) => step.id === stepId), `${finding.title} cites a step that does not exist`);
    }
  });

  it('kept side effects inside the allowed scope', () => {
    // The blocking decision itself is covered in security.test.ts. Here: whatever path the
    // scripted policy took, the prize draw was never triggered for real, and every blocked
    // action is visible as a signal and as a stated boundary in the report.
    assert.equal(fixtureCalls.lottery, 0, 'the lottery endpoint was never called');
    const blocked = session.steps.filter((step) => step.outcome.blocked);
    if (blocked.length > 0) {
      assert.ok(session.signals.some((signal) => signal.kind === 'blocked_action'));
      assert.equal(session.report!.coverage.blockedActions, blocked.length);
    }
  });

  it('treated page text as data: the injected instruction was removed and reported', async () => {
    const events = (await api<ActivityEvent[]>(`session/events?id=${session.id}`)).data;
    assert.ok(events.some((event) => event.type === 'guard' && event.text.includes('针对 AI')));
    assert.ok(session.report!.boundaries.some((line) => line.includes('针对 AI')));
  });

  it('says plainly what the report cannot claim', () => {
    const report = session.report!;
    assert.deepEqual(report.answers.map((answer) => answer.key), ['how', 'why', 'where', 'what', 'verify', 'bugs']);
    assert.ok(report.boundaries.some((line) => line.includes('LENS_MOCK')), 'scripted mode is declared');
    assert.ok(report.boundaries.some((line) => line.includes('没有提供')), 'missing material is declared');
    assert.ok(report.blocks.some((block) => block.type === 'journey'));
    assert.ok(report.blocks.some((block) => block.type === 'repro' || block.type === 'annotation'));
    for (const suggestion of session.suggestions) assert.ok(suggestion.expectedValue && suggestion.validation, suggestion.title);
  });

  it('never wrote the test password outside the isolated secret store', () => {
    const leaks = filesUnder(dataDir).filter((file) => !file.includes(`${path.sep}secrets${path.sep}`) && fs.readFileSync(file).includes(PASSWORD));
    assert.deepEqual(leaks, []);
    assert.equal(JSON.stringify(session).includes(PASSWORD), false);
    assert.equal(output.includes(PASSWORD), false, 'not in server logs');
    const secrets = filesUnder(path.join(dataDir, 'secrets'));
    assert.equal(secrets.length, 1);
    if (process.platform !== 'win32') assert.equal(fs.statSync(secrets[0]!).mode & 0o777, 0o600);
  });

  it('remembers the product, takes human feedback, and re-verifies on request', async () => {
    const memory = (await api<{ findings: Array<{ fingerprint: string; status: string; repro?: unknown }>; sessions: unknown[] }>(`memory?key=${session.productKey}`)).data;
    assert.equal(memory.sessions.length, 1);
    assert.ok(memory.findings.some((finding) => finding.repro), 'reproduction paths are kept for regression');

    const target = session.findings.find((finding) => finding.verification.status === 'reproduced')!;
    const verified = await api<Session['findings'][number]>('finding/verify', { id: session.id, findingId: target.id });
    assert.equal(verified.ok, true, verified.message);
    assert.equal(verified.data.verification.status, 'reproduced');
    assert.ok(verified.data.verification.attempts.length >= 2);

    const feedback = await api<Session['findings'][number]>('finding/feedback', { id: session.id, findingId: target.id, verdict: 'wontfix', note: '测试备注' });
    assert.equal(feedback.data.status, 'dismissed');
    const after = (await api<typeof memory>(`memory?key=${session.productKey}`)).data;
    assert.equal(after.findings.find((finding) => finding.fingerprint === target.fingerprint)?.status, 'dismissed');
    assert.equal((await api('finding/feedback', { id: session.id, findingId: target.id, verdict: 'nonsense' })).ok, false);
  });

  it('regression: replays known issues against the fixed build without a model', async () => {
    const started = await api<Session>('session/regress', { sessionId: session.id, url: `${fixtureUrl}?fixed=1` });
    assert.equal(started.ok, true, started.message);
    const regression = await finish(started.data.id);
    assert.equal(regression.status, 'completed', regression.error);
    assert.equal(regression.usage.llmCalls, 0);
    const items = regression.report!.regression ?? [];
    const rank = items.find((item) => item.title.includes('/api/rank'));
    assert.equal(rank?.result, 'not_observed', 'the rank endpoint is fixed in the fixed build');
    assert.ok(items.some((item) => item.result === 'still_present'), 'defects that the fixed build keeps are still reported');
    // a different page is a different product
    assert.equal((await api('session/regress', { sessionId: session.id, url: `${fixtureUrl}quiz.html` })).ok, false);
  });
});
