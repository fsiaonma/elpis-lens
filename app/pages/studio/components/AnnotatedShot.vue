<template>
  <div class="shot" :class="{ 'is-desktop': device === 'desktop' }">
    <img v-if="file && !failed" :src="shotUrl(sessionId, file)" :alt="alt" loading="lazy" @error="failed = true" />
    <div v-else class="shot__none">{{ t('这一步没有截图', 'No screenshot for this step') }}</div>
    <template v-if="file && !failed">
      <div v-for="(mark, index) in placed" :key="index" class="mark" :class="{ 'is-low': mark.style.low, 'mark--tap': mark.tap }" :style="mark.style">
        <span v-if="mark.label">{{ mark.label }}</span>
      </div>
    </template>
    <span v-if="tag" class="shot__tag">{{ tag }}</span>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { shotUrl } from '../lib/api';
import { clip } from '../lib/format';
import { t } from '../lib/i18n';
import { boxStyle } from '../lib/session';

const props = defineProps({
  sessionId: { type: String, required: true },
  file: String,
  device: { type: String, default: 'mobile' },
  viewport: Object,
  /** [{ box, label, tap }] — boxes are relative to the captured viewport */
  marks: { type: Array, default: () => [] },
  tag: String,
  alt: { type: String, default: '' },
});

const failed = ref(false);
watch(
  () => props.file,
  () => (failed.value = false),
);

const placed = computed(() =>
  props.marks
    .map((mark) => ({ style: boxStyle(mark.box, props.viewport), label: clip(mark.label, 22), tap: !!mark.tap }))
    .filter((mark) => mark.style),
);
</script>
