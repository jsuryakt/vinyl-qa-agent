import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

loadDotenv({ quiet: true });

export const REPO_ROOT = process.cwd();

export type ProviderName = 'openai' | 'anthropic' | 'google' | 'openai-compatible';

export const PROVIDERS: Record<
  ProviderName,
  { envKey: string; defaultModel: string; label: string; needsBaseUrl?: boolean }
> = {
  openai: { envKey: 'OPENAI_API_KEY', defaultModel: 'gpt-4.1', label: 'OpenAI' },
  anthropic: { envKey: 'ANTHROPIC_API_KEY', defaultModel: 'claude-sonnet-4-5', label: 'Anthropic' },
  google: {
    envKey: 'GOOGLE_GENERATIVE_AI_API_KEY',
    defaultModel: 'gemini-2.5-flash',
    label: 'Google Gemini',
  },
  'openai-compatible': {
    envKey: 'OPENAI_COMPATIBLE_API_KEY',
    defaultModel: 'gpt-4.1',
    label: 'OpenAI-compatible endpoint (OpenRouter, Ollama, LM Studio, Azure)',
    needsBaseUrl: true,
  },
};

export interface TargetConfig {
  baseUrl: string;
  /** URL prefixes the agent is allowed to visit. Anything else is out of scope. */
  scope: string[];
  testData: Record<string, string>;
}

export interface LlmConfig {
  provider: ProviderName;
  model: string;
  judgeModel: string;
  baseUrl?: string;
  apiKey?: string;
  temperature: number;
  maxOutputTokens: number;
  /** Enable vision: attach screenshots to the judge prompt. Text/ARIA judging is the default. */
  vision: boolean;
}

export interface LimitsConfig {
  maxStepsPerScenario: number;
  maxScenarioSeconds: number;
  maxScenarios: number;
  /** Identical (tool, args) calls tolerated before the guardrail intervenes. */
  maxRepeats: number;
  /** Snapshot chars handed to the model after each action (full text is still recorded). */
  maxSnapshotChars: number;
  maxToolErrors: number;
}

export interface BrowserConfig {
  headless: boolean;
  viewport: string;
}

export interface EvidenceConfig {
  dir: string;
  gif: boolean;
  screenshots: boolean;
}

export interface GithubConfig {
  source: 'local' | 'rest';
  repo?: string;
  token?: string;
  issueNumber?: number;
  /** Post the final report back as an issue comment. */
  comment: boolean;
}

export interface ResolvedConfig {
  target: TargetConfig;
  llm: LlmConfig;
  limits: LimitsConfig;
  browser: BrowserConfig;
  evidence: EvidenceConfig;
  github: GithubConfig;
  heal: boolean;
  dryRun: boolean;
  demoMode?: string;
  /** Override for the run output directory. */
  outDir?: string;
  /** Config file used, for the report. */
  configFile?: string;
}

const fileConfigSchema = z
  .object({
    target: z
      .object({
        baseUrl: z.string().optional(),
        scope: z.array(z.string()).optional(),
        testData: z.record(z.string(), z.string()).optional(),
      })
      .optional(),
    llm: z
      .object({
        provider: z.enum(['openai', 'anthropic', 'google', 'openai-compatible']).optional(),
        model: z.string().optional(),
        judgeModel: z.string().optional(),
        temperature: z.number().optional(),
        maxOutputTokens: z.number().optional(),
        vision: z.boolean().optional(),
      })
      .optional(),
    limits: z
      .object({
        maxStepsPerScenario: z.number().optional(),
        maxScenarioSeconds: z.number().optional(),
        maxScenarios: z.number().optional(),
        maxRepeats: z.number().optional(),
        maxSnapshotChars: z.number().optional(),
        maxToolErrors: z.number().optional(),
      })
      .optional(),
    browser: z
      .object({ headless: z.boolean().optional(), viewport: z.string().optional() })
      .optional(),
    evidence: z
      .object({ dir: z.string().optional(), gif: z.boolean().optional(), screenshots: z.boolean().optional() })
      .optional(),
    github: z
      .object({
        source: z.enum(['local', 'rest']).optional(),
        repo: z.string().optional(),
        issueNumber: z.number().optional(),
        comment: z.boolean().optional(),
      })
      .optional(),
    heal: z.boolean().optional(),
  })
  .loose();

export type ConfigOverrides = {
  targetUrl?: string;
  demoMode?: string;
  provider?: ProviderName;
  model?: string;
  judgeModel?: string;
  baseUrl?: string;
  headed?: boolean;
  vision?: boolean;
  heal?: boolean;
  dryRun?: boolean;
  outDir?: string;
  maxSteps?: number;
  maxScenarios?: number;
  timeoutSeconds?: number;
  noGif?: boolean;
  issueNumber?: number;
  repo?: string;
  comment?: boolean;
};

const DEFAULTS: ResolvedConfig = {
  target: {
    baseUrl: 'http://localhost:4321',
    scope: ['/', '/product/', '/cart', '/checkout', '/confirmation'],
    testData: {},
  },
  llm: {
    provider: 'openai',
    model: 'gpt-4.1',
    judgeModel: 'gpt-4.1',
    temperature: 0.1,
    maxOutputTokens: 3000,
    vision: false,
  },
  limits: {
    maxStepsPerScenario: 36,
    maxScenarioSeconds: 300,
    maxScenarios: 4,
    maxRepeats: 3,
    maxSnapshotChars: 7000,
    maxToolErrors: 3,
  },
  browser: { headless: true, viewport: '1280x800' },
  evidence: { dir: 'evidence', gif: true, screenshots: true },
  github: { source: 'local', comment: false },
  heal: false,
  dryRun: false,
};

function envString(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined && value !== '') return value;
  }
  return undefined;
}

function envNumber(...names: string[]): number | undefined {
  const raw = envString(...names);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function envBool(...names: string[]): boolean | undefined {
  const raw = envString(...names);
  if (raw === undefined) return undefined;
  if (/^(1|true|yes|on)$/i.test(raw)) return true;
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  return undefined;
}

export async function loadConfig(
  overrides: ConfigOverrides = {},
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<ResolvedConfig> {
  const cwd = options.cwd ?? REPO_ROOT;
  const configFile = envString('QA_CONFIG') ?? 'qa.config.json';
  let fileConfig: z.infer<typeof fileConfigSchema> = {};
  let resolvedFile: string | undefined;

  try {
    const absolute = path.isAbsolute(configFile) ? configFile : path.join(cwd, configFile);
    const raw = await readFile(absolute, 'utf8');
    fileConfig = fileConfigSchema.parse(JSON.parse(raw));
    resolvedFile = absolute;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      throw new Error(`Could not load ${configFile}: ${(error as Error).message}`);
    }
  }

  const provider = (overrides.provider ??
    envString('LLM_PROVIDER') ??
    fileConfig.llm?.provider ??
    DEFAULTS.llm.provider) as ProviderName;
  const providerMeta = PROVIDERS[provider];
  if (!providerMeta) {
    throw new Error(
      `Unknown provider "${provider}". Use one of: ${Object.keys(PROVIDERS).join(', ')}`,
    );
  }

  const model = overrides.model ?? envString('LLM_MODEL') ?? fileConfig.llm?.model ?? providerMeta.defaultModel;
  const judgeModel =
    overrides.judgeModel ??
    envString('LLM_JUDGE_MODEL') ??
    fileConfig.llm?.judgeModel ??
    model;

  const baseUrl =
    overrides.baseUrl ?? envString('LLM_BASE_URL', 'OPENAI_BASE_URL') ?? undefined;
  if (providerMeta.needsBaseUrl && !baseUrl) {
    throw new Error(
      'Provider "openai-compatible" requires a base URL. Set LLM_BASE_URL or pass --base-url.',
    );
  }

  const apiKey = envString(providerMeta.envKey) ?? envString('LLM_API_KEY');

  const config: ResolvedConfig = {
    target: {
      baseUrl:
        overrides.targetUrl ??
        envString('TARGET_URL') ??
        fileConfig.target?.baseUrl ??
        DEFAULTS.target.baseUrl,
      scope: fileConfig.target?.scope ?? DEFAULTS.target.scope,
      testData: { ...DEFAULTS.target.testData, ...(fileConfig.target?.testData ?? {}) },
    },
    llm: {
      provider,
      model,
      judgeModel,
      baseUrl,
      apiKey,
      temperature:
        envNumber('LLM_TEMPERATURE') ?? fileConfig.llm?.temperature ?? DEFAULTS.llm.temperature,
      maxOutputTokens:
        envNumber('LLM_MAX_OUTPUT_TOKENS') ??
        fileConfig.llm?.maxOutputTokens ??
        DEFAULTS.llm.maxOutputTokens,
      vision: overrides.vision ?? envBool('VISION') ?? fileConfig.llm?.vision ?? DEFAULTS.llm.vision,
    },
    limits: {
      maxStepsPerScenario:
        overrides.maxSteps ??
        envNumber('MAX_STEPS') ??
        fileConfig.limits?.maxStepsPerScenario ??
        DEFAULTS.limits.maxStepsPerScenario,
      maxScenarioSeconds:
        overrides.timeoutSeconds ??
        envNumber('MAX_SCENARIO_SECONDS') ??
        fileConfig.limits?.maxScenarioSeconds ??
        DEFAULTS.limits.maxScenarioSeconds,
      maxScenarios:
        overrides.maxScenarios ??
        envNumber('MAX_SCENARIOS') ??
        fileConfig.limits?.maxScenarios ??
        DEFAULTS.limits.maxScenarios,
      maxRepeats:
        envNumber('MAX_REPEATS') ?? fileConfig.limits?.maxRepeats ?? DEFAULTS.limits.maxRepeats,
      maxSnapshotChars:
        envNumber('MAX_SNAPSHOT_CHARS') ??
        fileConfig.limits?.maxSnapshotChars ??
        DEFAULTS.limits.maxSnapshotChars,
      maxToolErrors:
        envNumber('MAX_TOOL_ERRORS') ??
        fileConfig.limits?.maxToolErrors ??
        DEFAULTS.limits.maxToolErrors,
    },
    browser: {
      headless: overrides.headed ? false : (envBool('HEADLESS') ?? fileConfig.browser?.headless ?? DEFAULTS.browser.headless),
      viewport: fileConfig.browser?.viewport ?? DEFAULTS.browser.viewport,
    },
    evidence: {
      dir:
        overrides.outDir ??
        envString('EVIDENCE_DIR') ??
        fileConfig.evidence?.dir ??
        DEFAULTS.evidence.dir,
      gif: overrides.noGif ? false : (fileConfig.evidence?.gif ?? DEFAULTS.evidence.gif),
      screenshots: fileConfig.evidence?.screenshots ?? DEFAULTS.evidence.screenshots,
    },
    github: {
      source: overrides.issueNumber ? 'rest' : (fileConfig.github?.source ?? DEFAULTS.github.source),
      repo: overrides.repo ?? envString('GITHUB_REPO') ?? fileConfig.github?.repo,
      token: envString('GITHUB_TOKEN'),
      issueNumber: overrides.issueNumber ?? fileConfig.github?.issueNumber,
      comment: overrides.comment ?? fileConfig.github?.comment ?? DEFAULTS.github.comment,
    },
    heal: overrides.heal ?? envBool('HEAL') ?? fileConfig.heal ?? DEFAULTS.heal,
    dryRun: overrides.dryRun ?? DEFAULTS.dryRun,
    demoMode: overrides.demoMode ?? envString('DEMO_MODE'),
    outDir: overrides.outDir,
    configFile: resolvedFile,
  };

  if (config.demoMode) config.target.baseUrl = withDemoMode(config.target.baseUrl, config.demoMode);
  return config;
}

/** Demo-mode URLs look like http://localhost:4321/?demo=bug-oos */
export function withDemoMode(baseUrl: string, demoMode: string): string {
  const url = new URL(baseUrl);
  if (!demoMode || demoMode === 'baseline') {
    if (!url.searchParams.has('demo')) return baseUrl;
    url.searchParams.delete('demo');
    return url.toString();
  }
  url.searchParams.set('demo', demoMode);
  return url.toString();
}

export function baseUrlOf(target: string): string {
  try {
    return new URL(target).origin;
  } catch {
    return target;
  }
}

/**
 * Apply a target declared by the ticket.
 *
 * The configured path allowlist describes the local Vinyl Vault sandbox. A
 * ticket that points at a different origin is a different application, so the
 * whole origin is allowed; otherwise the agent would be blocked at the first
 * route. Same-origin overrides keep the configured scope.
 */
export function applyTicketTarget(config: ResolvedConfig, targetUrl: string): void {
  const nextOrigin = new URL(targetUrl).origin;
  const currentOrigin = new URL(config.target.baseUrl).origin;
  config.target.baseUrl = targetUrl;
  if (nextOrigin !== currentOrigin) config.target.scope = ['*'];
}

/** Actionable startup validation — fail before spending tokens. */
export function credentialProblem(config: ResolvedConfig): string | undefined {
  const meta = PROVIDERS[config.llm.provider];
  if (config.llm.provider === 'openai-compatible') return undefined;
  if (!config.llm.apiKey) {
    return [
      `No API key found for provider "${config.llm.provider}".`,
      `Set ${meta.envKey} in .env (copy .env.example), or run with --provider/--model for a provider you have a key for.`,
    ].join(' ');
  }
  return undefined;
}

export function describeModel(config: ResolvedConfig): string {
  return `${config.llm.provider}/${config.llm.model}`;
}
