import { mkdir, appendFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function ensureDir(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await ensureDir(path.dirname(file));
  await writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

export async function writeText(file: string, value: string): Promise<void> {
  await ensureDir(path.dirname(file));
  await writeFile(file, value, 'utf8');
}

export async function appendJsonl(file: string, value: unknown): Promise<void> {
  await ensureDir(path.dirname(file));
  await appendFile(file, JSON.stringify(value) + '\n', 'utf8');
}

/** Run-id safe timestamp, e.g. 2026-12-01T18-04-12Z */
export function timestampId(date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/:/g, '-');
}

/** Zero-padded counter for screenshot ordering (ffmpeg glob sorts lexically). */
export function pad(n: number, width = 3): string {
  return String(n).padStart(width, '0');
}
