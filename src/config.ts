import { config as loadDotenv } from 'dotenv';

loadDotenv({ quiet: true });

export const PROVIDERS = {
  openai: { envKey: 'OPENAI_API_KEY', defaultModel: 'gpt-6.2-sol' },
  anthropic: { envKey: 'ANTHROPIC_API_KEY', defaultModel: 'claude-sonnet-4-5' },
  google: { envKey: 'GOOGLE_GENERATIVE_AI_API_KEY', defaultModel: 'gemini-2.5-flash' },
  'openai-compatible': { envKey: 'OPENAI_COMPATIBLE_API_KEY', defaultModel: 'gpt-4.1' },
} as const;

export type ProviderName = keyof typeof PROVIDERS;
export type ModelRole = 'planner' | 'executor' | 'judge';

export interface ResolvedConfig {
  target: { baseUrl: string; scope: string[] };
  demoMode?: string;
  llm: {
    provider: ProviderName;
    models: Record<ModelRole, string>;
    apiKey?: string;
    baseUrl?: string;
  };
  limits: {
    maxStepsPerScenario: number;
    maxScenarioSeconds: number;
    maxScenarios: number;
    maxRepeats: number;
    maxSnapshotChars: number;
    maxToolErrors: number;
  };
  browser: { headless: boolean; viewport: string };
  evidence: { dir: string };
  github: { repo?: string; token?: string; issueNumber?: number };
  dryRun: boolean;
  heal: boolean;
}

export interface ConfigOverrides {
  targetUrl?: string;
  demoMode?: string;
  provider?: string;
  model?: string;
  plannerModel?: string;
  executorModel?: string;
  judgeModel?: string;
  baseUrl?: string;
  headed?: boolean;
  outDir?: string;
  maxSteps?: number;
  maxScenarios?: number;
  timeoutSeconds?: number;
  issueNumber?: number;
  repo?: string;
  dryRun?: boolean;
  heal?: boolean;
}

export const LOCAL_TARGET = 'http://localhost:4321';
const LOCAL_SCOPE = ['/', '/product/', '/cart', '/checkout', '/confirmation'];

function positiveInteger(value: string | number, name: string, max: number): number {
  const result = Number(value);
  if (!Number.isInteger(result) || result < 1 || result > max) {
    throw new Error(`${name} must be an integer between 1 and ${max}.`);
  }
  return result;
}

function enabled(value?: string): boolean {
  return /^(1|true|yes|on)$/i.test(value ?? '');
}

export function loadConfig(overrides: ConfigOverrides = {}, env = process.env): ResolvedConfig {
  const provider = overrides.provider ?? (env.LLM_PROVIDER || 'openai');
  if (!Object.hasOwn(PROVIDERS, provider)) {
    throw new Error(`Unknown provider "${provider}". Choose ${Object.keys(PROVIDERS).join(', ')}.`);
  }
  const selected = provider as ProviderName;
  const { defaultModel, envKey } = PROVIDERS[selected];
  const model = overrides.model ?? (env.LLM_MODEL || defaultModel);
  const baseUrl = overrides.baseUrl ?? (env.LLM_BASE_URL || undefined);
  if (selected === 'openai-compatible' && !baseUrl) {
    throw new Error('Set LLM_BASE_URL or pass --base-url for an OpenAI-compatible endpoint.');
  }

  const targetUrl = overrides.targetUrl ?? (env.TARGET_URL || LOCAL_TARGET);
  const localTarget = overrides.targetUrl === undefined && !env.TARGET_URL;
  const demoMode = overrides.demoMode ?? (env.DEMO_MODE || undefined);
  return {
    target: {
      baseUrl: demoMode ? withDemoMode(targetUrl, demoMode) : targetUrl,
      scope: localTarget ? [...LOCAL_SCOPE] : ['*'],
    },
    demoMode,
    llm: {
      provider: selected,
      models: {
        planner: overrides.plannerModel ?? (env.LLM_PLANNER_MODEL || model),
        executor: overrides.executorModel ?? (env.LLM_EXECUTOR_MODEL || model),
        judge: overrides.judgeModel ?? (env.LLM_JUDGE_MODEL || model),
      },
      apiKey: env[envKey] || env.LLM_API_KEY || undefined,
      baseUrl,
    },
    limits: {
      maxStepsPerScenario: positiveInteger(overrides.maxSteps ?? env.MAX_STEPS ?? 36, 'Step limit', 200),
      maxScenarioSeconds: positiveInteger(overrides.timeoutSeconds ?? env.MAX_SCENARIO_SECONDS ?? 180, 'Scenario timeout', 900),
      maxScenarios: positiveInteger(overrides.maxScenarios ?? env.MAX_SCENARIOS ?? 4, 'Scenario limit', 6),
      maxRepeats: 3,
      maxSnapshotChars: 7000,
      maxToolErrors: 3,
    },
    browser: { headless: !overrides.headed && !(env.HEADLESS && !enabled(env.HEADLESS)), viewport: '1280x800' },
    evidence: { dir: overrides.outDir ?? (env.EVIDENCE_DIR || 'evidence/runs') },
    github: { repo: overrides.repo ?? env.GITHUB_REPO, token: env.GITHUB_TOKEN, issueNumber: overrides.issueNumber },
    dryRun: overrides.dryRun ?? false,
    heal: overrides.heal ?? enabled(env.HEAL),
  };
}

export function withDemoMode(baseUrl: string, demoMode: string): string {
  const url = new URL(baseUrl);
  if (!demoMode || demoMode === 'baseline') {
    if (!url.searchParams.has('demo')) return baseUrl;
    url.searchParams.delete('demo');
  } else {
    url.searchParams.set('demo', demoMode);
  }
  return url.toString();
}

/** Fixture metadata is trusted local input. Remote issues use the operator's target. */
export function applyTicketTarget(config: ResolvedConfig, targetUrl: string): void {
  if (new URL(targetUrl).origin !== new URL(config.target.baseUrl).origin) config.target.scope = ['*'];
  config.target.baseUrl = targetUrl;
}

export function credentialProblem(config: ResolvedConfig): string | undefined {
  if (config.llm.provider === 'openai-compatible' || config.llm.apiKey) return undefined;
  return `Set ${PROVIDERS[config.llm.provider].envKey} in .env to run the agent.`;
}
