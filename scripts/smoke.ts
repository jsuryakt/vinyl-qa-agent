import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { McpBrowser } from '../src/browser/mcp-driver.js';
import { buildBrowserTools } from '../src/browser/tools.js';
import { ensureDir } from '../src/util/fs.js';
import { c, log } from '../src/util/log.js';

/**
 * Browser-layer smoke test — no LLM required.
 *
 * Proves the parts that a unit test cannot: that the Playwright MCP server
 * starts under our wrapper, that ARIA snapshots and refs work, that the
 * auto-observation wrapper returns page state, and that the scope guard refuses
 * to leave the app. Run with `npm run smoke`.
 */

const PORT = 4399;
const APP = `http://localhost:${PORT}`;

function tool(tools: Record<string, any>, name: string): any {
  const value = tools[name];
  if (!value) throw new Error(`Missing tool ${name}`);
  return value;
}

async function call(tools: Record<string, any>, name: string, args: Record<string, unknown>): Promise<string> {
  return tool(tools, name).execute(args, { toolCallId: `smoke-${name}`, messages: [] });
}

function findRef(snapshot: string, label: string | RegExp): string | undefined {
  const lines = snapshot.split('\n');
  const pattern = typeof label === 'string' ? new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : label;
  for (const line of lines) {
    if (!pattern.test(line)) continue;
    const ref = line.match(/\[ref=([a-zA-Z0-9]+)\]/)?.[1];
    if (ref) return ref;
  }
  return undefined;
}

async function main(): Promise<void> {
  await ensureDir(path.join(process.cwd(), 'evidence', 'smoke'));

  log.phase('Starting Vinyl Vault');
  const server = spawn(process.execPath, ['apps/vinyl-vault/server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await waitForHealth(server);

  const browser = await McpBrowser.launch({
    cwd: process.cwd(),
    headless: true,
    viewport: '1280x800',
    outputDir: path.join(process.cwd(), 'evidence', 'smoke'),
    actionTimeoutMs: 8000,
    navigationTimeoutMs: 30000,
  });

  try {
    const { tools, available, missing } = await buildBrowserTools({
      browser,
      baseUrl: APP,
      scope: ['/', '/product/', '/cart', '/checkout', '/confirmation'],
      maxSnapshotChars: 7000,
      allowlist: ['browser_navigate', 'browser_snapshot', 'browser_click', 'browser_take_screenshot'],
    });

    log.info(`MCP tools: ${available.join(', ')}${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`);
    assert(available.length >= 4, 'expected the core MCP tools to be available');

    // 1. Navigate — the wrapper must append an auto-captured snapshot.
    const home = await call(tools, 'browser_navigate', { url: APP });
    assert(/Vinyl Vault/i.test(home), 'home page should contain the store name');
    assert(/Page state after this action/.test(home), 'navigate should auto-capture a snapshot');
    log.success('navigate + auto-snapshot');

    // 2. Scope guard must refuse a foreign origin.
    const blocked = await call(tools, 'browser_navigate', { url: 'https://example.com/' });
    assert(/BLOCKED_BY_SCOPE/.test(blocked), 'external navigation must be blocked');
    log.success('scope guard blocks external origins');

    // 3. Open a product by finding its link in the accessibility tree.
    const snapshot = await call(tools, 'browser_snapshot', {});
    const productRef = findRef(snapshot, 'Kind of Blue');
    assert(productRef, 'expected a product link in the catalog snapshot');
    const productPage = await call(tools, 'browser_click', {
      target: productRef,
      element: 'Kind of Blue product link',
    });
    assert(/Kind of Blue/i.test(productPage), 'product page should name the record');
    assert(/\$\d/.test(productPage), 'product page should show a price');
    log.success('opened a product via a semantic ref');

    // 4. Add to cart.
    const addRef = findRef(productPage, /Add to cart/i);
    assert(addRef, 'expected an add-to-cart control');
    const afterAdd = await call(tools, 'browser_click', {
      target: addRef,
      element: 'Add to cart button',
    });
    assert(/Added 1 × Kind of Blue/i.test(afterAdd), 'confirmation should name the record and quantity');
    log.success('added to cart and saw a confirmation');

    // 5. Cart page shows the record.
    const cart = await call(tools, 'browser_navigate', { url: `${APP}/cart` });
    assert(/Kind of Blue/i.test(cart), 'cart should list the added record');
    assert(/Subtotal/i.test(cart), 'cart should show a subtotal');
    log.success('cart lists the record');

    // 6. Screenshot for the evidence folder.
    await call(tools, 'browser_take_screenshot', {
      filename: path.join('evidence', 'smoke', 'cart.png'),
    });
    log.success('screenshot written to evidence/smoke/cart.png');

    log.raw('');
    log.raw(c.bold(c.green('SMOKE PASS')) + c.gray(' — MCP driver, snapshots, refs, guard and app flow all work'));
  } finally {
    await browser.close();
    server.kill('SIGTERM');
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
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
