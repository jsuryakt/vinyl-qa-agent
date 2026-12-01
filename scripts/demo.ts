import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { applyTicketTarget, credentialProblem, loadConfig, withDemoMode } from '../src/config.js';
import { loadTicket } from '../src/github/issue-source.js';
import { runAgent } from '../src/agent/orchestrator.js';
import type { FinalVerdict } from '../src/schemas.js';
import { c, log } from '../src/util/log.js';

/**
 * One-command demo.
 *
 * Boots the in-repo Vinyl Vault sandbox, then runs the agent against a curated
 * set of issues that exercise the three interesting outcomes:
 *
 *   102  baseline            → PASS
 *   103  bug-oos             → FAIL (a real, planted product bug)
 *   104  relabel + --heal    → self-healing retry recovers a copy change
 *
 * `--external` adds the saucedemo.com generality run. It is opt-in because it
 * is a third-party site and it spends tokens.
 */

interface FixtureRun {
  file: string;
  label: string;
  heal: boolean;
  expect?: FinalVerdict['status'];
}

const FIXTURES: FixtureRun[] = [
  { file: 'fixtures/issues/102-cart-quantity.md', label: 'Cart quantity + promo (baseline)', heal: false, expect: 'PASS' },
  { file: 'fixtures/issues/103-out-of-stock.md', label: 'Out-of-stock guard (bug-oos)', heal: false, expect: 'FAIL' },
  { file: 'fixtures/issues/104-add-to-cart.md', label: 'Relabelled add-to-cart (relabel, self-heal)', heal: true },
];

const EXTERNAL: FixtureRun = {
  file: 'fixtures/issues/900-saucedemo-checkout.md',
  label: 'saucedemo.com checkout (generality)',
  heal: false,
};

const PORT = Number(process.env.PORT ?? 4321);
const APP_URL = `http://localhost:${PORT}`;

async function main(): Promise<void> {
  const argv = new Set(process.argv.slice(2));
  const includeExternal = argv.has('--external');
  const keepServer = argv.has('--keep-server');
  const only = valueOf('--only');

  const selected = [...FIXTURES, ...(includeExternal ? [EXTERNAL] : [])].filter(
    (fixture) => !only || fixture.file.includes(only),
  );

  if (selected.length === 0) {
    log.error(`No fixtures matched --only ${only}`);
    process.exitCode = 2;
    return;
  }

  const probe = await loadConfig({});
  const problem = credentialProblem(probe);
  if (problem) {
    log.error(problem);
    log.dim('   cp .env.example .env  →  add OPENAI_API_KEY  →  npm run demo');
    process.exitCode = 2;
    return;
  }

  log.raw('');
  log.raw(c.bold('Vinyl Vault — autonomous QA demo'));
  log.dim(`   ${selected.length} fixture(s) · target ${APP_URL} · ${probe.llm.provider}/${probe.llm.model}`);
  log.raw('');

  const needsLocalApp = selected.some((fixture) => !fixture.file.includes('saucedemo'));
  const server = needsLocalApp ? await startApp() : undefined;

  const results: Array<{ fixture: FixtureRun; verdict: FinalVerdict; dir: string }> = [];

  try {
    for (const fixture of selected) {
      log.phase(fixture.label);
      try {
        const config = await loadConfig({ heal: fixture.heal });
        const ticket = await loadTicket({ config, issuePath: fixture.file });

        if (ticket.targetUrl) applyTicketTarget(config, ticket.targetUrl);
        const mode = config.demoMode ?? ticket.demoMode;
        if (mode) {
          config.demoMode = mode;
          config.target.baseUrl = withDemoMode(config.target.baseUrl, mode);
        }
        config.target.testData = { ...config.target.testData, ...ticket.testData };

        const result = await runAgent({ ticket, config });
        results.push({ fixture, verdict: result.verdict, dir: result.dir });
      } catch (error) {
        log.error(`${fixture.file}: ${(error as Error).message}`);
      }
    }
  } finally {
    if (server && !keepServer) await stopApp(server);
  }

  printMatrix(results);
  process.exitCode = 0;
}

function printMatrix(results: Array<{ fixture: FixtureRun; verdict: FinalVerdict; dir: string }>): void {
  log.raw('');
  log.raw(c.bold('Demo summary'));
  log.raw('');
  for (const { fixture, verdict, dir } of results) {
    const icon = verdict.status === 'PASS' ? c.green('PASS') : verdict.status === 'FAIL' ? c.red('FAIL') : c.yellow('BLOCKED');
    const expectation =
      fixture.expect && fixture.expect !== verdict.status
        ? c.yellow(` (expected ${fixture.expect})`)
        : '';
    log.raw(`  ${icon}  ${fixture.label}${expectation}`);
    log.raw(`        ${verdict.summary}`);
    if (verdict.healedScenarios.length > 0) {
      log.raw(c.gray(`        self-healed: ${verdict.healedScenarios.join(', ')}`));
    }
    log.raw(c.gray(`        evidence: ${path.relative(process.cwd(), dir)}/report.md`));
  }
  log.raw('');
  log.dim('Fixture 103 is a planted bug, so FAIL is the correct outcome there.');
  log.raw('');
}

async function startApp(): Promise<ChildProcess> {
  log.info(`Starting Vinyl Vault on ${APP_URL}`);

  const child = spawn(process.execPath, ['apps/vinyl-vault/server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout?.on('data', (chunk: Buffer) => {
    if (process.env.QA_DEBUG) process.stderr.write(`[app] ${chunk}`);
  });
  child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(`[app] ${chunk}`));

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`The Vinyl Vault server exited with code ${child.exitCode}`);
    }
    try {
      const response = await fetch(`${APP_URL}/healthz`);
      if (response.ok) {
        log.success(`Vinyl Vault ready (${APP_URL})`);
        return child;
      }
    } catch {
      // not up yet
    }
    await delay(250);
  }

  child.kill('SIGTERM');
  throw new Error(`Vinyl Vault did not become healthy within 15s. Is port ${PORT} already in use?`);
}

async function stopApp(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await delay(300);
  if (child.exitCode === null) child.kill('SIGKILL');
}

function valueOf(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

void main().catch((error) => {
  log.error((error as Error).message);
  if (process.env.QA_DEBUG) log.dim((error as Error).stack ?? '');
  process.exitCode = 2;
});
