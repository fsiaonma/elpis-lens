import { createHash, randomBytes } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { ActivityEvent, ProductMemory, Session } from '../contracts/types';
import { settings } from '../settings';

/**
 * 轻量本地持久化：全部是数据目录下的 JSON 文件。
 *
 *   data/sessions/<id>/session.json   会话（旅程、证据、发现、建议、报告）
 *   data/sessions/<id>/events.jsonl   实时事件流水
 *   data/sessions/<id>/digests.json   每一步的页面摘要，供分析时回看
 *   data/sessions/<id>/shots/*.jpg    截图
 *   data/memory/<productKey>.json     产品的长期认知
 *   data/secrets/<productKey>.json    测试账号（权限 0600，不进会话、不进日志）
 *   data/browser/state.json           已保存的登录态（npm run browser:login 生成，权限 0600）
 *   data/trace、data/threads          Elpis 的 Trace 与对话线程
 */

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

/** 先写临时文件再改名，读到的总是完整内容。 */
export function writeJson(file: string, value: unknown, mode?: number): void {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

const SAFE_ID = /^[a-zA-Z0-9_-]{1,80}$/;

export function assertSafeId(id: string, what = 'id'): string {
  if (!SAFE_ID.test(String(id ?? ''))) throw new Error(`无效的 ${what}`);
  return id;
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
}

/** 同一个页面（主机 + 路径）对应同一份长期认知。 */
export function productKeyOf(rawUrl: string): string {
  const url = new URL(rawUrl);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const basis = `${url.host.toLowerCase()}${pathname}`;
  const slug = basis.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).toLowerCase();
  return `${slug || 'page'}-${createHash('sha1').update(basis).digest('hex').slice(0, 8)}`;
}

export function fingerprintOf(productKey: string, basis: string): string {
  const normalized = basis.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
  return createHash('sha1').update(`${productKey}\n${normalized}`).digest('hex').slice(0, 16);
}

/* ───────────── 会话 ───────────── */

export const sessionStore = {
  root(): string {
    return path.join(settings().dataDir, 'sessions');
  },
  dir(id: string): string {
    return path.join(this.root(), assertSafeId(id, '会话 id'));
  },
  shotsDir(id: string): string {
    return path.join(this.dir(id), 'shots');
  },
  save(session: Session): void {
    session.updatedAt = Date.now();
    writeJson(path.join(this.dir(session.id), 'session.json'), session);
  },
  load(id: string): Session | null {
    return readJson<Session>(path.join(this.dir(id), 'session.json'));
  },
  list(): Session[] {
    const root = this.root();
    if (!fs.existsSync(root)) return [];
    return fs
      .readdirSync(root)
      .filter((name) => SAFE_ID.test(name))
      .map((name) => readJson<Session>(path.join(root, name, 'session.json')))
      .filter((session): session is Session => !!session)
      .sort((a, b) => b.createdAt - a.createdAt);
  },
  remove(id: string): void {
    fs.rmSync(this.dir(id), { recursive: true, force: true });
  },
  appendEvent(id: string, event: ActivityEvent): void {
    const file = path.join(this.dir(id), 'events.jsonl');
    ensureDir(path.dirname(file));
    fs.appendFileSync(file, `${JSON.stringify(event)}\n`);
  },
  loadEvents(id: string): ActivityEvent[] {
    try {
      return fs
        .readFileSync(path.join(this.dir(id), 'events.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as ActivityEvent);
    } catch {
      return [];
    }
  },
  saveDigests(id: string, digests: Record<string, string>): void {
    writeJson(path.join(this.dir(id), 'digests.json'), digests);
  },
  loadDigests(id: string): Record<string, string> {
    return readJson<Record<string, string>>(path.join(this.dir(id), 'digests.json')) ?? {};
  },
  /** 截图文件的绝对路径；文件名不合法或不存在时返回 null。 */
  shotPath(id: string, file: string): string | null {
    if (!/^[a-zA-Z0-9_-]{1,80}\.jpg$/.test(file)) return null;
    const target = path.join(this.shotsDir(id), file);
    return fs.existsSync(target) ? target : null;
  },
};

/* ───────────── 长期认知 ───────────── */

export const memoryStore = {
  root(): string {
    return path.join(settings().dataDir, 'memory');
  },
  file(productKey: string): string {
    return path.join(this.root(), `${assertSafeId(productKey, '产品标识')}.json`);
  },
  load(productKey: string): ProductMemory | null {
    return readJson<ProductMemory>(this.file(productKey));
  },
  save(memory: ProductMemory): void {
    memory.updatedAt = Date.now();
    writeJson(this.file(memory.productKey), memory);
  },
  list(): ProductMemory[] {
    const root = this.root();
    if (!fs.existsSync(root)) return [];
    return fs
      .readdirSync(root)
      .filter((name) => name.endsWith('.json'))
      .map((name) => readJson<ProductMemory>(path.join(root, name)))
      .filter((memory): memory is ProductMemory => !!memory)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },
  remove(productKey: string): void {
    fs.rmSync(this.file(productKey), { force: true });
  },
};

/* ───────────── 测试账号 ───────────── */

/**
 * 测试账号单独存放，文件权限 0600。
 * 它不会出现在会话、事件、Trace、报告里：填写时由浏览器层直接取值，
 * 记录下来的只有占位符 {{secret:字段名}}。
 */
export const secretStore = {
  file(productKey: string): string {
    return path.join(settings().dataDir, 'secrets', `${assertSafeId(productKey, '产品标识')}.json`);
  },
  save(productKey: string, secrets: Record<string, string>): void {
    const cleaned: Record<string, string> = {};
    for (const [key, value] of Object.entries(secrets)) {
      if (/^[a-zA-Z0-9_]{1,32}$/.test(key) && typeof value === 'string' && value !== '') {
        cleaned[key] = value.slice(0, 500);
      }
    }
    if (Object.keys(cleaned).length === 0) return;
    const file = this.file(productKey);
    ensureDir(path.dirname(file));
    try {
      fs.chmodSync(path.dirname(file), 0o700);
    } catch {
      /* Windows 上忽略 */
    }
    writeJson(file, cleaned, 0o600);
  },
  load(productKey: string): Record<string, string> {
    return readJson<Record<string, string>>(this.file(productKey)) ?? {};
  },
  keys(productKey: string): string[] {
    return Object.keys(this.load(productKey));
  },
  remove(productKey: string): void {
    fs.rmSync(this.file(productKey), { force: true });
  },
};

/* ───────────── 登录态 ───────────── */

/**
 * 已保存的浏览器登录态（cookie 和 localStorage）。由 `npm run browser:login` 写入，
 * 体验和重放新建浏览器上下文时读取。路径要和 scripts/login.js 保持一致。
 */
export function browserStatePath(): string {
  return path.join(settings().dataDir, 'browser', 'state.json');
}

export function hasBrowserState(): boolean {
  return fs.existsSync(browserStatePath());
}
