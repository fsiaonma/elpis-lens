import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import type { EvidenceRef, Presentation } from '../lens/contracts/types';
import { annotationsFromSignals } from '../lens/pipeline/findings';
import { runtimeFromContext } from '../lens/runtime/registry';
import { list, oneOf, requireText, text } from '../lens/runtime/skill-helpers';
import { L } from '../lens/settings';

const PERSPECTIVES = ['user', 'product'] as const;
const KINDS = ['experience', 'product'] as const;
const SEVERITIES = ['blocker', 'major', 'minor', 'info'] as const;
const EPISTEMIC = ['observed', 'judgment', 'hypothesis'] as const;
const PRESENTATIONS = ['replay', 'annotation', 'journey', 'perf'] as const;

/** 提交一条体验发现。必须引用旅程里真实存在的步骤作为证据。 */
const submitFinding: SkillDefinition = {
  name: 'submit_finding',
  description:
    '提交一条体验发现（用户视角或产品视角）。必须引用旅程里真实存在的步骤编号作为证据，没有证据的结论不要提交。工程缺陷已由 Bug Detector 单独处理，这里不要重复提交，但可以把缺陷对体验造成的影响作为体验发现来写。一次调用提交一条。',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 60, description: '一句话点明问题，带上具体对象，如「答题页看不到总题数和进度」' },
      perspective: { type: 'string', enum: [...PERSPECTIVES], description: 'user 用户体验；product 产品价值与机制' },
      kind: { type: 'string', enum: [...KINDS], description: 'experience 体验障碍；product 产品层面的优化机会' },
      summary: { type: 'string', maxLength: 400, description: '当前体验是什么样：在哪一步、看到了什么。只写观测到的事实。' },
      analysis: { type: 'string', maxLength: 500, description: '为什么会产生这样的体验：是信息缺失、反馈缺失、步骤多余，还是预期不一致' },
      impact: { type: 'string', maxLength: 300, description: '可能对用户或业务造成什么影响。这是判断，用「可能」表述，不要写成已发生的数据。' },
      severity: { type: 'string', enum: [...SEVERITIES], description: 'blocker 主流程走不通；major 明显增加完成成本或造成误解；minor 小瑕疵；info 值得知道的观察' },
      epistemic: { type: 'string', enum: [...EPISTEMIC], description: 'observed 浏览器里真实发生并有记录；judgment 基于观测的体验判断；hypothesis 尚未验证的风险假设' },
      stepIds: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'string', pattern: '^st[0-9]+$' }, description: '作为证据的步骤编号' },
      noteIds: { type: 'array', maxItems: 8, items: { type: 'string', pattern: '^nt[0-9]+$' }, description: '相关的体验观察编号' },
      signalIds: { type: 'array', maxItems: 8, items: { type: 'string', pattern: '^sg[0-9]+$' }, description: '相关的异常信号编号' },
      presentation: { type: 'string', enum: [...PRESENTATIONS], description: '最适合的呈现方式：replay 操作回放（交互问题）；annotation 截图标注（某个画面上的问题）；journey 旅程图谱（流程或路径问题）；perf 性能图表' },
      bugIds: { type: 'array', maxItems: 4, items: { type: 'string', pattern: '^f[0-9]+$' }, description: '如果这个体验问题是由已判定的工程缺陷造成的，填那些缺陷的编号。报告会把它们关联起来展示。' },
      recurrenceOf: { type: 'string', pattern: '^[a-f0-9]{16}$', description: '如果这是历史认知里某条已知问题再次出现，填那条问题的指纹' },
    },
    required: ['title', 'perspective', 'kind', 'summary', 'analysis', 'severity', 'epistemic', 'stepIds'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const { session } = runtime;
    const stepIds = list(input, 'stepIds', 8, 20);
    const missing = stepIds.filter((id) => !session.steps.some((step) => step.id === id));
    if (stepIds.length === 0 || missing.length) {
      throw new Error(L(`证据无效：旅程里没有这些步骤 ${missing.join('、') || '（未提供）'}。请引用真实存在的步骤编号。`, `Invalid evidence: no such steps ${missing.join(', ') || '(none given)'}. Cite step ids that exist.`));
    }
    const noteIds = list(input, 'noteIds', 8, 20).filter((id) => session.notes.some((note) => note.id === id));
    const signals = list(input, 'signalIds', 8, 20)
      .map((id) => session.signals.find((signal) => signal.id === id))
      .filter((signal): signal is NonNullable<typeof signal> => !!signal);

    const evidence: EvidenceRef[] = [
      ...stepIds.map((id) => ({ type: 'step' as const, id })),
      ...noteIds.map((id) => ({ type: 'note' as const, id })),
      ...signals.map((signal) => ({ type: 'signal' as const, id: signal.id, note: signal.message.slice(0, 200) })),
    ];
    const annotations = annotationsFromSignals(session, signals);
    const states = new Set(stepIds.map((id) => session.steps.find((step) => step.id === id)!.toState));
    const fallback: Presentation = annotations.length ? 'annotation' : states.size >= 3 ? 'journey' : 'replay';
    let presentation = oneOf<Presentation>(input, 'presentation', PRESENTATIONS, fallback);
    if (presentation === 'annotation' && annotations.length === 0) presentation = fallback;
    if (presentation === 'perf' && session.perf.length === 0) presentation = fallback;

    const title = requireText(input, 'title', 60, 4);
    const recurrence = text(input, 'recurrenceOf', 16);
    const finding = runtime.addFinding({
      kind: oneOf(input, 'kind', KINDS, 'experience'),
      perspective: oneOf(input, 'perspective', PERSPECTIVES, 'user'),
      title,
      summary: requireText(input, 'summary', 400, 8),
      analysis: requireText(input, 'analysis', 500, 8),
      impact: text(input, 'impact', 300) || undefined,
      severity: oneOf(input, 'severity', SEVERITIES, 'minor'),
      epistemic: oneOf(input, 'epistemic', EPISTEMIC, 'judgment'),
      presentation,
      evidence,
      stepIds,
      annotations,
      causedBy: list(input, 'bugIds', 4, 12).filter((id) => session.findings.some((item) => item.id === id && item.perspective === 'engineering')),
      fingerprintBasis: `experience:${title}`,
      recurrenceOf: recurrence && session.inherited ? recurrence : undefined,
    });
    return { ok: true, findingId: finding.id };
  },
};

export default submitFinding;
