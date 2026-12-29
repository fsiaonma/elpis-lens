# 3.0 复验

[规格](spec.md) · [计划](plan.md)

按 APP-11 升级 → APP-12 业务 → APP-13 影响 → APP-14 运行 → APP-17 展示 → APP-19 重装 → APP-20 公开验收推进。

## APP-11

原锁 2.2.0 下 node scripts/verify-elpis.cjs 如期拒绝。更新清单和锁，npm ci --ignore-scripts、node scripts/verify-elpis.cjs、npm run build、npm run test 通过。2 张模板，真实 Chromium 本地页面和模拟策略等 42/42 通过。node scripts/check-trace.cjs 核对本会话读取及越界 runId 零读取。未访问真实目标或付费模型。
