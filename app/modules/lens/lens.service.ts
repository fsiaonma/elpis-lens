import { Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ConfigService, LangGraphOrchestratorService } from '@fsiaonma/elpis/nest';
import { createRequire } from 'module';
import * as path from 'path';
import type {
  ActionScope,
  ActivityEvent,
  Finding,
  FollowupMessage,
  HumanFeedback,
  HumanInput,
  PhaseKey,
  ProductMemory,
  ReplayAttempt,
  Session,
  SessionInput,
  Suggestion,
} from '../../lens/contracts/types';
import { followupBrief } from '../../lens/pipeline/briefs';
import { verificationOf } from '../../lens/pipeline/findings';
import { recordFeedback } from '../../lens/pipeline/memory';
import { AgentRunOptions, AgentRunOutcome, AgentRunner, ExperiencePipeline, PHASES, SessionKilled } from '../../lens/pipeline/pipeline';
import { ExperienceRuntime, lightSession, RuntimeListener } from '../../lens/runtime/experience-runtime';
import { findRuntime, registerRuntime, runInSession, unregisterRuntime } from '../../lens/runtime/registry';
import { redactText } from '../../lens/security/redact';
import { assertUrlAllowed, UrlGuardError } from '../../lens/security/url-guard';
import { clampBudget, configureSettings, L, settings } from '../../lens/settings';
import { resolveSourceRoot, SourceAccessError } from '../../lens/source/source';
import { browserStateStore, memoryStore, newId, productKeyOf, secretStore, sessionStore } from '../../lens/store/stores';

/** 框架没有公开导出 TraceService，从 dist 取（与生态里其他应用的做法一致） */
const runtimeRequire = createRequire(__filename);
function traceServiceClass(): unknown {
  return runtimeRequire(path.resolve(process.cwd(), 'node_modules/@fsiaonma/elpis/dist/ai/trace/trace.service')).TraceService;
}

export class LensError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'LensError';
  }
}

interface LlmConfig {
  apiKey?: string;
  model?: string;
  use?: unknown;
}

export interface StartBody {
  url?: string;
  projectName?: string;
  goal?: string;
  audience?: string;
  prd?: string;
  designNotes?: string;
  sourcePath?: string;
  repoUrl?: string;
  focus?: string[] | string;
  scope?: string;
  device?: string;
  credentials?: Record<string, string>;
  budget?: { maxSteps?: number; maxMinutes?: number; maxTokens?: number };
}

const clean = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const text = value.trim().slice(0, max);
  return text || undefined;
};

const isUsage = (value: unknown): value is { inputTokens: number; outputTokens: number; totalTokens: number } =>
  !!value && typeof value === 'object' && typeof (value as Record<string, unknown>).totalTokens === 'number' && typeof (value as Record<string, unknown>).inputTokens === 'number';

/** 会话列表里的一行 */
export interface SessionSummary {
  id: string;
  productKey: string;
  name: string;
  url: string;
  createdAt: number;
  updatedAt: number;
  status: Session['status'];
  mode: Session['mode'];
  mock: boolean;
  device: string;
  headline?: string;
  steps: number;
  states: number;
  findings: number;
  bugs: number;
  suggestions: number;
  cover?: string;
  active: boolean;
}

@Injectable()
export class LensService implements OnModuleInit, AgentRunner {
  /** 正在跑主流程的会话 */
  private readonly running = new Map<string, Promise<void>>();
  /** 正在处理追问或重新验证的会话 */
  private readonly busy = new Set<string>();
  private readonly pipeline = new ExperiencePipeline(this);

  constructor(
    private readonly config: ConfigService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit(): void {
    configureSettings(this.config.get('lens'), { model: this.modelName() });
    // 上次进程退出时还在跑的会话不会再继续：如实标记，已采集的证据仍可查看
    for (const session of sessionStore.list()) {
      if (session.status !== 'running' && session.status !== 'queued') continue;
      session.status = 'stopped';
      session.error = L('服务重启，这次体验被中断。已采集的旅程和证据仍可查看，可以用「继续探索」接着做。', 'The server restarted and this session was interrupted. Collected evidence is still available; use "Continue" to resume.');
      for (const phase of session.phases) if (phase.status === 'running') phase.status = 'failed';
      sessionStore.save(session);
    }
  }

  private get orchestrator(): LangGraphOrchestratorService {
    return this.moduleRef.get(LangGraphOrchestratorService, { strict: false });
  }

  private llm(): LlmConfig | undefined {
    const key = (this.config.get('ai.llm.default') as string) || '';
    return this.config.get(`ai.llm.models.${key}`) as LlmConfig | undefined;
  }

  hasModel(): boolean {
    if (this.config.get('lens.mock')) return true;
    const apiKey = String(this.llm()?.apiKey || '').trim();
    return Boolean(apiKey) && apiKey !== 'xxxx';
  }

  modelName(): string {
    if (this.config.get('lens.mock')) return 'mock';
    return String(this.llm()?.model || '');
  }

  publicConfig() {
    const config = settings();
    return {
      name: 'Elpis Lens',
      llmEnabled: this.hasModel(),
      model: this.modelName(),
      mock: config.mock,
      lang: config.lang,
      headless: config.browser.headless,
      visionEnabled: Boolean(config.vision.model && config.vision.apiKey),
      localSourceEnabled: config.security.allowedLocalRoots.length > 0,
      allowPrivate: config.security.allowPrivate,
      allowedHosts: config.security.allowedHosts,
      budget: config.budget,
      limits: config.limits,
      maxReplays: config.verify.maxReplays,
      running: Array.from(this.running.keys()),
    };
  }

  /* ───────────── 运行 Agent（AgentRunner） ───────────── */

  /**
   * 通过 Elpis 运行时跑一个 Agent。
   * 会话 id 同时放进 run 的 context（Skill 用）和异步调用链（Tool 用）。
   * Skill 提交成功后会调用 runtime.endEpisode()，这里据此中止运行，省掉一次只为收尾的模型调用。
   */
  async run(runtime: ExperienceRuntime, agent: string, input: string, options: AgentRunOptions): Promise<AgentRunOutcome> {
    const { session } = runtime;
    let lastError: unknown;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const finished = new AbortController();
      // 单轮超时不把人工接管的时间算进去
      const timeoutCtl = new AbortController();
      const pausedAtStart = runtime.pausedMs();
      const runStartedAt = Date.now();
      const timeoutTimer = setInterval(() => {
        if (Date.now() - runStartedAt - (runtime.pausedMs() - pausedAtStart) >= options.timeoutMs) timeoutCtl.abort();
      }, 1000);
      timeoutTimer.unref();
      const timeout = timeoutCtl.signal;
      const signals = [finished.signal, timeout, runtime.kill.signal];
      if (options.stoppable) signals.push(runtime.stop.signal);
      const signal = AbortSignal.any(signals);
      signal.addEventListener('abort', () => clearInterval(timeoutTimer), { once: true });
      runtime.currentAgent = agent;
      runtime.currentPhase = options.phase;
      // 稍等一下再中止，让这一步 Skill 调用先记进 Trace
      runtime.episode = { finished: false, loopHits: 0, finish: () => void setTimeout(() => finished.abort(), 40) };

      const outcome: AgentRunOutcome = { output: '', calls: 0 };
      let tokens = 0;
      const startedAt = Date.now();
      try {
        await runInSession(session.id, async () => {
          const stream = this.orchestrator.streamRun(agent, input, {
            context: { sessionId: session.id },
            signal,
            ...(options.threadId ? { threadId: options.threadId } : {}),
          });
          for await (const item of stream) {
            if (item.event === 'step') {
              const step = item.data as Record<string, unknown>;
              if (step.type === 'plan' && isUsage(step.usage)) {
                runtime.addUsage(step.usage);
                tokens += step.usage.totalTokens;
              } else if ((step.type === 'skill' || step.type === 'tool') && !step.error) {
                outcome.calls += 1;
              } else if (step.type === 'guardrail') {
                outcome.blocked = String(step.reason ?? 'blocked');
              }
            } else if (item.event === 'done') {
              outcome.runId = item.data.runId;
              outcome.output = String(item.data.output || '');
              const guard = item.data.steps.find((step) => step.type === 'guardrail');
              if (guard) outcome.blocked = String(guard.reason ?? outcome.output ?? 'blocked');
            }
          }
        });
      } catch (error) {
        outcome.runId = outcome.runId ?? (error as { runId?: string })?.runId;
        if (finished.signal.aborted) {
          // 正常收尾：结果已经通过 Skill 写进会话
        } else if (runtime.kill.signal.aborted) {
          this.recordRun(session, agent, options.phase, outcome.runId, tokens);
          throw new SessionKilled();
        } else if (options.stoppable && runtime.stop.signal.aborted) {
          // 用户停止了探索：带着已有的证据进入后面的阶段
        } else if (timeout.aborted) {
          runtime.log({ type: 'guard', level: 'warn', text: L(`${agent} 这一轮运行超过 ${Math.round(options.timeoutMs / 60000)} 分钟，已中止`, `${agent} exceeded ${Math.round(options.timeoutMs / 60000)} min and was aborted`) });
        } else {
          lastError = error;
          this.recordRun(session, agent, options.phase, outcome.runId, tokens);
          // 还没做成任何事就出错（多半是模型服务的瞬时错误），重试一次
          if (attempt === 1 && outcome.calls === 0 && Date.now() - startedAt < 60_000) {
            runtime.log({ type: 'system', level: 'warn', text: L(`${agent} 调用模型失败，正在重试：${this.describe(error)}`, `${agent} failed to reach the model; retrying: ${this.describe(error)}`) });
            await new Promise((resolve) => setTimeout(resolve, 1500));
            continue;
          }
          throw new Error(this.describe(error));
        }
      }
      clearInterval(timeoutTimer);
      this.recordRun(session, agent, options.phase, outcome.runId, tokens);
      if (outcome.blocked) {
        runtime.log({ type: 'guard', level: 'warn', text: L(`${agent} 的输入被 Elpis Guardrail 拦截：${outcome.blocked}`, `${agent} input was blocked by the Elpis guardrail: ${outcome.blocked}`) });
      }
      return outcome;
    }
    throw new Error(this.describe(lastError));
  }

  private recordRun(session: Session, agent: string, phase: PhaseKey | 'followup', runId: string | undefined, tokens: number): void {
    if (!runId) return;
    session.runs.push({ agent, runId, phase, at: Date.now(), tokens: tokens || undefined });
    if (session.runs.length > 200) session.runs.splice(0, session.runs.length - 200);
  }

  /** 错误信息给到界面前先脱敏：模型服务的报错里可能带有密钥片段。 */
  private describe(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error ?? 'unknown error');
    // 只取第一段：LangChain 会在后面附上与用户无关的排错链接
    return redactText(message.split(/\n\s*\n/)[0]!.trim()).slice(0, 300);
  }

  /* ───────────── 会话读取 ───────────── */

  private runtimeOf(id: string): ExperienceRuntime {
    const existing = findRuntime(id);
    if (existing) return existing;
    const session = sessionStore.load(id);
    if (!session) throw new LensError(L('没有这次体验', 'Session not found'), 404);
    const runtime = new ExperienceRuntime(session);
    // 恢复已有的重放结果，续跑时不重复验证
    for (const finding of session.findings) {
      for (const signature of finding.signatures ?? []) {
        const attempt = finding.verification.attempts.find((item) => item.outcome === 'reproduced') ?? finding.verification.attempts.at(-1);
        if (attempt) runtime.verifications.set(signature, attempt);
      }
    }
    registerRuntime(runtime);
    this.evict();
    return runtime;
  }

  /** 内存里只保留最近用到的几个已结束会话。 */
  private readonly recent: string[] = [];
  private evict(): void {
    for (const id of [...this.recent]) {
      if (this.recent.length <= 6) break;
      if (this.running.has(id) || this.busy.has(id)) continue;
      this.recent.splice(this.recent.indexOf(id), 1);
      unregisterRuntime(id);
    }
  }
  private touchRecent(id: string): void {
    const index = this.recent.indexOf(id);
    if (index >= 0) this.recent.splice(index, 1);
    this.recent.push(id);
  }

  getSession(id: string): Session {
    const runtime = findRuntime(id);
    if (runtime) return lightSession(runtime.session);
    const session = sessionStore.load(id);
    if (!session) throw new LensError(L('没有这次体验', 'Session not found'), 404);
    return lightSession(session);
  }

  listSessions(): SessionSummary[] {
    return sessionStore.list().map((stored) => {
      const session = findRuntime(stored.id)?.session ?? stored;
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
        active: this.running.has(session.id),
      };
    });
  }

  events(id: string): ActivityEvent[] {
    this.getSession(id);
    return sessionStore.loadEvents(id).slice(-600);
  }

  shotPath(id: string, file: string): string | null {
    try {
      return sessionStore.shotPath(id, file);
    } catch {
      return null;
    }
  }

  lastFrame(id: string) {
    return findRuntime(id)?.lastFrame;
  }

  subscribe(id: string, listener: RuntimeListener): (() => void) | null {
    const runtime = findRuntime(id);
    return runtime ? runtime.subscribe(listener) : null;
  }

  isActive(id: string): boolean {
    return this.running.has(id) || this.busy.has(id);
  }

  async loadTrace(sessionId: string, runId: string): Promise<unknown> {
    const session = this.getSession(sessionId);
    // 只能读这次会话自己的运行记录
    if (!session.runs.some((run) => run.runId === runId)) return null;
    const trace = this.moduleRef.get(traceServiceClass() as never, { strict: false }) as { load(id: string): Promise<unknown> };
    return trace.load(runId);
  }

  /* ───────────── 开始、停止、删除 ───────────── */

  private assertCanRun(): void {
    if (!this.hasModel()) {
      throw new LensError(L('还没有配置模型。复制 config/config.local.example.js 为 config/config.local.js，填入 apiKey 后重启；也可以用 LENS_MOCK=1 以离线脚本策略试跑。', 'No model is configured. Copy config/config.local.example.js to config/config.local.js, fill in apiKey and restart; or use LENS_MOCK=1 for the offline scripted policy.'), 503);
    }
    if (this.running.size >= 1) {
      throw new LensError(L('已经有一次体验在进行中。等它结束或先停止它。', 'Another session is already running. Wait for it or stop it first.'), 409);
    }
  }

  private async buildInput(body: StartBody): Promise<{ input: SessionInput; productKey: string }> {
    const config = settings();
    const rawUrl = clean(body.url, 2000);
    if (!rawUrl) throw new LensError(L('请输入要体验的页面链接', 'Enter the URL of the page to experience'));
    let url: URL;
    // 只给没写协议的地址补 https://；写了别的协议（file:、javascript: 等）的原样交给检查去拒绝
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawUrl) || /^(file|data|javascript|blob|about|view-source|mailto):/i.test(rawUrl);
    try {
      url = await assertUrlAllowed(hasScheme ? rawUrl : `https://${rawUrl}`, {
        allowPrivate: config.security.allowPrivate,
        allowedHosts: config.security.allowedHosts,
      });
    } catch (error) {
      if (error instanceof UrlGuardError) throw new LensError(error.message);
      throw error;
    }
    const productKey = productKeyOf(url.toString());
    const sourcePath = clean(body.sourcePath, 500);
    if (sourcePath) {
      try {
        resolveSourceRoot(sourcePath);
      } catch (error) {
        if (error instanceof SourceAccessError) throw new LensError(error.message);
        throw error;
      }
    }
    const scope: ActionScope = body.scope === 'interact' || body.scope === 'authorized' ? body.scope : 'observe';
    const focusRaw = Array.isArray(body.focus) ? body.focus : typeof body.focus === 'string' ? body.focus.split(/\n+/) : [];
    const focus = focusRaw.map((item) => clean(item, 160)).filter((item): item is string => !!item).slice(0, 6);

    // 测试账号单独存放，不进入会话数据
    let hasCredentials = false;
    if (body.credentials && typeof body.credentials === 'object') {
      const entries = Object.entries(body.credentials).filter(([, value]) => typeof value === 'string' && value !== '');
      if (entries.length) {
        secretStore.save(productKey, Object.fromEntries(entries));
        hasCredentials = secretStore.keys(productKey).length > 0;
      }
    }
    return {
      productKey,
      input: {
        url: url.toString(),
        projectName: clean(body.projectName, 80),
        goal: clean(body.goal, 1000),
        audience: clean(body.audience, 600),
        prd: clean(body.prd, 8000),
        designNotes: clean(body.designNotes, 3000),
        sourcePath,
        repoUrl: clean(body.repoUrl, 300),
        focus,
        scope,
        device: body.device === 'desktop' ? 'desktop' : 'mobile',
        hasCredentials,
        budget: clampBudget(body.budget),
        lang: config.lang,
      },
    };
  }

  private newSession(input: SessionInput, productKey: string, mode: Session['mode']): Session {
    const now = Date.now();
    let host = input.url;
    try {
      host = new URL(input.url).host;
    } catch {
      /* 已经校验过 */
    }
    return {
      id: newId('s'),
      productKey,
      name: input.projectName || host,
      createdAt: now,
      updatedAt: now,
      status: 'queued',
      mode,
      model: this.modelName(),
      mock: settings().mock,
      input,
      phases: PHASES.map((key) => ({ key, status: 'pending' as const })),
      boundaries: [],
      tasks: [],
      steps: [],
      states: [],
      edges: [],
      notes: [],
      issues: [],
      signals: [],
      network: [],
      console: [],
      perf: [],
      findings: [],
      suggestions: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, llmCalls: 0 },
      runs: [],
      thread: [],
      learnings: [],
      rounds: 0,
    };
  }

  async start(body: StartBody): Promise<Session> {
    this.assertCanRun();
    const { input, productKey } = await this.buildInput(body || {});
    const session = this.newSession(input, productKey, 'explore');
    const runtime = new ExperienceRuntime(session);
    registerRuntime(runtime);
    runtime.persist();
    this.launch(runtime);
    return lightSession(session);
  }

  /** 回归验证：重放长期认知里已知问题的复现路径。可以换一个同路径的地址（比如带上修复后的参数）。 */
  async regress(body: { productKey?: string; sessionId?: string; url?: string }): Promise<Session> {
    if (this.running.size >= 1) throw new LensError(L('已经有一次体验在进行中。', 'Another session is already running.'), 409);
    const base = body.sessionId ? this.getSession(body.sessionId) : undefined;
    const productKey = base?.productKey ?? String(body.productKey || '');
    let memory: ProductMemory | null = null;
    try {
      memory = memoryStore.load(productKey);
    } catch {
      memory = null;
    }
    if (!memory || memory.findings.length === 0) throw new LensError(L('这个产品还没有历史发现，无法做回归验证。', 'No historical findings for this product yet.'), 404);
    const built = await this.buildInput({
      url: clean(body.url, 2000) ?? base?.input.url ?? memory.url,
      projectName: memory.name,
      scope: base?.input.scope ?? 'observe',
      device: base?.input.device ?? 'mobile',
    });
    if (built.productKey !== productKey) {
      throw new LensError(L('回归验证的地址必须和原来是同一个页面（主机和路径相同，查询参数可以不同）。', 'The regression URL must be the same page (same host and path; the query may differ).'));
    }
    built.input.hasCredentials = secretStore.keys(productKey).length > 0;
    built.input.sourcePath = base?.input.sourcePath;
    const session = this.newSession(built.input, productKey, 'regression');
    session.name = memory.name;
    const runtime = new ExperienceRuntime(session);
    registerRuntime(runtime);
    runtime.persist();
    this.launch(runtime);
    return lightSession(session);
  }

  /** 在已有会话上继续探索：追加用户指定的任务和预算，发现与建议会合并进原来的报告。 */
  async continueSession(body: { id?: string; focus?: string; extraSteps?: number }): Promise<Session> {
    this.assertCanRun();
    const id = String(body.id || '');
    if (this.busy.has(id)) throw new LensError(L('这次体验正在处理其他操作，请稍后再试', 'This session is busy; try again shortly'), 409);
    const runtime = this.runtimeOf(id);
    const { session } = runtime;
    if (session.mode !== 'explore') throw new LensError(L('回归验证不能继续探索，请回到原来的体验上操作', 'A regression session cannot be continued'));
    const config = settings();
    const extra = Math.max(4, Math.min(Math.floor(Number(body.extraSteps) || 16), 60));
    session.input.budget.maxSteps = Math.min(session.steps.length + extra, config.limits.maxSteps + session.steps.length);
    session.input.budget.maxTokens = session.usage.totalTokens + config.budget.maxTokens;
    session.rounds = (session.rounds ?? 0) + 1;
    session.stoppedBy = undefined;
    session.error = undefined;
    runtime.stoppedBy = undefined;
    runtime.stop = new AbortController();
    runtime.kill = new AbortController();
    runtime.startedAt = Date.now();
    runtime.dynamicTasksAdded = 0;
    runtime.replaysUsed = 0;
    // 上次没做完的任务重新排队
    for (const task of session.tasks) if (task.status === 'skipped' || task.status === 'running') task.status = 'pending';
    const focus = clean(body.focus, 300);
    if (focus) {
      runtime.addTask({
        title: focus.slice(0, 80),
        intent: L(`用户要求继续探索：${focus}`, `The user asked to explore further: ${focus}`),
        perspective: 'user',
        priority: 1,
        origin: 'user',
      });
    }
    for (const phase of session.phases) {
      phase.status = 'pending';
      phase.note = undefined;
    }
    this.launch(runtime);
    return lightSession(session);
  }

  private launch(runtime: ExperienceRuntime): void {
    const { session } = runtime;
    session.status = 'running';
    this.touchRecent(session.id);
    runtime.log({ type: 'system', phase: 'system', text: L(`开始体验 ${session.input.url}（${session.mode === 'regression' ? '回归验证' : '自主体验'}，操作范围 ${session.input.scope}，模型 ${session.model}）`, `Starting ${session.input.url} (${session.mode}, scope ${session.input.scope}, model ${session.model})`) });
    session.handoff = undefined;
    if (session.mode === 'explore' && browserStateStore.has(session.input.url)) {
      runtime.log({ type: 'system', phase: 'system', text: L('已带上这个站点上次人工登录后保存的登录态', 'Using the login state saved for this site after an earlier takeover') });
    }
    runtime.touch();
    const job = this.pipeline
      .run(runtime)
      .then(() => {
        session.status = 'completed';
        runtime.log({ type: 'system', phase: 'system', text: L('体验完成，报告已生成', 'Session complete; the report is ready') });
      })
      .catch((error: unknown) => {
        if (error instanceof SessionKilled || runtime.kill.signal.aborted) {
          session.status = 'stopped';
          session.error = L('已手动停止。已采集的旅程和证据仍可查看。', 'Stopped manually. Collected evidence is still available.');
          runtime.log({ type: 'system', phase: 'system', level: 'warn', text: session.error });
        } else {
          session.status = 'failed';
          session.error = this.describe(error);
          runtime.log({ type: 'error', phase: 'system', level: 'error', text: L(`体验失败：${session.error}`, `Session failed: ${session.error}`) });
        }
        for (const phase of session.phases) if (phase.status === 'running') phase.status = 'failed';
      })
      .finally(async () => {
        await runtime.closeBrowser().catch(() => undefined);
        this.running.delete(session.id);
        runtime.currentAgent = undefined;
        runtime.finished();
      });
    this.running.set(session.id, job);
  }

  /* ───────────── 人工接管 ───────────── */

  private liveRuntime(id: string): ExperienceRuntime {
    const runtime = findRuntime(id);
    if (!runtime || !this.running.has(id)) throw new LensError(L('这次体验没有在运行', 'This session is not running'), 409);
    return runtime;
  }

  /** 使用者主动接管页面。只在浏览器体验阶段可用。 */
  takeover(id: string): Session {
    const runtime = this.liveRuntime(id);
    if (!runtime.session.handoff) {
      const browsing = runtime.session.mode === 'explore' && runtime.session.phases.some((phase) => (phase.key === 'understand' || phase.key === 'plan' || phase.key === 'explore') && phase.status === 'running');
      if (!browsing || !runtime.browser || runtime.browser.isClosed) throw new LensError(L('现在没有可以接管的页面：只有在浏览器体验阶段才能接管', 'There is no page to take over: takeover is available while the agent is browsing'), 409);
      void runtime.beginHandoff('user', L('使用者主动接管', 'Taken over by the user'));
    }
    return lightSession(runtime.session);
  }

  async resume(id: string): Promise<Session> {
    const runtime = this.liveRuntime(id);
    await runtime.endHandoff('resumed');
    return lightSession(runtime.session);
  }

  async humanInput(id: string, inputs: unknown): Promise<{ ok: true }> {
    const runtime = this.liveRuntime(id);
    if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > 200) throw new LensError('invalid inputs');
    const cleaned: HumanInput[] = [];
    for (const raw of inputs as Array<Record<string, unknown>>) {
      const type = String(raw?.type);
      if (type === 'down' || type === 'move' || type === 'up') cleaned.push({ type, x: Number(raw.x), y: Number(raw.y) });
      else if (type === 'wheel') cleaned.push({ type, x: Number(raw.x), y: Number(raw.y), dy: Number(raw.dy) });
      else if (type === 'text' && typeof raw.text === 'string') cleaned.push({ type, text: raw.text.slice(0, 500) });
      else if (type === 'key' && typeof raw.key === 'string') cleaned.push({ type, key: raw.key.slice(0, 20) });
    }
    try {
      await runtime.humanInput(cleaned);
    } catch (error) {
      throw new LensError(error instanceof Error ? error.message.split('\n')[0]! : String(error), 409);
    }
    return { ok: true };
  }

  /** 第一次停止：结束探索，用已有证据出报告。再次停止：立即终止。 */
  stop(id: string, force = false): { status: string } {
    const runtime = findRuntime(id);
    if (!runtime || !this.running.has(id)) throw new LensError(L('这次体验没有在运行', 'This session is not running'), 409);
    const exploring = runtime.session.phases.some((phase) => (phase.key === 'understand' || phase.key === 'plan' || phase.key === 'explore') && phase.status === 'running');
    if (force || runtime.stop.signal.aborted || !exploring || runtime.session.steps.length < 2) {
      runtime.kill.abort();
      runtime.log({ type: 'guard', phase: 'system', level: 'warn', text: L('收到终止指令，正在结束', 'Terminating the session') });
      return { status: 'killing' };
    }
    runtime.stop.abort();
    runtime.endEpisode();
    runtime.log({ type: 'guard', phase: 'system', level: 'warn', text: L('收到停止指令：结束探索，用已有的证据生成报告。再点一次立即终止。', 'Stop requested: ending exploration and reporting on the evidence so far. Press again to terminate.') });
    return { status: 'stopping' };
  }

  remove(id: string): void {
    if (this.isActive(id)) throw new LensError(L('这次体验还在运行，先停止它', 'Stop the session before deleting it'), 409);
    this.getSession(id);
    unregisterRuntime(id);
    const index = this.recent.indexOf(id);
    if (index >= 0) this.recent.splice(index, 1);
    sessionStore.remove(id);
  }

  /* ───────────── 报告上的互动 ───────────── */

  private idle(id: string): ExperienceRuntime {
    if (this.running.has(id)) throw new LensError(L('体验还在进行中，结束后再操作', 'The session is still running'), 409);
    if (this.busy.has(id)) throw new LensError(L('上一个操作还在处理，请稍等', 'The previous action is still in progress'), 409);
    const runtime = this.runtimeOf(id);
    this.touchRecent(id);
    return runtime;
  }

  /** 追问：针对一条发现或整份报告。每条发现有自己的对话线程。 */
  async ask(body: { id?: string; findingId?: string; question?: string }): Promise<{ message: FollowupMessage; thread: FollowupMessage[] }> {
    const question = clean(body.question, 1000);
    if (!question) throw new LensError(L('请输入问题', 'Enter a question'));
    if (!this.hasModel()) throw new LensError(L('还没有配置模型', 'No model is configured'), 503);
    const runtime = this.idle(String(body.id || ''));
    const { session } = runtime;
    const finding = body.findingId ? session.findings.find((item) => item.id === body.findingId) : undefined;
    if (body.findingId && !finding) throw new LensError(L('没有这条发现', 'Finding not found'), 404);
    const thread = finding ? finding.thread : (session.thread ??= []);
    const threadId = `${session.id}-${finding?.id ?? 'report'}`;
    if (finding) finding.threadId = threadId;

    this.busy.add(session.id);
    try {
      thread.push({ role: 'user', text: question, at: Date.now() });
      const outcome = await this.run(runtime, 'experience-guide', followupBrief(session, question, finding), { phase: 'followup', timeoutMs: 3 * 60_000, threadId });
      const text = outcome.blocked
        ? L(`这个问题被安全护栏拦截了：${outcome.blocked}`, `The question was blocked by the guardrail: ${outcome.blocked}`)
        : outcome.output.trim() || L('这次没有得到回答，请换个问法再试。', 'No answer this time; try rephrasing.');
      const message: FollowupMessage = { role: 'assistant', text: text.slice(0, 4000), at: Date.now(), runId: outcome.runId };
      thread.push(message);
      if (thread.length > 40) thread.splice(0, thread.length - 40);
      return { message, thread };
    } catch (error) {
      thread.pop();
      throw new LensError(this.describe(error), 502);
    } finally {
      this.busy.delete(session.id);
      runtime.currentAgent = undefined;
      runtime.flush();
    }
  }

  /** 重新验证一条发现：再重放一次复现路径。 */
  async verifyFinding(body: { id?: string; findingId?: string }): Promise<Finding> {
    const runtime = this.idle(String(body.id || ''));
    const { session } = runtime;
    const finding = session.findings.find((item) => item.id === body.findingId);
    if (!finding) throw new LensError(L('没有这条发现', 'Finding not found'), 404);
    const target = finding.reproPath?.at(-1) ?? finding.stepIds[0];
    const lastAttempt = finding.verification.attempts.at(-1);
    if (!target && !lastAttempt) throw new LensError(L('这条发现没有可重放的操作路径', 'This finding has no replayable path'));

    this.busy.add(session.id);
    runtime.currentPhase = 'verify';
    try {
      let attempt: ReplayAttempt;
      if (target && session.steps.some((step) => step.id === target)) {
        attempt = await runtime.replay(target, finding.signatures ?? []);
      } else {
        // 回归会话里的发现没有本次旅程的步骤，用长期认知里保存的操作序列
        const known = memoryStore.load(session.productKey)?.findings.find((item) => item.fingerprint === finding.fingerprint);
        if (!known?.repro) throw new LensError(L('这条发现没有可重放的操作路径', 'This finding has no replayable path'));
        attempt = await runtime.replayActions(
          known.repro.actions.map((action, index) => ({ stepId: `m${index + 1}`, action: index === 0 && action.kind === 'navigate' ? { ...action, value: session.input.url } : action })),
          known.repro.signatures,
          finding.title.slice(0, 30),
        );
      }
      finding.verification = verificationOf([...finding.verification.attempts, attempt].slice(-6));
      // 以最近一次重放为准
      finding.verification.status = attempt.outcome;
      finding.evidence.push({ type: 'replay', id: attempt.id, note: attempt.detail.slice(0, 200) });
      if (attempt.outcome === 'reproduced' && finding.bugClass === 'suspected' && finding.signatures?.length) finding.bugClass = 'confirmed';
      return finding;
    } finally {
      this.busy.delete(session.id);
      runtime.flush();
    }
  }

  private feedbackOf(body: { verdict?: string; note?: string }): HumanFeedback {
    const verdicts = ['agree', 'disagree', 'fixed', 'wontfix', 'note'] as const;
    const verdict = verdicts.find((item) => item === body.verdict);
    if (!verdict) throw new LensError(L('无效的反馈类型', 'Invalid feedback type'));
    const note = clean(body.note, 500);
    if (verdict === 'note' && !note) throw new LensError(L('请写下备注内容', 'Enter a note'));
    return { id: newId('fb'), at: Date.now(), verdict, note };
  }

  /** 人工反馈会改变这条发现的状态，并写入长期认知，影响下一次体验。 */
  findingFeedback(body: { id?: string; findingId?: string; verdict?: string; note?: string }): Finding {
    const runtime = this.idle(String(body.id || ''));
    const { session } = runtime;
    const finding = session.findings.find((item) => item.id === body.findingId);
    if (!finding) throw new LensError(L('没有这条发现', 'Finding not found'), 404);
    const feedback = this.feedbackOf(body);
    finding.feedback.push(feedback);
    if (feedback.verdict === 'fixed') finding.status = 'fixed';
    else if (feedback.verdict === 'disagree' || feedback.verdict === 'wontfix') finding.status = 'dismissed';
    else if (feedback.verdict === 'agree' && finding.status === 'dismissed') finding.status = 'open';
    recordFeedback(session.productKey, { kind: 'finding', fingerprint: finding.fingerprint, title: finding.title }, feedback, session.id);
    runtime.flush();
    return finding;
  }

  suggestionFeedback(body: { id?: string; suggestionId?: string; verdict?: string; note?: string }): Suggestion {
    const runtime = this.idle(String(body.id || ''));
    const { session } = runtime;
    const suggestion = session.suggestions.find((item) => item.id === body.suggestionId);
    if (!suggestion) throw new LensError(L('没有这条建议', 'Suggestion not found'), 404);
    const feedback = this.feedbackOf(body);
    suggestion.feedback.push(feedback);
    recordFeedback(session.productKey, { kind: 'suggestion', sessionId: session.id, id: suggestion.id, title: suggestion.title }, feedback, session.id);
    runtime.flush();
    return suggestion;
  }

  /* ───────────── 长期认知 ───────────── */

  listMemory() {
    return memoryStore.list().map((memory) => ({
      productKey: memory.productKey,
      name: memory.name,
      url: memory.url,
      updatedAt: memory.updatedAt,
      sessions: memory.sessions.length,
      learnings: memory.learnings.length,
      findings: memory.findings.length,
      open: memory.findings.filter((finding) => finding.status === 'open' || finding.status === 'recurring' || finding.status === 'regressed').length,
      replayable: memory.findings.filter((finding) => finding.status !== 'dismissed' && finding.repro?.signatures.length).length,
    }));
  }

  getMemory(productKey: string): ProductMemory {
    let memory: ProductMemory | null = null;
    try {
      memory = memoryStore.load(productKey);
    } catch {
      memory = null;
    }
    if (!memory) throw new LensError(L('没有这个产品的长期认知', 'No memory for this product'), 404);
    return memory;
  }

  removeMemory(productKey: string): void {
    const memory = this.getMemory(productKey);
    memoryStore.remove(productKey);
    secretStore.remove(productKey);
    if (memory.url) browserStateStore.remove(memory.url);
  }

  removeLearning(productKey: string, at: number): ProductMemory {
    const memory = this.getMemory(productKey);
    memory.learnings = memory.learnings.filter((item) => item.at !== at);
    memoryStore.save(memory);
    return memory;
  }
}
