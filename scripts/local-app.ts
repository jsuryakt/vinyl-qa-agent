import { spawn } from 'node:child_process';
import { once } from 'node:events';

export async function startLocalApp(port = 0): Promise<{ url: string; stop: () => Promise<void> }> {
  const child = spawn(process.execPath, ['apps/vinyl-vault/server.mjs'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    const closed = once(child, 'close');
    child.kill('SIGTERM');
    await closed;
  };

  try {
    const signal = AbortSignal.timeout(10_000);
    const [{ port: boundPort }] = await Promise.race([
      once(child, 'message', { signal }) as Promise<[{ port: number }]>,
      once(child, 'exit', { signal }).then(([code]) => {
        throw new Error(`Vinyl Vault exited before startup (code ${code}).`);
      }),
    ]);
    return { url: `http://127.0.0.1:${boundPort}`, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
