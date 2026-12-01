import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { runAgent } from '../src/agent/orchestrator.js';
import { loadConfig } from '../src/config.js';
import type {
  LlmClient,
  NormalizedStep,
  ToolLoopRequest,
  ToolLoopResult,
} from '../src/llm/client.js';
import type { TestPlan, TestSpec, Ticket } from '../src/schemas.js';
import { c, log } from '../src/util/log.js';

/**
 * Offline end-to-end check — no API key, no model calls.
 *
 * The spec, plan and judge are scripted, but the executor loop, the Playwright
 * MCP browser, the evidence recorder, the quote linter, reconcile and the
 * reporter are the real implementations. It proves the pipeline is wired
 * together and writes a real evidence pack that can be inspected without a key.
 *
 * This is deliberately NOT a substitute for `npm run demo`: the browser actions
 * are scripted, so it validates plumbing, not autonomous reasoning.
 */

const PORT = 4397;
const APP = `http://localhost:${PORT}`;

const ticket: Ticket = {
  id: 'offline-e2e',
  title: 'Product page and add-to-cart confirmation',
  body: [
    'Opening a record must show its title and artist.',
    'Adding a record to the cart must show a confirmation that names the record.',
  ].join('\n'),
  labels: ['ready-for-qa'],
  testData: {},
};

const spec: TestSpec = {
  featureTitle: 'Product page and cart',
  userStory: 'As a shopper I want to open a record and add it to my cart with clear feedback.',
  acceptanceCriteria: [
    {
      id: 'AC-1',
      statement: 'The product page shows the record title and artist.',
      sourceQuote: 'Opening a record must show its title and artist',
    },
    {
      id: 'AC-2',
      statement: 'Adding a record shows a confirmation that names it.',
      sourceQuote: 'must show a confirmation that names the record',
    },
  ],
  outOfScope: [],
  testData: {},
};

const plan: TestPlan = {
  scenarios: [
    {
      id: 'S1',
      title: 'Open a record and add it to the cart',
      acIds: ['AC-1', 'AC-2'],
      rationale: 'One product-page journey covers both criteria.',
      startPath: '/',
      steps: [
        { intent: 'open a record from the catalog', expectedObservation: 'the product page shows its title and artist' },
        { intent: 'add the record to the cart', expectedObservation: 'a confirmation names the record' },
      ],
    },
  ],
  coverageNotes: 'Single journey.',
};

const judgeOutput = {
  acResults: [
    { acId: 'AC-1', status: 'PASS' as const, evidenceQuote: 'Kind of Blue', reasoning: 'The product page names the record.' },
    {
      acId: 'AC-2',
      status: 'PASS' as const,
      evidenceQuote: 'Added 1 × Kind of Blue to your cart.',
      reasoning: 'The confirmation names the record and quantity.',
    },
  ],
  failureCategory: 'NONE' as const,
  suspectedArea: '',
  reproSteps: [],
  summary: 'Both criteria are supported by the transcript.',
};

class ScriptedLlm implements LlmClient {
  async object<T>(request: { schemaName: string }): Promise<T> {
    if (request.schemaName === 'TestSpec') return spec as T;
    if (request.schemaName === 'TestPlan') return plan as T;
    if (request.schemaName === 'Verdict') return judgeOutput as T;
    throw new Error(`Unexpected schema ${request.schemaName}`);
  }

  async toolLoop(request: ToolLoopRequest): Promise<ToolLoopResult> {
    const steps: NormalizedStep[] = [];
    let counter = 0;

    const run = async (
      name: string,
      args: Record<string, unknown>,
      text = '',
    ): Promise<string> => {
      const definition = (request.tools as Record<string, any>)[name];
      if (!definition?.execute) throw new Error(`Tool ${name} is not available`);
      const toolCallId = `${name}-${counter}`;
      counter += 1;
      const output = String(
        await definition.execute(args, { toolCallId, messages: [], abortSignal: request.signal }),
      );
      const step: NormalizedStep = {
        index: steps.length,
        text,
        toolCalls: [{ id: toolCallId, name, args }],
        toolResults: [{ toolCallId, name, output, isError: false }],
        inputTokens: 0,
        outputTokens: 0,
        finishReason: 'tool-calls',
      };
      steps.push(step);
      await request.onStep?.(step);
      if (request.shouldStop?.()) return output;
      return output;
    };

    const findRef = (snapshot: string, label: RegExp): string | undefined => {
      for (const line of snapshot.split('\n')) {
        if (!label.test(line)) continue;
        const ref = line.match(/\[ref=([a-zA-Z0-9]+)\]/)?.[1];
        if (ref) return ref;
      }
      return undefined;
    };

    const home = await run('browser_navigate', { url: APP }, 'Open the catalog.');
    const productRef = findRef(home, /Kind of Blue/i);
    if (!productRef) throw new Error('could not find the record in the catalog snapshot');

    const productPage = await run(
      'browser_click',
      { target: productRef, element: 'Kind of Blue product link' },
      'Open Kind of Blue.',
    );
    const addRef = findRef(productPage, /Add to cart/i);
    if (!addRef) throw new Error('could not find the add-to-cart control');

    const afterAdd = await run(
      'browser_click',
      { target: addRef, element: 'Add to cart button' },
      'Add the record to the cart.',
    );
    if (!/Added 1 × Kind of Blue to your cart\./i.test(afterAdd)) {
      throw new Error('the add-to-cart confirmation was not observed');
    }

    await run(
      'finish_scenario',
      {
        outcome: 'completed',
        summary: 'Opened Kind of Blue and added one copy to the cart.',
        observations: [
          {
            acId: 'AC-1',
            status: 'PASS',
            evidenceQuote: 'Kind of Blue',
            note: 'The product page names the record.',
          },
          {
            acId: 'AC-2',
            status: 'PASS',
            evidenceQuote: 'Added 1 × Kind of Blue to your cart.',
            note: 'The confirmation names the record and quantity.',
          },
        ],
        blockers: [],
      },
      'Finish the scenario.',
    );

    return {
      steps,
      finishReason: 'stop',
      inputTokens: 0,
      outputTokens: 0,
    };
  }
}

async function main(): Promise<void> {
  // The real credential check runs before execution; the fake client never
  // makes a network call, so a placeholder is enough.
  process.env.OPENAI_API_KEY ??= 'offline-e2e-placeholder';

  log.phase('Starting Vinyl Vault');
  const server = spawn(process.execPath, ['apps/vinyl-vault/server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await waitForHealth(server);

  try {
    const config = await loadConfig({
      targetUrl: APP,
      outDir: path.join(process.cwd(), 'evidence', 'offline'),
      heal: false,
      noGif: false,
    });

    const result = await runAgent({ ticket, config, llm: new ScriptedLlm() });

    log.raw('');
    log.info(`Report: ${result.reportPath}`);
    log.info(`Verdict: ${result.verdict.status} (${result.verdict.acVerdicts.map((ac) => `${ac.acId}=${ac.status}`).join(', ')})`);

    if (result.verdict.status !== 'PASS') {
      throw new Error(`expected PASS, got ${result.verdict.status}`);
    }
    if (!result.verdict.acVerdicts.every((ac) => ac.evidenceVerified)) {
      throw new Error('expected every PASS to have verified evidence');
    }

    log.raw('');
    log.raw(c.bold(c.green('OFFLINE E2E PASS')) + c.gray(' — pipeline, linter, judge and reporter wired end to end'));
  } finally {
    server.kill('SIGTERM');
  }
}

async function waitForHealth(child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`app exited with ${child.exitCode}`);
    try {
      const response = await fetch(`${APP}/healthz`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await delay(200);
  }
  throw new Error('app did not become healthy');
}

void main().catch((error) => {
  log.error((error as Error).message);
  if (process.env.QA_DEBUG) log.dim((error as Error).stack ?? '');
  process.exitCode = 1;
});
