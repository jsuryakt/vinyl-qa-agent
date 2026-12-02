import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderEvidence } from '../src/agent/judge.js';
import { reconcile } from '../src/agent/reconcile.js';
import type { ScenarioRun } from '../src/agent/executor.js';
import type { CitationRef, JudgeOutput, TestSpec } from '../src/schemas.js';
import type { NormalizedStep } from '../src/llm/client.js';

const spec: TestSpec = {
  featureTitle: 'Cart', ticketBody: '', testData: {},
  acceptanceCriteria: [{ id: 'AC-1', statement: 'The cart lists the item and shows a positive total.' }],
};

function step(index: number, observation?: string, isError = false): NormalizedStep {
  return {
    index, text: 'This agent claim is not browser evidence.',
    toolCalls: [],
    toolResults: [{
      toolCallId: String(index), name: 'browser_snapshot', observation, isError,
      output: 'Tool call argument contains Kind of Blue.',
    }],
    inputTokens: 0, outputTokens: 0, finishReason: 'tool-calls',
  };
}

function run(id = 'S1', acIds = ['AC-1'], outcome: ScenarioRun['outcome'] = 'completed'): ScenarioRun {
  return {
    scenario: { id, title: 'Open the cart', acIds, rationale: 'Check totals', steps: [] },
    outcome, abortReason: null,
    steps: [step(0, 'Your cart\nLink "Kind of Blue"'), step(1, 'Total $27.99')],
    screenshots: [], startedAt: '', endedAt: '', durationMs: 0,
    inputTokens: 0, outputTokens: 0, attempt: 1,
  };
}

function judge(status: 'PASS' | 'FAIL', citations: CitationRef[]): JudgeOutput {
  return {
    acResults: [{ acId: 'AC-1', status, citations, reasoning: 'The cart was checked.' }],
    failureCategory: 'NONE', suspectedArea: 'Cart', reproSteps: ['Open the cart.'], summary: 'Checked.',
  };
}

const citations = [
  { scenarioId: 'S1', step: 1, line: 2 },
  { scenarioId: 'S1', step: 2, line: 1 },
];

test('verified citations from separate steps support a compound criterion', () => {
  const verdict = reconcile({ spec, judge: judge('PASS', citations), runs: [run()] });
  assert.equal(verdict.status, 'PASS');
  assert.deepEqual(verdict.acVerdicts[0].citations.map((citation) => citation.quote), [
    'Link "Kind of Blue"', 'Total $27.99',
  ]);
});

test('every citation must match its referenced step', () => {
  const verdict = reconcile({
    spec, judge: judge('PASS', [citations[0], { ...citations[1], line: 2 }]), runs: [run()],
  });
  assert.equal(verdict.acVerdicts[0].status, 'UNVERIFIED');
  assert.equal(verdict.status, 'BLOCKED');
});

test('a blocked or unrelated scenario cannot support a verdict', () => {
  for (const unrelated of [run('S2', ['AC-1'], 'blocked'), run('S2', ['AC-2'])]) {
    const verdict = reconcile({
      spec, judge: judge('PASS', [{ ...citations[0], scenarioId: 'S2' }]), runs: [run(), unrelated],
    });
    assert.equal(verdict.status, 'BLOCKED');
  }
});

test('only a cited contradiction can produce a FAIL', () => {
  const emptyCart = { ...run(), steps: [step(0, 'Your cart is empty')] };
  const result = (line: number) => reconcile({
    spec, judge: judge('FAIL', [{ scenarioId: 'S1', step: 1, line }]), runs: [emptyCart],
  });
  assert.equal(result(1).status, 'FAIL');
  assert.equal(result(90).status, 'BLOCKED');
  assert.equal(reconcile({ spec, judge: judge('FAIL', []), runs: [emptyCart] }).status, 'BLOCKED');
});

test('tool errors and model text cannot supply citations', () => {
  const badRun = { ...run(), steps: [step(0, 'Kind of Blue', true), step(1)] };
  const verdict = reconcile({
    spec, judge: judge('PASS', [{ scenarioId: 'S1', step: 1, line: 1 }]), runs: [badRun],
  });
  assert.equal(verdict.status, 'BLOCKED');
  assert.doesNotMatch(renderEvidence([badRun]), /Kind of Blue|agent claim/);
  assert.match(renderEvidence([run()]), /Step 2.*\n1 \| Total \$27\.99/);
});
