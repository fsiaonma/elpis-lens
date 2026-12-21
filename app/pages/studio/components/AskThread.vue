<template>
  <div class="ask">
    <div v-for="(message, index) in thread" :key="index" class="ask__msg" :class="message.role === 'user' ? 'is-user' : 'is-assistant'">{{ message.text }}</div>
    <div v-if="pending" class="ask__msg is-user">{{ pending }}</div>
    <div v-if="busy" class="ask__msg is-assistant"><span class="spinner" style="display: inline-block; vertical-align: -2px"></span> {{ t('正在查证据…', 'Checking the evidence…') }}</div>
    <div v-if="error" class="banner banner--bad" role="alert">{{ error }}</div>
    <div v-if="!thread.length && !busy" class="ask__hints">
      <button v-for="hint in hints" :key="hint" type="button" :disabled="disabled" @click="send(hint)">{{ hint }}</button>
    </div>
    <form class="ask__form" @submit.prevent="send(question)">
      <input v-model="question" type="text" maxlength="1000" :disabled="busy || disabled" :placeholder="placeholder" :aria-label="placeholder" />
      <button class="btn" type="submit" :disabled="busy || disabled || !question.trim()">{{ t('追问', 'Ask') }}</button>
    </form>
    <p v-if="disabled" class="dim" style="font-size: 12px">{{ t('体验进行中，结束后可以追问。', 'Available once the session has finished.') }}</p>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { askFinding } from '../lib/api';
import { t } from '../lib/i18n';

const props = defineProps({
  sessionId: { type: String, required: true },
  findingId: String,
  thread: { type: Array, default: () => [] },
  disabled: Boolean,
});
const emit = defineEmits(['changed']);

const question = ref('');
const pending = ref('');
const busy = ref(false);
const error = ref('');

const hints = computed(() =>
  props.findingId
    ? [t('这个结论的证据是什么？', 'What is the evidence for this?'), t('真实用户一定会遇到吗？', 'Will real users definitely hit this?'), t('修复后怎么验证？', 'How do I verify a fix?')]
    : [t('最该先改哪一个？为什么？', 'What should be fixed first, and why?'), t('哪些结论证据不足？', 'Which conclusions lack evidence?'), t('还有哪些地方没体验到？', 'What was not covered?')],
);
const placeholder = computed(() => (props.findingId ? t('就这条发现继续追问', 'Ask about this finding') : t('就整份报告追问', 'Ask about the report')));

async function send(text) {
  const value = String(text || '').trim();
  if (!value || busy.value || props.disabled) return;
  error.value = '';
  busy.value = true;
  pending.value = value;
  question.value = '';
  try {
    await askFinding({ id: props.sessionId, findingId: props.findingId, question: value });
    emit('changed');
  } catch (err) {
    error.value = err.message;
    question.value = value;
  } finally {
    busy.value = false;
    pending.value = '';
  }
}
</script>
