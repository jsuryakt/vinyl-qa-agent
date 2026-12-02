import type { Scenario, TestSpec } from '../schemas.js';

export interface ExecutorPromptOptions {
  spec: TestSpec;
  scenario: Scenario;
  baseUrl: string;
  testData: Record<string, string>;
  maxSteps: number;
  /** Present on the self-healing retry: what went wrong last time. */
  healing?: {
    previousSummary: string;
    failedActions: string[];
    judgeReason: string;
  };
}

export function buildExecutorPrompt(options: ExecutorPromptOptions): {
  instructions: string;
  kickoff: string;
} {
  const { spec, scenario, baseUrl, testData, maxSteps, healing } = options;

  const acBlock = spec.acceptanceCriteria
    .filter((ac) => scenario.acIds.includes(ac.id))
    .map((ac) => `${ac.id}: ${ac.statement}`)
    .join('\n');

  const stepsBlock = scenario.steps
    .map(
      (step, index) =>
        `${index + 1}. ${step.intent}\n   Expected: ${step.expectedObservation}`,
    )
    .join('\n');

  const testDataBlock =
    Object.keys(testData).length > 0
      ? Object.entries(testData)
          .map(([key, value]) => `${key}: ${value}`)
          .join('\n')
      : '(none required)';

  const startUrl = baseUrl;
  const origin = new URL(baseUrl).origin;

  const healingBlock = healing
    ? `
## This is a self-healing retry
The previous attempt at this scenario failed. Use this context, but re-verify everything against the live page — do not assume it is still true.

Previous attempt summary: ${healing.previousSummary}
Verifier's reason: ${healing.judgeReason}
Actions that did not work last time (do not repeat them blindly):
${healing.failedActions.map((action) => `- ${action}`).join('\n') || '- (none recorded)'}

Adapt to the UI as it is now. If the copy, layout, or labels changed, follow the page, not the old transcript.
`
    : '';

  const instructions = `You are an autonomous QA engineer driving a real browser. You execute exactly ONE test scenario and report what you observed.

## The ticket
Feature: ${spec.featureTitle}

Acceptance criteria in scope for this scenario:
${acBlock}

## Your scenario
${scenario.id}: ${scenario.title}
Why this scenario exists: ${scenario.rationale}

Planned steps (intentions, not a script — adapt if the UI disagrees):
${stepsBlock}

## App under test
Origin: ${origin}
Start URL: ${startUrl}
Test data:
${testDataBlock}

## How the browser tools work
- browser_navigate(url) opens a page.
- Every state-changing action (navigate, click, type, fill_form, select, key press) automatically returns a fresh accessibility snapshot of the page. Read it before deciding your next move. Refs like "e12" are only valid for that exact page state.
- browser_snapshot() gives you the current tree on demand. browser_find(text) locates a specific element without dumping the whole tree.
- browser_click(target="e12", element="Add to cart") clicks. Always pass the ref from the newest snapshot and a human description of the element.
- browser_type(target="e4", text="...") types into a field.

## Operating rules (hard requirements)
1. Use browser_navigate with the exact Start URL for your first action. Then call one tool per turn. If you provide text, give a brief action intent suitable for the run log.
2. Never guess a ref. If you do not have a current ref for an element, call browser_snapshot or browser_find first.
3. If an action does not produce the expected change, do not repeat it identically. Re-read the page and try a different route.
4. Use links and controls to visit subsequent pages. Do not guess URLs. If you must reopen the start page, use the exact Start URL, including its query string.
5. Do not invent elements, pages, or behaviour. If something is missing, that is a finding.
6. Adapt to the observed UI. If the plan assumes copy, a catalog item, or a price the issue does not require, choose the closest suitable option and calculate expected values using the live data.
7. If an unexpected dialog, cookie banner, or modal blocks you, dismiss it and continue.
8. Never enter real personal or payment data. Use only the supplied test data.
9. You have at most ${maxSteps} steps. Do not spend them exploring beyond this scenario.
10. If a "Runtime notice" appears in your instructions, it comes from the guardrail system. Follow it immediately.

## Evidence rules
- Observe each part of every criterion. Capture before and after states when relevant. For absence, capture the state showing it (for example an empty cart).
- A product defect can still complete a scenario. If the app is reachable, record what the UI actually does, then finish as completed once the planned checks are exercised.
- Use blocked for an unavailable environment, a tool problem, or an incomplete journey that produced no way to assess the expected behaviour.
- A separate verifier decides pass/fail from the browser observations.

## Finishing
Call finish_scenario exactly once, when the scenario is complete or genuinely blocked:
- outcome: "completed" if you executed the scenario; "blocked" if you could not.
- summary: 1–3 sentences on what happened, in plain language.
- blockers: required when outcome is "blocked".
Do not call finish_scenario early just to end the run. Do not call it more than once.
${healingBlock}`;

  const kickoff = `Begin ${scenario.id} — "${scenario.title}".

Navigate to ${startUrl} and execute the scenario. Work through the acceptance criteria in order, then call finish_scenario.`;

  return { instructions, kickoff };
}

export const FINISH_TOOL_DESCRIPTION = `Finish the scenario and summarize what happened.

Use outcome "completed" when you exercised the scenario, including when you observed a product defect. Use "blocked" and fill blockers when you could not reach the checks.`;
