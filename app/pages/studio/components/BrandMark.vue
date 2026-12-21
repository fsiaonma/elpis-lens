<template>
  <svg :width="size" :height="size" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <defs>
      <linearGradient :id="`${uid}-g`" x1="10" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
        <stop stop-color="#41E0D6" />
        <stop offset="1" stop-color="#8F7BFF" />
      </linearGradient>
    </defs>
    <rect width="64" height="64" rx="15" fill="#0B0F17" />
    <!-- spatial layers under the lens -->
    <ellipse cx="32" cy="47" rx="21" ry="6.5" :stroke="`url(#${uid}-g)`" stroke-width="1.5" opacity=".28" />
    <ellipse cx="32" cy="42.5" rx="17" ry="5.2" :stroke="`url(#${uid}-g)`" stroke-width="1.5" opacity=".5" />
    <!-- the lens -->
    <circle cx="32" cy="28" r="15" :stroke="`url(#${uid}-g)`" stroke-width="5" />
    <circle cx="32" cy="28" r="5.5" :fill="`url(#${uid}-g)`" />
    <!-- perception nodes -->
    <path d="M44.5 15.5 50 10M19.5 15.5 14 10" :stroke="`url(#${uid}-g)`" stroke-width="1.6" stroke-linecap="round" opacity=".75" />
    <circle cx="51.5" cy="8.5" r="2.6" fill="#8F7BFF" />
    <circle cx="12.5" cy="8.5" r="2.6" fill="#41E0D6" />
  </svg>
</template>

<script setup>
defineProps({ size: { type: Number, default: 28 } });
// Several marks can be on one page; gradient ids must not collide.
const uid = `bm${Math.random().toString(36).slice(2, 8)}`;
</script>
