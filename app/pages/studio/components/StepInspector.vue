<template>
  <div class="drawer" role="dialog" aria-modal="true" :aria-label="t('步骤证据', 'Step evidence')" @keydown.esc="$emit('close')">
    <div class="drawer__shade" @click="$emit('close')"></div>
    <div class="drawer__body">
      <header class="drawer__head">
        <span class="tag tag--cyan mono">{{ t(`第 ${step.index} 步`, `Step ${step.index}`) }}</span>
        <h3>{{ describeAction(step.action) }}</h3>
        <button ref="closeBtn" class="btn btn--s" type="button" @click="$emit('close')">{{ t('关闭', 'Close') }}</button>
      </header>
      <div class="drawer__scroll">
        <div class="inspect">
          <div class="inspect__shots">
            <AnnotatedShot
              v-if="step.shotBefore"
              :session-id="session.id"
              :file="step.shotBefore"
              :device="session.input.device"
              :viewport="step.viewport"
              :marks="step.action.target?.box ? [{ box: step.action.target.box, label: t('操作位置', 'Action target'), tap: true }] : []"
              :tag="t('操作前', 'Before')"
            />
            <AnnotatedShot :session-id="session.id" :file="step.shot" :device="session.input.device" :viewport="step.viewport" :marks="signalMarks" :tag="t('操作后', 'After')" />
          </div>

          <div class="inspect__info">
            <section>
              <h4>{{ t('这一步', 'This step') }}</h4>
              <dl class="kv">
                <template v-if="step.reason">
                  <dt>{{ t('为什么', 'Why') }}</dt>
                  <dd>{{ step.reason }}</dd>
                </template>
                <template v-if="task">
                  <dt>{{ t('所属任务', 'Task') }}</dt>
                  <dd>{{ task.title }}</dd>
                </template>
                <dt>{{ t('结果', 'Result') }}</dt>
                <dd>
                  <span v-if="step.outcome.blocked" class="tag tag--warn">{{ t('被安全策略拦截', 'Blocked by policy') }}</span>
                  <span v-else-if="!step.outcome.ok" class="tag tag--bad">{{ t('执行失败', 'Failed') }}</span>
                  <span v-else class="tag tag--ok">{{ t('已执行', 'Executed') }}</span>
                  <span v-if="step.outcome.urlChanged" class="tag">{{ t('地址变化', 'URL changed') }}</span>
                  <span v-if="step.outcome.stateChanged" class="tag">{{ t('页面变化', 'Page changed') }}</span>
                  <span v-else-if="step.outcome.ok && !step.outcome.blocked" class="tag">{{ t('页面无变化', 'No page change') }}</span>
                  <span v-if="step.outcome.revisited" class="tag">{{ t('回到已访问状态', 'Revisited state') }}</span>
                </dd>
                <template v-if="step.outcome.blocked || step.outcome.error">
                  <dt>{{ t('说明', 'Detail') }}</dt>
                  <dd>{{ step.outcome.blocked || step.outcome.error }}</dd>
                </template>
                <dt>{{ t('页面', 'Page') }}</dt>
                <dd>{{ step.title || '—' }}<br /><span class="mono dim">{{ step.url }}</span></dd>
                <dt>{{ t('耗时', 'Timing') }}</dt>
                <dd class="mono">
                  {{ duration(step.durationMs) }}
                  <span class="dim">· {{ t('等待稳定', 'settle') }} {{ duration(step.outcome.settleMs) }} · {{ step.outcome.requests }} {{ t('个请求', 'requests') }}</span>
                </dd>
                <dt>{{ t('时间', 'Time') }}</dt>
                <dd class="mono">{{ clock(step.at) }}</dd>
              </dl>
            </section>

            <section v-if="step.outcome.appearedText?.length">
              <h4>{{ t('操作后新出现的文字', 'Text that appeared') }}</h4>
              <div class="rows">
                <div v-for="(text, index) in step.outcome.appearedText" :key="index" class="rows__item">{{ text }}</div>
              </div>
            </section>

            <section v-if="notes.length">
              <h4>{{ t('体验感受（智能体的判断）', 'Experience notes (agent judgment)') }}</h4>
              <div class="rows">
                <div v-for="note in notes" :key="note.id" class="rows__item">
                  <span class="tag tag--violet">{{ feelingLabel(note.feeling) }}</span>
                  <span class="tag">{{ perspectiveLabel(note.perspective) }}</span>
                  <div style="margin-top: 4px">{{ note.observation }}</div>
                  <div v-if="note.impact" class="dim">{{ note.impact }}</div>
                </div>
              </div>
            </section>

            <section v-if="signals.length">
              <h4>{{ t('程序检测到的异常信号', 'Signals detected by the program') }}</h4>
              <div class="rows">
                <div v-for="signal in signals" :key="signal.id" class="rows__item" :class="signal.kind === 'blocked_action' ? 'is-warn' : 'is-bad'">
                  <span class="tag" :class="signal.kind === 'blocked_action' ? 'tag--warn' : 'tag--bad'">{{ signalLabel(signal.kind) }}</span>
                  <div style="margin-top: 4px">{{ signal.message }}</div>
                </div>
              </div>
            </section>

            <section v-if="findings.length">
              <h4>{{ t('引用这一步的发现', 'Findings citing this step') }}</h4>
              <div class="rows">
                <button v-for="finding in findings" :key="finding.id" type="button" class="rows__item" style="text-align: left" @click="$emit('finding', finding.id)">
                  <span class="tag" :class="severityTag(finding.severity)">{{ severityLabel(finding.severity) }}</span>
                  <span class="tag">{{ kindLabel(finding.kind) }}</span>
                  {{ finding.title }}
                </button>
              </div>
            </section>

            <section v-if="consoleRows.length">
              <h4>{{ t('控制台', 'Console') }}</h4>
              <div class="rows">
                <div v-for="row in consoleRows" :key="row.id" class="rows__item mono" :class="row.level === 'warning' ? 'is-warn' : 'is-bad'">
                  {{ row.text }}
                  <div v-if="row.location" class="dim">{{ row.location }}</div>
                </div>
              </div>
            </section>

            <section v-if="networkRows.length">
              <h4>{{ t('网络请求', 'Network') }} <span class="dim">· {{ networkRows.length }}</span></h4>
              <div class="rows">
                <div v-for="row in networkRows" :key="row.id" class="rows__item mono" :class="{ 'is-bad': !row.ok }">
                  <b>{{ row.status ?? (row.failure ? 'ERR' : '—') }}</b> {{ row.method }} {{ clip(row.url, 110) }}
                  <div class="dim">
                    {{ row.resourceType }}<template v-if="row.durationMs != null"> · {{ duration(row.durationMs) }}</template>
                    <template v-if="row.failure"> · {{ row.failure }}</template>
                  </div>
                </div>
              </div>
            </section>

            <section v-if="step.perf">
              <h4>{{ t('加载性能（本次运行环境下测得）', 'Load performance (measured in this run)') }}</h4>
              <dl class="kv mono">
                <template v-for="item in perfItems" :key="item.label">
                  <dt>{{ item.label }}</dt>
                  <dd>{{ item.value }}</dd>
                </template>
              </dl>
            </section>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { clip, clock, describeAction, duration, feelingLabel, kindLabel, perspectiveLabel, severityLabel, signalLabel } from '../lib/format';
import { t } from '../lib/i18n';
import AnnotatedShot from './AnnotatedShot.vue';

const props = defineProps({
  session: { type: Object, required: true },
  step: { type: Object, required: true },
});
defineEmits(['close', 'finding']);

const closeBtn = ref(null);
onMounted(() => closeBtn.value?.focus());

const pick = (list, ids) => {
  const wanted = new Set(ids);
  return list.filter((item) => wanted.has(item.id));
};
const signals = computed(() => pick(props.session.signals, props.step.signalIds));
const notes = computed(() => pick(props.session.notes, props.step.noteIds));
const consoleRows = computed(() => pick(props.session.console, props.step.consoleIds));
// Failed requests first: they are what people open this panel for.
const networkRows = computed(() => pick(props.session.network, props.step.networkIds).sort((a, b) => Number(a.ok) - Number(b.ok)).slice(0, 40));
const task = computed(() => props.session.tasks.find((item) => item.id === props.step.taskId));
const findings = computed(() => props.session.findings.filter((finding) => finding.stepIds.includes(props.step.id)));
const signalMarks = computed(() => signals.value.filter((signal) => signal.box).slice(0, 6).map((signal) => ({ box: signal.box, label: signalLabel(signal.kind) })));

const severityTag = (value) => ({ blocker: 'tag--bad', major: 'tag--warn' })[value] || '';

const perfItems = computed(() => {
  const p = props.step.perf;
  const ms = (value) => (value == null ? null : `${Math.round(value)}ms`);
  return [
    { label: 'TTFB', value: ms(p.ttfbMs) },
    { label: 'FCP', value: ms(p.fcpMs) },
    { label: 'LCP', value: ms(p.lcpMs) },
    { label: 'DOMContentLoaded', value: ms(p.domContentLoadedMs) },
    { label: 'Load', value: ms(p.loadMs) },
    { label: 'CLS', value: p.cls == null ? null : p.cls.toFixed(3) },
    { label: t('长任务', 'Long tasks'), value: p.longTasks == null ? null : `${p.longTasks} (${Math.round(p.longTaskTotalMs || 0)}ms)` },
    { label: t('请求', 'Requests'), value: `${p.requests} · ${Math.round(p.transferBytes / 1024)}KB · ${p.failedRequests} ${t('失败', 'failed')}` },
  ].filter((item) => item.value != null);
});
</script>
