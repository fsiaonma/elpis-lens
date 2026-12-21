import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import type { KnowledgeBasis, KnowledgeItem, ProductUnderstanding } from '../lens/contracts/types';
import { runtimeFromContext } from '../lens/runtime/registry';
import { list, objects, oneOf, requireText, text } from '../lens/runtime/skill-helpers';
import { L } from '../lens/settings';

const BASIS = ['fact', 'stated', 'inferred'] as const;

const knowledgeItem = {
  type: 'object',
  properties: {
    text: { type: 'string', maxLength: 300 },
    basis: { type: 'string', enum: [...BASIS], description: 'fact 页面上直接看到的；stated 用户资料里明确写的；inferred 你的推断' },
    source: { type: 'string', maxLength: 200, description: '依据：页面上的哪句原文、资料的哪一段；推断则写推断理由' },
  },
  required: ['text', 'basis'],
  additionalProperties: false,
};

function items(input: unknown, key: string): KnowledgeItem[] {
  return objects(input, key, 10)
    .map((item) => ({
      text: text(item, 'text', 300),
      basis: oneOf<KnowledgeBasis>(item, 'basis', BASIS, 'inferred'),
      source: text(item, 'source', 200) || undefined,
    }))
    .filter((item) => item.text);
}

/** 提交产品认知。每一条都要标明是事实、明确需求还是推断。 */
const submitUnderstanding: SkillDefinition = {
  name: 'submit_understanding',
  description:
    '提交对这个产品的理解。每一条结论都必须标明依据类型：fact（页面上直接看到）、stated（用户提供的资料里明确写的）、inferred（你的推断）。用户没提供资料时，目标用户和业务目标只能是推断，必须如实标为 inferred，并把无法判断的内容写进 unknowns。调用后本轮结束。',
  inputSchema: {
    type: 'object',
    properties: {
      summary: { type: 'string', maxLength: 400, description: '一两句话说清这是什么页面、让用户做什么' },
      productType: { type: 'string', maxLength: 60, description: '页面类型，如：答题活动、投票活动、年度报告、落地页、问卷' },
      goals: { type: 'array', maxItems: 6, items: knowledgeItem, description: '业务目标' },
      audience: { type: 'array', maxItems: 4, items: knowledgeItem, description: '目标用户' },
      modules: {
        type: 'array',
        maxItems: 10,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', maxLength: 60 },
            purpose: { type: 'string', maxLength: 200 },
            basis: { type: 'string', enum: [...BASIS] },
          },
          required: ['name', 'purpose', 'basis'],
          additionalProperties: false,
        },
        description: '页面上的功能模块',
      },
      flows: {
        type: 'array',
        maxItems: 6,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', maxLength: 60 },
            steps: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 120 } },
            basis: { type: 'string', enum: [...BASIS] },
          },
          required: ['name', 'steps', 'basis'],
          additionalProperties: false,
        },
        description: '预期的用户流程',
      },
      expectedBehaviors: { type: 'array', maxItems: 8, items: knowledgeItem, description: '预期用户会做什么、页面应该如何回应' },
      unknowns: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 200 }, description: '因为缺少资料而无法判断的内容' },
    },
    required: ['summary', 'productType', 'goals', 'modules', 'unknowns'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const hasMaterials = !!(runtime.session.input.goal || runtime.session.input.audience || runtime.session.input.prd || runtime.session.input.designNotes);
    const goals = items(input, 'goals');
    const audience = items(input, 'audience');
    // 用户没给任何资料时，不可能有「明确需求」：模型标成 stated 的一律改回推断
    const downgrade = (item: KnowledgeItem): KnowledgeItem => (!hasMaterials && item.basis === 'stated' ? { ...item, basis: 'inferred' } : item);

    const understanding: ProductUnderstanding = {
      summary: requireText(input, 'summary', 400, 6),
      productType: requireText(input, 'productType', 60, 2),
      goals: goals.map(downgrade),
      audience: audience.map(downgrade),
      modules: objects(input, 'modules', 10)
        .map((item) => ({
          name: text(item, 'name', 60),
          purpose: text(item, 'purpose', 200),
          basis: oneOf<KnowledgeBasis>(item, 'basis', BASIS, 'fact'),
        }))
        .filter((item) => item.name),
      flows: objects(input, 'flows', 6)
        .map((item) => ({
          name: text(item, 'name', 60),
          steps: list(item, 'steps', 8, 120),
          basis: oneOf<KnowledgeBasis>(item, 'basis', BASIS, 'inferred'),
        }))
        .filter((item) => item.name && item.steps.length),
      expectedBehaviors: items(input, 'expectedBehaviors').map(downgrade),
      unknowns: list(input, 'unknowns', 8, 200),
    };
    if (understanding.modules.length === 0) throw new Error(L('至少要列出一个页面上真实存在的功能模块', 'List at least one module that really exists on the page'));

    runtime.session.understanding = understanding;
    runtime.log({ type: 'thought', text: L(`产品认知：${understanding.summary}`, `Understanding: ${understanding.summary}`) });
    runtime.touch();
    runtime.endEpisode();
    return { ok: true };
  },
};

export default submitUnderstanding;
