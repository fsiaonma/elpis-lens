<template>
  <main class="memory">
    <aside class="memory__list">
      <div v-if="!list.length && loaded" class="empty">
        {{ t('还没有长期认知。完成一次体验后，Lens 会把对产品的认知、发现和你的反馈留在这里，下一次体验会继承它们。', 'No memory yet. After a session, Lens keeps what it learned, what it found and your feedback here; the next session inherits them.') }}
      </div>
      <button v-for="item in list" :key="item.productKey" type="button" :class="{ 'is-on': item.productKey === currentKey }" @click="go(item.productKey)">
        <b>{{ item.name }}</b>
        <small>{{ item.url }}</small>
        <span class="tagrow">
          <span class="tag">{{ item.sessions }} {{ t('次体验', 'sessions') }}</span>
          <span class="tag" :class="{ 'tag--warn': item.open > 0 }">{{ item.open }} {{ t('条未解决', 'open') }}</span>
          <span class="tag">{{ item.learnings }} {{ t('条认知', 'learnings') }}</span>
        </span>
      </button>
    </aside>

    <section v-if="memory" class="memory__detail">
      <header class="memory__head">
        <div style="min-width: 0">
          <h1>{{ memory.name }}</h1>
          <p class="dim mono" style="font-size: 12px; word-break: break-all">{{ memory.url }}</p>
          <p class="dim" style="font-size: 12px">{{ t('最近更新', 'Updated') }} {{ timeAgo(memory.updatedAt) }}</p>
        </div>
        <span class="sp"></span>
        <button class="btn btn--s btn--danger" type="button" @click="removeAll">{{ t('清除这个产品的认知', 'Clear this memory') }}</button>
      </header>

      <div v-if="error" class="banner banner--bad" role="alert">{{ error }}</div>

      <div class="panel memory__card">
        <h2>{{ t('回归验证', 'Regression check') }}</h2>
        <p class="dim" style="font-size: 13px; margin-bottom: 10px">
          {{
            replayable
              ? t(`有 ${replayable} 条问题留有可重放的复现路径。修复后在这里重放，结果会更新它们的状态。`, `${replayable} issue(s) have a replayable path. Replay them after a fix; the result updates their status.`)
              : t('目前没有留有复现路径的问题，无法做回归验证。', 'No issue has a replayable path yet, so there is nothing to regress.')
          }}
        </p>
        <div class="memory__regress">
          <input v-model.trim="regressUrl" type="text" :placeholder="memory.url" :aria-label="t('回归验证的地址', 'Regression URL')" />
          <button class="btn btn--primary" type="button" :disabled="!replayable || acting" @click="regress">{{ t('开始回归', 'Run') }}</button>
        </div>
      </div>

      <div class="panel memory__card">
        <h2>{{ t('沉淀的认知', 'Learnings') }} · {{ memory.learnings.length }}</h2>
        <div v-if="!memory.learnings.length" class="dim" style="font-size: 13px">{{ t('还没有', 'None yet') }}</div>
        <div v-for="item in memory.learnings" :key="item.at" class="memory__learning">
          <span class="tag">{{ learningLabel(item.kind) }}</span>
          <span>{{ item.text }}</span>
          <button type="button" :title="t('删除这条认知，下次体验不再参考', 'Delete; the next session will not use it')" @click="removeLearning(item)">{{ t('删除', 'Delete') }}</button>
        </div>
      </div>

      <div class="panel memory__card">
        <h2>{{ t('已知问题', 'Known issues') }} · {{ memory.findings.length }}</h2>
        <div v-if="!memory.findings.length" class="dim" style="font-size: 13px">{{ t('还没有', 'None yet') }}</div>
        <table v-else class="table">
          <thead>
            <tr>
              <th>{{ t('问题', 'Issue') }}</th>
              <th>{{ t('状态', 'Status') }}</th>
              <th>{{ t('程度', 'Severity') }}</th>
              <th>{{ t('出现次数', 'Seen') }}</th>
              <th>{{ t('可重放', 'Replayable') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in memory.findings" :key="item.fingerprint" class="is-link" @click="goSession(item.lastSeenSession)">
              <td>
                {{ item.title }}
                <div v-for="fb in item.feedback.slice(-2)" :key="fb.id" class="dim" style="font-size: 12px">↳ {{ verdictLabel(fb.verdict) }}{{ fb.note ? `：${fb.note}` : '' }}</div>
              </td>
              <td><span class="tag" :class="statusTag(item.status)">{{ statusLabel(item.status) }}</span></td>
              <td>{{ severityLabel(item.severity) }}</td>
              <td class="mono">{{ item.seenCount }}</td>
              <td>{{ item.repro?.signatures?.length ? '✓' : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="memory.suggestions.length" class="panel memory__card">
        <h2>{{ t('提过的优化方案', 'Proposals made') }} · {{ memory.suggestions.length }}</h2>
        <div class="timeline">
          <button v-for="item in memory.suggestions" :key="`${item.sessionId}:${item.id}`" type="button" class="timeline__item" @click="goSession(item.sessionId)">
            <span class="tag" style="justify-self: start">{{ item.priority }}</span>
            <span>{{ item.title }}</span>
            <span class="dim">{{ item.feedback.length ? verdictLabel(item.feedback.at(-1).verdict) : '' }}</span>
          </button>
        </div>
      </div>

      <div class="panel memory__card">
        <h2>{{ t('体验历史', 'Session history') }}</h2>
        <div class="timeline">
          <button v-for="item in [...memory.sessions].reverse()" :key="item.id" type="button" class="timeline__item" @click="goSession(item.id)">
            <span class="mono dim">{{ new Date(item.at).toLocaleDateString() }}</span>
            <span>
              <span v-if="item.mode === 'regression'" class="tag tag--violet">{{ t('回归', 'Regression') }}</span>
              {{ item.headline || sessionStatusLabel(item.status) }}
            </span>
            <span class="dim mono">{{ item.steps }} {{ t('步', 'steps') }} · {{ item.findings }} {{ t('发现', 'findings') }}</span>
          </button>
        </div>
      </div>
    </section>
    <section v-else-if="list.length" class="empty">{{ error || t('从左侧选择一个产品', 'Pick a product on the left') }}</section>
  </main>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { deleteLearning, deleteMemory, fetchMemory, fetchMemoryList, regressSession } from '../lib/api';
import { sessionStatusLabel, severityLabel, statusLabel, timeAgo } from '../lib/format';
import { t } from '../lib/i18n';

const props = defineProps({ productKey: String, config: Object });

const list = ref([]);
const loaded = ref(false);
const memory = ref(null);
const error = ref('');
const regressUrl = ref('');
const acting = ref(false);

const currentKey = computed(() => props.productKey || list.value[0]?.productKey || '');
const replayable = computed(() => memory.value?.findings.filter((item) => item.status !== 'dismissed' && item.repro?.signatures?.length).length || 0);

const learningLabel = (kind) => ({ product: t('产品', 'Product'), navigation: t('路径', 'Navigation'), pitfall: t('注意', 'Pitfall'), feedback: t('反馈', 'Feedback') })[kind] || kind;
const verdictLabel = (value) =>
  ({ agree: t('认同', 'Agree'), disagree: t('不认同', 'Disagree'), fixed: t('已修复', 'Fixed'), wontfix: t('不处理', "Won't fix"), note: t('备注', 'Note') })[value] || value;
const statusTag = (status) => ({ fixed: 'tag--ok', regressed: 'tag--bad', recurring: 'tag--warn', open: 'tag--cyan' })[status] || '';

const go = (key) => (location.hash = `#/memory/${encodeURIComponent(key)}`);
const goSession = (id) => id && (location.hash = `#/s/${id}`);

async function loadList() {
  try {
    list.value = await fetchMemoryList();
  } catch (err) {
    error.value = err.message;
  } finally {
    loaded.value = true;
  }
}

async function loadMemory(key) {
  error.value = '';
  regressUrl.value = '';
  if (!key) {
    memory.value = null;
    return;
  }
  try {
    memory.value = await fetchMemory(key);
  } catch (err) {
    memory.value = null;
    error.value = err.message;
  }
}

watch(currentKey, loadMemory);

async function removeLearning(item) {
  try {
    memory.value = await deleteLearning(memory.value.productKey, item.at);
    loadList();
  } catch (err) {
    error.value = err.message;
  }
}

async function removeAll() {
  if (!window.confirm(t(`清除「${memory.value.name}」的全部长期认知和保存的测试账号？体验记录不受影响。`, `Clear all memory and saved test credentials for "${memory.value.name}"? Session records are kept.`))) return;
  try {
    await deleteMemory(memory.value.productKey);
    memory.value = null;
    await loadList();
    location.hash = '#/memory';
  } catch (err) {
    error.value = err.message;
  }
}

async function regress() {
  error.value = '';
  acting.value = true;
  try {
    const session = await regressSession({ productKey: memory.value.productKey, url: regressUrl.value || undefined });
    location.hash = `#/s/${session.id}`;
  } catch (err) {
    error.value = err.message;
  } finally {
    acting.value = false;
  }
}

onMounted(async () => {
  await loadList();
  loadMemory(currentKey.value);
});
</script>
