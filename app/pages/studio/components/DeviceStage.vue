<template>
  <div class="stage">
    <div class="stage__space">
      <div class="stage__floor"></div>
      <div class="stage__glow"></div>
      <div class="stage__rig">
        <div v-for="(layer, index) in trail" :key="layer.id" class="trail" :class="[`trail--${index + 1}`, { 'is-desktop': desktop }]" :style="{ backgroundImage: `url(${shotUrl(session.id, layer.shot)})` }"></div>
        <div class="device" :class="{ 'is-desktop': desktop, 'is-replay': mode !== 'live' }">
          <div class="device__screen">
            <img v-if="imageSrc" class="device__img" :src="imageSrc" :alt="caption.title" />
            <div v-else class="device__placeholder">
              {{ running ? t('正在启动浏览器…', 'Starting the browser…') : t('这次体验没有留下页面画面', 'No page image was captured') }}
            </div>

            <span class="device__badge" :class="{ 'is-live': mode === 'live', 'is-replay': mode !== 'live' }">
              <i></i>{{ badge }}
            </span>
            <div v-if="mode === 'live' && perceiving && !calm" class="device__scan"></div>

            <div class="device__overlay">
              <template v-if="mode === 'step'">
                <div v-for="(mark, index) in stepMarks" :key="`${selectedStep.id}-${index}`" class="mark" :class="{ 'is-low': mark.style.low, 'mark--tap': mark.tap }" :style="mark.style">
                  <span v-if="mark.label">{{ mark.label }}</span>
                </div>
              </template>
              <div v-else-if="tapStyle" :key="tapKey" class="tap" :style="tapStyle"></div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="stage__caption" aria-live="polite">
      <span class="stage__agent">
        <span v-if="running && mode !== 'step'" class="pulse-dot"></span>
        {{ caption.who }}
      </span>
      <div class="stage__say">
        {{ caption.title }}
        <small v-if="caption.sub">{{ caption.sub }}</small>
      </div>
    </div>

    <div v-if="session.steps.length" class="scrub">
      <button class="scrub__ctl" type="button" :disabled="!canPrev" :aria-label="t('上一步', 'Previous step')" @click="move(-1)">‹</button>
      <div ref="track" class="scrub__track">
        <button
          v-for="step in session.steps"
          :key="step.id"
          type="button"
          class="scrub__dot"
          :data-step="step.id"
          :class="{
            'is-on': step.id === selectedStepId,
            'has-note': step.noteIds.length > 0,
            'has-signal': hasIssue(step),
            'is-blocked': !!step.outcome.blocked,
          }"
          :title="`${step.index}. ${describeAction(step.action)}`"
          :aria-label="`${step.index}. ${describeAction(step.action)}`"
          @click="$emit('select', step.id)"
        ></button>
      </div>
      <button class="scrub__ctl" type="button" :disabled="!canNext" :aria-label="t('下一步', 'Next step')" @click="move(1)">›</button>
      <span class="scrub__pos">{{ selectedStep ? selectedStep.index : session.steps.length }} / {{ session.steps.length }}</span>
      <button v-if="selectedStep" class="btn btn--s" type="button" @click="$emit('inspect', selectedStep.id)">{{ t('证据', 'Evidence') }}</button>
      <button v-if="selectedStep" class="btn btn--s btn--ghost" type="button" @click="$emit('select', '')">
        {{ running ? t('回到实时', 'Back to live') : t('回到最后', 'Latest') }}
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { shotUrl } from '../lib/api';
import { agentLabel, clip, describeAction, phaseLabel, signalLabel } from '../lib/format';
import { reducedMotion, t } from '../lib/i18n';
import { boxStyle, centerStyle } from '../lib/session';

const props = defineProps({
  session: { type: Object, required: true },
  /** latest live frame: { image, w, h, source } */
  frame: Object,
  selectedStepId: String,
  running: Boolean,
  /** latest activity event, for the caption */
  lastEvent: Object,
});
const emit = defineEmits(['select', 'inspect']);

const calm = reducedMotion;
const desktop = computed(() => props.session.input.device === 'desktop');
const selectedStep = computed(() => props.session.steps.find((step) => step.id === props.selectedStepId));
const lastStep = computed(() => props.session.steps.at(-1));

/** live: streaming frames · step: a recorded step · still: the last screenshot of a finished session */
const mode = computed(() => {
  if (selectedStep.value) return 'step';
  return props.running && props.frame ? 'live' : 'still';
});

const imageSrc = computed(() => {
  if (mode.value === 'step') return shotUrl(props.session.id, selectedStep.value.shot || selectedStep.value.shotBefore);
  if (mode.value === 'live') return `data:image/jpeg;base64,${props.frame.image}`;
  const shot = [...props.session.steps].reverse().find((step) => step.shot)?.shot;
  if (shot) return shotUrl(props.session.id, shot);
  return props.frame ? `data:image/jpeg;base64,${props.frame.image}` : '';
});

const badge = computed(() => {
  if (mode.value === 'step') return t(`第 ${selectedStep.value.index} 步`, `STEP ${selectedStep.value.index}`);
  if (mode.value === 'live') return props.frame.source === 'replay' ? t('重放验证中', 'REPLAYING') : 'LIVE';
  return t('最后画面', 'LAST FRAME');
});

const perceiving = computed(() => props.running && props.frame?.source !== 'replay' && props.lastEvent?.type !== 'action');

// Earlier page states recede behind the device.
const trail = computed(() => {
  const anchor = selectedStep.value || lastStep.value;
  if (!anchor) return [];
  const states = new Map(props.session.states.map((state) => [state.id, state]));
  const seen = new Set([anchor.toState]);
  const layers = [];
  for (let index = props.session.steps.indexOf(anchor) - 1; index >= 0 && layers.length < 2; index -= 1) {
    const id = props.session.steps[index].toState;
    if (seen.has(id)) continue;
    seen.add(id);
    const shot = states.get(id)?.shot || props.session.steps[index].shot;
    if (shot) layers.push({ id, shot });
  }
  return layers;
});

const stepMarks = computed(() => {
  const step = selectedStep.value;
  if (!step) return [];
  const signals = new Map(props.session.signals.map((signal) => [signal.id, signal]));
  const marks = step.signalIds
    .map((id) => signals.get(id))
    .filter((signal) => signal?.box)
    .slice(0, 5)
    .map((signal) => ({ style: boxStyle(signal.box, step.viewport), label: signalLabel(signal.kind), tap: false }));
  return marks.filter((mark) => mark.style);
});

// A ripple where the agent just acted. It fades on its own after a moment.
const tapKey = ref('');
const tapStyle = ref(null);
let tapTimer = 0;
watch(
  () => lastStep.value?.id,
  (id, previous) => {
    window.clearTimeout(tapTimer);
    const step = lastStep.value;
    if (!id || previous === undefined || !props.running || calm.value || !step?.action?.target?.box) {
      tapStyle.value = null;
      return;
    }
    tapKey.value = id;
    tapStyle.value = centerStyle(step.action.target.box, step.viewport);
    tapTimer = window.setTimeout(() => (tapStyle.value = null), 2200);
  },
  { immediate: true },
);
onBeforeUnmount(() => window.clearTimeout(tapTimer));

const caption = computed(() => {
  const step = selectedStep.value;
  if (step) {
    const o = step.outcome;
    const result = o.blocked
      ? t(`已拦截：${o.blocked}`, `Blocked: ${o.blocked}`)
      : !o.ok
        ? t(`执行失败：${o.error || ''}`, `Failed: ${o.error || ''}`)
        : o.appearedText?.length
          ? t(`页面新出现：${clip(o.appearedText.join(' / '), 90)}`, `Appeared: ${clip(o.appearedText.join(' / '), 90)}`)
          : step.reason || '';
    return { who: t(`第 ${step.index} 步`, `Step ${step.index}`), title: describeAction(step.action), sub: clip(result, 140) };
  }
  if (props.running) {
    const event = props.lastEvent;
    const phase = props.session.phases.find((item) => item.status === 'running');
    return {
      who: event?.agent ? agentLabel(event.agent) : phase ? phaseLabel(phase.key) : 'Lens',
      title: event ? clip(event.text, 150) : t('正在准备', 'Getting ready'),
      sub: phase ? phaseLabel(phase.key) : '',
    };
  }
  const report = props.session.report;
  return {
    who: 'Lens',
    title: report?.headline || props.session.error || t('体验已结束', 'Session ended'),
    sub: t('拖动下方的步骤条回看每一步', 'Use the step bar below to revisit each step'),
  };
});

const hasIssue = (step) => step.signalIds.length > 0 || !step.outcome.ok;

const position = computed(() => (selectedStep.value ? props.session.steps.indexOf(selectedStep.value) : props.session.steps.length));
const canPrev = computed(() => position.value > 0);
const canNext = computed(() => !!selectedStep.value && position.value < props.session.steps.length - 1);
function move(delta) {
  const target = props.session.steps[Math.max(0, Math.min(props.session.steps.length - 1, position.value + delta))];
  if (target) emit('select', target.id);
}

const track = ref(null);
watch(
  () => [props.selectedStepId, props.session.steps.length],
  async () => {
    await nextTick();
    const el = track.value;
    if (!el) return;
    const dot = props.selectedStepId ? el.querySelector(`[data-step="${props.selectedStepId}"]`) : el.lastElementChild;
    dot?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  },
);
</script>
