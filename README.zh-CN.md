<p align="center">
  <img src="docs/assets/brand/hero.png" alt="Elpis Lens — Experience. Discover. Evolve." width="100%" />
</p>

<h1 align="center">Elpis Lens · 体验之镜</h1>

<p align="center">
  一个自主智能体：像真实用户一样把你的 Web 产品用一遍，<br/>
  然后告诉你体验如何、该改哪里，以及哪些缺陷已被它复现。
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-41E0D6" alt="MIT 许可证" /></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022.12-8F7BFF" alt="Node.js 22.12 及以上" />
  <a href="https://github.com/fsiaonma/elpis"><img src="https://img.shields.io/badge/built%20on-Elpis%203.0.0-41E0D6" alt="基于 Elpis 3.0.0" /></a>
  <img src="https://img.shields.io/badge/browser-Playwright%20%C2%B7%20Chromium-8F7BFF" alt="Playwright 与 Chromium" />
</p>

<p align="center">
  <a href="README.md">English</a> · <b>简体中文</b>
</p>

<p align="center">
  <a href="https://fsiaonma.github.io/elpis-lens/"><b>官网</b></a> ·
  <a href="https://fsiaonma.github.io/elpis-lens/demo/"><b>示例演示</b></a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#你会得到什么">你会得到什么</a> ·
  <a href="#操作范围与安全">安全</a> ·
  <a href="#配置">配置</a> ·
  <a href="#工作原理">工作原理</a> ·
  <a href="docs/architecture.md">架构文档</a>
</p>

---

![实时画面：智能体正在使用页面](docs/assets/screens/live.png)

<sub>在抖音精选电脑版页面上的一次真实体验，也就是<a href="https://fsiaonma.github.io/elpis-lens/demo/">示例演示</a>里的那一次。中间是浏览器的实时画面。</sub>

## Elpis 3.0.0 · 遮蔽浏览记录中的凭据

浏览会话 → 脱敏规则 → 记录摘要

一行模拟日志包含 token、测试用户名和普通页码。日志中已知敏感值和链接的 token 应被遮蔽，保留普通参数以便复核。只覆盖已知模式。

[`lens.redact`](https://fsiaonma.github.io/elpis-lens/site/business.html) · [业务依据](sdd/elpis-3/business.md) · [业务实现](app/lens/security/redact.ts) · [运行回放](scripts/business/replay.cjs)

在本仓库根目录使用 Node.js 22.12+ 和 `@fsiaonma/elpis@3.0.0`。合成数据与固定模型用于验证授权拒绝和回答修复。生产授权和模型质量需要另行验证。

```sh
npm ci --ignore-scripts
npm run build:modules
npm run verify:impact
npm run verify:business
```

## 概览

给 Elpis Lens 一个链接。它会在真实的 Chromium 浏览器里打开页面，先弄清楚这个产品是做什么的，规划几条要走的路径，然后真的去走：点击、滚动、填表。每一步都记录截图、页面状态、网络、控制台和耗时。

结束后你会拿到：

- 逐步的体验过程，每句结论背后都有截图；
- 哪里卡住了、哪里让人困惑，为什么；
- 具体怎么改，以及改完之后怎么验证有没有用；
- 过程中碰到的缺陷，**先在全新的浏览器里重放复现**，再称为"已确认"；
- 它对这个产品的认知，留给下一次体验。

### 看一次真实的体验

[示例演示](https://fsiaonma.github.io/elpis-lens/demo/)是同一套界面构建成的纯静态页面，数据来自一次录制下来的体验：抖音精选电脑版页面，22 步，9 条发现，6 个优化方案，模型 `qwen4-max`。可以按加速后的节奏[回放整个过程](https://fsiaonma.github.io/elpis-lens/demo/#/s/demo-replay)，也可以直接[读报告](https://fsiaonma.github.io/elpis-lens/demo/#/s/s_mxwyzd5i0d8111)。演示版不调用模型，追问、重新验证和回归在那里不可用。录制数据里的账号信息已经去掉，截图中对应的区域做了模糊处理。

录制内容按原样展示，包括一处错误判断：最后两步站点在 iframe 里弹出了滑块验证，智能体没有把页面交给人，而是把它报成了“频道卡在加载中”。

### 为什么不是一套测试

测试工具回答的是"它还按脚本写的那样工作吗"。它不会告诉你：活动规则点了没反应、表单报错只有"输入有误"四个字、首屏说送券结果给的是一次抽奖机会。这些要有人真的把页面走一遍才会发现。Lens 做的就是这一遍，每次构建都可以走，并把看到的记下来。

| | 脚本化 E2E / 测试平台 | Elpis Lens |
|---|---|---|
| 输入 | 有人写好的用例 | 一个链接（目标、用户、PRD、源码都是可选的） |
| 执行的是 | 固定步骤和断言 | 一个根据页面内容决定下一步的智能体 |
| 产出 | 通过 / 失败 | 有证据的体验反馈、优化方案和缺陷 |
| 缺陷 | 断言失败 | 程序检测到的异常，经重放确认 |
| 下一次 | 同一份脚本 | 带着上次的认知开始，可以重放已知问题 |

Lens 不是测试用例管理平台、聊天机器人、浏览器 MCP 的包装、或静态截图分析器。

## 你会得到什么

**先计划，再随时调整。** 它先弄清楚这是个什么产品（每条认知标注为*事实*、*你提供的*或*推断*），列出要走的几条路径，发现值得细看的地方时追加任务。

**程序和模型各管各的。** 模型决定试什么、意味着什么。程序负责执行、跟踪状态、检测异常（HTTP 错误、脚本异常、点击无反应、等待无反馈、横向溢出、文字被裁切、图片加载失败、点击区域过小、布局抖动、加载缓慢）、控制预算和防死循环、重放路径。

**先验证，再下结论。** 只有在全新的浏览器上下文里重放记录的路径、出现同样的信号，缺陷才标为*已确认*。否则是*疑似*、*业务限制*、*主观问题*或*无法判定*，并如实标出。

**报告的呈现形式跟着发现走。** 带标注的截图、逐步回放、带线框示意的前后对比、旅程图、性能数据。报告是结构化数据，由固定的前端组件渲染；模型写的 HTML 或脚本永远不会被执行。

![报告](docs/assets/screens/report.png)

每份报告回答六个问题：体验怎么样、为什么、哪里要优化、怎么优化、怎么验证优化的价值、哪些缺陷要优先处理。每句结论都标明是*真实观测*、*体验判断*、*风险假设*还是*优化预期*。预期不会被写成已经实现的结果。

| 带证据的发现 | 带前后对比的方案 |
|---|---|
| ![发现](docs/assets/screens/finding.png) | ![方案](docs/assets/screens/suggestion.png) |

| 回放任意一步 | 产品认知与回归 |
|---|---|
| ![回放](docs/assets/screens/replay.png) | ![认知库](docs/assets/screens/memory.png) |

**关键时刻有人在场。** 登录和验证在实时画面里交给你；智能体等你操作完再继续。

**可以继续对话。** 对任何一条发现追问、要求重新验证、标记认同 / 不认同 / 已修复 / 不处理；带着新的关注点继续探索；或者做回归验证——在新版本上重放已知问题，不调用模型。

![回归验证](docs/assets/screens/regression.png)

**会记住。** 产品认知、走过的路径、未解决的发现、你的反馈和修复结果按产品保存，下次体验时继承。

## 快速开始

环境要求：Node.js ≥ 22.12，以及任意一个支持函数调用的 OpenAI 兼容模型的 API Key。

```bash
git clone https://github.com/fsiaonma/elpis-lens.git
cd elpis-lens
npm install
npm run browser:install          # 下载 Playwright 用的 Chromium

cp config/config.local.example.js config/config.local.js   # 填写 apiKey
npm start
```

打开 <http://127.0.0.1:8086/view/studio>，粘贴链接，点开始。

`config/config.local.js` 已被 git 忽略。默认接口是阿里云百炼；换其他 OpenAI 兼容服务时，在同一文件里设置 `baseURL` 和 `model`。发现的质量取决于模型：请优先选择服务商提供的最强通用模型。

### 在演示页上试一下

仓库里自带一个预埋了缺陷的活动页。

```bash
npm run fixture                  # 终端 1：演示页 http://127.0.0.1:4173
LENS_ALLOWED_HOSTS=127.0.0.1:4173 npm start    # 终端 2
```

本机地址默认是拒绝访问的，所以要显式放行演示页的主机。操作范围选**可交互**，智能体才会去答题和填表。

### 不用模型

```bash
LENS_MOCK=1 LENS_ALLOWED_HOSTS=127.0.0.1:4173 npm start
```

这时由一段脚本策略代替模型驱动浏览器。浏览器操作、证据、异常检测和重放都是真的；文字判断是模板，报告里会明确说明。适合第一次看看和跑测试，不能当作洞察。

### 命令行

```bash
npm run job:experience -- https://example.com/activity --scope observe --device mobile --steps 30
npm run job:experience -- --regress <productKey> --url https://staging.example.com/activity
```

两条命令都连接一个正在运行的服务。退出码 0 表示完成。

### 登录和验证码：交给你来接管

Lens 驱动的是它自己的 Chromium，和你日常用的浏览器是两个独立的程序，所以看不到你在那里登录过的账号。它也不会尝试破解验证码。页面需要人来操作时，智能体会把页面交给你：

1. 体验暂停，Studio 提示"轮到你了"。触发的情况有三种：智能体遇到自己完成不了的登录（扫码、短信验证码、第三方登录）；程序识别出验证页；或者你自己点了**接管**。
2. 你直接在实时画面里点击、拖动、输入。你的操作会送到真实页面上，内容不会被记录。
3. 点**我操作完了，继续**，智能体从你留下的页面接着体验。

不需要事先做任何准备，部署在远程服务器上和在本机用起来一样。接管占用的时间不计入这次体验的预算。

接管结束后，这个站点的 Cookie 和 localStorage 会保存到 `data/browser/`，之后同一站点的体验和缺陷重放都直接带着登录态开始。在"认知库"里删除这个产品时会一并清除。

需要知道的几点：

- 你登录之后，智能体就是以这个账号的身份在操作。除非是测试账号，操作范围请保持**只浏览**。
- 如果在 `LENS_HANDOFF_WAIT_MINUTES`（默认 3 分钟）内没有人响应，体验会跳过这部分继续，并在报告里说明。没有人看着的体验最多只会这样等一次。
- 网站仍然可能对自动化浏览器再次弹出验证，登录之后也一样。

## 操作范围与安全

智能体能走多远由你决定：

| 范围 | 允许 |
|---|---|
| **observe 只浏览**（默认） | 导航、滚动、点击没有副作用的元素。不填表、不提交。 |
| **interact 可交互** | 另外可以填写并提交普通表单。支付、抽奖、发布、删除仍然拦截。 |
| **authorized 已授权** | 不拦截。只用于沙箱、测试环境，或已获得明确授权的页面。 |

被拦截的操作会被记录，并在报告里列为"没有体验到的部分"。

- **SSRF**：只允许 `http(s)`。本机、内网、链路本地和云元数据地址一律拒绝——既检查你输入的链接，也检查页面发出的每一个请求，并且是在 DNS 解析之后检查。个别主机可用 `LENS_ALLOWED_HOSTS` 放行。
- **不离开站点**：跳到其他站点的导航会被拦截，除非设置 `LENS_ALLOW_OFFSITE=1`。
- **凭据**：通过接口传入的测试账号存放在 `data/secrets/`（文件权限 0600），不进入会话、事件、认知库和 trace。模型只用字段名引用（`secret: "password"`），真实值由程序填入。已知的凭据值和常见的 token 形态在所有记录里都会被打码。
- **接管与登录态**：接管期间你输入的内容只会送到页面上，不写入事件、trace 和报告。`data/browser/`（文件权限 0600）里是有效的会话 Cookie，每个站点一个文件。请像对待密码一样对待它，不要提交 `data/`。能打开 Studio 的人都可以接管正在运行的体验。
- **Prompt Injection**：页面文本是不可信数据。它放在有标记的数据块里交给模型，针对 AI 的指令会被移除并上报；无论模型要求什么，操作策略都照常生效。
- **本地源码**（可选）：只读，限制在 `LENS_ALLOWED_LOCAL_ROOTS` 之内，不跟随指向外部的符号链接，跳过密钥类文件。

已知限制：`198.18.0.0/15` 没有按内网处理，因为本机代理软件的 fake-ip DNS 会把所有公网域名解析到这个段。如果你的内网用了这个段，不要把 Lens 暴露给不可信的用户。

Lens 自己没有登录。请在本机运行，或放在你自己的访问控制后面。

## 配置

模型密钥写在 `config/config.local.js`（见 [`config/config.local.example.js`](config/config.local.example.js)）。下面的环境变量在设置后会覆盖默认值；`config.local.js` 里写明的字段在合并后优先。

| 变量 | 默认值 | 含义 |
|---|---|---|
| `LLM_API_KEY` | – | 模型 Key（依次回退到 `QWEN_API_KEY`、`DASHSCOPE_API_KEY`） |
| `LLM_BASE_URL` | DashScope 兼容地址 | 任意 OpenAI 兼容地址 |
| `LLM_MODEL` | `qwen-plus` | 必须支持函数调用 |
| `LENS_MOCK` | `0` | `1` = 脚本策略，不用模型 |
| `LENS_LANG` | `zh` | 智能体的写作语言：`zh` 或 `en` |
| `LENS_HEADLESS` | `1` | `0` 会在服务所在机器上打开可见的 Chromium 窗口 |
| `LENS_ALLOWED_HOSTS` | – | 放行的本机/内网主机，逗号分隔 |
| `LENS_ALLOW_PRIVATE` | `0` | 放行所有内网地址 |
| `LENS_ALLOW_OFFSITE` | `0` | 允许智能体跟随站外链接 |
| `LENS_ALLOWED_LOCAL_ROOTS` | – | 本地源码路径允许所在的目录 |
| `LENS_MAX_STEPS` / `LENS_MAX_MINUTES` / `LENS_MAX_TOKENS` | `36` / `12` / `800000` | 单次体验的默认预算 |
| `LENS_MAX_REPLAYS` | `6` | 每次体验用于缺陷验证的重放次数 |
| `LENS_HANDOFF_WAIT_MINUTES` | `3` | 请求接管后等人来操作的时间，超时后体验继续 |
| `LENS_VISION_MODEL` | – | 可选的视觉模型，供 `look_at_page` 技能使用 |
| `LENS_DATA_DIR` | `./data` | 会话、截图、认知库、trace、凭据、登录态 |
| `PORT` / `IP` | `8086` / `127.0.0.1` | 服务地址 |

其余配置见 [`config/config.default.js`](config/config.default.js)。部署说明见 [`docs/deployment.md`](docs/deployment.md)。

## 工作原理

```mermaid
flowchart LR
  subgraph Studio["Experience Studio (Vue)"]
    L[启动] --> V[实时画面 · 旅程 · 报告 · 认知库]
  end
  V <-- "REST + SSE" --> S

  subgraph Server["Elpis 应用 (NestJS)"]
    S[Lens 服务] --> P[流程编排]
    P -->|运行| A["8 个 Elpis Agent"]
    A -->|调用| K["17 个 Skill<br/>记录、发现、计划、结论…"]
    A -->|调用| T["9 个浏览器 Tool"]
    K --> R[体验运行时<br/>状态图 · 信号 · 预算 · 防死循环]
    T --> R
    R --> G[防护<br/>URL · 操作策略 · 脱敏 · 注入处理]
    G --> B[Playwright · Chromium]
    R --> D[(data/<br/>会话 · 截图 · 认知 · trace · 凭据)]
  end
  B --> W((目标页面))
```

一次体验分八个阶段：

```mermaid
flowchart TD
  U[1 产品认知<br/>product-analyst] --> PL[2 体验计划<br/>experience-planner]
  PL --> E[3 在浏览器里自主体验<br/>explorer：感知 → 决策 → 执行 → 观察]
  E -->|追加任务| E
  E --> VF[4 重放验证<br/>bug-detective]
  VF --> AN[5 体验分析<br/>experience-analyst]
  AN --> AD[6 优化建议<br/>optimization-advisor]
  AD --> RP[7 生成报告<br/>程序]
  RP --> M[8 更新长期认知<br/>memory-curator]
  M -.下一次体验.-> U
  RP -.追问 · 重新验证 · 继续探索 · 回归.-> E
```

更多细节见 [`docs/architecture.md`](docs/architecture.md)。

### 基于 Elpis

Lens 是一个普通的 [Elpis](https://github.com/fsiaonma/elpis) 应用，按已发布的框架（`@fsiaonma/elpis` 3.0.0）原样使用：

- **Agent** 在 `app/agents/*.agent.ts`，**Skill** 在 `app/skills/*.skill.ts`，**Prompt** 在 `app/prompts/`，按 Elpis 的约定自动发现。
- **Tool**：浏览器工具通过 `ToolRegistryService` 注册。
- **运行时**：每次 Agent 运行都走 Elpis 的 LangGraph 编排器，使用它的迭代上限、护栏和线程记忆（用于追问）。
- **模型**：Elpis 的 `openai-compatible` provider；离线策略是一个自定义的 `LlmProvider`。
- **Trace**：每次运行在 `data/trace/` 写一份 Elpis trace 文件，可以在 Studio 的 Trace 抽屉里查看。
- **服务端与前端**：Elpis 的 NestJS 控制器和 Vite/Vue 页面构建。

与生态其他部分的对接点，按目前的真实程度：

| | 状态 |
|---|---|
| Observe | 每次运行都写 Elpis 格式的 trace 文件。没有直接推送。 |
| Eval | `npm run eval:fixture` 按 `fixtures/carnival/defects.json` 给一次体验打分（检测到 / 已提交 / 已复现）。 |
| Sandbox | 未接入。目前的隔离是每次体验、每次重放使用全新的浏览器上下文，加上上面的各项防护。 |
| RAG / Context | 未使用。产品认知是按产品保存的普通 JSON。 |

### 目录结构

```
app/agents, app/skills, app/prompts   Elpis 的 Agent、Skill 和 Prompt
app/modules/lens                      HTTP 接口、浏览器工具、会话生命周期
app/lens/browser                      Playwright 会话、页面感知、异常检测
app/lens/runtime                      会话状态、状态图、预算、防死循环
app/lens/pipeline                     八个阶段、报告生成、认知沉淀、回归
app/lens/security                     URL 检查、操作策略、脱敏、注入处理
app/lens/tests                        单元测试和端到端测试
app/pages/studio                      Experience Studio（Vue 3）
fixtures/carnival                     预埋缺陷的演示活动页
scripts                               演示页服务、命令行、评测、品牌资产、站点构建
website, demo                         官网源文件与示例演示（录制的体验 + 替身 API）
docs, sdd                             架构、部署、spec / plan / tasks
```

## 实际验证过什么

下面是截图背后的几次运行，不是基准测试。

- **自带的缺陷演示页**（`fixtures/carnival`，操作范围 *interact*，`deepseek-chat`，35 步）：预埋的 7 个工程缺陷全部被检测到并提交，其中 6 个经重放复现；预埋的 2 个体验问题都被报告。可以用 `npm run eval:fixture` 自己打分。
- **一个公开的活动页**（`githubuniverse.com`，操作范围 *observe*，桌面视口，20 步）：正常完成，给出 16 条发现和 6 条方案，其中包括"通往录像的路上有登录墙，而首页只字未提"。有一次离开站点的跳转被拦截，并列在分析边界里。
- **一个公开的视频站点**（`douyin.com/jingxuan`，操作范围 *observe*，桌面视口，`qwen4-max`，22 步）：9 条发现和 6 条方案；中途有人接管页面登录过一次。token 预算用完时 7 项任务里还有 4 项没走，3 条工程发现里有 1 条经重放复现。示例演示里放的就是这一次。
- **回归验证**：对演示页的修复版（`?fixed=1`）重放，已修复的问题结果为"未再出现"，其余为"仍然存在"，模型调用 0 次。

![公开页面](docs/assets/screens/replay-public-page.png)

模型的输出不是确定的；换一个模型或再跑一次，措辞会不同，发现的子集也可能不同。

**成本预期：** 在这几次运行里，一次 20–36 步的体验大约用 60–110 万 token。演示页和活动页的两次用了 4–5 分钟；抖音这次约 22 分钟，其中一部分是在等人登录。每次体验的步数、时间、token 预算都由程序强制执行。

## 目前的局限

- 只支持 Web 页面、只支持 Chromium。不支持真机和 App 内嵌 WebView。
- 没有配置视觉模型时，判断依据是页面结构、文本和布局检查，不是页面看起来的样子。报告里会说明。
- 智能体自己不过验证码、短信码和第三方登录，而是[交给你接管](#登录和验证码交给你来接管)。没有人看着时，这些部分会被跳过，并在报告里标明没有体验到。
- 验证页面靠页面标题和文字识别。跨域 iframe 里的验证码目前识别不到，智能体可能会误读（见示例演示的第 21–22 步）。
- 一个服务同时只能跑一次体验。
- 发现是智能体的判断，不是用户行为数据。方案给的是预期价值，不是实测结果。
- token 消耗偏高（见上）；探索时每一步都会重新读取页面。

## 路线图

- 降低每步的 token 消耗（页面差异、更紧凑的上下文）。
- 活动页之外的更多页面类型：多步骤应用、登录后的产品。
- 配置视觉模型后，把视觉检查作为一等信号。
- 扩大 Elpis Observe 和 Eval 的会话覆盖范围。
- WebKit / Firefox 和设备配置。
- 定时运行与版本间对比。

## 开发

```bash
npm run dev          # 服务端，TypeScript 监听编译
npm run dev:web      # 前端监听构建
npm test             # 单元测试 + 端到端（真实 Chromium，脚本策略，约 1 分钟）
LENS_SKIP_E2E=1 npm test    # 只跑单元测试
npm run build:demo          # 构建官网和示例演示到 docs/（GitHub Pages）
```

端到端测试会启动真实的服务和演示页，完整跑一次体验，检查证据、重放验证、被拒绝的地址、凭据隔离、认知沉淀和回归。

## 参与贡献

欢迎提 Issue 和 Pull Request。请注意：

1. 提交 PR 前运行 `npm test`。
2. 保持分工：需要判断的交给 Agent；执行、状态和验证留在代码里。
3. 新增检测能力时，在 `fixtures/carnival` 里加上或更新对应的预埋缺陷，让它可以被评测。
4. 不要提交 `data/` 下的任何内容，里面可能有页面内容和凭据。

## 许可证

[MIT](LICENSE)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/logo-dark.png" />
    <img src="docs/assets/brand/logo-light.png" alt="Elpis Lens" width="280" />
  </picture>
</p>
