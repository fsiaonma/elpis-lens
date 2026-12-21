<template>
  <div ref="scroller" class="report">
    <div class="report__inner">
      <header>
        <div class="report__kicker">
          <span class="tag tag--cyan">{{ session.mode === 'regression' ? t('回归验证报告', 'Regression report') : t('体验报告', 'Experience report') }}</span>
          <span v-if="session.mock" class="tag tag--warn">{{ t('离线脚本模式 · 判断为模板文字', 'Offline scripted mode · templated judgments') }}</span>
          <span v-else class="tag tag--line mono">{{ session.model }}</span>
          <span class="tag">{{ scopeLabel(session.input.scope) }}</span>
          <span class="tag">{{ session.input.device === 'desktop' ? t('桌面', 'Desktop') : t('手机', 'Mobile') }}</span>
          <span v-if="session.rounds" class="tag">{{ t(`已续跑 ${session.rounds} 次`, `Continued ${session.rounds}×`) }}</span>
          <span class="mono">{{ new Date(report.generatedAt).toLocaleString() }}</span>
        </div>
        <h1 class="report__headline">{{ report.headline }}</h1>
        <p class="report__overall">{{ report.overall }}</p>
      </header>

      <div class="stats">
        <span><b>{{ report.coverage.steps }}</b>{{ t('步真实操作', 'real actions') }}</span>
        <span><b>{{ report.coverage.states }}</b>{{ t('个页面状态', 'page states') }}</span>
        <span><b>{{ report.coverage.tasksDone }}/{{ report.coverage.tasksTotal }}</b>{{ t('项任务完成', 'tasks done') }}</span>
        <span><b>{{ session.findings.length }}</b>{{ t('条发现', 'findings') }}</span>
        <span><b>{{ reproduced }}</b>{{ t('条经重放复现', 'reproduced by replay') }}</span>
        <span><b>{{ session.suggestions.length }}</b>{{ t('条优化方案', 'proposals') }}</span>
        <span v-if="report.coverage.blockedActions"><b>{{ report.coverage.blockedActions }}</b>{{ t('次操作被拦截', 'actions blocked') }}</span>
        <span><b>{{ compact(session.usage.totalTokens) }}</b>tokens</span>
      </div>

      <section class="views" :aria-label="t('三个视角的结论', 'Verdict by perspective')">
        <div v-for="view in report.perspectives" :key="view.perspective" class="views__card" :class="`l-${view.level}`">
          <header>
            <span>{{ perspectiveLabel(view.perspective) }}</span>
            <span class="tag" :class="levelTag(view.level)">{{ levelLabel(view.level) }}</span>
          </header>
          <p>{{ view.summary }}</p>
        </div>
      </section>

      <div class="tagrow" style="font-size: 12px; color: var(--text-3)">
        {{ t('读这份报告时请区分：', 'Reading guide:') }}
        <span v-for="key in ['observed', 'judgment', 'hypothesis', 'expectation']" :key="key" class="tag tag--line" :title="epistemicHint(key)">{{ epistemicLabel(key) }}</span>
        <span>{{ t('（把鼠标移到标签上看含义）', '(hover a tag for its meaning)') }}</span>
      </div>

      <h2 class="report__section-title">{{ t('六个问题', 'Six questions') }}</h2>
      <section class="answers">
        <div v-for="(answer, index) in report.answers" :key="answer.key" class="answers__card">
          <h3><i>0{{ index + 1 }}</i>{{ answer.question }}</h3>
          <p>{{ answer.answer }}</p>
          <ul v-if="answer.findingIds.length || answer.suggestionIds.length" style="margin-top: 8px">
            <li v-for="id in answer.findingIds" :key="id">
              <button v-if="findingOf(id)" type="button" class="answers__link" @click="focus(id)">
                <span>{{ findingOf(id).title }}</span>
                <span class="tag" :class="severityTag(findingOf(id).severity)">{{ severityLabel(findingOf(id).severity) }}</span>
              </button>
            </li>
            <li v-for="id in answer.suggestionIds" :key="id">
              <button v-if="suggestionOf(id)" type="button" class="answers__link" @click="focus(id)">
                <span>{{ suggestionOf(id).title }}</span>
                <span class="tag tag--violet">{{ suggestionOf(id).priority }}</span>
              </button>
            </li>
          </ul>
        </div>
      </section>

      <template v-for="group in groups" :key="group.key">
        <h2 class="report__section-title">{{ group.title }}</h2>
        <template v-for="block in group.blocks" :key="block.id">
          <article v-if="block.type === 'regression'" :id="block.id" class="block">
            <div class="block__grid is-wide">
              <div class="block__text">
                <h3 class="block__title" style="margin-top: 0">{{ block.title }}</h3>
                <p class="dim" style="font-size: 13px">
                  {{ t('把长期认知里已知问题的复现路径在全新的浏览器里重放，并比对当时的异常信号。这个过程由程序完成，不调用模型。', 'Known issues were replayed in a fresh browser and compared against their original signals. Done by the program, without the model.') }}
                </p>
                <table v-if="report.regression?.length" class="table">
                  <thead>
                    <tr>
                      <th>{{ t('问题', 'Issue') }}</th>
                      <th>{{ t('此前状态', 'Previously') }}</th>
                      <th>{{ t('这次结果', 'Result') }}</th>
                      <th>{{ t('说明', 'Note') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="item in report.regression" :key="item.fingerprint" :class="{ 'is-link': item.findingId }" @click="item.findingId && focus(item.findingId)">
                      <td>{{ item.title }}</td>
                      <td>{{ statusLabel(item.previousStatus) }}</td>
                      <td><span class="tag" :class="regressionTag(item.result)">{{ regressionLabel(item.result) }}</span></td>
                      <td>{{ item.note }}</td>
                    </tr>
                  </tbody>
                </table>
                <p v-else class="dim">{{ t('没有可重放的历史问题。', 'No replayable historical issues.') }}</p>
              </div>
            </div>
          </article>

          <article v-else-if="block.type === 'journey'" :id="block.id" class="block">
            <div class="block__grid is-wide">
              <div class="block__text">
                <h3 class="block__title" style="margin-top: 0">{{ block.title }}</h3>
                <p class="dim" style="font-size: 13px">
                  {{ t('每块地砖是一个实际到达过的页面状态，连线是真实执行的操作。角标是落在这个状态上的发现数量，红色表示其中有工程缺陷。点击地砖查看到达它的那一步。', 'Each tile is a page state that was actually reached; lines are real actions. Badges count findings on that state, red when they include engineering defects. Click a tile to open the step that reached it.') }}
                </p>
                <JourneyGraph :session="session" roomy :selected-step-id="journeyStep" @select="pickJourney" />
              </div>
            </div>
          </article>

          <article v-else-if="block.type === 'perf'" :id="block.id" class="block">
            <div class="block__grid is-wide">
              <div class="block__text">
                <h3 class="block__title" style="margin-top: 0">{{ block.title }}</h3>
                <PerfChart :snapshots="session.perf" />
                <div v-if="block.findingIds.length" class="block__part">
                  <h5>{{ t('相关发现', 'Related findings') }}</h5>
                  <ul style="list-style: none; padding: 0">
                    <li v-for="id in block.findingIds" :key="id">
                      <button v-if="findingOf(id)" type="button" class="answers__link" @click="detailId = id">
                        <span>{{ findingOf(id).title }}</span>
                        <span class="tag" :class="severityTag(findingOf(id).severity)">{{ severityLabel(findingOf(id).severity) }}</span>
                      </button>
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </article>

          <article v-else-if="block.type === 'table'" :id="block.id" class="block">
            <div class="block__grid is-wide">
              <div class="block__text">
                <h3 class="block__title" style="margin-top: 0">{{ block.title }}</h3>
                <table class="table">
                  <thead>
                    <tr>
                      <th>{{ t('发现', 'Finding') }}</th>
                      <th>{{ t('类型', 'Type') }}</th>
                      <th>{{ t('程度', 'Severity') }}</th>
                      <th>{{ t('性质', 'Nature') }}</th>
                      <th>{{ t('验证', 'Verification') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <template v-for="id in block.findingIds" :key="id">
                      <tr v-if="findingOf(id)" class="is-link" tabindex="0" @click="detailId = id" @keydown.enter="detailId = id">
                        <td>{{ findingOf(id).title }}</td>
                        <td>{{ kindLabel(findingOf(id).kind) }}</td>
                        <td>{{ severityLabel(findingOf(id).severity) }}</td>
                        <td>{{ findingOf(id).bugClass ? bugClassLabel(findingOf(id).bugClass) : epistemicLabel(findingOf(id).epistemic) }}</td>
                        <td>{{ verificationLabel(findingOf(id).verification.status) }}</td>
                      </tr>
                    </template>
                  </tbody>
                </table>
              </div>
            </div>
          </article>

          <SuggestionBlock
            v-else-if="block.type === 'compare' && suggestionOf(block.suggestionId)"
            :id="block.id"
            :session="session"
            :suggestion="suggestionOf(block.suggestionId)"
            :busy="busy"
            :focused="focusId === block.suggestionId"
            @inspect="$emit('inspect', $event)"
            @open="focus"
            @changed="$emit('changed')"
          />

          <FindingBlock
            v-else-if="block.findingId && findingOf(block.findingId)"
            :id="block.id"
            :session="session"
            :finding="findingOf(block.findingId)"
            :visual="block.type"
            :step-ids="block.stepIds"
            :busy="busy"
            :focused="focusId === block.findingId"
            @inspect="$emit('inspect', $event)"
            @open="focus"
            @changed="$emit('changed')"
          />
        </template>
      </template>

      <h2 class="report__section-title">{{ t('分析边界', 'Boundaries of this analysis') }}</h2>
      <ul class="bounds">
        <li v-for="(item, index) in report.boundaries" :key="index">{{ item }}</li>
        <li>{{ t('结束原因：', 'Ended because: ') }}{{ report.coverage.stoppedBy }}</li>
      </ul>

      <template v-if="session.learnings?.length">
        <h2 class="report__section-title">{{ t('这次记住了什么', 'What was remembered') }}</h2>
        <div class="panel memory__card">
          <div v-for="(item, index) in session.learnings" :key="index" class="memory__learning">
            <span class="tag">{{ learningLabel(item.kind) }}</span>
            <span>{{ item.text }}</span>
          </div>
          <p style="margin-top: 10px; font-size: 12.5px">
            <a :href="`#/memory/${encodeURIComponent(session.productKey)}`" style="color: var(--cyan)">{{ t('查看这个产品的长期认知 →', 'Open this product’s memory →') }}</a>
          </p>
        </div>
      </template>

      <h2 class="report__section-title">{{ t('追问整份报告', 'Ask about the report') }}</h2>
      <div class="block">
        <AskThread :session-id="session.id" :thread="session.thread || []" :disabled="busy" style="border-top: 0" @changed="$emit('changed')" />
      </div>

      <h2 class="report__section-title">{{ t('接下来', 'Next') }}</h2>
      <section class="next">
        <div v-if="session.mode === 'explore'" class="next__card">
          <h3>{{ t('继续探索', 'Continue exploring') }}</h3>
          <p>{{ t('在这次体验的基础上追加一段探索。可以指定想看的场景；新的发现会并入这份报告。', 'Add another round on top of this session. Name a scenario if you like; new findings merge into this report.') }}</p>
          <div class="row">
            <input v-model.trim="moreFocus" type="text" maxlength="300" :placeholder="t('想重点看什么（可不填）', 'What to focus on (optional)')" :aria-label="t('继续探索的重点', 'Focus for the next round')" />
            <button class="btn btn--primary" type="button" :disabled="busy || acting" @click="resume">{{ t('继续', 'Continue') }}</button>
          </div>
        </div>
        <div class="next__card">
          <h3>{{ t('回归验证', 'Regression check') }}</h3>
          <p>{{ t('修复后，把已知问题的复现路径重放一遍，看它们是否还在。可以换成修复后的地址（同一页面，查询参数可不同）。', 'After a fix, replay the known issues to see whether they are still there. You may use the fixed build’s URL (same page; the query may differ).') }}</p>
          <div class="row">
            <input v-model.trim="regressUrl" type="text" :placeholder="session.input.url" :aria-label="t('回归验证的地址', 'Regression URL')" />
            <button class="btn" type="button" :disabled="busy || acting" @click="regress">{{ t('开始回归', 'Run') }}</button>
          </div>
        </div>
      </section>
      <div v-if="actionError" class="banner banner--bad" role="alert">{{ actionError }}</div>
    </div>

    <div v-if="detail" class="drawer" role="dialog" aria-modal="true" @keydown.esc="detailId = ''">
      <div class="drawer__shade" @click="detailId = ''"></div>
      <div class="drawer__body" style="width: min(900px, 100%)">
        <header class="drawer__head">
          <h3>{{ detail.title }}</h3>
          <button class="btn btn--s" type="button" @click="detailId = ''">{{ t('关闭', 'Close') }}</button>
        </header>
        <div class="drawer__scroll">
          <FindingBlock
            :session="session"
            :finding="detail"
            :visual="detail.presentation === 'annotation' || detail.presentation === 'repro' ? detail.presentation : 'replay'"
            :busy="busy"
            @inspect="$emit('inspect', $event)"
            @open="focus"
            @changed="$emit('changed')"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, ref } from 'vue';
import { continueSession, regressSession } from '../lib/api';
import {
  bugClassLabel,
  compact,
  epistemicHint,
  epistemicLabel,
  kindLabel,
  levelLabel,
  perspectiveLabel,
  scopeLabel,
  severityLabel,
  statusLabel,
  verificationLabel,
} from '../lib/format';
import { reducedMotion, t } from '../lib/i18n';
import AskThread from './AskThread.vue';
import FindingBlock from './FindingBlock.vue';
import JourneyGraph from './JourneyGraph.vue';
import PerfChart from './PerfChart.vue';
import SuggestionBlock from './SuggestionBlock.vue';

const props = defineProps({
  session: { type: Object, required: true },
  busy: Boolean,
});
const emit = defineEmits(['inspect', 'changed', 'resumed']);

const report = computed(() => props.session.report);
const findingOf = (id) => props.session.findings.find((item) => item.id === id);
const suggestionOf = (id) => props.session.suggestions.find((item) => item.id === id);
const reproduced = computed(() => props.session.findings.filter((item) => item.verification.status === 'reproduced').length);

/* Blocks arrive in the order the backend decided; they are only grouped under headings here. */
const groups = computed(() => {
  const sections = [
    { key: 'regression', title: t('回归验证', 'Regression'), types: ['regression'] },
    { key: 'journey', title: t('体验回放', 'Experience replay'), types: ['journey'] },
    { key: 'findings', title: t('体验洞察与缺陷', 'Insights and defects'), types: ['replay', 'annotation', 'repro'] },
    { key: 'perf', title: t('性能', 'Performance'), types: ['perf'] },
    { key: 'advice', title: t('优化方案', 'Proposals'), types: ['compare'] },
    { key: 'table', title: t('其他发现', 'Other findings'), types: ['table'] },
  ];
  return sections
    .map((section) => ({ ...section, blocks: report.value.blocks.filter((block) => section.types.includes(block.type)) }))
    .filter((section) => section.blocks.length);
});

const levelTag = (level) => ({ smooth: 'tag--ok', rough: 'tag--warn', blocked: 'tag--bad' })[level] || '';
const severityTag = (value) => ({ blocker: 'tag--bad', major: 'tag--warn' })[value] || '';
const regressionLabel = (value) =>
  ({ still_present: t('仍然存在', 'Still present'), not_observed: t('这次没有出现', 'Not observed'), not_covered: t('无法重放', 'Not covered') })[value] || value;
const regressionTag = (value) => ({ still_present: 'tag--bad', not_observed: 'tag--ok' })[value] || 'tag--dashed';
const learningLabel = (kind) => ({ product: t('产品', 'Product'), navigation: t('路径', 'Navigation'), pitfall: t('注意', 'Pitfall'), feedback: t('反馈', 'Feedback') })[kind] || kind;

/* Jump to a finding or suggestion: its own block when it has one, a drawer otherwise. */
const scroller = ref(null);
const focusId = ref('');
const detailId = ref('');
const detail = computed(() => (detailId.value ? findingOf(detailId.value) : null));
let focusTimer = 0;

async function focus(id) {
  const el = scroller.value?.querySelector(`#${CSS.escape(`b_${id}`)}`);
  if (!el) {
    if (findingOf(id)) detailId.value = id;
    return;
  }
  detailId.value = '';
  await nextTick();
  el.scrollIntoView({ behavior: reducedMotion.value ? 'auto' : 'smooth', block: 'start' });
  focusId.value = id;
  window.clearTimeout(focusTimer);
  focusTimer = window.setTimeout(() => (focusId.value = ''), 2400);
}
defineExpose({ focus });

const journeyStep = ref('');
function pickJourney(stepId) {
  journeyStep.value = stepId;
  emit('inspect', stepId);
}

const moreFocus = ref('');
const regressUrl = ref('');
const acting = ref(false);
const actionError = ref('');

async function resume() {
  actionError.value = '';
  acting.value = true;
  try {
    await continueSession({ id: props.session.id, focus: moreFocus.value });
    moreFocus.value = '';
    emit('resumed');
  } catch (err) {
    actionError.value = err.message;
  } finally {
    acting.value = false;
  }
}

async function regress() {
  actionError.value = '';
  acting.value = true;
  try {
    const next = await regressSession({ sessionId: props.session.id, url: regressUrl.value || undefined });
    location.hash = `#/s/${next.id}`;
  } catch (err) {
    actionError.value = err.message;
  } finally {
    acting.value = false;
  }
}
</script>
