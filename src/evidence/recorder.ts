import path from 'node:path';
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
  model: string;
  judgeModel: string;
  demoMode?: string;
  gitCommit?: string;
  nodeVersion: string;
  platform: string;
}

/**
 * Owns the evidence directory for one run.
 *
 * Every meaningful event is appended to run.jsonl as it happens (crash-safe),
 * screenshots are registered with captions, and the human-readable transcript
 * is assembled at the end from the recorded steps.
 */
export class RunRecorder {
  private readonly jsonlPath: string;
  private readonly cwd: string;
  private counter = 0;
  readonly screenshots: ScreenshotRecord[] = [];
  private events = 0;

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
    this.events += 1;
    await appendJsonl(this.jsonlPath, { ts: new Date().toISOString(), type, ...payload });
  }

  get eventCount(): number {
    return this.events;
  }

  async writeMeta(meta: RunMeta): Promise<void> {
    await writeText(path.join(this.dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  }

  async writeJson(name: string, value: unknown): Promise<void> {
    await writeText(path.join(this.dir, name), JSON.stringify(value, null, 2) + '\n');
  }

  async writeText(name: string, value: string): Promise<void> {
    await writeText(path.join(this.dir, name), value);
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
    this.screenshots.push(record);
    await this.event('screenshot', {
      file: record.relToRun,
      caption: record.caption,
      step: record.step,
      scenarioId: record.scenarioId,
    });
  }

  /** Absolute paths of all screenshots, in capture order. */
  screenshotPaths(): string[] {
    return this.screenshots.map((shot) => shot.absolute);
  }
}
