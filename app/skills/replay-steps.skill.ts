import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { groupSignals } from '../lens/runtime/format';
import { runtimeFromContext } from '../lens/runtime/registry';
import { text } from '../lens/runtime/skill-helpers';
import { L, settings } from '../lens/settings';

/** 在全新的浏览器里重放到某一步，看问题是否再次出现。 */
const replaySteps: SkillDefinition = {
  name: 'replay_steps',
  description:
    '在一个全新的浏览器上下文里，把到达某一步的操作重放一遍，检查问题是否再次出现。groupId 指定要复现的异常信号组；只给 stepId 时重放到那一步并返回这次观测到的全部信号。程序已经自动重放过主要的信号组，结果在输入里；只有还没验证过、而你认为值得验证的才需要调用。重放次数有上限。',
  inputSchema: {
    type: 'object',
    properties: {
      groupId: { type: 'string', pattern: '^g[0-9]+$', description: '信号组编号，如 g3' },
      stepId: { type: 'string', pattern: '^st[0-9]+$', description: '重放到哪一步；给了 groupId 时可以不填' },
    },
    additionalProperties: false,
  },
  result: { compact: false, maxPayloadLength: 3000 },
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const limit = settings().verify.maxReplays;
    if (runtime.replaysUsed >= limit) {
      throw new Error(L(`本次会话的重放次数已用完（上限 ${limit}）。没验证过的问题请标为 suspected。`, `Replay limit reached (${limit}). Mark unverified issues as suspected.`));
    }
    const groupId = text(input, 'groupId', 12);
    let stepId = text(input, 'stepId', 20);
    const group = groupId ? groupSignals(runtime.session.signals).find((item) => item.id === groupId) : undefined;
    if (groupId && !group) throw new Error(L(`没有信号组 ${groupId}`, `No signal group ${groupId}`));
    if (!stepId && group) stepId = group.stepIds[0]!;
    if (!stepId || !runtime.session.steps.some((step) => step.id === stepId)) {
      throw new Error(L('请提供有效的 groupId 或 stepId', 'Provide a valid groupId or stepId'));
    }
    const attempt = await runtime.replay(stepId, group ? [group.signature] : []);
    if (group) runtime.verifications.set(group.signature, attempt);
    // 顺带记下这次重放里出现的其他已知信号
    const observed = new Set(attempt.signals.map((signal) => signal.signature));
    for (const other of groupSignals(runtime.session.signals)) {
      if (observed.has(other.signature) && runtime.verifications.get(other.signature)?.outcome !== 'reproduced') {
        runtime.verifications.set(other.signature, { ...attempt, outcome: 'reproduced', expectSignature: other.signature });
      }
    }
    return {
      attemptId: attempt.id,
      outcome: group ? attempt.outcome : L('已重放，未指定要复现的信号', 'replayed; no target signal given'),
      detail: attempt.detail,
      replayedSteps: attempt.steps.length,
      signalsObserved: attempt.signals.map((signal) => signal.message.slice(0, 160)),
    };
  },
};

export default replaySteps;
