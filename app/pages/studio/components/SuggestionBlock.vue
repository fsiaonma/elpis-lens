<template>
  <article class="block" :class="{ 'is-focus': focused }">
    <div class="block__grid is-wide">
      <div class="block__text">
        <div>
          <div class="tagrow">
            <span class="tag" :class="suggestion.priority === 'P0' ? 'tag--bad' : suggestion.priority === 'P1' ? 'tag--warn' : ''">{{ suggestion.priority }}</span>
            <span class="tag">{{ t('工作量', 'Effort') }} {{ suggestion.effort }}</span>
            <span class="tag tag--violet">{{ t('优化方案', 'Proposal') }}</span>
          </div>
          <h3 class="block__title">{{ suggestion.title }}</h3>
        </div>

        <div class="block__part">
          <h5>{{ t('当前体验', 'Current experience') }}</h5>
          <p>{{ suggestion.current }}</p>
        </div>
        <div v-if="suggestion.analysis" class="block__part">
          <h5>{{ t('问题分析', 'Analysis') }}</h5>
          <p>{{ suggestion.analysis }}</p>
        </div>
        <div class="block__part">
          <h5>{{ t('优化方案', 'Proposal') }}</h5>
          <p>{{ suggestion.proposal }}</p>
          <ul v-if="suggestion.changes.length" style="margin-top: 6px">
            <li v-for="(change, index) in suggestion.changes" :key="index">{{ change }}</li>
          </ul>
        </div>
        <div class="block__part">
          <h5>
            {{ t('预期价值', 'Expected value') }}
            <span class="tag tag--dashed" :title="epistemicHint('expectation')">{{ epistemicLabel('expectation') }} · {{ t('尚未验证', 'not yet validated') }}</span>
          </h5>
          <p>{{ suggestion.expectedValue }}</p>
        </div>
        <div v-if="suggestion.validation" class="block__part">
          <h5>{{ t('如何验证方案有效', 'How to validate') }}</h5>
          <p>{{ suggestion.validation }}</p>
        </div>

        <div v-if="related.length || beforeStep" class="block__evidence">
          <span>{{ t('依据', 'Based on') }}</span>
          <button v-for="finding in related" :key="finding.id" type="button" class="step-chip" @click="$emit('open', finding.id)">{{ clip(finding.title, 26) }}</button>
          <button v-if="beforeStep" type="button" class="step-chip" @click="$emit('inspect', beforeStep.id)">{{ t(`第 ${beforeStep.index} 步`, `Step ${beforeStep.index}`) }}</button>
        </div>

        <div v-if="suggestion.prototype?.nodes?.length" class="block__part">
          <h5>{{ t('前后对比', 'Before / after') }}</h5>
          <div class="compare" :style="{ maxWidth: session.input.device === 'desktop' ? '100%' : '560px', marginTop: '8px' }">
            <div class="compare__side">
              <div class="compare__label"><span class="tag tag--line">{{ t('现在 · 真实页面', 'Now · real page') }}</span></div>
              <AnnotatedShot
                :session-id="session.id"
                :file="beforeStep?.shot"
                :device="session.input.device"
                :viewport="beforeStep?.viewport"
                :tag="beforeStep ? t(`第 ${beforeStep.index} 步截图`, `Step ${beforeStep.index} screenshot`) : ''"
              />
            </div>
            <div class="compare__arrow" aria-hidden="true">→</div>
            <div class="compare__side">
              <div class="compare__label"><span class="tag tag--violet">{{ t('方案 · AI 示意', 'Proposal · AI sketch') }}</span></div>
              <WirePrototype :nodes="suggestion.prototype.nodes" :device="session.input.device" />
            </div>
          </div>
          <p v-if="suggestion.prototype.notes" class="dim" style="font-size: 12.5px; margin-top: 8px">{{ suggestion.prototype.notes }}</p>
          <p class="dim" style="font-size: 12px; margin-top: 4px">
            {{ t('右侧是用固定线框元素画出的示意，用来说明改动的位置和方向，不是页面的真实效果，也没有上线验证过。', 'The right side is a sketch drawn with fixed wireframe elements to show where and how to change; it is not the real page and has not been validated.') }}
          </p>
        </div>
      </div>
    </div>

    <div v-if="suggestion.feedback.length" class="block__sub" style="border-color: var(--line); background: rgba(var(--ink), 0.02)">
      <header>{{ t('人工反馈（已写入长期认知）', 'Human feedback (saved to memory)') }}</header>
      <p v-for="item in suggestion.feedback" :key="item.id">
        <span class="tag">{{ verdictLabel(item.verdict) }}</span> {{ item.note }} <span class="dim mono">{{ clock(item.at) }}</span>
      </p>
    </div>

    <footer class="block__foot">
      <div class="feedback" role="group" :aria-label="t('对这条建议的反馈', 'Feedback on this suggestion')">
        <button class="btn btn--s" type="button" :disabled="locked" @click="feedback('agree')">{{ t('采纳', 'Adopt') }}</button>
        <button class="btn btn--s" type="button" :disabled="locked" @click="feedback('disagree')">{{ t('不采纳', 'Reject') }}</button>
        <button class="btn btn--s" type="button" :disabled="locked" @click="feedback('fixed')">{{ t('已上线', 'Shipped') }}</button>
        <button class="btn btn--s btn--ghost" type="button" :disabled="locked" @click="noting = !noting">{{ t('备注', 'Note') }}</button>
      </div>
      <span class="sp"></span>
      <span v-if="error" class="tag tag--bad">{{ error }}</span>
    </footer>
    <form v-if="noting" class="ask" @submit.prevent="feedback('note')">
      <div class="ask__form">
        <input v-model="note" type="text" maxlength="500" :placeholder="t('例如「排期到下个版本」或「与品牌规范冲突」', 'e.g. “scheduled for next release” or “conflicts with brand guidelines”')" />
        <button class="btn" type="submit" :disabled="locked || !note.trim()">{{ t('保存备注', 'Save note') }}</button>
      </div>
    </form>
  </article>
</template>

<script setup>
import { computed, ref } from 'vue';
import { sendSuggestionFeedback } from '../lib/api';
import { clip, clock, epistemicHint, epistemicLabel } from '../lib/format';
import { t } from '../lib/i18n';
import AnnotatedShot from './AnnotatedShot.vue';
import WirePrototype from './WirePrototype.vue';

const props = defineProps({
  session: { type: Object, required: true },
  suggestion: { type: Object, required: true },
  busy: Boolean,
  focused: Boolean,
});
const emit = defineEmits(['inspect', 'open', 'changed']);

const related = computed(() => props.suggestion.findingIds.map((id) => props.session.findings.find((item) => item.id === id)).filter(Boolean));
const beforeStep = computed(() => {
  const steps = props.session.steps;
  const direct = steps.find((step) => step.id === props.suggestion.beforeStepId);
  if (direct) return direct;
  // No step was named: use the first step cited by a related finding.
  for (const finding of related.value) {
    const step = steps.find((item) => finding.stepIds.includes(item.id) && item.shot);
    if (step) return step;
  }
  return null;
});

const verdictLabel = (value) =>
  ({ agree: t('采纳', 'Adopt'), disagree: t('不采纳', 'Reject'), fixed: t('已上线', 'Shipped'), wontfix: t('不处理', "Won't do"), note: t('备注', 'Note') })[value] || value;

const noting = ref(false);
const note = ref('');
const error = ref('');
const working = ref(false);
const locked = computed(() => props.busy || working.value);

async function feedback(verdict) {
  if (locked.value) return;
  error.value = '';
  working.value = true;
  try {
    await sendSuggestionFeedback({ id: props.session.id, suggestionId: props.suggestion.id, verdict, note: verdict === 'note' ? note.value : undefined });
    note.value = '';
    noting.value = false;
    emit('changed');
  } catch (err) {
    error.value = err.message;
  } finally {
    working.value = false;
  }
}
</script>
