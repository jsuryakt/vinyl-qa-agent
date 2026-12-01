import { readFile } from 'node:fs/promises';
import type { ResolvedConfig } from '../config.js';
import type { LlmClient, StructuredImage } from '../llm/client.js';
import { createModel } from '../llm/provider.js';
import { buildJudgePrompt } from '../prompts/judge.js';
import {
  judgeOutputSchema,
  type JudgeAcResult,
  type JudgeOutput,
  type TestPlan,
  type TestSpec,
} from '../schemas.js';
import { clipMiddle, oneLine } from '../util/text.js';
import { log } from '../util/log.js';
import type { RunRecorder } from '../evidence/recorder.js';
import type { ScenarioRun } from './executor.js';
import type { LintFinding } from './linter.js';

export interface JudgeResult extends JudgeOutput {
  /** Raw model output before normalisation, kept for the report. */
  raw?: unknown;
}

/**
 * Independent verification.
 *
 * The judge receives a compact but faithful transcript (actions + observations),
 * the executor's claims clearly labelled as unverified, and the linter's
 * verdict on each quote. It must return one result per AC.
 */
export async function judgeRun(args: {
  spec: TestSpec;
  plan: TestPlan;
  runs: ScenarioRun[];
  findings: LintFinding[];
  config: ResolvedConfig;
  llm: LlmClient;
  recorder: RunRecorder;
}): Promise<JudgeResult> {
  const { spec, runs, findings, config, llm, recorder } = args;

  const evidence = renderEvidence(runs, findings);
  const blocked = runs
    .filter((run) => run.outcome === 'blocked')
    .map((run) => ({
      scenarioId: run.scenario.id,
      reason: run.abortReason ?? run.finish?.blockers.join('; ') ?? 'blocked without a reason',
    }));

  const screenshots = runs.flatMap((run) => run.screenshots);
  const images: StructuredImage[] = [];
  if (config.llm.vision) {
    for (const shot of screenshots.slice(-4)) {
      try {
        images.push({ data: new Uint8Array(await readFile(shot.absolute)), mediaType: 'image/png' });
      } catch {
        // A missing screenshot should not block verification.
      }
    }
  }

  const prompt = buildJudgePrompt({
    spec,
    evidence,
    blocked,
    totalSteps: runs.reduce((sum, run) => sum + run.steps.length, 0),
    screenshots: screenshots.map((shot) => shot.relToRun),
    imagesAttached: images.length,
  });

  if (config.llm.vision && images.length > 0) {
    log.info(`Attaching ${images.length} screenshot(s) to the verifier`);
  }

  log.info(`Verifying evidence with ${config.llm.judgeModel} (independent of the executor)`);

  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const output = await llm.object({
        model: createModel(config, 'judge'),
        schema: judgeOutputSchema,
        schemaName: 'Verdict',
        instructions:
          attempt === 1
            ? prompt.instructions
            : `${prompt.instructions}\n\nYour previous response was not valid JSON for the schema. Return only a valid object with exactly one result per acceptance criterion.`,
        prompt: prompt.prompt,
        images: images.length > 0 ? images : undefined,
        temperature: 0,
        maxOutputTokens: 2500,
      });

      const normalized = normalizeJudgeOutput(output, spec);
      await recorder.event('judge', { attempt, output: normalized, raw: output });
      log.success(
        `Judge: ${normalized.acResults.map((r) => `${r.acId}=${r.status}`).join(' ')}`,
      );
      return normalized;
    } catch (error) {
      lastError = error as Error;
      log.warn(`Judge attempt ${attempt} failed: ${lastError.message}`);
    }
  }

  // Never let a verifier outage turn into a pass: everything is unverified.
  const fallback: JudgeResult = {
    acResults: spec.acceptanceCriteria.map((ac) => ({
      acId: ac.id,
      status: 'UNVERIFIED' as const,
      evidenceQuote: '',
      reasoning: `The verifier could not produce a verdict: ${lastError?.message ?? 'unknown error'}`,
    })),
    failureCategory: 'ENV_ERROR',
    suspectedArea: '',
    reproSteps: [],
    summary: `Automated verification failed: ${lastError?.message ?? 'unknown error'}`,
  };
  await recorder.event('judge_failed', { error: lastError?.message, fallback });
  return fallback;
}

export function normalizeJudgeOutput(output: JudgeOutput, spec: TestSpec): JudgeResult {
  const known = new Map(spec.acceptanceCriteria.map((ac) => [ac.id, ac]));
  const byId = new Map<string, JudgeAcResult>();

  for (const result of output.acResults) {
    if (!known.has(result.acId)) continue;
    const existing = byId.get(result.acId);
    // Prefer the more informative verdict if the model returned duplicates.
    if (!existing || (existing.status === 'UNVERIFIED' && result.status !== 'UNVERIFIED')) {
      byId.set(result.acId, result);
    }
  }

  const acResults: JudgeAcResult[] = spec.acceptanceCriteria.map((ac) => {
    const found = byId.get(ac.id);
    if (found) return found;
    return {
      acId: ac.id,
      status: 'UNVERIFIED' as const,
      evidenceQuote: '',
      reasoning: 'The verifier returned no result for this criterion.',
    };
  });

  return {
    acResults,
    failureCategory: output.failureCategory,
    suspectedArea: output.suspectedArea,
    reproSteps: output.reproSteps,
    summary: output.summary,
    raw: output,
  };
}

/** Compact, faithful transcript. Deliberately excludes chain-of-thought padding. */
export function renderEvidence(runs: ScenarioRun[], findings: LintFinding[]): string {
  const sections: string[] = [];

  for (const run of runs) {
    const lines: string[] = [];
    lines.push(
      `### ${run.scenario.id} — ${run.scenario.title}`,
      `Outcome reported by executor: ${run.outcome}${run.abortReason ? ` (${run.abortReason})` : ''}`,
      `Steps: ${run.steps.length} · Attempt: ${run.attempt}`,
      '',
    );

    for (const step of run.steps) {
      const calls = step.toolCalls
        .filter((call) => call.name !== 'finish_scenario')
        .map((call) => `${call.name}(${oneLine(JSON.stringify(call.args), 200)})`);
      if (calls.length === 0 && !step.text.trim()) continue;

      lines.push(`- Step ${step.index + 1}: ${calls.join(' ; ') || '(no action)'}`);
      if (step.text.trim()) lines.push(`  Reasoning: ${oneLine(step.text, 260)}`);
      for (const result of step.toolResults) {
        if (result.name === 'finish_scenario') continue;
        const prefix = result.isError ? 'ERROR' : 'Observed';
        lines.push(`  ${prefix}: ${clipMiddle(result.output, 1400).replace(/\n/g, '\n    ')}`);
      }
    }

    if (run.finish) {
      lines.push('', `Executor summary: ${run.finish.summary}`);
      if (run.finish.blockers.length) lines.push(`Executor blockers: ${run.finish.blockers.join('; ')}`);
    }

    sections.push(lines.join('\n'));
  }

  const claims = findings.map((finding) => {
    const status = finding.verified ? 'VERIFIED IN TRANSCRIPT' : 'NOT FOUND IN TRANSCRIPT';
    return `- ${finding.acId}: claimed ${finding.claimedStatus} — ${status} — quote: ${JSON.stringify(
      finding.quote,
    )}${finding.context ? `\n  matched: ${finding.context}` : ''}`;
  });

  return [
    '## Executor claims (unverified assertions — re-derive every status yourself)',
    claims.join('\n') || '(none)',
    '',
    '## Browser transcript',
    sections.join('\n\n'),
  ].join('\n');
}
