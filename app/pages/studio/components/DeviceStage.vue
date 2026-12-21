<template>
  <div class="stage">
    <div class="stage__space">
      <div class="stage__floor"></div>
      <div class="stage__glow"></div>
      <div class="stage__rig">
        <div v-for="(layer, index) in trail" :key="layer.id" class="trail" :class="[`trail--${index + 1}`, { 'is-desktop': desktop }]" :style="{ backgroundImage: `url(${shotUrl(session.id, layer.shot)})` }"></div>
        <div class="device" :class="{ 'is-desktop': desktop, 'is-replay': mode !== 'live', 'is-handoff': controlling }">
          <div
            ref="screen"
            class="device__screen"
            :tabindex="controlling ? 0 : -1"
            @pointerdown="onPointer('down', $event)"
            @pointermove="onPointer('move', $event)"
            @pointerup="onPointer('up', $event)"
            @pointercancel="onPointer('up', $event)"
            @wheel="onWheel"
            @keydown="onKey"
            @paste="onPaste"
          >
            <img v-if="imageSrc" class="device__img" :src="imageSrc" :alt="caption.title" draggable="false" />
            <div v-else class="device__placeholder">
              {{ running ? t('正在启动浏览器…', 'Starting the browser…') : t('这次体验没有留下页面画面', 'No page image was captured') }}
            </div>

            <span class="device__badge" :class="{ 'is-live': mode === 'live', 'is-replay': mode !== 'live' }">
              <i></i>{{ badge }}
            </span>
            <div v-if="mode === 'live' && perceiving && !calm && !handoff" class="device__scan"></div>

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

    <div v-if="handoff" class="handoff" role="alert">
      <div class="handoff__text">
        <b>{{ t('轮到你了', 'Your turn') }}</b>
        <span>{{ handoffText }}</span>
        <small>{{ t('直接在上面的画面里点击、拖动、输入。输入的内容不会被记录。', 'Click, drag and type directly in the picture above. What you type is not recorded.') }}{{ remaining ? t(` 还有 ${remaining} 无操作将自动继续。`, ` Continues by itself after ${remaining} without input.`) : '' }}</small>
      </div>
      <form class="handoff__type" @submit.prevent="sendText">
        <input v-model="typed" type="text" autocomplete="off" :placeholder="t('中文或验证码可以在这里输入后发送', 'Type here and send (for IME text or codes)')" :aria-label="t('发送文字到页面', 'Send text to the page')" />
        <button class="btn btn--s" type="submit" :disabled="!typed">{{ t('发送', 'Send') }}</button>
      </form>
      <button class="btn btn--primary" type="button" :disabled="resuming" @click="resume">{{ t('我操作完了，继续', 'Done, continue') }}</button>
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
import { resumeSession, sendInputs, shotUrl } from '../lib/api';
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
  if (handoff.value) {
    return { who: t('人工接管', 'Takeover'), title: t('智能体已暂停，等你操作完成', 'The agent is paused until you are done'), sub: '' };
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

/* ───────────── Human takeover ─────────────
 * While session.handoff is set the agent is paused and the live picture accepts
 * input: pointer, wheel and keyboard events are forwarded to the real page. */
const handoff = computed(() => (props.running ? props.session.handoff : null));
const controlling = computed(() => !!handoff.value && mode.value === 'live');
const handoffText = computed(() => {
  const h = handoff.value;
  if (!h) return '';
  if (h.by === 'user') return t('你已接管页面，智能体暂停中。', 'You have taken over; the agent is paused.');
  return t(`智能体需要你来操作：${h.reason}`, `The agent needs you: ${h.reason}`);
});

const screen = ref(null);
const typed = ref('');
const resuming = ref(false);
const now = ref(Date.now());
let clock = 0;
watch(
  handoff,
  (value) => {
    window.clearInterval(clock);
    if (!value) return;
    now.value = Date.now();
    clock = window.setInterval(() => (now.value = Date.now()), 1000);
    nextTick(() => screen.value?.focus({ preventScroll: true }));
  },
  { immediate: true },
);
onBeforeUnmount(() => window.clearInterval(clock));
const remaining = computed(() => {
  const left = Math.max(0, Math.round(((handoff.value?.deadline ?? 0) - now.value) / 1000));
  if (!handoff.value || left > 600) return '';
  return left >= 60 ? t(`${Math.ceil(left / 60)} 分钟`, `${Math.ceil(left / 60)} min`) : t(`${left} 秒`, `${left}s`);
});

// Inputs are sent in order, in small batches.
let queue = [];
let sending = false;
async function flushInputs() {
  if (sending || !queue.length) return;
  sending = true;
  try {
    while (queue.length) {
      const batch = queue.splice(0, 60);
      await sendInputs(props.session.id, batch).catch(() => undefined);
    }
  } finally {
    sending = false;
  }
}
function push(input) {
  // consecutive moves collapse into the latest one while a batch is in flight
  const last = queue[queue.length - 1];
  if (input.type === 'move' && last?.type === 'move' && queue.length > 8) queue[queue.length - 1] = input;
  else queue.push(input);
  flushInputs();
}

/** Pointer position in page pixels. The picture is drawn with object-fit: cover, anchored to the top. */
function pagePoint(event) {
  const frame = props.frame;
  const rect = screen.value?.getBoundingClientRect();
  if (!frame?.w || !frame?.h || !rect?.width) return null;
  const scale = Math.max(rect.width / frame.w, rect.height / frame.h);
  const offsetX = (rect.width - frame.w * scale) / 2;
  return { x: Math.round((event.clientX - rect.left - offsetX) / scale), y: Math.round((event.clientY - rect.top) / scale) };
}

let pressed = false;
let lastMoveAt = 0;
function onPointer(type, event) {
  if (!controlling.value) return;
  const point = pagePoint(event);
  if (!point) return;
  if (type === 'down') {
    if (event.button !== 0) return;
    pressed = true;
    screen.value?.focus({ preventScroll: true });
    screen.value?.setPointerCapture?.(event.pointerId);
  } else if (type === 'move') {
    // hover is only useful on desktop pages; touch pages only care while pressed
    if (!pressed && !desktop.value) return;
    const at = performance.now();
    if (at - lastMoveAt < (pressed ? 16 : 60)) return;
    lastMoveAt = at;
  } else {
    if (!pressed) return;
    pressed = false;
  }
  event.preventDefault();
  push({ type, ...point });
}

function onWheel(event) {
  if (!controlling.value) return;
  const point = pagePoint(event);
  if (!point) return;
  event.preventDefault();
  push({ type: 'wheel', ...point, dy: Math.round(event.deltaY) });
}

const KEYS = ['Enter', 'Backspace', 'Delete', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
function onKey(event) {
  if (!controlling.value || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
  if (KEYS.includes(event.key)) push({ type: 'key', key: event.key });
  else if (event.key.length === 1) push({ type: 'text', text: event.key });
  else return;
  event.preventDefault();
}

function onPaste(event) {
  if (!controlling.value) return;
  const text = event.clipboardData?.getData('text');
  if (!text) return;
  event.preventDefault();
  push({ type: 'text', text });
}

function sendText() {
  if (!typed.value) return;
  push({ type: 'text', text: typed.value });
  typed.value = '';
}

async function resume() {
  resuming.value = true;
  try {
    await flushInputs();
    await resumeSession(props.session.id);
  } catch {
    /* the session moved on by itself; the next sync shows it */
  } finally {
    resuming.value = false;
  }
}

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
