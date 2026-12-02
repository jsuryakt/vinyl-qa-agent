import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderReport } from '../src/agent/reporter.js';
import type { RunMeta } from '../src/evidence/recorder.js';
import type { FinalVerdict, Ticket } from '../src/schemas.js';

const ticket: Ticket = { id: '103', title: 'Out of stock', body: '', labels: [], testData: {} };
const meta: RunMeta = {
  runId: 'test', ticketId: '103', ticketTitle: 'Out of stock', targetUrl: 'http://localhost:4321',
  provider: 'openai', plannerModel: 'gpt-6-luna', model: 'gpt-6.2-sol', judgeModel: 'gpt-6.2-astra',
  startedAt: '2026-12-02T00:00:00Z', execution: 'scripted',
};
const verdict: FinalVerdict = {
  status: 'FAIL', failureCategory: 'PRODUCT_BUG', summary: 'The out-of-stock item reached the cart.',
  suspectedArea: 'Product page', reproSteps: ['Open an out-of-stock record.', 'Add it to the cart.'],
  healedScenarios: [],
  acVerdicts: [{
    acId: 'AC-2', statement: 'Out-of-stock records cannot be added.', status: 'FAIL',
    citations: [{ scenarioId: 'S1', step: 3, line: 2, quote: 'Added 1 × Bitches Brew | Cart' }],
    evidenceVerified: true, reasoning: 'The confirmation shows the out-of-stock item was added.',
  }],
};

test('report displays verified citations, reproduction steps and the evidence source', () => {
  const report = renderReport(meta, ticket, verdict, [], {
    byPhase: {
      planner: { inputTokens: 200, outputTokens: 30, totalTokens: 230, unreportedCalls: 0 },
      executor: { inputTokens: 800, outputTokens: 70, totalTokens: 870, unreportedCalls: 0 },
      judge: { inputTokens: 400, outputTokens: 50, totalTokens: 450, unreportedCalls: 0 },
    },
    total: { inputTokens: 1400, outputTokens: 150, totalTokens: 1550, unreportedCalls: 0 },
  });
  assert.match(report, /Verdict: FAIL/);
  assert.match(report, /Planner `gpt-6-luna` · Executor `gpt-6\.2-sol` · Judge `gpt-6\.2-astra`/);
  assert.match(report, /Evidence source: scripted/);
  assert.ok(report.includes('S1 step 3, line 2 · `Added 1 × Bitches Brew \\| Cart`'));
  assert.match(report, /2\. Add it to the cart\./);
  assert.match(report, /\| Browser execution \| 800 \| 70 \| 870 \|/);
  assert.match(report, /\| \*\*Total\*\* \| 1400 \| 150 \| 1550 \|[\s\S]*## Evidence/);
  assert.match(report, /\(\.\/run\.jsonl\)/);
});
