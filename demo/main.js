// Live demo entry: the real studio, with lib/api.js swapped for demo/api.js at build time.
import { createApp } from 'vue';
import { applyFavicon } from '../app/pages/studio/lib/brand';
import studio from '../app/pages/studio/studio.vue';

applyFavicon();
createApp(studio).mount('#root');
