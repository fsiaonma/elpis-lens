import { L } from '../settings';

/** Skill 入参的取值工具：模型给的参数一律当作不可信输入，取出来先清洗。 */

export function text(input: unknown, key: string, max = 600): string {
  const value = (input as Record<string, unknown> | null)?.[key];
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function requireText(input: unknown, key: string, max = 600, min = 2): string {
  const value = text(input, key, max);
  if (value.length < min) throw new Error(L(`${key} 不能为空`, `${key} is required`));
  return value;
}

export function oneOf<T extends string>(input: unknown, key: string, allowed: readonly T[], fallback: T): T {
  const value = (input as Record<string, unknown> | null)?.[key];
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
  // 给了值但不在允许范围内：报错让模型改正，而不是悄悄换成默认值
  throw new Error(L(`${key} 只能是 ${allowed.join(' / ')} 之一，收到的是「${String(value).slice(0, 40)}」`, `${key} must be one of ${allowed.join(' / ')}; got "${String(value).slice(0, 40)}"`));
}

export function list(input: unknown, key: string, maxItems = 12, maxLength = 300): string[] {
  const value = (input as Record<string, unknown> | null)?.[key];
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function objects(input: unknown, key: string, maxItems = 12): Array<Record<string, unknown>> {
  const value = (input as Record<string, unknown> | null)?.[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item)).slice(0, maxItems);
}

/** 长文本结果不走框架默认的压缩。 */
export const LONG_RESULT = { compact: false, maxPayloadLength: 9000 } as const;
