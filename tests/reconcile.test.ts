import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconcile } from '../src/agent/reconcile.js';
import type { ScenarioRun } from '../src/agent/executor.js';
import type { JudgeOutput, TestSpec } from '../src/schemas.js';

const spec: TestSpec = {
  featureTitle: 'Cart',
  userStory: 'As a shopper I want to add records to my cart.',
  acceptanceCriteria: [
    { id: 'AC-1', statement: 'The cart shows the added record.', sourceQuote: 'must list the added record' },
    { id: 'AC-2', statement: 'The total is greater than zero.', sourceQuote: 'show a total greater than zero' },
  ],
  outOfScope: [],
  testData: {},
};

const corpus = ['Your cart\nKind of Blue — $27.99\nTotal $27.99', 'Order confirmed'];

function run(overrides: Partial<ScenarioRun> = {}): ScenarioRun {
  return {
    scenario: {
      id: 'S1',
      title: 'Add a record',
      acIds: ['AC-1', 'AC-2'],
      rationale: 'Covers the buy path.',
      startPath: '/',
      steps: [
        { intent: 'open a record', expectedObservation: 'product page' },
        { intent: 'add to cart', expectedObservation: 'confirmation' },
      ],
    },
    outcome: 'completed',
    finish: {
      outcome: 'completed',
      summary: 'Added a record and saw the cart.',
      observations: [
        { acId: 'AC-1', status: 'PASS', evidenceQuote: 'Kind of Blue — $27.99', note: '' },
        { acId: 'AC-2', status: 'PASS', evidenceQuote: 'Total $27.99', note: '' },
      ],
      blockers: [],
    },
    abortReason: null,
    steps: [],
    evidenceCorpus: corpus,
    screenshots: [],
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    durationMs: 1000,
    inputTokens: 10,
    outputTokens: 10,
    attempt: 1,
    ...overrides,
  };
}

function judge(overrides: Partial<JudgeOutput> = {}): JudgeOutput {
  return {
    acResults: [
      { acId: 'AC-1', status: 'PASS', evidenceQuote: 'Kind of Blue — $27.99', reasoning: 'Visible in cart.' },
      { acId: 'AC-2', status: 'PASS', evidenceQuote: 'Total $27.99', reasoning: 'Total is above zero.' },
    ],
    failureCategory: 'NONE',
    suspectedArea: '',
    reproSteps: [],
    summary: 'Both criteria verified.',
    ...overrides,
  };
}

test('all PASS with verified quotes yields PASS', () => {
  const verdict = reconcile({ spec, judge: judge(), findings: [], runs: [run()] });
  assert.equal(verdict.status, 'PASS');
  assert.equal(verdict.failureCategory, 'NONE');
  assert.equal(verdict.acVerdicts.every((ac) => ac.status === 'PASS'), true);
});

test('a PASS whose quote is not in the transcript is downgraded to UNVERIFIED', () => {
  const verdict = reconcile({
    spec,
    judge: judge({
      acResults: [
        { acId: 'AC-1', status: 'PASS', evidenceQuote: 'A quote that never appeared', reasoning: 'Looks right.' },
        { acId: 'AC-2', status: 'PASS', evidenceQuote: 'Total $27.99', reasoning: 'Visible.' },
      ],
    }),
    findings: [],
    runs: [run()],
  });

  assert.equal(verdict.acVerdicts[0]?.status, 'UNVERIFIED');
  assert.match(verdict.acVerdicts[0]?.reasoning ?? '', /Downgraded/);
  assert.equal(verdict.status, 'BLOCKED');
});

test('a judge FAIL is preserved and makes the run FAIL', () => {
  const verdict = reconcile({
    spec,
    judge: judge({
      acResults: [
        { acId: 'AC-1', status: 'FAIL', evidenceQuote: 'Your cart is empty', reasoning: 'The record was not added.' },
        { acId: 'AC-2', status: 'PASS', evidenceQuote: 'Total $27.99', reasoning: 'Visible.' },
      ],
      failureCategory: 'PRODUCT_BUG',
      summary: 'The cart did not update.',
    }),
    findings: [],
    runs: [run({ evidenceCorpus: ['Your cart is empty', 'Total $27.99'] })],
  });

  assert.equal(verdict.acVerdicts[0]?.status, 'FAIL');
  assert.equal(verdict.status, 'FAIL');
  assert.equal(verdict.failureCategory, 'PRODUCT_BUG');
});

test('a blocked scenario can never contribute a PASS', () => {
  const blocked = run({
    outcome: 'blocked',
    abortReason: 'step-budget-exhausted',
    finish: undefined,
  });

  const verdict = reconcile({
    spec,
    judge: judge(),
    findings: [],
    runs: [blocked],
  });

  assert.equal(verdict.acVerdicts.every((ac) => ac.status !== 'PASS'), true);
  assert.equal(verdict.status, 'BLOCKED');
});

test('executor-verified quote rescues a PASS when the judge supplies no quote', () => {
  const verdict = reconcile({
    spec,
    judge: judge({
      acResults: [
        { acId: 'AC-1', status: 'PASS', evidenceQuote: '', reasoning: 'Confirmed from transcript.' },
        { acId: 'AC-2', status: 'PASS', evidenceQuote: 'Total $27.99', reasoning: 'Confirmed.' },
      ],
    }),
    findings: [
      { acId: 'AC-1', claimedStatus: 'PASS', quote: 'Kind of Blue — $27.99', verified: true, weak: false, reason: 'found' },
    ],
    runs: [run()],
  });

  assert.equal(verdict.acVerdicts[0]?.status, 'PASS');
  assert.match(verdict.acVerdicts[0]?.evidenceSource ?? '', /executor/);
});

test('a missing judge result is NOT_TESTED, not a pass', () => {
  const verdict = reconcile({
    spec,
    judge: judge({
      acResults: [{ acId: 'AC-1', status: 'PASS', evidenceQuote: 'Kind of Blue — $27.99', reasoning: 'Visible.' }],
    }),
    findings: [],
    runs: [run()],
  });

  assert.equal(verdict.acVerdicts[1]?.status, 'NOT_TESTED');
  assert.equal(verdict.status, 'BLOCKED');
});
