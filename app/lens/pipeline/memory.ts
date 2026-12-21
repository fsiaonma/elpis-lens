import type { Finding, HumanFeedback, MemoryFinding, ProductMemory, RecordedAction, Session } from '../contracts/types';
import type { ExperienceRuntime } from '../runtime/experience-runtime';
import { memoryStore } from '../store/stores';

/**
 * 长期认知（Experience Memory）。
 * 每个产品（站点 + 路径）一份文件：产品认知、探索经验、历史发现、建议和人工反馈。
 * 合并规则是确定性的；模型只负责挑出值得保存的经验（save_learning）。
 */

const MAX_LEARNINGS = 40;
const MAX_FINDINGS = 80;
const MAX_SESSIONS = 30;

export function loadMemory(productKey: string): ProductMemory | null {
  return memoryStore.load(productKey);
}

export function inheritedSummary(memory: ProductMemory | null): Session['inherited'] {
  if (!memory || memory.sessions.length === 0) return undefined;
  return {
    sessions: memory.sessions.length,
    openFindings: memory.findings.filter((finding) => finding.status === 'open' || finding.status === 'recurring' || finding.status === 'regressed').length,
    notes: memory.learnings.slice(-8).map((item) => item.text),
  };
}

/** 把历史状态带到这次的发现上：以前见过的标为再次出现，修过又出现的标为回归。 */
export function applyHistory(session: Session, memory: ProductMemory | null): void {
  if (!memory) return;
  for (const finding of session.findings) {
    const known = memory.findings.find((item) => item.fingerprint === finding.fingerprint);
    if (!known || known.lastSeenSession === session.id) continue;
    finding.firstSeenSession = known.firstSeenSession;
    if (finding.status !== 'open') continue;
    if (known.status === 'fixed') finding.status = 'regressed';
    else if (known.status === 'dismissed') finding.status = 'dismissed';
    else finding.status = 'recurring';
  }
}

/** 保存复现路径：只存操作本身，输入的敏感内容只以密钥名或占位符出现。 */
function reproOf(session: Session, runtime: ExperienceRuntime, finding: Finding): MemoryFinding['repro'] {
  if (!finding.signatures?.length || !finding.stepIds[0]) return undefined;
  const path = runtime.replayPath(finding.reproPath?.at(-1) ?? finding.stepIds[0]);
  if (path.length === 0) return undefined;
  const actions: RecordedAction[] = path.map((step) => {
    const { ref: _ref, ...target } = step.action.target ?? {};
    return { ...step.action, target: step.action.target ? target : undefined };
  });
  return { actions, signatures: finding.signatures };
}

export function mergeMemory(runtime: ExperienceRuntime, previous: ProductMemory | null): ProductMemory {
  const { session } = runtime;
  const now = Date.now();
  const memory: ProductMemory = previous ?? {
    productKey: session.productKey,
    name: session.name,
    url: session.input.url,
    createdAt: now,
    updatedAt: now,
    learnings: [],
    findings: [],
    suggestions: [],
    sessions: [],
  };
  memory.updatedAt = now;
  memory.name = session.name || memory.name;
  if (session.understanding) memory.understanding = session.understanding;

  for (const learning of runtime.learnings) {
    if (memory.learnings.some((item) => item.text === learning.text)) continue;
    memory.learnings.push({ ...learning, at: now, sessionId: session.id });
  }
  memory.learnings = memory.learnings.slice(-MAX_LEARNINGS);

  for (const finding of session.findings) {
    const known = memory.findings.find((item) => item.fingerprint === finding.fingerprint);
    const status = finding.status === 'regressed' || finding.status === 'recurring' ? finding.status : finding.status;
    if (known) {
      if (known.lastSeenSession !== session.id) known.seenCount += 1;
      known.lastSeenSession = session.id;
      known.title = finding.title;
      known.summary = finding.summary.slice(0, 300);
      known.severity = finding.severity;
      known.bugClass = finding.bugClass;
      known.status = status;
      known.repro = reproOf(session, runtime, finding) ?? known.repro;
      for (const feedback of finding.feedback) {
        if (!known.feedback.some((item) => item.id === feedback.id)) known.feedback.push(feedback);
      }
    } else {
      memory.findings.push({
        fingerprint: finding.fingerprint,
        title: finding.title,
        kind: finding.kind,
        severity: finding.severity,
        bugClass: finding.bugClass,
        status,
        firstSeenSession: finding.firstSeenSession ?? session.id,
        lastSeenSession: session.id,
        seenCount: 1,
        summary: finding.summary.slice(0, 300),
        feedback: [...finding.feedback],
        repro: reproOf(session, runtime, finding),
      });
    }
  }
  // 回归验证里确认不再出现的问题
  for (const item of session.report?.regression ?? []) {
    const known = memory.findings.find((finding) => finding.fingerprint === item.fingerprint);
    if (known && item.result === 'not_observed' && known.status !== 'dismissed') known.status = 'fixed';
  }
  memory.findings = memory.findings.slice(-MAX_FINDINGS);

  for (const suggestion of session.suggestions) {
    const known = memory.suggestions.find((item) => item.sessionId === session.id && item.id === suggestion.id);
    if (known) {
      known.title = suggestion.title;
      known.feedback = [...suggestion.feedback];
    } else if (!memory.suggestions.some((item) => item.title === suggestion.title)) {
      memory.suggestions.push({ id: suggestion.id, title: suggestion.title, priority: suggestion.priority, sessionId: session.id, feedback: [...suggestion.feedback] });
    }
  }
  memory.suggestions = memory.suggestions.slice(-60);

  const entry = {
    id: session.id,
    at: session.createdAt,
    mode: session.mode,
    status: session.status,
    headline: session.report?.headline,
    steps: session.steps.length,
    states: session.states.length,
    findings: session.findings.length,
    bugs: session.findings.filter((finding) => finding.perspective === 'engineering').length,
  };
  const index = memory.sessions.findIndex((item) => item.id === session.id);
  if (index >= 0) memory.sessions[index] = entry;
  else memory.sessions.push(entry);
  memory.sessions = memory.sessions.slice(-MAX_SESSIONS);

  memoryStore.save(memory);
  return memory;
}

/** 人工反馈写入长期认知：它会影响下一次体验的分析和建议。 */
export function recordFeedback(
  productKey: string,
  target: { kind: 'finding'; fingerprint: string; title: string } | { kind: 'suggestion'; sessionId: string; id: string; title: string },
  feedback: HumanFeedback,
  sessionId: string,
): void {
  const memory = memoryStore.load(productKey);
  if (!memory) return;
  if (target.kind === 'finding') {
    const known = memory.findings.find((item) => item.fingerprint === target.fingerprint);
    if (known) {
      known.feedback.push(feedback);
      if (feedback.verdict === 'fixed') known.status = 'fixed';
      if (feedback.verdict === 'disagree' || feedback.verdict === 'wontfix') known.status = 'dismissed';
      if (feedback.verdict === 'agree' && known.status === 'dismissed') known.status = 'open';
    }
  } else {
    const known = memory.suggestions.find((item) => item.sessionId === target.sessionId && item.id === target.id);
    if (known) known.feedback.push(feedback);
  }
  if (feedback.note) {
    const label = { agree: '认同', disagree: '不认同', fixed: '已修复', wontfix: '不处理', note: '备注' }[feedback.verdict];
    memory.learnings.push({ kind: 'feedback', text: `人工反馈（${label}）「${target.title.slice(0, 40)}」：${feedback.note.slice(0, 160)}`, at: feedback.at, sessionId });
    memory.learnings = memory.learnings.slice(-MAX_LEARNINGS);
  }
  memory.updatedAt = Date.now();
  memoryStore.save(memory);
}
