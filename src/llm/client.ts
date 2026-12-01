import { Output, generateText, stepCountIs, type LanguageModel, type ToolSet } from 'ai';
import type { z } from 'zod';

/**
 * The only surface the agent uses to talk to an LLM.
 *
 * Keeping this behind an interface means:
 *  - the orchestration, guardrails and evidence pipeline can be unit-tested
 *    with a scripted fake (no API key, no network, deterministic);
 *  - swapping provider SDKs never touches agent logic;
 *  - token accounting and retries live in exactly one place.
 */

export interface NormalizedToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface NormalizedToolResult {
  toolCallId: string;
  name: string;
  output: string;
  isError: boolean;
}

export interface NormalizedStep {
  index: number;
  text: string;
  toolCalls: NormalizedToolCall[];
  toolResults: NormalizedToolResult[];
  inputTokens: number;
  outputTokens: number;
  finishReason: string;
}

export interface ToolLoopRequest {
  model: LanguageModel;
  instructions: string;
  kickoff: string;
  tools: ToolSet;
  maxSteps: number;
  temperature?: number;
  maxOutputTokens?: number;
  /** Called after every model step. Awaiting it keeps logging/evidence ordered. */
  onStep?: (step: NormalizedStep) => void | Promise<void>;
  /** Per-step system-prompt override, used to inject guardrail notices. */
  prepareInstructions?: (stepIndex: number, steps: NormalizedStep[]) => string | undefined;
  /** Additional stop condition, evaluated after each step. */
  shouldStop?: () => boolean;
  signal?: AbortSignal;
}

export interface ToolLoopResult {
  steps: NormalizedStep[];
  finishReason: string;
  inputTokens: number;
  outputTokens: number;
  /** Set when the provider call failed after retries. */
  error?: string;
}

export interface StructuredImage {
  data: Uint8Array;
  mediaType: string;
}

export interface StructuredRequest<T> {
  model: LanguageModel;
  schema: z.ZodType<T>;
  schemaName: string;
  instructions: string;
  prompt: string;
  /** Optional screenshots for multimodal verifiers (only used when VISION is on). */
  images?: StructuredImage[];
  temperature?: number;
  maxOutputTokens?: number;
}

export interface LlmClient {
  object<T>(request: StructuredRequest<T>): Promise<T>;
  toolLoop(request: ToolLoopRequest): Promise<ToolLoopResult>;
}

export class AiLlm implements LlmClient {
  async object<T>(request: StructuredRequest<T>): Promise<T> {
    const images = request.images ?? [];
    const result = await withRetry(
      () =>
        generateText({
          model: request.model,
          output: Output.object({ schema: request.schema as never }),
          instructions: request.instructions,
          ...(images.length > 0
            ? {
                messages: [
                  {
                    role: 'user' as const,
                    content: [
                      { type: 'text' as const, text: request.prompt },
                      ...images.map((image) => ({
                        type: 'image' as const,
                        image: image.data,
                        mediaType: image.mediaType,
                      })),
                    ],
                  },
                ],
              }
            : { prompt: request.prompt }),
          temperature: request.temperature ?? 0.1,
          maxOutputTokens: request.maxOutputTokens ?? 3000,
        }),
      `structured output "${request.schemaName}"`,
    );

    if (result.output === undefined) {
      throw new Error(
        `The model returned no parseable "${request.schemaName}" object. ` +
          `Raw text: ${result.text?.slice(0, 500) ?? '(empty)'}`,
      );
    }
    return result.output as T;
  }

  async toolLoop(request: ToolLoopRequest): Promise<ToolLoopResult> {
    const normalized: NormalizedStep[] = [];
    let counter = 0;

    try {
      const result = await generateText({
        model: request.model,
        instructions: request.instructions,
        messages: [{ role: 'user', content: request.kickoff }],
        tools: request.tools,
        temperature: request.temperature ?? 0.1,
        maxOutputTokens: request.maxOutputTokens ?? 3000,
        stopWhen: [
          stepCountIs(request.maxSteps),
          () => request.shouldStop?.() === true,
        ],
        prepareStep: ({ stepNumber, steps }) => {
          const override = request.prepareInstructions?.(
            stepNumber,
            steps as unknown as NormalizedStep[],
          );
          return override ? { instructions: override } : {};
        },
        onStepFinish: async (step) => {
          const normalizedStep = normalizeStep(step, counter++, normalized.length);
          normalized.push(normalizedStep);
          await request.onStep?.(normalizedStep);
        },
        abortSignal: request.signal,
      });

      return {
        steps: normalized,
        finishReason: result.finishReason,
        inputTokens: result.usage?.inputTokens ?? sumTokens(normalized, 'input'),
        outputTokens: result.usage?.outputTokens ?? sumTokens(normalized, 'output'),
      };
    } catch (error) {
      return {
        steps: normalized,
        finishReason: 'error',
        inputTokens: sumTokens(normalized, 'input'),
        outputTokens: sumTokens(normalized, 'output'),
        error: (error as Error).message,
      };
    }
  }
}

function sumTokens(steps: NormalizedStep[], kind: 'input' | 'output'): number {
  return steps.reduce((sum, step) => sum + (kind === 'input' ? step.inputTokens : step.outputTokens), 0);
}

/** Turn an AI SDK step into the small, stable shape the rest of the app uses. */
function normalizeStep(step: any, index: number, fallbackIndex: number): NormalizedStep {
  const toolCalls: NormalizedToolCall[] = (step.toolCalls ?? []).map((call: any, i: number) => ({
    id: call.toolCallId ?? `call-${fallbackIndex}-${i}`,
    name: call.toolName,
    args: (call.input ?? {}) as Record<string, unknown>,
  }));

  const toolResults: NormalizedToolResult[] = (step.toolResults ?? []).map(
    (result: any, i: number) => ({
      toolCallId: result.toolCallId ?? `result-${fallbackIndex}-${i}`,
      name: result.toolName,
      output:
        result.type === 'tool-error'
          ? `ERROR: ${describeError(result.error)}`
          : stringifyOutput(result.output),
      isError: result.type === 'tool-error',
    }),
  );

  return {
    index: typeof step.stepNumber === 'number' ? step.stepNumber : index,
    text: typeof step.text === 'string' ? step.text : '',
    toolCalls,
    toolResults,
    inputTokens: step.usage?.inputTokens ?? 0,
    outputTokens: step.usage?.outputTokens ?? 0,
    finishReason: step.finishReason ?? 'unknown',
  };
}

function stringifyOutput(output: unknown): string {
  if (output === undefined || output === null) return '';
  if (typeof output === 'string') return output;
  if (typeof output === 'object' && output !== null && 'value' in output) {
    const value = (output as { value: unknown }).value;
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/** Retries transient provider failures (rate limits, 5xx) with jittered backoff. */
async function withRetry<T>(fn: () => Promise<T>, label: string, attempts = 3): Promise<T> {
  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error as Error;
      const retriable = isRetriable(lastError);
      if (!retriable || attempt === attempts) break;
      const delay = 800 * 2 ** (attempt - 1) + Math.floor(Math.random() * 400);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw new Error(
    `${label} failed after ${attempts} attempt(s): ${lastError?.message ?? 'unknown error'}`,
  );
}

function isRetriable(error: Error): boolean {
  const message = `${error.message} ${(error as { statusCode?: number }).statusCode ?? ''}`;
  return /\b(429|500|502|503|504)\b|rate limit|overloaded|timeout|ECONNRESET/i.test(message);
}
