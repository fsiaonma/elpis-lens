import boot from '$elpisBoot';
import { applyFavicon } from './lib/brand';
import studio from './studio.vue';

applyFavicon();
boot(studio);
