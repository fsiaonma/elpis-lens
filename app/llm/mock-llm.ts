import type { LlmChatOptions, LlmMessage, LlmProvider, LlmToolCall } from '@fsiaonma/elpis';
import type { PerceivedElement } from '../lens/contracts/types';
import type { ExperienceRuntime } from '../lens/runtime/experience-runtime';
import { groupSignals, signalLabel } from '../lens/runtime/format';
import { activeRuntimes, runtimeFromScope } from '../lens/runtime/registry';

/**
 * 离线脚本策略（LENS_MOCK=1）。
 *
 * 它以自定义 LlmProvider 的身份接进 Elpis：Agent、Skill、Tool、Trace、预算和循环防护都照常工作，
 * 只是「下一步做什么」由这里的固定规则决定，而不是模型。用途是在没有模型密钥时
 * 跑通并测试整条链路。
 *
 * 浏览器操作和采集到的证据是真实的。但它不理解页面：写出的体验判断和建议
 * 都是按模板拼的，每一条都带有「离线脚本」字样，不能当作真实洞察。
 */

const TAG = '[离线脚本]';

interface ExploreMemory {
  /** 已经试过的「页面状态 | 元素」 */
  tried: Set<string>;
  /** 已经滚动过的页面状态 */
  scrolled: Set<string>;
  /** 已经为它记过观察的步骤 */
  noted: Set<string>;
  homeVisits: number;
}

const memories = new Map<string, ExploreMemory>();

function memoryOf(sessionId: string): ExploreMemory {
  let memory = memories.get(sessionId);
  if (!memory) {
    memory = { tried: new Set(), scrolled: new Set(), noted: new Set(), homeVisits: 0 };
    memories.set(sessionId, memory);
    if (memories.size > 20) memories.delete(memories.keys().next().value as string);
  }
  return memory;
}

let callSeq = 0;
function call(name: string, args: Record<string, unknown>): LlmToolCall {
  callSeq += 1;
  return { id: `mock_${callSeq}`, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

function reply(calls: LlmToolCall[], content = ''): LlmMessage {
  return { role: 'assistant', content, ...(calls.length ? { tool_calls: calls } : {}), usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 } };
}

function agentOf(system: string): string {
  const match = /（([a-z-]+)）/.exec(system.slice(0, 80));
  return match?.[1] ?? '';
}

function currentRuntime(): ExperienceRuntime | undefined {
  try {
    return runtimeFromScope();
  } catch {
    // 追问等场景下调用链上没有会话：离线模式同一时间只有一个会话在跑
    return activeRuntimes().at(-1);
  }
}

export class MockLlm implements LlmProvider {
  async chat(messages: LlmMessage[], _options?: LlmChatOptions): Promise<LlmMessage> {
    const agent = agentOf(messages[0]?.content ?? '');
    const runtime = currentRuntime();
    if (!runtime) return reply([], `${TAG} 没有进行中的体验会话。`);
    const acted = messages.some((message) => message.role === 'tool');
    // 这一轮已经通过 Skill 提交了结果：在运行被收尾之前不再追加任何调用
    if (agent !== 'experience-guide' && runtime.episode?.finished) return reply([], `${TAG} 本轮结束。`);
    switch (agent) {
      case 'product-analyst':
        return this.understand(runtime);
      case 'experience-planner':
        return this.plan(runtime);
      case 'explorer':
        return this.explore(runtime);
      case 'bug-detective':
        return acted ? reply([], `${TAG} 判定完成。`) : this.detect(runtime);
      case 'experience-analyst':
        return acted ? reply([], `${TAG} 分析完成。`) : this.analyze(runtime);
      case 'optimization-advisor':
        return acted ? reply([], `${TAG} 建议完成。`) : this.advise(runtime);
      case 'memory-curator':
        return acted ? reply([], `${TAG} 认知已保存。`) : this.curate(runtime);
      case 'experience-guide':
        return this.guide(runtime, messages);
      default:
        return reply([], `${TAG} 未知的 Agent。`);
    }
  }

  private understand(runtime: ExperienceRuntime): LlmMessage {
    const state = runtime.session.states[0];
    const title = state?.title || runtime.session.input.url;
    const headings = state?.headings ?? [];
    return reply([
      call('submit_understanding', {
        summary: `${TAG} 页面标题为「${title}」。离线脚本不理解页面语义，没有分析产品目标。`,
        productType: '未识别（离线脚本）',
        goals: [],
        audience: [],
        modules: (headings.length ? headings : [title]).slice(0, 6).map((name) => ({ name: name.slice(0, 60), purpose: '页面上的标题', basis: 'fact' })),
        flows: [],
        expectedBehaviors: [],
        unknowns: ['离线脚本策略不理解页面内容，产品目标、目标用户和预期流程都没有分析'],
      }),
    ]);
  }

  private plan(runtime: ExperienceRuntime): LlmMessage {
    const tasks = [
      { title: `${TAG} 依次点击入口页上的可交互元素`, intent: '按固定顺序逐个尝试页面上的入口，记录程序能观测到的异常', perspective: 'engineering', priority: 1 },
      { title: `${TAG} 继续遍历尚未点击的元素`, intent: '回到入口页，继续尝试上一项任务没有覆盖到的元素', perspective: 'engineering', priority: 2 },
    ];
    const existing = new Set(runtime.session.tasks.map((task) => task.title));
    return reply([call('submit_plan', { tasks: tasks.filter((task) => !existing.has(task.title)).length ? tasks.filter((task) => !existing.has(task.title)) : [{ ...tasks[1]!, title: `${tasks[1]!.title}（第 ${runtime.session.tasks.length + 1} 轮）` }] })]);
  }

  /** 固定规则的遍历：同一个页面状态下每个元素只点一次，点完就滚动，滚完就回入口。 */
  private explore(runtime: ExperienceRuntime): LlmMessage {
    const { session } = runtime;
    const memory = memoryOf(session.id);
    const done = (status: 'done' | 'partial', summary: string) => reply([call('complete_task', { status, summary: `${TAG} ${summary}` })]);

    const task = session.tasks.find((item) => item.id === runtime.currentTaskId);
    if (runtime.budgetExhausted()) return done('partial', '预算用完，遍历没有走完。');
    if (task && task.stepIds.length >= runtime.taskStepCap) return done('partial', `这项任务用完了分配的 ${task.stepIds.length} 步。`);

    // 上一步有程序采集到的异常：就地记一条观察（只转述信号，不做评价）
    const last = runtime.lastStep;
    if (last && last.taskId === runtime.currentTaskId && !memory.noted.has(last.id)) {
      memory.noted.add(last.id);
      const signal = last.signalIds
        .map((id) => session.signals.find((item) => item.id === id))
        .find((item) => item && ['dead_click', 'no_feedback_wait', 'page_error', 'http_error', 'navigation_error'].includes(item.kind));
      if (signal) {
        return reply([
          call('note_experience', {
            feeling: signal.kind === 'navigation_error' ? 'blocked' : 'friction',
            perspective: 'user',
            observation: `${TAG} 程序观测到「${signalLabel(signal.kind)}」：${signal.message}`.slice(0, 480),
            stepId: last.id,
          }),
        ]);
      }
    }

    const perception = runtime.perception;
    if (!perception) return reply([call('browser_observe', {})]);

    const usable = (element: PerceivedElement) => !element.disabled && !element.covered && element.name.trim() !== '';
    const key = (element: PerceivedElement) => `${perception.stateId}|${element.role}|${element.name}`;
    const ordered = [...perception.elements.filter((element) => element.inViewport), ...perception.elements.filter((element) => !element.inViewport)].filter(usable);

    // 先填表单里的文本框（只浏览范围下跳过）
    if (session.input.scope !== 'observe') {
      const field = ordered.find((element) => element.role === 'textbox' && !element.value && !memory.tried.has(key(element)));
      if (field) {
        memory.tried.add(key(field));
        const isPhone = /手机|电话|phone|tel/i.test(`${field.name} ${field.placeholder ?? ''} ${field.type ?? ''}`);
        return reply([call('browser_type', { ref: field.ref, text: isPhone ? '13800000000' : '测试用户', reason: `${TAG} 用虚构数据填写表单` })]);
      }
    }
    const target = ordered.find((element) => element.role !== 'textbox' && element.role !== 'combobox' && !memory.tried.has(key(element)));
    if (target) {
      memory.tried.add(key(target));
      return reply([call('browser_click', { ref: target.ref, reason: `${TAG} 按顺序尝试尚未点击过的元素` })]);
    }
    if (!perception.scroll.atBottom && !memory.scrolled.has(perception.stateId)) {
      memory.scrolled.add(perception.stateId);
      return reply([call('browser_scroll', { direction: 'down', reason: `${TAG} 当前视口的元素都试过了，向下看看` })]);
    }
    // 这个状态没有可试的了：不在入口页就回去，否则结束任务
    const atHome = perception.stateId === session.states[0]?.id;
    if (!atHome && memory.homeVisits < 6) {
      memory.homeVisits += 1;
      return reply([call('browser_navigate', { url: 'home', reason: `${TAG} 这个页面没有新的元素可试，回到入口页` })]);
    }
    return done('done', `遍历结束。共 ${session.steps.length} 步，到达 ${session.states.length} 个页面状态。`);
  }

  private detect(runtime: ExperienceRuntime): LlmMessage {
    const { session } = runtime;
    const filed = new Set(session.findings.flatMap((finding) => finding.signatures ?? []));
    const calls = groupSignals(session.signals)
      .filter((group) => !filed.has(group.signature) && !['slow_request', 'slow_load', 'layout_shift', 'dialog'].includes(group.kind))
      .slice(0, 10)
      .map((group) => {
        const reproduced = runtime.verifications.get(group.signature)?.outcome === 'reproduced';
        const severe = ['page_error', 'http_error', 'navigation_error', 'request_failed', 'dead_click'].includes(group.kind);
        return call('submit_bug', {
          title: `${signalLabel(group.kind)}：${group.message}`.slice(0, 58),
          bugClass: reproduced ? 'confirmed' : 'suspected',
          severity: severe ? 'major' : 'minor',
          groupIds: [group.id],
          actual: group.message.slice(0, 380),
          analysis: `${TAG} 这一条由固定规则根据异常信号归档，没有分析原因。`,
        });
      });
    return calls.length ? reply(calls) : reply([], `${TAG} 没有需要判定的信号。`);
  }

  private analyze(runtime: ExperienceRuntime): LlmMessage {
    const { session } = runtime;
    const calls: LlmToolCall[] = [];
    const seen = new Set<string>();
    for (const note of session.notes) {
      if (calls.length >= 3) break;
      const step = session.steps.find((item) => item.id === note.stepId);
      const name = step?.action.target?.name ?? step?.action.kind ?? '';
      if (seen.has(name)) continue;
      seen.add(name);
      const signalIds = (step?.signalIds ?? []).slice(0, 4);
      const bugIds = session.findings
        .filter((finding) => finding.perspective === 'engineering' && finding.stepIds.includes(note.stepId))
        .map((finding) => finding.id)
        .slice(0, 2);
      calls.push(
        call('submit_finding', {
          title: `${TAG} 操作「${name}」时出现异常`.slice(0, 58),
          perspective: 'user',
          kind: 'experience',
          summary: note.observation.slice(0, 380),
          analysis: `${TAG} 离线脚本只转述程序观测到的异常信号，没有做体验分析。`,
          severity: 'minor',
          epistemic: 'observed',
          stepIds: [note.stepId],
          noteIds: [note.id],
          signalIds,
          bugIds,
          presentation: 'replay',
        }),
      );
    }
    const text = `${TAG} 固定规则遍历了 ${session.steps.length} 步、${session.states.length} 个页面状态，程序采集到 ${session.signals.length} 个异常信号。离线脚本不理解页面，没有对体验做出判断。`;
    calls.push(
      call('submit_verdict', {
        headline: `${TAG} 未做体验判断，仅有程序采集的证据`,
        overall: text,
        how: text,
        why: `${TAG} 没有分析原因。要得到真实的体验洞察，请配置模型后重新体验。`,
        perspectives: [
          { perspective: 'user', level: 'unknown', summary: '离线脚本不做体验判断' },
          { perspective: 'product', level: 'unknown', summary: '离线脚本不做产品判断' },
        ],
      }),
    );
    return reply(calls);
  }

  private advise(runtime: ExperienceRuntime): LlmMessage {
    const { session } = runtime;
    const covered = new Set(session.suggestions.flatMap((item) => item.findingIds));
    const calls = session.findings
      .filter((finding) => finding.perspective === 'engineering' && finding.bugClass === 'confirmed' && !covered.has(finding.id))
      .slice(0, 2)
      .map((finding) =>
        call('submit_suggestion', {
          title: `${TAG} 修复：${finding.title}`.slice(0, 58),
          findingIds: [finding.id],
          current: finding.summary.slice(0, 380),
          analysis: `${TAG} 模板生成，没有分析原因。`,
          proposal: `${TAG} 修复这个已复现的问题，并在失败时给用户明确提示。`,
          changes: ['定位并修复上述异常', '失败时在界面上给出提示'],
          expectedValue: `${TAG} 预期这个异常不再出现。这是模板文字，不是经过分析的预期。`,
          priority: finding.severity === 'blocker' || finding.severity === 'major' ? 'P0' : 'P1',
          effort: 'M',
          validation: '修复后用 Lens 的「回归验证」重放这条复现路径，同样的异常信号不应再出现。',
          prototype: {
            title: '示意（模板）',
            nodes: [
              { type: 'note', text: '离线脚本生成的占位示意，不代表真实方案' },
              { type: 'toast', text: '操作失败，请稍后重试', tone: 'danger', changed: true },
            ],
          },
        }),
      );
    return calls.length ? reply(calls) : reply([], `${TAG} 没有可给出模板建议的已确认缺陷。`);
  }

  private curate(runtime: ExperienceRuntime): LlmMessage {
    const { session } = runtime;
    const blocked = session.steps.find((step) => step.outcome.blocked);
    const calls = [call('save_learning', { kind: 'product', text: `${TAG} 入口页标题为「${session.states[0]?.title ?? ''}」，固定规则遍历到 ${session.states.length} 个页面状态。` })];
    if (blocked) {
      calls.push(call('save_learning', { kind: 'pitfall', text: `${TAG} 「${blocked.action.target?.name ?? ''}」在 ${session.input.scope} 范围下会被拦截，不要尝试。` }));
    }
    return reply(calls);
  }

  private guide(runtime: ExperienceRuntime, messages: LlmMessage[]): LlmMessage {
    const { session } = runtime;
    const input = messages.filter((message) => message.role === 'user').at(-1)?.content ?? '';
    const findingId = /## 用户正在看的发现\n(f\d+)/.exec(input)?.[1];
    const finding = session.findings.find((item) => item.id === findingId);
    if (finding) {
      return reply(
        [],
        `${TAG} 离线脚本不能回答问题，只能列出这条发现的证据：步骤 ${finding.stepIds.join('、') || '（无）'}；复现状态 ${finding.verification.status}。要得到真实的回答，请配置模型。`,
      );
    }
    return reply([], `${TAG} 离线脚本不能回答问题。这次体验共 ${session.steps.length} 步、${session.findings.length} 条发现。要得到真实的回答，请配置模型。`);
  }
}
