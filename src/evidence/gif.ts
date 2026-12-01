import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Turns the ordered screenshot sequence into an animated GIF — the "video
 * proof" deliverable without needing a screen recorder or a second browser
 * context. Uses ffmpeg's palettegen/paletteuse for readable colours.
 */
export async function buildRunGif(
  screenshotPaths: string[],
  outputFile: string,
  options: { width?: number; frameRate?: number } = {},
): Promise<{ ok: boolean; reason?: string; bytes?: number }> {
  if (screenshotPaths.length < 2) {
    return { ok: false, reason: 'need at least two screenshots to build a GIF' };
  }

  const width = options.width ?? 960;
  const frameRate = options.frameRate ?? 1.4;

  const args = [
    '-y',
    '-loglevel',
    'error',
    '-framerate',
    String(frameRate),
    '-pattern_type',
    'glob',
    '-i',
    path.join(path.dirname(screenshotPaths[0]), '*.png'),
    '-filter_complex',
    `[0:v]scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer`,
    '-loop',
    '0',
    outputFile,
  ];

  try {
    await execFileAsync('ffmpeg', args, { maxBuffer: 8 * 1024 * 1024 });
    const { size } = await import('node:fs/promises').then((fs) => fs.stat(outputFile));
    return { ok: true, bytes: size };
  } catch (error) {
    const message = (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? 'ffmpeg is not installed; skipping the run GIF (screenshots are still available)'
      : (error as Error).message.split('\n')[0];
    return { ok: false, reason: message };
  }
}
