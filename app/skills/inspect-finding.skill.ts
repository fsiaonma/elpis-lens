import type { SkillContext, SkillDefinition } from '@fsiaonma/elpis';
import { describeAction } from '../lens/runtime/format';
import { runtimeFromContext } from '../lens/runtime/registry';
import { LONG_RESULT, requireText } from '../lens/runtime/skill-helpers';
import { wrapUntrusted } from '../lens/security/injection';
import { L } from '../lens/settings';

/** 查看一条发现的完整内容和证据链，回答追问时使用。 */
const inspectFinding: SkillDefinition = {
  name: 'inspect_finding',
  description: '查看一条发现的完整内容：结论、证据链（步骤、异常信号、请求）、复现记录、关联的优化建议和人工反馈。回答用户对某条发现的追问前先用它核对。',
  inputSchema: {
    type: 'object',
    properties: { findingId: { type: 'string', pattern: '^f[0-9]+$' } },
    required: ['findingId'],
    additionalProperties: false,
  },
  result: LONG_RESULT,
  async execute(input: unknown, ctx: SkillContext) {
    const runtime = runtimeFromContext(ctx);
    const { session } = runtime;
    const id = requireText(input, 'findingId', 12);
    const finding = session.findings.find((item) => item.id === id);
    if (!finding) throw new Error(L(`没有发现 ${id}`, `No finding ${id}`));
    const lines = [
      `${finding.id} [${finding.kind}/${finding.perspective}/${finding.severity}${finding.bugClass ? `/${finding.bugClass}` : ''}] ${finding.title}`,
      `${L('认知类型', 'Epistemic')}: ${finding.epistemic}`,
      `${L('当前体验', 'Current')}: ${finding.summary}`,
      finding.expected ? `${L('预期', 'Expected')}: ${finding.expected}` : '',
      `${L('分析', 'Analysis')}: ${finding.analysis}`,
      finding.impact ? `${L('影响', 'Impact')}: ${finding.impact}` : '',
      `${L('复现状态', 'Verification')}: ${finding.verification.status}`,
      ...finding.verification.attempts.map((attempt) => `  ${attempt.id} ${attempt.outcome}: ${attempt.detail}`),
      L('证据步骤:', 'Evidence steps:'),
    ].filter(Boolean);
    for (const stepId of finding.stepIds.slice(0, 8)) {
      const step = session.steps.find((item) => item.id === stepId);
      if (!step) continue;
      lines.push(`  ${step.id} ${describeAction(step.action)} @ ${step.url}`);
      for (const signalId of step.signalIds.slice(0, 6)) {
        const signal = session.signals.find((item) => item.id === signalId);
        if (signal) lines.push(`    [${signal.id} ${signal.kind}] ${wrapUntrusted(signal.message.slice(0, 240))}`);
      }
      for (const noteId of step.noteIds.slice(0, 4)) {
        const note = session.notes.find((item) => item.id === noteId);
        if (note) lines.push(`    [${note.id} ${note.feeling}] ${note.observation}`);
      }
    }
    const suggestions = session.suggestions.filter((item) => item.findingIds.includes(finding.id));
    if (suggestions.length) {
      lines.push(L('关联建议:', 'Suggestions:'));
      suggestions.forEach((item) => lines.push(`  ${item.id} [${item.priority}] ${item.title}: ${item.proposal}`));
    }
    if (finding.feedback.length) {
      lines.push(L('人工反馈:', 'Human feedback:'));
      finding.feedback.forEach((item) => lines.push(`  ${item.verdict}${item.note ? `: ${item.note}` : ''}`));
    }
    return { finding: lines.join('\n') };
  },
};

export default inspectFinding;
