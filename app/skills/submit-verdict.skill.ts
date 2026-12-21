import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { runtimeFromContext } from '../lens/runtime/registry';
import { objects, oneOf, requireText, text } from '../lens/runtime/skill-helpers';

const PERSPECTIVES = ['user', 'product', 'engineering'] as const;
const LEVELS = ['smooth', 'rough', 'blocked', 'unknown'] as const;

/** 提交总体结论：产品体验起来怎么样、为什么。调用后本轮结束。 */
const submitVerdict: SkillDefinition = {
  name: 'submit_verdict',
  description:
    '所有发现提交完后，给出总体结论。回答两个问题：这个产品体验起来怎么样（how）、为什么会产生这样的体验（why）。三个视角各给一个定性结论；证据不足的视角填 unknown，不要硬给结论。不要打分，不要编造数据。调用后本轮结束。',
  inputSchema: {
    type: 'object',
    properties: {
      headline: { type: 'string', maxLength: 120, description: '一句话总评，具体，不要套话；一个完整的短句，不超过 40 个字' },
      overall: { type: 'string', maxLength: 500, description: '整体体验的概括：哪里顺、哪里卡' },
      how: { type: 'string', maxLength: 600, description: '产品体验起来怎么样：按真实走过的路径描述' },
      why: { type: 'string', maxLength: 600, description: '为什么会产生这样的体验：归纳根因，引用发现编号' },
      perspectives: {
        type: 'array',
        minItems: 1,
        maxItems: 3,
        items: {
          type: 'object',
          properties: {
            perspective: { type: 'string', enum: [...PERSPECTIVES] },
            level: { type: 'string', enum: [...LEVELS], description: 'smooth 顺畅；rough 有阻力；blocked 受阻；unknown 证据不足' },
            summary: { type: 'string', maxLength: 240 },
          },
          required: ['perspective', 'level', 'summary'],
          additionalProperties: false,
        },
      },
    },
    required: ['headline', 'overall', 'how', 'why', 'perspectives'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    runtime.verdict = {
      headline: requireText(input, 'headline', 120, 4),
      overall: requireText(input, 'overall', 500, 8),
      how: requireText(input, 'how', 600, 8),
      why: requireText(input, 'why', 600, 8),
      perspectives: objects(input, 'perspectives', 4)
        .map((item) => ({
          perspective: oneOf(item, 'perspective', PERSPECTIVES, 'user'),
          level: oneOf(item, 'level', LEVELS, 'unknown'),
          summary: text(item, 'summary', 240),
        }))
        .filter((item) => item.summary)
        // 每个视角只保留一条结论
        .filter((item, index, all) => all.findIndex((other) => other.perspective === item.perspective) === index),
    };
    runtime.endEpisode();
    return { ok: true };
  },
};

export default submitVerdict;
