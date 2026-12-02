import { parseArgs } from 'node:util';
import { loadConfig } from './config.js';
import { configureFixture, loadTicket, moveFixtureToReady } from './github/issue-source.js';
import { runAgent } from './agent/orchestrator.js';
import { log } from './util/log.js';

const HELP = `Usage: npm run qa -- --issue <fixture.md|number> [options]

  --repo <owner/name>      GitHub repository for an RFQA-labeled issue
  --target <url>           Override the app URL
  --demo-mode <mode>       Select a Vinyl Vault seed mode
  --provider <name>       openai | anthropic | google | openai-compatible
  --model <id>             Shared model for all phases
  --planner-model <id>     Override the model for planning
  --executor-model <id>    Override the model for browser execution
  --judge-model <id>       Override the model for judging
  --base-url <url>         Override the provider endpoint
  --headed                Show the browser
  --heal                  Retry unverified scenarios once
  --dry-run               Generate a plan without opening the browser
  --max-steps <n>         Model steps per scenario
  --max-scenarios <n>     Scenarios per issue
  --timeout <seconds>     Scenario timeout
  --out <dir>             Evidence directory
`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      issue: { type: 'string' },
      repo: { type: 'string' },
      target: { type: 'string' },
      'demo-mode': { type: 'string' },
      provider: { type: 'string' },
      model: { type: 'string' },
      'planner-model': { type: 'string' },
      'executor-model': { type: 'string' },
      'judge-model': { type: 'string' },
      'base-url': { type: 'string' },
      headed: { type: 'boolean' },
      heal: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      'max-steps': { type: 'string' },
      'max-scenarios': { type: 'string' },
      timeout: { type: 'string' },
      out: { type: 'string' },
    },
  });
  if (values.help) {
    log.raw(HELP);
    return;
  }

  const issue = values.issue;
  const numericIssue = issue && /^\d+$/.test(issue) ? Number(issue) : undefined;
  if (numericIssue !== undefined && (!Number.isSafeInteger(numericIssue) || numericIssue < 1)) {
    throw new Error('Pass a positive GitHub issue number.');
  }

  const config = loadConfig({
    targetUrl: values.target, demoMode: values['demo-mode'], provider: values.provider,
    model: values.model, plannerModel: values['planner-model'], executorModel: values['executor-model'],
    judgeModel: values['judge-model'], baseUrl: values['base-url'],
    issueNumber: numericIssue, repo: values.repo, headed: values.headed, heal: values.heal,
    dryRun: values['dry-run'], outDir: values.out,
    maxSteps: numberOption(values['max-steps']),
    maxScenarios: numberOption(values['max-scenarios']),
    timeoutSeconds: numberOption(values.timeout),
  });
  let ticket = await loadTicket({ config, issuePath: numericIssue ? undefined : issue });
  if (!numericIssue) {
    configureFixture(config, ticket, values.target);
    ticket = moveFixtureToReady(ticket);
  }

  const result = await runAgent({ ticket, config });
  process.exitCode = result.dryRun || result.verdict.status === 'PASS' ? 0 : result.verdict.status === 'FAIL' ? 1 : 2;
}

function numberOption(value?: string): number | undefined {
  return value === undefined ? undefined : Number(value);
}

void main().catch((error) => {
  log.error((error as Error).message);
  process.exitCode = 2;
});
