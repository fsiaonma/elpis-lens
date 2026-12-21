<template>
  <div class="player block__visual">
    <AnnotatedShot
      :session-id="session.id"
      :file="frame?.file"
      :device="session.input.device"
      :viewport="frame?.viewport"
      :marks="marks"
      :tag="frame ? tagOf(frame) : ''"
      :alt="frame ? describeAction(frame.step.action) : ''"
    />
    <div v-if="frame" class="player__cap">
      <b>{{ describeAction(frame.step.action) }}</b>
      <small v-if="frame.side === 'after' && resultOf(frame.step)">{{ resultOf(frame.step) }}</small>
      <small v-else-if="frame.side === 'before' && frame.step.reason">{{ clip(frame.step.reason, 90) }}</small>
    </div>
    <div v-if="frames.length > 1" class="player__ctl">
      <button class="scrub__ctl" type="button" :disabled="pos === 0" :aria-label="t('上一帧', 'Previous')" @click="go(pos - 1)">‹</button>
      <button class="scrub__ctl" type="button" :aria-label="playing ? t('暂停', 'Pause') : t('播放', 'Play')" @click="toggle">{{ playing ? '❙❙' : '▶' }}</button>
      <div class="scrub__track">
        <button
          v-for="(item, index) in frames"
          :key="index"
          type="button"
          class="scrub__dot"
          :class="{ 'is-on': index === pos, 'has-signal': item.side === 'after' && item.step.signalIds.length > 0, 'is-blocked': !!item.step.outcome.blocked }"
          :aria-label="`${index + 1} / ${frames.length}`"
          @click="go(index)"
        ></button>
      </div>
      <button class="scrub__ctl" type="button" :disabled="pos >= frames.length - 1" :aria-label="t('下一帧', 'Next')" @click="go(pos + 1)">›</button>
    </div>
    <button v-if="frame" class="step-chip" type="button" style="align-self: flex-start" @click="$emit('inspect', frame.step.id)">
      {{ t(`查看第 ${frame.step.index} 步的全部证据`, `All evidence for step ${frame.step.index}`) }}
    </button>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { clip, describeAction } from '../lib/format';
import { t } from '../lib/i18n';
import { framesOf } from '../lib/session';
import AnnotatedShot from './AnnotatedShot.vue';

const props = defineProps({
  session: { type: Object, required: true },
  stepIds: { type: Array, default: () => [] },
  annotations: { type: Array, default: () => [] },
  /** open on the last frame: where the problem shows */
  startAtEnd: { type: Boolean, default: true },
});
defineEmits(['inspect']);

const frames = computed(() => framesOf(props.session, props.stepIds, props.annotations));
const pos = ref(0);
const playing = ref(false);
let timer = 0;

watch(
  () => frames.value.length,
  (length) => {
    pos.value = props.startAtEnd ? Math.max(0, length - 1) : 0;
  },
  { immediate: true },
);

const frame = computed(() => frames.value[pos.value]);
const marks = computed(() => {
  const current = frame.value;
  if (!current) return [];
  const list = current.marks.map((mark) => ({ ...mark }));
  if (current.tap) list.push({ box: current.tap, label: t('操作位置', 'Action target'), tap: true });
  return list;
});

const tagOf = (item) => t(`第 ${item.step.index} 步 · ${item.side === 'before' ? '操作前' : '操作后'}`, `Step ${item.step.index} · ${item.side === 'before' ? 'before' : 'after'}`);

function resultOf(step) {
  const o = step.outcome;
  if (o.blocked) return t(`已拦截：${o.blocked}`, `Blocked: ${o.blocked}`);
  if (!o.ok) return t(`执行失败：${o.error || ''}`, `Failed: ${o.error || ''}`);
  if (o.appearedText?.length) return t(`页面新出现：${clip(o.appearedText.join(' / '), 80)}`, `Appeared: ${clip(o.appearedText.join(' / '), 80)}`);
  if (step.action.kind !== 'scroll' && step.action.kind !== 'observe' && !o.stateChanged && !o.urlChanged) return t('页面没有可见变化', 'No visible change on the page');
  return '';
}

function stop() {
  playing.value = false;
  window.clearInterval(timer);
}
function go(index) {
  stop();
  pos.value = Math.max(0, Math.min(frames.value.length - 1, index));
}
function toggle() {
  if (playing.value) return stop();
  if (pos.value >= frames.value.length - 1) pos.value = 0;
  playing.value = true;
  timer = window.setInterval(() => {
    if (pos.value >= frames.value.length - 1) return stop();
    pos.value += 1;
  }, 1500);
}
onBeforeUnmount(stop);
</script>
