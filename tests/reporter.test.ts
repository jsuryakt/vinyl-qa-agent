import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  renderJunit,
  renderReport,
  renderTranscript,
  type ReportInput,
} from '../src/agent/reporter.js';
import { normalizeJudgeOutput, renderEvidence } from '../src/agent/judge.js';
import { loadConfig } from '../src/config.js';
import type { LintFinding } from '../src/agent/linter.js';
import type { ScenarioRun } from '../src/agent/executor.js';
import type { FinalVerdict, JudgeOutput, TestPlan, TestSpec, Ticket } from '../src/schemas.js';

/**
 * Report rendering is pure, so it can be tested without a browser or a model.
 * These tests catch the failure mode that matters most for a take-home: a run
 * that succeeds and then crashes while writing its own evidence.
 */

const ticket: Ticket = {
  id: '42',
  title: 'Cart totals are correct',
  body: 'The line total must equal price × quantity. The subtotal must sum the lines.',
  labels: ['ready-for-qa'],
  testData: {},
};

const spec: TestSpec = {
  featureTitle: 'Cart',
  userStory: 'As a shopper I want correct totals so I can trust the price.',
  acceptanceCriteria: [
    {
      id: 'AC-1',
      statement: 'The line total equals price × quantity.',
      sourceQuote: 'line total must equal price × quantity',
    },
    {
      id: 'AC-2',
      statement: 'The subtotal sums the line totals.',
      sourceQuote: 'subtotal must sum the lines',
    },
  ],
  outOfScope: [],
  testData: {},
};

const plan: TestPlan = {
  scenarios: [
    {
      id: 'S1',
      title: 'Inspect the cart',
      acIds: ['AC-1', 'AC-2'],
      rationale: 'One cart visit covers both criteria.',
      startPath: '/cart',
      steps: [
        { intent: 'open the cart', expectedObservation: 'the cart is shown' },
        { intent: 'read the totals', expectedObservation: 'totals are visible' },
      ],
    },
  ],
  coverageNotes: 'Single journey.',
};

const run: ScenarioRun = {
  scenario: plan.scenarios[0]!,
  outcome: 'completed',
  finish: {
    outcome: 'completed',
    summary: 'Read the cart totals.',
    observations: [
      {
        acId: 'AC-1',
        status: 'PASS',
        evidenceQuote: 'Line total $56.00',
        note: 'Two records at $28.00.',
      },
      { acId: 'AC-2', status: 'FAIL', evidenceQuote: 'Subtotal $28.00', note: 'Should be $56.00.' },
    ],
    blockers: [],
  },
  abortReason: null,
  steps: [
    {
      index: 0,
      text: 'Open the cart page.',
      toolCalls: [{ id: 'c1', name: 'browser_navigate', args: { url: 'http://x/cart' } }],
      toolResults: [{ toolCallId: 'c1', name: 'browser_navigate', output: 'Line total $56.00', isError: false }],
      inputTokens: 100,
      outputTokens: 20,
      finishReason: 'tool-calls',
    },
  ],
  evidenceCorpus: ['Line total $56.00'],
  screenshots: [],
  startedAt: '2026-12-01T00:00:00.000Z',
  endedAt: '2026-12-01T00:00:10.000Z',
  durationMs: 10_000,
  inputTokens: 100,
  outputTokens: 20,
  attempt: 1,
};

const findings: LintFinding[] = [
  {
    acId: 'AC-1',
    claimedStatus: 'PASS',
    quote: 'Line total $56.00',
    verified: true,
    weak: false,
    context: 'Line total $56.00',
    reason: 'Found in recorded output.',
  },
  {
    acId: 'AC-2',
    claimedStatus: 'FAIL',
    quote: 'Subtotal $28.00',
    verified: true,
    weak: false,
    reason: 'Found in recorded output.',
  },
];

const judge: JudgeOutput = {
  acResults: [
    { acId: 'AC-1', status: 'PASS', evidenceQuote: 'Line total $56.00', reasoning: 'Matches.' },
    { acId: 'AC-2', status: 'FAIL', evidenceQuote: 'Subtotal $28.00', reasoning: 'Mismatch.' },
  ],
  failureCategory: 'PRODUCT_BUG',
  suspectedArea: 'cart subtotal',
  reproSteps: ['Open the cart', 'Read the subtotal'],
  summary: 'The subtotal is wrong.',
};

const verdict: FinalVerdict = {
  status: 'FAIL',
  acVerdicts: [
    {
      acId: 'AC-1',
      statement: spec.acceptanceCriteria[0]!.statement,
      status: 'PASS',
      evidenceQuote: 'Line total $56.00',
      evidenceVerified: true,
      reasoning: 'Matches.',
    },
    {
      acId: 'AC-2',
      statement: spec.acceptanceCriteria[1]!.statement,
      status: 'FAIL',
      evidenceQuote: 'Subtotal $28.00',
      evidenceVerified: true,
      reasoning: 'Mismatch.',
    },
  ],
  failureCategory: 'PRODUCT_BUG',
  suspectedArea: 'cart subtotal',
  reproSteps: ['Open the cart', 'Read the subtotal'],
  summary: 'The subtotal is wrong.',
  healedScenarios: [],
};

async function buildInput(overrides: Partial<ReportInput> = {}): Promise<ReportInput> {
  const config = await loadConfig({ outDir: 'evidence' });
  return {
    runId: 'test-run',
    ticket,
    spec,
    plan,
    runs: [run],
    findings,
    judge,
    verdict,
    meta: {
      runId: 'test-run',
      startedAt: '2026-12-01T00:00:00.000Z',
      ticketId: '42',
      ticketTitle: ticket.title,
      targetUrl: 'http://localhost:4321',
      provider: 'openai',
      model: 'gpt-4.1',
      judgeModel: 'gpt-4.1',
      nodeVersion: process.version,
      platform: 'darwin/arm64',
    },
    config,
    gif: { ok: false, reason: 'not enough screenshots' },
    ...overrides,
  };
}

test('renderReport includes the verdict, both ACs and the failure analysis', async () => {
  const md = renderReport(await buildInput());
  assert.match(md, /# QA run — Cart totals are correct/);
  assert.match(md, /\*\*Verdict: FAIL\*\*/);
  assert.match(md, /AC-1/);
  assert.match(md, /AC-2/);
  assert.match(md, /PRODUCT_BUG/);
  assert.match(md, /cart subtotal/);
});

test('renderReport records a healed scenario and keeps the note', async () => {
  const md = renderReport(
    await buildInput({
      verdict: { ...verdict, status: 'PASS', healedScenarios: ['S1'] },
      healing: { attempted: true, healed: ['S1'], note: 'S1 passed on retry.' },
    }),
  );
  assert.match(md, /Self-healing: S1/);
  assert.match(md, /\*\*Verdict: PASS\*\*/);
});

test('renderJunit emits one test case per acceptance criterion', async () => {
  const xml = renderJunit(await buildInput());
  assert.match(xml, /<testsuite[^>]*tests="2"/);
  assert.match(xml, /<testcase[^>]*classname="AC\.AC-1"/);
  assert.match(xml, /<testcase[^>]*classname="AC\.AC-2"/);
  assert.match(xml, /<failure/);
});

test('renderTranscript shows the action, the raw observation and the claim check', async () => {
  const md = renderTranscript(await buildInput());
  assert.match(md, /browser_navigate/);
  assert.match(md, /Line total \$56\.00/);
  assert.match(md, /AC-1/);
});

/* ------------------------------------------------------- judge helpers */

test('normalizeJudgeOutput fills missing criteria with UNVERIFIED', () => {
  const normalized = normalizeJudgeOutput(
    {
      acResults: [{ acId: 'AC-1', status: 'PASS', evidenceQuote: 'x', reasoning: 'ok' }],
      failureCategory: 'NONE',
      suspectedArea: '',
      reproSteps: [],
      summary: 'Partial result.',
    },
    spec,
  );
  assert.equal(normalized.acResults.length, 2);
  assert.equal(normalized.acResults[0]!.status, 'PASS');
  assert.equal(normalized.acResults[1]!.status, 'UNVERIFIED');
});

test('normalizeJudgeOutput ignores unknown AC ids and prefers a real verdict over UNVERIFIED', () => {
  const normalized = normalizeJudgeOutput(
    {
      acResults: [
        { acId: 'AC-99', status: 'PASS', evidenceQuote: 'x', reasoning: 'unknown' },
        { acId: 'AC-1', status: 'UNVERIFIED', evidenceQuote: '', reasoning: 'unsure' },
        { acId: 'AC-1', status: 'FAIL', evidenceQuote: 'y', reasoning: 'wrong' },
      ],
      failureCategory: 'PRODUCT_BUG',
      suspectedArea: '',
      reproSteps: [],
      summary: 'Duplicate result.',
    },
    spec,
  );
  assert.equal(normalized.acResults[0]!.status, 'FAIL');
  assert.equal(normalized.acResults.some((r) => r.acId === 'AC-99'), false);
});

test('renderEvidence labels executor claims as unverified and includes the transcript', () => {
  const evidence = renderEvidence([run], findings);
  assert.match(evidence, /unverified assertions/);
  assert.match(evidence, /VERIFIED IN TRANSCRIPT/);
  assert.match(evidence, /Step 1: browser_navigate/);
});
