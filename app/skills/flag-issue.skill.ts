import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { runtimeFromContext } from '../lens/runtime/registry';
import { oneOf, requireText, text } from '../lens/runtime/skill-helpers';

const CATEGORIES = ['functional', 'visual', 'content', 'performance', 'business'] as const;

/** 探索时发现疑似缺陷就标记下来，之后由 Bug Detector 复核并尝试复现。 */
const flagIssue: SkillDefinition = {
  name: 'flag_issue',
  description:
    '标记一个疑似缺陷：功能不符合预期、内容错误、显示异常、业务逻辑可疑。程序已经自动记录了脚本报错、接口报错、点击无反应等异常信号，那些不用重复标记；这里记的是程序看不出来、需要理解页面含义才能发现的问题（比如规则写 3 次机会实际只给 1 次、文案前后矛盾、结果页数据不对）。',
  inputSchema: {
    type: 'object',
    properties: {
      category: { type: 'string', enum: [...CATEGORIES] },
      description: { type: 'string', maxLength: 500, description: '问题是什么' },
      expected: { type: 'string', maxLength: 300, description: '按页面上的说明或常理，应该是什么样。说明依据来自哪里。' },
      actual: { type: 'string', maxLength: 300, description: '实际是什么样' },
      stepId: { type: 'string', pattern: '^st[0-9]+$', description: '关联的步骤编号，不填则关联最近一步' },
    },
    required: ['category', 'description', 'actual'],
    additionalProperties: false,
  },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const issue = runtime.addIssue({
      category: oneOf(input, 'category', CATEGORIES, 'functional'),
      description: requireText(input, 'description', 500, 6),
      expected: text(input, 'expected', 300) || undefined,
      actual: text(input, 'actual', 300) || undefined,
      stepId: text(input, 'stepId', 20) || undefined,
    });
    return { ok: true, issueId: issue.id, stepId: issue.stepId };
  },
};

export default flagIssue;
