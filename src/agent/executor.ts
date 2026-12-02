import path from 'node:path';
import { tool, type ToolSet } from 'ai';
import type { ResolvedConfig } from '../config.js';
import { McpBrowser } from '../browser/mcp-driver.js';
import { buildBrowserTools, isMutatingTool, observationLines, type ToolEvent } from '../browser/tools.js';
import { createModel } from '../llm/provider.js';
import { RunRecorder, type ScreenshotRecord } from '../evidence/recorder.js';
import type { LlmClient, NormalizedStep } from '../llm/client.js';
import { FINISH_TOOL_DESCRIPTION, buildExecutorPrompt } from '../prompts/executor.js';
import { finishPayloadSchema, type FinishPayload, type Scenario, type TestSpec } from '../schemas.js';
import { c, log } from '../util/log.js';
import { oneLine } from '../util/text.js';
import { GuardState } from './guards.js';

export interface HealingContext {
  previousSummary: string;
  failedActions: string[];
  judgeReason: string;
}

export interface ScenarioRun {
  scenario: Scenario;
  outcome: 'completed' | 'blocked';
  finish?: FinishPayload;
  /** Why the loop stopped when the agent never produced a finish payload. */
  abortReason: string | null;
  steps: NormalizedStep[];
  screenshots: ScreenshotRecord[];
  startedAt: string;
  endedAt: string;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  attempt: number;
  error?: string;
}

export interface ExecuteScenarioArgs {
  scenario: Scenario;
  spec: TestSpec;
  config: ResolvedConfig;
  llm: LlmClient;
  recorder: RunRecorder;
  attempt?: number;
  healing?: HealingContext;
  signal?: AbortSignal;
}

/**
 * Runs one scenario in a fresh, isolated browser.
 *
 * The loop is bounded three ways (step count, wall clock, and guardrail aborts).
 * The model can never emit a verdict: it can only call `finish_scenario` with
 * observations, which are then verified by the linter and the judge.
 */
export async function executeScenario(args: ExecuteScenarioArgs): Promise<ScenarioRun> {
  const { scenario, spec, config, llm, recorder } = args;
  const attempt = args.attempt ?? 1;
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const deadline = startedMs + config.limits.maxScenarioSeconds * 1000;

  const steps: NormalizedStep[] = [];
  const screenshots: ScreenshotRecord[] = [];
  let latestPageState: string | undefined;
  let terminal: FinishPayload | undefined;
  let terminalCalled = false;
  const timeout = AbortSignal.timeout(config.limits.maxScenarioSeconds * 1000);
  const signal = args.signal ? AbortSignal.any([args.signal, timeout]) : timeout;

  const guard = new GuardState({
    maxSteps: config.limits.maxStepsPerScenario,
    maxRepeats: config.limits.maxRepeats,
    maxToolErrors: config.limits.maxToolErrors,
    maxSameState: 4,
    deadline,
  });

  log.phase(`${scenario.id} · ${scenario.title}${attempt > 1 ? ` (self-healing attempt ${attempt})` : ''}`);
  log.dim(`   ACs: ${scenario.acIds.join(', ')} · budget ${config.limits.maxStepsPerScenario} steps / ${config.limits.maxScenarioSeconds}s`);

  let browser: McpBrowser | undefined;
  try {
    const session = await McpBrowser.launch({
      cwd: process.cwd(),
      headless: config.browser.headless,
      viewport: config.browser.viewport,
      outputDir: path.join(recorder.dir, 'screenshots'),
      allowUnrestrictedFileAccess: path.relative(process.cwd(), recorder.dir).startsWith('..'),
    });
    browser = session;
    const onEvent = async (event: ToolEvent): Promise<void> => {
      if (event.type === 'call') {
        log.tool(event.tool, event.args);
        return;
      }
      if (event.type === 'snapshot' && event.snapshot) {
        latestPageState = event.snapshot;
        return;
      }
      if (event.type === 'result') {
        log.observation(oneLine(event.text ?? '', 180));
        return;
      }
      if (event.type === 'blocked') {
        log.warn(event.text ?? 'action blocked');
        await recorder.event('blocked_action', {
          scenarioId: scenario.id,
          attempt,
          tool: event.tool,
          args: event.args,
          reason: event.text,
        });
      }
    };

    const finishTool = tool({
      description: FINISH_TOOL_DESCRIPTION,
      inputSchema: finishPayloadSchema,
      execute: async (payload) => {
        if (terminalCalled) {
          return 'finish_scenario was already called. The scenario is over; do not call it again.';
        }
        terminalCalled = true;
        terminal = payload;
        log.success(`finish_scenario → ${payload.outcome}: ${payload.summary}`);
        await recorder.event('finish_scenario', { scenarioId: scenario.id, attempt, payload });
        return 'Scenario finished.';
      },
    });

    const { tools, available, missing } = await buildBrowserTools({
      browser: session,
      baseUrl: config.target.baseUrl,
      scope: config.target.scope,
      maxSnapshotChars: config.limits.maxSnapshotChars,
      onEvent,
      extraTools: { finish_scenario: finishTool },
    });

    if (missing.length > 0) {
      log.warn(`MCP tools unavailable: ${missing.join(', ')}`);
    }
    await recorder.event('scenario_start', {
      scenarioId: scenario.id,
      attempt,
      tools: available,
      missing,
      healing: args.healing ? true : false,
    });

    const prompt = buildExecutorPrompt({
      spec,
      scenario,
      baseUrl: config.target.baseUrl,
      testData: spec.testData,
      maxSteps: config.limits.maxStepsPerScenario,
      healing: args.healing,
    });

    const result = await llm.toolLoop({
      model: createModel(config, 'executor', recorder.recordTokenUsage),
      instructions: prompt.instructions,
      kickoff: prompt.kickoff,
      tools: tools as ToolSet,
      firstTool: 'browser_navigate',
      maxSteps: config.limits.maxStepsPerScenario,
      signal,
      onStep: async (step) => {
        steps.push(step);
        if (step.text.trim()) {
          log.raw(`${c.gray('  intent')} ${oneLine(step.text, 220)}`);
        }

        const mutation = step.toolResults.find((result) => !result.isError && isMutatingTool(result.name));
        if (mutation) {
          const shot = recorder.nextScreenshot(
            `${scenario.id}-attempt${attempt}-step${step.index + 1}-${mutation.name.replace('browser_', '')}`,
            step.index + 1,
            scenario.id,
          );
          try {
            const result = await session.call('browser_take_screenshot', {
              filename: shot.relativeToCwd,
              fullPage: false,
            }, signal);
            if (result.isError) throw new Error(result.text);
            await recorder.addScreenshot(shot);
            screenshots.push(shot);
          } catch (error) {
            log.warn(`screenshot failed: ${(error as Error).message}`);
          }
        }

        guard.observe({
          stepNumber: step.index,
          toolCalls: step.toolCalls,
          toolResults: step.toolResults.map((r) => ({
            name: r.name,
            text: r.output,
            isError: r.isError,
          })),
          pageState: latestPageState ?? step.toolResults.find((result) => result.name === 'browser_snapshot')?.observation,
        });
        latestPageState = undefined;

        await recorder.event('step', {
          scenarioId: scenario.id,
          attempt,
          step: step.index + 1,
          intent: step.text,
          toolCalls: step.toolCalls,
          observations: observationLines(step),
          toolResults: step.toolResults.map((r) => ({
            toolCallId: r.toolCallId,
            name: r.name,
            isError: r.isError,
            ...(!r.observation ? { output: r.output } : {}),
          })),
          inputTokens: step.inputTokens,
          outputTokens: step.outputTokens,
        });

        if (step.toolCalls.some((call) => call.name === 'finish_scenario')) {
          terminalCalled = true;
        }
      },
      prepareInstructions: (stepIndex) => {
        const nudge = guard.consumeNudge();
        if (!nudge) return undefined;
        log.warn(`guardrail nudge before step ${stepIndex + 1}`);
        return `${prompt.instructions}\n\n## Runtime notice (from the guardrail system — follow this now)\n${nudge}`;
      },
      shouldStop: () => terminalCalled || guard.aborted,
    });

    const finishedAt = new Date();
    const endedAt = finishedAt.toISOString();
    const durationMs = Date.now() - startedMs;

    let outcome: 'completed' | 'blocked' = 'completed';
    let abortReason: string | null = null;

    if (signal.aborted) {
      outcome = 'blocked';
      abortReason = timeout.aborted ? 'time-budget-exhausted' : 'cancelled';
    } else if (terminal) {
      outcome = terminal.outcome;
      if (outcome === 'blocked' && terminal.blockers.length > 0) {
        abortReason = terminal.blockers.join('; ');
      }
    } else {
      outcome = 'blocked';
      abortReason =
        guard.abortReason ??
        (result.error
          ? `llm-error: ${result.error}`
          : result.steps.length >= config.limits.maxStepsPerScenario
            ? 'step-budget-exhausted'
            : 'agent-stopped-without-finish');
    }

    const run: ScenarioRun = {
      scenario,
      outcome,
      finish: terminal,
      abortReason,
      steps,
      screenshots,
      startedAt,
      endedAt,
      durationMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      attempt,
      error: result.error,
    };

    await recorder.event('scenario_end', {
      scenarioId: scenario.id,
      outcome,
      abortReason,
      durationMs,
      steps: steps.length,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      guard: guard.snapshot(),
      error: result.error,
    });

    if (outcome === 'blocked') {
      log.fail(`${scenario.id} blocked: ${abortReason ?? 'unknown reason'}`);
    } else {
      log.success(`${scenario.id} completed in ${steps.length} steps (${Math.round(durationMs / 1000)}s)`);
    }

    return run;
  } catch (error) {
    const endedAt = new Date().toISOString();
    const message = (error as Error).message;
    log.error(`${scenario.id} crashed: ${message}`);
    await recorder.event('scenario_crash', { scenarioId: scenario.id, attempt, error: message });
    return {
      scenario,
      outcome: 'blocked',
      abortReason: `executor-error: ${message}`,
      steps,
      screenshots,
      startedAt,
      endedAt,
      durationMs: Date.now() - startedMs,
      inputTokens: 0,
      outputTokens: 0,
      attempt,
      error: message,
    };
  } finally {
    await browser?.close();
  }
}
