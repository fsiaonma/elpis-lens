import { lookup } from 'dns/promises';
import { isIP } from 'net';

/**
 * URL 准入检查：防止用户输入的地址（以及页面内发起的请求）
 * 访问本机、内网与云厂商元数据服务。
 */

export interface UrlGuardOptions {
  /** 允许访问内网与本机地址（本地调试自己的页面时开启） */
  allowPrivate: boolean;
  /** 即使 allowPrivate 关闭也放行的主机名，如 localhost:4173 */
  allowedHosts: string[];
}

export class UrlGuardError extends Error {
  constructor(
    message: string,
    readonly code: 'INVALID_URL' | 'SCHEME' | 'PRIVATE_NETWORK' | 'DNS' | 'CREDENTIALS',
  ) {
    super(message);
    this.name = 'UrlGuardError';
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata',
  'instance-data',
  'kubernetes.default.svc',
]);

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function inRange(ip: number, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ip & mask) === (ipv4ToInt(base) & mask);
}

/**
 * 198.18.0.0/15（基准测试保留段）没有列入：本机代理软件的 fake-ip DNS 会把所有公网域名
 * 都解析到这个段，拦截它会让开着代理的机器什么页面都打不开，而真实内网几乎不用这个段。
 */
const PRIVATE_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

export function isPrivateAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) {
    const value = ipv4ToInt(address);
    return PRIVATE_V4.some(([base, bits]) => inRange(value, base, bits));
  }
  if (kind === 6) {
    const lower = address.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    // IPv4 映射地址 ::ffff:a.b.c.d
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]!);
    // 同一种映射地址的十六进制写法 ::ffff:7f00:1（URL 解析后会变成这种形式）
    const hex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const high = parseInt(hex[1]!, 16);
      const low = parseInt(hex[2]!, 16);
      return isPrivateAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    // fc00::/7 唯一本地地址，fe80::/10 链路本地地址
    return /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
  }
  return false;
}

function hostAllowed(url: URL, options: UrlGuardOptions): boolean {
  const host = url.host.toLowerCase();
  const hostname = url.hostname.toLowerCase();
  return options.allowedHosts.some((item) => {
    const allowed = item.trim().toLowerCase();
    return allowed !== '' && (allowed === host || allowed === hostname);
  });
}

/** 只做语法与协议检查，不解析 DNS。 */
export function parseTargetUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    throw new UrlGuardError('地址格式不正确，请输入完整的 http(s) 地址', 'INVALID_URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UrlGuardError(`不支持的协议 ${url.protocol}，只允许 http 和 https`, 'SCHEME');
  }
  if (url.username || url.password) {
    throw new UrlGuardError('地址里不能携带用户名和密码，请通过测试账号字段提供', 'CREDENTIALS');
  }
  return url;
}

const dnsCache = new Map<string, { at: number; privateHit: boolean; failed: boolean }>();
const DNS_TTL_MS = 60_000;

async function resolvesToPrivate(hostname: string): Promise<{ privateHit: boolean; failed: boolean }> {
  const cached = dnsCache.get(hostname);
  if (cached && Date.now() - cached.at < DNS_TTL_MS) return cached;
  let result: { privateHit: boolean; failed: boolean };
  try {
    const records = await lookup(hostname, { all: true });
    result = { privateHit: records.some((record) => isPrivateAddress(record.address)), failed: records.length === 0 };
  } catch {
    result = { privateHit: false, failed: true };
  }
  dnsCache.set(hostname, { at: Date.now(), ...result });
  return result;
}

/**
 * 检查一个地址能不能访问。通过时返回解析后的 URL，否则抛出 UrlGuardError。
 * 主机名会做 DNS 解析，任一解析结果落在内网段都拒绝（防 DNS 指向内网）。
 */
export async function assertUrlAllowed(raw: string, options: UrlGuardOptions): Promise<URL> {
  const url = parseTargetUrl(raw);
  if (options.allowPrivate || hostAllowed(url, options)) return url;

  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.local')
  ) {
    throw new UrlGuardError(`不允许访问本机或内部地址：${hostname}`, 'PRIVATE_NETWORK');
  }

  if (isIP(hostname)) {
    if (isPrivateAddress(hostname)) {
      throw new UrlGuardError(`不允许访问内网地址：${hostname}`, 'PRIVATE_NETWORK');
    }
    return url;
  }

  const { privateHit, failed } = await resolvesToPrivate(hostname);
  if (failed) throw new UrlGuardError(`无法解析域名：${hostname}`, 'DNS');
  if (privateHit) throw new UrlGuardError(`域名 ${hostname} 解析到了内网地址，已拒绝`, 'PRIVATE_NETWORK');
  return url;
}

/** 页面内请求的快速判定，结果带缓存。返回拒绝原因，允许时返回 null。 */
export async function checkSubRequest(raw: string, options: UrlGuardOptions): Promise<string | null> {
  if (!/^https?:/i.test(raw)) return null; // data:、blob:、about: 等不出网
  try {
    await assertUrlAllowed(raw, options);
    return null;
  } catch (error) {
    return error instanceof UrlGuardError ? error.message : '地址检查失败';
  }
}

/** 取站点主域的简化判断：最后两段，遇到常见二级后缀取三段。 */
export function siteOf(hostname: string): string {
  const host = hostname.toLowerCase();
  if (isIP(host) || !host.includes('.')) return host;
  const parts = host.split('.');
  const twoLevel = new Set(['com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'co.uk', 'org.uk', 'co.jp', 'com.hk', 'com.tw', 'com.au']);
  const tail = parts.slice(-2).join('.');
  return twoLevel.has(tail) ? parts.slice(-3).join('.') : tail;
}

/** 两个地址是否属于同一个站点（同主域），用来限制 Agent 的导航范围。 */
export function sameSite(a: string, b: string): boolean {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    if (ua.host === ub.host) return true;
    return siteOf(ua.hostname) === siteOf(ub.hostname);
  } catch {
    return false;
  }
}
