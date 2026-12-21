import * as path from 'path';
import type { ExperienceBudget } from './contracts/types';

/**
 * Lens 的运行配置。Nest 服务启动时从 ConfigService 读出 `lens` 这一段交给这里，
 * Skill 不在依赖注入容器里，通过 settings() 取用。
 */
export interface LensSettings {
  dataDir: string;
  mock: boolean;
  lang: 'zh' | 'en';
  model: string;
  browser: {
    headless: boolean;
    actionTimeoutMs: number;
    navigationTimeoutMs: number;
    slowRequestMs: number;
  };
  security: {
    allowPrivate: boolean;
    allowedHosts: string[];
    allowOffsite: boolean;
    allowedLocalRoots: string[];
  };
  budget: ExperienceBudget;
  limits: ExperienceBudget;
  explore: { maxEpisodesPerTask: number; maxDynamicTasks: number; maxRepeat: number };
  verify: { maxReplays: number };
  /** 人工接管：等人来操作的时间、一次接管的最长时间、一次体验里最多请求几次 */
  handoff: { waitMinutes: number; maxMinutes: number; maxRequests: number };
  vision: { model: string; baseURL: string; apiKey: string };
}

const DEFAULTS: LensSettings = {
  dataDir: './data',
  mock: false,
  lang: 'zh',
  model: '',
  browser: { headless: true, actionTimeoutMs: 8000, navigationTimeoutMs: 30000, slowRequestMs: 3000 },
  security: { allowPrivate: false, allowedHosts: [], allowOffsite: false, allowedLocalRoots: [] },
  budget: { maxSteps: 36, maxMinutes: 12, maxTokens: 800000 },
  limits: { maxSteps: 120, maxMinutes: 40, maxTokens: 3000000 },
  explore: { maxEpisodesPerTask: 2, maxDynamicTasks: 4, maxRepeat: 2 },
  verify: { maxReplays: 6 },
  handoff: { waitMinutes: 3, maxMinutes: 15, maxRequests: 4 },
  vision: { model: '', baseURL: '', apiKey: '' },
};

let current: LensSettings = DEFAULTS;

function merge<T>(base: T, override: unknown): T {
  if (!override || typeof override !== 'object' || Array.isArray(override)) {
    return (override === undefined ? base : (override as T));
  }
  const output: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(override as Record<string, unknown>)) {
    const existing = (base as Record<string, unknown>)?.[key];
    output[key] =
      existing && typeof existing === 'object' && !Array.isArray(existing) ? merge(existing, value) : value ?? existing;
  }
  return output as T;
}

export function configureSettings(raw: unknown, extra: Partial<LensSettings> = {}): LensSettings {
  current = merge(merge(DEFAULTS, raw), extra);
  current.dataDir = path.resolve(process.cwd(), current.dataDir);
  return current;
}

export function settings(): LensSettings {
  return current;
}

/** 把用户给的预算夹在硬上限以内，缺省项用默认值。 */
export function clampBudget(input: Partial<ExperienceBudget> | undefined): ExperienceBudget {
  const { budget, limits } = current;
  const pick = (value: unknown, fallback: number, max: number, min: number) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.max(min, Math.min(Math.floor(parsed), max));
  };
  return {
    maxSteps: pick(input?.maxSteps, budget.maxSteps, limits.maxSteps, 3),
    maxMinutes: pick(input?.maxMinutes, budget.maxMinutes, limits.maxMinutes, 1),
    maxTokens: pick(input?.maxTokens, budget.maxTokens, limits.maxTokens, 20000),
  };
}

/** 按输出语言二选一。程序生成的、会出现在报告里的文字都走这里。 */
export function L(zh: string, en: string): string {
  return current.lang === 'en' ? en : zh;
}
