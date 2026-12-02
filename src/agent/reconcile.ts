import type { AcVerdict, Citation, CitationRef, FinalVerdict, JudgeOutput, TestSpec } from '../schemas.js';
import type { ScenarioRun } from './executor.js';
import { observationLines } from '../browser/tools.js';

function resolveCitation(ref: CitationRef, runs: ScenarioRun[], acId: string): Citation | undefined {
  const run = runs.find((run) => run.outcome === 'completed' && run.scenario.id === ref.scenarioId &&
    run.scenario.acIds.includes(acId));
  const step = run?.steps.find((step) => step.index + 1 === ref.step);
  if (!step) return undefined;
  const quote = observationLines(step)[ref.line - 1];
  return quote === undefined ? undefined : { ...ref, quote: quote.trim() };
}

/** A decisive verdict needs citations from a completed scenario covering its criterion. */
export function reconcile({ spec, judge, runs }: {
  spec: TestSpec;
  judge: JudgeOutput;
  runs: ScenarioRun[];
}): FinalVerdict {
  const results = new Map(judge.acResults.map((result) => [result.acId, result]));
  const acVerdicts: AcVerdict[] = spec.acceptanceCriteria.map((ac) => {
    const result = results.get(ac.id);
    const citations = (result?.citations ?? []).map((ref) => resolveCitation(ref, runs, ac.id));
    const verified = citations.filter((citation) => citation !== undefined);
    const evidenceVerified = verified.length > 0 && verified.length === citations.length;
    const status = !result ? 'NOT_TESTED' : evidenceVerified ? result.status : 'UNVERIFIED';
    const reasoning = !result ? 'The judge returned no result.'
      : result.status !== 'UNVERIFIED' && !evidenceVerified
        ? 'The verdict requires valid citations from a completed scenario covering this criterion.'
        : result.reasoning;
    return {
      acId: ac.id,
      statement: ac.statement,
      status,
      judgeStatus: result?.status,
      citations: evidenceVerified ? verified : [],
      evidenceVerified,
      reasoning,
    };
  });

  const failed = acVerdicts.filter((ac) => ac.status === 'FAIL');
  const unverified = acVerdicts.filter((ac) => ac.status === 'UNVERIFIED' || ac.status === 'NOT_TESTED');
  const status = failed.length ? 'FAIL' : unverified.length ? 'BLOCKED' : 'PASS';
  const failureCategory = status === 'PASS' ? 'NONE'
    : status === 'FAIL' && judge.failureCategory === 'FLAKY' ? 'FLAKY'
    : status === 'FAIL' ? 'PRODUCT_BUG'
    : judge.failureCategory === 'ENV_ERROR' || runs.some((run) => /executor-error|llm-error/.test(run.abortReason ?? ''))
      ? 'ENV_ERROR'
      : judge.failureCategory === 'AMBIGUOUS_AC' ? 'AMBIGUOUS_AC' : 'AGENT_STUCK';

  return {
    status,
    acVerdicts,
    failureCategory,
    suspectedArea: status === 'FAIL' ? judge.suspectedArea : '',
    reproSteps: status === 'FAIL' ? judge.reproSteps : [],
    summary: status === 'PASS' ? 'All acceptance criteria were verified.'
      : status === 'FAIL' ? failed.map((ac) => `${ac.acId}: ${ac.reasoning}`).join(' ')
      : `Evidence could not establish ${unverified.map((ac) => ac.acId).join(', ')}.`,
    healedScenarios: [],
  };
}
