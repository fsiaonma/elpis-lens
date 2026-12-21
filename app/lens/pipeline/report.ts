import type { ExperienceReport, Finding, PerspectiveVerdict, ReportAnswer, ReportBlock, Session, Severity } from '../contracts/types';
import type { ExperienceRuntime } from '../runtime/experience-runtime';
import { L, settings } from '../settings';

/**
 * 报告组装。
 *
 * 报告不是模型写的一篇文章，而是一份结构化数据：
 * 程序根据每条发现的类型决定用哪种视觉组件呈现（回放、标注、图谱、性能图、复现步骤、前后对比），
 * 文字部分来自各 Agent 通过 Skill 提交的、已经过证据校验的内容。
 */

const SEVERITY_RANK: Record<Severity, number> = { blocker: 0, major: 1, minor: 2, info: 3 };

function isBug(finding: Finding): boolean {
  return finding.perspective === 'engineering';
}

/** 报告里的先后：体验反馈 > 产品优化 > 工程缺陷；但阻断级问题无论类型都排最前。 */
export function orderFindings(findings: Finding[]): Finding[] {
  const group = (finding: Finding) => {
    if (finding.severity === 'blocker') return 0;
    if (isBug(finding) && finding.severity === 'major' && finding.bugClass === 'confirmed') return 1;
    if (finding.kind === 'experience') return 2;
    if (finding.kind === 'product') return 3;
    return 4;
  };
  return findings
    .filter((finding) => finding.status !== 'dismissed')
    .slice()
    .sort((a, b) => group(a) - group(b) || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.createdAt - b.createdAt);
}

const bugClassLabel = (finding: Finding) =>
  ({
    confirmed: L('已确认', 'confirmed'),
    suspected: L('疑似', 'suspected'),
    business_limit: L('业务限制', 'business limit'),
    subjective: L('主观体验', 'subjective'),
    undetermined: L('无法判断', 'undetermined'),
  })[finding.bugClass ?? 'undetermined'];

function boundariesOf(runtime: ExperienceRuntime): string[] {
  const { session } = runtime;
  const { input } = session;
  const out: string[] = [];
  const add = (text: string) => {
    if (!out.includes(text)) out.push(text);
  };
  if (session.mock) {
    add(L('本次使用离线脚本策略（LENS_MOCK）驱动，没有调用真实模型。浏览器操作和采集到的证据是真实的，但体验判断和建议是按模板生成的，不能当作真实洞察。', 'This session was driven by the offline scripted policy (LENS_MOCK), not a real model. Browser actions and evidence are real; judgments and suggestions are templated and are not real insights.'));
  }
  const missing: string[] = [];
  if (!input.goal) missing.push(L('产品目标', 'product goal'));
  if (!input.audience) missing.push(L('目标用户', 'target audience'));
  if (!input.prd) missing.push(L('PRD', 'PRD'));
  if (!input.designNotes) missing.push(L('设计说明', 'design notes'));
  if (missing.length) {
    add(L(`没有提供${missing.join('、')}。相关结论来自对页面的推断，已在产品认知里标注为「推断」。`, `Not provided: ${missing.join(', ')}. Related conclusions are inferred from the page and marked as "inferred".`));
  }
  if (!input.sourcePath) add(L('没有提供源码。缺陷原因只能根据浏览器里的表现推测，未经代码确认。', 'No source code was provided. Causes of defects are inferred from browser behaviour only.'));
  if (!input.hasCredentials) add(L('没有提供测试账号。需要登录才能看到的内容不在这次体验范围内。', 'No test account was provided. Anything behind login is out of scope.'));
  if (!settings().vision.model) {
    add(L('没有配置视觉模型。体验判断依据页面结构、文本和程序的布局检查，没有对画面的美观度、配色、图片内容做视觉评价。', 'No vision model is configured. Judgments rely on page structure, text and programmatic layout checks; visual polish, colour and image content were not evaluated.'));
  }
  add(
    input.device === 'mobile'
      ? L('这次只体验了手机视口（390×844，Chromium 内核）。其他尺寸、其他浏览器内核、真机和 App 内嵌环境没有覆盖。', 'Only a mobile viewport (390×844, Chromium) was experienced. Other sizes, engines, real devices and in-app webviews were not covered.')
      : L('这次只体验了桌面视口（1280×800，Chromium 内核）。其他尺寸和浏览器内核没有覆盖。', 'Only a desktop viewport (1280×800, Chromium) was experienced. Other sizes and engines were not covered.'),
  );
  const blocked = session.steps.filter((step) => step.outcome.blocked);
  if (blocked.length) {
    const names = Array.from(new Set(blocked.map((step) => step.action.target?.name || step.action.value || '').filter(Boolean))).slice(0, 5);
    add(L(`有 ${blocked.length} 次操作因为超出允许的操作范围（${input.scope}）被拦截，这些环节之后的流程没有体验到：${names.join('、')}。`, `${blocked.length} action(s) were blocked by the action scope (${input.scope}); flows beyond them were not experienced: ${names.join(', ')}.`));
  }
  const unfinished = session.tasks.filter((task) => task.status === 'pending' || task.status === 'skipped');
  if (unfinished.length) {
    add(L(`有 ${unfinished.length} 项体验任务没有执行：${unfinished.map((task) => task.title).join('；')}。`, `${unfinished.length} task(s) were not executed: ${unfinished.map((task) => task.title).join('; ')}.`));
  }
  if (session.stoppedBy) add(L(`探索提前结束：${session.stoppedBy}。覆盖范围可能不完整。`, `Exploration ended early: ${session.stoppedBy}. Coverage may be incomplete.`));
  // 产品认知阶段列出的「无法判断」是体验开始前的状态，其中一部分已经在探索中得到回答，
  // 所以不并入报告的分析边界，只在产品认知面板里按原样展示。
  add(L('体验判断由智能体做出，不等同于真实用户的行为数据；建议里的预期价值是预期，尚未经过线上验证。', 'Experience judgments are made by an agent and are not real user behaviour data; expected values in suggestions are expectations, not validated results.'));
  for (const boundary of session.boundaries) add(boundary);
  return out;
}

function fallbackVerdict(session: Session): { headline: string; overall: string; how: string; why: string; perspectives: PerspectiveVerdict[] } {
  const done = session.tasks.filter((task) => task.status === 'done').length;
  const bugs = session.findings.filter(isBug).length;
  const text = L(
    `体验分析没有给出总体结论。程序记录到：执行了 ${session.steps.length} 步操作，到达 ${session.states.length} 个页面状态，${done}/${session.tasks.length} 项任务完成，${session.findings.length} 条发现（其中 ${bugs} 条工程问题）。请直接查看下面的证据。`,
    `The analysis produced no overall verdict. Recorded: ${session.steps.length} actions, ${session.states.length} page states, ${done}/${session.tasks.length} tasks done, ${session.findings.length} findings (${bugs} engineering). See the evidence below.`,
  );
  return {
    headline: L('没有形成总体结论', 'No overall verdict'),
    overall: text,
    how: text,
    why: L('缺少体验分析的结论，无法归纳原因。', 'No analysis verdict is available.'),
    perspectives: (['user', 'product', 'engineering'] as const).map((perspective) => ({ perspective, level: 'unknown' as const, summary: L('证据不足', 'Insufficient evidence') })),
  };
}

export function assembleReport(runtime: ExperienceRuntime): ExperienceReport {
  const { session } = runtime;
  // 续跑时如果这一轮没有新的总体结论，沿用上一份报告里的
  const previous = session.report;
  const verdict =
    runtime.verdict ??
    (previous
      ? {
          headline: previous.headline,
          overall: previous.overall,
          how: previous.answers.find((item) => item.key === 'how')?.answer ?? previous.overall,
          why: previous.answers.find((item) => item.key === 'why')?.answer ?? '',
          perspectives: previous.perspectives,
        }
      : fallbackVerdict(session));
  const ordered = orderFindings(session.findings);
  const bugs = ordered.filter(isBug);
  const experience = ordered.filter((finding) => !isBug(finding));
  const suggestions = session.suggestions.slice().sort((a, b) => a.priority.localeCompare(b.priority));

  // 工程视角的结论以程序判定为准，不采用模型给的等级
  const perspectives: PerspectiveVerdict[] = verdict.perspectives.filter((item) => item.perspective !== 'engineering');
  const confirmed = bugs.filter((finding) => finding.bugClass === 'confirmed');
  const suspected = bugs.filter((finding) => finding.bugClass === 'suspected' || finding.bugClass === 'undetermined');
  perspectives.push({
    perspective: 'engineering',
    level: bugs.some((finding) => finding.severity === 'blocker') ? 'blocked' : confirmed.length || suspected.length ? 'rough' : session.steps.length ? 'smooth' : 'unknown',
    summary:
      bugs.length === 0
        ? L(`走过的 ${session.steps.length} 步里，程序没有采集到被判定为缺陷的异常。`, `No defects were identified across the ${session.steps.length} recorded actions.`)
        : L(
            `${confirmed.length ? `${confirmed.length} 个已确认缺陷（均经重放复现）` : '没有已确认的缺陷'}，${suspected.length} 个疑似或待确认，${bugs.length - confirmed.length - suspected.length} 个其他判定。`,
            `${confirmed.length ? `${confirmed.length} confirmed defect(s), each reproduced by replay` : 'No confirmed defects'}; ${suspected.length} suspected or undetermined; ${bugs.length - confirmed.length - suspected.length} other.`,
          ),
  });
  for (const perspective of ['user', 'product'] as const) {
    if (!perspectives.some((item) => item.perspective === perspective)) {
      perspectives.unshift({ perspective, level: 'unknown', summary: L('证据不足，没有给出结论', 'Insufficient evidence; no verdict') });
    }
  }
  const order = { user: 0, product: 1, engineering: 2 } as const;
  perspectives.sort((a, b) => order[a.perspective] - order[b.perspective]);

  const line = (finding: Finding) => `${finding.id} ${finding.title}`;
  const answers: ReportAnswer[] = [
    { key: 'how', question: L('这个产品体验起来怎么样？', 'How does the product feel to use?'), answer: verdict.how, findingIds: [], suggestionIds: [] },
    { key: 'why', question: L('为什么会产生这样的体验？', 'Why does it feel this way?'), answer: verdict.why, findingIds: experience.slice(0, 6).map((finding) => finding.id), suggestionIds: [] },
    {
      key: 'where',
      question: L('哪些地方值得优化？', 'What is worth improving?'),
      answer: experience.length
        ? L(`${experience.length} 处，按影响从大到小：`, `${experience.length} place(s), by impact: `) + experience.slice(0, 8).map(line).join(L('；', '; '))
        : L('这次体验没有形成体验层面的优化点。', 'No experience-level improvement points were identified.'),
      findingIds: experience.map((finding) => finding.id),
      suggestionIds: [],
    },
    {
      key: 'what',
      question: L('应该如何优化？', 'How should it be improved?'),
      answer: suggestions.length
        ? suggestions.map((item) => `[${item.priority}] ${item.title}`).join(L('；', '; '))
        : L('这次没有生成优化建议。', 'No suggestions were generated.'),
      findingIds: [],
      suggestionIds: suggestions.map((item) => item.id),
    },
    {
      key: 'verify',
      question: L('如何验证优化方案的价值？', 'How can the value be validated?'),
      answer: suggestions.length
        ? L('每条建议都给出了验证方式，价值是预期，需要上线后验证：', 'Each suggestion states how to validate it; the value is expected, not yet validated: ') +
          suggestions.slice(0, 4).map((item) => `${item.id} ${item.validation}`).join(L('；', '; ')) +
          L(' 改完后可以用「回归验证」让 Lens 重放这次的问题路径，确认问题不再出现。', ' After changes, run a regression so Lens replays these paths and checks the issues are gone.')
        : L('没有建议可供验证。修复问题后可以用「回归验证」确认问题不再出现。', 'No suggestions to validate. After fixing issues, run a regression to confirm they are gone.'),
      findingIds: [],
      suggestionIds: suggestions.map((item) => item.id),
    },
    {
      key: 'bugs',
      question: L('有哪些需要优先处理的 Bug？', 'Which bugs need attention first?'),
      answer: bugs.length
        ? bugs.slice(0, 8).map((finding) => `${line(finding)}（${bugClassLabel(finding)}，${finding.severity}）`).join(L('；', '; '))
        : L('没有发现需要处理的工程缺陷。这只代表走过的路径，不代表页面没有缺陷。', 'No engineering defects were found. This covers only the paths taken.'),
      findingIds: bugs.map((finding) => finding.id),
      suggestionIds: [],
    },
  ];

  // 视觉区块：每条重要发现按自己的类型呈现，其余归到一张表里
  const blocks: ReportBlock[] = [{ type: 'verdict', id: 'b_verdict' }];
  if (session.report?.regression?.length || session.mode === 'regression') blocks.push({ type: 'regression', id: 'b_regression', title: L('回归验证', 'Regression') });
  if (session.states.length > 1) {
    blocks.push({ type: 'journey', id: 'b_journey', title: L('体验旅程', 'Experience journey'), findingIds: ordered.map((finding) => finding.id) });
  }
  const featured: Finding[] = [];
  const rest: Finding[] = [];
  for (const finding of ordered) {
    if (featured.length < 10 && (finding.severity !== 'info' || featured.length < 4)) featured.push(finding);
    else rest.push(finding);
  }
  const perfFindings = featured.filter((finding) => finding.presentation === 'perf');
  // 已经挂在某条体验发现下面的工程缺陷不再单独占一个区块，在那条体验发现里一起展示
  const attached = new Set(featured.filter((finding) => !isBug(finding)).flatMap((finding) => finding.causedBy ?? []));
  for (const finding of featured) {
    if (isBug(finding) && attached.has(finding.id)) continue;
    const id = `b_${finding.id}`;
    switch (finding.presentation) {
      case 'annotation':
        blocks.push({ type: 'annotation', id, title: finding.title, findingId: finding.id });
        break;
      case 'repro':
        blocks.push({ type: 'repro', id, title: finding.title, findingId: finding.id });
        break;
      case 'perf':
        break;
      case 'journey':
      case 'replay':
      default:
        blocks.push({ type: 'replay', id, title: finding.title, findingId: finding.id, stepIds: finding.stepIds.slice(0, 8) });
    }
  }
  if (session.perf.length) {
    blocks.push({ type: 'perf', id: 'b_perf', title: L('加载与响应', 'Loading and responsiveness'), findingIds: perfFindings.map((finding) => finding.id) });
  } else {
    // 没有性能数据时，性能类发现退回到回放
    for (const finding of perfFindings) blocks.push({ type: 'replay', id: `b_${finding.id}`, title: finding.title, findingId: finding.id, stepIds: finding.stepIds.slice(0, 8) });
  }
  for (const suggestion of suggestions) {
    blocks.push({ type: 'compare', id: `b_${suggestion.id}`, title: suggestion.title, suggestionId: suggestion.id });
  }
  if (rest.length) blocks.push({ type: 'table', id: 'b_table', title: L('其他发现', 'Other findings'), findingIds: rest.map((finding) => finding.id) });

  return {
    generatedAt: Date.now(),
    headline: verdict.headline,
    overall: verdict.overall,
    perspectives,
    answers,
    blocks,
    boundaries: boundariesOf(runtime),
    coverage: {
      states: session.states.length,
      steps: session.steps.length,
      tasksDone: session.tasks.filter((task) => task.status === 'done').length,
      tasksTotal: session.tasks.length,
      blockedActions: session.steps.filter((step) => step.outcome.blocked).length,
      stoppedBy: session.stoppedBy ?? L('计划内的任务已执行完', 'planned tasks finished'),
    },
    regression: session.report?.regression,
  };
}
