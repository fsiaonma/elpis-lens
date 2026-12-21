import { AsyncLocalStorage } from 'async_hooks';
import type { ExperienceRuntime } from './experience-runtime';

/**
 * 运行中的体验会话登记处。
 *
 * Elpis 的 Skill 通过 ctx.context 拿到调用方上下文，Tool 的 execute 只有入参。
 * 所以每次运行 Agent 前，服务会把会话 id 同时放进两处：
 *   - orchestrator.run 的 options.context（Skill 用）
 *   - 这里的 AsyncLocalStorage（Tool 用）
 * 两条路都指向同一个 ExperienceRuntime。会话 id 由程序给出，模型看不到也改不了。
 */

const runtimes = new Map<string, ExperienceRuntime>();
const scope = new AsyncLocalStorage<{ sessionId: string }>();

export function registerRuntime(runtime: ExperienceRuntime): void {
  runtimes.set(runtime.session.id, runtime);
}

export function unregisterRuntime(sessionId: string): void {
  runtimes.delete(sessionId);
}

export function findRuntime(sessionId: string): ExperienceRuntime | undefined {
  return runtimes.get(sessionId);
}

export function activeRuntimes(): ExperienceRuntime[] {
  return Array.from(runtimes.values());
}

/** 在会话作用域里执行一段代码，期间 Tool 可以用 runtimeFromScope() 找到会话。 */
export function runInSession<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
  return scope.run({ sessionId }, task);
}

/** Tool 用：从当前异步调用链上取会话。 */
export function runtimeFromScope(): ExperienceRuntime {
  const sessionId = scope.getStore()?.sessionId;
  const runtime = sessionId ? runtimes.get(sessionId) : undefined;
  if (!runtime) throw new Error('这个工具只能在体验任务运行期间使用');
  return runtime;
}

/** Skill 用：从 ctx.context 取会话，取不到时退回到异步调用链。 */
export function runtimeFromContext(ctx: { context?: Record<string, unknown> } | undefined): ExperienceRuntime {
  const sessionId = typeof ctx?.context?.sessionId === 'string' ? ctx.context.sessionId : undefined;
  const runtime = sessionId ? runtimes.get(sessionId) : undefined;
  if (runtime) return runtime;
  return runtimeFromScope();
}
