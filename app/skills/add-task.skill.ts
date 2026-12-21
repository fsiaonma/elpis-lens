import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { runtimeFromContext } from '../lens/runtime/registry';
import { oneOf, requireText, text } from '../lens/runtime/skill-helpers';
import { L, settings } from '../lens/settings';

const PERSPECTIVES = ['user', 'product', 'engineering'] as const;

/** 探索中发现了计划外值得看的东西：追加一项体验任务，由程序排进队列。 */
const addTask: SkillDefinition = {
  name: 'add_task',
  description:
    '追加一项体验任务。当你在探索中发现了计划里没有、但值得专门体验的入口、流程或异常（比如发现了一个隐藏的二级页面、一个值得换条件再试的表单），用它登记，程序会在当前任务结束后安排。不要为当前任务本身的下一步操作追加任务。',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 80, description: '任务名，动词开头' },
      intent: { type: 'string', maxLength: 300, description: '这项任务要回答什么体验问题' },
      reason: { type: 'string', maxLength: 300, description: '是看到了什么才想追加它' },
      perspective: { type: 'string', enum: [...PERSPECTIVES] },
    },
    required: ['title', 'intent', 'reason'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const limit = settings().explore.maxDynamicTasks;
    if (runtime.dynamicTasksAdded >= limit) {
      throw new Error(L(`本次体验最多追加 ${limit} 项任务，已经用完。把想法写进 complete_task 的总结里。`, `At most ${limit} tasks can be added per session. Put the idea in the complete_task summary.`));
    }
    const title = requireText(input, 'title', 80, 2);
    if (runtime.session.tasks.some((task) => task.title === title)) {
      throw new Error(L('已经有同名任务了', 'A task with this title already exists'));
    }
    runtime.dynamicTasksAdded += 1;
    const task = runtime.addTask({
      title,
      intent: requireText(input, 'intent', 300, 4),
      reason: text(input, 'reason', 300) || undefined,
      perspective: oneOf(input, 'perspective', PERSPECTIVES, 'user'),
      priority: 2,
      origin: 'explorer',
    });
    return { ok: true, taskId: task.id };
  },
};

export default addTask;
