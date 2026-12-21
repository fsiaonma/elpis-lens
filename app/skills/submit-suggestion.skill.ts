import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import type { EvidenceRef, WireNode } from '../lens/contracts/types';
import { runtimeFromContext } from '../lens/runtime/registry';
import { list, objects, oneOf, requireText, text } from '../lens/runtime/skill-helpers';
import { L } from '../lens/settings';

const NODE_TYPES = ['header', 'hero', 'text', 'button', 'input', 'card', 'list', 'progress', 'toast', 'image', 'tabs', 'note'] as const;
const TONES = ['primary', 'muted', 'danger', 'default'] as const;
const PRIORITIES = ['P0', 'P1', 'P2'] as const;
const EFFORTS = ['S', 'M', 'L'] as const;

/** 提交一条优化建议。示意稿只能用受控的线框节点，由前端组件渲染。 */
const submitSuggestion: SkillDefinition = {
  name: 'submit_suggestion',
  description:
    '提交一条优化建议。必须对应至少一条已有的发现。方案要具体到页面上的哪个元素怎么改，不要写「优化用户体验」这类空话。expectedValue 是预期，不是成果：不要写具体的转化率、留存率提升数字，除非用户资料里给了基线。可以附一个交互示意（prototype），用线框节点自上而下描述改动后的那一屏，改动的节点标 changed。一次调用提交一条。',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 60, description: '建议的名字，动词开头，如「在答题页顶部加上进度条」' },
      findingIds: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'string', pattern: '^f[0-9]+$' }, description: '这条建议要解决的发现编号' },
      current: { type: 'string', maxLength: 400, description: '当前体验：现在是什么样' },
      analysis: { type: 'string', maxLength: 500, description: '问题分析：为什么现在的做法有问题' },
      proposal: { type: 'string', maxLength: 500, description: '优化方案：总体思路' },
      changes: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', maxLength: 200 }, description: '具体改动点，每条一个可执行的改动' },
      expectedValue: { type: 'string', maxLength: 400, description: '预期价值：改完后期望用户体验有什么变化。用「预期」「有望」表述。' },
      priority: { type: 'string', enum: [...PRIORITIES], description: 'P0 主流程受阻，应立即处理；P1 明显影响体验；P2 锦上添花' },
      effort: { type: 'string', enum: [...EFFORTS], description: '粗略改动量：S 改文案或样式；M 改交互或单个模块；L 改流程或涉及后端。这是粗估。' },
      validation: { type: 'string', maxLength: 400, description: '如何验证方案有效：上线后看什么指标、做什么对比、怎么用 Lens 回归' },
      beforeStepId: { type: 'string', pattern: '^st[0-9]+$', description: '最能代表当前体验的那一步，用它的真实截图做对照' },
      prototype: {
        type: 'object',
        properties: {
          title: { type: 'string', maxLength: 60, description: '示意的是哪一屏' },
          nodes: {
            type: 'array',
            minItems: 2,
            maxItems: 12,
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: [...NODE_TYPES], description: 'header 顶栏；hero 主视觉区；text 一段文字；button 按钮；input 输入框；card 卡片；list 列表；progress 进度条；toast 轻提示；image 图片占位；tabs 标签页；note 设计说明' },
                text: { type: 'string', maxLength: 120 },
                items: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 60 } },
                tone: { type: 'string', enum: [...TONES] },
                changed: { type: 'boolean', description: '这个节点是方案里新增或改动的部分' },
              },
              required: ['type'],
              additionalProperties: false,
            },
          },
          notes: { type: 'string', maxLength: 300, description: '示意稿的补充说明' },
        },
        required: ['title', 'nodes'],
        additionalProperties: false,
      },
    },
    required: ['title', 'findingIds', 'current', 'analysis', 'proposal', 'changes', 'expectedValue', 'priority', 'validation'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const { session } = runtime;
    const findingIds = list(input, 'findingIds', 5, 12);
    const findings = findingIds.map((id) => session.findings.find((finding) => finding.id === id)).filter((finding): finding is NonNullable<typeof finding> => !!finding);
    if (findings.length === 0 || findings.length !== findingIds.length) {
      throw new Error(L(`没有这些发现：${findingIds.join('、')}。可用的编号：${session.findings.map((finding) => finding.id).join('、')}`, `Unknown finding ids: ${findingIds.join(', ')}. Available: ${session.findings.map((finding) => finding.id).join(', ')}`));
    }
    const title = requireText(input, 'title', 60, 4);
    if (session.suggestions.some((item) => item.title === title)) throw new Error(L('已经有同名建议了', 'A suggestion with this title already exists'));

    const evidence: EvidenceRef[] = [];
    for (const finding of findings) {
      for (const ref of finding.evidence) {
        if (evidence.length < 10 && !evidence.some((item) => item.type === ref.type && item.id === ref.id)) evidence.push(ref);
      }
    }
    let beforeStepId: string | undefined = text(input, 'beforeStepId', 20);
    if (!beforeStepId || !session.steps.some((step) => step.id === beforeStepId && step.shot)) {
      beforeStepId = findings.flatMap((finding) => finding.stepIds).find((id) => session.steps.some((step) => step.id === id && step.shot));
    }

    const rawPrototype = (input as Record<string, unknown>).prototype;
    let prototype: { title: string; nodes: WireNode[]; notes?: string } | undefined;
    if (rawPrototype && typeof rawPrototype === 'object') {
      const nodes: WireNode[] = objects(rawPrototype, 'nodes', 12)
        .filter((node) => (NODE_TYPES as readonly string[]).includes(String(node.type)))
        .map((node) => ({
          type: node.type as WireNode['type'],
          text: text(node, 'text', 120) || undefined,
          items: list(node, 'items', 6, 60),
          tone: oneOf(node, 'tone', TONES, 'default'),
          changed: node.changed === true,
        }));
      if (nodes.length >= 2) prototype = { title: text(rawPrototype, 'title', 60) || title, nodes, notes: text(rawPrototype, 'notes', 300) || undefined };
    }

    const suggestion = runtime.addSuggestion({
      findingIds: findings.map((finding) => finding.id),
      title,
      current: requireText(input, 'current', 400, 6),
      evidence,
      analysis: requireText(input, 'analysis', 500, 6),
      proposal: requireText(input, 'proposal', 500, 6),
      changes: list(input, 'changes', 6, 200),
      expectedValue: requireText(input, 'expectedValue', 400, 6),
      priority: oneOf(input, 'priority', PRIORITIES, 'P1'),
      effort: oneOf(input, 'effort', EFFORTS, 'M'),
      validation: requireText(input, 'validation', 400, 6),
      beforeStepId,
      prototype,
    });
    return { ok: true, suggestionId: suggestion.id };
  },
};

export default submitSuggestion;
