import type { Annotation, EvidenceRef, Finding, ReplayAttempt, Session, Signal, SignalKind } from '../contracts/types';
import { signalLabel } from '../runtime/format';

/** 发现与证据之间的确定性关联：标注、证据引用、复现状态都由程序从记录里推出来。 */

const VISUAL: SignalKind[] = ['horizontal_overflow', 'small_tap_target', 'clipped_text', 'overlap', 'broken_image'];
const PERF: SignalKind[] = ['slow_request', 'slow_load', 'layout_shift'];
/** 这些信号的位置取自操作前的页面（被点击的元素） */
const ON_BEFORE: SignalKind[] = ['dead_click', 'no_feedback_wait', 'blocked_action'];

export function isVisualSignal(kind: SignalKind): boolean {
  return VISUAL.includes(kind);
}

export function isPerfSignal(kind: SignalKind): boolean {
  return PERF.includes(kind);
}

/** 有位置信息的信号变成截图上的标注框。 */
export function annotationsFromSignals(session: Session, signals: Signal[]): Annotation[] {
  const annotations: Annotation[] = [];
  for (const signal of signals) {
    if (!signal.box || signal.box.w <= 0 || signal.box.h <= 0) continue;
    const step = session.steps.find((item) => item.id === signal.stepId);
    if (!step) continue;
    const before = ON_BEFORE.includes(signal.kind) && !!step.shotBefore;
    if (!before && !step.shot) continue;
    if (annotations.some((item) => item.stepId === signal.stepId && item.box.x === signal.box!.x && item.box.y === signal.box!.y)) continue;
    annotations.push({ stepId: signal.stepId, box: signal.box, label: signalLabel(signal.kind), on: before ? 'before' : 'after' });
  }
  return annotations.slice(0, 6);
}

export function evidenceFromSignals(signals: Signal[]): EvidenceRef[] {
  const refs: EvidenceRef[] = [];
  const seenSteps = new Set<string>();
  for (const signal of signals.slice(0, 8)) {
    refs.push({ type: 'signal', id: signal.id, note: signal.message.slice(0, 200) });
    if (!seenSteps.has(signal.stepId)) {
      seenSteps.add(signal.stepId);
      refs.push({ type: 'step', id: signal.stepId });
    }
    const networkId = signal.detail?.networkId;
    if (typeof networkId === 'string') refs.push({ type: 'network', id: networkId });
  }
  return refs;
}

/** 综合多次重放，给出一条发现的复现状态。 */
export function verificationOf(attempts: ReplayAttempt[]): Finding['verification'] {
  const unique = attempts.filter((attempt, index, list) => list.findIndex((item) => item.id === attempt.id) === index);
  let status: Finding['verification']['status'] = 'not_attempted';
  if (unique.some((attempt) => attempt.outcome === 'reproduced')) status = 'reproduced';
  else if (unique.some((attempt) => attempt.outcome === 'not_reproduced')) status = 'not_reproduced';
  else if (unique.length) status = 'inconclusive';
  return { status, attempts: unique };
}
