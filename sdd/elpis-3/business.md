# lens.redact · 遮蔽浏览记录中的凭据

日志中已知敏感值和链接的 token 应被遮蔽，保留普通参数以便复核。只覆盖已知模式。

Mask known secrets and token values while keeping non-sensitive parameters. Coverage is pattern-based.

## Decision

以 [session.ts](../../app/lens/browser/session.ts) 调用的 [redactText](../../app/lens/security/redact.ts) 为依据。
[合成样例](../../scripts/business/sample.cjs) 只选择 session-01，实际调用本项目业务函数，限定输出字段。
[独立断言](../../scripts/business/check.cjs) 按上述规则固定预期，修改前需复核业务含义。

在仓库根用 Node.js 22.12+ 执行 `npm ci --ignore-scripts`、`npm run build:modules` 和 `npm run verify:business`。
`node_modules/.bin/elpis capability show lens.redact` 查看声明。check-lens 为验收用 Skill 名称。声明不注册线上接口，离线校验不能证明生产授权或模型质量。
