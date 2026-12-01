import type { TestSpec } from '../schemas.js';

export interface JudgePromptInput {
  spec: TestSpec;
  /** Pre-rendered, compact evidence timeline. */
  evidence: string;
  /** Scenarios that were aborted by the guardrails or the environment. */
  blocked: Array<{ scenarioId: string; reason: string }>;
  totalSteps: number;
  screenshots: string[];
  /** Number of screenshots actually attached to the prompt (vision mode). */
  imagesAttached?: number;
}

/**
 * Phase 4 prompt: independent verification.
 *
 * The judge deliberately does NOT see the executor's reasoning, only its
 * claims plus the raw evidence. It is told that its quotes are checked in code,
 * and that "UNVERIFIED" is a normal, acceptable answer. That combination is
 * what stops a confident-sounding model from turning a flaky run into a pass.
 */
export function buildJudgePrompt(input: JudgePromptInput): { instructions: string; prompt: string } {
  const acList = input.spec.acceptanceCriteria
    .map((ac) => `${ac.id}: ${ac.statement}`)
    .join('\n');

  const instructions = `You are an independent QA verifier. You did not run the tests. You are given the acceptance criteria, the test plan, and a factual transcript of what the browser agent did and saw. Decide whether each criterion is proven.

You are sceptical by default. A claim is not evidence.

Rules:
1. Re-derive every status yourself from the transcript. The executor's own PASS/FAIL claims are unverified assertions — they may be wrong or overconfident.
2. PASS requires direct proof in the evidence: quote the exact text from the transcript that shows the required behaviour. Your quote is checked against the transcript in code; a quote that is not present verbatim will invalidate the result.
3. FAIL when the evidence shows the opposite behaviour, or shows that a required element/state was absent after a genuine attempt. Prefer FAIL over PASS when the transcript contradicts the criterion.
4. UNVERIFIED when the transcript does not contain enough information to decide. This is a normal and correct answer. Never fill a gap with assumption.
5. A blocked scenario (guardrail abort, unreachable page, tooling failure) cannot produce a PASS. Use UNVERIFIED and the matching failure category.
6. Do not use outside knowledge about the product, the ticket, or how the app "usually" behaves. Only the supplied evidence counts.
7. Return exactly one result per acceptance criterion, using the ids given. No extra ids, no missing ids.
8. "evidenceQuote" must be a short, contiguous snippet (one line) copied from the evidence block. Use "" when you are returning UNVERIFIED with no supporting snippet.

Failure categories:
- PRODUCT_BUG: the app is reachable and the behaviour contradicts the criterion.
- FLAKY: the same check produced inconsistent observations within this run.
- ENV_ERROR: the app or browser was unavailable/misconfigured, so the criterion could not be judged.
- AGENT_STUCK: the agent could not complete the flow because of its own navigation/guardrail limits.
- AMBIGUOUS_AC: the criterion itself cannot be decided as written.
- NONE: everything passed.

Also provide:
- "summary": 2–4 sentences a release manager can read.
- "suspectedArea": the UI area most likely at fault (e.g. "Product page — add to cart button"), or "" if none.
- "reproSteps": concrete steps a human can follow to reproduce the failure, in order. Empty when the run passed.`;

  const blockedBlock =
    input.blocked.length > 0
      ? input.blocked.map((b) => `- ${b.scenarioId}: ${b.reason}`).join('\n')
      : '- (none)';

  const prompt = `Verify this test run.

<acceptance_criteria>
${acList}
</acceptance_criteria>

<evidence>
${input.evidence}
</evidence>

<run_context>
Total model steps: ${input.totalSteps}
Screenshots captured: ${input.screenshots.length}${input.screenshots.length ? ` (${input.screenshots.slice(0, 12).join(', ')}${input.screenshots.length > 12 ? ', …' : ''})` : ''}${
    input.imagesAttached
      ? `\nScreenshots attached to this message: ${input.imagesAttached} (most recent states). Use them to corroborate the text; a quote still has to come from the evidence block.`
      : ''
  }
Blocked scenarios:
${blockedBlock}
</run_context>

Return one result per acceptance criterion in the required JSON schema.`;

  return { instructions, prompt };
}
