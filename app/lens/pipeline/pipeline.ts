import type { Finding, PhaseKey, ProductMemory, RegressionItem, Session, SignalKind } from '../contracts/types';
import type { ExperienceRuntime } from '../runtime/experience-runtime';
import { groupSignals, signalLabel } from '../runtime/format';
import { L, settings } from '../settings';
import { adviseBrief, analyzeBrief, exploreBrief, memoryBrief, planBrief, understandBrief, verifyBrief } from './briefs';
import { annotationsFromSignals, evidenceFromSignals, isPerfSignal, isVisualSignal, verificationOf } from './findings';
import { applyHistory, inheritedSummary, loadMemory, mergeMemory } from './memory';
import { assembleReport } from './report';

/**
 * 一次体验的主流程。
 *
 * 流程的先后、预算、重放验证、报告组装和认知合并都由这里的确定性代码控制；
 * 每个阶段里需要判断的部分交给对应的 Elpis Agent。
 * 探索阶段按任务拆成多轮短运行，每一轮都重新给出当前页面和旅程摘要，
 * 避免单次运行的上下文无限增长。
 */

export interface AgentRunOptions {
  phase: PhaseKey | 'followup';
  timeoutMs: number;
  threadId?: string;
  /** 用户点停止时是否中止这次运行（探索阶段为 true） */
  stoppable?: boolean;
}

export interface AgentRunOutcome {
  output: string;
  runId?: string;
  /** 被 Guardrail 拦截时的原因 */
  blocked?: string;
  /** 这次运行里成功调用的 Skill / Tool 次数 */
  calls: number;
}

export interface AgentRunner {
  run(runtime: ExperienceRuntime, agent: string, input: string, options: AgentRunOptions): Promise<AgentRunOutcome>;
}

export class SessionKilled extends Error {
  constructor() {
    super('session killed');
    this.name = 'SessionKilled';
  }
}

export const PHASES: PhaseKey[] = ['understand', 'plan', 'explore', 'verify', 'analyze', 'advise', 'report', 'memory'];

const MINUTE = 60_000;

/** 预先重放时的优先顺序：越靠前越可能是真实缺陷 */
const REPLAY_PRIORITY: SignalKind[] = ['navigation_error', 'page_error', 'http_error', 'request_failed', 'dead_click', 'no_feedback_wait', 'broken_image', 'horizontal_overflow', 'overlap', 'clipped_text', 'small_tap_target', 'console_error'];

export class ExperiencePipeline {
  constructor(private readonly runner: AgentRunner) {}

  async run(runtime: ExperienceRuntime): Promise<void> {
    const { session } = runtime;
    const memory = loadMemory(session.productKey);
    session.inherited = inheritedSummary(memory);
    if (session.inherited) {
      runtime.log({ type: 'system', phase: 'system', text: L(`继承了此前 ${session.inherited.sessions} 次体验的认知，其中 ${session.inherited.openFindings} 个问题尚未解决`, `Inherited cognition from ${session.inherited.sessions} earlier session(s); ${session.inherited.openFindings} issue(s) still open`) });
    }
    try {
      if (session.mode === 'regression') await this.runRegression(runtime, memory);
      else await this.runExplore(runtime, memory);
    } finally {
      await runtime.closeBrowser().catch(() => undefined);
    }
  }

  /* ───────────── 阶段控制 ───────────── */

  private async phase(runtime: ExperienceRuntime, key: PhaseKey, critical: boolean, work: () => Promise<string | void>): Promise<void> {
    const { session } = runtime;
    if (runtime.kill.signal.aborted) throw new SessionKilled();
    let state = session.phases.find((item) => item.key === key);
    if (!state) {
      state = { key, status: 'pending' };
      session.phases.push(state);
    }
    state.status = 'running';
    state.startedAt = Date.now();
    state.endedAt = undefined;
    state.note = undefined;
    runtime.currentPhase = key;
    runtime.currentAgent = undefined;
    runtime.log({ type: 'phase', text: phaseTitle(key), phase: key });
    runtime.touch();
    try {
      const note = await work();
      if (runtime.kill.signal.aborted) throw new SessionKilled();
      state.status = 'done';
      if (note) state.note = note;
    } catch (error) {
      if (error instanceof SessionKilled || runtime.kill.signal.aborted) {
        state.status = 'failed';
        state.note = L('已停止', 'stopped');
        throw new SessionKilled();
      }
      const message = error instanceof Error ? error.message : String(error);
      state.status = 'failed';
      state.note = message.slice(0, 300);
      runtime.log({ type: 'error', level: 'error', phase: key, text: L(`${phaseTitle(key)}失败：${message}`, `${phaseTitle(key)} failed: ${message}`) });
      if (critical) throw error;
      const boundary = L(`「${phaseTitle(key)}」阶段没有完成（${message.slice(0, 120)}），报告里对应的部分可能缺失。`, `The "${phaseTitle(key)}" phase did not complete (${message.slice(0, 120)}); the related part of the report may be missing.`);
      if (!session.boundaries.includes(boundary)) session.boundaries.push(boundary);
    } finally {
      state.endedAt = Date.now();
      runtime.currentAgent = undefined;
      runtime.touch();
    }
  }

  private skip(session: Session, key: PhaseKey, note: string): void {
    let state = session.phases.find((item) => item.key === key);
    if (!state) {
      state = { key, status: 'pending' };
      session.phases.push(state);
    }
    state.status = 'skipped';
    state.note = note;
  }

  /* ───────────── 探索式体验 ───────────── */

  private async runExplore(runtime: ExperienceRuntime, memory: ProductMemory | null): Promise<void> {
    const { session } = runtime;
    const continuing = (session.rounds ?? 0) > 0;

    await this.phase(runtime, 'understand', true, async () => {
      await this.openEntry(runtime);
      if (continuing && session.understanding) return L('沿用已有的产品认知', 'reusing the existing understanding');
      const page = await runtime.observe();
      for (let attempt = 1; attempt <= 2 && !session.understanding; attempt += 1) {
        await this.runner.run(runtime, 'product-analyst', understandBrief(session, memory, page), { phase: 'understand', timeoutMs: 3 * MINUTE });
      }
      if (!session.understanding) {
        // 模型没有给出认知时，用页面上确定存在的信息兜底，并如实说明
        const first = session.states[0];
        session.understanding = {
          summary: L(`页面标题为「${first?.title || session.input.url}」。模型没有给出产品认知，以下分析缺少对产品目标的理解。`, `The page title is "${first?.title || session.input.url}". The model produced no product understanding.`),
          productType: L('未识别', 'unidentified'),
          goals: [],
          audience: [],
          modules: (first?.headings ?? []).slice(0, 6).map((name) => ({ name, purpose: L('页面上的标题', 'a heading on the page'), basis: 'fact' as const })),
          flows: [],
          expectedBehaviors: [],
          unknowns: [L('产品目标、目标用户和预期流程都没有识别出来', 'Goals, audience and expected flows were not identified')],
        };
        return L('模型没有给出产品认知，已用页面信息兜底', 'no understanding from the model; fell back to page facts');
      }
      return undefined;
    });

    await this.phase(runtime, 'plan', false, async () => {
      const pendingBefore = session.tasks.filter((task) => task.status === 'pending').length;
      if (continuing && pendingBefore > 0) return L(`继续执行 ${pendingBefore} 项待办任务`, `continuing with ${pendingBefore} pending task(s)`);
      const page = await runtime.observe();
      await this.runner.run(runtime, 'experience-planner', planBrief(session, memory, page), { phase: 'plan', timeoutMs: 3 * MINUTE });
      if (!session.tasks.some((task) => task.status === 'pending')) {
        runtime.addTask({
          title: L('从入口开始走一遍主流程', 'Walk the main flow from the entry page'),
          intent: L('作为第一次来的用户，能否看懂这个页面要我做什么，并顺利完成它', 'As a first-time visitor, can I tell what the page wants me to do and complete it smoothly?'),
          perspective: 'user',
          priority: 1,
          origin: 'planner',
        });
        return L('模型没有给出计划，使用默认的主流程任务', 'no plan from the model; using the default main-flow task');
      }
      return undefined;
    });
    // 计划阶段失败时也要保证有任务可做
    if (!session.tasks.some((task) => task.status === 'pending')) {
      runtime.addTask({
        title: L('从入口开始走一遍主流程', 'Walk the main flow from the entry page'),
        intent: L('作为第一次来的用户，能否看懂这个页面要我做什么，并顺利完成它', 'As a first-time visitor, can I tell what the page wants me to do and complete it smoothly?'),
        perspective: 'user',
        priority: 1,
        origin: 'planner',
      });
    }

    await this.phase(runtime, 'explore', false, async () => this.explore(runtime, memory));
    await runtime.closeBrowser().catch(() => undefined);

    await this.phase(runtime, 'verify', false, async () => this.verify(runtime));

    await this.phase(runtime, 'analyze', false, async () => {
      if (session.steps.length === 0) return L('没有旅程可分析', 'no journey to analyze');
      const outcome = await this.runner.run(runtime, 'experience-analyst', analyzeBrief(runtime, memory), { phase: 'analyze', timeoutMs: 6 * MINUTE });
      if (!runtime.verdict && outcome.output.trim().length > 20 && !outcome.blocked) {
        // 模型用文字给了结论但没有调用 submit_verdict：保留它的文字，各视角如实标为未给出
        const text = outcome.output.trim().slice(0, 600);
        runtime.verdict = {
          headline: text.split(/[。.\n]/)[0]!.slice(0, 60) || L('体验分析结论', 'Analysis verdict'),
          overall: text,
          how: text,
          why: L('体验分析没有单独给出原因归纳，请参见各条发现的分析。', 'No separate root-cause summary was given; see each finding.'),
          perspectives: [],
        };
      }
      return undefined;
    });

    await this.phase(runtime, 'advise', false, async () => {
      if (!session.findings.some((finding) => finding.status !== 'dismissed')) return L('没有发现，不需要建议', 'no findings; nothing to advise');
      await this.runner.run(runtime, 'optimization-advisor', adviseBrief(runtime, memory), { phase: 'advise', timeoutMs: 6 * MINUTE });
      return undefined;
    });

    await this.phase(runtime, 'report', true, async () => {
      applyHistory(session, memory);
      session.report = assembleReport(runtime);
    });

    await this.phase(runtime, 'memory', false, async () => {
      if (session.steps.length > 1) {
        await this.runner.run(runtime, 'memory-curator', memoryBrief(runtime, memory), { phase: 'memory', timeoutMs: 2 * MINUTE }).catch((error) => {
          if (runtime.kill.signal.aborted) throw error;
          runtime.log({ type: 'system', level: 'warn', text: L('认知整理没有完成，仍会保存发现和建议', 'Learning curation did not finish; findings and suggestions are still saved') });
        });
      }
      session.learnings = [...(session.learnings ?? []), ...runtime.learnings.filter((item) => !(session.learnings ?? []).some((known) => known.text === item.text))];
      mergeMemory(runtime, memory);
      return L(`沉淀了 ${runtime.learnings.length} 条认知`, `${runtime.learnings.length} learning(s) saved`);
    });
  }

  /** 打开入口页面。打不开就没有可体验的东西，直接失败。 */
  private async openEntry(runtime: ExperienceRuntime): Promise<void> {
    const { session } = runtime;
    const before = session.steps.length;
    await runtime.perform({ kind: 'navigate', url: session.input.url }, L('打开入口页面', 'Open the entry page'));
    const step = session.steps[before];
    if (!step) throw new Error(L('入口页面没有打开', 'The entry page did not open'));
    if (step.outcome.blocked) throw new Error(L(`入口页面被拦截：${step.outcome.blocked}`, `The entry page was blocked: ${step.outcome.blocked}`));
    if (step.outcome.error) throw new Error(L(`入口页面打不开：${step.outcome.error}`, `The entry page failed to open: ${step.outcome.error}`));
  }

  private async explore(runtime: ExperienceRuntime, memory: ProductMemory | null): Promise<string> {
    const { session } = runtime;
    const { maxEpisodesPerTask } = settings().explore;
    let executed = 0;
    for (;;) {
      if (runtime.kill.signal.aborted) throw new SessionKilled();
      const exhausted = runtime.budgetExhausted();
      if (exhausted) {
        runtime.stoppedBy = exhausted;
        break;
      }
      const task = session.tasks.filter((item) => item.status === 'pending').sort((a, b) => a.priority - b.priority)[0];
      if (!task) break;
      // 把剩余步数按待办任务数摊开，多给一点余量；追加的任务会重新摊分
      const stepsLeft = Math.max(0, session.input.budget.maxSteps - session.steps.length);
      const waiting = session.tasks.filter((item) => item.status === 'pending').length;
      runtime.taskStepCap = Math.min(stepsLeft, Math.max(6, Math.ceil(stepsLeft / waiting) + 3));
      runtime.startTask(task);
      executed += 1;

      for (let attempt = 1; attempt <= maxEpisodesPerTask; attempt += 1) {
        runtime.episode = { finished: false, loopHits: 0 };
        let page: string;
        try {
          page = await runtime.observe();
        } catch {
          break;
        }
        const outcome = await this.runner.run(runtime, 'explorer', exploreBrief(runtime, memory, task, page, attempt), { phase: 'explore', timeoutMs: 6 * MINUTE, stoppable: true });
        if (outcome.blocked) {
          runtime.episode.outcome = { status: 'blocked', summary: L(`这一轮被安全护栏拦截：${outcome.blocked}`, `This round was blocked by the guardrail: ${outcome.blocked}`) };
        }
        if (runtime.episode.outcome || runtime.budgetExhausted() || runtime.kill.signal.aborted) break;
        // 一轮下来什么都没做成，再来一轮也不会更好
        if (outcome.calls === 0) break;
      }

      const result = runtime.episode.outcome;
      task.status = result?.status ?? 'partial';
      task.outcome = result?.summary ?? (runtime.budgetExhausted() ? L('预算用完，任务没有走完', 'Budget ran out before the task finished') : L('探索者没有给出总结就结束了这项任务', 'The explorer ended this task without a summary'));
      runtime.currentTaskId = undefined;
      runtime.taskStepCap = Infinity;
      runtime.log({ type: 'task', level: task.status === 'done' ? 'info' : 'warn', text: L(`任务结束（${task.status}）：${task.title} — ${task.outcome}`, `Task ended (${task.status}): ${task.title} — ${task.outcome}`), refId: task.id });
      runtime.touch();
    }
    for (const task of session.tasks) {
      if (task.status === 'pending' || task.status === 'running') {
        task.status = 'skipped';
        task.outcome = L(`没有执行：${runtime.stoppedBy ?? '探索已结束'}`, `Not executed: ${runtime.stoppedBy ?? 'exploration ended'}`);
      }
    }
    session.stoppedBy = runtime.stoppedBy;
    if (runtime.stoppedBy) runtime.log({ type: 'guard', level: 'warn', text: L(`探索结束：${runtime.stoppedBy}`, `Exploration ended: ${runtime.stoppedBy}`) });
    return L(`执行了 ${executed} 项任务，共 ${session.steps.length} 步，到达 ${session.states.length} 个页面状态`, `${executed} task(s), ${session.steps.length} actions, ${session.states.length} page states`);
  }

  /* ───────────── 问题验证 ───────────── */

  private async verify(runtime: ExperienceRuntime): Promise<string> {
    const { session } = runtime;
    const groups = groupSignals(session.signals);
    if (groups.length === 0 && session.issues.length === 0) return L('没有异常信号需要验证', 'no signals to verify');

    // 先由程序重放：在全新的浏览器里重走到出问题的那一步，看同样的信号是否再次出现
    const reserve = session.issues.length ? 2 : 1;
    const limit = Math.max(0, settings().verify.maxReplays - reserve);
    const ordered = groups
      .filter((group) => REPLAY_PRIORITY.includes(group.kind))
      .sort((a, b) => REPLAY_PRIORITY.indexOf(a.kind) - REPLAY_PRIORITY.indexOf(b.kind));
    for (const group of ordered) {
      if (runtime.kill.signal.aborted) throw new SessionKilled();
      if (runtime.replaysUsed >= limit) break;
      if (runtime.verifications.has(group.signature)) continue;
      const attempt = await runtime.replay(group.stepIds[0]!, [group.signature]);
      runtime.verifications.set(group.signature, attempt);
      // 同一次重放里出现的其他已知信号，一并记为已复现
      const observed = new Set(attempt.signals.map((signal) => signal.signature));
      for (const other of groups) {
        if (other.signature !== group.signature && observed.has(other.signature) && runtime.verifications.get(other.signature)?.outcome !== 'reproduced') {
          runtime.verifications.set(other.signature, { ...attempt, outcome: 'reproduced', expectSignature: other.signature });
        }
      }
    }

    const before = session.findings.length;
    let failure: unknown;
    try {
      await this.runner.run(runtime, 'bug-detective', verifyBrief(runtime), { phase: 'verify', timeoutMs: 6 * MINUTE });
    } catch (error) {
      if (runtime.kill.signal.aborted) throw error;
      failure = error;
    }

    // 模型一条判定都没给时，由程序把已复现的信号归档，避免真实缺陷被漏掉
    if (session.findings.length === before) {
      let filed = 0;
      // 续跑时，已有缺陷覆盖的信号不再重复归档
      const covered = new Set(session.findings.flatMap((finding) => finding.signatures ?? []));
      for (const group of groups) {
        const attempt = runtime.verifications.get(group.signature);
        if (attempt?.outcome !== 'reproduced' || isPerfSignal(group.kind) || covered.has(group.signature)) continue;
        const signals = session.signals.filter((signal) => group.signalIds.includes(signal.id));
        const visual = isVisualSignal(group.kind);
        const annotations = annotationsFromSignals(session, signals);
        runtime.addFinding({
          kind: visual ? 'visual' : 'bug',
          perspective: 'engineering',
          title: `${signalLabel(group.kind)}：${group.message}`.slice(0, 60),
          summary: group.message.slice(0, 400),
          analysis: L('模型没有给出判定，这一条由程序根据异常信号自动归档，原因未分析。', 'The model gave no verdict; this entry was filed automatically from the signal. The cause was not analysed.'),
          severity: ['page_error', 'http_error', 'navigation_error', 'request_failed', 'dead_click'].includes(group.kind) ? 'major' : 'minor',
          epistemic: 'observed',
          bugClass: 'confirmed',
          presentation: visual && annotations.length ? 'annotation' : 'repro',
          evidence: [...evidenceFromSignals(signals), { type: 'replay', id: attempt.id, note: attempt.detail.slice(0, 200) }],
          stepIds: group.stepIds.slice(0, 6),
          annotations,
          verification: verificationOf([attempt]),
          signatures: [group.signature],
          reproPath: runtime.replayPath(group.stepIds[0]!).map((step) => step.id),
          fingerprintBasis: `signal:${group.signature}`,
        });
        filed += 1;
      }
      if (failure && filed === 0) throw failure;
      if (filed) return L(`模型没有给出判定，程序自动归档了 ${filed} 个已复现的问题`, `no verdict from the model; ${filed} reproduced issue(s) filed automatically`);
    }
    const reproduced = Array.from(runtime.verifications.values()).filter((attempt) => attempt.outcome === 'reproduced').length;
    return L(`${groups.length} 组异常信号，${reproduced} 组重放复现，判定出 ${session.findings.length - before} 个工程问题`, `${groups.length} signal group(s), ${reproduced} reproduced, ${session.findings.length - before} engineering issue(s)`);
  }

  /* ───────────── 回归验证 ───────────── */

  /**
   * 回归验证不重新探索：把长期认知里每个已知问题的复现路径在全新的浏览器里重放一遍，
   * 比对同样的异常信号是否还会出现。整个过程是确定性的，不调用模型。
   */
  private async runRegression(runtime: ExperienceRuntime, memory: ProductMemory | null): Promise<void> {
    const { session } = runtime;
    if (!memory || memory.findings.length === 0) throw new Error(L('这个产品还没有历史发现，无法做回归验证。请先做一次体验。', 'No historical findings for this product. Run an experience session first.'));
    const items: RegressionItem[] = [];

    await this.phase(runtime, 'understand', true, async () => {
      await this.openEntry(runtime);
      session.understanding = memory.understanding;
      return L('沿用长期认知里的产品认知', 'reusing the understanding from memory');
    });
    await runtime.closeBrowser().catch(() => undefined);
    this.skip(session, 'plan', L('回归验证不重新规划', 'regression does not re-plan'));
    this.skip(session, 'explore', L('回归验证不重新探索', 'regression does not re-explore'));

    await this.phase(runtime, 'verify', true, async () => {
      const known = memory.findings.filter((finding) => finding.status !== 'dismissed');
      const replayable = known.filter((finding) => finding.repro && finding.repro.actions.length > 0 && finding.repro.signatures.length > 0);
      // 可重放的问题优先，全部重放（有上限）；其余的如实列为「未覆盖」
      const targets = replayable.slice(-24);
      const uncovered: RegressionItem[] = known
        .filter((finding) => !targets.includes(finding))
        .slice(-24)
        .map((finding) => ({
          fingerprint: finding.fingerprint,
          title: finding.title,
          previousStatus: finding.status,
          result: 'not_covered' as const,
          note: replayable.includes(finding)
            ? L('超出了单次回归的重放数量上限，这次没有重放。', 'Beyond the replay limit of one regression run; not replayed this time.')
            : L('这条发现没有可供程序比对的异常信号（多为体验判断），需要重新体验才能判断。', 'This finding has no signal the program can compare (mostly a judgment); it needs a fresh experience session.'),
        }));
      for (const known of targets) {
        if (runtime.kill.signal.aborted) throw new SessionKilled();
        if (!known.repro) continue;
        const actions = known.repro.actions.map((action, index) => ({
          stepId: `m${index + 1}`,
          // 入口地址用这次输入的原始链接
          action: index === 0 && action.kind === 'navigate' ? { ...action, value: session.input.url } : action,
        }));
        const attempt = await runtime.replayActions(actions, known.repro.signatures, known.title.slice(0, 30));
        if (attempt.outcome === 'reproduced') {
          const finding = runtime.addFinding({
            kind: known.kind,
            perspective: 'engineering',
            title: known.title,
            summary: known.summary,
            analysis: L(`回归验证：按上次记录的 ${attempt.steps.length} 步操作重放，同样的异常再次出现。`, `Regression: the same signal appeared again after replaying the ${attempt.steps.length} recorded action(s).`),
            severity: known.severity,
            epistemic: 'observed',
            bugClass: 'confirmed',
            presentation: 'repro',
            evidence: [{ type: 'replay', id: attempt.id, note: attempt.detail.slice(0, 200) }],
            stepIds: [],
            annotations: [],
            verification: verificationOf([attempt]),
            signatures: known.repro.signatures,
            fingerprintBasis: known.fingerprint,
            recurrenceOf: known.fingerprint,
          });
          items.push({
            fingerprint: known.fingerprint,
            title: known.title,
            previousStatus: known.status,
            result: 'still_present',
            findingId: finding.id,
            note: known.status === 'fixed' ? L('此前标记为已修复，这次又出现了。', 'Previously marked fixed; it appeared again.') : attempt.detail,
          });
        } else if (attempt.outcome === 'not_reproduced') {
          items.push({ fingerprint: known.fingerprint, title: known.title, previousStatus: known.status, result: 'not_observed', note: attempt.detail });
        } else {
          items.push({
            fingerprint: known.fingerprint,
            title: known.title,
            previousStatus: known.status,
            result: 'not_covered',
            note: L(`重放没有走到问题所在的步骤：${attempt.detail}`, `The replay did not reach the step in question: ${attempt.detail}`),
          });
        }
      }
      items.push(...uncovered);
      return L(`重放了 ${items.filter((item) => item.result !== 'not_covered').length} 个已知问题`, `${items.filter((item) => item.result !== 'not_covered').length} known issue(s) replayed`);
    });
    this.skip(session, 'analyze', L('回归验证不做体验分析', 'no analysis in regression'));
    this.skip(session, 'advise', L('回归验证不生成新建议', 'no new suggestions in regression'));

    await this.phase(runtime, 'report', true, async () => {
      const still = items.filter((item) => item.result === 'still_present');
      const gone = items.filter((item) => item.result === 'not_observed');
      const uncovered = items.filter((item) => item.result === 'not_covered');
      const headline = L(`回归验证：${still.length} 个仍存在，${gone.length} 个未再出现，${uncovered.length} 个未覆盖`, `Regression: ${still.length} still present, ${gone.length} not observed, ${uncovered.length} not covered`);
      const detail = L(
        `按长期认知里保存的复现路径，在全新的浏览器里重放了 ${still.length + gone.length} 个已知问题。${still.length ? `仍然存在：${still.map((item) => item.title).join('；')}。` : ''}${gone.length ? `未再出现：${gone.map((item) => item.title).join('；')}。` : ''}${uncovered.length ? `有 ${uncovered.length} 个问题这次无法用重放判断。` : ''}`,
        `Replayed ${still.length + gone.length} known issue(s) in a fresh browser using the saved reproduction paths. ${still.length ? `Still present: ${still.map((item) => item.title).join('; ')}. ` : ''}${gone.length ? `Not observed: ${gone.map((item) => item.title).join('; ')}. ` : ''}${uncovered.length ? `${uncovered.length} could not be judged by replay.` : ''}`,
      );
      runtime.verdict = {
        headline,
        overall: detail,
        how: detail,
        why: L('回归验证只比对程序可以确定的异常信号，不重新评价体验。「未再出现」表示这次重放没有观测到同样的信号，不等于问题一定已经修复。', 'Regression compares only signals the program can determine and does not re-evaluate the experience. "Not observed" means the signal did not appear in this replay; it does not prove a fix.'),
        perspectives: [],
      };
      applyHistory(session, memory);
      for (const finding of session.findings) {
        const item = still.find((entry) => entry.findingId === finding.id);
        if (item) finding.status = item.previousStatus === 'fixed' ? 'regressed' : 'recurring';
      }
      session.report = { ...assembleReport(runtime), regression: items };
      if (!session.report.blocks.some((block) => block.type === 'regression')) {
        session.report.blocks.splice(1, 0, { type: 'regression', id: 'b_regression', title: L('回归验证', 'Regression') });
      }
    });

    await this.phase(runtime, 'memory', false, async () => {
      mergeMemory(runtime, memory);
    });
  }
}

export function phaseTitle(key: PhaseKey): string {
  const titles: Record<PhaseKey, [string, string]> = {
    understand: ['产品认知', 'Understanding'],
    plan: ['体验计划', 'Planning'],
    explore: ['自主体验', 'Exploring'],
    verify: ['问题验证', 'Verifying'],
    analyze: ['体验分析', 'Analyzing'],
    advise: ['优化建议', 'Advising'],
    report: ['生成报告', 'Reporting'],
    memory: ['认知沉淀', 'Remembering'],
  };
  return L(titles[key][0], titles[key][1]);
}

export type { Finding };
