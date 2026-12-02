import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderReport } from '../src/agent/reporter.js';
import type { RunMeta } from '../src/evidence/recorder.js';
import type { FinalVerdict, Ticket } from '../src/schemas.js';

const ticket: Ticket = { id: '103', title: 'Out of stock', body: '', labels: [], testData: {} };
const meta: RunMeta = {
  runId: 'test', ticketId: '103', ticketTitle: 'Out of stock', targetUrl: 'http://localhost:4321',
  provider: 'openai', model: 'gpt-4.1', judgeModel: 'gpt-4.1',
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
  const report = renderReport(meta, ticket, verdict, []);
  assert.match(report, /Verdict: FAIL/);
  assert.match(report, /Evidence source: scripted/);
  assert.ok(report.includes('S1 step 3, line 2 · `Added 1 × Bitches Brew \\| Cart`'));
  assert.match(report, /2\. Add it to the cart\./);
  assert.match(report, /\(\.\/run\.jsonl\)/);
});
