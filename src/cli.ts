import path from 'node:path';
import { applyTicketTarget, loadConfig, withDemoMode, type ConfigOverrides, type ProviderName } from './config.js';
import { loadTicket } from './github/issue-source.js';
import { postIssueComment } from './github/comment.js';
import { runAgent } from './agent/orchestrator.js';
import { c, log } from './util/log.js';
import { readFile } from 'node:fs/promises';

const HELP = `${c.bold('vinyl-qa-agent')} — autonomous UI testing agent

${c.bold('Usage')}
  npm run qa -- --issue <file|number> [options]

${c.bold('Ticket')}
  --issue <path>          Local markdown fixture (frontmatter supported)
  --issue <number>        GitHub issue number (requires --repo and GITHUB_TOKEN)
  --repo <owner/name>     Repository for GitHub issues
  --target <url>          Override the app under test
  --demo-mode <mode>      baseline | bug-oos | bug-quantity | relabel

${c.bold('Models (any provider, one flag)')}
  --provider <name>       openai | anthropic | google | openai-compatible
  --model <id>            Executor model (default: gpt-4.1)
  --judge-model <id>      Verifier model (default: same as --model)
  --base-url <url>        Base URL for openai-compatible gateways
  --vision                Attach screenshots to the verifier (multimodal models)

${c.bold('Execution')}
  --headed                Show the browser (default: headless)
  --heal                  Retry failed scenarios once with failure context
  --dry-run               Generate spec + plan only, no browser, no execution
  --max-steps <n>         Step budget per scenario (default 36)
  --max-scenarios <n>     Maximum scenarios to run (default 4)
  --timeout <seconds>     Wall-clock budget per scenario (default 300)
  --out <dir>             Evidence root directory (default ./evidence)
  --no-gif                Skip the animated GIF
  --comment               Post the report back to the GitHub issue

${c.bold('Examples')}
  npm run demo
  npm run qa -- --issue fixtures/issues/103-out-of-stock.md
  npm run qa -- --issue fixtures/issues/104-add-to-cart.md --heal
  npm run qa -- --issue 102 --repo acme/vinyl-vault --comment
  npm run qa -- --issue fixtures/issues/102-cart-quantity.md --provider anthropic --model claude-sonnet-4-5

${c.bold('Environment')}
  OPENAI_API_KEY / ANTHROPIC_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY
  LLM_PROVIDER, LLM_MODEL, LLM_JUDGE_MODEL, LLM_BASE_URL, GITHUB_TOKEN, TARGET_URL
`;

interface CliArgs {
  help?: boolean;
  issue?: string;
  repo?: string;
  target?: string;
  demoMode?: string;
  provider?: ProviderName;
  model?: string;
  judgeModel?: string;
  baseUrl?: string;
  headed?: boolean;
  vision?: boolean;
  heal?: boolean;
  dryRun?: boolean;
  out?: string;
  noGif?: boolean;
  comment?: boolean;
  maxSteps?: number;
  maxScenarios?: number;
  timeout?: number;
}

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {};
  const takeValue = (index: number, inline: string | undefined, flag: string): [string, number] => {
    if (inline !== undefined) return [inline, index];
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for ${flag}`);
    }
    return [value, index + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    const [flag, inline] = raw.includes('=') ? (raw.split(/=(.*)/s) as [string, string]) : [raw, undefined];

    switch (flag) {
      case '--help':
      case '-h':
        args.help = true;
        break;
      case '--issue': {
        const [value, next] = takeValue(i, inline, flag);
        args.issue = value;
        i = next;
        break;
      }
      case '--repo': {
        const [value, next] = takeValue(i, inline, flag);
        args.repo = value;
        i = next;
        break;
      }
      case '--target': {
        const [value, next] = takeValue(i, inline, flag);
        args.target = value;
        i = next;
        break;
      }
      case '--demo-mode': {
        const [value, next] = takeValue(i, inline, flag);
        args.demoMode = value;
        i = next;
        break;
      }
      case '--provider': {
        const [value, next] = takeValue(i, inline, flag);
        if (!['openai', 'anthropic', 'google', 'openai-compatible'].includes(value)) {
          throw new Error(`Unknown provider "${value}".`);
        }
        args.provider = value as ProviderName;
        i = next;
        break;
      }
      case '--model': {
        const [value, next] = takeValue(i, inline, flag);
        args.model = value;
        i = next;
        break;
      }
      case '--judge-model': {
        const [value, next] = takeValue(i, inline, flag);
        args.judgeModel = value;
        i = next;
        break;
      }
      case '--base-url': {
        const [value, next] = takeValue(i, inline, flag);
        args.baseUrl = value;
        i = next;
        break;
      }
      case '--out': {
        const [value, next] = takeValue(i, inline, flag);
        args.out = value;
        i = next;
        break;
      }
      case '--max-steps': {
        const [value, next] = takeValue(i, inline, flag);
        args.maxSteps = Number(value);
        i = next;
        break;
      }
      case '--max-scenarios': {
        const [value, next] = takeValue(i, inline, flag);
        args.maxScenarios = Number(value);
        i = next;
        break;
      }
      case '--timeout': {
        const [value, next] = takeValue(i, inline, flag);
        args.timeout = Number(value);
        i = next;
        break;
      }
      case '--headed':
        args.headed = true;
        break;
      case '--vision':
        args.vision = true;
        break;
      case '--heal':
        args.heal = true;
        break;
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--no-gif':
        args.noGif = true;
        break;
      case '--comment':
        args.comment = true;
        break;
      default:
        if (flag.startsWith('--')) throw new Error(`Unknown option ${flag}. Use --help.`);
    }
  }

  return args;
}

async function main(): Promise<void> {
  let args: CliArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    log.error((error as Error).message);
    process.exitCode = 2;
    return;
  }

  if (args.help) {
    log.raw(HELP);
    return;
  }

  const numericIssue = args.issue && /^\d+$/.test(args.issue) ? Number(args.issue) : undefined;

  const overrides: ConfigOverrides = {
    targetUrl: args.target,
    demoMode: args.demoMode,
    provider: args.provider,
    model: args.model,
    judgeModel: args.judgeModel,
    baseUrl: args.baseUrl,
    headed: args.headed,
    vision: args.vision,
    heal: args.heal,
    dryRun: args.dryRun,
    outDir: args.out,
    noGif: args.noGif,
    maxSteps: args.maxSteps,
    maxScenarios: args.maxScenarios,
    timeoutSeconds: args.timeout,
    issueNumber: numericIssue,
    repo: args.repo,
    comment: args.comment,
  };

  let config;
  try {
    config = await loadConfig(overrides);
  } catch (error) {
    log.error((error as Error).message);
    process.exitCode = 2;
    return;
  }

  let ticket;
  try {
    ticket = await loadTicket({
      config,
      issuePath: numericIssue ? undefined : args.issue,
    });
  } catch (error) {
    log.error((error as Error).message);
    process.exitCode = 2;
    return;
  }

  // Ticket-declared target and demo mode apply unless the operator overrode them.
  if (!args.target && ticket.targetUrl) applyTicketTarget(config, ticket.targetUrl);
  const mode = config.demoMode ?? ticket.demoMode;
  if (mode) {
    config.demoMode = mode;
    config.target.baseUrl = withDemoMode(config.target.baseUrl, mode);
  }
  config.target.testData = { ...config.target.testData, ...ticket.testData };

  try {
    const result = await runAgent({ ticket, config });

    if (config.github.comment && config.github.repo && config.github.token) {
      const report = await readFile(result.reportPath, 'utf8').catch(() => '');
      const comment = await postIssueComment({
        repo: config.github.repo,
        issueNumber: Number(ticket.id) || config.github.issueNumber || 0,
        token: config.github.token,
        body: `## Autonomous QA run — ${result.verdict.status}\n\n${report}`,
        labels: { status: result.verdict.status, pass: 'qa-passed', fail: 'qa-failed' },
      });
      if (comment.commented) log.success(`Report posted to ${config.github.repo}#${ticket.id}`);
      else log.warn(`Could not comment on the issue: ${comment.error}`);
    }

    if (result.dryRun) {
      process.exitCode = 0;
      return;
    }

    process.exitCode = result.verdict.status === 'PASS' ? 0 : result.verdict.status === 'FAIL' ? 1 : 2;
    log.dim(`report: ${path.relative(process.cwd(), result.reportPath)}`);
  } catch (error) {
    log.error((error as Error).message);
    if (process.env.QA_DEBUG) log.dim((error as Error).stack ?? '');
    process.exitCode = 2;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === `file://${path.resolve(process.argv[1])}`;

if (invokedDirectly) {
  void main();
}
