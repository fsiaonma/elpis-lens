import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { runtimeFromContext } from '../lens/runtime/registry';
import { oneOf, requireText, text } from '../lens/runtime/skill-helpers';

const PERSPECTIVES = ['user', 'product', 'engineering'] as const;
const FEELINGS = ['smooth', 'delight', 'confusing', 'friction', 'blocked'] as const;

/** 探索过程中就地记下体验感受。它会自动挂到最近一步操作和截图上，成为后续分析的证据。 */
const noteExperience: SkillDefinition = {
  name: 'note_experience',
  description:
    '就地记录一条体验观察：刚才这一步让人感觉顺畅、困惑、有阻力还是被卡住，以及具体看到了什么。它会自动关联到最近一步操作和截图。只记真实看到的现象，不要写建议。好的体验也要记。',
  inputSchema: {
    type: 'object',
    properties: {
      feeling: { type: 'string', enum: [...FEELINGS], description: 'smooth 顺畅；delight 超出预期；confusing 看不懂或不知道下一步；friction 能完成但费劲；blocked 走不下去' },
      perspective: { type: 'string', enum: [...PERSPECTIVES], description: 'user 用户视角；product 产品视角；engineering 工程视角' },
      observation: { type: 'string', maxLength: 500, description: '具体看到了什么。写现象，带上页面上的原文或元素名称。' },
      impact: { type: 'string', maxLength: 300, description: '这可能让用户怎么想、怎么做。这是你的判断，不是已发生的用户行为。' },
      stepId: { type: 'string', pattern: '^st[0-9]+$', description: '关联的步骤编号，不填则关联最近一步' },
    },
    required: ['feeling', 'perspective', 'observation'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const note = runtime.addNote({
      feeling: oneOf(input, 'feeling', FEELINGS, 'friction'),
      perspective: oneOf(input, 'perspective', PERSPECTIVES, 'user'),
      observation: requireText(input, 'observation', 500, 6),
      impact: text(input, 'impact', 300) || undefined,
      stepId: text(input, 'stepId', 20) || undefined,
    });
    return { ok: true, noteId: note.id, stepId: note.stepId };
  },
};

export default noteExperience;
