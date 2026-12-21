import type { ActionKind, ActionScope, ActionTarget } from '../contracts/types';
import { L } from '../settings';

/**
 * 操作范围策略：由程序而不是模型决定一个操作能不能执行。
 * 模型只能提出操作，越界的操作在这里被拦下并记录为分析边界。
 */

export type RiskCategory = 'payment' | 'lottery' | 'publish' | 'delete' | 'submit' | 'auth' | 'download';

export interface PolicyDecision {
  allowed: boolean;
  risk?: RiskCategory;
  reason?: string;
}

const RISK_PATTERNS: Array<{ risk: RiskCategory; pattern: RegExp }> = [
  {
    risk: 'payment',
    pattern:
      /支付|付款|购买|下单|立即抢购|结算|充值|开通会员|续费|去买单|提交订单|pay\b|checkout|purchase|buy now|place order|subscribe now|add to cart|加入购物车/i,
  },
  {
    risk: 'lottery',
    pattern: /抽奖|开始抽|立即抽|抽一次|开奖|领取奖|兑换|领红包|开红包|拆红包|lottery|draw now|spin|redeem|claim (reward|prize)/i,
  },
  {
    risk: 'publish',
    pattern: /发布|发表|发送评论|提交评论|发帖|分享到|转发到|publish|post comment|send message|tweet/i,
  },
  {
    risk: 'delete',
    pattern: /删除|清空|注销|移除|解绑|退订|delete|remove|unsubscribe|deactivate|clear all/i,
  },
  { risk: 'download', pattern: /下载(app|应用|客户端)?$|立即下载|download/i },
];

const SUBMIT_PATTERN = /提交|确认|确定|完成|发送|投票|报名|预约|保存|下一步并提交|submit|confirm|send|vote|sign ?up|register|save/i;
const AUTH_PATTERN = /登录|注册|获取验证码|发送验证码|log ?in|sign ?in|get code|send code/i;

const RISK_LABEL: Record<RiskCategory, [string, string]> = {
  payment: ['支付或下单', 'a payment or order'],
  lottery: ['抽奖或领取奖励', 'a prize draw or reward claim'],
  publish: ['发布内容', 'publishing content'],
  delete: ['删除或注销', 'a deletion'],
  submit: ['提交真实数据', 'submitting real data'],
  auth: ['登录或获取验证码', 'signing in or requesting a code'],
  download: ['下载', 'a download'],
};

export function riskLabel(risk: RiskCategory): string {
  return L(RISK_LABEL[risk][0], RISK_LABEL[risk][1]);
}

/** 判断一个元素名称对应哪种业务副作用。 */
export function classifyRisk(name: string, extra = ''): RiskCategory | undefined {
  const text = `${name} ${extra}`.trim();
  if (!text) return undefined;
  for (const { risk, pattern } of RISK_PATTERNS) {
    if (pattern.test(text)) return risk;
  }
  if (AUTH_PATTERN.test(text)) return 'auth';
  if (SUBMIT_PATTERN.test(text)) return 'submit';
  return undefined;
}

export interface PolicyInput {
  scope: ActionScope;
  kind: ActionKind;
  target?: ActionTarget & { type?: string; href?: string; inForm?: boolean };
}

/**
 * - observe：不填写、不提交，任何有副作用的点击都拦截
 * - interact：可以填写并提交普通表单、登录测试账号，拦截支付、抽奖、发布、删除
 * - authorized：不拦截（要求用户确认这是沙箱、测试环境或已获授权）
 */
export function decideAction(input: PolicyInput): PolicyDecision {
  const { scope, kind, target } = input;
  if (scope === 'authorized') return { allowed: true };

  if (kind === 'type' || kind === 'select') {
    if (scope === 'observe') {
      return {
        allowed: false,
        risk: 'submit',
        reason: L(
          '当前操作范围为「只浏览」，不允许填写表单。需要体验表单流程请把范围调整为「可交互」。',
          'The action scope is "observe only", so forms cannot be filled in. Switch to "interact" to experience form flows.',
        ),
      };
    }
    return { allowed: true };
  }

  if (kind !== 'click') return { allowed: true };

  const name = target?.name ?? '';
  const risk = classifyRisk(name, target?.href ?? '');
  const isSubmitControl = target?.type === 'submit' || (target?.inForm === true && target?.tag === 'button');

  if (scope === 'observe') {
    if (risk || isSubmitControl) {
      const category = risk ?? 'submit';
      return {
        allowed: false,
        risk: category,
        reason: L(
          `「${name || '该控件'}」可能触发${riskLabel(category)}，当前操作范围为「只浏览」，已拦截。`,
          `"${name || 'This control'}" may trigger ${riskLabel(category)}; blocked because the action scope is "observe only".`,
        ),
      };
    }
    return { allowed: true };
  }

  // interact
  if (risk && risk !== 'submit' && risk !== 'auth') {
    return {
      allowed: false,
      risk,
      reason: L(
        `「${name || '该控件'}」可能触发${riskLabel(risk)}，属于有业务副作用的操作，需要沙箱、测试环境或明确授权（操作范围「已授权」）才能执行。`,
        `"${name || 'This control'}" may trigger ${riskLabel(risk)}, an action with business side effects. It needs a sandbox, a test environment or explicit authorization (scope "authorized").`,
      ),
    };
  }
  return { allowed: true, risk };
}
