import { t } from './i18n';

const clip = (text, max) => (text && text.length > max ? `${text.slice(0, max)}…` : text || '');

export function describeAction(action) {
  if (!action) return '';
  const name = action.target?.name || action.target?.selector || '';
  switch (action.kind) {
    case 'navigate':
      return t(`打开 ${action.value ?? ''}`, `Open ${action.value ?? ''}`);
    case 'click':
      return t(`点击「${clip(name, 30)}」`, `Click "${clip(name, 30)}"`);
    case 'type':
      return t(`在「${clip(name, 24)}」输入 ${action.value ?? ''}`, `Type ${action.value ?? ''} into "${clip(name, 24)}"`);
    case 'select':
      return t(`在「${clip(name, 24)}」选择 ${action.value ?? ''}`, `Select ${action.value ?? ''} in "${clip(name, 24)}"`);
    case 'scroll':
      return {
        down: t('向下滚动', 'Scroll down'),
        up: t('向上滚动', 'Scroll up'),
        top: t('滚动到顶部', 'Scroll to top'),
        bottom: t('滚动到底部', 'Scroll to bottom'),
      }[action.value ?? 'down'];
    case 'back':
      return t('返回上一页', 'Go back');
    case 'wait':
      return t(`等待 ${action.value ?? ''}ms`, `Wait ${action.value ?? ''}ms`);
    default:
      return t('观察页面', 'Observe the page');
  }
}

const SIGNALS = {
  console_error: ['控制台报错', 'Console error'],
  page_error: ['脚本异常', 'Script exception'],
  request_failed: ['请求失败', 'Request failed'],
  http_error: ['接口或资源报错', 'HTTP error'],
  slow_request: ['慢请求', 'Slow request'],
  dead_click: ['点击无反应', 'Dead click'],
  no_feedback_wait: ['等待无反馈', 'Wait without feedback'],
  broken_image: ['图片加载失败', 'Broken image'],
  horizontal_overflow: ['横向溢出', 'Horizontal overflow'],
  small_tap_target: ['点击区域过小', 'Small tap target'],
  clipped_text: ['文字被裁切', 'Clipped text'],
  overlap: ['元素遮挡', 'Overlap'],
  slow_load: ['加载慢', 'Slow load'],
  layout_shift: ['布局抖动', 'Layout shift'],
  navigation_error: ['页面打不开', 'Navigation error'],
  blocked_action: ['操作被拦截', 'Blocked action'],
  dialog: ['原生对话框', 'Native dialog'],
};
export const signalLabel = (kind) => (SIGNALS[kind] ? t(SIGNALS[kind][0], SIGNALS[kind][1]) : kind);

export const PHASES = ['understand', 'plan', 'explore', 'verify', 'analyze', 'advise', 'report', 'memory'];
const PHASE_LABEL = {
  understand: ['产品认知', 'Understand'],
  plan: ['体验计划', 'Plan'],
  explore: ['自主体验', 'Explore'],
  verify: ['问题验证', 'Verify'],
  analyze: ['体验分析', 'Analyze'],
  advise: ['优化建议', 'Advise'],
  report: ['生成报告', 'Report'],
  memory: ['认知沉淀', 'Remember'],
  followup: ['追问', 'Follow-up'],
  system: ['系统', 'System'],
};
export const phaseLabel = (key) => (PHASE_LABEL[key] ? t(PHASE_LABEL[key][0], PHASE_LABEL[key][1]) : key);

const AGENT_LABEL = {
  'product-analyst': ['产品分析师', 'Product Analyst'],
  'experience-planner': ['体验规划师', 'Experience Planner'],
  explorer: ['体验探索者', 'Explorer'],
  'bug-detective': ['缺陷侦探', 'Bug Detective'],
  'experience-analyst': ['体验分析师', 'Experience Analyst'],
  'optimization-advisor': ['优化顾问', 'Optimization Advisor'],
  'memory-curator': ['认知整理者', 'Memory Curator'],
  'experience-guide': ['体验向导', 'Experience Guide'],
};
export const agentLabel = (name) => (AGENT_LABEL[name] ? t(AGENT_LABEL[name][0], AGENT_LABEL[name][1]) : name || '');

export const severityLabel = (value) =>
  ({ blocker: t('阻断', 'Blocker'), major: t('重要', 'Major'), minor: t('一般', 'Minor'), info: t('提示', 'Info') })[value] || value;

export const epistemicLabel = (value) =>
  ({
    observed: t('真实观测', 'Observed'),
    judgment: t('体验判断', 'Judgment'),
    hypothesis: t('风险假设', 'Hypothesis'),
    expectation: t('优化预期', 'Expectation'),
  })[value] || value;

export const epistemicHint = (value) =>
  ({
    observed: t('浏览器里真实发生，留有记录', 'Happened in the browser and was recorded'),
    judgment: t('智能体基于观测做出的评价，不等同于真实用户行为', 'An evaluation by the agent based on observations; not real user behaviour'),
    hypothesis: t('可能成立，尚未验证', 'Plausible but not yet verified'),
    expectation: t('方案落地后期望达到的效果，尚未验证', 'What the change is expected to achieve; not yet validated'),
  })[value] || '';

export const bugClassLabel = (value) =>
  ({
    confirmed: t('已确认', 'Confirmed'),
    suspected: t('疑似缺陷', 'Suspected'),
    business_limit: t('业务限制', 'Business limit'),
    subjective: t('主观体验', 'Subjective'),
    undetermined: t('无法判断', 'Undetermined'),
  })[value] || value;

export const verificationLabel = (value) =>
  ({
    reproduced: t('重放已复现', 'Reproduced by replay'),
    not_reproduced: t('重放未复现', 'Not reproduced'),
    inconclusive: t('重放无法判断', 'Replay inconclusive'),
    not_attempted: t('未重放', 'Not replayed'),
  })[value] || value;

export const statusLabel = (value) =>
  ({
    open: t('待处理', 'Open'),
    fixed: t('已修复', 'Fixed'),
    dismissed: t('不处理', 'Dismissed'),
    regressed: t('修复后又出现', 'Regressed'),
    recurring: t('再次出现', 'Recurring'),
  })[value] || value;

export const kindLabel = (value) =>
  ({
    experience: t('体验', 'Experience'),
    product: t('产品', 'Product'),
    bug: t('缺陷', 'Bug'),
    visual: t('视觉', 'Visual'),
    performance: t('性能', 'Performance'),
  })[value] || value;

export const perspectiveLabel = (value) =>
  ({ user: t('用户视角', 'User'), product: t('产品视角', 'Product'), engineering: t('工程视角', 'Engineering') })[value] || value;

export const levelLabel = (value) =>
  ({ smooth: t('顺畅', 'Smooth'), rough: t('有阻力', 'Rough'), blocked: t('受阻', 'Blocked'), unknown: t('证据不足', 'Insufficient evidence') })[value] || value;

export const feelingLabel = (value) =>
  ({ smooth: t('顺畅', 'Smooth'), delight: t('惊喜', 'Delight'), confusing: t('困惑', 'Confusing'), friction: t('阻力', 'Friction'), blocked: t('受阻', 'Blocked') })[value] || value;

export const taskStatusLabel = (value) =>
  ({
    pending: t('待执行', 'Pending'),
    running: t('进行中', 'Running'),
    done: t('已完成', 'Done'),
    partial: t('部分完成', 'Partial'),
    blocked: t('受阻', 'Blocked'),
    skipped: t('未执行', 'Skipped'),
  })[value] || value;

export const sessionStatusLabel = (value) =>
  ({
    queued: t('排队中', 'Queued'),
    running: t('进行中', 'Running'),
    completed: t('已完成', 'Completed'),
    failed: t('失败', 'Failed'),
    stopped: t('已停止', 'Stopped'),
  })[value] || value;

export const basisLabel = (value) => ({ fact: t('事实', 'Fact'), stated: t('明确需求', 'Stated'), inferred: t('推断', 'Inferred') })[value] || value;

export const scopeLabel = (value) => ({ observe: t('只浏览', 'Observe only'), interact: t('可交互', 'Interact'), authorized: t('已授权', 'Authorized') })[value] || value;

export function timeAgo(at) {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return t('刚刚', 'just now');
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t(`${minutes} 分钟前`, `${minutes} min ago`);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t(`${hours} 小时前`, `${hours} h ago`);
  const days = Math.round(hours / 24);
  return t(`${days} 天前`, `${days} d ago`);
}

export function clock(at) {
  const date = new Date(at);
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

export const compact = (value) => {
  if (!Number.isFinite(value)) return '0';
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)}k`;
  return String(value);
};

export { clip };
