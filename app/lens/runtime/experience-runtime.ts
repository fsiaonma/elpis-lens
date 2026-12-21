import { ActionRequest, ActionResult, BrowserSession } from '../browser/session';
import type {
  ActivityEvent,
  ExperienceNote,
  ExperienceTask,
  Finding,
  Handoff,
  HumanInput,
  IssueCandidate,
  JourneyStep,
  Perception,
  PhaseKey,
  RecordedAction,
  ReplayAttempt,
  Session,
  Signal,
  Suggestion,
} from '../contracts/types';
import { L, settings } from '../settings';
import { browserStateStore, fingerprintOf, secretStore, sessionStore } from '../store/stores';
import { describeAction, formatOutcome, formatPerception, signalLabel } from './format';

/**
 * 一次体验会话在内存里的运行时。
 *
 * Agent 通过 Tool 和 Skill 调到这里。这里是确定性的一侧：
 * 预算、循环防护、状态去重、证据记录、操作重放都在这里做，
 * 模型只负责决定下一步做什么、怎么评价看到的东西。
 */

export type RuntimeEvent =
  | { type: 'activity'; data: ActivityEvent }
  | { type: 'frame'; data: { image: string; w: number; h: number; source: 'live' | 'replay' } }
  | { type: 'sync'; data: Session }
  | { type: 'done'; data: { status: Session['status'] } };

export type RuntimeListener = (event: RuntimeEvent) => void;

export type HandoffResult = 'resumed' | 'timeout' | 'stopped';

const WALL_TITLE = /验证码中间页|安全验证|人机验证|滑块验证|captcha|just a moment|security check|verify (you are|you're) (a )?human/i;
const WALL_TEXT = /请完成(下列|以下|下方|安全)?验证|完成验证后继续|拖动(下方|左侧)?滑块|向右(拖动|滑动)(滑块|完成)|按住(左边|下方)?(按钮|滑块)|verify (you are|you're) (a )?human|i'?m not a robot/i;

/**
 * 页面是不是被验证码或人机验证挡住了。只认明确的验证页文案，
 * 普通页面里出现「验证码」输入框不算。需不需要登录由智能体判断。
 */
export function verificationWall(perception: Perception): string | null {
  if (WALL_TITLE.test(perception.title)) return perception.title.slice(0, 40);
  const text = [...perception.dialogs, perception.visibleText.slice(0, 1200)].join('\n');
  const hit = WALL_TEXT.exec(text);
  return hit ? hit[0].slice(0, 40) : null;
}

export class BudgetExhausted extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BudgetExhausted';
  }
}

function maxSuffix(ids: string[], prefix: string): number {
  let max = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const value = Number(id.slice(prefix.length));
    if (Number.isFinite(value) && value > max) max = value;
  }
  return max;
}

export class ExperienceRuntime {
  browser?: BrowserSession;
  lastFrame?: { image: string; w: number; h: number; source: 'live' | 'replay'; at: number };
  /** 用户点了停止：结束探索，用已有的证据继续出报告 */
  stop = new AbortController();
  /** 用户再次点停止：立即终止整个会话 */
  kill = new AbortController();
  currentTaskId?: string;
  currentPhase: PhaseKey | 'followup' | 'system' = 'system';
  currentAgent?: string;
  /** 当前这一轮 Agent 运行的状态 */
  episode: { finished: boolean; loopHits: number; finish?: () => void; outcome?: { status: 'done' | 'partial' | 'blocked'; summary: string } } = {
    finished: false,
    loopHits: 0,
  };
  replaysUsed = 0;
  stoppedBy?: string;
  /** 当前任务最多可用的操作步数：防止一项任务耗尽全部预算 */
  taskStepCap = Infinity;
  private taskCapHits = 0;
  /** 各信号签名的重放结果，Bug 判定以它为准 */
  readonly verifications = new Map<string, ReplayAttempt>();
  /** 分析阶段写下的总体结论，报告组装时使用 */
  verdict?: {
    headline: string;
    overall: string;
    how: string;
    why: string;
    perspectives: Array<{ perspective: 'user' | 'product' | 'engineering'; level: 'smooth' | 'rough' | 'blocked' | 'unknown'; summary: string }>;
  };
  /** 本次沉淀的认知，会话结束时并入长期认知 */
  readonly learnings: Array<{ kind: 'product' | 'navigation' | 'pitfall' | 'feedback'; text: string }> = [];
  /** 追问的回答（由 answer 之外的流程读取） */
  dynamicTasksAdded = 0;

  private digests: Record<string, string>;
  private listeners = new Set<RuntimeListener>();
  /** 预算计时的起点；续跑时重置 */
  startedAt = Date.now();
  private repeats = new Map<string, number>();
  private stateVisits = new Map<string, number>();
  private lastPerception?: Perception;
  private syncTimer?: NodeJS.Timeout;
  private saveTimer?: NodeJS.Timeout;
  private counters: Record<string, number>;

  constructor(readonly session: Session) {
    this.digests = sessionStore.loadDigests(session.id);
    this.counters = {
      st: maxSuffix(session.steps.map((step) => step.id), 'st'),
      sg: maxSuffix(session.signals.map((signal) => signal.id), 'sg'),
      nt: maxSuffix(session.notes.map((note) => note.id), 'nt'),
      is: maxSuffix(session.issues.map((issue) => issue.id), 'is'),
      f: maxSuffix(session.findings.map((finding) => finding.id), 'f'),
      s: maxSuffix(session.suggestions.map((suggestion) => suggestion.id), 's'),
      t: maxSuffix(session.tasks.map((task) => task.id), 't'),
      ev: 0,
      rp: maxSuffix(
        session.findings.flatMap((finding) => finding.verification.attempts.map((attempt) => attempt.id)),
        'rp',
      ),
      net: 0,
      con: 0,
    };
    for (const state of session.states) this.stateVisits.set(state.id, state.visits);
  }

  nextId(prefix: string): string {
    this.counters[prefix] = (this.counters[prefix] ?? 0) + 1;
    return `${prefix}${this.counters[prefix]}`;
  }

  /* ───────────── 事件 ───────────── */

  subscribe(listener: RuntimeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: RuntimeEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        /* 一个观察者出错不影响其他观察者 */
      }
    }
  }

  /** 会话数据变了：稍后把最新内容推给观察者并落盘。 */
  touch(): void {
    if (!this.syncTimer) {
      this.syncTimer = setTimeout(() => {
        this.syncTimer = undefined;
        this.emit({ type: 'sync', data: lightSession(this.session) });
      }, 250);
    }
    if (!this.saveTimer) {
      this.saveTimer = setTimeout(() => {
        this.saveTimer = undefined;
        this.persist();
      }, 1500);
    }
  }

  persist(): void {
    sessionStore.save(this.session);
    sessionStore.saveDigests(this.session.id, this.digests);
  }

  flush(): void {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.syncTimer = undefined;
    this.saveTimer = undefined;
    this.persist();
    this.emit({ type: 'sync', data: lightSession(this.session) });
  }

  finished(): void {
    this.flush();
    this.emit({ type: 'done', data: { status: this.session.status } });
  }

  log(event: Omit<ActivityEvent, 'id' | 'at' | 'phase'> & { phase?: ActivityEvent['phase'] }): ActivityEvent {
    const full: ActivityEvent = {
      id: this.nextId('ev') + `_${Date.now().toString(36)}`,
      at: Date.now(),
      phase: event.phase ?? this.currentPhase,
      agent: event.agent ?? this.currentAgent,
      type: event.type,
      text: event.text.slice(0, 600),
      stepId: event.stepId,
      refId: event.refId,
      level: event.level,
    };
    sessionStore.appendEvent(this.session.id, full);
    this.emit({ type: 'activity', data: full });
    return full;
  }

  /* ───────────── 预算 ───────────── */

  /** 已用时间。人工接管期间不计时。 */
  usedMinutes(): number {
    return (Date.now() - this.startedAt - this.pausedMs()) / 60000;
  }

  /** 预算用完时返回原因，否则返回 null。 */
  budgetExhausted(): string | null {
    const { budget } = this.session.input;
    if (this.stop.signal.aborted || this.kill.signal.aborted) return L('用户手动停止了探索', 'exploration stopped by the user');
    if (this.session.steps.length >= budget.maxSteps) return L(`操作步数达到上限 ${budget.maxSteps}`, `step limit ${budget.maxSteps} reached`);
    if (this.usedMinutes() >= budget.maxMinutes) return L(`运行时长达到上限 ${budget.maxMinutes} 分钟`, `time limit ${budget.maxMinutes} min reached`);
    if (this.session.usage.totalTokens >= budget.maxTokens) return L(`模型用量达到上限 ${budget.maxTokens} tokens`, `token limit ${budget.maxTokens} reached`);
    return null;
  }

  budgetLine(): string {
    const { budget } = this.session.input;
    const stepsLeft = Math.max(0, budget.maxSteps - this.session.steps.length);
    const minutesLeft = Math.max(0, budget.maxMinutes - this.usedMinutes());
    const task = this.currentTaskId ? this.session.tasks.find((item) => item.id === this.currentTaskId) : undefined;
    if (task && Number.isFinite(this.taskStepCap)) {
      const taskLeft = Math.max(0, Math.min(stepsLeft, this.taskStepCap - task.stepIds.length));
      return L(
        `剩余预算：本任务还可以操作 ${taskLeft} 步（全部任务共剩 ${stepsLeft} 步），约 ${minutesLeft.toFixed(1)} 分钟`,
        `Budget left: ${taskLeft} actions for this task (${stepsLeft} overall), about ${minutesLeft.toFixed(1)} min`,
      );
    }
    return L(
      `剩余预算：${stepsLeft} 步操作，约 ${minutesLeft.toFixed(1)} 分钟`,
      `Budget left: ${stepsLeft} actions, about ${minutesLeft.toFixed(1)} min`,
    );
  }

  addUsage(usage: { inputTokens: number; outputTokens: number; totalTokens: number } | undefined): void {
    if (!usage) return;
    const total = this.session.usage;
    total.inputTokens += usage.inputTokens;
    total.outputTokens += usage.outputTokens;
    total.totalTokens += usage.totalTokens;
    total.llmCalls += 1;
    this.touch();
  }

  /* ───────────── 人工接管 ───────────── */

  private handoffWait?: { promise: Promise<HandoffResult>; finish: (result: HandoffResult) => void; timer?: NodeJS.Timeout; inputs: number };
  private pausedTotalMs = 0;
  private handoffRequests = 0;
  /** 上一次请求接管时没有人来：之后不再请求，免得无人值守的体验反复空等 */
  private handoffUnattended = false;

  /** 接管累计占用的时间，预算和单轮超时都要扣掉它。 */
  pausedMs(): number {
    return this.pausedTotalMs + (this.session.handoff ? Date.now() - this.session.handoff.since : 0);
  }

  /** 智能体或程序还能不能请求接管。使用者主动接管不受这个限制。 */
  private canAskHuman(): boolean {
    return this.session.mode === 'explore' && !this.handoffUnattended && this.handoffRequests < settings().handoff.maxRequests;
  }

  /**
   * 开始人工接管：智能体停在下一次浏览器操作之前，页面交给使用者。
   * 返回的 Promise 在使用者点「继续」、超时或会话被停止时结束。
   */
  beginHandoff(by: Handoff['by'], reason: string): Promise<HandoffResult> {
    if (this.handoffWait) return this.handoffWait.promise;
    const config = settings().handoff;
    const since = Date.now();
    const limit = since + config.maxMinutes * 60000;
    if (by !== 'user') this.handoffRequests += 1;
    this.session.handoff = { by, reason: reason.slice(0, 200), since, deadline: since + (by === 'user' ? config.maxMinutes : config.waitMinutes) * 60000 };
    if (this.browser) this.browser.humanControl = true;

    let settle!: (result: HandoffResult) => void;
    const promise = new Promise<HandoffResult>((resolve) => (settle = resolve));
    const onAbort = () => wait.finish('stopped');
    const wait: NonNullable<ExperienceRuntime['handoffWait']> = {
      promise,
      inputs: 0,
      finish: (result) => {
        if (this.handoffWait !== wait) return;
        if (wait.timer) clearTimeout(wait.timer);
        this.stop.signal.removeEventListener('abort', onAbort);
        this.kill.signal.removeEventListener('abort', onAbort);
        this.handoffWait = undefined;
        this.pausedTotalMs += Date.now() - since;
        this.session.handoff = undefined;
        if (this.browser) this.browser.humanControl = false;
        if (result === 'timeout' && wait.inputs === 0 && by !== 'user') {
          this.handoffUnattended = true;
          const note = L(`页面需要人工操作（${reason.slice(0, 80)}），但没有人接管，这之后的内容没有体验到。`, `The page needed a person (${reason.slice(0, 80)}), but nobody took over; what lies behind it was not experienced.`);
          if (!this.session.boundaries.includes(note)) this.session.boundaries.push(note);
        }
        this.log({
          type: 'system',
          level: result === 'resumed' ? 'info' : 'warn',
          text:
            result === 'resumed'
              ? L('人工操作完成，智能体继续体验', 'The person is done; the agent continues')
              : result === 'timeout'
                ? L('等待人工操作超时，智能体继续体验', 'Timed out waiting for a person; the agent continues')
                : L('人工接管随会话停止而结束', 'The takeover ended with the session'),
        });
        this.flush();
        settle(result);
      },
    };
    const arm = () => {
      if (wait.timer) clearTimeout(wait.timer);
      wait.timer = setTimeout(() => void this.endHandoff('timeout'), Math.max(0, (this.session.handoff?.deadline ?? since) - Date.now()));
    };
    this.handoffWait = wait;
    arm();
    this.stop.signal.addEventListener('abort', onAbort, { once: true });
    this.kill.signal.addEventListener('abort', onAbort, { once: true });
    // 有人在操作就顺延等待时间，但不超过单次接管的上限
    this.extendHandoff = () => {
      const handoff = this.session.handoff;
      if (!handoff || this.handoffWait !== wait) return;
      const next = Math.min(limit, Date.now() + config.waitMinutes * 60000);
      if (next - handoff.deadline < 20000) return;
      handoff.deadline = next;
      arm();
      this.touch();
    };
    this.log({
      type: 'guard',
      level: 'warn',
      text:
        by === 'user'
          ? L('使用者接管了页面，智能体已暂停', 'A person took over the page; the agent is paused')
          : L(`需要人工操作：${reason.slice(0, 160)}。请在实时画面里直接操作页面，完成后点「继续」。`, `A person is needed: ${reason.slice(0, 160)}. Operate the page in the live view, then press Continue.`),
    });
    this.flush();
    return promise;
  }

  private extendHandoff: () => void = () => undefined;

  /** 结束接管。有过人工操作时，把登录态存下来，这个站点之后的体验和重放直接带上。 */
  async endHandoff(result: HandoffResult): Promise<void> {
    const wait = this.handoffWait;
    if (!wait) return;
    if (wait.inputs > 0 && result !== 'stopped' && this.browser && !this.browser.isClosed) {
      const saved = await this.browser.saveState(browserStateStore.file(this.session.input.url));
      if (saved) this.log({ type: 'system', text: L('已保存这个站点的登录态，之后的体验和重放会直接带上', 'Saved the login state for this site; later sessions and replays start with it') });
    }
    wait.finish(result);
  }

  /** 使用者在接管期间的输入。不记录内容。 */
  async humanInput(inputs: HumanInput[]): Promise<void> {
    const wait = this.handoffWait;
    if (!wait || !this.browser || this.browser.isClosed) throw new Error(L('现在不在人工接管中', 'No takeover is in progress'));
    wait.inputs += inputs.length;
    this.extendHandoff();
    for (const input of inputs.slice(0, 200)) await this.browser.human(input);
  }

  /** 智能体的每次浏览器操作之前：接管还没结束就等着。 */
  private async gate(): Promise<void> {
    if (this.handoffWait) await this.handoffWait.promise;
  }

  /** 接管结束后，告诉智能体发生了什么、页面现在是什么样。 */
  private async afterHandoff(result: HandoffResult): Promise<string> {
    this.assertActive();
    const browser = await this.ensureBrowser();
    const perception = await browser.observe();
    this.lastPerception = perception;
    this.noteInjection(perception);
    this.repeats.clear();
    const head =
      result === 'resumed'
        ? L(
            '使用者已经亲自在页面上完成了操作（例如登录或通过验证）。不要询问、猜测或记录他输入了什么。请从下面的页面继续你的任务。',
            'A person has operated the page directly (for example signed in or passed a verification). Do not ask about, guess or record what they entered. Continue your task from the page below.',
          )
        : L(
            '没有人来操作。把这里当作走不下去的地方：用 note_experience 记一条观察说明这之后没有体验到，然后去体验不需要它的部分，或调用 complete_task（blocked）。不要再请求人工操作。',
            'Nobody took over. Treat this as a dead end: record with note_experience that what lies behind it was not experienced, then continue with parts that do not need it, or call complete_task (blocked). Do not ask for a person again.',
          );
    return [head, '', `${L('当前页面', 'Current page')}:`, formatPerception(perception, { full: true, visits: this.stateVisits.get(perception.stateId) ?? 1 }), '', this.budgetLine()].join('\n');
  }

  /** 智能体请求人工操作（登录、验证码等它自己过不去的地方）。不消耗操作步数。 */
  async askHuman(reason: string): Promise<string> {
    this.assertActive();
    await this.gate();
    if (!this.canAskHuman()) {
      return L(
        '现在不能请求人工操作（没有人在看，或请求次数已用完）。把这里当作走不下去的地方：记一条观察，然后继续别的，或调用 complete_task（blocked）。',
        'A person cannot be asked now (nobody is watching, or the requests are used up). Treat this as a dead end: record a note, then continue elsewhere or call complete_task (blocked).',
      );
    }
    await this.ensureBrowser();
    return this.afterHandoff(await this.beginHandoff('agent', reason));
  }

  /* ───────────── 浏览器 ───────────── */

  private browserOptions(source: 'live' | 'replay') {
    const config = settings();
    const { input } = this.session;
    return {
      device: input.device,
      headless: config.browser.headless,
      scope: input.scope,
      origin: input.url,
      guard: { allowPrivate: config.security.allowPrivate, allowedHosts: config.security.allowedHosts },
      shotsDir: sessionStore.shotsDir(this.session.id),
      secrets: input.hasCredentials ? secretStore.load(this.session.productKey) : undefined,
      storageStatePath: browserStateStore.file(input.url),
      allowOffsite: config.security.allowOffsite,
      actionTimeoutMs: config.browser.actionTimeoutMs,
      navigationTimeoutMs: config.browser.navigationTimeoutMs,
      slowRequestMs: config.browser.slowRequestMs,
      onFrame: (image: string, meta: { w: number; h: number }) => {
        this.lastFrame = { image, w: meta.w, h: meta.h, source, at: Date.now() };
        this.emit({ type: 'frame', data: { image, w: meta.w, h: meta.h, source } });
      },
    };
  }

  async ensureBrowser(): Promise<BrowserSession> {
    if (this.browser && !this.browser.isClosed) return this.browser;
    const browser = new BrowserSession(this.browserOptions('live'));
    await browser.start();
    browser.humanControl = Boolean(this.session.handoff);
    this.browser = browser;
    return browser;
  }

  async closeBrowser(): Promise<void> {
    await this.browser?.close();
    this.browser = undefined;
  }

  /** 观察当前页面，不产生旅程步骤。 */
  async observe(): Promise<string> {
    this.assertActive();
    await this.gate();
    this.assertActive();
    const browser = await this.ensureBrowser();
    const perception = await browser.observe();
    this.lastPerception = perception;
    this.noteInjection(perception);
    return formatPerception(perception, { full: true, visits: this.stateVisits.get(perception.stateId) ?? 1 });
  }

  private assertActive(): void {
    if (this.stop.signal.aborted || this.kill.signal.aborted) throw new BudgetExhausted(L('任务已被用户停止', 'The task was stopped by the user'));
  }

  private injectionLogged = new Set<string>();

  private noteInjection(perception: Perception): void {
    for (const hit of perception.injectionHits) {
      if (this.injectionLogged.has(hit)) continue;
      this.injectionLogged.add(hit);
      this.log({
        type: 'guard',
        level: 'warn',
        text: L(`页面里有疑似针对 AI 的指令文本，已移除，不会影响判断：「${hit.slice(0, 80)}」`, `Removed text that looks like an instruction aimed at an AI: "${hit.slice(0, 80)}"`),
      });
      const note = L(
        `页面文本里有疑似针对 AI 的指令（「${hit.slice(0, 60)}」），程序已移除，未影响体验过程。`,
        `The page contains text that looks like an instruction aimed at an AI ("${hit.slice(0, 60)}"). The program removed it; it did not affect the session.`,
      );
      if (!this.session.boundaries.includes(note)) this.session.boundaries.push(note);
    }
  }

  /**
   * 执行一个浏览器操作并记入旅程。返回给模型看的结果文本。
   * 预算用完、重复无效操作时抛错，错误信息会回填给模型。
   */
  async perform(request: ActionRequest, reason?: string): Promise<string> {
    this.assertActive();
    await this.gate();
    this.assertActive();
    const exhausted = this.budgetExhausted();
    if (exhausted) {
      this.stoppedBy = exhausted;
      this.endEpisode();
      throw new BudgetExhausted(
        L(`预算已用完（${exhausted}），不能再操作浏览器。请立刻调用 complete_task 总结这项任务。`, `Budget exhausted (${exhausted}). No more browser actions. Call complete_task now.`),
      );
    }
    const task = this.currentTaskId ? this.session.tasks.find((item) => item.id === this.currentTaskId) : undefined;
    if (task && task.stepIds.length >= this.taskStepCap) {
      this.taskCapHits += 1;
      // 提醒一次之后还继续操作，就由程序结束这一轮
      if (this.taskCapHits >= 2) this.endEpisode();
      throw new Error(
        L(
          `这项任务已经用了 ${task.stepIds.length} 步，达到分配给它的步数上限，其余步数要留给其他任务。请立刻调用 complete_task，根据已经看到的内容总结。`,
          `This task has used ${task.stepIds.length} actions, its share of the budget; the rest is reserved for other tasks. Call complete_task now and summarise what you have seen.`,
        ),
      );
    }
    const browser = await this.ensureBrowser();

    // 滚不动的滚动直接拒绝，不浪费步数
    if (request.kind === 'scroll' && this.lastPerception) {
      const { scroll } = this.lastPerception;
      const direction = request.direction ?? 'down';
      if (((direction === 'down' || direction === 'bottom') && scroll.atBottom) || ((direction === 'up' || direction === 'top') && scroll.atTop)) {
        throw new Error(L('已经滚到头了，这个方向没有更多内容。', 'Already at the end in that direction.'));
      }
    }

    // 循环防护：同一个状态下同一个操作已经试过且没有效果
    const element = request.ref ? browser.describeRef(request.ref) : undefined;
    const loopKey = [this.lastPerception?.stateId ?? '', request.kind, element?.name ?? request.url ?? request.direction ?? '', request.text ?? request.secretKey ?? ''].join('|');
    const maxRepeat = settings().explore.maxRepeat;
    if ((this.repeats.get(loopKey) ?? 0) >= maxRepeat) {
      this.episode.loopHits += 1;
      this.log({
        type: 'guard',
        level: 'warn',
        text: L(`循环防护：在同一页面状态下重复了没有效果的操作，已拒绝（${element?.name ?? request.kind}）`, `Loop guard: refused a repeated action that had no effect (${element?.name ?? request.kind})`),
      });
      if (this.episode.loopHits >= 3) this.endEpisode();
      throw new Error(
        L(
          `这个操作在当前页面状态下已经试过 ${maxRepeat} 次，页面都没有变化。不要再重复，换一个目标或调用 complete_task。`,
          `This action was already tried ${maxRepeat} times in this page state with no effect. Do not repeat it; pick another target or call complete_task.`,
        ),
      );
    }

    const stepId = this.nextId('st');
    const intent = describeAction({
      kind: request.kind,
      target: element ? { name: element.name } : undefined,
      value:
        request.kind === 'navigate'
          ? request.url
          : request.kind === 'scroll'
            ? request.direction ?? 'down'
            : request.kind === 'wait'
              ? String(request.ms ?? 1000)
              : request.secretKey
                ? `{{secret:${request.secretKey}}}`
                : request.text,
    });
    this.log({ type: 'action', text: reason ? `${intent} — ${reason}` : intent, stepId });

    const result = await browser.act(request, stepId);
    const step = this.recordStep(stepId, result, reason);
    const signals = step.signalIds.map((id) => this.session.signals.find((signal) => signal.id === id)!).filter(Boolean);

    if (!step.outcome.blocked && !step.outcome.error && !step.outcome.stateChanged && !step.outcome.urlChanged && request.kind !== 'scroll') {
      this.repeats.set(loopKey, (this.repeats.get(loopKey) ?? 0) + 1);
    }

    // 操作之后停在验证页上：智能体过不去，交给人
    const wall = verificationWall(result.perception);
    if (wall && this.canAskHuman()) {
      const handed = await this.afterHandoff(await this.beginHandoff('program', L(`页面出现了验证（${wall}）`, `the page shows a verification (${wall})`)));
      return [`${L('步骤', 'Step')} ${step.id}: ${describeAction(step.action)}`, L(`页面出现了验证（${wall}），程序已请人工处理。`, `The page showed a verification (${wall}); the program asked a person to handle it.`), '', handed].join('\n');
    }

    const visits = this.stateVisits.get(result.perception.stateId) ?? 1;
    return [
      `${L('步骤', 'Step')} ${step.id}: ${describeAction(step.action)}`,
      formatOutcome(step, signals),
      '',
      `${L('操作后的页面', 'Page after the action')}:`,
      formatPerception(result.perception, { full: step.outcome.stateChanged || step.outcome.urlChanged, visits }),
      '',
      this.budgetLine(),
    ].join('\n');
  }

  private recordStep(stepId: string, result: ActionResult, reason?: string): JourneyStep {
    const { session } = this;
    const { perception } = result;
    this.lastPerception = perception;
    this.noteInjection(perception);

    // 状态图
    const visits = (this.stateVisits.get(perception.stateId) ?? 0) + (result.outcome.stateChanged || !session.states.length ? 1 : 0);
    this.stateVisits.set(perception.stateId, Math.max(visits, 1));
    let state = session.states.find((item) => item.id === perception.stateId);
    if (!state) {
      const dialog = perception.dialogs[0];
      const label = (dialog ? L('弹窗：', 'Dialog: ') + dialog : perception.headings[0] || perception.title || perception.url).slice(0, 28);
      state = {
        id: perception.stateId,
        url: perception.url,
        title: perception.title,
        label,
        firstStepId: stepId,
        visits: 1,
        shot: result.shot,
        headings: perception.headings.slice(0, 6),
        elementCount: perception.elements.length,
      };
      session.states.push(state);
    } else {
      state.visits = Math.max(visits, 1);
    }
    const fromState = session.steps.length ? result.before.stateId : 'start';
    if (fromState !== perception.stateId && !session.edges.some((edge) => edge.from === fromState && edge.to === perception.stateId)) {
      session.edges.push({ from: fromState, to: perception.stateId, stepId, label: describeAction(result.action).slice(0, 24) });
    }

    // 信号：同一步内按签名去重
    const signalIds: string[] = [];
    const seen = new Set<string>();
    for (const raw of result.signals) {
      if (seen.has(raw.signature)) continue;
      seen.add(raw.signature);
      const signal: Signal = { id: this.nextId('sg'), stepId, ...raw };
      session.signals.push(signal);
      signalIds.push(signal.id);
    }

    const networkIds = result.network.map((record) => {
      const id = this.nextId('net');
      session.network.push({ ...record, id });
      // 信号里引用的是浏览器层的编号，换成会话内的编号
      for (const signalId of signalIds) {
        const signal = session.signals.find((item) => item.id === signalId);
        if (signal?.detail?.networkId === record.id) signal.detail.networkId = id;
      }
      return id;
    });
    const consoleIds = result.console.map((record) => {
      const id = this.nextId('con');
      session.console.push({ ...record, id });
      return id;
    });
    if (result.perf) session.perf.push(result.perf);

    const step: JourneyStep = {
      id: stepId,
      index: session.steps.length + 1,
      taskId: this.currentTaskId,
      at: Date.now(),
      action: result.action,
      reason: reason?.slice(0, 300),
      fromState,
      toState: perception.stateId,
      url: perception.url,
      title: perception.title,
      outcome: result.outcome,
      shot: result.shot,
      shotBefore: result.shotBefore,
      viewport: result.viewport,
      signalIds,
      networkIds,
      consoleIds,
      noteIds: [],
      perf: result.perf,
      durationMs: result.durationMs,
    };
    session.steps.push(step);
    const task = session.tasks.find((item) => item.id === this.currentTaskId);
    if (task) task.stepIds.push(stepId);
    this.digests[stepId] = formatPerception(perception, { full: true, visits: state.visits, maxElements: 50 });

    const summary = step.outcome.blocked
      ? L(`已拦截：${step.outcome.blocked}`, `Blocked: ${step.outcome.blocked}`)
      : step.outcome.error
        ? L(`失败：${step.outcome.error}`, `Failed: ${step.outcome.error}`)
        : step.outcome.stateChanged
          ? L(`页面进入「${state.label}」`, `Page is now "${state.label}"`)
          : L('页面状态没有变化', 'Page state unchanged');
    this.log({ type: step.outcome.blocked ? 'guard' : 'result', text: summary, stepId, level: step.outcome.blocked || step.outcome.error ? 'warn' : 'info' });
    for (const id of signalIds) {
      const signal = session.signals.find((item) => item.id === id)!;
      if (signal.kind === 'blocked_action') continue;
      this.log({ type: 'system', level: 'warn', text: `${signalLabel(signal.kind)}：${signal.message}`, stepId, refId: signal.id });
    }
    this.touch();
    return step;
  }

  replayBudgetLeft(): number {
    return settings().verify.maxReplays - this.replaysUsed;
  }

  digestOf(stepId: string): string | undefined {
    return this.digests[stepId];
  }

  /** 最近一次页面感知（离线脚本策略据此选择下一步） */
  get perception(): Perception | undefined {
    return this.lastPerception;
  }

  get lastStep(): JourneyStep | undefined {
    return this.session.steps[this.session.steps.length - 1];
  }

  /* ───────────── 任务与就地记录 ───────────── */

  startTask(task: ExperienceTask): void {
    this.currentTaskId = task.id;
    this.taskCapHits = 0;
    task.status = 'running';
    this.episode = { finished: false, loopHits: 0 };
    this.log({ type: 'task', text: L(`开始体验任务：${task.title}`, `Task started: ${task.title}`), refId: task.id });
    this.touch();
  }

  endEpisode(): void {
    if (this.episode.finished) return;
    this.episode.finished = true;
    this.episode.finish?.();
  }

  addNote(note: Omit<ExperienceNote, 'id' | 'at' | 'stepId' | 'taskId'> & { stepId?: string }): ExperienceNote {
    const step = (note.stepId && this.session.steps.find((item) => item.id === note.stepId)) || this.lastStep;
    if (!step) throw new Error(L('还没有任何浏览器操作，先观察或操作页面再记录体验', 'No browser action yet; observe or act first'));
    const full: ExperienceNote = {
      id: this.nextId('nt'),
      stepId: step.id,
      taskId: this.currentTaskId,
      perspective: note.perspective,
      feeling: note.feeling,
      observation: note.observation.slice(0, 500),
      impact: note.impact?.slice(0, 300),
      at: Date.now(),
    };
    this.session.notes.push(full);
    step.noteIds.push(full.id);
    this.log({ type: 'note', text: full.observation, stepId: step.id, refId: full.id, level: full.feeling === 'blocked' || full.feeling === 'friction' || full.feeling === 'confusing' ? 'warn' : 'info' });
    this.touch();
    return full;
  }

  addIssue(issue: Omit<IssueCandidate, 'id' | 'at' | 'stepId'> & { stepId?: string }): IssueCandidate {
    const step = (issue.stepId && this.session.steps.find((item) => item.id === issue.stepId)) || this.lastStep;
    if (!step) throw new Error(L('还没有任何浏览器操作', 'No browser action yet'));
    const full: IssueCandidate = {
      id: this.nextId('is'),
      stepId: step.id,
      category: issue.category,
      description: issue.description.slice(0, 500),
      expected: issue.expected?.slice(0, 300),
      actual: issue.actual?.slice(0, 300),
      at: Date.now(),
    };
    this.session.issues.push(full);
    this.log({ type: 'note', level: 'warn', text: L(`标记疑似问题：${full.description}`, `Flagged a possible issue: ${full.description}`), stepId: step.id, refId: full.id });
    this.touch();
    return full;
  }

  addTask(task: Pick<ExperienceTask, 'title' | 'intent' | 'perspective' | 'priority' | 'origin'> & { reason?: string }): ExperienceTask {
    const full: ExperienceTask = {
      id: this.nextId('t'),
      title: task.title.slice(0, 80),
      intent: task.intent.slice(0, 300),
      perspective: task.perspective,
      priority: task.priority,
      status: 'pending',
      origin: task.origin,
      reason: task.reason?.slice(0, 300),
      stepIds: [],
    };
    this.session.tasks.push(full);
    if (task.origin !== 'planner') {
      this.log({ type: 'task', text: L(`追加体验任务：${full.title}${full.reason ? `（${full.reason}）` : ''}`, `Task added: ${full.title}${full.reason ? ` (${full.reason})` : ''}`), refId: full.id });
    }
    this.touch();
    return full;
  }

  /* ───────────── 发现与建议 ───────────── */

  addFinding(input: Omit<Finding, 'id' | 'createdAt' | 'feedback' | 'thread' | 'status' | 'fingerprint' | 'verification'> & { fingerprintBasis: string; recurrenceOf?: string; verification?: Finding['verification'] }): Finding {
    const { fingerprintBasis, recurrenceOf, ...rest } = input;
    const fingerprint = recurrenceOf || fingerprintOf(this.session.productKey, fingerprintBasis);
    const existing = this.session.findings.find((finding) => finding.fingerprint === fingerprint);
    if (existing) {
      // 同一个问题再次提交：合并证据，不重复建条目
      for (const evidence of rest.evidence) {
        if (!existing.evidence.some((item) => item.type === evidence.type && item.id === evidence.id)) existing.evidence.push(evidence);
      }
      for (const stepId of rest.stepIds) if (!existing.stepIds.includes(stepId)) existing.stepIds.push(stepId);
      this.touch();
      return existing;
    }
    const finding: Finding = {
      ...rest,
      id: this.nextId('f'),
      verification: rest.verification ?? { status: 'not_attempted', attempts: [] },
      status: 'open',
      feedback: [],
      thread: [],
      fingerprint,
      createdAt: Date.now(),
    };
    this.session.findings.push(finding);
    this.log({ type: 'finding', level: finding.severity === 'blocker' || finding.severity === 'major' ? 'warn' : 'info', text: finding.title, refId: finding.id });
    this.touch();
    return finding;
  }

  addSuggestion(input: Omit<Suggestion, 'id' | 'createdAt' | 'feedback'>): Suggestion {
    const suggestion: Suggestion = { ...input, id: this.nextId('s'), feedback: [], createdAt: Date.now() };
    this.session.suggestions.push(suggestion);
    this.log({ type: 'finding', text: L(`优化建议：${suggestion.title}`, `Suggestion: ${suggestion.title}`), refId: suggestion.id });
    this.touch();
    return suggestion;
  }

  /* ───────────── 操作重放 ───────────── */

  /**
   * 到达某一步所需的最短操作序列：从它之前最近一次页面加载开始，
   * 只保留当时成功执行、会改变页面的操作。
   */
  replayPath(targetStepId: string): JourneyStep[] {
    const steps = this.session.steps;
    const targetIndex = steps.findIndex((step) => step.id === targetStepId);
    if (targetIndex < 0) return [];
    const target = steps[targetIndex]!;
    let start = targetIndex;
    while (start > 0 && steps[start]!.action.kind !== 'navigate') start -= 1;
    // 取最短的前置路径：页面加载之后，第一次到达「出问题那一步的起始状态」时就够了。
    // 中间绕过的路不重走，重放更快，也不容易被无关的页面变化干扰。
    let end = targetIndex - 1;
    for (let index = start; index < targetIndex; index += 1) {
      if (steps[index]!.toState === target.fromState && !steps[index]!.outcome.error && !steps[index]!.outcome.blocked) {
        end = index;
        break;
      }
    }
    const effective = (step: JourneyStep) =>
      !step.outcome.blocked &&
      !step.outcome.error &&
      (step.action.kind === 'navigate' || step.action.kind === 'click' || step.action.kind === 'type' || step.action.kind === 'select' || step.action.kind === 'back');
    const path = target.action.kind === 'navigate' ? [target] : [...steps.slice(start, end + 1).filter(effective), target];
    // 起点不是页面加载（比如会话一开始就是续跑）时，补上入口地址
    if (path[0] && path[0].action.kind !== 'navigate') {
      const first = steps[0];
      if (first && first.action.kind === 'navigate') path.unshift(first);
    }
    return path;
  }

  /**
   * 在一个全新的浏览器上下文里重放到指定步骤，检查预期的异常信号是否再次出现。
   * 重放会真实执行这些操作；它们在首次体验时已经通过了操作范围检查。
   */
  async replay(targetStepId: string, expectSignatures: string[]): Promise<ReplayAttempt> {
    const path = this.replayPath(targetStepId);
    return this.replayActions(
      path.map((step, index) => ({
        stepId: step.id,
        // 入口那一步用用户给的原始地址，而不是记录里脱敏后的地址
        action: index === 0 && step.index === 1 && step.action.kind === 'navigate' ? { ...step.action, value: this.session.input.url } : step.action,
      })),
      expectSignatures,
      targetStepId,
    );
  }

  /** 重放一串记录下来的操作。回归验证直接用长期认知里保存的操作序列调用这里。 */
  async replayActions(items: Array<{ stepId: string; action: RecordedAction }>, expectSignatures: string[], label: string): Promise<ReplayAttempt> {
    const attempt: ReplayAttempt = {
      id: this.nextId('rp'),
      at: Date.now(),
      stepIds: items.map((item) => item.stepId),
      expectSignature: expectSignatures[0],
      outcome: 'inconclusive',
      detail: '',
      steps: [],
      signals: [],
    };
    if (items.length === 0) {
      attempt.detail = L('找不到这一步的操作记录，无法重放', 'No recorded actions for this step');
      return attempt;
    }
    this.replaysUsed += 1;
    this.log({
      type: 'system',
      text: L(`开始重放 ${items.length} 步操作，尝试复现问题（${label}）`, `Replaying ${items.length} recorded action(s) (${label})`),
    });

    const browser = new BrowserSession(this.browserOptions('replay'));
    let broken: string | undefined;
    try {
      await browser.start();
      for (let index = 0; index < items.length; index += 1) {
        if (this.kill.signal.aborted) {
          broken = L('任务被停止', 'stopped');
          break;
        }
        const { stepId, action } = items[index]!;
        if (action.kind === 'type' && action.value === '***' && !action.secretKey) {
          broken = L(`步骤 ${stepId} 输入的是敏感内容，没有保存原值，无法重放`, `Step ${stepId} typed sensitive content that was not stored`);
          attempt.steps.push({ stepId, ok: false, error: broken, label: describeAction(action) });
          break;
        }
        const request: ActionRequest = {
          kind: action.kind,
          target: action.target,
          url: action.kind === 'navigate' ? action.value : undefined,
          text: action.kind === 'type' || action.kind === 'select' ? action.value : undefined,
          secretKey: action.secretKey,
          submit: action.submit,
          direction: action.kind === 'scroll' ? (action.value as ActionRequest['direction']) : undefined,
        };
        const result = await browser.act(request, `${attempt.id}_${index + 1}`);
        attempt.steps.push({ stepId, ok: result.outcome.ok, error: result.outcome.error ?? result.outcome.blocked, shot: result.shot, label: describeAction(action) });
        for (const signal of result.signals) {
          if (!attempt.signals.some((item) => item.signature === signal.signature)) {
            attempt.signals.push({ kind: signal.kind, signature: signal.signature, message: signal.message });
          }
        }
        // 最后一步之外的步骤失败，后面就到不了目标状态了
        if (!result.outcome.ok && index < items.length - 1) {
          broken = L(`重放到 ${stepId}（${describeAction(action)}）时失败：${result.outcome.error ?? result.outcome.blocked}`, `Replay failed at ${stepId} (${describeAction(action)}): ${result.outcome.error ?? result.outcome.blocked}`);
          break;
        }
      }
    } catch (error) {
      broken = error instanceof Error ? error.message : String(error);
    } finally {
      await browser.close();
    }

    const observed = new Set(attempt.signals.map((signal) => signal.signature));
    const hit = expectSignatures.find((signature) => observed.has(signature));
    if (hit) {
      attempt.outcome = 'reproduced';
      attempt.expectSignature = hit;
      attempt.detail = L(`在全新的浏览器里重放 ${attempt.steps.length} 步后，同样的异常再次出现。`, `The same signal appeared again after replaying ${attempt.steps.length} action(s) in a fresh browser.`);
    } else if (broken) {
      attempt.outcome = 'inconclusive';
      attempt.detail = broken;
    } else if (expectSignatures.length === 0) {
      attempt.outcome = 'inconclusive';
      attempt.detail = L(`重放 ${attempt.steps.length} 步全部执行成功。这个问题没有可供程序比对的异常信号，需要人工对照截图判断。`, `All ${attempt.steps.length} action(s) replayed. This issue has no signal the program can compare; check the screenshots.`);
    } else {
      attempt.outcome = 'not_reproduced';
      attempt.detail = L(`重放 ${attempt.steps.length} 步全部执行成功，但这次没有出现同样的异常。可能是偶发问题、依赖当时的数据状态，或已经修复。`, `All ${attempt.steps.length} action(s) replayed, but the signal did not appear this time. It may be intermittent, depend on data state, or be fixed.`);
    }
    this.log({
      type: 'system',
      level: attempt.outcome === 'reproduced' ? 'warn' : 'info',
      text: L(
        `重放结果：${attempt.outcome === 'reproduced' ? '已复现' : attempt.outcome === 'not_reproduced' ? '未复现' : '无法判断'} — ${attempt.detail}`,
        `Replay result: ${attempt.outcome} — ${attempt.detail}`,
      ),
      refId: attempt.id,
    });
    return attempt;
  }
}

/** 推给前端的会话：去掉体积大、界面按需再取的部分。 */
export function lightSession(session: Session): Session {
  return { ...session, network: session.network.slice(-400), console: session.console.slice(-200) };
}
