import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Zero-dependency static server for the Vinyl Vault demo app.
 *
 * - Serves the static app with history-API fallback (so /product/blue-train works).
 * - Injects the active demo mode into the page, so a seeded regression can be
 *   enabled per-request with ?demo=bug-oos (or globally with DEMO_MODE=bug-oos).
 * - Never cached, so the QA agent always sees the current build.
 */
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 4321);
const HOST = process.env.HOST ?? '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const VALID_MODES = new Set(['baseline', 'bug-oos', 'bug-quantity', 'relabel']);

function resolveMode(url) {
  const requested = url.searchParams.get('demo');
  if (requested && VALID_MODES.has(requested)) return requested;
  const configured = process.env.DEMO_MODE;
  if (configured && VALID_MODES.has(configured)) return configured;
  return 'baseline';
}

async function sendFile(res, filePath) {
  const body = await readFile(filePath);
  res.writeHead(200, {
    'content-type': MIME[path.extname(filePath)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, demoMode: resolveMode(url) }));
      return;
    }

    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const candidate = path.join(ROOT, relative);
    const insideRoot = candidate === ROOT || candidate.startsWith(ROOT + path.sep);

    if (relative && insideRoot) {
      try {
        const info = await stat(candidate);
        if (info.isFile()) {
          await sendFile(res, candidate);
          return;
        }
      } catch {
        // fall through to the SPA entry point
      }
    }

    const mode = resolveMode(url);
    const html = await readFile(path.join(ROOT, 'index.html'), 'utf8');
    const injected = html.replace(
      '<!--DEMO_MODE-->',
      `<script>window.__DEMO_MODE__ = ${JSON.stringify(mode)};</script>`,
    );
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
    res.end(injected);
  } catch (error) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`Vinyl Vault server error: ${error.message}`);
  }
});

server.listen(PORT, HOST, () => {
  const { port } = server.address();
  process.send?.({ port });
  console.log(`Vinyl Vault running at http://${HOST}:${port}`);
  console.log(`Demo modes: ?demo=baseline|bug-oos|bug-quantity|relabel`);
});
