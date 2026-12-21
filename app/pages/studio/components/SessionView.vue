<template>
  <main class="session">
    <div v-if="loadError" class="launch">
      <div class="banner banner--bad">{{ loadError }}</div>
      <p style="margin-top: 14px"><a href="#/" class="btn">{{ t('回到首页', 'Back to home') }}</a></p>
    </div>
    <div v-else-if="!session" class="empty"><span class="spinner" style="display: inline-block"></span></div>

    <template v-else>
      <header class="session__head">
        <div class="session__title">
          <h1>
            {{ session.name }}
            <span class="tag" :class="statusTag">
              <span v-if="running" class="pulse-dot" style="width: 5px; height: 5px; box-shadow: none"></span>
              {{ sessionStatusLabel(session.status) }}
            </span>
            <span v-if="session.mode === 'regression'" class="tag tag--violet">{{ t('回归验证', 'Regression') }}</span>
          </h1>
          <p :title="session.input.url">{{ session.input.url }}</p>
        </div>

        <nav class="phase-rail" :aria-label="t('体验阶段', 'Phases')">
          <template v-for="(phase, index) in session.phases" :key="phase.key">
            <span v-if="index" class="phase-rail__sep"></span>
            <span class="phase-rail__item" :class="`is-${phase.status}`" :title="phase.note || ''">
              <i></i>{{ phaseLabel(phase.key) }}
            </span>
          </template>
        </nav>

        <div class="session__actions">
          <span class="tag mono" :title="t('已用步数 / 步数上限 · 已用 token', 'Actions used / limit · tokens used')">
            {{ session.steps.length }}/{{ session.input.budget.maxSteps }} · {{ compact(session.usage.totalTokens) }} tok
          </span>
          <div class="seg" role="tablist">
            <button type="button" role="tab" :aria-selected="view === 'live'" :class="{ 'is-on': view === 'live' }" @click="view = 'live'">{{ running ? t('实时', 'Live') : t('旅程', 'Journey') }}</button>
            <button type="button" role="tab" :aria-selected="view === 'report'" :class="{ 'is-on': view === 'report' }" :disabled="!session.report" @click="view = 'report'">{{ t('报告', 'Report') }}</button>
          </div>
          <button class="btn btn--s" type="button" @click="traceOpen = true">Trace</button>
          <button v-if="canTakeover" class="btn btn--s" type="button" :disabled="takingOver" :title="t('暂停智能体，由你亲自操作页面（登录、验证码等）', 'Pause the agent and operate the page yourself (login, verification…)')" @click="takeover">
            {{ t('接管', 'Take over') }}
          </button>
          <button v-if="running" class="btn btn--s btn--danger" type="button" :disabled="stopping" @click="stop">
            {{ stopRequested ? t('立即终止', 'Terminate') : t('停止', 'Stop') }}
          </button>
        </div>
      </header>

      <div v-if="banner" class="banner" :class="banner.tone" style="margin: 10px 20px 0; flex: none">
        {{ banner.text }}
        <button v-if="banner.report" type="button" style="color: var(--cyan); margin-left: 8px" @click="view = 'report'">{{ t('查看报告 →', 'Open report →') }}</button>
      </div>

      <div v-show="view === 'live'" class="live">
        <section class="live__col live__col--journey">
          <div class="live__section" style="flex: none; max-height: 46%">
            <header>
              <b>{{ t('旅程', 'Journey') }}</b>
              <span>{{ session.states.length }} {{ t('个状态', 'states') }}</span>
            </header>
            <div class="live__scroll" style="padding-bottom: 4px">
              <JourneyGraph :session="session" :selected-step-id="selectedStepId" :live="running" @select="selectStep" />
            </div>
          </div>
          <div class="live__section" style="flex: 1">
            <header>
              <b>{{ t('体验计划', 'Plan') }}</b>
              <span>{{ tasksDone }}/{{ session.tasks.length }}</span>
            </header>
            <div class="live__scroll">
              <div v-if="!session.tasks.length" class="empty">{{ running ? t('正在理解产品并制定计划…', 'Understanding the product and planning…') : t('没有生成体验计划', 'No plan was produced') }}</div>
              <div v-for="task in session.tasks" :key="task.id" class="task" :class="{ 'is-running': task.status === 'running' }">
                <span class="task__state" :class="`is-${task.status}`" :title="taskStatusLabel(task.status)">{{ taskMark(task.status) }}</span>
                <div class="task__body">
                  <div class="task__title">
                    {{ task.title }}
                    <span v-if="task.origin !== 'planner'" class="tag tag--violet" :title="task.reason || ''">{{ originLabel(task.origin) }}</span>
                  </div>
                  <div class="task__text" :title="task.outcome || task.intent">{{ task.outcome || task.intent }}</div>
                  <div v-if="task.stepIds.length" class="tagrow" style="margin-top: 5px">
                    <button type="button" class="step-chip" @click="selectStep(task.stepIds[0])">{{ t(`${task.stepIds.length} 步`, `${task.stepIds.length} steps`) }}</button>
                    <span class="dim" style="font-size: 11px">{{ taskStatusLabel(task.status) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="live__col live__col--stage">
          <DeviceStage :session="session" :frame="frame" :selected-step-id="selectedStepId" :running="running" :last-event="lastEvent" @select="selectStep" @inspect="inspectId = $event" />
        </section>

        <section class="live__col">
          <div class="tabs" role="tablist">
            <button type="button" role="tab" :aria-selected="tab === 'feed'" :class="{ 'is-on': tab === 'feed' }" @click="tab = 'feed'">{{ t('过程', 'Activity') }}</button>
            <button type="button" role="tab" :aria-selected="tab === 'findings'" :class="{ 'is-on': tab === 'findings' }" @click="tab = 'findings'">
              {{ t('发现', 'Findings') }}<em v-if="insightCount">{{ insightCount }}</em>
            </button>
            <button type="button" role="tab" :aria-selected="tab === 'know'" :class="{ 'is-on': tab === 'know' }" @click="tab = 'know'">{{ t('产品认知', 'Understanding') }}</button>
          </div>

          <div v-show="tab === 'feed'" ref="feedEl" class="live__scroll" style="padding-top: 8px" @scroll="onFeedScroll">
            <div v-if="!events.length" class="empty">{{ t('还没有动静', 'Nothing yet') }}</div>
            <div class="feed">
              <div
                v-for="event in events"
                :key="event.id"
                class="feed__item"
                :class="[`t-${event.type}`, `l-${event.level || 'info'}`, { 'is-clickable': !!event.stepId, 'is-on': event.stepId && event.stepId === selectedStepId }]"
                :role="event.stepId ? 'button' : null"
                :tabindex="event.stepId ? 0 : null"
                @click="event.stepId && selectStep(event.stepId)"
                @keydown.enter="event.stepId && selectStep(event.stepId)"
              >
                <span class="feed__icon" aria-hidden="true">{{ eventIcon(event) }}</span>
                <div>
                  <div class="feed__text">{{ event.type === 'phase' ? phaseLabel(event.phase) + (event.text ? ' · ' + event.text : '') : event.text }}</div>
                  <div v-if="event.type !== 'phase'" class="feed__meta">
                    <span class="mono">{{ clock(event.at) }}</span>
                    <span v-if="event.agent">{{ agentLabel(event.agent) }}</span>
                    <span v-if="event.type === 'thought'">{{ t('决策', 'decision') }}</span>
                    <span v-else-if="event.type === 'note'">{{ t('体验感受', 'experience note') }}</span>
                    <span v-else-if="event.type === 'guard'">{{ t('程序护栏', 'guard') }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div v-show="tab === 'findings'" class="live__scroll" style="padding-top: 12px">
            <div v-if="!insightCount" class="empty">
              {{ running ? t('体验过程中的感受和发现会出现在这里', 'Notes and findings will appear here as the session runs') : t('这次体验没有形成发现', 'This session produced no findings') }}
            </div>
            <button v-for="finding in session.findings" :key="finding.id" type="button" class="mini-finding" @click="openFinding(finding)">
              <span class="tagrow">
                <span class="tag" :class="{ 'tag--bad': finding.severity === 'blocker', 'tag--warn': finding.severity === 'major' }">{{ severityLabel(finding.severity) }}</span>
                <span class="tag">{{ kindLabel(finding.kind) }}</span>
                <span v-if="finding.bugClass" class="tag" :class="finding.bugClass === 'confirmed' ? 'tag--bad' : 'tag--dashed'">{{ bugClassLabel(finding.bugClass) }}</span>
                <span v-else class="tag tag--line">{{ epistemicLabel(finding.epistemic) }}</span>
              </span>
              <b>{{ finding.title }}</b>
              <p>{{ finding.summary }}</p>
            </button>
            <template v-if="session.notes.length">
              <div class="live__section" style="margin: 6px -12px 0"><header><b>{{ t('途中的体验感受', 'Notes along the way') }}</b><span>{{ session.notes.length }}</span></header></div>
              <button v-for="note in session.notes" :key="note.id" type="button" class="mini-finding" @click="selectStep(note.stepId)">
                <span class="tagrow">
                  <span class="tag tag--violet">{{ feelingLabel(note.feeling) }}</span>
                  <span class="tag">{{ perspectiveLabel(note.perspective) }}</span>
                </span>
                <p style="margin-top: 6px; color: var(--text-2)">{{ note.observation }}</p>
              </button>
            </template>
          </div>

          <div v-show="tab === 'know'" class="live__scroll" style="padding-top: 12px">
            <div class="know">
              <div v-if="session.inherited && session.inherited.sessions" class="banner banner--info">
                {{ t(`继承了此前 ${session.inherited.sessions} 次体验的认知，其中 ${session.inherited.openFindings} 条问题尚未解决。`, `Inherited memory from ${session.inherited.sessions} earlier session(s); ${session.inherited.openFindings} issue(s) still open.`) }}
                <ul v-if="session.inherited.notes?.length" style="margin-top: 6px">
                  <li v-for="(item, index) in session.inherited.notes.slice(0, 6)" :key="index">{{ item }}</li>
                </ul>
              </div>
              <div v-if="!session.understanding" class="empty">{{ running ? t('正在形成产品认知…', 'Forming an understanding…') : t('没有形成产品认知', 'No understanding was formed') }}</div>
              <template v-else>
                <div>
                  <h4>{{ session.understanding.productType }}</h4>
                  <p class="know__summary">{{ session.understanding.summary }}</p>
                </div>
                <div v-for="group in knowGroups" :key="group.title">
                  <h4>{{ group.title }}</h4>
                  <ul>
                    <li v-for="(item, index) in group.items" :key="index">
                      <span class="tag" :class="basisTag(item.basis)" :title="item.source || ''">{{ basisLabel(item.basis) }}</span>
                      <span>{{ item.text }}<small v-if="item.sub">{{ item.sub }}</small></span>
                    </li>
                  </ul>
                </div>
                <div v-if="session.understanding.unknowns.length">
                  <h4>{{ t('体验开始前无法判断的部分', 'What could not be judged before exploring') }}</h4>
                  <ul>
                    <li v-for="(item, index) in session.understanding.unknowns" :key="index"><span class="tag tag--dashed">?</span><span>{{ item }}</span></li>
                  </ul>
                </div>
              </template>
              <div v-if="session.boundaries.length">
                <h4>{{ t('分析边界', 'Boundaries') }}</h4>
                <ul class="bounds">
                  <li v-for="(item, index) in session.boundaries" :key="index">{{ item }}</li>
                </ul>
              </div>
            </div>
          </div>
        </section>
      </div>

      <ReportView
        v-if="session.report"
        v-show="view === 'report'"
        ref="reportEl"
        :session="session"
        :busy="running"
        @inspect="inspectId = $event"
        @changed="refresh"
        @resumed="resumed"
      />

      <StepInspector v-if="inspectStep" :session="session" :step="inspectStep" @close="inspectId = ''" @finding="jumpToFinding" />
      <TraceDrawer v-if="traceOpen" :session="session" @close="traceOpen = false" />
    </template>
  </main>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { fetchEvents, fetchSession, openStream, stopSession, takeoverSession } from '../lib/api';
import {
  agentLabel,
  basisLabel,
  bugClassLabel,
  clock,
  compact,
  epistemicLabel,
  feelingLabel,
  kindLabel,
  perspectiveLabel,
  phaseLabel,
  sessionStatusLabel,
  severityLabel,
  taskStatusLabel,
} from '../lib/format';
import { t } from '../lib/i18n';
import DeviceStage from './DeviceStage.vue';
import JourneyGraph from './JourneyGraph.vue';
import ReportView from './ReportView.vue';
import StepInspector from './StepInspector.vue';
import TraceDrawer from './TraceDrawer.vue';

const props = defineProps({ sessionId: { type: String, required: true }, config: Object });

const session = ref(null);
const loadError = ref('');
const events = ref([]);
const frame = ref(null);
const view = ref('live');
const tab = ref('feed');
const selectedStepId = ref('');
const inspectId = ref('');
const traceOpen = ref(false);
const stopping = ref(false);
const stopRequested = ref(false);
const reportEl = ref(null);

const running = computed(() => session.value?.status === 'running' || session.value?.status === 'queued');
const lastEvent = computed(() => {
  for (let index = events.value.length - 1; index >= 0; index -= 1) {
    const event = events.value[index];
    if (event.type === 'thought' || event.type === 'action' || event.type === 'result' || event.type === 'system' || event.type === 'guard') return event;
  }
  return null;
});
const inspectStep = computed(() => session.value?.steps.find((step) => step.id === inspectId.value));
const tasksDone = computed(() => session.value.tasks.filter((task) => task.status === 'done' || task.status === 'partial').length);
const insightCount = computed(() => session.value.findings.length + session.value.notes.length);
const statusTag = computed(() => ({ running: 'tag--cyan', queued: 'tag--cyan', completed: 'tag--ok', failed: 'tag--bad', stopped: 'tag--warn' })[session.value.status] || '');

const banner = computed(() => {
  const s = session.value;
  if (s.status === 'failed') return { tone: 'banner--bad', text: s.error || t('体验失败', 'The session failed'), report: !!s.report && view.value !== 'report' };
  if (s.status === 'stopped') return { tone: 'banner--warn', text: s.error || t('体验已停止', 'The session was stopped'), report: !!s.report && view.value !== 'report' };
  if (s.mock && view.value === 'live') {
    return { tone: 'banner--warn', text: t('离线脚本模式：操作和证据是真实的，判断和建议是模板文字。', 'Offline scripted mode: actions and evidence are real; judgments and suggestions are templated.') };
  }
  return null;
});

const knowGroups = computed(() => {
  const u = session.value.understanding;
  return [
    { title: t('产品目标', 'Goals'), items: u.goals },
    { title: t('目标用户', 'Audience'), items: u.audience },
    { title: t('功能模块', 'Modules'), items: u.modules.map((item) => ({ text: item.name, sub: item.purpose, basis: item.basis })) },
    { title: t('核心流程', 'Core flows'), items: u.flows.map((item) => ({ text: item.name, sub: item.steps.join(' → '), basis: item.basis })) },
    { title: t('预期行为', 'Expected behaviour'), items: u.expectedBehaviors },
  ].filter((group) => group.items.length);
});

const basisTag = (basis) => ({ fact: 'tag--cyan', stated: 'tag--ok', inferred: 'tag--dashed' })[basis] || '';
const taskMark = (status) => ({ done: '✓', partial: '~', blocked: '!', skipped: '' })[status] || '';
const originLabel = (origin) => ({ explorer: t('途中追加', 'Added on the way'), memory: t('来自历史认知', 'From memory'), user: t('用户追加', 'Added by user') })[origin] || origin;
const eventIcon = (event) => ({ phase: '◆', thought: '思', action: '▸', result: '·', note: '感', finding: '✦', task: '✓', system: '·', guard: '!', error: '×' })[event.type] || '·';

function selectStep(id) {
  selectedStepId.value = id || '';
  if (id && view.value !== 'live') view.value = 'live';
}

function openFinding(finding) {
  if (session.value.report) {
    view.value = 'report';
    nextTick(() => reportEl.value?.focus(finding.id));
  } else if (finding.stepIds[0]) {
    selectStep(finding.stepIds[0]);
  }
}

function jumpToFinding(id) {
  inspectId.value = '';
  const finding = session.value.findings.find((item) => item.id === id);
  if (finding) openFinding(finding);
}

/* ───── data ───── */

let closeStream = null;
let alive = true;

function addEvent(event) {
  if (events.value.some((item) => item.id === event.id)) return;
  events.value.push(event);
  if (events.value.length > 800) events.value.splice(0, events.value.length - 800);
}

async function refresh() {
  try {
    session.value = await fetchSession(props.sessionId);
  } catch (error) {
    if (!session.value) loadError.value = error.message;
  }
}

function connect() {
  closeStream?.();
  closeStream = openStream(props.sessionId, {
    sync: (data) => {
      const wasRunning = running.value;
      session.value = data;
      if (wasRunning && !running.value) finished();
    },
    activity: addEvent,
    frame: (data) => (frame.value = data),
    done: async () => {
      await refresh();
      finished();
    },
  });
}

let finishedOnce = false;
function finished() {
  if (finishedOnce || !alive) return;
  finishedOnce = true;
  stopRequested.value = false;
  selectedStepId.value = '';
  // The report is what the run was for: show it as soon as it exists.
  if (session.value?.report && session.value.status === 'completed') view.value = 'report';
}

async function resumed() {
  finishedOnce = false;
  view.value = 'live';
  tab.value = 'feed';
  selectedStepId.value = '';
  await refresh();
  connect();
}

/* Human takeover: available while the agent is browsing. */
const takingOver = ref(false);
const canTakeover = computed(() => {
  const s = session.value;
  if (!running.value || s.handoff || s.mode !== 'explore') return false;
  return s.steps.length > 0 && s.phases.some((phase) => ['understand', 'plan', 'explore'].includes(phase.key) && phase.status === 'running');
});
async function takeover() {
  takingOver.value = true;
  try {
    session.value = await takeoverSession(props.sessionId);
  } catch (error) {
    addEvent({ id: `local-${Date.now()}`, at: Date.now(), phase: 'system', type: 'error', text: error.message, level: 'error' });
  } finally {
    takingOver.value = false;
  }
}
// When the agent asks for a person, bring the live picture to the front.
watch(
  () => session.value?.handoff?.since,
  (since) => {
    if (!since) return;
    view.value = 'live';
    selectedStepId.value = '';
  },
);

async function stop() {
  stopping.value = true;
  try {
    await stopSession(props.sessionId, stopRequested.value);
    stopRequested.value = true;
  } catch (error) {
    addEvent({ id: `local-${Date.now()}`, at: Date.now(), phase: 'system', type: 'error', text: error.message, level: 'error' });
  } finally {
    stopping.value = false;
  }
}

/* Keep the feed pinned to the bottom unless the reader scrolled up. */
const feedEl = ref(null);
let pinned = true;
function onFeedScroll() {
  const el = feedEl.value;
  pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
}
watch(
  () => events.value.length,
  async () => {
    if (!pinned) return;
    await nextTick();
    const el = feedEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  },
);

function onKey(event) {
  if (event.key !== 'Escape') return;
  if (inspectId.value) inspectId.value = '';
  else if (traceOpen.value) traceOpen.value = false;
}

onMounted(async () => {
  window.addEventListener('keydown', onKey);
  await refresh();
  if (!session.value || !alive) return;
  try {
    for (const event of await fetchEvents(props.sessionId)) addEvent(event);
  } catch {
    /* history is optional; live events still arrive */
  }
  if (running.value) {
    connect();
  } else {
    finishedOnce = true;
    view.value = session.value.report ? 'report' : 'live';
  }
});

onBeforeUnmount(() => {
  alive = false;
  window.removeEventListener('keydown', onKey);
  closeStream?.();
});
</script>
