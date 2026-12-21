import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { runtimeFromContext } from '../lens/runtime/registry';
import { oneOf, requireText } from '../lens/runtime/skill-helpers';

const STATUSES = ['done', 'partial', 'blocked'] as const;

/** 结束当前体验任务。调用后这一轮运行随即结束，不需要再输出总结文字。 */
const completeTask: SkillDefinition = {
  name: 'complete_task',
  description:
    '结束当前体验任务并给出结果。任务要回答的问题已经有答案、路径走到头、被拦截无法继续、或预算快用完时调用。调用后这一轮立即结束。',
  inputSchema: {
    type: 'object',
    properties: {
      status: { type: 'string', enum: [...STATUSES], description: 'done 任务目标达成；partial 只完成一部分；blocked 被页面问题或操作范围拦住，走不下去' },
      summary: { type: 'string', maxLength: 500, description: '走了什么路径、结果如何、卡在哪里。只写真实发生的事。' },
    },
    required: ['status', 'summary'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    runtime.episode.outcome = {
      status: oneOf(input, 'status', STATUSES, 'partial'),
      summary: requireText(input, 'summary', 500, 4),
    };
    runtime.endEpisode();
    return { ok: true };
  },
};

export default completeTask;
