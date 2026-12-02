import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { type ResolvedConfig, credentialProblem } from '../config.js';
import { RFQA_LABEL, ticketToSpec } from '../github/issue-source.js';
import { RunRecorder, type RunMeta } from '../evidence/recorder.js';
import { AiLlm, type LlmClient } from '../llm/client.js';
import type { FinalVerdict, TestPlan, TestSpec, Ticket } from '../schemas.js';
import { log } from '../util/log.js';
import { timestampId } from '../util/fs.js';
import { buildTestPlan, renderPlanMarkdown } from './planner.js';
import { executeScenario, type ScenarioRun } from './executor.js';
import { judgeRun } from './judge.js';
import { reconcile } from './reconcile.js';
import { renderReport, renderTokenUsage } from './reporter.js';

export interface RunResult {
  dir: string;
  verdict: FinalVerdict;
  reportPath: string;
  dryRun: boolean;
  spec: TestSpec;
  plan: TestPlan;
}

export async function runAgent({ ticket, config, llm = new AiLlm(), signal }: {
  ticket: Ticket;
  config: ResolvedConfig;
  llm?: LlmClient;
  signal?: AbortSignal;
}): Promise<RunResult> {
  if (!ticket.labels.includes(RFQA_LABEL)) throw new Error(`Issue #${ticket.id} must be labeled ${RFQA_LABEL}.`);
  const runId = `${timestampId()}-issue-${ticket.id.replace(/[^\w-]+/g, '-')}-${randomUUID().slice(0, 8)}`;
  const recorder = await RunRecorder.create(config.evidence.dir, runId);
  const { provider, models } = config.llm;
  const meta: RunMeta = {
    runId,
    startedAt: new Date().toISOString(),
    ticketId: ticket.id,
    ticketTitle: ticket.title,
    targetUrl: config.target.baseUrl,
    provider,
    plannerModel: models.planner,
    model: models.executor,
    judgeModel: models.judge,
    demoMode: config.demoMode,
    execution: llm instanceof AiLlm ? 'model-driven' : 'scripted',
  };
  await recorder.event('issue_ready_for_qa', {
    source: ticket.repo ? 'github-label' : 'simulated-label',
    issue: ticket,
    ...meta,
  });
  log.run(ticket.title);
  log.dim(`   #${ticket.id} · ${RFQA_LABEL} · ${config.target.baseUrl}`);
  log.dim(`   ${provider} · planner ${models.planner} · executor ${models.executor} · judge ${models.judge}`);

  try {
    if (llm instanceof AiLlm) {
      const problem = credentialProblem(config);
      if (problem) throw new Error(problem);
    }
    const spec = ticketToSpec(ticket);
    await recorder.event('criteria', { acceptanceCriteria: spec.acceptanceCriteria });
    const { plan } = await buildTestPlan({ spec, config, llm, recorder });
    if (config.dryRun) {
      const reportPath = path.join(recorder.dir, 'plan.md');
      const usage = recorder.getTokenUsage();
      const markdown = renderPlanMarkdown(plan, spec, `${provider}/${models.planner}`);
      await recorder.writeText('plan.md', `${markdown.trimEnd()}\n\n${renderTokenUsage(usage)}\n`);
      log.success(`Plan: ${reportPath}`);
      return { dir: recorder.dir, reportPath, dryRun: true, spec, plan, verdict: dryRunVerdict(spec) };
    }

    const runs: ScenarioRun[] = [];
    for (const scenario of plan.scenarios) {
      runs.push(await executeScenario({ scenario, spec, config, llm, recorder, signal }));
    }
    const verify = async (attempts: ScenarioRun[]) => reconcile({
      spec, runs: attempts,
      judge: await judgeRun({ spec, runs: attempts, config, llm, recorder }),
    });
    let verdict = await verify(runs);
    let finalRuns = runs;

    if (config.heal && verdict.status === 'BLOCKED' && !signal?.aborted) {
      const unverified = new Set(verdict.acVerdicts.filter((ac) => ac.status !== 'PASS').map((ac) => ac.acId));
      const retryIds = new Set<string>();
      finalRuns = [];
      for (const run of runs) {
        const scenario = run.scenario;
        if (!scenario.acIds.some((id) => unverified.has(id))) {
          finalRuns.push(run);
          continue;
        }
        retryIds.add(scenario.id);
        finalRuns.push(await executeScenario({
          scenario, spec, config, llm, recorder, signal, attempt: 2,
          healing: {
            previousSummary: run.finish?.summary ?? run.abortReason ?? 'No result was recorded.',
            failedActions: run.steps.flatMap((step) => step.toolResults
              .filter((result) => result.isError)
              .map((result) => `${result.name}: ${result.output.slice(0, 160)}`)).slice(-5),
            judgeReason: verdict.acVerdicts.filter((ac) => unverified.has(ac.acId) && scenario.acIds.includes(ac.acId))
              .map((ac) => `${ac.acId}: ${ac.reasoning}`).join(' '),
          },
        }));
      }
      if (retryIds.size) {
        verdict = await verify(finalRuns);
        verdict.healedScenarios = finalRuns.filter((run) =>
          retryIds.has(run.scenario.id) && run.outcome === 'completed' && run.scenario.acIds.every((id) =>
            verdict.acVerdicts.some((ac) => ac.acId === id && ac.status === 'PASS' &&
              ac.citations.some((citation) => citation.scenarioId === run.scenario.id)),
          ),
        ).map((run) => run.scenario.id);
        await recorder.event('healing', { retried: [...retryIds], healed: verdict.healedScenarios });
      }
    }

    const reportPath = path.join(recorder.dir, 'report.md');
    await recorder.event('verdict', { verdict });
    await recorder.writeText('report.md', renderReport(meta, ticket, verdict, finalRuns, recorder.getTokenUsage()));
    log.raw(`${verdict.status} · ${verdict.summary}\nReport: ${reportPath}`);
    return { dir: recorder.dir, reportPath, dryRun: false, spec, plan, verdict };
  } catch (error) {
    const message = (error as Error).message;
    await recorder.event('run_error', { message });
    const reportPath = path.join(recorder.dir, 'report.md');
    await recorder.writeText('report.md', [
      `# QA run — ${ticket.title}`, '**Verdict: BLOCKED**', message,
      renderTokenUsage(recorder.getTokenUsage()), '## Evidence', '[Run log](./run.jsonl)', '',
    ].join('\n\n'));
    log.dim(`Report: ${reportPath}`);
    throw error;
  } finally {
    const usage = recorder.getTokenUsage();
    await recorder.event('token_usage', { ...usage });
    const { inputTokens, outputTokens, totalTokens, unreportedCalls } = usage.total;
    const partial = unreportedCalls ? ' (partial)' : '';
    log.info(`LLM token usage · ${totalTokens} total${partial} · ${inputTokens} input · ${outputTokens} output`);
  }
}

function dryRunVerdict(spec: TestSpec): FinalVerdict {
  return {
    status: 'BLOCKED',
    acVerdicts: spec.acceptanceCriteria.map(({ id, statement }) => ({
      acId: id, statement, status: 'NOT_TESTED', citations: [], evidenceVerified: false,
      reasoning: 'Dry run. Browser execution was skipped.',
    })),
    failureCategory: 'NONE',
    suspectedArea: '',
    reproSteps: [],
    summary: 'The plan is ready for execution.',
    healedScenarios: [],
  };
}
