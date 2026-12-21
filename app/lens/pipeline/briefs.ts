import type { ExperienceTask, Finding, ProductMemory, ProductUnderstanding, Session, SessionInput } from '../contracts/types';
import type { ExperienceRuntime } from '../runtime/experience-runtime';
import { groupSignals, journeyLines, signalLabel, SignalGroup } from '../runtime/format';
import { wrapUntrusted } from '../security/injection';
import { secretStore } from '../store/stores';

/**
 * 给各个 Agent 准备输入。
 * 程序把会话里的结构化数据整理成紧凑文本；页面来源的内容都在不可信边界标记之内。
 */

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

const SCOPE_TEXT: Record<SessionInput['scope'], string> = {
  observe: 'observe（只浏览）：可以导航、滚动、点击没有副作用的元素；不能填写表单，不能提交。',
  interact: 'interact（可交互）：可以填写并提交普通表单；支付、抽奖、发布、删除、下载等有业务副作用的操作会被程序拦截。',
  authorized: 'authorized（已授权）：用户确认这是沙箱或测试环境，不拦截有副作用的操作。',
};

export function materialsText(input: SessionInput): string {
  const lines: string[] = [`链接: ${input.url}`];
  lines.push(`项目名称: ${input.projectName || '（未提供）'}`);
  lines.push(`产品目标: ${input.goal ? clip(input.goal, 600) : '（未提供）'}`);
  lines.push(`目标用户: ${input.audience ? clip(input.audience, 400) : '（未提供）'}`);
  lines.push(`PRD / 需求说明: ${input.prd ? `\n${clip(input.prd, 3000)}` : '（未提供）'}`);
  lines.push(`设计说明: ${input.designNotes ? `\n${clip(input.designNotes, 1500)}` : '（未提供）'}`);
  lines.push(`重点场景: ${input.focus?.length ? input.focus.map((item) => clip(item, 120)).join('；') : '（未指定）'}`);
  lines.push(`本地源码: ${input.sourcePath ? '已提供，可用 search_source / read_source 查阅' : '（未提供）'}`);
  if (input.repoUrl) lines.push(`代码仓库: ${clip(input.repoUrl, 200)}（仅作背景，未读取）`);
  lines.push(`设备: ${input.device === 'mobile' ? '手机视口 390×844' : '桌面视口 1280×800'}`);
  return lines.join('\n');
}

export function understandingText(understanding: ProductUnderstanding | undefined): string {
  if (!understanding) return '（还没有产品认知）';
  const basis = { fact: '事实', stated: '明确需求', inferred: '推断' } as const;
  const lines = [`${understanding.productType}：${understanding.summary}`];
  if (understanding.goals.length) lines.push(`目标: ${understanding.goals.map((item) => `${item.text}[${basis[item.basis]}]`).join('；')}`);
  if (understanding.audience.length) lines.push(`目标用户: ${understanding.audience.map((item) => `${item.text}[${basis[item.basis]}]`).join('；')}`);
  if (understanding.modules.length) lines.push(`功能模块: ${understanding.modules.map((item) => `${item.name}（${item.purpose}）`).join('；')}`);
  understanding.flows.forEach((flow) => lines.push(`流程「${flow.name}」[${basis[flow.basis]}]: ${flow.steps.join(' → ')}`));
  if (understanding.expectedBehaviors.length) lines.push(`预期行为: ${understanding.expectedBehaviors.map((item) => item.text).join('；')}`);
  if (understanding.unknowns.length) lines.push(`无法判断: ${understanding.unknowns.join('；')}`);
  return lines.join('\n');
}

/** 历史认知。explorer 只需要经验，分析类 Agent 还需要已知问题。 */
export function memoryText(memory: ProductMemory | null, options: { findings: boolean; understanding?: boolean } = { findings: true }): string {
  if (!memory || memory.sessions.length === 0) return '（第一次体验这个产品，没有历史认知）';
  const lines: string[] = [`此前体验过 ${memory.sessions.length} 次。`];
  if (options.understanding && memory.understanding) lines.push(`上次的产品认知: ${clip(memory.understanding.summary, 300)}`);
  const learnings = memory.learnings.slice(-12);
  if (learnings.length) {
    lines.push('沉淀的认知与经验:');
    learnings.forEach((item) => lines.push(`  - [${item.kind}] ${clip(item.text, 240)}`));
  }
  if (options.findings) {
    const findings = memory.findings.filter((item) => item.status !== 'dismissed').slice(-14);
    if (findings.length) {
      lines.push('已知问题（指纹 | 状态 | 标题）:');
      findings.forEach((item) => lines.push(`  - ${item.fingerprint} | ${item.status} | ${clip(item.title, 60)}`));
    }
    const dismissed = memory.findings.filter((item) => item.status === 'dismissed').slice(-6);
    if (dismissed.length) {
      lines.push('人工判定不成立或不处理的问题（不要再提）:');
      dismissed.forEach((item) => lines.push(`  - ${clip(item.title, 60)}${item.feedback.at(-1)?.note ? `（${clip(item.feedback.at(-1)!.note!, 100)}）` : ''}`));
    }
  }
  return lines.join('\n');
}

function head(session: Session): string[] {
  return [`输出语言: ${session.input.lang}`];
}

export function understandBrief(session: Session, memory: ProductMemory | null, page: string): string {
  return [
    ...head(session),
    '',
    '## 用户提供的资料',
    materialsText(session.input),
    '',
    '## 历史认知',
    memoryText(memory, { findings: false, understanding: true }),
    '',
    '## 入口页面（首屏）',
    page,
  ].join('\n');
}

export function planBrief(session: Session, memory: ProductMemory | null, page: string): string {
  const { budget } = session.input;
  const left = Math.max(0, budget.maxSteps - session.steps.length);
  return [
    ...head(session),
    '',
    '## 产品认知',
    understandingText(session.understanding),
    '',
    '## 用户指定的重点场景',
    session.input.focus?.length ? session.input.focus.map((item) => `- ${clip(item, 120)}`).join('\n') : '（未指定）',
    '',
    '## 操作范围',
    SCOPE_TEXT[session.input.scope],
    `测试账号: ${session.input.hasCredentials ? '已提供' : '未提供（需要登录的流程无法体验）'}`,
    '',
    '## 预算',
    `还可以执行 ${left} 步浏览器操作，约 ${budget.maxMinutes} 分钟。`,
    '',
    '## 历史认知',
    memoryText(memory),
    '',
    '## 已有任务（不要重复）',
    session.tasks.length ? session.tasks.map((task) => `- ${task.title}（${task.status}）`).join('\n') : '（无）',
    '',
    '## 入口页面',
    page,
  ].join('\n');
}

function taskLine(task: ExperienceTask): string {
  return `- ${task.id} [${task.status}] ${task.title}${task.outcome ? `：${clip(task.outcome, 160)}` : ''}`;
}

export function exploreBrief(runtime: ExperienceRuntime, memory: ProductMemory | null, task: ExperienceTask, page: string, attempt: number): string {
  const { session } = runtime;
  const others = session.tasks.filter((item) => item.id !== task.id);
  const credentialKeys = session.input.hasCredentials ? secretStore.keys(session.productKey) : [];
  const journey = journeyLines(session, { last: 14 });
  const lines = [
    ...head(session),
    '',
    `## 当前任务（${task.id}）`,
    `任务: ${task.title}`,
    `要回答的问题: ${task.intent}`,
    `视角: ${task.perspective}`,
  ];
  if (attempt > 1) {
    lines.push(`这是这项任务的第 ${attempt} 轮。上一轮没有调用 complete_task 就结束了。请从当前页面接着做，尽快得出结论并调用 complete_task。`);
  }
  lines.push(
    '',
    '## 产品认知',
    understandingText(session.understanding),
    '',
    '## 操作范围',
    SCOPE_TEXT[session.input.scope],
    `可用的测试账号字段: ${credentialKeys.length ? credentialKeys.join('、') + '（在 browser_type 里用 secret 参数传字段名）' : '无'}`,
    '',
    '## 以往经验',
    memoryText(memory, { findings: false }),
    '',
    '## 其他任务（不要做它们的事）',
    others.length ? others.map(taskLine).join('\n') : '（无）',
    '',
    `## 到目前为止的旅程（最近 ${journey.length} 步，共 ${session.steps.length} 步）`,
    journey.length ? wrapUntrusted(journey.join('\n')) : '（还没有操作）',
    '',
    '## 当前页面',
    page,
    '',
    runtime.budgetLine(),
    '需要从入口重新开始时，用 browser_navigate 并把 url 填为 home。',
  );
  return lines.join('\n');
}

export function groupLine(group: SignalGroup, runtime: ExperienceRuntime): string {
  const attempt = runtime.verifications.get(group.signature);
  const verification = attempt ? (attempt.outcome === 'reproduced' ? '已复现' : attempt.outcome === 'not_reproduced' ? '重放未复现' : `重放无法判断（${clip(attempt.detail, 80)}）`) : '未验证';
  return `${group.id} [${signalLabel(group.kind)}] ×${group.count} 步骤 ${group.stepIds.slice(0, 5).join(',')} | 重放: ${verification} | ${clip(group.message, 220)}`;
}

function tasksBlock(session: Session): string {
  return session.tasks.length ? session.tasks.map(taskLine).join('\n') : '（无）';
}

function blockedBlock(session: Session): string {
  const blocked = session.steps.filter((step) => step.outcome.blocked);
  if (!blocked.length) return '（无）';
  return wrapUntrusted(blocked.slice(0, 10).map((step) => `${step.id} ${clip(step.outcome.blocked!, 160)}`).join('\n'));
}

export function verifyBrief(runtime: ExperienceRuntime): string {
  const { session } = runtime;
  // 续跑时只给还没有缺陷覆盖的信号组
  const covered = new Set(session.findings.flatMap((finding) => finding.signatures ?? []));
  const groups = groupSignals(session.signals).filter((group) => !covered.has(group.signature));
  return [
    ...head(session),
    '',
    '## 产品认知',
    understandingText(session.understanding),
    '',
    '## 信号组（程序采集的异常，已按相同签名合并）',
    groups.length ? wrapUntrusted(groups.slice(0, 30).map((group) => groupLine(group, runtime)).join('\n')) : '（没有异常信号）',
    '',
    '## 探索者标记的疑似问题',
    session.issues.length
      ? wrapUntrusted(
          session.issues
            .slice(0, 12)
            .map((issue) => `${issue.id} [${issue.category}] 步骤 ${issue.stepId}: ${clip(issue.description, 240)}${issue.expected ? ` | 预期: ${clip(issue.expected, 120)}` : ''}${issue.actual ? ` | 实际: ${clip(issue.actual, 120)}` : ''}`)
            .join('\n'),
        )
      : '（无）',
    '',
    '## 被程序拦截的操作（属于操作范围限制，不是缺陷）',
    blockedBlock(session),
    '',
    '## 旅程流水',
    wrapUntrusted(journeyLines(session).slice(-80).join('\n')),
    '',
    `剩余可用的重放次数: ${Math.max(0, runtime.replayBudgetLeft())}`,
    `本地源码: ${session.input.sourcePath ? '已提供' : '未提供，不要调用 search_source / read_source'}`,
    session.findings.length ? `\n已经提交过的缺陷（不要重复）:\n${session.findings.filter((finding) => finding.perspective === 'engineering').map(findingLine).join('\n')}` : '',
  ].join('\n');
}

export function findingLine(finding: Finding): string {
  const tags = [finding.kind, finding.severity, finding.bugClass, finding.verification.status !== 'not_attempted' ? finding.verification.status : '', finding.status !== 'open' ? finding.status : '']
    .filter(Boolean)
    .join('/');
  return `${finding.id} [${tags}] ${finding.title} — ${clip(finding.summary, 200)}（步骤 ${finding.stepIds.slice(0, 4).join(',')}）`;
}

function feedbackBlock(session: Session): string {
  const lines: string[] = [];
  for (const finding of session.findings) {
    for (const feedback of finding.feedback) lines.push(`- ${finding.id} ${feedback.verdict}${feedback.note ? `：${clip(feedback.note, 160)}` : ''}`);
  }
  for (const suggestion of session.suggestions) {
    for (const feedback of suggestion.feedback) lines.push(`- ${suggestion.id} ${feedback.verdict}${feedback.note ? `：${clip(feedback.note, 160)}` : ''}`);
  }
  return lines.length ? lines.join('\n') : '（无）';
}

export function analyzeBrief(runtime: ExperienceRuntime, memory: ProductMemory | null): string {
  const { session } = runtime;
  const groups = groupSignals(session.signals);
  const bugs = session.findings.filter((finding) => finding.perspective === 'engineering');
  const existing = session.findings.filter((finding) => finding.perspective !== 'engineering');
  return [
    ...head(session),
    '',
    '## 用户提供的资料',
    materialsText(session.input),
    '',
    '## 产品认知',
    understandingText(session.understanding),
    '',
    '## 任务结果',
    tasksBlock(session),
    session.stoppedBy ? `探索提前结束的原因: ${session.stoppedBy}` : '',
    '',
    '## 探索时记下的体验观察',
    session.notes.length
      ? session.notes
          .slice(-60)
          .map((note) => `${note.id} 步骤 ${note.stepId} [${note.perspective}/${note.feeling}] ${clip(note.observation, 300)}${note.impact ? ` | 影响: ${clip(note.impact, 160)}` : ''}`)
          .join('\n')
      : '（探索者没有留下观察。只能依据旅程流水和异常信号分析，并在结论里说明证据有限。）',
    '',
    '## 旅程流水',
    wrapUntrusted(journeyLines(session).slice(-100).join('\n')),
    '',
    '## 异常信号摘要（引用时用具体信号编号 sgN）',
    groups.length
      ? wrapUntrusted(groups.slice(0, 24).map((group) => `[${signalLabel(group.kind)}] ${group.signalIds.slice(0, 3).join(',')} 步骤 ${group.stepIds.slice(0, 4).join(',')}: ${clip(group.message, 200)}`).join('\n'))
      : '（无）',
    '',
    '## 被程序拦截的操作（这些环节没有体验到）',
    blockedBlock(session),
    '',
    '## 已判定的工程缺陷（不要重复提交，可以写它造成的体验后果）',
    bugs.length ? bugs.map(findingLine).join('\n') : '（无）',
    existing.length ? `\n## 之前已提交的体验发现（不要重复）\n${existing.map(findingLine).join('\n')}` : '',
    '',
    '## 人工反馈',
    feedbackBlock(session),
    '',
    '## 历史认知',
    memoryText(memory),
  ].join('\n');
}

export function adviseBrief(runtime: ExperienceRuntime, memory: ProductMemory | null): string {
  const { session } = runtime;
  const history = memory?.suggestions.slice(-10) ?? [];
  return [
    ...head(session),
    '',
    '## 用户提供的资料',
    materialsText(session.input),
    '',
    '## 产品认知',
    understandingText(session.understanding),
    '',
    '## 全部发现',
    session.findings.filter((finding) => finding.status !== 'dismissed').map((finding) => `${findingLine(finding)}\n   分析: ${clip(finding.analysis, 240)}`).join('\n') || '（无）',
    '',
    '## 旅程流水',
    wrapUntrusted(journeyLines(session, { withSignals: false }).slice(-60).join('\n')),
    '',
    '## 已有的建议（不要重复）',
    session.suggestions.length ? session.suggestions.map((item) => `- ${item.id} [${item.priority}] ${item.title}`).join('\n') : '（无）',
    '',
    '## 人工反馈',
    feedbackBlock(session),
    '',
    '## 历史建议',
    history.length ? history.map((item) => `- [${item.priority}] ${clip(item.title, 60)}${item.feedback.length ? `（反馈: ${item.feedback.map((feedback) => feedback.verdict).join(',')}）` : ''}`).join('\n') : '（无）',
  ].join('\n');
}

export function memoryBrief(runtime: ExperienceRuntime, memory: ProductMemory | null): string {
  const { session } = runtime;
  const failed = session.steps.filter((step) => step.outcome.error && !step.outcome.blocked);
  return [
    ...head(session),
    '',
    '## 产品认知',
    understandingText(session.understanding),
    '',
    '## 任务结果',
    tasksBlock(session),
    '',
    '## 旅程流水',
    wrapUntrusted(journeyLines(session, { withSignals: false }).slice(-60).join('\n')),
    '',
    '## 被拦截的操作',
    blockedBlock(session),
    '',
    '## 失败的操作',
    failed.length ? wrapUntrusted(failed.slice(0, 8).map((step) => `${step.id} ${clip(step.outcome.error!, 160)}`).join('\n')) : '（无）',
    '',
    '## 这次的发现（程序会单独保存，不用重复存）',
    session.findings.map((finding) => `- ${finding.title}`).join('\n') || '（无）',
    '',
    '## 已有的历史认知（不要重复存）',
    memoryText(memory, { findings: false }),
  ].join('\n');
}

export function followupBrief(session: Session, question: string, finding?: Finding): string {
  const lines = [...head(session), '', '## 用户的问题', clip(question, 1000), ''];
  if (finding) {
    lines.push('## 用户正在看的发现', findingLine(finding), `分析: ${clip(finding.analysis, 300)}`);
    const suggestions = session.suggestions.filter((item) => item.findingIds.includes(finding.id));
    if (suggestions.length) lines.push(`关联建议: ${suggestions.map((item) => `${item.id} ${item.title}`).join('；')}`);
  } else {
    lines.push('## 用户正在看整份报告');
    if (session.report) lines.push(`总评: ${session.report.headline}`, clip(session.report.overall, 400));
  }
  lines.push(
    '',
    '## 这次体验的概况',
    `共 ${session.steps.length} 步操作，到达 ${session.states.length} 个页面状态；${session.findings.length} 条发现，${session.suggestions.length} 条建议。`,
    '全部发现:',
    session.findings.map(findingLine).join('\n') || '（无）',
    `本地源码: ${session.input.sourcePath ? '已提供' : '未提供，不要调用 search_source / read_source'}`,
  );
  return lines.join('\n');
}
