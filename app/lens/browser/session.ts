import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { Browser, BrowserContext, CDPSession, Page, Request, Response } from 'playwright';
import type {
  ActionKind,
  ActionScope,
  Box,
  ConsoleRecord,
  DeviceKind,
  HumanInput,
  NetworkRecord,
  PerceivedElement,
  Perception,
  PerfSnapshot,
  RecordedAction,
  SignalKind,
  StepOutcome,
} from '../contracts/types';
import { decideAction } from '../security/action-policy';
import { neutralizeInjection, neutralizeInline } from '../security/injection';
import { isSensitiveField, redactText, redactUrl } from '../security/redact';
import { L } from '../settings';
import { assertUrlAllowed, checkSubRequest, sameSite, UrlGuardOptions } from '../security/url-guard';
import {
  initScript,
  perceive,
  RawElement,
  RawVisualIssue,
  readMutations,
  readPerf,
  resetMutations,
  visualChecks,
} from './page-scripts';

/**
 * 一个真实的 Chromium 会话。
 *
 * 这一层是确定性的：负责执行操作、等待页面稳定、采集截图、请求、日志和性能，
 * 并把观测到的异常整理成信号。它不做任何判断，判断交给 Agent。
 * 实时体验和 Bug 重放共用这一个类，保证两边行为一致。
 */

export interface RawSignal {
  kind: SignalKind;
  signature: string;
  message: string;
  detail?: Record<string, unknown>;
  box?: Box;
  at: number;
}

export interface ActionRequest {
  kind: ActionKind;
  /** 感知里的元素编号 */
  ref?: string;
  /** 回放时直接给定位信息 */
  target?: RecordedAction['target'];
  text?: string;
  /** 从隔离存储里取值的密钥名，如 username、password */
  secretKey?: string;
  submit?: boolean;
  direction?: 'down' | 'up' | 'top' | 'bottom';
  url?: string;
  ms?: number;
}

export interface ActionResult {
  action: RecordedAction;
  outcome: StepOutcome;
  before: { stateId: string; url: string };
  perception: Perception;
  signals: RawSignal[];
  network: NetworkRecord[];
  console: ConsoleRecord[];
  perf?: PerfSnapshot;
  shot?: string;
  shotBefore?: string;
  viewport: { w: number; h: number; scrollY: number };
  durationMs: number;
}

export interface BrowserSessionOptions {
  device: DeviceKind;
  headless: boolean;
  scope: ActionScope;
  /** 授权的起始地址，导航被限制在它所属的站点内 */
  origin: string;
  guard: UrlGuardOptions;
  /** 截图目录；不传则不保存截图 */
  shotsDir?: string;
  /** 隔离存储的测试账号，只在填写时使用 */
  secrets?: Record<string, string>;
  /**
   * 已保存的登录态文件（Playwright storageState：cookie 和 localStorage）。
   * 人工接管结束时写入；文件存在时，新建的浏览器上下文会带上它。
   */
  storageStatePath?: string;
  /** 实时画面回调 */
  onFrame?: (jpegBase64: string, meta: { w: number; h: number }) => void;
  /** 允许跟随离站跳转 */
  allowOffsite?: boolean;
  actionTimeoutMs?: number;
  navigationTimeoutMs?: number;
  slowRequestMs?: number;
}

/**
 * 移动端视口：390×844、2 倍屏、触摸输入、移动端 UA。
 *
 * 没有打开 Chromium 的 isMobile 模式：该模式下页面一旦有横向溢出，布局视口会被撑宽
 * （innerWidth 从 390 变成内容宽度），坐标命中、滚动和视口判断都会失真，操作不再可靠。
 * 代价是没有写 viewport meta 的页面不会按 980 宽缩放渲染，这类页面在活动页里很少见。
 */
const MOBILE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: false,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
};

const DESKTOP = {
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
};

/** 接管时允许转发的功能键；可打印字符走 insertText */
const HUMAN_KEYS = new Set(['Enter', 'Backspace', 'Delete', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

const MAX_NETWORK = 800;
const MAX_CONSOLE = 300;

function shortHash(value: string): string {
  return createHash('sha1').update(value).digest('hex').slice(0, 10);
}

/** 去掉数字和多余空白，让计时器、计数这类动态内容不影响状态判定。 */
function normalizeForState(text: string): string {
  return text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
}

function pathOf(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.host}${url.pathname}`;
  } catch {
    return raw;
  }
}

export function signatureOf(kind: SignalKind, parts: string[]): string {
  return `${kind}:${parts.map((part) => normalizeForState(part).slice(0, 120)).join('|')}`;
}

export class BrowserSession {
  private browser?: Browser;
  private context?: BrowserContext;
  private page?: Page;
  private cdp?: CDPSession;
  private elements = new Map<string, PerceivedElement & { inForm?: boolean }>();
  private lastPerception?: Perception;
  private inflight = new Map<Request, { id: string; startedAt: number }>();
  private lastNetworkAt = 0;
  private networkSeq = 0;
  private consoleSeq = 0;
  private pendingNetwork: NetworkRecord[] = [];
  private pendingConsole: ConsoleRecord[] = [];
  private pendingSignals: RawSignal[] = [];
  private seenVisualKeys = new Set<string>();
  private seenStates = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private lastFrameAt = 0;
  private frameTimer?: NodeJS.Timeout;
  private closed = false;
  private networkTotal = 0;
  private consoleTotal = 0;
  private secretsValues: string[];
  /** 人工接管中：使用者在操作页面，放开「不离开站点」的限制（登录常常要跳到统一登录域名） */
  humanControl = false;
  private touchDown = false;

  constructor(private readonly options: BrowserSessionOptions) {
    this.secretsValues = Object.values(options.secrets ?? {}).filter((value) => value && value.length >= 3);
  }

  get currentUrl(): string {
    return this.page?.url() ?? '';
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** 感知结果里某个编号对应的元素。 */
  describeRef(ref: string): PerceivedElement | undefined {
    return this.elements.get(ref);
  }

  /** 把并发进来的操作排成一队：Elpis 会并行执行同一轮里的多个工具调用，而浏览器只有一个。 */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async start(): Promise<void> {
    const { chromium } = await import('playwright');
    this.browser = await chromium.launch({
      headless: this.options.headless,
      args: ['--disable-blink-features=AutomationControlled'],
    });
    const device = this.options.device === 'mobile' ? MOBILE : DESKTOP;
    this.context = await this.browser.newContext({
      ...device,
      locale: 'zh-CN',
      ignoreHTTPSErrors: false,
      // 不授予任何权限：定位、通知、摄像头等一律拒绝
      permissions: [],
      ...(this.options.storageStatePath && fs.existsSync(this.options.storageStatePath)
        ? { storageState: this.options.storageStatePath }
        : {}),
    });
    this.context.setDefaultTimeout(this.options.actionTimeoutMs ?? 8000);
    this.context.setDefaultNavigationTimeout(this.options.navigationTimeoutMs ?? 30000);
    await this.context.addInitScript(initScript);

    // 页面内的每个请求都要过准入检查
    await this.context.route('**/*', async (route) => {
      const request = route.request();
      const url = request.url();
      try {
        const denied = await checkSubRequest(url, this.options.guard);
        if (denied) {
          this.pushSignal('blocked_action', [`network ${pathOf(url)}`], L(`已拦截对内部地址的请求：${redactUrl(url)}`, `Blocked a request to an internal address: ${redactUrl(url)}`), {
            reason: denied,
          });
          await route.abort('blockedbyclient');
          return;
        }
        if (
          !this.options.allowOffsite &&
          !this.humanControl &&
          request.isNavigationRequest() &&
          request.frame() === this.page?.mainFrame() &&
          !sameSite(url, this.options.origin)
        ) {
          this.pushSignal('blocked_action', [`offsite ${pathOf(url)}`], L(`已拦截离开授权站点的跳转：${redactUrl(url)}`, `Blocked navigation away from the authorized site: ${redactUrl(url)}`), {
            offsite: true,
            url: redactUrl(url),
          });
          await route.abort('blockedbyclient');
          return;
        }
        await route.continue();
      } catch {
        await route.abort().catch(() => undefined);
      }
    });

    const page = await this.context.newPage();
    await this.bindPage(page);
    // 第一个页面建好之后再监听，否则它自己也会被当成「新标签」
    this.context.on('page', (opened) => {
      void this.adoptPage(opened);
    });
  }

  /** 页面打开了新标签：同站的接管过来，其余的关掉并记录。 */
  private async adoptPage(page: Page): Promise<void> {
    if (page === this.page || this.closed) return;
    try {
      await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => undefined);
      const url = page.url();
      if (url && url !== 'about:blank' && sameSite(url, this.options.origin)) {
        const previous = this.page;
        await this.bindPage(page);
        await previous?.close().catch(() => undefined);
        this.pushSignal('dialog', ['new tab', pathOf(url)], L(`操作打开了新标签页，已切换过去：${redactUrl(url)}`, `The action opened a new tab; switched to it: ${redactUrl(url)}`), { newTab: true });
      } else {
        await page.close().catch(() => undefined);
      }
    } catch {
      /* 新页面已经关闭 */
    }
  }

  private async bindPage(page: Page): Promise<void> {
    this.page = page;
    page.on('console', (message) => {
      const type = message.type();
      if (type !== 'error' && type !== 'warning') return;
      const text = redactText(message.text(), this.secretsValues).slice(0, 500);
      const location = message.location();
      this.addConsole({
        level: type === 'error' ? 'error' : 'warning',
        text,
        location: location?.url ? `${pathOf(location.url)}:${location.lineNumber}` : undefined,
      });
      // 资源加载失败的报错由网络信号负责，这里不重复记
      if (type === 'error' && !/Failed to load resource/i.test(text)) {
        this.pushSignal('console_error', [text], L(`控制台报错：${text}`, `Console error: ${text}`));
      }
    });
    page.on('pageerror', (error) => {
      const text = redactText(error.message || String(error), this.secretsValues).slice(0, 500);
      this.addConsole({ level: 'pageerror', text, location: (error.stack ?? '').split('\n')[1]?.trim().slice(0, 200) });
      this.pushSignal('page_error', [text], L(`页面脚本抛出未捕获的异常：${text}`, `Uncaught exception in page script: ${text}`), {
        stack: redactText((error.stack ?? '').split('\n').slice(0, 4).join('\n'), this.secretsValues),
      });
    });
    page.on('dialog', (dialog) => {
      const message = redactText(dialog.message(), this.secretsValues).slice(0, 300);
      this.pushSignal('dialog', [dialog.type(), message], L(`页面弹出原生 ${dialog.type()} 对话框：${message}`, `The page opened a native ${dialog.type()} dialog: ${message}`), { type: dialog.type() });
      void (dialog.type() === 'beforeunload' ? dialog.dismiss() : dialog.accept()).catch(() => undefined);
    });
    page.on('request', (request) => {
      this.networkSeq += 1;
      this.inflight.set(request, { id: `n${this.networkSeq}`, startedAt: Date.now() });
      this.lastNetworkAt = Date.now();
    });
    page.on('requestfinished', (request) => {
      void this.finishRequest(request);
    });
    page.on('requestfailed', (request) => {
      void this.finishRequest(request, request.failure()?.errorText ?? 'failed');
    });
    page.on('crash', () => {
      this.pushSignal('navigation_error', ['crash'], L('页面崩溃', 'The page crashed'));
    });
    await this.startScreencast(page);
  }

  private async finishRequest(request: Request, failure?: string): Promise<void> {
    const started = this.inflight.get(request);
    this.inflight.delete(request);
    this.lastNetworkAt = Date.now();
    if (!started) return;
    const type = request.resourceType();
    const url = request.url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return;
    let response: Response | null = null;
    try {
      response = await request.response();
    } catch {
      response = null;
    }
    const status = response?.status();
    const durationMs = Date.now() - started.startedAt;
    const safeUrl = redactUrl(url, this.secretsValues).slice(0, 400);
    const aborted = failure ? /ERR_ABORTED|blockedbyclient|BLOCKED_BY_CLIENT/i.test(failure) : false;
    const ok = !failure && (status === undefined || status < 400);
    const interesting = type === 'xhr' || type === 'fetch' || type === 'document' || !ok;
    if (interesting) {
      const size = Number(response?.headers()['content-length']);
      this.addNetwork({
        id: started.id,
        method: request.method(),
        url: safeUrl,
        resourceType: type,
        status,
        ok,
        durationMs,
        failure: failure ? failure.slice(0, 120) : undefined,
        startedAt: started.startedAt,
        sizeBytes: Number.isFinite(size) ? size : undefined,
      });
    }
    if (failure && !aborted) {
      this.pushSignal('request_failed', [request.method(), pathOf(url), failure], L(`请求失败：${request.method()} ${safeUrl}（${failure}）`, `Request failed: ${request.method()} ${safeUrl} (${failure})`), {
        networkId: started.id,
        resourceType: type,
      });
    } else if (status !== undefined && status >= 400) {
      let body: string | undefined;
      if (type === 'xhr' || type === 'fetch') {
        body = await response!
          .text()
          .then((text) => redactText(text, this.secretsValues).slice(0, 300))
          .catch(() => undefined);
      }
      this.pushSignal('http_error', [request.method(), pathOf(url), String(status)], L(`请求返回 ${status}：${request.method()} ${safeUrl}`, `Request returned ${status}: ${request.method()} ${safeUrl}`), {
        networkId: started.id,
        status,
        resourceType: type,
        ...(body ? { body } : {}),
      });
    } else if ((type === 'xhr' || type === 'fetch' || type === 'document') && durationMs >= (this.options.slowRequestMs ?? 3000)) {
      this.pushSignal('slow_request', [request.method(), pathOf(url)], L(`请求耗时 ${durationMs}ms：${request.method()} ${safeUrl}`, `Request took ${durationMs}ms: ${request.method()} ${safeUrl}`), {
        networkId: started.id,
        durationMs,
        resourceType: type,
      });
    }
  }

  private addNetwork(record: NetworkRecord): void {
    this.networkTotal += 1;
    if (this.networkTotal > MAX_NETWORK) return;
    this.pendingNetwork.push(record);
  }

  private addConsole(record: Omit<ConsoleRecord, 'id' | 'at'>): void {
    this.consoleTotal += 1;
    if (this.consoleTotal > MAX_CONSOLE) return;
    this.consoleSeq += 1;
    this.pendingConsole.push({ id: `c${this.consoleSeq}`, at: Date.now(), ...record });
  }

  private pushSignal(kind: SignalKind, signatureParts: string[], message: string, detail?: Record<string, unknown>, box?: Box): void {
    this.pendingSignals.push({
      kind,
      signature: signatureOf(kind, signatureParts),
      // 信号文字会进入模型上下文，里面的页面内容同样要中和
      message: neutralizeInline(message.slice(0, 400)).text,
      detail,
      box,
      at: Date.now(),
    });
  }

  /* ───────────── 实时画面 ───────────── */

  private async startScreencast(page: Page): Promise<void> {
    if (!this.options.onFrame) return;
    await this.cdp?.detach().catch(() => undefined);
    this.cdp = undefined;
    try {
      const cdp = await page.context().newCDPSession(page);
      this.cdp = cdp;
      cdp.on('Page.screencastFrame', (frame) => {
        void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => undefined);
        const now = Date.now();
        if (now - this.lastFrameAt < 140) return;
        this.lastFrameAt = now;
        this.options.onFrame?.(frame.data, { w: frame.metadata.deviceWidth, h: frame.metadata.deviceHeight });
      });
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 55, everyNthFrame: 1 });
    } catch {
      /* 不支持 screencast 时由下面的定时截图兜底 */
    }
    if (!this.frameTimer) {
      // 画面静止时 screencast 不出帧；定时补一帧，保证新打开的观察者也能马上看到画面
      this.frameTimer = setInterval(() => {
        if (this.closed || Date.now() - this.lastFrameAt < 1500) return;
        void this.emitStillFrame();
      }, 1500);
    }
  }

  private async emitStillFrame(): Promise<void> {
    if (!this.page || this.closed || !this.options.onFrame) return;
    try {
      const buffer = await this.page.screenshot({ type: 'jpeg', quality: 55, timeout: 3000, scale: 'css' });
      this.lastFrameAt = Date.now();
      const viewport = this.page.viewportSize() ?? { width: 0, height: 0 };
      this.options.onFrame(buffer.toString('base64'), { w: viewport.width, h: viewport.height });
    } catch {
      /* 页面正在跳转，下次再试 */
    }
  }

  /* ───────────── 人工接管 ───────────── */

  /**
   * 把使用者的一次输入送进页面。只在人工接管期间由运行时调用。
   * 这里不记录任何内容：使用者可能正在输入密码或验证码。
   */
  async human(input: HumanInput): Promise<void> {
    return this.enqueue(async () => {
      const page = this.requirePage();
      const viewport = page.viewportSize() ?? { width: 1280, height: 800 };
      const clamp = (value: number, max: number) => Math.min(Math.max(Math.round(Number(value) || 0), 0), max - 1);
      switch (input.type) {
        case 'down':
        case 'move':
        case 'up': {
          const x = clamp(input.x, viewport.width);
          const y = clamp(input.y, viewport.height);
          if (this.options.device === 'mobile') {
            // 移动端页面（包括滑块验证）监听的是触摸事件
            if (input.type === 'move' && !this.touchDown) return;
            const cdp = this.cdp ?? (this.cdp = await page.context().newCDPSession(page));
            const type = input.type === 'down' ? 'touchStart' : input.type === 'move' ? 'touchMove' : 'touchEnd';
            await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: input.type === 'up' ? [] : [{ x, y }] });
            this.touchDown = input.type !== 'up';
          } else {
            await page.mouse.move(x, y);
            if (input.type === 'down') await page.mouse.down();
            if (input.type === 'up') await page.mouse.up();
          }
          return;
        }
        case 'wheel': {
          await page.mouse.move(clamp(input.x, viewport.width), clamp(input.y, viewport.height));
          await page.mouse.wheel(0, Math.min(Math.max(Number(input.dy) || 0, -2000), 2000));
          return;
        }
        case 'text':
          await page.keyboard.insertText(String(input.text ?? '').slice(0, 500));
          return;
        case 'key':
          if (HUMAN_KEYS.has(input.key)) await page.keyboard.press(input.key);
          return;
        default:
          return;
      }
    });
  }

  /** 把当前的 cookie 和 localStorage 存成登录态文件（权限 0600）。 */
  async saveState(file: string): Promise<boolean> {
    if (!this.context || this.closed) return false;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const state = await this.context.storageState();
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(tmp, file);
      return true;
    } catch {
      return false;
    }
  }

  /* ───────────── 感知 ───────────── */

  async observe(): Promise<Perception> {
    return this.enqueue(() => this.perceiveNow());
  }

  private async perceiveNow(): Promise<Perception> {
    const page = this.requirePage();
    let raw;
    try {
      raw = await page.evaluate(perceive, { maxElements: 90, maxText: 2400 });
    } catch {
      // 页面正在跳转时执行上下文会被销毁，等一下再读
      await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => undefined);
      raw = await page.evaluate(perceive, { maxElements: 90, maxText: 2400 });
    }

    const injectionHits: string[] = [];
    const scanned = neutralizeInjection(redactText(raw.visibleText, this.secretsValues));
    injectionHits.push(...scanned.hits);

    this.elements.clear();
    const elements: PerceivedElement[] = raw.elements.map((element: RawElement, index: number) => {
      const ref = `e${index + 1}`;
      const inline = neutralizeInline(redactText(element.name, this.secretsValues));
      if (inline.hit) injectionHits.push(element.name.slice(0, 200));
      const perceived: PerceivedElement & { inForm?: boolean } = {
        ref,
        role: element.role,
        tag: element.tag,
        name: inline.text,
        type: element.type,
        value: element.value && isSensitiveField(element.type, element.name) ? '***' : element.value,
        placeholder: element.placeholder,
        href: element.href ? redactUrl(element.href, this.secretsValues) : undefined,
        disabled: element.disabled,
        checked: element.checked,
        inViewport: element.inViewport,
        covered: element.covered || undefined,
        box: element.box,
        selector: element.selector,
        inForm: element.inForm,
      };
      this.elements.set(ref, perceived);
      return perceived;
    });

    const headings = raw.headings.map((heading) => neutralizeInline(heading).text);
    const cleanDialog = (text: string) => neutralizeInjection(redactText(text, this.secretsValues)).text;
    const dialogs = raw.dialogs.map((dialog) => cleanDialog(dialog.text));
    // 只有模态弹窗算进状态；一闪而过的轻提示不算
    const modals = raw.dialogs.filter((dialog) => dialog.modal).map((dialog) => cleanDialog(dialog.text));
    const stateId = this.computeStateId(raw.url, headings, elements, modals);
    const perception: Perception = {
      url: redactUrl(raw.url, this.secretsValues),
      title: neutralizeInline(raw.title).text,
      stateId,
      viewport: raw.viewport,
      scroll: {
        y: raw.scroll.y,
        height: raw.scroll.height,
        atTop: raw.scroll.y <= 2,
        atBottom: raw.scroll.y + raw.viewport.h >= raw.scroll.height - 4,
      },
      headings,
      visibleText: scanned.text,
      elements,
      dialogs,
      stats: raw.stats,
      injectionHits,
    };
    this.lastPerception = perception;
    return perception;
  }

  /**
   * 页面状态指纹：地址路径 + 标题结构 + 可交互元素集合 + 是否有弹窗。
   * 不含滚动位置和数字，所以滚动、倒计时不会被当成新状态。
   */
  private computeStateId(url: string, headings: string[], elements: PerceivedElement[], dialogs: string[]): string {
    let location = url;
    try {
      const parsed = new URL(url);
      location = `${parsed.host}${parsed.pathname}${parsed.hash.split('?')[0]}`;
    } catch {
      /* 保留原值 */
    }
    const controls = Array.from(new Set(elements.map((element) => `${element.role}:${normalizeForState(element.name)}`))).sort();
    const basis = [
      location,
      headings.map(normalizeForState).join('|'),
      controls.join('|'),
      dialogs.length ? `dialog:${normalizeForState(dialogs[0]!).slice(0, 80)}` : '',
    ].join('\n');
    return `s_${shortHash(basis)}`;
  }

  /* ───────────── 操作 ───────────── */

  async act(request: ActionRequest, stepId: string): Promise<ActionResult> {
    return this.enqueue(() => this.actNow(request, stepId));
  }

  private requirePage(): Page {
    if (!this.page || this.closed) throw new Error(L('浏览器会话已结束', 'The browser session has ended'));
    return this.page;
  }

  private async actNow(request: ActionRequest, stepId: string): Promise<ActionResult> {
    const page = this.requirePage();
    const startedAt = Date.now();
    const before = {
      stateId: this.lastPerception?.stateId ?? 's_start',
      url: this.lastPerception?.url ?? '',
    };
    // 比较前去掉数字：倒计时、计数跳动不算新出现的内容
    const beforeText = new Set((this.lastPerception?.visibleText ?? '').split('\n').map(normalizeForState));
    const requestsBefore = this.networkSeq;

    // 丢掉上一步之后零星到达的数据的归属问题：这一步之前的都算这一步之前
    const action: RecordedAction = { kind: request.kind };
    let error: string | undefined;
    let blocked: string | undefined;
    let mutations = { count: -1, firstAfterMs: null as number | null };
    let shotBefore: string | undefined;

    try {
      await page.evaluate(resetMutations).catch(() => undefined);
      switch (request.kind) {
        case 'navigate': {
          const target = request.url ?? '';
          action.value = redactUrl(target, this.secretsValues);
          const allowed = await assertUrlAllowed(target, this.options.guard);
          if (this.lastPerception && !this.options.allowOffsite && !sameSite(allowed.toString(), this.options.origin)) {
            blocked = L(`不能离开授权站点：${allowed.host}`, `Leaving the authorized site is not allowed: ${allowed.host}`);
            break;
          }
          const response = await page.goto(allowed.toString(), { waitUntil: 'domcontentloaded' });
          if (response && response.status() >= 400) {
            this.pushSignal('navigation_error', [pathOf(target), String(response.status())], L(`页面返回 ${response.status()}：${redactUrl(target)}`, `The page returned ${response.status()}: ${redactUrl(target)}`), {
              status: response.status(),
            });
          }
          break;
        }
        case 'back': {
          await page.goBack({ waitUntil: 'domcontentloaded' });
          break;
        }
        case 'scroll': {
          const direction = request.direction ?? 'down';
          action.value = direction;
          await page.evaluate((dir) => {
            const step = Math.round(window.innerHeight * 0.8);
            if (dir === 'top') window.scrollTo({ top: 0 });
            else if (dir === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight });
            else window.scrollBy({ top: dir === 'up' ? -step : step });
          }, direction);
          break;
        }
        case 'wait': {
          const ms = Math.min(Math.max(request.ms ?? 1000, 200), 5000);
          action.value = String(ms);
          await page.waitForTimeout(ms);
          break;
        }
        case 'observe':
          break;
        case 'click':
        case 'type':
        case 'select': {
          const element = request.ref ? this.elements.get(request.ref) : undefined;
          if (request.ref && !element) {
            throw new Error(L(`元素 ${request.ref} 不在当前页面的感知结果里，请先重新观察页面`, `Element ${request.ref} is not in the current perception; observe the page again`));
          }
          const target = element
            ? { ref: element.ref, selector: element.selector, role: element.role, name: element.name, tag: element.tag, box: element.box }
            : request.target;
          if (!target) throw new Error(L('缺少操作目标', 'Missing action target'));
          action.target = target;

          const decision = decideAction({
            scope: this.options.scope,
            kind: request.kind,
            target: { ...target, type: element?.type, href: element?.href, inForm: element?.inForm },
          });
          if (!decision.allowed) {
            blocked = decision.reason;
            this.pushSignal('blocked_action', [request.kind, target.name ?? target.selector ?? ''], decision.reason ?? L('操作被拦截', 'Action blocked'), {
              risk: decision.risk,
              scope: this.options.scope,
            }, target.box);
            break;
          }
          if (element?.disabled) throw new Error(L(`「${element.name}」处于禁用状态，无法操作`, `"${element.name}" is disabled`));

          const locator = await this.locate(target);
          if (request.kind === 'click') {
            await locator.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => undefined);
            const box = await locator.boundingBox().catch(() => null);
            if (box) action.target = { ...target, box: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) } };
            // 点击前留一张图：回放时在这张图上标出点击位置
            shotBefore = await this.capture(`${stepId}_before`);
            await this.clickLocator(locator);
          } else if (request.kind === 'type') {
            let text = request.text ?? '';
            if (request.secretKey) {
              const secret = this.options.secrets?.[request.secretKey];
              if (!secret) throw new Error(L(`没有提供名为 ${request.secretKey} 的测试账号字段`, `No test credential named ${request.secretKey} was provided`));
              text = secret;
              action.secretKey = request.secretKey;
              action.value = `{{secret:${request.secretKey}}}`;
            } else {
              action.value = isSensitiveField(element?.type, element?.name) ? '***' : redactText(text, this.secretsValues).slice(0, 200);
            }
            await locator.fill(text);
            if (request.submit) {
              action.submit = true;
              await locator.press('Enter');
            }
          } else {
            action.value = request.text ?? '';
            await locator.selectOption({ label: request.text ?? '' }).catch(async () => {
              await locator.selectOption(request.text ?? '');
            });
          }
          break;
        }
        default:
          throw new Error(`不支持的操作：${String(request.kind)}`);
      }
    } catch (caught) {
      error = this.describeError(caught);
    }

    const settleMs = blocked || request.kind === 'observe' ? 0 : await this.settle(page);
    mutations = await this.requirePage().evaluate(readMutations).catch(() => mutations);

    const perception = await this.perceiveNow();
    const requestCount = this.networkSeq - requestsBefore;
    const urlChanged = pathOf(perception.url) !== pathOf(before.url) && before.url !== '';
    const stateChanged = perception.stateId !== before.stateId;
    const revisited = this.seenStates.has(perception.stateId);
    this.seenStates.add(perception.stateId);
    const appearedText = perception.visibleText
      .split('\n')
      .filter((line) => line.length > 1 && !beforeText.has(normalizeForState(line)))
      .slice(0, 12)
      .map((line) => line.slice(0, 120));

    // 点了没反应：没有跳转、没有状态变化、DOM 没动、也没发请求
    // 已选中的标签页再点一次本来就不会变，不算
    const passive = action.target?.role === 'tab' || action.target?.role === 'option';
    if (request.kind === 'click' && !passive && !error && !blocked && !urlChanged && !stateChanged && mutations.count === 0 && requestCount === 0) {
      this.pushSignal('dead_click', [action.target?.role ?? '', action.target?.name ?? action.target?.selector ?? ''], L(`点击「${action.target?.name || action.target?.selector}」后页面没有任何变化：没有跳转、没有内容更新、没有发出请求`, `Nothing happened after clicking "${action.target?.name || action.target?.selector}": no navigation, no content change, no request`), undefined, action.target?.box);
    }
    // 点了以后长时间没有任何界面反馈
    if (
      (request.kind === 'click' || (request.kind === 'type' && request.submit)) &&
      !error &&
      !blocked &&
      requestCount > 0 &&
      settleMs >= 1500 &&
      (mutations.firstAfterMs === null || mutations.firstAfterMs >= 1000)
    ) {
      const waited = mutations.firstAfterMs === null ? settleMs : mutations.firstAfterMs;
      this.pushSignal(
        'no_feedback_wait',
        [action.target?.role ?? '', action.target?.name ?? ''],
        L(`点击「${action.target?.name || action.target?.selector}」后界面约 ${waited}ms 没有任何变化（期间有请求在进行，但没有加载提示）`, `The interface showed no change for about ${waited}ms after clicking "${action.target?.name || action.target?.selector}" (a request was in flight, with no loading indicator)`),
        { waitedMs: waited, settleMs },
        action.target?.box,
      );
    }

    // 页面级检查只在到达新状态或刚加载时做
    let perf: PerfSnapshot | undefined;
    if (!blocked && !error && (request.kind === 'navigate' || urlChanged || (stateChanged && !revisited))) {
      await this.collectVisual(page);
    }
    if (!blocked && !error && (request.kind === 'navigate' || urlChanged)) {
      perf = await this.collectPerf(page, perception.url);
    }

    const shot = await this.capture(stepId);
    const signals = this.pendingSignals.splice(0);
    const network = this.pendingNetwork.splice(0);
    const consoleRecords = this.pendingConsole.splice(0);

    return {
      action,
      outcome: {
        ok: !error && !blocked,
        error,
        urlChanged,
        stateChanged,
        revisited,
        appearedText,
        settleMs,
        requests: requestCount,
        blocked,
      },
      before,
      perception,
      signals,
      network,
      console: consoleRecords,
      perf,
      shot,
      shotBefore,
      viewport: { w: perception.viewport.w, h: perception.viewport.h, scrollY: perception.scroll.y },
      durationMs: Date.now() - startedAt,
    };
  }

  /**
   * 点击。Playwright 按坐标做命中检查，偶尔会在动画或缩放中的页面上误判「被遮挡」。
   * 这种情况下在页面里再确认一次：元素确实没被盖住就直接触发它的点击事件，确实被盖住才报错。
   */
  private async clickLocator(locator: import('playwright').Locator): Promise<void> {
    try {
      const timeout = Math.min(this.options.actionTimeoutMs ?? 8000, 4000);
      // 移动端用 tap：依次触发 touchstart、touchend、mousedown、click，只监听触摸事件的页面也能响应
      if (this.options.device === 'mobile') await locator.tap({ timeout });
      else await locator.click({ timeout });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      if (!/intercepts pointer events/i.test(message)) throw caught;
      const reachable = await locator
        .evaluate((el) => {
          const rect = el.getBoundingClientRect();
          const x = Math.min(Math.max(rect.left + rect.width / 2, 1), window.innerWidth - 1);
          const y = Math.min(Math.max(rect.top + rect.height / 2, 1), window.innerHeight - 1);
          const top = document.elementFromPoint(x, y);
          return !!top && (top === el || el.contains(top) || top.contains(el));
        })
        .catch(() => false);
      if (!reachable) throw caught;
      await locator.evaluate((el) => (el as HTMLElement).click());
    }
  }

  private describeError(caught: unknown): string {
    const message = caught instanceof Error ? caught.message : String(caught);
    const first = message.split('\n')[0] ?? message;
    if (/Timeout \d+ms exceeded/i.test(message)) {
      if (/intercepts pointer events/i.test(message)) return L('元素被其他内容遮挡，点击没有落到它上面', 'The element is covered by other content; the click did not reach it');
      if (/not visible|hidden/i.test(message)) return L('元素不可见，无法操作', 'The element is not visible');
      return L('操作超时：', 'Action timed out: ') + redactText(first, this.secretsValues).slice(0, 160);
    }
    if (/net::ERR_/i.test(message)) return L('页面加载失败：', 'Page failed to load: ') + redactText(first, this.secretsValues).slice(0, 160);
    return redactText(first, this.secretsValues).slice(0, 200);
  }

  /** 按选择器定位，选择器失效时退回到角色加名称。 */
  private async locate(target: NonNullable<RecordedAction['target']>) {
    const page = this.requirePage();
    if (target.selector) {
      const bySelector = page.locator(target.selector);
      const count = await bySelector.count().catch(() => 0);
      if (count === 1) return bySelector;
      if (count > 1) return bySelector.first();
    }
    if (target.name) {
      const roles = ['button', 'link', 'textbox', 'checkbox', 'radio', 'tab', 'combobox', 'menuitem', 'option', 'switch'];
      if (target.role && roles.includes(target.role)) {
        const byRole = page.getByRole(target.role as 'button', { name: target.name.replace(/…$/, ''), exact: false });
        if ((await byRole.count().catch(() => 0)) > 0) return byRole.first();
      }
      const byText = page.getByText(target.name.replace(/…$/, ''), { exact: false });
      if ((await byText.count().catch(() => 0)) > 0) return byText.first();
    }
    throw new Error(L('找不到目标元素：', 'Target element not found: ') + (target.name || target.selector || '?'));
  }

  /** 等页面稳定：没有进行中的请求并且安静了一小段时间。返回等了多久。 */
  private async settle(page: Page): Promise<number> {
    const started = Date.now();
    const maxMs = 8000;
    const quietMs = 450;
    await page.waitForLoadState('domcontentloaded', { timeout: maxMs }).catch(() => undefined);
    // 给页面一点时间发起操作触发的请求
    await page.waitForTimeout(250).catch(() => undefined);
    while (Date.now() - started < maxMs) {
      const pending = Array.from(this.inflight.keys()).filter((request) => {
        const type = request.resourceType();
        return type === 'xhr' || type === 'fetch' || type === 'document' || type === 'script' || type === 'stylesheet';
      });
      if (pending.length === 0 && Date.now() - this.lastNetworkAt >= quietMs) break;
      await page.waitForTimeout(120).catch(() => undefined);
      if (this.closed) break;
    }
    return Date.now() - started;
  }

  private async collectVisual(page: Page): Promise<void> {
    try {
      const issues = await page.evaluate(visualChecks);
      const location = pathOf(page.url());
      for (const issue of issues) {
        const key = `${location}|${issue.kind}|${issue.key}`;
        if (this.seenVisualKeys.has(key)) continue;
        this.seenVisualKeys.add(key);
        this.pushSignal(issue.kind, [location, issue.key], neutralizeInline(this.describeVisual(issue)).text, undefined, issue.box);
      }
    } catch {
      /* 页面正在跳转，跳过这次检查 */
    }
  }

  private describeVisual(issue: RawVisualIssue): string {
    switch (issue.kind) {
      case 'horizontal_overflow':
        return L(
          `页面宽度 ${issue.a}px 超出视口 ${issue.b}px，可以横向滚动${issue.label ? `，最宽的元素是 ${issue.label}` : ''}`,
          `The page is ${issue.a}px wide, wider than the ${issue.b}px viewport, so it scrolls sideways${issue.label ? `; the widest element is ${issue.label}` : ''}`,
        );
      case 'small_tap_target':
        return L(
          `可点击元素 ${issue.label} 只有 ${issue.a}×${issue.b}px，小于 24×24px 的最低点击区域`,
          `Clickable element ${issue.label} is only ${issue.a}×${issue.b}px, below the 24×24px minimum target size`,
        );
      case 'clipped_text':
        return L(
          `文字 ${issue.label} 超出容器被直接裁掉（内容宽 ${issue.a}px，容器宽 ${issue.b}px，没有省略号）`,
          `Text ${issue.label} is cut off by its container (content ${issue.a}px, container ${issue.b}px, no ellipsis)`,
        );
      case 'overlap':
        return L(`可点击元素 ${issue.label} 与 ${issue.other} 互相遮挡`, `Clickable elements ${issue.label} and ${issue.other} overlap`);
      default:
        return L(`图片加载失败：${issue.label}`, `Image failed to load: ${issue.label}`);
    }
  }

  private async collectPerf(page: Page, url: string): Promise<PerfSnapshot | undefined> {
    try {
      // LCP 需要一点时间才稳定
      await page.waitForTimeout(300).catch(() => undefined);
      const raw = await page.evaluate(readPerf);
      const snapshot: PerfSnapshot = {
        url,
        ttfbMs: raw.ttfb,
        fcpMs: raw.fcp,
        lcpMs: raw.lcp,
        domContentLoadedMs: raw.dcl,
        loadMs: raw.load,
        cls: raw.cls,
        longTasks: raw.longTasks,
        longTaskTotalMs: raw.longTaskTotal,
        requests: raw.resources,
        transferBytes: raw.transferBytes,
        failedRequests: 0,
        slowest: raw.slowest.map((item) => ({ ...item, url: redactUrl(item.url, this.secretsValues).slice(0, 200) })),
        at: Date.now(),
      };
      if ((snapshot.lcpMs ?? 0) >= 4000) {
        this.pushSignal('slow_load', [pathOf(url), 'lcp'], L(`首屏最大内容绘制（LCP）为 ${snapshot.lcpMs}ms，超过 4000ms`, `Largest Contentful Paint is ${snapshot.lcpMs}ms, above 4000ms`), { lcpMs: snapshot.lcpMs });
      }
      if ((snapshot.cls ?? 0) >= 0.25) {
        this.pushSignal('layout_shift', [pathOf(url)], L(`页面加载过程中布局偏移（CLS）为 ${snapshot.cls}，超过 0.25`, `Cumulative Layout Shift is ${snapshot.cls}, above 0.25`), { cls: snapshot.cls });
      }
      return snapshot;
    } catch {
      return undefined;
    }
  }

  private async capture(stepId: string): Promise<string | undefined> {
    if (!this.options.shotsDir || !this.page) return undefined;
    try {
      fs.mkdirSync(this.options.shotsDir, { recursive: true });
      const file = `${stepId}.jpg`;
      await this.page.screenshot({
        path: path.join(this.options.shotsDir, file),
        type: 'jpeg',
        quality: 62,
        scale: 'css',
        timeout: 5000,
        animations: 'disabled',
      });
      return file;
    } catch {
      return undefined;
    }
  }

  /** 整页截图，用于报告封面。 */
  async captureFullPage(name: string): Promise<string | undefined> {
    return this.enqueue(async () => {
      if (!this.options.shotsDir || !this.page) return undefined;
      try {
        const file = `${name}.jpg`;
        await this.page.screenshot({
          path: path.join(this.options.shotsDir, file),
          type: 'jpeg',
          quality: 55,
          scale: 'css',
          fullPage: true,
          timeout: 8000,
        });
        return file;
      } catch {
        return undefined;
      }
    });
  }

  /** 当前视口截图（base64），给可选的视觉模型使用。 */
  async screenshotBase64(): Promise<string | undefined> {
    return this.enqueue(async () => {
      if (!this.page) return undefined;
      try {
        const buffer = await this.page.screenshot({ type: 'jpeg', quality: 60, scale: 'css', timeout: 5000 });
        return buffer.toString('base64');
      } catch {
        return undefined;
      }
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.frameTimer) clearInterval(this.frameTimer);
    await this.cdp?.detach().catch(() => undefined);
    await this.context?.close().catch(() => undefined);
    await this.browser?.close().catch(() => undefined);
  }
}
