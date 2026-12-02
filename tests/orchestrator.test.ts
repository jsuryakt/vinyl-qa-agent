import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runAgent } from '../src/agent/orchestrator.js';
import { loadConfig } from '../src/config.js';
import type { LlmClient } from '../src/llm/client.js';
import type { TestPlan, Ticket } from '../src/schemas.js';

/**
 * Dry-run integration: ticket → spec → plan → artifacts, with a scripted LLM.
 * No API key, no browser. This is the cheapest way to prove the orchestrator,
 * coverage validation and the evidence writer are wired together.
 */

const ticket: Ticket = {
  id: '999',
  title: 'Cart shows the added record',
  body: '## Acceptance criteria\n- **AC-1** — The cart must list the added record.\n- **AC-2** — The total must be greater than zero.',
  labels: ['ready-for-qa'],
  testData: { promoCode: 'VINYL10' },
};

const plan: TestPlan = {
  scenarios: [
    {
      id: 'S1',
      title: 'Add and inspect the cart',
      acIds: ['AC-1', 'AC-2'],
      rationale: 'One journey covers both criteria.',
        steps: [
        { intent: 'open a record', expectedObservation: 'the product page appears' },
        { intent: 'add it to the cart', expectedObservation: 'a confirmation appears' },
        { intent: 'open the cart', expectedObservation: 'the record and a total are shown' },
      ],
    },
  ],
  coverageNotes: 'Single journey.',
};

function fakeLlm(): LlmClient {
  return {
    async object(request) {
      if (request.schemaName === 'TestPlan') return plan as never;
      throw new Error(`Unexpected schema ${request.schemaName}`);
    },
    async toolLoop() {
      throw new Error('toolLoop must not be called during a dry run');
    },
  };
}

test('dry run writes spec and plan artifacts and never launches a browser', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'vinyl-qa-dry-'));
  try {
    const config = await loadConfig({ outDir: dir, dryRun: true });
    const result = await runAgent({ ticket, config, llm: fakeLlm() });

    assert.equal(result.dryRun, true);
    assert.equal(result.spec.acceptanceCriteria.length, 2);
    assert.equal(result.verdict.status, 'BLOCKED');
    assert.equal(result.verdict.acVerdicts.every((ac) => ac.status === 'NOT_TESTED'), true);

    const runDir = result.dir;
    const log = await readFile(path.join(runDir, 'run.jsonl'), 'utf8');
    const writtenPlan = await readFile(path.join(runDir, 'plan.md'), 'utf8');
    assert.equal(result.spec.acceptanceCriteria[0].id, 'AC-1');
    assert.match(log, /issue_ready_for_qa/);
    assert.match(log, /simulated-label/);
    assert.match(log, /AC-2/);
    assert.match(writtenPlan, /S1 — Add and inspect the cart/);
    assert.match(writtenPlan, /open a record/);
    assert.equal(result.spec.testData.promoCode, 'VINYL10');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('dry-run token usage includes rejected plans and flags missing provider counts', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'vinyl-qa-usage-'));
  try {
    const config = loadConfig({ outDir: dir, dryRun: true, baseUrl: 'https://model.example/v1' }, { OPENAI_API_KEY: 'test-key' });
    const rejectedPlan = { ...plan, scenarios: [{ ...plan.scenarios[0], acIds: ['AC-1'] }] };
    const responses = [
      { plan: rejectedPlan, usage: { input_tokens: 900, output_tokens: 60 } },
      { plan: rejectedPlan },
      { plan, usage: { input_tokens: 1000, output_tokens: 75 } },
    ];
    const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      assert.equal(url, 'https://model.example/v1/responses');
      const body = JSON.parse(String(init.body));
      assert.equal(body.model, 'gpt-6.2-sol');
      assert.equal(body.reasoning.effort, 'low');
      assert.equal(body.temperature, undefined);
      assert.equal(body.text.format.type, 'json_schema');
      const response = responses.shift();
      assert.ok(response);
      return Response.json({
        output: [{
          id: 'msg-plan', type: 'message', role: 'assistant',
          content: [{ type: 'output_text', text: JSON.stringify(response.plan), annotations: [] }],
        }],
        usage: response.usage,
      });
    });

    const result = await runAgent({ ticket, config });
    assert.equal(fetch.mock.callCount(), 3);
    const log = await readFile(path.join(result.dir, 'run.jsonl'), 'utf8');
    const events = log.trimEnd().split('\n').map((line) => JSON.parse(line));
    const usageEvents = events.filter((event) => event.type === 'token_usage');
    assert.equal(usageEvents.length, 1);
    const expected = { inputTokens: 1900, outputTokens: 135, totalTokens: 2035, unreportedCalls: 1 };
    assert.deepEqual(usageEvents[0].byPhase.planner, expected);
    assert.deepEqual(usageEvents[0].total, expected);
    const report = await readFile(result.reportPath, 'utf8');
    assert.match(report, /Planner `openai\/gpt-6\.2-sol`/);
    assert.match(report, /\| \*\*Total\*\* \| 1900 \| 135 \| 2035 \|/);
    assert.match(report, /Usage is partial/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a real issue outside RFQA never reaches planning', async () => {
  const config = loadConfig({ dryRun: true });
  await assert.rejects(
    () => runAgent({ ticket: { ...ticket, labels: [], repo: 'example/repo' }, config, llm: fakeLlm() }),
    /must be labeled ready-for-qa/,
  );
});

test('a planner cannot silently skip a listed criterion', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'vinyl-qa-dry-'));
  try {
    const config = loadConfig({ outDir: dir, dryRun: true });
    const base = fakeLlm();
    const llm: LlmClient = {
      ...base,
      async object() {
        return { ...plan, scenarios: [{ ...plan.scenarios[0], acIds: ['AC-1'] }] } as never;
      },
    };
    await assert.rejects(
      () => runAgent({ ticket, config, llm }),
      /not covered by any scenario: AC-2/,
    );
    const [runDir] = await readdir(dir);
    const report = await readFile(path.join(dir, runDir, 'report.md'), 'utf8');
    assert.match(report, /Verdict: BLOCKED/);
    assert.match(report, /\| \*\*Total\*\* \| 0 \| 0 \| 0 \|/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
