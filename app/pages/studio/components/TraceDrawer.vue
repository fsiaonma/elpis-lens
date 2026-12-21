<template>
  <div class="drawer" role="dialog" aria-modal="true" :aria-label="t('Agent 运行轨迹', 'Agent trace')" @keydown.esc="$emit('close')">
    <div class="drawer__shade" @click="$emit('close')"></div>
    <div class="drawer__body" style="width: min(980px, 100%)">
      <header class="drawer__head">
        <h3>{{ t('Agent 运行轨迹（Elpis Trace）', 'Agent trace (Elpis Trace)') }}</h3>
        <span class="tag mono">{{ compact(session.usage.totalTokens) }} tokens · {{ session.usage.llmCalls }} {{ t('次模型调用', 'model calls') }}</span>
        <button ref="closeBtn" class="btn btn--s" type="button" @click="$emit('close')">{{ t('关闭', 'Close') }}</button>
      </header>
      <div class="drawer__scroll">
        <div v-if="!runs.length" class="empty">{{ t('这次体验还没有 Agent 运行记录', 'No agent runs recorded yet') }}</div>
        <div v-else class="trace">
          <div class="trace__runs">
            <button v-for="run in runs" :key="run.runId" type="button" :class="{ 'is-on': run.runId === current }" @click="open(run.runId)">
              {{ agentLabel(run.agent) }}
              <small>{{ phaseLabel(run.phase) }} · {{ clock(run.at) }}<template v-if="run.tokens"> · {{ compact(run.tokens) }} tok</template></small>
            </button>
          </div>
          <div>
            <div v-if="loading" class="empty"><span class="spinner" style="display: inline-block"></span></div>
            <div v-else-if="error" class="banner banner--bad">{{ error }}</div>
            <template v-else-if="trace">
              <div class="trace__step">
                <header><span class="tag tag--cyan">{{ t('输入', 'Input') }}</span></header>
                <pre>{{ text(trace.input) }}</pre>
              </div>
              <div v-for="(step, index) in trace.steps || []" :key="index" class="trace__step">
                <header>
                  <span class="tag" :class="stepTag(step)">{{ step.type }}</span>
                  <b v-if="step.name" class="mono">{{ step.name }}</b>
                  <span v-if="step.error" class="tag tag--bad">{{ t('出错', 'error') }}</span>
                  <span v-if="step.usage?.totalTokens" class="dim mono">{{ compact(step.usage.totalTokens) }} tok</span>
                </header>
                <pre v-if="step.args !== undefined">{{ text(step.args) }}</pre>
                <pre v-if="bodyOf(step)">{{ bodyOf(step) }}</pre>
              </div>
              <div v-if="trace.output" class="trace__step">
                <header><span class="tag tag--violet">{{ t('输出', 'Output') }}</span></header>
                <pre>{{ text(trace.output) }}</pre>
              </div>
            </template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { fetchTrace } from '../lib/api';
import { agentLabel, clock, compact, phaseLabel } from '../lib/format';
import { t } from '../lib/i18n';

const props = defineProps({ session: { type: Object, required: true } });
defineEmits(['close']);

const runs = computed(() => [...props.session.runs].reverse());
const current = ref('');
const trace = ref(null);
const loading = ref(false);
const error = ref('');
const closeBtn = ref(null);

const text = (value) => {
  const raw = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return raw && raw.length > 6000 ? `${raw.slice(0, 6000)}\n… (${raw.length - 6000} more chars)` : raw;
};
const bodyOf = (step) => {
  const value = step.error ?? step.result ?? step.content ?? step.output ?? step.reason;
  return value === undefined || value === null || value === '' ? '' : text(value);
};
const stepTag = (step) => (step.error ? 'tag--bad' : step.type === 'tool' ? 'tag--cyan' : step.type === 'skill' ? 'tag--violet' : step.type === 'guardrail' ? 'tag--warn' : '');

async function open(runId) {
  current.value = runId;
  loading.value = true;
  error.value = '';
  trace.value = null;
  try {
    const data = await fetchTrace(props.session.id, runId);
    if (current.value === runId) trace.value = data;
  } catch (err) {
    error.value = err.message;
  } finally {
    if (current.value === runId) loading.value = false;
  }
}

onMounted(() => {
  closeBtn.value?.focus();
  if (runs.value.length) open(runs.value[0].runId);
});
</script>
