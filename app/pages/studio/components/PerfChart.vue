<template>
  <div class="perf">
    <div v-for="(group, index) in groups" :key="index" class="perf__group">
      <h5>
        {{ group.title }}
        <span class="mono dim">{{ group.url }}</span>
      </h5>
      <div v-for="row in group.rows" :key="row.label" class="perf__row">
        <span :title="row.hint">{{ row.label }}</span>
        <div class="perf__bar" :class="row.tone ? `is-${row.tone}` : ''">
          <i :style="{ width: `${row.width}%` }"></i>
          <em v-if="row.mark != null" :style="{ left: `${row.mark}%` }" :title="t(`参考线 ${row.good}ms`, `Reference ${row.good}ms`)"></em>
        </div>
        <span>{{ row.text }}</span>
      </div>
      <div v-if="group.facts.length" class="tagrow" style="margin-top: 8px">
        <span v-for="fact in group.facts" :key="fact.text" class="tag" :class="fact.tone ? `tag--${fact.tone}` : ''">{{ fact.text }}</span>
      </div>
      <template v-if="group.slowest.length">
        <h5 style="margin-top: 12px">{{ t('最慢的请求', 'Slowest requests') }}</h5>
        <div v-for="(item, itemIndex) in group.slowest" :key="itemIndex" class="perf__row">
          <span class="mono" :title="item.url">{{ item.name }}</span>
          <div class="perf__bar" :class="item.tone ? `is-${item.tone}` : ''"><i :style="{ width: `${item.width}%` }"></i></div>
          <span>{{ Math.round(item.durationMs) }}ms</span>
        </div>
      </template>
    </div>
    <p class="perf__legend">
      {{
        t(
          '以上数值是这次运行在本机 Chromium 里测得的，会受网络与机器影响，不代表真实用户的分布。竖线是 Web Vitals 的「良好」参考线。',
          'These values were measured in local Chromium during this run; they vary with network and machine and are not a real-user distribution. The tick is the Web Vitals "good" reference.',
        )
      }}
    </p>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { t } from '../lib/i18n';

const props = defineProps({ snapshots: { type: Array, default: () => [] } });

// Web Vitals reference thresholds: [good, poor]
const METRICS = [
  { key: 'ttfbMs', label: 'TTFB', hint: 'Time to First Byte', good: 800, poor: 1800 },
  { key: 'fcpMs', label: 'FCP', hint: 'First Contentful Paint', good: 1800, poor: 3000 },
  { key: 'lcpMs', label: 'LCP', hint: 'Largest Contentful Paint', good: 2500, poor: 4000 },
  { key: 'domContentLoadedMs', label: 'DOMContentLoaded', hint: '' },
  { key: 'loadMs', label: 'Load', hint: '' },
];

const shortUrl = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.pathname.split('/').filter(Boolean).pop() || parsed.host;
  } catch {
    return url;
  }
};

const groups = computed(() =>
  props.snapshots.slice(0, 4).map((snapshot, index) => {
    const values = METRICS.map((metric) => snapshot[metric.key]).filter((value) => Number.isFinite(value));
    const scale = Math.max(3000, ...values, ...snapshot.slowest.map((item) => item.durationMs)) * 1.08;
    const rows = METRICS.filter((metric) => Number.isFinite(snapshot[metric.key])).map((metric) => {
      const value = snapshot[metric.key];
      return {
        label: metric.label,
        hint: metric.hint,
        text: `${Math.round(value)}ms`,
        width: Math.max(1.5, (value / scale) * 100),
        good: metric.good,
        mark: metric.good ? (metric.good / scale) * 100 : null,
        tone: metric.good ? (value > metric.poor ? 'bad' : value > metric.good ? 'warn' : '') : '',
      };
    });
    const facts = [];
    if (Number.isFinite(snapshot.cls)) facts.push({ text: `CLS ${snapshot.cls.toFixed(3)}`, tone: snapshot.cls > 0.25 ? 'bad' : snapshot.cls > 0.1 ? 'warn' : '' });
    if (Number.isFinite(snapshot.longTasks) && snapshot.longTasks > 0) facts.push({ text: t(`长任务 ${snapshot.longTasks} 个 / ${Math.round(snapshot.longTaskTotalMs || 0)}ms`, `${snapshot.longTasks} long tasks / ${Math.round(snapshot.longTaskTotalMs || 0)}ms`), tone: '' });
    facts.push({ text: t(`${snapshot.requests} 个请求`, `${snapshot.requests} requests`), tone: '' });
    facts.push({ text: `${Math.round(snapshot.transferBytes / 1024)}KB`, tone: '' });
    if (snapshot.failedRequests) facts.push({ text: t(`${snapshot.failedRequests} 个失败`, `${snapshot.failedRequests} failed`), tone: 'bad' });
    return {
      title: index === 0 ? t('首次加载', 'First load') : t(`第 ${index + 1} 次页面加载`, `Page load ${index + 1}`),
      url: shortUrl(snapshot.url),
      rows,
      facts,
      slowest: snapshot.slowest.slice(0, 4).map((item) => ({
        ...item,
        name: shortUrl(item.url),
        width: Math.max(1.5, (item.durationMs / scale) * 100),
        tone: item.durationMs > 3000 ? 'bad' : item.durationMs > 1000 ? 'warn' : '',
      })),
    };
  }),
);
</script>
