import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ToolRegistryService } from '@fsiaonma/elpis/nest';
import type { ToolDefinition } from '@fsiaonma/elpis/nest';
import { runtimeFromScope } from '../../lens/runtime/registry';
import { L } from '../../lens/settings';

/**
 * Browser Tools：把 Playwright 驱动的真实浏览器注册成 Elpis 的 Tool。
 *
 * 这些 Tool 是 Agent 操作浏览器的唯一入口。每次调用都落到当前会话的
 * ExperienceRuntime 上，由它做预算、循环防护、操作范围检查和证据记录。
 * 返回值是操作结果加上操作后的页面感知，模型据此决定下一步。
 */

/** 页面感知文本较长，不能用框架默认的压缩规则截短。 */
const RESULT = { compact: false, maxPayloadLength: 9000 } as const;

const reason = {
  type: 'string',
  description: '为什么做这一步：你想验证什么，或者一个真实用户此刻为什么会这么做。一句话。',
};

export const BROWSER_TOOL_NAMES = [
  'browser_observe',
  'browser_click',
  'browser_type',
  'browser_select',
  'browser_scroll',
  'browser_back',
  'browser_navigate',
  'browser_wait',
  'browser_ask_human',
] as const;

@Injectable()
export class BrowserToolsService implements OnApplicationBootstrap {
  constructor(private readonly moduleRef: ModuleRef) {}

  onApplicationBootstrap(): void {
    const registry = this.moduleRef.get(ToolRegistryService, { strict: false });
    for (const tool of this.tools()) registry.register(tool);
  }

  private tools(): ToolDefinition[] {
    const text = (value: string) => ({ page: value });
    return [
      {
        name: 'browser_observe',
        description:
          '观察当前页面：返回地址、标题、页面状态编号、滚动位置、可见文本和可交互元素列表（每个元素有 ref 编号）。不消耗操作步数。每次操作的返回里已经带有操作后的页面，通常不需要再单独观察；只有刚开始或怀疑页面自己变了的时候才用。',
        source: 'builtin',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        result: RESULT,
        execute: async () => text(await runtimeFromScope().observe()),
      },
      {
        name: 'browser_click',
        description:
          '点击一个元素。ref 必须来自最近一次页面感知里的元素编号（如 e12），每次操作后编号都会重新分配。返回点击后的页面变化、程序观测到的异常信号，以及新的页面感知。',
        source: 'builtin',
        inputSchema: {
          type: 'object',
          properties: { ref: { type: 'string', pattern: '^e[0-9]+$', description: '元素编号，如 e12' }, reason },
          required: ['ref', 'reason'],
          additionalProperties: false,
        },
        result: RESULT,
        execute: async (input) => {
          const { ref, reason: why } = input as { ref: string; reason: string };
          return text(await runtimeFromScope().perform({ kind: 'click', ref }, why));
        },
      },
      {
        name: 'browser_type',
        description:
          '在输入框里填写内容。普通内容用 text；需要填测试账号时用 secret 指定字段名（如 username、password），真实值由程序从隔离存储里取，你看不到也不需要知道。submit 为 true 时填完按回车。',
        source: 'builtin',
        inputSchema: {
          type: 'object',
          properties: {
            ref: { type: 'string', pattern: '^e[0-9]+$', description: '输入框的元素编号' },
            text: { type: 'string', maxLength: 500, description: '要填写的内容' },
            secret: { type: 'string', pattern: '^[a-zA-Z0-9_]{1,32}$', description: '测试账号的字段名，与 text 二选一' },
            submit: { type: 'boolean', description: '填完后是否按回车' },
            reason,
          },
          required: ['ref', 'reason'],
          additionalProperties: false,
        },
        result: RESULT,
        execute: async (input) => {
          const { ref, text: value, secret, submit, reason: why } = input as { ref: string; text?: string; secret?: string; submit?: boolean; reason: string };
          if (value === undefined && !secret) throw new Error(L('text 和 secret 至少要给一个', 'Provide text or secret'));
          return text(await runtimeFromScope().perform({ kind: 'type', ref, text: value, secretKey: secret, submit: submit === true }, why));
        },
      },
      {
        name: 'browser_select',
        description: '在下拉框里选一项。option 是选项的显示文字。',
        source: 'builtin',
        inputSchema: {
          type: 'object',
          properties: {
            ref: { type: 'string', pattern: '^e[0-9]+$', description: '下拉框的元素编号' },
            option: { type: 'string', maxLength: 200, description: '要选的选项文字' },
            reason,
          },
          required: ['ref', 'option', 'reason'],
          additionalProperties: false,
        },
        result: RESULT,
        execute: async (input) => {
          const { ref, option, reason: why } = input as { ref: string; option: string; reason: string };
          return text(await runtimeFromScope().perform({ kind: 'select', ref, text: option }, why));
        },
      },
      {
        name: 'browser_scroll',
        description: '滚动页面。down 和 up 滚动大半屏，top 和 bottom 直接到顶或到底。',
        source: 'builtin',
        inputSchema: {
          type: 'object',
          properties: { direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'] }, reason },
          required: ['direction'],
          additionalProperties: false,
        },
        result: RESULT,
        execute: async (input) => {
          const { direction, reason: why } = input as { direction: 'down' | 'up' | 'top' | 'bottom'; reason?: string };
          return text(await runtimeFromScope().perform({ kind: 'scroll', direction }, why));
        },
      },
      {
        name: 'browser_back',
        description: '返回上一页，相当于用户按返回键。',
        source: 'builtin',
        inputSchema: { type: 'object', properties: { reason }, additionalProperties: false },
        result: RESULT,
        execute: async (input) => {
          const { reason: why } = (input ?? {}) as { reason?: string };
          return text(await runtimeFromScope().perform({ kind: 'back' }, why));
        },
      },
      {
        name: 'browser_navigate',
        description:
          '直接打开一个地址。只能打开授权站点内的地址；url 填 "home" 表示回到本次体验的入口页。用于回到入口重新开始一条路径，不要用它跳过页面本身提供的导航。',
        source: 'builtin',
        inputSchema: {
          type: 'object',
          properties: { url: { type: 'string', maxLength: 2000, description: '完整地址，或 "home"' }, reason },
          required: ['url', 'reason'],
          additionalProperties: false,
        },
        result: RESULT,
        execute: async (input) => {
          const { url, reason: why } = input as { url: string; reason: string };
          const runtime = runtimeFromScope();
          const target = url.trim().toLowerCase() === 'home' ? runtime.session.input.url : url.trim();
          return text(await runtime.perform({ kind: 'navigate', url: target }, why));
        },
      },
      {
        name: 'browser_wait',
        description: '原地等待一段时间再看页面（最多 5000 毫秒）。用于等动画结束、等自动跳转、等倒计时。',
        source: 'builtin',
        inputSchema: {
          type: 'object',
          properties: { ms: { type: 'integer', minimum: 200, maximum: 5000 }, reason },
          required: ['ms'],
          additionalProperties: false,
        },
        result: RESULT,
        execute: async (input) => {
          const { ms, reason: why } = input as { ms: number; reason?: string };
          return text(await runtimeFromScope().perform({ kind: 'wait', ms }, why));
        },
      },
      {
        name: 'browser_ask_human',
        description:
          '请正在观看的人亲自操作页面。只在你自己过不去的地方使用：必须登录才能继续而你没有可用的测试账号、扫码登录、短信验证码、图形或滑块验证。调用后你会暂停，等他操作完成，然后收到操作后的页面。不消耗操作步数。不要用它来代替你自己能完成的点击和填写。',
        source: 'builtin',
        inputSchema: {
          type: 'object',
          properties: { reason: { type: 'string', maxLength: 160, description: '需要他做什么，一句话，例如「页面要求登录后才能查看订单，请登录」' } },
          required: ['reason'],
          additionalProperties: false,
        },
        result: RESULT,
        execute: async (input) => {
          const { reason: why } = input as { reason: string };
          return text(await runtimeFromScope().askHuman(String(why || '').trim() || L('页面需要人工操作', 'The page needs a person')));
        },
      },
    ];
  }
}
