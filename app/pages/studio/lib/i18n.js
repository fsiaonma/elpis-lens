import { ref } from 'vue';

/**
 * Interface language. Findings and suggestions are written by the agents in the
 * language set on the server (LENS_LANG); this only switches the studio chrome.
 */
const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('lens.lang') : null;
export const lang = ref(stored === 'en' || stored === 'zh' ? stored : 'zh');

export function setLang(value) {
  lang.value = value === 'en' ? 'en' : 'zh';
  try {
    localStorage.setItem('lens.lang', lang.value);
  } catch {
    /* private mode */
  }
  document.documentElement.lang = lang.value === 'en' ? 'en' : 'zh-CN';
}

/** Adopt the server language on first visit. */
export function adoptServerLang(value) {
  if (!stored) setLang(value);
}

export const t = (zh, en) => (lang.value === 'en' ? en : zh);

/* Motion follows the system "reduce motion" setting. */
export const reducedMotion = ref(typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
