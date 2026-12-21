<template>
  <article class="block" :class="{ 'is-focus': focused }">
    <div class="block__grid" :class="{ 'is-wide': !hasVisual, 'is-desktop': hasVisual && session.input.device === 'desktop' }">
      <div class="block__text">
        <div>
          <div class="tagrow">
            <span class="tag" :class="kindTag">{{ kindLabel(finding.kind) }}</span>
            <span class="tag" :class="severityTag">{{ severityLabel(finding.severity) }}</span>
            <span class="tag tag--line" :title="epistemicHint(finding.epistemic)">{{ epistemicLabel(finding.epistemic) }}</span>
            <span v-if="finding.bugClass" class="tag" :class="finding.bugClass === 'confirmed' ? 'tag--bad' : 'tag--dashed'">{{ bugClassLabel(finding.bugClass) }}</span>
            <span v-if="finding.verification.status !== 'not_attempted'" class="tag" :class="finding.verification.status === 'reproduced' ? 'tag--cyan' : ''">
              {{ verificationLabel(finding.verification.status) }}
            </span>
            <span v-if="finding.status !== 'open'" class="tag" :class="statusTag">{{ statusLabel(finding.status) }}</span>
          </div>
          <h3 class="block__title">{{ finding.title }}</h3>
        </div>

        <div v-if="finding.expected" class="expect">
          <div>
            <h5>{{ t('预期', 'Expected') }}</h5>
            {{ finding.expected }}
          </div>
          <div>
            <h5>{{ t('实际', 'Actual') }}</h5>
            {{ finding.summary }}
          </div>
        </div>
        <div v-else class="block__part">
          <h5>{{ t('当前体验', 'Current experience') }}</h5>
          <p>{{ finding.summary }}</p>
        </div>

        <div v-if="finding.analysis" class="block__part">
          <h5>{{ t('为什么', 'Why') }}</h5>
          <p>{{ finding.analysis }}</p>
        </div>
        <div v-if="finding.impact" class="block__part">
          <h5>
            {{ t('影响', 'Impact') }}
            <span v-if="finding.epistemic !== 'observed'" class="tag tag--dashed" :title="t('这是对影响的判断，不是测得的用户数据', 'A judgment about impact, not measured user data')">{{ t('判断', 'Judgment') }}</span>
          </h5>
          <p>{{ finding.impact }}</p>
        </div>

        <div v-if="visual === 'repro'" class="block__part">
          <h5>{{ t('复现步骤', 'Steps to reproduce') }}</h5>
          <ol v-if="reproSteps.length" class="repro" style="margin: 0; padding: 0; list-style: none">
            <li v-for="(item, index) in reproSteps" :key="index" class="repro__step" :class="{ 'is-last': index === reproSteps.length - 1, 'is-fail': item.failed }">
              <span>{{ item.label }}<small v-if="item.error" class="dim" style="display: block">{{ item.error }}</small></span>
              <button v-if="item.stepId" type="button" class="step-chip" @click="$emit('inspect', item.stepId)">{{ t('证据', 'Evidence') }}</button>
            </li>
          </ol>
          <p v-else class="dim">{{ t('没有记录到可重放的操作路径。', 'No replayable path was recorded.') }}</p>
        </div>

        <div v-if="lastAttempt || visual === 'repro'" class="repro__result" :class="`is-${finding.verification.status}`">
          <b>{{ verificationLabel(finding.verification.status) }}</b>
          <template v-if="lastAttempt"> · {{ lastAttempt.detail }} <span class="dim mono">{{ clock(lastAttempt.at) }}</span></template>
          <template v-else> · {{ t('这条发现还没有被重放验证过。', 'This finding has not been replayed yet.') }}</template>
        </div>

        <div class="block__evidence">
          <span>{{ t('证据', 'Evidence') }}</span>
          <button v-for="step in evidenceSteps" :key="step.id" type="button" class="step-chip" :title="describeAction(step.action)" @click="$emit('inspect', step.id)">
            {{ t(`第 ${step.index} 步`, `Step ${step.index}`) }}
          </button>
          <span v-for="signal in evidenceSignals" :key="signal.id" class="tag tag--bad" :title="signal.message">{{ signalLabel(signal.kind) }}</span>
          <span v-if="!evidenceSteps.length && !evidenceSignals.length" class="tag tag--dashed">{{ t('没有关联到具体步骤', 'Not linked to a specific step') }}</span>
        </div>
      </div>

      <template v-if="hasVisual">
        <div v-if="visual === 'annotation' && annotated" class="block__visual">
          <AnnotatedShot
            :session-id="session.id"
            :file="annotated.file"
            :device="session.input.device"
            :viewport="annotated.step.viewport"
            :marks="annotated.marks"
            :tag="t(`第 ${annotated.step.index} 步 · 真实页面截图`, `Step ${annotated.step.index} · real screenshot`)"
            :alt="finding.title"
          />
          <div v-if="annotatedSteps.length > 1" class="tagrow">
            <button v-for="(item, index) in annotatedSteps" :key="item.step.id" type="button" class="step-chip" :style="index === shotIndex ? 'border-color: var(--cyan); color: var(--text)' : ''" @click="shotIndex = index">
              {{ t(`第 ${item.step.index} 步`, `Step ${item.step.index}`) }}
            </button>
          </div>
          <button class="step-chip" type="button" style="align-self: flex-start" @click="$emit('inspect', annotated.step.id)">{{ t('查看这一步的全部证据', 'All evidence for this step') }}</button>
        </div>
        <StepPlayer v-else :session="session" :step-ids="playerSteps" :annotations="finding.annotations" @inspect="$emit('inspect', $event)" />
      </template>
    </div>

    <div v-for="cause in causes" :key="cause.id" class="block__sub">
      <header>
        {{ t('由这个工程缺陷造成', 'Caused by this engineering defect') }}
        <span class="tag" :class="cause.bugClass === 'confirmed' ? 'tag--bad' : 'tag--dashed'">{{ bugClassLabel(cause.bugClass) || kindLabel(cause.kind) }}</span>
        <span v-if="cause.verification.status !== 'not_attempted'" class="tag">{{ verificationLabel(cause.verification.status) }}</span>
      </header>
      <button type="button" class="link" @click="$emit('open', cause.id)">{{ cause.title }} →</button>
      <p>{{ cause.summary }}</p>
    </div>

    <div v-if="finding.feedback.length" class="block__sub" style="border-color: var(--line); background: rgba(var(--ink), 0.02)">
      <header>{{ t('人工反馈（已写入长期认知）', 'Human feedback (saved to memory)') }}</header>
      <p v-for="item in finding.feedback" :key="item.id">
        <span class="tag">{{ verdictLabel(item.verdict) }}</span> {{ item.note }} <span class="dim mono">{{ clock(item.at) }}</span>
      </p>
    </div>

    <footer class="block__foot">
      <div class="feedback" role="group" :aria-label="t('对这条发现的反馈', 'Feedback on this finding')">
        <button class="btn btn--s" type="button" :disabled="locked" @click="feedback('agree')">{{ t('认同', 'Agree') }}</button>
        <button class="btn btn--s" type="button" :disabled="locked" @click="feedback('disagree')">{{ t('不认同', 'Disagree') }}</button>
        <button class="btn btn--s" type="button" :disabled="locked" @click="feedback('fixed')">{{ t('已修复', 'Fixed') }}</button>
        <button class="btn btn--s" type="button" :disabled="locked" @click="feedback('wontfix')">{{ t('不处理', "Won't fix") }}</button>
        <button class="btn btn--s btn--ghost" type="button" :disabled="locked" @click="noting = !noting">{{ t('备注', 'Note') }}</button>
      </div>
      <span class="sp"></span>
      <span v-if="error" class="tag tag--bad">{{ error }}</span>
      <button v-if="canVerify" class="btn btn--s" type="button" :disabled="locked" :title="t('在全新的浏览器里把复现路径再走一遍', 'Walk the path again in a fresh browser')" @click="verify">
        <span v-if="verifying" class="spinner"></span>
        {{ verifying ? t('正在重放', 'Replaying') : t('重新验证', 'Re-verify') }}
      </button>
      <button class="btn btn--s" type="button" :aria-expanded="asking" @click="asking = !asking">
        {{ t('追问', 'Ask') }}<template v-if="finding.thread.length"> · {{ finding.thread.length }}</template>
      </button>
    </footer>

    <form v-if="noting" class="ask" @submit.prevent="feedback('note')">
      <div class="ask__form">
        <input v-model="note" type="text" maxlength="500" :placeholder="t('补充背景，例如「这是有意的业务限制」。下次体验会参考', 'Add context, e.g. “this is an intended business limit”. Used in the next run')" />
        <button class="btn" type="submit" :disabled="locked || !note.trim()">{{ t('保存备注', 'Save note') }}</button>
      </div>
    </form>
    <AskThread v-if="asking" :session-id="session.id" :finding-id="finding.id" :thread="finding.thread" :disabled="busy" @changed="$emit('changed')" />
  </article>
</template>

<script setup>
import { computed, ref } from 'vue';
import { sendFindingFeedback, verifyFinding } from '../lib/api';
import { bugClassLabel, clock, describeAction, epistemicHint, epistemicLabel, kindLabel, severityLabel, signalLabel, statusLabel, verificationLabel } from '../lib/format';
import { t } from '../lib/i18n';
import AnnotatedShot from './AnnotatedShot.vue';
import AskThread from './AskThread.vue';
import StepPlayer from './StepPlayer.vue';

const props = defineProps({
  session: { type: Object, required: true },
  finding: { type: Object, required: true },
  /** replay | annotation | repro */
  visual: { type: String, default: 'replay' },
  stepIds: Array,
  /** the session is running: interactions are not available yet */
  busy: Boolean,
  focused: Boolean,
});
const emit = defineEmits(['inspect', 'open', 'changed']);

const stepIndex = computed(() => new Map(props.session.steps.map((step) => [step.id, step])));
const evidenceSteps = computed(() => props.finding.stepIds.map((id) => stepIndex.value.get(id)).filter(Boolean).slice(0, 10));
const evidenceSignals = computed(() => {
  const ids = new Set(props.finding.evidence.filter((item) => item.type === 'signal').map((item) => item.id));
  return props.session.signals.filter((signal) => ids.has(signal.id)).slice(0, 6);
});
const causes = computed(() => (props.finding.causedBy || []).map((id) => props.session.findings.find((item) => item.id === id)).filter(Boolean));
const lastAttempt = computed(() => props.finding.verification.attempts.at(-1));

const playerSteps = computed(() => {
  if (props.visual === 'repro' && props.finding.reproPath?.length) return props.finding.reproPath.filter((id) => stepIndex.value.has(id)).slice(-6);
  const ids = (props.stepIds?.length ? props.stepIds : props.finding.stepIds).filter((id) => stepIndex.value.has(id));
  return ids.slice(0, 8);
});

/* Annotated screenshots: one per step that carries marks. */
const shotIndex = ref(0);
const annotatedSteps = computed(() => {
  const groups = new Map();
  for (const mark of props.finding.annotations) {
    const step = stepIndex.value.get(mark.stepId);
    if (!step) continue;
    const key = `${mark.stepId}:${mark.on}`;
    if (!groups.has(key)) groups.set(key, { step, file: mark.on === 'before' ? step.shotBefore || step.shot : step.shot, marks: [] });
    groups.get(key).marks.push({ box: mark.box, label: mark.label });
  }
  return [...groups.values()].filter((item) => item.file);
});
const annotated = computed(() => annotatedSteps.value[Math.min(shotIndex.value, annotatedSteps.value.length - 1)]);
const hasVisual = computed(() => (props.visual === 'annotation' && !!annotated.value) || playerSteps.value.length > 0);

/* Reproduction path: the replayed attempt when there is one, else the recorded path. */
const reproSteps = computed(() => {
  const attempt = lastAttempt.value;
  if (attempt?.steps.length) {
    return attempt.steps.map((item) => {
      const step = stepIndex.value.get(item.stepId);
      return { stepId: step?.id, label: item.label || (step ? describeAction(step.action) : item.stepId), failed: !item.ok, error: item.error };
    });
  }
  return (props.finding.reproPath || [])
    .map((id) => stepIndex.value.get(id))
    .filter(Boolean)
    .map((step) => ({ stepId: step.id, label: describeAction(step.action), failed: false }));
});

const kindTag = computed(() => ({ bug: 'tag--bad', visual: 'tag--warn', performance: 'tag--warn', experience: 'tag--cyan', product: 'tag--violet' })[props.finding.kind] || '');
const severityTag = computed(() => ({ blocker: 'tag--bad', major: 'tag--warn' })[props.finding.severity] || '');
const statusTag = computed(() => ({ fixed: 'tag--ok', regressed: 'tag--bad', recurring: 'tag--warn' })[props.finding.status] || '');
const verdictLabel = (value) =>
  ({ agree: t('认同', 'Agree'), disagree: t('不认同', 'Disagree'), fixed: t('已修复', 'Fixed'), wontfix: t('不处理', "Won't fix"), note: t('备注', 'Note') })[value] || value;

const asking = ref(props.finding.thread.length > 0);
const noting = ref(false);
const note = ref('');
const error = ref('');
const working = ref(false);
const verifying = ref(false);
const locked = computed(() => props.busy || working.value || verifying.value);
const canVerify = computed(() => !!(props.finding.reproPath?.length || props.finding.stepIds.length || lastAttempt.value));

async function feedback(verdict) {
  if (locked.value) return;
  error.value = '';
  working.value = true;
  try {
    await sendFindingFeedback({ id: props.session.id, findingId: props.finding.id, verdict, note: verdict === 'note' ? note.value : undefined });
    note.value = '';
    noting.value = false;
    emit('changed');
  } catch (err) {
    error.value = err.message;
  } finally {
    working.value = false;
  }
}

async function verify() {
  if (locked.value) return;
  error.value = '';
  verifying.value = true;
  try {
    await verifyFinding({ id: props.session.id, findingId: props.finding.id });
    emit('changed');
  } catch (err) {
    error.value = err.message;
  } finally {
    verifying.value = false;
  }
}
</script>
