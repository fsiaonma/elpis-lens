<template>
  <!--
    The prototype is drawn from a fixed set of node types. Model output never
    reaches the DOM as markup: every string is rendered as text.
  -->
  <div class="wire" :class="{ 'is-desktop': device === 'desktop' }" role="img" :aria-label="t('AI 生成的交互示意，非真实页面', 'AI-generated sketch, not the real page')">
    <div
      v-for="(node, index) in safeNodes"
      :key="index"
      class="wire__node"
      :class="[`n-${node.type}`, `t-${node.tone}`, { 'is-changed': node.changed }]"
      :data-mark="node.changed ? t('改动', 'Changed') : null"
    >
      <template v-if="node.type === 'list' || node.type === 'tabs'">
        <span v-for="(item, itemIndex) in node.items" :key="itemIndex">{{ item }}</span>
      </template>
      <template v-else-if="node.type === 'card'">
        <b v-if="node.text">{{ node.text }}</b>
        <span v-for="(item, itemIndex) in node.items" :key="itemIndex" style="display: block">{{ item }}</span>
      </template>
      <template v-else-if="node.type === 'progress'">{{ node.text }}<i></i></template>
      <template v-else-if="node.type === 'image'">{{ node.text || t('图片', 'Image') }}</template>
      <template v-else>{{ node.text }}</template>
    </div>
    <span class="wire__stamp">{{ t('AI 示意 · 非真实页面', 'AI sketch · not the real page') }}</span>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { clip } from '../lib/format';
import { t } from '../lib/i18n';

const props = defineProps({
  nodes: { type: Array, default: () => [] },
  device: { type: String, default: 'mobile' },
});

const TYPES = ['header', 'hero', 'text', 'button', 'input', 'card', 'list', 'progress', 'toast', 'image', 'tabs', 'note'];
const TONES = ['primary', 'muted', 'danger', 'default'];

// Unknown types fall back to plain text; nothing here is interpreted.
const safeNodes = computed(() =>
  props.nodes.slice(0, 14).map((node) => ({
    type: TYPES.includes(node?.type) ? node.type : 'text',
    tone: TONES.includes(node?.tone) ? node.tone : 'default',
    text: clip(String(node?.text ?? ''), 120),
    items: Array.isArray(node?.items) ? node.items.slice(0, 5).map((item) => clip(String(item), 60)) : [],
    changed: node?.changed === true,
  })),
);
</script>
