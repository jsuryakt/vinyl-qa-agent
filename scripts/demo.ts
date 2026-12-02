import { parseArgs } from 'node:util';
import { runAgent } from '../src/agent/orchestrator.js';
import { credentialProblem, loadConfig } from '../src/config.js';
import { configureFixture, loadLocalIssue, moveFixtureToReady } from '../src/github/issue-source.js';
import { log } from '../src/util/log.js';
import { startLocalApp } from './local-app.js';

const cases = [
  { id: '104', file: '104-add-to-cart.md', expected: 'PASS', external: false, heal: true },
  { id: '103', file: '103-out-of-stock.md', expected: 'FAIL', external: false, heal: false },
  { id: '102', file: '102-cart-quantity.md', expected: 'PASS', external: false, heal: false },
  { id: '900', file: '900-saucedemo-checkout.md', expected: 'PASS', external: true, heal: false },
] as const;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      only: { type: 'string' }, external: { type: 'boolean' }, out: { type: 'string' },
      model: { type: 'string' }, 'planner-model': { type: 'string' },
      'executor-model': { type: 'string' }, 'judge-model': { type: 'string' },
    },
  });
  const selected = values.only
    ? cases.filter((item) => item.id === values.only)
    : cases.filter((item) => item.id !== '102' && (!item.external || values.external));
  if (!selected.length) throw new Error('Choose --only 104, 103, 102 or 900.');
  const modelOverrides = {
    model: values.model, plannerModel: values['planner-model'],
    executorModel: values['executor-model'], judgeModel: values['judge-model'],
  };
  const problem = credentialProblem(loadConfig(modelOverrides));
  if (problem) throw new Error(problem);

  const app = selected.some((item) => !item.external) ? await startLocalApp(Number(process.env.PORT ?? 0)) : undefined;
  let unexpected = false;
  try {
    for (const item of selected) {
      const fixture = await loadLocalIssue(`fixtures/issues/${item.file}`);
      const targetUrl = item.external ? undefined : app?.url;
      const config = loadConfig({ ...modelOverrides, targetUrl, heal: item.heal, outDir: values.out });
      configureFixture(config, fixture, targetUrl);
      try {
        const { verdict, reportPath } = await runAgent({ ticket: moveFixtureToReady(fixture), config });
        log.info(`#${item.id}: ${verdict.status} (expected ${item.expected}) · ${reportPath}`);
        unexpected ||= verdict.status !== item.expected;
      } catch (error) {
        unexpected = true;
        log.error(`#${item.id}: ${(error as Error).message}`);
      }
    }
  } finally {
    await app?.stop();
  }
  process.exitCode = unexpected ? 2 : 0;
}

void main().catch((error) => {
  log.error((error as Error).message);
  process.exitCode = 2;
});
