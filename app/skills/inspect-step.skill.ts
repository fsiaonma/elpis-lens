import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { describeAction, formatOutcome } from '../lens/runtime/format';
import { runtimeFromContext } from '../lens/runtime/registry';
import { LONG_RESULT, requireText } from '../lens/runtime/skill-helpers';
import { L } from '../lens/settings';

/** 回看旅程中的某一步：当时做了什么、页面是什么样、程序采到了哪些证据。 */
const inspectStep: SkillDefinition = {
  name: 'inspect_step',
  description:
    '回看旅程中的某一步：操作、结果、操作后的页面内容、异常信号、请求记录和当时记下的体验观察。下结论前需要核对细节时使用。',
  inputSchema: {
    type: 'object',
    properties: { stepId: { type: 'string', pattern: '^st[0-9]+$', description: '步骤编号，如 st7' } },
    required: ['stepId'],
    additionalProperties: false,
  },
  result: LONG_RESULT,
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const stepId = requireText(input, 'stepId', 20);
    const { session } = runtime;
    const step = session.steps.find((item) => item.id === stepId);
    if (!step) throw new Error(L(`没有步骤 ${stepId}`, `No step ${stepId}`));
    const signals = session.signals.filter((signal) => step.signalIds.includes(signal.id));
    const network = session.network.filter((record) => step.networkIds.includes(record.id));
    const notes = session.notes.filter((note) => step.noteIds.includes(note.id));
    const lines = [
      `${step.id} ${describeAction(step.action)}${step.reason ? ` — ${step.reason}` : ''}`,
      formatOutcome(step, signals),
    ];
    if (network.length) {
      lines.push(L('请求记录:', 'Requests:'));
      network.slice(0, 12).forEach((record) => lines.push(`  ${record.method} ${record.url.slice(0, 160)} → ${record.status ?? record.failure ?? '?'} ${record.durationMs ?? '?'}ms`));
    }
    if (notes.length) {
      lines.push(L('当时的体验观察:', 'Notes taken then:'));
      notes.forEach((note) => lines.push(`  [${note.id} ${note.feeling}] ${note.observation}`));
    }
    if (step.perf) {
      const perf = step.perf;
      lines.push(`${L('加载性能', 'Load performance')}: TTFB ${perf.ttfbMs ?? '?'}ms, FCP ${perf.fcpMs ?? '?'}ms, LCP ${perf.lcpMs ?? '?'}ms, CLS ${perf.cls ?? '?'}, ${perf.requests} ${L('个请求', 'requests')}, ${Math.round(perf.transferBytes / 1024)}KB`);
    }
    lines.push('', L('操作后的页面:', 'Page after the action:'), runtime.digestOf(stepId) ?? L('（没有保存页面内容）', '(no page content saved)'));
    return { step: lines.join('\n') };
  },
};

export default inspectStep;
