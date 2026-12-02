import { createHash } from 'node:crypto';

/**
 * Deterministic guardrails for the executor loop.
 *
 * The LLM proposes actions; this class watches the *behaviour* of those actions
 * and injects short, specific corrections when the agent starts spinning. It is
 * intentionally model-independent and unit-testable: no prompts, no network,
 * just state transitions.
 *
 * Interventions are graduated:
 *   nudge  → appended to the system instructions for the next step
 *   abort  → the loop stops and the scenario is reported as blocked
 */

export interface GuardOptions {
  maxSteps: number;
  /** Identical (tool, args) calls tolerated before nudging. */
  maxRepeats: number;
  /** Consecutive tool errors tolerated before nudging. */
  maxToolErrors: number;
  /** Identical page fingerprints tolerated before nudging. */
  maxSameState: number;
  /** Epoch ms after which the scenario is aborted. */
  deadline: number;
  /** Fraction of the step budget at which we warn the model. */
  budgetWarningAt?: number;
}

export interface GuardToolCall {
  name: string;
  args: unknown;
}

export interface GuardToolResult {
  name: string;
  text: string;
  isError: boolean;
}

export interface GuardStep {
  stepNumber: number;
  toolCalls: GuardToolCall[];
  toolResults: GuardToolResult[];
  /** Full accessibility snapshot after the step, when one was captured. */
  pageState?: string;
}

export type AbortReason =
  | 'time-budget-exhausted'
  | 'step-budget-exhausted'
  | 'too-many-tool-errors'
  | 'repeated-action-loop'
  | null;

export class GuardState {
  private readonly options: GuardOptions;
  private readonly repeatCounts = new Map<string, number>();
  private readonly repeatWarned = new Set<string>();
  private readonly nudges: string[] = [];
  private readonly warned = new Set<string>();

  private consecutiveErrors = 0;
  private lastFingerprint: string | undefined;
  private sameStateStreak = 0;
  private stepsSeen = 0;

  abortReason: AbortReason = null;

  constructor(options: GuardOptions) {
    this.options = { budgetWarningAt: 0.75, ...options };
  }

  get aborted(): boolean {
    return this.abortReason !== null;
  }

  get steps(): number {
    return this.stepsSeen;
  }

  observe(step: GuardStep): void {
    this.stepsSeen = Math.max(this.stepsSeen, step.stepNumber + 1);

    // 1. Page state stagnation (only when we have a snapshot to compare).
    if (step.pageState) {
      const fingerprint = fingerprintOf(step.pageState);
      if (fingerprint === this.lastFingerprint) {
        this.sameStateStreak += 1;
        if (
          this.sameStateStreak >= this.options.maxSameState &&
          !this.warned.has('same-state')
        ) {
          this.warned.add('same-state');
          this.nudges.push(
            `The page has not changed across your last ${this.sameStateStreak} actions. ` +
              `The action is probably not doing what you think. Take a fresh snapshot, confirm which element ` +
              `you are on, and try a different approach (or report the blocker).`,
          );
        }
        if (this.sameStateStreak >= this.options.maxSameState + 4) {
          this.abortReason = 'repeated-action-loop';
        }
      } else {
        this.sameStateStreak = 0;
        this.repeatCounts.clear();
        this.repeatWarned.clear();
        this.warned.delete('same-state');
        this.lastFingerprint = fingerprint;
      }
    }

    // 2. Repeated actions without a change in page state.
    for (const call of step.toolCalls) {
      const signature = `${call.name}:${stableStringify(call.args)}`;
      const count = (this.repeatCounts.get(signature) ?? 0) + 1;
      this.repeatCounts.set(signature, count);

      if (count >= this.options.maxRepeats && !this.repeatWarned.has(signature)) {
        this.repeatWarned.add(signature);
        this.nudges.push(
          `You have now called \`${call.name}\` with identical arguments ${count} times and nothing new happened. ` +
            `Stop repeating it. Re-read the page with browser_snapshot, choose a different element or route, ` +
            `or call finish_scenario with outcome "blocked" and explain what is missing.`,
        );
      }
      if (count >= this.options.maxRepeats + 3) {
        this.abortReason = 'repeated-action-loop';
      }
    }

    // 3. Tool errors.
    const hadError = step.toolResults.some((result) => result.isError);
    this.consecutiveErrors = hadError ? this.consecutiveErrors + 1 : 0;
    if (this.consecutiveErrors >= this.options.maxToolErrors && !this.warned.has('tool-errors')) {
      this.warned.add('tool-errors');
      this.nudges.push(
        `The last ${this.consecutiveErrors} tool calls failed. Do not retry the same thing. ` +
          `Take a snapshot to see the real state of the page, then either use a different element ` +
          `or call finish_scenario with outcome "blocked" and the exact error you saw.`,
      );
    }
    if (this.consecutiveErrors >= this.options.maxToolErrors + 3) {
      this.abortReason = 'too-many-tool-errors';
    }

    // 4. Budgets.
    if (this.stepsSeen >= this.options.maxSteps) {
      this.abortReason = 'step-budget-exhausted';
    } else if (
      this.stepsSeen >= Math.ceil(this.options.maxSteps * (this.options.budgetWarningAt ?? 0.75)) &&
      !this.warned.has('budget')
    ) {
      this.warned.add('budget');
      this.nudges.push(
        `Step budget: ${this.stepsSeen} of ${this.options.maxSteps} steps used. ` +
          `Prioritise the remaining acceptance criteria and call finish_scenario as soon as you have enough evidence.`,
      );
    }

    if (Date.now() > this.options.deadline) {
      this.abortReason = 'time-budget-exhausted';
    }
  }

  /** Pending corrective notices, consumed by the next prepareStep. */
  consumeNudge(): string | undefined {
    if (this.nudges.length === 0) return undefined;
    const pending = this.nudges.splice(0, this.nudges.length);
    return pending.join('\n\n');
  }

  snapshot(): {
    stepsSeen: number;
    repeatSignatures: number;
    sameStateStreak: number;
    consecutiveErrors: number;
    abortReason: AbortReason;
  } {
    return {
      stepsSeen: this.stepsSeen,
      repeatSignatures: this.repeatCounts.size,
      sameStateStreak: this.sameStateStreak,
      consecutiveErrors: this.consecutiveErrors,
      abortReason: this.abortReason,
    };
  }
}

/** Deterministic JSON with sorted keys, so argument order never fakes novelty. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export function fingerprintOf(text: string): string {
  return createHash('sha1').update(text).digest('hex').slice(0, 12);
}
