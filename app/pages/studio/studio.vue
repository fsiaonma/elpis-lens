<template>
  <div class="lens" :class="{ 'is-calm': reducedMotion, 'is-fixed': route.name === 'session' }">
    <header class="topbar">
      <a class="topbar__brand" :href="brandHref" :title="brandLabel" :aria-label="brandLabel">
        <BrandMark :size="26" />
        <span>Elpis Lens <small>{{ t('体验之镜', 'Experience Studio') }}</small></span>
      </a>
      <nav class="topbar__nav">
        <a href="#/" :class="{ 'is-on': route.name === 'launch' || route.name === 'session' }">{{ t('体验', 'Experience') }}</a>
        <a href="#/memory" :class="{ 'is-on': route.name === 'memory' }">{{ t('认知库', 'Memory') }}</a>
      </nav>
      <span class="topbar__spacer"></span>
      <div class="topbar__tools">
        <a v-if="config?.demo" class="tag tag--cyan" href="../" :title="t('回到官网', 'Back to the website')">{{ t('在线演示 · 回放真实记录', 'Online demo · replaying a real run') }}</a>
        <span v-if="config?.mock" class="tag tag--warn" :title="t('浏览器操作与证据是真实的；判断与建议是模板文字', 'Browser actions and evidence are real; judgments are templated')">
          {{ t('离线脚本模式', 'Offline scripted mode') }}
        </span>
        <button class="chip-btn" :title="t('切换界面语言', 'Switch interface language')" @click="setLang(lang === 'zh' ? 'en' : 'zh')">
          {{ lang === 'zh' ? 'EN' : '中文' }}
        </button>
      </div>
    </header>

    <LaunchView v-if="route.name === 'launch'" :config="config" :config-error="configError" />
    <SessionView v-else-if="route.name === 'session'" :key="route.id" :session-id="route.id" :config="config" />
    <MemoryView v-else :product-key="route.id" :config="config" />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import BrandMark from './components/BrandMark.vue';
import LaunchView from './components/LaunchView.vue';
import MemoryView from './components/MemoryView.vue';
import SessionView from './components/SessionView.vue';
import { fetchConfig } from './lib/api';
import { adoptServerLang, lang, reducedMotion, setLang, t } from './lib/i18n';
import './styles/studio.less';

const config = ref(null);
const configError = ref('');
const route = reactive({ name: 'launch', id: '' });

// In the online demo the brand links to the website home, one level up from <site>/demo/.
// A local studio has no website of its own, so there the brand goes to the launch page.
const inDemo = computed(() => Boolean(config.value?.demo));
const brandHref = computed(() => (inDemo.value ? '../' : '#/'));
const brandLabel = computed(() => (inDemo.value ? t('回到官网首页', 'Back to the website') : t('回到首页', 'Home')));

function readRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  const [head, id] = hash.split('/');
  if (head === 's' && id) {
    route.name = 'session';
    route.id = decodeURIComponent(id);
  } else if (head === 'memory') {
    route.name = 'memory';
    route.id = id ? decodeURIComponent(id) : '';
  } else {
    route.name = 'launch';
    route.id = '';
  }
}

onMounted(async () => {
  readRoute();
  window.addEventListener('hashchange', readRoute);
  setLang(lang.value);
  try {
    config.value = await fetchConfig();
    adoptServerLang(config.value.lang);
  } catch (error) {
    configError.value = error.message;
  }
});

onBeforeUnmount(() => window.removeEventListener('hashchange', readRoute));
</script>
