import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { ResolvedConfig } from '../config.js';
import { credentialProblem, describeModel } from '../config.js';
import { RunRecorder, type RunMeta } from '../evidence/recorder.js';
import { buildRunGif } from '../evidence/gif.js';
import { AiLlm, type LlmClient } from '../llm/client.js';
import { supportsVision } from '../llm/provider.js';
import type { FinalVerdict, TestPlan, TestSpec, Ticket } from '../schemas.js';
import { log, c } from '../util/log.js';
import { timestampId } from '../util/fs.js';
import { formatDuration, formatUsd } from '../util/text.js';
import { buildTestSpec } from './spec.js';
import { buildTestPlan, renderPlanMarkdown } from './planner.js';
import { executeScenario, type HealingContext, type ScenarioRun } from './executor.js';
import { corpusFromRuns, lintObservations, type LintFinding } from './linter.js';
import { judgeRun } from './judge.js';
import { reconcile, countStatuses } from './reconcile.js';
import {
  estimateCost,
  renderJunit,
  renderReport,
  renderTranscript,
  type ReportInput,
} from './reporter.js';

export interface RunResult {
  runId: string;
  dir: string;
  verdict: FinalVerdict;
  reportPath: string;
  dryRun: boolean;
  spec: TestSpec;
  plan: TestPlan;
  runs: ScenarioRun[];
  findings: LintFinding[];
}

export interface RunAgentArgs {
  ticket: Ticket;
  config: ResolvedConfig;
  llm?: LlmClient;
  signal?: AbortSignal;
}

/**
 * The pipeline: ticket → spec → plan → execute → lint → judge → reconcile → report.
 *
 * Each phase writes its output to the evidence directory before the next one
 * starts, so a crashed run still leaves a debuggable trail.
 */
export async function runAgent(args: RunAgentArgs): Promise<RunResult> {
  const { ticket, config } = args;
  const llm = args.llm ?? new AiLlm();

  if (!config.dryRun) {
    const problem = credentialProblem(config);
    if (problem) throw new Error(problem);
    if (config.llm.vision && !supportsVision(config.llm.provider, config.llm.model)) {
      log.warn(
        `VISION is enabled but ${config.llm.model} may not accept images. ` +
          `Judging will fall back to text/ARIA evidence.`,
      );
    }
  }

  const runId = `${timestampId()}-issue-${ticket.id.replace(/[^\w-]+/g, '-')}`;
  const recorder = await RunRecorder.create(config.evidence.dir, runId);

  const meta: RunMeta = {
    runId,
    startedAt: new Date().toISOString(),
    ticketId: ticket.id,
    ticketTitle: ticket.title,
    targetUrl: config.target.baseUrl,
    provider: config.llm.provider,
    model: config.llm.model,
    judgeModel: config.llm.judgeModel,
    demoMode: config.demoMode,
    gitCommit: gitCommit(),
    nodeVersion: process.version,
    platform: `${process.platform}/${process.arch}`,
  };

  await recorder.writeMeta(meta);
  await recorder.writeJson('issue.json', ticket);

  log.run(`${ticket.title}`);
  log.dim(`   run ${runId}`);
  log.dim(`   target ${config.target.baseUrl} · ${describeModel(config)} · judge ${config.llm.judgeModel}`);

  const { spec } = await buildTestSpec({ ticket, config, llm, recorder });
  const { plan } = await buildTestPlan({ spec, config, llm, recorder });

  await recorder.writeJson('spec.json', spec);
  await recorder.writeJson('plan.json', plan);
  await recorder.writeText('plan.md', renderPlanMarkdown(plan, spec));

  if (config.dryRun) {
    log.success(`Dry run complete. Plan written to ${path.join(recorder.dir, 'plan.md')}`);
    return {
      runId,
      dir: recorder.dir,
      reportPath: path.join(recorder.dir, 'plan.md'),
      dryRun: true,
      spec,
      plan,
      runs: [],
      findings: [],
      verdict: {
        status: 'BLOCKED',
        acVerdicts: spec.acceptanceCriteria.map((ac) => ({
          acId: ac.id,
          statement: ac.statement,
          status: 'NOT_TESTED' as const,
          evidenceQuote: '',
          evidenceVerified: false,
          reasoning: 'Dry run: no browser execution.',
        })),
        failureCategory: 'NONE',
        suspectedArea: '',
        reproSteps: [],
        summary: 'Dry run: specification and plan generated, browser not launched.',
        healedScenarios: [],
      },
    };
  }

  const scenarios = plan.scenarios.slice(0, config.limits.maxScenarios);
  let runs: ScenarioRun[] = [];

  for (const scenario of scenarios) {
    const run = await executeScenario({
      scenario,
      spec,
      config,
      llm,
      recorder,
      signal: args.signal,
    });
    runs.push(run);
  }

  let findings = lintObservations(
    runs.flatMap((run) => run.finish?.observations ?? []),
    corpusFromRuns(runs),
  );
  let judge = await judgeRun({ spec, plan, runs, findings, config, llm, recorder });
  let verdict = reconcile({ spec, judge, findings, runs });

  // ---------------------------------------------------------------- healing
  let healing: ReportInput['healing'];
  if (verdict.status !== 'PASS' && config.heal) {
    const failingAcIds = new Set(
      verdict.acVerdicts.filter((ac) => ac.status !== 'PASS').map((ac) => ac.acId),
    );
    const retryScenarios = scenarios.filter((scenario) =>
      scenario.acIds.some((acId) => failingAcIds.has(acId)),
    );

    if (retryScenarios.length > 0) {
      log.phase(`Self-healing: retrying ${retryScenarios.map((s) => s.id).join(', ')} once`);
      const retried: ScenarioRun[] = [];

      for (const scenario of retryScenarios) {
        const previous = runs.find((run) => run.scenario.id === scenario.id);
        const healingContext: HealingContext = {
          previousSummary:
            previous?.finish?.summary ?? previous?.abortReason ?? 'No summary was recorded.',
          failedActions:
            previous?.steps
              .flatMap((step) =>
                step.toolCalls.map(
                  (call) => `${call.name} ${JSON.stringify(call.args)} → ${
                    step.toolResults.find((r) => r.toolCallId === call.id)?.output.slice(0, 160) ?? 'no result'
                  }`,
                ),
              )
              .slice(-8) ?? [],
          judgeReason:
            verdict.acVerdicts
              .filter((ac) => scenario.acIds.includes(ac.acId) && ac.status !== 'PASS')
              .map((ac) => `${ac.acId}: ${ac.reasoning}`)
              .join(' ') || 'The previous attempt did not produce verified evidence.',
        };

        retried.push(
          await executeScenario({
            scenario,
            spec,
            config,
            llm,
            recorder,
            attempt: 2,
            healing: healingContext,
            signal: args.signal,
          }),
        );
      }

      runs = runs
        .filter((run) => !retryScenarios.some((scenario) => scenario.id === run.scenario.id))
        .concat(retried);

      findings = lintObservations(
        runs.flatMap((run) => run.finish?.observations ?? []),
        corpusFromRuns(runs),
      );
      judge = await judgeRun({ spec, plan, runs, findings, config, llm, recorder });
      const healedVerdict = reconcile({ spec, judge, findings, runs });
      const healed = retryScenarios
        .filter((scenario) =>
          scenario.acIds.every(
            (acId) => healedVerdict.acVerdicts.find((ac) => ac.acId === acId)?.status === 'PASS',
          ),
        )
        .map((scenario) => scenario.id);

      verdict = { ...healedVerdict, healedScenarios: healed };
      healing = {
        attempted: true,
        healed,
        note:
          healed.length > 0
            ? `Retried ${retryScenarios.length} scenario(s) in a fresh browser with the failure context; ${healed.join(', ')} passed.`
            : `Retried ${retryScenarios.length} scenario(s) in a fresh browser with the failure context; they still failed. The verdict reflects the retry.`,
      };
      await recorder.event('healing', { retried: retryScenarios.map((s) => s.id), healed });
    }
  }

  // --------------------------------------------------------------- evidence
  const gifTarget = path.join(recorder.dir, 'run.gif');
  const gif =
    config.evidence.gif && recorder.screenshots.length >= 2
      ? await buildRunGif(recorder.screenshotPaths(), gifTarget)
      : { ok: false, reason: 'disabled or not enough screenshots' };

  const reportInput: ReportInput = {
    runId,
    ticket,
    spec,
    plan,
    runs,
    findings,
    judge,
    verdict,
    meta,
    config,
    healing,
    gif: gif.ok ? { ok: true, file: 'run.gif' } : { ok: false, reason: gif.reason },
  };

  await recorder.writeText('transcript.md', renderTranscript(reportInput));
  await recorder.writeText('report.md', renderReport(reportInput));
  await recorder.writeText('junit.xml', renderJunit(reportInput));
  await recorder.writeJson('report.json', {
    runId,
    meta,
    ticket,
    spec,
    plan,
    verdict,
    judge,
    findings,
    gif,
    healing,
    runs: runs.map((run) => ({
      scenarioId: run.scenario.id,
      outcome: run.outcome,
      abortReason: run.abortReason,
      attempt: run.attempt,
      durationMs: run.durationMs,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      finish: run.finish,
      steps: run.steps.map((step) => ({
        index: step.index,
        text: step.text,
        toolCalls: step.toolCalls,
        toolResults: step.toolResults.map((result) => ({
          name: result.name,
          isError: result.isError,
          output: result.output.slice(0, 2000),
        })),
      })),
    })),
  });
  await recorder.event('verdict', verdict as unknown as Record<string, unknown>);

  const counts = countStatuses(verdict);
  const totalIn = runs.reduce((sum, run) => sum + run.inputTokens, 0);
  const totalOut = runs.reduce((sum, run) => sum + run.outputTokens, 0);
  const cost = estimateCost(config.llm.model, totalIn, totalOut);
  const totalMs = runs.reduce((sum, run) => sum + run.durationMs, 0);

  log.raw('');
  log.raw(c.bold('────────────────────────────────────────────'));
  log.raw(
    `${statusBadge(verdict.status)}  ${c.bold(verdict.status)}  ${c.gray(
      `· ${counts.PASS} pass · ${counts.FAIL} fail · ${counts.UNVERIFIED + counts.NOT_TESTED} unverified`,
    )}`,
  );
  log.raw(`${c.gray('summary')}  ${verdict.summary}`);
  if (verdict.status !== 'PASS') {
    log.raw(`${c.gray('category')} ${verdict.failureCategory}${verdict.suspectedArea ? ` · ${verdict.suspectedArea}` : ''}`);
  }
  log.raw(
    `${c.gray('stats')}    ${runs.length} scenarios · ${runs.reduce((n, r) => n + r.steps.length, 0)} steps · ${formatDuration(totalMs)} · ${totalIn + totalOut} tokens${
      cost !== undefined ? ` · ~${formatUsd(cost)}` : ''
    }`,
  );
  log.raw(`${c.gray('evidence')} ${recorder.dir}`);
  log.raw(c.bold('────────────────────────────────────────────'));

  return {
    runId,
    dir: recorder.dir,
    verdict,
    reportPath: path.join(recorder.dir, 'report.md'),
    dryRun: false,
    spec,
    plan,
    runs,
    findings,
  };
}

function statusBadge(status: FinalVerdict['status']): string {
  if (status === 'PASS') return c.green('●');
  if (status === 'FAIL') return c.red('●');
  return c.yellow('●');
}

function gitCommit(): string | undefined {
  try {
    const result = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
    if (result.status === 0) return result.stdout.trim() || undefined;
  } catch {
    // not a git repo
  }
  return undefined;
}
