/**
 * 脱敏：测试账号、Cookie、Token 不进入日志、报告和模型上下文。
 */

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bsk-[A-Za-z0-9_-]{12,}\b/g, 'sk-***'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, '<jwt>'],
  [
    /([?&](?:token|access_token|refresh_token|auth|authorization|apikey|api_key|key|secret|password|passwd|pwd|session|sessionid|sid|ticket|code|signature|sign)=)[^&#\s"']+/gi,
    '$1***',
  ],
  [
    /("?(?:password|passwd|pwd|token|access_token|refresh_token|secret|api_key|apikey|authorization|cookie|set-cookie)"?\s*[:=]\s*"?)[^",}\s&]{3,}/gi,
    '$1***',
  ],
];

/** 遮蔽文本里常见的凭据形态，并把已知的密钥值替换为占位符。 */
export function redactText(text: string, knownSecrets: string[] = []): string {
  let output = String(text ?? '');
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 3) {
      output = output.split(secret).join('***');
    }
  }
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

/** 地址脱敏：去掉用户名密码，遮蔽敏感查询参数。 */
export function redactUrl(raw: string, knownSecrets: string[] = []): string {
  try {
    const url = new URL(raw);
    url.username = '';
    url.password = '';
    return redactText(url.toString(), knownSecrets);
  } catch {
    return redactText(raw, knownSecrets);
  }
}

/** 递归脱敏一个可序列化对象里的所有字符串。 */
export function redactDeep<T>(value: T, knownSecrets: string[] = []): T {
  if (typeof value === 'string') return redactText(value, knownSecrets) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, knownSecrets)) as unknown as T;
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = redactDeep(item, knownSecrets);
    }
    return output as T;
  }
  return value;
}

/** 判断一个输入框是不是敏感字段。 */
export function isSensitiveField(type?: string, name?: string): boolean {
  if (type === 'password') return true;
  return /密码|口令|验证码|password|passwd|pwd|otp|token|secret|cvv|卡号|身份证/i.test(name ?? '');
}
