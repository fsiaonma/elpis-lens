import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import type { BugClass, EvidenceRef, FindingKind, Presentation, ReplayAttempt, Signal } from '../lens/contracts/types';
import { annotationsFromSignals, evidenceFromSignals, isPerfSignal, isVisualSignal, verificationOf } from '../lens/pipeline/findings';
import { groupSignals } from '../lens/runtime/format';
import { runtimeFromContext } from '../lens/runtime/registry';
import { list, oneOf, requireText, text } from '../lens/runtime/skill-helpers';
import { L } from '../lens/settings';

const CLASSES = ['confirmed', 'suspected', 'business_limit', 'subjective', 'undetermined'] as const;
const SEVERITIES = ['blocker', 'major', 'minor', 'info'] as const;

/**
 * 提交一条工程缺陷判定。
 * confirmed 由程序把关：必须有一次成功的操作重放，否则降级为 suspected。
 */
const submitBug: SkillDefinition = {
  name: 'submit_bug',
  description:
    '提交一条工程缺陷判定。把指向同一个根因的信号组合并成一条（比如接口 500 和它引发的脚本异常）。分类：confirmed 已确认（必须已有成功复现的重放，否则程序会自动降级为 suspected）；suspected 疑似缺陷；business_limit 正常的业务限制（如活动未开始、次数用完）；subjective 主观体验问题，不算缺陷；undetermined 信息不足无法判断。不是缺陷的信号不需要提交。',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 60, description: '一句话点明缺陷，带具体对象，如「点击活动规则无响应，脚本抛出异常」' },
      bugClass: { type: 'string', enum: [...CLASSES] },
      severity: { type: 'string', enum: [...SEVERITIES], description: 'blocker 主流程走不通；major 功能不可用或明显错误；minor 影响小；info 仅记录' },
      groupIds: { type: 'array', maxItems: 6, items: { type: 'string', pattern: '^g[0-9]+$' }, description: '作为证据的信号组编号' },
      issueIds: { type: 'array', maxItems: 4, items: { type: 'string', pattern: '^is[0-9]+$' }, description: '对应的探索阶段疑似问题编号' },
      stepIds: { type: 'array', maxItems: 6, items: { type: 'string', pattern: '^st[0-9]+$' }, description: '没有信号组时，用步骤编号作为证据' },
      actual: { type: 'string', maxLength: 400, description: '实际发生了什么。只写观测到的事实。' },
      expected: { type: 'string', maxLength: 300, description: '应该发生什么，以及这个预期的依据（页面文案、用户资料或常理）' },
      analysis: { type: 'string', maxLength: 500, description: '可能的原因。只能依据证据推断，说不准就写明是推测。' },
      impact: { type: 'string', maxLength: 300, description: '对用户的影响' },
    },
    required: ['title', 'bugClass', 'severity', 'actual', 'analysis'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const { session } = runtime;
    const allGroups = groupSignals(session.signals);
    const groupIds = list(input, 'groupIds', 6, 12);
    const groups = groupIds.map((id) => allGroups.find((group) => group.id === id)).filter((group): group is NonNullable<typeof group> => !!group);
    const issues = list(input, 'issueIds', 4, 12)
      .map((id) => session.issues.find((issue) => issue.id === id))
      .filter((issue): issue is NonNullable<typeof issue> => !!issue);
    const extraSteps = list(input, 'stepIds', 6, 20).filter((id) => session.steps.some((step) => step.id === id));

    if (groupIds.length && groups.length !== groupIds.length) {
      throw new Error(L(`证据无效：没有这些信号组。可用的编号：${allGroups.map((group) => group.id).join('、') || '无'}`, `Invalid evidence: unknown signal group. Available: ${allGroups.map((group) => group.id).join(', ') || 'none'}`));
    }
    if (groups.length === 0 && issues.length === 0 && extraSteps.length === 0) {
      throw new Error(L('缺少证据：请给出 groupIds、issueIds 或 stepIds 中至少一项，且必须真实存在', 'Evidence required: give at least one existing groupId, issueId or stepId'));
    }

    const signals = groups.flatMap((group) => group.signalIds.map((id) => session.signals.find((signal) => signal.id === id))).filter((signal): signal is Signal => !!signal);
    const stepIds = Array.from(new Set([...groups.flatMap((group) => group.stepIds), ...issues.map((issue) => issue.stepId), ...extraSteps])).slice(0, 10);
    const attempts = groups.map((group) => runtime.verifications.get(group.signature)).filter((attempt): attempt is ReplayAttempt => !!attempt);
    const verification = verificationOf(attempts);

    let bugClass = oneOf<BugClass>(input, 'bugClass', CLASSES, 'undetermined');
    let downgraded = false;
    if (bugClass === 'confirmed' && verification.status !== 'reproduced') {
      bugClass = 'suspected';
      downgraded = true;
    }

    const kinds = new Set(groups.map((group) => group.kind));
    const allVisual = groups.length > 0 && [...kinds].every(isVisualSignal);
    const allPerf = groups.length > 0 && [...kinds].every(isPerfSignal);
    const kind: FindingKind = allVisual ? 'visual' : allPerf ? 'performance' : 'bug';
    const annotations = annotationsFromSignals(session, signals);
    const presentation: Presentation = allPerf ? 'perf' : allVisual && annotations.length ? 'annotation' : 'repro';

    const evidence: EvidenceRef[] = [
      ...evidenceFromSignals(signals),
      ...extraSteps.map((id) => ({ type: 'step' as const, id })),
      ...issues.map((issue) => ({ type: 'step' as const, id: issue.stepId, note: issue.description.slice(0, 200) })),
      ...verification.attempts.map((attempt) => ({ type: 'replay' as const, id: attempt.id, note: attempt.detail.slice(0, 200) })),
    ].filter((ref, index, all) => all.findIndex((item) => item.type === ref.type && item.id === ref.id) === index);

    const title = requireText(input, 'title', 60, 4);
    const signatures = groups.map((group) => group.signature).sort();
    const finding = runtime.addFinding({
      kind,
      perspective: 'engineering',
      title,
      summary: requireText(input, 'actual', 400, 6),
      expected: text(input, 'expected', 300) || undefined,
      analysis: requireText(input, 'analysis', 500, 6),
      impact: text(input, 'impact', 300) || undefined,
      severity: oneOf(input, 'severity', SEVERITIES, 'minor'),
      // 有程序采集的信号才算真实观测；只有模型的描述时是判断
      epistemic: signals.length ? 'observed' : 'judgment',
      bugClass,
      presentation,
      evidence,
      stepIds,
      annotations,
      verification,
      signatures,
      reproPath: stepIds[0] ? runtime.replayPath(stepIds[0]).map((step) => step.id) : [],
      fingerprintBasis: signatures.length ? `signal:${signatures.join('+')}` : `bug:${title}`,
    });
    return {
      ok: true,
      findingId: finding.id,
      bugClass: finding.bugClass,
      note: downgraded ? L('没有成功复现的重放记录，已降级为 suspected。', 'No successful replay on record; downgraded to suspected.') : undefined,
    };
  },
};

export default submitBug;
