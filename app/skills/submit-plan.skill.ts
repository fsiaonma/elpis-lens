import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { runtimeFromContext } from '../lens/runtime/registry';
import { objects, oneOf, text } from '../lens/runtime/skill-helpers';
import { L } from '../lens/settings';

const PERSPECTIVES = ['user', 'product', 'engineering'] as const;

/** 提交体验计划。计划只是起点，探索中可以通过 add_task 追加。 */
const submitPlan: SkillDefinition = {
  name: 'submit_plan',
  description:
    '提交体验计划：3 到 6 项体验任务，按重要性排序。每项任务是一条真实用户会走的路径或一个要回答的体验问题，不是测试用例。第一项必须是从入口开始的主流程。调用后本轮结束。',
  inputSchema: {
    type: 'object',
    properties: {
      tasks: {
        type: 'array',
        minItems: 1,
        maxItems: 6,
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', maxLength: 80, description: '任务名，动词开头，如「以新用户身份完成一次答题」' },
            intent: { type: 'string', maxLength: 300, description: '这项任务要回答的体验问题' },
            perspective: { type: 'string', enum: [...PERSPECTIVES] },
            priority: { type: 'integer', minimum: 1, maximum: 3, description: '1 最重要' },
          },
          required: ['title', 'intent', 'perspective', 'priority'],
          additionalProperties: false,
        },
      },
    },
    required: ['tasks'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const tasks = objects(input, 'tasks', 6)
      .map((item) => ({
        title: text(item, 'title', 80),
        intent: text(item, 'intent', 300),
        perspective: oneOf(item, 'perspective', PERSPECTIVES, 'user'),
        priority: (Number(item.priority) === 1 ? 1 : Number(item.priority) === 3 ? 3 : 2) as 1 | 2 | 3,
      }))
      .filter((task) => task.title && task.intent);
    if (tasks.length === 0) throw new Error(L('计划里至少要有一项任务', 'The plan needs at least one task'));
    const existing = new Set(runtime.session.tasks.map((task) => task.title));
    const added = tasks.filter((task) => !existing.has(task.title)).map((task) => runtime.addTask({ ...task, origin: 'planner' }));
    runtime.log({ type: 'thought', text: L(`体验计划：${added.map((task) => task.title).join('；')}`, `Plan: ${added.map((task) => task.title).join('; ')}`) });
    runtime.endEpisode();
    return { ok: true, taskIds: added.map((task) => task.id) };
  },
};

export default submitPlan;
