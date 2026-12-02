import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { observationLines } from '../src/browser/tools.js';
import { runAgent } from '../src/agent/orchestrator.js';
import { loadConfig } from '../src/config.js';
import { loadLocalIssue, moveFixtureToReady } from '../src/github/issue-source.js';
import { normalizeToolResult, type LlmClient, type NormalizedStep, type ToolLoopRequest } from '../src/llm/client.js';
import type { CitationRef, JudgeOutput, TestPlan } from '../src/schemas.js';
import { startLocalApp } from './local-app.js';

const plan: TestPlan = {
  scenarios: [{
    id: 'S1',
    title: 'Open a record and check the basket',
    acIds: ['AC-1', 'AC-2', 'AC-3'],
    rationale: 'One journey covers the product and basket pages.',
    steps: [
      { intent: 'open a record from the catalog', expectedObservation: 'title, artist and price' },
      { intent: 'activate the add control', expectedObservation: 'addition confirmed' },
      { intent: 'open the basket', expectedObservation: 'record and positive total' },
    ],
  }],
  coverageNotes: 'One shopper journey.',
};

/** Script only the model. Navigation, observations, screenshots and matching are real. */
class ScriptedLlm implements LlmClient {
  private readonly citations: CitationRef[][] = [];

  constructor(private readonly appUrl: string) {}

  async object<T>({ schemaName }: { schemaName: string }): Promise<T> {
    if (schemaName === 'TestPlan') return plan as T;
    if (schemaName !== 'Verdict') throw new Error(`Unexpected schema ${schemaName}`);
    const judge: JudgeOutput = {
      acResults: this.citations.map((citations, index) => ({
        acId: `AC-${index + 1}`, status: 'PASS', citations, reasoning: 'The expected UI state was observed.',
      })),
      failureCategory: 'NONE',
      suspectedArea: '',
      reproSteps: [],
      summary: 'All criteria were observed.',
    };
    return judge as T;
  }

  async toolLoop(request: ToolLoopRequest) {
    const steps: NormalizedStep[] = [];
    const run = async (name: string, args: Record<string, unknown>, text: string) => {
      const definition = request.tools[name];
      assert.ok(definition?.execute, `Missing tool ${name}`);
      const toolCallId = `step-${steps.length + 1}`;
      const output = await definition.execute(args, { toolCallId, messages: [], context: {}, abortSignal: request.signal });
      const result = normalizeToolResult({ toolCallId, toolName: name, output });
      assert.equal(result.isError, false, result.output);
      const step: NormalizedStep = {
        index: steps.length, text, toolCalls: [{ id: toolCallId, name, args }], toolResults: [result],
        inputTokens: 0, outputTokens: 0, finishReason: 'tool-calls',
      };
      steps.push(step);
      await request.onStep?.(step);
      return result.observation ?? '';
    };
    const click = (snapshot: string, label: RegExp, element: string) => {
      const line = snapshot.split('\n').find((candidate) => label.test(candidate));
      const target = line?.match(/\[ref=([^\]]+)\]/)?.[1];
      assert.ok(target, `No browser ref for ${element}`);
      return run('browser_click', { target, element }, `Open or activate ${element}.`);
    };
    const cite = (match: RegExp): CitationRef => {
      const line = observationLines(steps[steps.length - 1]).findIndex((text) => match.test(text)) + 1;
      assert.ok(line, `Expected ${match} in step ${steps.length}`);
      return { scenarioId: 'S1', step: steps.length, line };
    };

    const home = await run('browser_navigate', { url: this.appUrl }, 'Open the record catalog.');
    const product = await click(home, /link "Abbey Road by The Beatles"/, 'Abbey Road');
    this.citations.push([
      cite(/heading "Abbey Road" \[level=1\]/),
      cite(/paragraph .*The Beatles/),
      cite(/\$30\.00/),
    ]);

    const added = await click(product, /button "Add to basket"/, 'Add to basket');
    const confirmation = cite(/Added 1 × Abbey Road to your basket/);
    await click(added, /link "Go to basket/, 'Go to basket');
    this.citations.push([confirmation, cite(/link "Abbey Road"/)]);
    this.citations.push([
      cite(/heading "Your basket"/),
      cite(/link "Abbey Road"/),
      cite(/\$36\.99/),
    ]);

    await run('finish_scenario', {
      outcome: 'completed', summary: 'Observed Abbey Road in the basket with a $36.99 total.', blockers: [],
    }, 'Finish with the observed basket state.');
    return { steps, finishReason: 'stop', inputTokens: 0, outputTokens: 0 };
  }
}

async function main(): Promise<void> {
  const app = await startLocalApp();
  try {
    const outDir = await mkdtemp(path.join(tmpdir(), 'vinyl-qa-offline-'));
    const targetUrl = `${app.url}/?demo=relabel`;
    const ticket = moveFixtureToReady(await loadLocalIssue('fixtures/issues/104-add-to-cart.md'));
    const config = loadConfig({ targetUrl, outDir, heal: false });
    const result = await runAgent({ ticket, config, llm: new ScriptedLlm(targetUrl) });
    assert.equal(result.verdict.status, 'PASS');
    assert.equal(result.verdict.acVerdicts.length, 3);
    assert.ok(result.verdict.acVerdicts.every((ac) => ac.evidenceVerified));
    assert.deepEqual((await readdir(result.dir)).sort(), ['report.md', 'run.jsonl', 'screenshots']);
    assert.equal((await readdir(path.join(result.dir, 'screenshots'))).length, 4);
    console.log(`Offline E2E PASS · ${result.reportPath}`);
  } finally {
    await app.stop();
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
