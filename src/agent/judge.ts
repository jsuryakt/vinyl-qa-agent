import { observationLines } from '../browser/tools.js';
import type { ResolvedConfig } from '../config.js';
import type { RunRecorder } from '../evidence/recorder.js';
import type { LlmClient } from '../llm/client.js';
import { createModel } from '../llm/provider.js';
import { buildJudgePrompt } from '../prompts/judge.js';
import { judgeOutputSchema, type JudgeOutput, type TestSpec } from '../schemas.js';
import { log } from '../util/log.js';
import type { ScenarioRun } from './executor.js';

export async function judgeRun({ spec, runs, config, llm, recorder }: {
  spec: TestSpec;
  runs: ScenarioRun[];
  config: ResolvedConfig;
  llm: LlmClient;
  recorder: RunRecorder;
}): Promise<JudgeOutput> {
  const prompt = buildJudgePrompt(spec, renderEvidence(runs));
  try {
    const output = await llm.object({
      model: createModel(config, 'judge', recorder.recordTokenUsage),
      schema: judgeOutputSchema,
      schemaName: 'Verdict',
      ...prompt,
      temperature: 0,
      maxOutputTokens: 3000,
    });
    const knownIds = new Set(spec.acceptanceCriteria.map((ac) => ac.id));
    const counts = new Map<string, number>();
    for (const { acId } of output.acResults) counts.set(acId, (counts.get(acId) ?? 0) + 1);
    const result = {
      ...output,
      acResults: output.acResults.filter(({ acId }) => knownIds.has(acId) && counts.get(acId) === 1),
    };
    await recorder.event('judge', { output, attempts: runs.map((run) => [run.scenario.id, run.attempt]) });
    return result;
  } catch (error) {
    const message = (error as Error).message;
    log.warn(`Verification failed: ${message}`);
    await recorder.event('judge_error', { message });
    return {
      acResults: spec.acceptanceCriteria.map(({ id }) => ({
        acId: id, status: 'UNVERIFIED', citations: [], reasoning: `Verification failed: ${message}`,
      })),
      failureCategory: 'ENV_ERROR',
      suspectedArea: '',
      reproSteps: [],
      summary: 'Automated verification failed.',
    };
  }
}

export function renderEvidence(runs: ScenarioRun[]): string {
  return runs.map((run) => [
    `Scenario ${run.scenario.id} — ${run.outcome.toUpperCase()} — covers ${run.scenario.acIds.join(', ')}`,
    ...(run.abortReason ? [`Blocker: ${run.abortReason}`] : []),
    ...run.steps.flatMap((step) => {
      const lines = observationLines(step);
      return lines.length
        ? [`Step ${step.index + 1}\n${lines.map((line, index) => `${index + 1} | ${line}`).join('\n')}`]
        : [];
    }),
  ].join('\n\n')).join('\n\n');
}
