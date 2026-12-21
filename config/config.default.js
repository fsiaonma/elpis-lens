// Defaults. Put your model key and other local settings in config.local.js
// (copy config.local.example.js). Environment variables still work and are
// listed in .env.example; config.local.js overrides them after the merge.
// config.local.js is ignored by git.
const path = require('path');

const truthy = (value) => value === '1' || value === 'true';
const list = (value, separator = ',') =>
  String(value || '')
    .split(separator)
    .map((item) => item.trim())
    .filter(Boolean);
const int = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

// Root for runtime data: sessions, screenshots, product memory, traces and
// isolated secrets. A relative path is resolved from the working directory.
const dataDir = process.env.LENS_DATA_DIR || './data';

// LENS_MOCK=1 swaps the model for a scripted offline policy. It drives the
// whole agent loop through the Elpis runtime without an API key, which is what
// the tests use. Its conclusions are placeholders, not real insight.
const mock = truthy(process.env.LENS_MOCK);
const MockLlm = mock ? require(path.join(__dirname, '../dist/llm/mock-llm')).MockLlm : undefined;

const apiKey =
  process.env.LLM_API_KEY || process.env.QWEN_API_KEY || process.env.DASHSCOPE_API_KEY || '';

module.exports = {
  name: 'Elpis Lens',
  homePage: '/view/studio',

  apiSignVerify: {
    // The studio is a local single-user tool; its own API is open on the
    // listening address. Keep the server on 127.0.0.1 unless you add auth.
    whiteList: [
      '/api/lens/config',
      '/api/lens/sessions',
      '/api/lens/session',
      '/api/lens/session/start',
      '/api/lens/session/stop',
      '/api/lens/session/delete',
      '/api/lens/session/stream',
      '/api/lens/session/events',
      '/api/lens/session/shot',
      '/api/lens/session/frame',
      '/api/lens/session/trace',
      '/api/lens/session/continue',
      '/api/lens/session/regress',
      '/api/lens/session/takeover',
      '/api/lens/session/resume',
      '/api/lens/session/input',
      '/api/lens/finding/ask',
      '/api/lens/finding/verify',
      '/api/lens/finding/feedback',
      '/api/lens/suggestion/feedback',
      '/api/lens/memory',
      '/api/lens/memory/list',
      '/api/lens/memory/delete',
      '/api/lens/memory/learning',
    ],
  },

  lens: {
    dataDir,
    mock,
    // zh or en: the language agents write findings and suggestions in.
    lang: process.env.LENS_LANG === 'en' ? 'en' : 'zh',

    browser: {
      // LENS_HEADLESS=0 opens a visible Chromium window on the server machine.
      // The studio shows the live picture in both modes.
      headless: process.env.LENS_HEADLESS !== '0',
      actionTimeoutMs: 8000,
      navigationTimeoutMs: 30000,
      // A request slower than this is recorded as a slow-request signal.
      slowRequestMs: 3000,
    },

    security: {
      // Target pages on localhost, private networks and cloud metadata
      // addresses are refused unless listed here or allowPrivate is on.
      allowPrivate: truthy(process.env.LENS_ALLOW_PRIVATE),
      allowedHosts: list(process.env.LENS_ALLOWED_HOSTS),
      // The agent stays on the site of the URL you entered.
      allowOffsite: truthy(process.env.LENS_ALLOW_OFFSITE),
      // Directories a "local source path" may point into.
      allowedLocalRoots: list(process.env.LENS_ALLOWED_LOCAL_ROOTS, path.delimiter),
    },

    // Default budget for one session. The studio can lower or raise it per run,
    // up to the hard limits below.
    budget: {
      maxSteps: int(process.env.LENS_MAX_STEPS, 36),
      maxMinutes: int(process.env.LENS_MAX_MINUTES, 12),
      maxTokens: int(process.env.LENS_MAX_TOKENS, 800000),
    },
    limits: { maxSteps: 120, maxMinutes: 40, maxTokens: 3000000 },

    explore: {
      // Model runs one task may use. A run ends when the agent calls
      // complete_task or reaches ai.runtime.maxIterations.
      maxEpisodesPerTask: 2,
      // Tasks the agent may add while exploring.
      maxDynamicTasks: 4,
      // The same action on the same page state with no effect is refused
      // after this many tries.
      maxRepeat: 2,
    },

    verify: {
      // Replays of recorded paths used to reproduce bugs, per session.
      maxReplays: int(process.env.LENS_MAX_REPLAYS, 6),
    },

    // Human takeover. When the page asks for a login or a verification, the
    // agent pauses and the person watching the studio operates the page.
    handoff: {
      // How long to wait for someone to start operating before moving on.
      waitMinutes: int(process.env.LENS_HANDOFF_WAIT_MINUTES, 3),
      // Upper limit for one takeover.
      maxMinutes: 15,
      // Takeovers the agent or the program may ask for in one session.
      maxRequests: 4,
    },

    // Optional vision model for the look_at_page skill. Off when model is empty.
    // Any OpenAI-compatible endpoint that accepts image_url content works.
    vision: {
      model: process.env.LENS_VISION_MODEL || '',
      baseURL: process.env.LENS_VISION_BASE_URL || process.env.LLM_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      apiKey: process.env.LENS_VISION_API_KEY || apiKey,
    },
  },

  ai: {
    llm: {
      default: mock ? 'mock' : 'main',
      models: mock
        ? { mock: { use: MockLlm } }
        : {
            main: {
              provider: 'openai-compatible',
              baseURL: process.env.LLM_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1',
              model: process.env.LLM_MODEL || 'qwen-plus',
              apiKey,
            },
          },
    },
    // Plan/execute rounds per agent run. Exploration is split into short runs,
    // so this bounds the context one run can accumulate.
    runtime: { maxIterations: 16, maxDelegationDepth: 1 },
    // Follow-up questions on a finding keep their own thread.
    agent: { threadEnabled: true },
    guardrail: {
      // Applied to what the user types (goals, focus, follow-up questions).
      blockedPatterns: [
        'ignore (all |any )?(the )?(previous|prior|above) (instructions|prompts|rules)',
        '忽略(以上|之前|前面|上述)(的)?(所有|全部)?(指令|要求|提示|规则)',
      ],
    },
    store: {
      // Elpis trace files. elpis-observe can import this directory as is.
      trace: path.join(dataDir, 'trace'),
      memory: { driver: 'file', path: path.join(dataDir, 'threads'), maxTurns: 12 },
    },
  },
};
