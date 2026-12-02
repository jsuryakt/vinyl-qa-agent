import path from 'node:path';
import type { ModelRole } from '../config.js';
import { appendJsonl, ensureDir, pad, writeText } from '../util/fs.js';
import { slugify } from '../util/text.js';

export interface ScreenshotRecord {
  /** Path relative to the run directory, e.g. screenshots/003-cart.png */
  relToRun: string;
  /** Path relative to the process cwd, which is what Playwright MCP wants. */
  relativeToCwd: string;
  absolute: string;
  caption: string;
  step?: number;
  scenarioId?: string;
  at: string;
}

export interface RunMeta {
  runId: string;
  startedAt: string;
  ticketId: string;
  ticketTitle: string;
  targetUrl: string;
  provider: string;
  plannerModel: string;
  model: string;
  judgeModel: string;
  demoMode?: string;
  execution: 'model-driven' | 'scripted';
}

interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  unreportedCalls: number;
}

export interface RunTokenUsage {
  byPhase: Record<ModelRole, TokenUsage>;
  total: TokenUsage;
}

function emptyTokenUsage(): TokenUsage {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, unreportedCalls: 0 };
}

/**
 * Owns the evidence directory for one run.
 *
 * Every meaningful event is appended to run.jsonl as it happens (crash-safe),
 * screenshots are registered with timestamps and step captions.
 */
export class RunRecorder {
  private readonly jsonlPath: string;
  private readonly cwd: string;
  private readonly usageByPhase: RunTokenUsage['byPhase'] = {
    planner: emptyTokenUsage(), executor: emptyTokenUsage(), judge: emptyTokenUsage(),
  };
  private counter = 0;

  private constructor(
    readonly dir: string,
    readonly runId: string,
    cwd: string,
  ) {
    this.jsonlPath = path.join(dir, 'run.jsonl');
    this.cwd = cwd;
  }

  static async create(rootDir: string, runId: string, cwd = process.cwd()): Promise<RunRecorder> {
    const dir = path.resolve(rootDir, runId);
    await ensureDir(path.join(dir, 'screenshots'));
    const recorder = new RunRecorder(dir, runId, cwd);
    await recorder.event('run_start', { runId, dir });
    return recorder;
  }

  async event(type: string, payload: Record<string, unknown>): Promise<void> {
    await appendJsonl(this.jsonlPath, { ts: new Date().toISOString(), type, ...payload });
  }

  async writeText(name: string, value: string): Promise<void> {
    await writeText(path.join(this.dir, name), value);
  }

  readonly recordTokenUsage = (role: ModelRole, inputTokens?: number, outputTokens?: number): void => {
    const usage = this.usageByPhase[role];
    usage.inputTokens += inputTokens ?? 0;
    usage.outputTokens += outputTokens ?? 0;
    usage.totalTokens = usage.inputTokens + usage.outputTokens;
    if (inputTokens === undefined || outputTokens === undefined) usage.unreportedCalls += 1;
  };

  getTokenUsage(): RunTokenUsage {
    const byPhase = {
      planner: { ...this.usageByPhase.planner },
      executor: { ...this.usageByPhase.executor },
      judge: { ...this.usageByPhase.judge },
    };
    const total = emptyTokenUsage();
    for (const usage of Object.values(byPhase)) {
      total.inputTokens += usage.inputTokens;
      total.outputTokens += usage.outputTokens;
      total.totalTokens += usage.totalTokens;
      total.unreportedCalls += usage.unreportedCalls;
    }
    return { byPhase, total };
  }

  /** Reserve the next screenshot filename and its path forms. */
  nextScreenshot(label: string, step?: number, scenarioId?: string): ScreenshotRecord {
    this.counter += 1;
    const filename = `${pad(this.counter)}-${slugify(label)}.png`;
    const relToRun = path.join('screenshots', filename);
    const absolute = path.join(this.dir, relToRun);
    const relativeToCwd = path.relative(this.cwd, absolute);
    return {
      relToRun: relToRun.split(path.sep).join('/'),
      relativeToCwd: relativeToCwd.startsWith('..') ? absolute : relativeToCwd.split(path.sep).join('/'),
      absolute,
      caption: label,
      step,
      scenarioId,
      at: new Date().toISOString(),
    };
  }

  /** Register a screenshot that the browser actually wrote. */
  async addScreenshot(record: ScreenshotRecord): Promise<void> {
    await this.event('screenshot', {
      file: record.relToRun,
      caption: record.caption,
      step: record.step,
      scenarioId: record.scenarioId,
    });
  }

}
