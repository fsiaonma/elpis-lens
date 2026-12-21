/**
 * 在页面里执行的脚本。每个函数都会被 Playwright 序列化后送进浏览器，
 * 所以函数体内不能引用外部变量，只能用参数和浏览器自带的 API。
 */

export interface RawElement {
  role: string;
  tag: string;
  name: string;
  type?: string;
  value?: string;
  placeholder?: string;
  href?: string;
  disabled?: boolean;
  checked?: boolean;
  inViewport: boolean;
  /** 在视口内但被别的层盖住（弹窗遮罩、悬浮提示后面） */
  covered: boolean;
  inForm: boolean;
  box: { x: number; y: number; w: number; h: number };
  selector: string;
}

export interface RawPerception {
  url: string;
  title: string;
  viewport: { w: number; h: number };
  scroll: { y: number; height: number };
  headings: string[];
  visibleText: string;
  elements: RawElement[];
  dialogs: Array<{ text: string; modal: boolean }>;
  stats: { forms: number; images: number; brokenImages: number; videos: number; iframes: number };
}

export interface RawVisualIssue {
  kind: 'horizontal_overflow' | 'small_tap_target' | 'clipped_text' | 'overlap' | 'broken_image';
  /** 稳定的去重键 */
  key: string;
  /** 涉及的元素描述 */
  label: string;
  /** 另一个元素（遮挡时） */
  other?: string;
  /** 量出来的尺寸 */
  a?: number;
  b?: number;
  box?: { x: number; y: number; w: number; h: number };
}

/** 页面加载前注入：收集 LCP、CLS、长任务，以及 DOM 变动的时间点。 */
export function initScript(): void {
  const w = window as unknown as {
    __lens?: {
      lcp: number;
      cls: number;
      longTasks: number;
      longTaskTotal: number;
      mutations: number;
      mutationResetAt: number;
      firstMutationAt: number | null;
    };
  };
  if (w.__lens) return;
  const store = {
    lcp: 0,
    cls: 0,
    longTasks: 0,
    longTaskTotal: 0,
    mutations: 0,
    mutationResetAt: performance.now(),
    firstMutationAt: null as number | null,
  };
  w.__lens = store;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) store.lcp = entry.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {
    /* 浏览器不支持时跳过 */
  }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean }>) {
        if (!entry.hadRecentInput) store.cls += entry.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {
    /* 同上 */
  }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        store.longTasks += 1;
        store.longTaskTotal += entry.duration;
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    /* 同上 */
  }
  const watch = () => {
    if (!document.documentElement) return;
    // 倒计时、跑马灯数字这类自己在跳的内容不算「页面有反应」
    const ticking = /^[\d\s:：.,，%+\-/天时分秒日月年hmsd]*$/i;
    const meaningful = (record: MutationRecord): boolean => {
      const node = record.target;
      const host = node.nodeType === 3 ? node.parentElement : (node as Element);
      if (!host) return false;
      if (record.type === 'attributes') return true;
      const text = (host.textContent ?? '').trim();
      return !(text.length <= 24 && ticking.test(text));
    };
    new MutationObserver((records) => {
      const count = records.filter(meaningful).length;
      if (count === 0) return;
      store.mutations += count;
      if (store.firstMutationAt === null) store.firstMutationAt = performance.now();
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
  };
  if (document.documentElement) watch();
  else document.addEventListener('readystatechange', watch, { once: true });
}

/** 操作前调用：清零 DOM 变动计数。 */
export function resetMutations(): void {
  const store = (window as unknown as { __lens?: { mutations: number; mutationResetAt: number; firstMutationAt: number | null } }).__lens;
  if (store) {
    store.mutations = 0;
    store.mutationResetAt = performance.now();
    store.firstMutationAt = null;
  }
}

/** 操作后调用：操作以来 DOM 变了多少次、第一次变动距离操作多久。 */
export function readMutations(): { count: number; firstAfterMs: number | null } {
  const store = (window as unknown as { __lens?: { mutations: number; mutationResetAt: number; firstMutationAt: number | null } }).__lens;
  if (!store) return { count: -1, firstAfterMs: null };
  return {
    count: store.mutations,
    firstAfterMs: store.firstMutationAt === null ? null : Math.round(store.firstMutationAt - store.mutationResetAt),
  };
}

export function readPerf(): {
  ttfb?: number;
  fcp?: number;
  lcp?: number;
  dcl?: number;
  load?: number;
  cls?: number;
  longTasks?: number;
  longTaskTotal?: number;
  resources: number;
  transferBytes: number;
  slowest: Array<{ url: string; durationMs: number; resourceType: string }>;
} {
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  const paints = performance.getEntriesByType('paint');
  const fcp = paints.find((entry) => entry.name === 'first-contentful-paint')?.startTime;
  const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  const store = (window as unknown as { __lens?: { lcp: number; cls: number; longTasks: number; longTaskTotal: number } }).__lens;
  const round = (value: number | undefined) => (typeof value === 'number' && value > 0 ? Math.round(value) : undefined);
  return {
    ttfb: round(nav?.responseStart),
    fcp: round(fcp),
    lcp: round(store?.lcp),
    dcl: round(nav?.domContentLoadedEventEnd),
    load: round(nav?.loadEventEnd),
    cls: store ? Math.round(store.cls * 1000) / 1000 : undefined,
    longTasks: store?.longTasks,
    longTaskTotal: store ? Math.round(store.longTaskTotal) : undefined,
    resources: resources.length,
    transferBytes: resources.reduce((sum, entry) => sum + (entry.transferSize || 0), nav?.transferSize || 0),
    slowest: resources
      .slice()
      .sort((a, b) => b.duration - a.duration)
      .slice(0, 5)
      .map((entry) => ({ url: entry.name, durationMs: Math.round(entry.duration), resourceType: entry.initiatorType })),
  };
}

/** 读取页面的语义结构与可交互元素。 */
export function perceive(limits: { maxElements: number; maxText: number }): RawPerception {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clean = (text: string | null | undefined, max = 80) => {
    const value = (text ?? '').replace(/\s+/g, ' ').trim();
    return value.length > max ? `${value.slice(0, max)}…` : value;
  };

  const isVisible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.05) return false;
    return true;
  };

  const inViewport = (rect: DOMRect) => rect.bottom > 0 && rect.top < vh && rect.right > 0 && rect.left < vw;

  /** 视口内的元素是否被别的层盖住（比如弹窗遮罩后面的按钮） */
  const isOccluded = (el: Element, rect: DOMRect): boolean => {
    const cx = Math.min(Math.max(rect.left + rect.width / 2, 1), vw - 1);
    const cy = Math.min(Math.max(rect.top + rect.height / 2, 1), vh - 1);
    const top = document.elementFromPoint(cx, cy);
    if (!top) return false;
    return !(top === el || el.contains(top) || top.contains(el));
  };

  const cssEscape = (value: string) =>
    typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, '\\$&');

  const selectorOf = (el: Element): string => {
    if (el.id && document.querySelectorAll(`#${cssEscape(el.id)}`).length === 1) return `#${cssEscape(el.id)}`;
    const parts: string[] = [];
    let node: Element | null = el;
    while (node && node !== document.documentElement && parts.length < 12) {
      const tag = node.tagName.toLowerCase();
      if (node.id && document.querySelectorAll(`#${cssEscape(node.id)}`).length === 1) {
        parts.unshift(`#${cssEscape(node.id)}`);
        break;
      }
      const parent: Element | null = node.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const same = Array.from(parent.children).filter((child) => child.tagName === node!.tagName);
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag);
      node = parent;
    }
    return parts.join(' > ');
  };

  const roleOf = (el: Element): string => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      const type = (el as HTMLInputElement).type;
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'submit' || type === 'button' || type === 'reset' || type === 'image') return 'button';
      if (type === 'range') return 'slider';
      return 'textbox';
    }
    if (tag === 'summary') return 'button';
    if (tag === 'label') return 'label';
    return 'clickable';
  };

  const nameOf = (el: Element): string => {
    const aria = el.getAttribute('aria-label');
    if (aria) return clean(aria);
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
      if (clean(text)) return clean(text);
    }
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const input = el as HTMLInputElement;
      if (input.id) {
        const label = document.querySelector(`label[for="${cssEscape(input.id)}"]`);
        if (label && clean(label.textContent)) return clean(label.textContent);
      }
      const wrapping = el.closest('label');
      if (wrapping && clean(wrapping.textContent)) return clean(wrapping.textContent);
      if (input.type === 'submit' || input.type === 'button') return clean(input.value);
      return clean(input.placeholder || input.name || input.title || '');
    }
    const text = clean((el as HTMLElement).innerText);
    if (text) return text;
    const img = el.querySelector('img[alt]');
    if (img) return clean(img.getAttribute('alt'));
    return clean(el.getAttribute('title') || '');
  };

  const selectors =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, label[for], ' +
    '[role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], ' +
    '[role="menuitem"], [role="option"], [onclick], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
  const candidates = new Set<Element>(Array.from(document.querySelectorAll(selectors)));

  // H5 页面常把点击事件绑在 div 上：补上 cursor 为 pointer 的最外层元素
  const all = document.body ? Array.from(document.body.querySelectorAll('*')) : [];
  if (all.length < 6000) {
    for (const el of all) {
      if (candidates.has(el)) continue;
      const tag = el.tagName.toLowerCase();
      if (tag === 'html' || tag === 'body' || tag === 'script' || tag === 'style') continue;
      if (getComputedStyle(el).cursor !== 'pointer') continue;
      const parent = el.parentElement;
      if (parent && parent !== document.body && getComputedStyle(parent).cursor === 'pointer') continue;
      if (el.closest('a[href], button, [role="button"]')) continue;
      candidates.add(el);
    }
  }

  // 选中态：除了 ARIA 属性，H5 页面常用 class 表示（selected / active / checked / current）。
  // 只看结构读不到颜色高亮，这个标记避免把「有选中样式」误判成「没有选中反馈」。
  const SELECTED_CLASS = /(^|[\s_-])(selected|active|checked|current|chosen|is-on)([\s_-]|$)/i;
  const isMarkedSelected = (el: Element): boolean =>
    el.getAttribute('aria-checked') === 'true' ||
    el.getAttribute('aria-selected') === 'true' ||
    el.getAttribute('aria-pressed') === 'true' ||
    (el.getAttribute('aria-current') ?? 'false') !== 'false' ||
    SELECTED_CLASS.test(typeof el.className === 'string' ? el.className : '');

  const elements: RawElement[] = [];
  for (const el of candidates) {
    if (!isVisible(el)) continue;
    const rect = el.getBoundingClientRect();
    const visible = inViewport(rect);
    const covered = visible && isOccluded(el, rect);
    const tag = el.tagName.toLowerCase();
    const input = el as HTMLInputElement;
    const isField = tag === 'input' || tag === 'textarea' || tag === 'select';
    const type = isField ? input.type : undefined;
    const name = nameOf(el);
    if (!name && !isField) {
      // 没有名字的纯图标按钮保留，其他没名字的可点击容器跳过
      if (!(tag === 'button' || tag === 'a' || el.getAttribute('role') === 'button')) continue;
    }
    elements.push({
      role: roleOf(el),
      tag,
      name,
      type,
      value: isField ? (type === 'password' ? (input.value ? '***' : '') : clean(input.value, 60)) : undefined,
      placeholder: isField ? clean(input.placeholder || '', 40) || undefined : undefined,
      href: tag === 'a' ? (el as HTMLAnchorElement).href : undefined,
      disabled: input.disabled === true || el.getAttribute('aria-disabled') === 'true' || undefined,
      checked: type === 'checkbox' || type === 'radio' ? input.checked : isMarkedSelected(el) || undefined,
      inViewport: visible,
      covered,
      inForm: !!el.closest('form'),
      box: { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
      selector: selectorOf(el),
    });
  }
  elements.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);

  // 视口内可见文本。同一个块级容器里的行内文本拼成一行：
  // 「<b>3</b><span>/ 3</span>」读作「3 / 3」，而不是拆成两段或丢掉单个字符。
  const texts: string[] = [];
  let total = 0;
  if (document.body) {
    const blockCache = new Map<Element, Element>();
    const blockOf = (start: Element): Element => {
      const cached = blockCache.get(start);
      if (cached) return cached;
      let el: Element = start;
      while (el.parentElement && el !== document.body) {
        const display = getComputedStyle(el).display;
        if (display !== 'inline' && display !== 'contents') break;
        el = el.parentElement;
      }
      blockCache.set(start, el);
      return el;
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    let currentBlock: Element | null = null;
    let parts: string[] = [];
    const flush = () => {
      const line = parts.join(' ').replace(/\s+/g, ' ').trim();
      // 单个标点或符号没有信息量
      if (line.length > 1 || /[\p{L}\p{N}]/u.test(line)) {
        texts.push(line);
        total += line.length + 1;
      }
      parts = [];
    };
    while (node && total < limits.maxText) {
      const value = (node.nodeValue ?? '').replace(/\s+/g, ' ').trim();
      const parent = node.parentElement;
      if (value && parent && !['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(parent.tagName)) {
        const rect = parent.getBoundingClientRect();
        if (inViewport(rect) && isVisible(parent)) {
          const block = blockOf(parent);
          if (block !== currentBlock) {
            if (parts.length) flush();
            currentBlock = block;
          }
          parts.push(value);
        }
      }
      node = walker.nextNode();
    }
    if (parts.length) flush();
  }

  const headings = Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]'))
    .filter(isVisible)
    .map((el) => clean((el as HTMLElement).innerText, 60))
    .filter(Boolean)
    .slice(0, 16);

  // 弹窗、浮层、提示
  const dialogs: Array<{ text: string; modal: boolean }> = [];
  const dialogNodes = Array.from(
    document.querySelectorAll(
      'dialog[open], [role="dialog"], [role="alertdialog"], [role="alert"], [aria-modal="true"], ' +
        '[class*="modal" i], [class*="dialog" i], [class*="popup" i], [class*="toast" i], [class*="overlay" i]',
    ),
  );
  for (const el of dialogNodes) {
    if (!isVisible(el)) continue;
    const rect = el.getBoundingClientRect();
    if (!inViewport(rect)) continue;
    const text = clean((el as HTMLElement).innerText, 200);
    if (!text || dialogs.some((item) => item.text.includes(text) || text.includes(item.text))) continue;
    // 盖住视口四分之一以上、或声明了模态的才算弹窗；其余是轻提示
    const area = (Math.min(rect.right, vw) - Math.max(rect.left, 0)) * (Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
    const modal =
      el.tagName === 'DIALOG' ||
      el.getAttribute('aria-modal') === 'true' ||
      el.getAttribute('role') === 'dialog' ||
      el.getAttribute('role') === 'alertdialog' ||
      area / (vw * vh) > 0.25;
    dialogs.push({ text, modal });
    if (dialogs.length >= 4) break;
  }

  const images = Array.from(document.images);
  return {
    url: location.href,
    title: document.title,
    viewport: { w: vw, h: vh },
    scroll: {
      y: Math.round(window.scrollY),
      height: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
    },
    headings,
    visibleText: texts.join('\n').slice(0, limits.maxText),
    elements: elements.slice(0, limits.maxElements),
    dialogs,
    stats: {
      forms: document.forms.length,
      images: images.length,
      brokenImages: images.filter((img) => img.complete && img.naturalWidth === 0 && !!img.getAttribute('src')).length,
      videos: document.querySelectorAll('video').length,
      iframes: document.querySelectorAll('iframe').length,
    },
  };
}

/** 确定性的视觉检查：不依赖模型，只看几何与样式。坐标是相对视口的。 */
export function visualChecks(): RawVisualIssue[] {
  const issues: RawVisualIssue[] = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clean = (text: string | null | undefined, max = 40) => {
    const value = (text ?? '').replace(/\s+/g, ' ').trim();
    return value.length > max ? `${value.slice(0, max)}…` : value;
  };
  const boxOf = (rect: DOMRect) => ({
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    w: Math.round(rect.width),
    h: Math.round(rect.height),
  });
  const visible = (el: Element) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) >= 0.05;
  };
  const inView = (rect: DOMRect) => rect.bottom > 0 && rect.top < vh;
  const describe = (el: Element) => {
    const text = clean((el as HTMLElement).innerText || el.getAttribute('aria-label') || el.getAttribute('alt') || '');
    const cls = typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/)[0]}` : '';
    return text ? `「${text}」` : `<${el.tagName.toLowerCase()}${cls}>`;
  };

  // 横向溢出
  const docWidth = document.documentElement.scrollWidth;
  if (docWidth > vw + 4) {
    let widest: Element | null = null;
    let widestRight = vw;
    for (const el of Array.from(document.body?.querySelectorAll('*') ?? []).slice(0, 4000)) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.right > widestRight + 1 && visible(el)) {
        widest = el;
        widestRight = rect.right;
      }
    }
    issues.push({
      kind: 'horizontal_overflow',
      key: widest ? describe(widest) : 'document',
      label: widest ? describe(widest) : '',
      a: docWidth,
      b: vw,
      box: widest ? boxOf(widest.getBoundingClientRect()) : undefined,
    });
  }

  // 点击区域过小（WCAG 2.2 的最低要求是 24×24 CSS 像素）
  const interactive = Array.from(
    document.querySelectorAll('a[href], button, [role="button"], input[type="checkbox"], input[type="radio"], [onclick]'),
  ).filter(visible);
  for (const el of interactive) {
    const rect = el.getBoundingClientRect();
    if (!inView(rect)) continue;
    // 行内文字链接不算
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.parentElement && clean(el.parentElement.textContent, 200).length > clean(el.textContent, 200).length + 8) continue;
    if (rect.width < 24 || rect.height < 24) {
      issues.push({
        kind: 'small_tap_target',
        key: describe(el),
        label: describe(el),
        a: Math.round(rect.width),
        b: Math.round(rect.height),
        box: boxOf(rect),
      });
    }
    if (issues.filter((item) => item.kind === 'small_tap_target').length >= 5) break;
  }

  // 文字被裁切（没有省略号的截断）
  let clipped = 0;
  for (const el of Array.from(document.body?.querySelectorAll('*') ?? []).slice(0, 4000)) {
    if (clipped >= 4) break;
    if (!el.childNodes.length || !Array.from(el.childNodes).some((node) => node.nodeType === 3 && (node.nodeValue ?? '').trim().length > 1)) continue;
    const html = el as HTMLElement;
    if (html.scrollWidth <= html.clientWidth + 2 || html.clientWidth < 8) continue;
    const style = getComputedStyle(el);
    if (style.overflowX !== 'hidden' && style.overflowX !== 'clip') continue;
    if (style.textOverflow === 'ellipsis' || !visible(el)) continue;
    const rect = el.getBoundingClientRect();
    if (!inView(rect)) continue;
    clipped += 1;
    issues.push({
      kind: 'clipped_text',
      key: describe(el),
      label: describe(el),
      a: html.scrollWidth,
      b: html.clientWidth,
      box: boxOf(rect),
    });
  }

  // 可点击元素互相遮挡
  const boxes = interactive
    .map((el) => ({ el, rect: el.getBoundingClientRect() }))
    .filter((item) => inView(item.rect))
    .slice(0, 80);
  let overlaps = 0;
  for (let i = 0; i < boxes.length && overlaps < 3; i += 1) {
    for (let j = i + 1; j < boxes.length && overlaps < 3; j += 1) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const h = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      if (w <= 0 || h <= 0) continue;
      const smaller = Math.min(a.rect.width * a.rect.height, b.rect.width * b.rect.height);
      if (smaller > 0 && (w * h) / smaller > 0.4) {
        overlaps += 1;
        issues.push({
          kind: 'overlap',
          key: `${describe(a.el)}|${describe(b.el)}`,
          label: describe(a.el),
          other: describe(b.el),
          box: boxOf(a.rect),
        });
      }
    }
  }

  // 加载失败的图片
  for (const img of Array.from(document.images)) {
    // 加载失败且没有尺寸的图片本身是 0×0，所以这里不要求可见
    if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) {
      const rect = img.getBoundingClientRect();
      issues.push({
        kind: 'broken_image',
        key: clean(img.getAttribute('src'), 120),
        label: clean(img.getAttribute('alt') || img.getAttribute('src'), 80),
        box: rect.width > 0 && rect.height > 0 ? boxOf(rect) : undefined,
      });
    }
    if (issues.filter((item) => item.kind === 'broken_image').length >= 4) break;
  }

  return issues;
}
