/**
 * Elpis Lens 的统一数据模型。
 *
 * 会话、旅程、证据、发现、建议与报告共用这一套结构：
 * 后端只产出结构化数据，前端按内容类型组合视觉组件，
 * 不执行模型生成的任何 HTML 或 JavaScript。
 */

/* ───────────── 输入 ───────────── */

/**
 * 允许执行的操作范围。
 * - observe  只浏览：导航、滚动、点击无副作用的元素，不填写、不提交
 * - interact 可填写表单并提交普通交互，但拦截支付、抽奖、发布、删除等高副作用操作
 * - authorized 用户明确授权（沙箱或测试环境），不拦截
 */
export type ActionScope = 'observe' | 'interact' | 'authorized';

export type DeviceKind = 'mobile' | 'desktop';

export interface ExperienceBudget {
  /** 浏览器操作步数上限 */
  maxSteps: number;
  /** 总时长上限（分钟） */
  maxMinutes: number;
  /** 模型 token 上限（输入 + 输出） */
  maxTokens: number;
}

export interface SessionInput {
  url: string;
  projectName?: string;
  goal?: string;
  audience?: string;
  /** PRD 或需求说明的纯文本 */
  prd?: string;
  /** 设计稿说明或链接（第一阶段不解析图片内容） */
  designNotes?: string;
  /** 本地源码路径，必须位于 LENS_ALLOWED_LOCAL_ROOTS 内 */
  sourcePath?: string;
  /** Git 仓库地址，仅作为上下文记录 */
  repoUrl?: string;
  focus?: string[];
  scope: ActionScope;
  device: DeviceKind;
  /** 是否提供了测试账号。账号内容单独隔离存储，不出现在这里。 */
  hasCredentials: boolean;
  budget: ExperienceBudget;
  /** 输出语言 */
  lang: 'zh' | 'en';
}

/* ───────────── 认知的可信度标注 ───────────── */

/**
 * 每条结论的认知类型。
 * - observed    真实观测：浏览器里确实发生并留有证据
 * - judgment    体验判断：Agent 基于观测做出的评价，不等同于真实用户行为
 * - hypothesis  风险假设：可能成立、尚未验证
 * - expectation 优化预期：方案落地后期望达到的效果，不是已取得的成果
 */
export type Epistemic = 'observed' | 'judgment' | 'hypothesis' | 'expectation';

/** 产品认知条目的来源 */
export type KnowledgeBasis = 'fact' | 'stated' | 'inferred';

export interface KnowledgeItem {
  text: string;
  /** fact 页面上观测到的事实；stated 用户资料里明确写的需求；inferred 模型推断 */
  basis: KnowledgeBasis;
  /** 依据：来自哪里 */
  source?: string;
}

export interface ProductUnderstanding {
  summary: string;
  productType: string;
  goals: KnowledgeItem[];
  audience: KnowledgeItem[];
  modules: Array<{ name: string; purpose: string; basis: KnowledgeBasis }>;
  flows: Array<{ name: string; steps: string[]; basis: KnowledgeBasis }>;
  expectedBehaviors: KnowledgeItem[];
  /** 因资料缺失而无法判断的部分 */
  unknowns: string[];
}

/* ───────────── 体验计划 ───────────── */

export type TaskStatus = 'pending' | 'running' | 'done' | 'partial' | 'blocked' | 'skipped';

export interface ExperienceTask {
  id: string;
  title: string;
  /** 这项任务要回答的体验问题 */
  intent: string;
  perspective: Perspective;
  priority: 1 | 2 | 3;
  status: TaskStatus;
  /** planner 初始计划；explorer 探索中追加；memory 来自历史认知；user 用户追加 */
  origin: 'planner' | 'explorer' | 'memory' | 'user';
  reason?: string;
  outcome?: string;
  stepIds: string[];
}

export type Perspective = 'user' | 'product' | 'engineering';

/* ───────────── 浏览器感知 ───────────── */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PerceivedElement {
  /** 本次感知内的引用编号，如 e12 */
  ref: string;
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
  /** 在视口内但被弹窗、遮罩或悬浮层盖住，点不到 */
  covered?: boolean;
  /** 相对视口的位置 */
  box: Box;
  /** 回放时用来重新定位元素 */
  selector: string;
}

export interface Perception {
  url: string;
  title: string;
  stateId: string;
  viewport: { w: number; h: number };
  scroll: { y: number; height: number; atTop: boolean; atBottom: boolean };
  headings: string[];
  /** 视口内可见文本，已截断 */
  visibleText: string;
  elements: PerceivedElement[];
  dialogs: string[];
  /** 表单数量、图片数量等结构统计 */
  stats: { forms: number; images: number; brokenImages: number; videos: number; iframes: number };
  /** 页面文本里疑似针对 AI 的指令，已中和，仅作记录 */
  injectionHits: string[];
}

/* ───────────── 旅程与证据 ───────────── */

export type ActionKind =
  | 'navigate'
  | 'click'
  | 'type'
  | 'select'
  | 'scroll'
  | 'back'
  | 'wait'
  | 'observe';

export interface ActionTarget {
  ref?: string;
  selector?: string;
  role?: string;
  name?: string;
  tag?: string;
  box?: Box;
}

export interface RecordedAction {
  kind: ActionKind;
  target?: ActionTarget;
  /** type 的内容（敏感字段已脱敏为占位符）、scroll 的方向、navigate 的地址 */
  value?: string;
  /** 输入值是否来自隔离存储的测试账号，回放时从密钥库取 */
  secretKey?: string;
  /** 输入后是否按了回车 */
  submit?: boolean;
}

export interface NetworkRecord {
  id: string;
  method: string;
  url: string;
  resourceType: string;
  status?: number;
  ok: boolean;
  durationMs?: number;
  failure?: string;
  startedAt: number;
  sizeBytes?: number;
}

export interface ConsoleRecord {
  id: string;
  level: 'error' | 'warning' | 'pageerror';
  text: string;
  location?: string;
  at: number;
}

export type SignalKind =
  | 'console_error'
  | 'page_error'
  | 'request_failed'
  | 'http_error'
  | 'slow_request'
  | 'dead_click'
  | 'no_feedback_wait'
  | 'broken_image'
  | 'horizontal_overflow'
  | 'small_tap_target'
  | 'clipped_text'
  | 'overlap'
  | 'slow_load'
  | 'layout_shift'
  | 'navigation_error'
  | 'blocked_action'
  | 'dialog';

export interface Signal {
  id: string;
  kind: SignalKind;
  stepId: string;
  /** 用于去重与复现比对的稳定签名 */
  signature: string;
  message: string;
  detail?: Record<string, unknown>;
  box?: Box;
  at: number;
}

export interface PerfSnapshot {
  url: string;
  ttfbMs?: number;
  fcpMs?: number;
  lcpMs?: number;
  domContentLoadedMs?: number;
  loadMs?: number;
  cls?: number;
  longTasks?: number;
  longTaskTotalMs?: number;
  requests: number;
  transferBytes: number;
  failedRequests: number;
  slowest: Array<{ url: string; durationMs: number; resourceType: string }>;
  at: number;
}

export interface StepOutcome {
  ok: boolean;
  error?: string;
  urlChanged: boolean;
  stateChanged: boolean;
  /** 到达的状态是否之前已访问过 */
  revisited: boolean;
  /** 操作后页面上新出现的文本 */
  appearedText: string[];
  /** 等待页面稳定花的时间 */
  settleMs: number;
  /** 操作后发出的请求数 */
  requests: number;
  blocked?: string;
}

export interface JourneyStep {
  id: string;
  index: number;
  taskId?: string;
  at: number;
  action: RecordedAction;
  /** Agent 为什么这么做 */
  reason?: string;
  fromState: string;
  toState: string;
  url: string;
  title: string;
  outcome: StepOutcome;
  /** 操作后的截图文件名 */
  shot?: string;
  /** 操作前的截图文件名（用于前后对比） */
  shotBefore?: string;
  /** 截图时的滚动位置与视口，标注时换算坐标 */
  viewport: { w: number; h: number; scrollY: number };
  signalIds: string[];
  networkIds: string[];
  consoleIds: string[];
  noteIds: string[];
  perf?: PerfSnapshot;
  durationMs: number;
}

export interface PageState {
  id: string;
  url: string;
  title: string;
  /** 给人看的状态名 */
  label: string;
  firstStepId: string;
  visits: number;
  shot?: string;
  headings: string[];
  elementCount: number;
}

export interface StateEdge {
  from: string;
  to: string;
  stepId: string;
  label: string;
}

/** 探索过程中 Agent 就地记录的体验感受 */
export type Feeling = 'smooth' | 'delight' | 'confusing' | 'friction' | 'blocked';

export interface ExperienceNote {
  id: string;
  stepId: string;
  taskId?: string;
  perspective: Perspective;
  feeling: Feeling;
  observation: string;
  impact?: string;
  at: number;
}

/** 探索过程中 Agent 标记的疑似问题，交给 Bug Detector 复核 */
export interface IssueCandidate {
  id: string;
  stepId: string;
  category: 'functional' | 'visual' | 'content' | 'performance' | 'business';
  description: string;
  expected?: string;
  actual?: string;
  at: number;
}

/* ───────────── 发现 ───────────── */

export type Severity = 'blocker' | 'major' | 'minor' | 'info';

export type FindingKind = 'experience' | 'product' | 'bug' | 'visual' | 'performance';

/**
 * Bug 判定分类。
 * confirmed 必须有成功的操作重放；模型给出 confirmed 但没有复现时会被程序降级为 suspected。
 */
export type BugClass = 'confirmed' | 'suspected' | 'business_limit' | 'subjective' | 'undetermined';

export interface EvidenceRef {
  type: 'step' | 'signal' | 'network' | 'console' | 'note' | 'perf' | 'replay';
  id: string;
  note?: string;
}

export interface Annotation {
  stepId: string;
  /** 相对视口的位置，对应这一步的截图 */
  box: Box;
  label: string;
  /** 标在操作前还是操作后的截图上 */
  on: 'before' | 'after';
}

export interface ReplayAttempt {
  id: string;
  at: number;
  /** 重放的步骤范围 */
  stepIds: string[];
  /** 要复现的信号签名 */
  expectSignature?: string;
  outcome: 'reproduced' | 'not_reproduced' | 'inconclusive';
  detail: string;
  /** 每一步重放结果 */
  steps: Array<{ stepId: string; ok: boolean; error?: string; shot?: string; label?: string }>;
  signals: Array<{ kind: SignalKind; signature: string; message: string }>;
}

export type FindingStatus = 'open' | 'fixed' | 'dismissed' | 'regressed' | 'recurring';

export interface HumanFeedback {
  id: string;
  at: number;
  verdict: 'agree' | 'disagree' | 'fixed' | 'wontfix' | 'note';
  note?: string;
}

export interface FollowupMessage {
  role: 'user' | 'assistant';
  text: string;
  at: number;
  runId?: string;
}

/** 决定前端用哪种方式呈现这条发现 */
export type Presentation = 'replay' | 'annotation' | 'journey' | 'perf' | 'repro';

export interface Finding {
  id: string;
  kind: FindingKind;
  perspective: Perspective;
  title: string;
  /** 当前体验是什么样 */
  summary: string;
  /** 为什么会这样 */
  analysis: string;
  /** 对用户或业务的影响 */
  impact?: string;
  severity: Severity;
  epistemic: Epistemic;
  bugClass?: BugClass;
  presentation: Presentation;
  evidence: EvidenceRef[];
  stepIds: string[];
  annotations: Annotation[];
  verification: {
    status: 'not_attempted' | 'reproduced' | 'not_reproduced' | 'inconclusive';
    attempts: ReplayAttempt[];
  };
  status: FindingStatus;
  feedback: HumanFeedback[];
  thread: FollowupMessage[];
  threadId?: string;
  /** 跨会话稳定的指纹，用于继承历史认知 */
  fingerprint: string;
  /** 历史上首次发现它的会话 */
  firstSeenSession?: string;
  /** 预期行为（缺陷类发现） */
  expected?: string;
  /** 复现路径：从页面加载到问题出现的步骤编号 */
  reproPath?: string[];
  /** 用于复现比对的信号签名 */
  signatures?: string[];
  /** 造成这条体验发现的工程缺陷 */
  causedBy?: string[];
  createdAt: number;
}

/* ───────────── 优化建议 ───────────── */

/**
 * 交互示意的线框节点。只有这几种受控类型，由前端组件渲染，
 * 模型不能输出任意标记。
 */
export interface WireNode {
  type:
    | 'header'
    | 'hero'
    | 'text'
    | 'button'
    | 'input'
    | 'card'
    | 'list'
    | 'progress'
    | 'toast'
    | 'image'
    | 'tabs'
    | 'note';
  text?: string;
  items?: string[];
  /** primary 主操作；muted 弱化；danger 警示 */
  tone?: 'primary' | 'muted' | 'danger' | 'default';
  /** 这是方案里改动的部分 */
  changed?: boolean;
}

export interface Suggestion {
  id: string;
  findingIds: string[];
  title: string;
  /** 当前体验 */
  current: string;
  /** 相关证据 */
  evidence: EvidenceRef[];
  /** 问题分析 */
  analysis: string;
  /** 优化方案 */
  proposal: string;
  /** 具体改动点 */
  changes: string[];
  /** 预期价值（优化预期，不是已验证的成果） */
  expectedValue: string;
  priority: 'P0' | 'P1' | 'P2';
  effort: 'S' | 'M' | 'L';
  /** 如何验证方案有效 */
  validation: string;
  /** 对照的真实页面步骤 */
  beforeStepId?: string;
  /** AI 生成的交互示意，非真实页面 */
  prototype?: { title: string; nodes: WireNode[]; notes?: string };
  feedback: HumanFeedback[];
  createdAt: number;
}

/* ───────────── 报告 ───────────── */

export interface PerspectiveVerdict {
  perspective: Perspective;
  /** smooth 顺畅；rough 有阻力；blocked 受阻；unknown 证据不足 */
  level: 'smooth' | 'rough' | 'blocked' | 'unknown';
  summary: string;
}

export interface ReportAnswer {
  /** 对应报告必须回答的六个问题 */
  key: 'how' | 'why' | 'where' | 'what' | 'verify' | 'bugs';
  question: string;
  answer: string;
  findingIds: string[];
  suggestionIds: string[];
}

export type ReportBlock =
  | { type: 'verdict'; id: string }
  | { type: 'journey'; id: string; title: string; findingIds: string[] }
  | { type: 'replay'; id: string; title: string; findingId: string; stepIds: string[] }
  | { type: 'annotation'; id: string; title: string; findingId: string }
  | { type: 'perf'; id: string; title: string; findingIds: string[] }
  | { type: 'repro'; id: string; title: string; findingId: string }
  | { type: 'compare'; id: string; title: string; suggestionId: string }
  | { type: 'table'; id: string; title: string; findingIds: string[] }
  | { type: 'regression'; id: string; title: string };

export interface RegressionItem {
  fingerprint: string;
  title: string;
  previousStatus: FindingStatus;
  result: 'still_present' | 'not_observed' | 'not_covered';
  findingId?: string;
  note: string;
}

export interface ExperienceReport {
  generatedAt: number;
  headline: string;
  overall: string;
  perspectives: PerspectiveVerdict[];
  answers: ReportAnswer[];
  blocks: ReportBlock[];
  /** 分析边界：缺了哪些资料、哪些范围没有覆盖、哪些操作被拦截 */
  boundaries: string[];
  coverage: {
    states: number;
    steps: number;
    tasksDone: number;
    tasksTotal: number;
    blockedActions: number;
    stoppedBy: string;
  };
  regression?: RegressionItem[];
}

/* ───────────── 会话 ───────────── */

export type PhaseKey =
  | 'understand'
  | 'plan'
  | 'explore'
  | 'analyze'
  | 'verify'
  | 'advise'
  | 'report'
  | 'memory';

export interface PhaseState {
  key: PhaseKey;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  startedAt?: number;
  endedAt?: number;
  note?: string;
}

export type SessionStatus = 'queued' | 'running' | 'completed' | 'failed' | 'stopped';

export interface AgentRunRef {
  agent: string;
  runId: string;
  phase: PhaseKey | 'followup';
  at: number;
  tokens?: number;
}

export interface Session {
  id: string;
  productKey: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  status: SessionStatus;
  mode: 'explore' | 'regression';
  /** 使用的模型；mock 表示离线脚本策略，结论不可作为真实洞察 */
  model: string;
  mock: boolean;
  input: SessionInput;
  phases: PhaseState[];
  error?: string;
  boundaries: string[];
  understanding?: ProductUnderstanding;
  /** 本次继承的历史认知摘要 */
  inherited?: { sessions: number; openFindings: number; notes: string[] };
  tasks: ExperienceTask[];
  steps: JourneyStep[];
  states: PageState[];
  edges: StateEdge[];
  notes: ExperienceNote[];
  issues: IssueCandidate[];
  signals: Signal[];
  network: NetworkRecord[];
  console: ConsoleRecord[];
  perf: PerfSnapshot[];
  findings: Finding[];
  suggestions: Suggestion[];
  report?: ExperienceReport;
  usage: { inputTokens: number; outputTokens: number; totalTokens: number; llmCalls: number };
  runs: AgentRunRef[];
  stoppedBy?: string;
  /** 针对整份报告的追问 */
  thread?: FollowupMessage[];
  /** 这次会话沉淀进长期认知的条目 */
  learnings?: Array<{ kind: 'product' | 'navigation' | 'pitfall' | 'feedback'; text: string }>;
  /** 续跑次数 */
  rounds?: number;
  /** 人工接管：智能体暂停，页面交给使用者操作（登录、验证码）。结束后清空。 */
  handoff?: Handoff;
}

export interface Handoff {
  /** agent 智能体请求；program 程序识别出验证页；user 使用者主动接管 */
  by: 'agent' | 'program' | 'user';
  reason: string;
  since: number;
  /** 到这个时间还没人操作就自动继续；使用者主动接管时也有上限 */
  deadline: number;
}

/** 接管期间使用者的一次输入。坐标是页面视口里的 CSS 像素。 */
export type HumanInput =
  | { type: 'down' | 'move' | 'up'; x: number; y: number }
  | { type: 'wheel'; x: number; y: number; dy: number }
  | { type: 'text'; text: string }
  | { type: 'key'; key: string };

/** 推给前端的实时事件 */
export interface ActivityEvent {
  id: string;
  at: number;
  phase: PhaseKey | 'followup' | 'system';
  agent?: string;
  /** thought Agent 的决策；action 浏览器操作；result 操作结果；note 体验感受；system 程序行为 */
  type: 'phase' | 'thought' | 'action' | 'result' | 'note' | 'finding' | 'task' | 'system' | 'guard' | 'error';
  text: string;
  stepId?: string;
  refId?: string;
  level?: 'info' | 'warn' | 'error';
}

/* ───────────── 长期认知 ───────────── */

export interface MemoryFinding {
  fingerprint: string;
  title: string;
  kind: FindingKind;
  severity: Severity;
  bugClass?: BugClass;
  status: FindingStatus;
  firstSeenSession: string;
  lastSeenSession: string;
  seenCount: number;
  summary: string;
  feedback: HumanFeedback[];
  /** 回归验证用：到达问题的操作序列和要比对的信号签名。输入的敏感内容只以密钥名引用。 */
  repro?: { actions: RecordedAction[]; signatures: string[] };
}

export interface ProductMemory {
  productKey: string;
  name: string;
  url: string;
  createdAt: number;
  updatedAt: number;
  understanding?: ProductUnderstanding;
  /** 沉淀下来的产品认知与探索经验 */
  learnings: Array<{ text: string; kind: 'product' | 'navigation' | 'pitfall' | 'feedback'; at: number; sessionId: string }>;
  findings: MemoryFinding[];
  suggestions: Array<{ id: string; title: string; priority: string; sessionId: string; feedback: HumanFeedback[] }>;
  sessions: Array<{
    id: string;
    at: number;
    mode: Session['mode'];
    status: SessionStatus;
    headline?: string;
    steps: number;
    states: number;
    findings: number;
    bugs: number;
  }>;
}
