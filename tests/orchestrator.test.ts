import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runAgent } from '../src/agent/orchestrator.js';
import { loadConfig } from '../src/config.js';
import type { LlmClient } from '../src/llm/client.js';
import type { TestPlan, TestSpec, Ticket } from '../src/schemas.js';

/**
 * Dry-run integration: ticket → spec → plan → artifacts, with a scripted LLM.
 * No API key, no browser. This is the cheapest way to prove the orchestrator,
 * the provenance gate and the evidence writer are wired together.
 */

const ticket: Ticket = {
  id: '999',
  title: 'Cart shows the added record',
  body: 'The cart must list the added record. The total must be greater than zero.',
  labels: ['ready-for-qa'],
  testData: { promoCode: 'VINYL10' },
};

const spec: TestSpec = {
  featureTitle: 'Cart',
  userStory: 'As a shopper I want to see what I added.',
  acceptanceCriteria: [
    {
      id: 'AC-1',
      statement: 'The cart lists the added record.',
      sourceQuote: 'must list the added record',
    },
    {
      id: 'AC-2',
      statement: 'The total is greater than zero.',
      sourceQuote: 'must be greater than zero',
    },
  ],
  outOfScope: [],
  testData: {},
};

const plan: TestPlan = {
  scenarios: [
    {
      id: 'S1',
      title: 'Add and inspect the cart',
      acIds: ['AC-1', 'AC-2'],
      rationale: 'One journey covers both criteria.',
      startPath: '/',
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
      if (request.schemaName === 'TestSpec') return spec as never;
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
    const writtenSpec = JSON.parse(await readFile(path.join(runDir, 'spec.json'), 'utf8'));
    const writtenPlan = await readFile(path.join(runDir, 'plan.md'), 'utf8');
    const issue = JSON.parse(await readFile(path.join(runDir, 'issue.json'), 'utf8'));

    assert.equal(writtenSpec.acceptanceCriteria[0].id, 'AC-1');
    assert.match(writtenPlan, /S1 — Add and inspect the cart/);
    assert.match(writtenPlan, /open a record/);
    assert.equal(issue.id, '999');

    // Fixture frontmatter values win over model-extracted test data.
    assert.equal(result.spec.testData!.promoCode, 'VINYL10');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('dry run rejects a spec whose quote is not in the issue', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'vinyl-qa-dry-'));
  try {
    const config = await loadConfig({ outDir: dir, dryRun: true });
    const badLlm: LlmClient = {
      async object(request) {
        if (request.schemaName === 'TestSpec') {
          return {
            ...spec,
            acceptanceCriteria: [
              {
                ...spec.acceptanceCriteria[0],
                sourceQuote: 'a sentence that is not in the ticket',
              },
            ],
          } as never;
        }
        return plan as never;
      },
      async toolLoop() {
        throw new Error('not called');
      },
    };

    await assert.rejects(
      () => runAgent({ ticket, config, llm: badLlm }),
      /Could not extract a trustworthy specification after 3 attempts/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
