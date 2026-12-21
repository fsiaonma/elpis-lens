<template>
  <main class="launch">
    <section class="launch__stage">
      <h1 class="launch__title">Elpis Lens <span class="launch__title-accent">{{ t('体验之镜', 'Experience Studio') }}</span></h1>

      <div v-if="configError" class="banner banner--bad">{{ t('读取服务配置失败：', 'Failed to load configuration: ') }}{{ configError }}</div>
      <div v-else-if="config && !config.llmEnabled" class="banner banner--warn">
        {{
          t(
            '还没有配置模型。请设置环境变量 LLM_API_KEY（以及 LLM_BASE_URL、LLM_MODEL）后重启；也可以用 LENS_MOCK=1 以离线脚本模式试跑整条链路。',
            'No model is configured. Set LLM_API_KEY (and LLM_BASE_URL, LLM_MODEL) and restart, or use LENS_MOCK=1 to try the whole loop with the offline scripted policy.',
          )
        }}
      </div>
      <div v-else-if="config?.mock" class="banner banner--warn">
        {{
          t(
            '当前是离线脚本模式（LENS_MOCK）：浏览器操作和采集到的证据是真实的，但由固定规则驱动，体验判断和建议是模板文字，不是真实洞察。',
            'Offline scripted mode (LENS_MOCK): browser actions and evidence are real, but driven by fixed rules; judgments and suggestions are templated, not real insight.',
          )
        }}
      </div>

      <form class="composer" @submit.prevent="start">
        <input
          ref="urlInput"
          v-model.trim="form.url"
          class="composer__url"
          type="text"
          inputmode="url"
          autocomplete="off"
          spellcheck="false"
          :placeholder="t('粘贴要体验的页面链接', 'Paste the URL of the page to experience')"
          :aria-label="t('页面链接', 'Page URL')"
        />
        <div class="composer__bar">
          <label class="pill" :class="{ 'is-risk': form.scope !== 'observe' }" :title="t('操作范围', 'Action scope')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3 4.5 6v5.5c0 4.4 3 8.2 7.500 9.500 4.500-1.300 7.500-5.100 7.500-9.500V6L12 3Z" />
            </svg>
            <select v-model="form.scope" :aria-label="t('操作范围', 'Action scope')">
              <option v-for="item in scopes" :key="item.value" :value="item.value">{{ item.label }}</option>
            </select>
            <svg class="pill__caret" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.500 4 2.500 2.500L7.500 4" /></svg>
          </label>
          <label class="pill" :title="t('设备', 'Device')">
            <svg v-if="form.device === 'mobile'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="7" y="2.500" width="10" height="19" rx="2.500" />
              <path d="M11 18.500h2" />
            </svg>
            <svg v-else width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="12" rx="2" />
              <path d="M8.500 20h7M12 16v4" />
            </svg>
            <select v-model="form.device" :aria-label="t('设备', 'Device')">
              <option value="mobile">{{ t('手机', 'Mobile') }}</option>
              <option value="desktop">{{ t('桌面', 'Desktop') }}</option>
            </select>
            <svg class="pill__caret" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.500 4 2.500 2.500L7.500 4" /></svg>
          </label>
          <label class="pill" :title="t('操作步数上限', 'Max actions')">
            <select v-model="form.maxSteps" :aria-label="t('操作步数上限', 'Max actions')">
              <option v-for="value in stepOptions" :key="value" :value="value">{{ t(`${value} 步`, `${value} steps`) }}</option>
            </select>
            <svg class="pill__caret" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.500 4 2.500 2.500L7.500 4" /></svg>
          </label>
          <button
            type="button"
            class="pill"
            :class="{ 'is-on': more || contextCount > 0 }"
            :aria-expanded="more"
            :title="t('可选：目标、用户、PRD、重点场景、源码、测试账号', 'Optional: goals, audience, PRD, focus, source, test account')"
            @click="more = !more"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
              <path v-if="more" d="M2.500 6h7" />
              <path v-else d="M6 2.500v7M2.500 6h7" />
            </svg>
            {{ t('上下文', 'Context') }}<template v-if="contextCount"> · {{ contextCount }}</template>
          </button>
          <span class="composer__spacer"></span>
          <button class="composer__go" type="submit" :disabled="starting || !form.url || (config && !config.llmEnabled)" :aria-label="starting ? t('正在启动', 'Starting') : t('开始体验', 'Start')" :title="t('开始体验', 'Start')">
            <span v-if="starting" class="spinner"></span>
            <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </form>

      <div v-if="error" class="banner banner--bad" role="alert">{{ error }}</div>

      <p class="launch__note" :class="{ 'is-risk': form.scope !== 'observe' }">{{ scopeNote }}</p>

      <div v-if="more" class="launch__more panel">
        <label class="field">
          <span>{{ t('项目名称', 'Project name') }}</span>
          <input v-model.trim="form.projectName" type="text" maxlength="80" />
        </label>
        <label class="field">
          <span>{{ t('目标用户', 'Target audience') }}</span>
          <input v-model.trim="form.audience" type="text" maxlength="600" :placeholder="t('例如：25–35 岁的咖啡爱好者，首次访问', 'e.g. coffee lovers aged 25–35, first visit')" />
        </label>
        <label class="field field--wide">
          <span>{{ t('产品目标', 'Product goal') }}</span>
          <input v-model.trim="form.goal" type="text" maxlength="1000" :placeholder="t('这个页面希望用户完成什么、业务上看什么指标', 'What should users accomplish, and which metric matters')" />
        </label>
        <label class="field field--wide">
          <span>{{ t('重点场景', 'Focus scenarios') }}<em>{{ t('每行一个', 'one per line') }}</em></span>
          <textarea v-model="form.focus" rows="2" :placeholder="t('例如：完成一次答题并领取奖励', 'e.g. finish the quiz and claim the reward')"></textarea>
        </label>
        <label class="field field--wide">
          <span>{{ t('PRD / 需求说明', 'PRD / requirements') }}<em>{{ t('粘贴文本', 'paste text') }}</em></span>
          <textarea v-model="form.prd" rows="4" maxlength="8000"></textarea>
        </label>
        <label class="field field--wide">
          <span>{{ t('设计说明', 'Design notes') }}<em>{{ t('文字描述；当前版本不解析设计稿图片', 'text only; design images are not parsed in this version') }}</em></span>
          <textarea v-model="form.designNotes" rows="2" maxlength="3000"></textarea>
        </label>
        <label class="field">
          <span>
            {{ t('本地源码路径', 'Local source path') }}
            <em v-if="!config?.localSourceEnabled">{{ t('需先配置 LENS_ALLOWED_LOCAL_ROOTS', 'requires LENS_ALLOWED_LOCAL_ROOTS') }}</em>
          </span>
          <input v-model.trim="form.sourcePath" type="text" :disabled="!config?.localSourceEnabled" :placeholder="config?.localSourceEnabled ? '/path/to/project' : t('未启用', 'disabled')" />
        </label>
        <label class="field">
          <span>{{ t('Git 仓库地址', 'Git repository') }}<em>{{ t('仅作背景记录，不会拉取', 'recorded as context; not fetched') }}</em></span>
          <input v-model.trim="form.repoUrl" type="text" maxlength="300" />
        </label>
        <label class="field">
          <span>{{ t('测试账号', 'Test account') }}<em>{{ t('隔离存储，不进入日志和报告', 'stored in isolation; never logged or reported') }}</em></span>
          <input v-model="form.username" type="text" autocomplete="off" :placeholder="t('用户名 / 手机号', 'Username / phone')" />
        </label>
        <label class="field">
          <span>{{ t('测试密码', 'Test password') }}</span>
          <input v-model="form.password" type="password" autocomplete="new-password" />
        </label>
      </div>

      <nav v-if="sessions.length" class="launch__recent" :aria-label="t('最近的体验', 'Recent sessions')">
        <a v-for="item in recent" :key="item.id" class="recent" :href="`#/s/${item.id}`" :title="`${item.url} · ${sessionStatusLabel(item.status)} · ${timeAgo(item.createdAt)}`">
          <i :class="`is-${item.status}`"></i>
          <span>{{ item.name }}</span>
        </a>
        <button type="button" class="recent recent--all" :aria-expanded="showAll" @click="toggleAll">
          {{ showAll ? t('收起记录', 'Hide history') : t(`全部记录 ${sessions.length}`, `All sessions ${sessions.length}`) }}
        </button>
      </nav>
    </section>

    <section v-if="showAll && sessions.length" ref="history" class="launch__history">
      <div class="session-grid">
        <a v-for="item in sessions" :key="item.id" class="session-card" :href="`#/s/${item.id}`">
          <span class="session-card__cover" :class="{ 'is-desktop': item.device === 'desktop' }" :style="item.cover ? { backgroundImage: `url(${shotUrl(item.id, item.cover)})` } : null"></span>
          <span class="session-card__body">
            <span class="session-card__name">{{ item.name }}</span>
            <span class="session-card__headline">{{ item.headline || item.url }}</span>
            <span class="session-card__meta">
              <span class="tag" :class="statusTag(item.status)"><i v-if="item.status === 'running'"></i>{{ sessionStatusLabel(item.status) }}</span>
              <span v-if="item.mode === 'regression'" class="tag tag--violet">{{ t('回归', 'Regression') }}</span>
              <span v-if="item.mock" class="tag tag--warn">{{ t('离线脚本', 'Scripted') }}</span>
              <span>{{ item.findings }} {{ t('条发现', 'findings') }}</span>
              <span>{{ timeAgo(item.createdAt) }}</span>
            </span>
          </span>
          <button v-if="!item.active" class="session-card__del" type="button" :aria-label="t('删除这次体验', 'Delete session')" :title="t('删除', 'Delete')" @click.prevent.stop="remove(item)">×</button>
        </a>
      </div>
    </section>
  </main>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { deleteSession, fetchSessions, shotUrl, startSession } from '../lib/api';
import { sessionStatusLabel, timeAgo } from '../lib/format';
import { t } from '../lib/i18n';

const props = defineProps({ config: Object, configError: String });

const form = reactive({
  url: '',
  scope: 'observe',
  device: 'mobile',
  maxSteps: 36,
  projectName: '',
  audience: '',
  goal: '',
  focus: '',
  prd: '',
  designNotes: '',
  sourcePath: '',
  repoUrl: '',
  username: '',
  password: '',
});
const more = ref(false);
const showAll = ref(false);
const starting = ref(false);
const error = ref('');
const sessions = ref([]);
const urlInput = ref(null);
const history = ref(null);

watch(
  () => props.config,
  (config) => {
    if (config?.budget?.maxSteps) form.maxSteps = config.budget.maxSteps;
  },
  { immediate: true },
);

const stepOptions = computed(() => {
  const base = [20, 36, 60, 90];
  const value = props.config?.budget?.maxSteps;
  return value && !base.includes(value) ? [...base, value].sort((a, b) => a - b) : base;
});

const scopes = computed(() => [
  { value: 'observe', label: t('只浏览', 'Observe only') },
  { value: 'interact', label: t('可交互', 'Interact') },
  { value: 'authorized', label: t('已授权', 'Authorized') },
]);

const scopeNote = computed(
  () =>
    ({
      observe: t(
        '只浏览：导航、滚动、点击没有副作用的元素。不填写表单，不提交任何数据。适合线上页面。',
        'Observe only: navigate, scroll and click elements without side effects. No form filling, nothing submitted. Suitable for production pages.',
      ),
      interact: t(
        '可交互：会用虚构数据真实填写并提交普通表单（投票、报名、问卷等）。支付、抽奖、发布、删除仍会被拦截。请确认你有权在这个页面上这样做。',
        'Interact: fills and really submits ordinary forms (votes, sign-ups, surveys) with made-up data. Payment, lottery, publishing and deletion stay blocked. Make sure you are allowed to do this on the page.',
      ),
      authorized: t(
        '已授权：不拦截任何操作，包括支付、抽奖、发布、删除。只应在沙箱或测试环境使用，选择它即表示你确认已获得授权。',
        'Authorized: nothing is blocked, including payment, lottery, publishing and deletion. Use only in a sandbox or test environment; choosing it confirms you are authorized.',
      ),
    })[form.scope],
);

// How many optional context fields are filled, shown on the collapsed button.
const contextCount = computed(
  () => [form.projectName, form.audience, form.goal, form.focus, form.prd, form.designNotes, form.sourcePath, form.repoUrl, form.username, form.password].filter((value) => String(value).trim()).length,
);

const recent = computed(() => sessions.value.slice(0, 4));

const statusTag = (status) => ({ running: 'tag--cyan', completed: 'tag--ok', failed: 'tag--bad', stopped: 'tag--warn' })[status] || '';

async function toggleAll() {
  showAll.value = !showAll.value;
  if (!showAll.value) return;
  await nextTick();
  history.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function loadSessions() {
  try {
    sessions.value = await fetchSessions();
  } catch {
    /* the list is optional on this page */
  }
}

async function start() {
  if (starting.value) return;
  error.value = '';
  starting.value = true;
  try {
    const credentials = {};
    if (form.username) credentials.username = form.username;
    if (form.password) credentials.password = form.password;
    const session = await startSession({
      url: form.url,
      scope: form.scope,
      device: form.device,
      projectName: form.projectName,
      audience: form.audience,
      goal: form.goal,
      focus: form.focus,
      prd: form.prd,
      designNotes: form.designNotes,
      sourcePath: form.sourcePath,
      repoUrl: form.repoUrl,
      credentials,
      budget: { maxSteps: form.maxSteps },
    });
    form.password = '';
    location.hash = `#/s/${session.id}`;
  } catch (err) {
    error.value = err.message;
  } finally {
    starting.value = false;
  }
}

async function remove(item) {
  if (!window.confirm(t(`删除「${item.name}」这次体验的记录和截图？长期认知不受影响。`, `Delete the record and screenshots of "${item.name}"? Memory is not affected.`))) return;
  try {
    await deleteSession(item.id);
    sessions.value = sessions.value.filter((entry) => entry.id !== item.id);
  } catch (err) {
    error.value = err.message;
  }
}

let timer = 0;
onMounted(() => {
  urlInput.value?.focus();
  loadSessions();
  timer = window.setInterval(loadSessions, 8000);
});
onBeforeUnmount(() => window.clearInterval(timer));
</script>
