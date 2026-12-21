import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { runtimeFromContext } from '../lens/runtime/registry';
import { oneOf, requireText } from '../lens/runtime/skill-helpers';
import { L } from '../lens/settings';

const KINDS = ['product', 'navigation', 'pitfall'] as const;

/** 把这次体验里值得下次继承的认知存进长期记忆。 */
const saveLearning: SkillDefinition = {
  name: 'save_learning',
  description:
    '保存一条下次体验这个产品时用得上的认知。product：关于产品本身的事实（流程有几步、入口在哪、有哪些模块）；navigation：怎么到达某个页面或状态的可靠路径；pitfall：探索时踩过的坑（哪个操作会被拦截、哪里容易绕圈、哪个弹窗要先关）。只存这次真实验证过的内容，一条一件事。',
  inputSchema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: [...KINDS] },
      text: { type: 'string', maxLength: 240, description: '一句话，写清楚对象和结论' },
    },
    required: ['kind', 'text'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    if (runtime.learnings.length >= 8) throw new Error(L('本次最多保存 8 条认知，已经存满', 'At most 8 learnings per session'));
    const text = requireText(input, 'text', 240, 8);
    if (runtime.learnings.some((item) => item.text === text)) return { ok: true, duplicate: true };
    runtime.learnings.push({ kind: oneOf(input, 'kind', KINDS, 'product'), text });
    runtime.log({ type: 'thought', text: L(`沉淀认知：${text}`, `Learning saved: ${text}`) });
    return { ok: true, saved: runtime.learnings.length };
  },
};

export default saveLearning;
