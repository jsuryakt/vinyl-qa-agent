import type {
  AcStatus,
  AcVerdict,
  FailureCategory,
  FinalVerdict,
  JudgeOutput,
  RunStatus,
  TestSpec,
} from '../schemas.js';
import type { ScenarioRun } from './executor.js';
import { indexFindings, verifyQuote, type LintFinding } from './linter.js';

/**
 * The verdict is computed in code, not by the model.
 *
 * This is the single most important anti-hallucination control in the system:
 * the judge can only *propose* a status. A PASS survives only if its evidence
 * quote is found verbatim in the recorded transcript, and a blocked scenario can
 * never contribute a pass. Everything else degrades to UNVERIFIED or FAIL.
 */
export function reconcile(args: {
  spec: TestSpec;
  judge: JudgeOutput;
  findings: LintFinding[];
  runs: ScenarioRun[];
  healedScenarios?: string[];
}): FinalVerdict {
  const { spec, judge, findings, runs } = args;
  const corpus = runs.flatMap((run) => run.evidenceCorpus);
  const lintByAc = indexFindings(findings);
  const judgeByAc = new Map(judge.acResults.map((result) => [result.acId, result]));
  const blockedRuns = runs.filter((run) => run.outcome === 'blocked');

  const acVerdicts: AcVerdict[] = spec.acceptanceCriteria.map((ac) => {
    const judged = judgeByAc.get(ac.id);
    const lint = lintByAc.get(ac.id);
    const judgeQuote = judged?.evidenceQuote ?? '';
    const judgeQuoteCheck = judgeQuote ? verifyQuote(judgeQuote, corpus) : undefined;

    let status: AcStatus = 'NOT_TESTED';
    let reasoning = judged?.reasoning ?? 'No verifier result for this criterion.';
    let evidenceQuote = judgeQuote || lint?.quote || '';
    let evidenceVerified = false;
    let evidenceSource: string | undefined;

    if (!judged) {
      return {
        acId: ac.id,
        statement: ac.statement,
        status: 'NOT_TESTED',
        evidenceQuote,
        evidenceVerified: false,
        reasoning,
      };
    }

    if (judged.status === 'FAIL') {
      status = 'FAIL';
      evidenceVerified = judgeQuoteCheck?.verified ?? false;
      evidenceSource = judgeQuoteCheck?.verified ? 'judge quote (in transcript)' : undefined;
      if (lint?.verified && lint.claimedStatus === 'PASS') {
        reasoning +=
          ' Note: the executor claimed PASS, but the verifier found evidence to the contrary.';
      }
    } else if (judged.status === 'PASS') {
      if (judgeQuoteCheck?.verified) {
        status = 'PASS';
        evidenceVerified = true;
        evidenceSource = 'judge quote (in transcript)';
        evidenceQuote = judgeQuote;
      } else if (!judgeQuote && lint?.verified && lint.claimedStatus === 'PASS') {
        status = 'PASS';
        evidenceVerified = true;
        evidenceSource = 'executor quote (verified in transcript)';
        evidenceQuote = lint.quote;
        reasoning += ' The verifier cited no quote, but the executor\'s quote was verified in the transcript.';
      } else {
        status = 'UNVERIFIED';
        reasoning += judgeQuote
          ? ' Downgraded: the verifier\'s quote was not found in the recorded transcript.'
          : ' Downgraded: no verifiable evidence quote was supplied.';
      }
    } else {
      status = 'UNVERIFIED';
    }

    // A blocked scenario cannot prove anything, no matter what the judge says.
    if (status === 'PASS' && blockedRuns.length > 0) {
      const acObservedOnlyInBlocked = !runs.some(
        (run) => run.outcome === 'completed' && run.finish?.observations.some((o) => o.acId === ac.id),
      );
      if (acObservedOnlyInBlocked) {
        status = 'UNVERIFIED';
        evidenceVerified = false;
        reasoning += ' Downgraded: the only scenario covering this criterion was blocked.';
      }
    }

    return {
      acId: ac.id,
      statement: ac.statement,
      status,
      judgeStatus: judged.status,
      evidenceQuote,
      evidenceVerified,
      evidenceSource,
      reasoning,
    };
  });

  const statuses = acVerdicts.map((verdict) => verdict.status);
  const allPass = statuses.every((status) => status === 'PASS');
  const anyFail = statuses.includes('FAIL');
  const anyUntested = statuses.some((status) => status === 'NOT_TESTED' || status === 'UNVERIFIED');

  let status: RunStatus;
  if (allPass) status = 'PASS';
  else if (!anyFail && blockedRuns.length > 0) status = 'BLOCKED';
  else if (!anyFail && anyUntested) status = 'BLOCKED';
  else status = 'FAIL';

  const failureCategory = decideCategory(status, judge, runs);

  return {
    status,
    acVerdicts,
    failureCategory,
    suspectedArea: judge.suspectedArea,
    reproSteps: status === 'PASS' ? [] : judge.reproSteps,
    summary: judge.summary,
    healedScenarios: args.healedScenarios ?? [],
  };
}

function decideCategory(
  status: RunStatus,
  judge: JudgeOutput,
  runs: ScenarioRun[],
): FailureCategory {
  if (status === 'PASS') return 'NONE';

  const abortReasons = runs.map((run) => run.abortReason ?? '').join(' ');

  if (status === 'BLOCKED') {
    if (/executor-error|llm-error|time-budget|MCP|ECONN|ENOTFOUND|browser/i.test(abortReasons)) {
      return 'ENV_ERROR';
    }
    return judge.failureCategory !== 'NONE' ? judge.failureCategory : 'AGENT_STUCK';
  }

  return judge.failureCategory !== 'NONE' ? judge.failureCategory : 'PRODUCT_BUG';
}

export function countStatuses(verdict: FinalVerdict): Record<AcStatus, number> {
  const counts: Record<AcStatus, number> = { PASS: 0, FAIL: 0, UNVERIFIED: 0, NOT_TESTED: 0 };
  for (const ac of verdict.acVerdicts) counts[ac.status] += 1;
  return counts;
}
