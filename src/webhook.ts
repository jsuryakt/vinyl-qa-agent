import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { loadConfig, withDemoMode } from './config.js';
import { fetchGithubIssue } from './github/issue-source.js';
import { postIssueComment } from './github/comment.js';
import { runAgent } from './agent/orchestrator.js';
import type { FinalVerdict, Ticket } from './schemas.js';
import { log } from './util/log.js';

/**
 * GitHub webhook receiver.
 *
 * This is the "bonus" integration: instead of a human running the CLI, a label
 * change (or a Projects v2 status change) on a real issue queues a QA run.
 *
 * Design constraints:
 *  - verify the HMAC signature before reading anything from the body;
 *  - acknowledge fast (GitHub times out at 10s) and run the agent off-request;
 *  - serialise runs, because each one launches a browser;
 *  - dedupe deliveries, because GitHub retries.
 */

const PORT = Number(process.env.WEBHOOK_PORT ?? 8787);
const SECRET = process.env.GITHUB_WEBHOOK_SECRET;
const LABEL = process.env.WEBHOOK_LABEL ?? 'ready-for-qa';
const MAX_BODY = 5 * 1024 * 1024;

interface IssueJob {
  repo: string;
  issueNumber: number;
  reason: string;
}

const seenDeliveries = new Set<string>();
const queue: IssueJob[] = [];
let running = false;
let completed = 0;
const results: Array<{ repo: string; issue: number; status: FinalVerdict['status']; at: string }> = [];

const server = createServer((req, res) => {
  void handleRequest(req, res).catch((error) => {
    log.error(`webhook error: ${(error as Error).message}`);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: (error as Error).message }));
  });
});

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === 'GET' && req.url === '/healthz') {
    return json(res, 200, {
      ok: true,
      queued: queue.length,
      running,
      completed,
      results: results.slice(-10),
    });
  }

  if (req.method !== 'POST' || req.url !== '/webhook') {
    return json(res, 404, { error: 'not found' });
  }

  const body = await readBody(req);
  const signature = req.headers['x-hub-signature-256'];
  const delivery = String(req.headers['x-github-delivery'] ?? '');

  if (SECRET) {
    if (typeof signature !== 'string' || !verifySignature(body, signature, SECRET)) {
      log.warn('rejected webhook: bad signature');
      return json(res, 401, { error: 'invalid signature' });
    }
  } else {
    log.warn('GITHUB_WEBHOOK_SECRET is not set — accepting unsigned webhooks (local demo only)');
  }

  if (delivery) {
    if (seenDeliveries.has(delivery)) {
      return json(res, 200, { ok: true, duplicate: true });
    }
    seenDeliveries.add(delivery);
    if (seenDeliveries.size > 500) seenDeliveries.clear();
  }

  const event = String(req.headers['x-github-event'] ?? '');
  let payload: any;
  try {
    payload = JSON.parse(body);
  } catch {
    return json(res, 400, { error: 'invalid JSON' });
  }

  const job = await jobFromEvent(event, payload);
  if (!job) {
    return json(res, 200, { ok: true, ignored: true, event });
  }

  queue.push(job);
  log.info(`queued #${job.issueNumber} in ${job.repo} (${job.reason}); ${queue.length} waiting`);
  void drainQueue();

  return json(res, 202, { ok: true, queued: true, repo: job.repo, issue: job.issueNumber });
}

async function jobFromEvent(event: string, payload: any): Promise<IssueJob | undefined> {
  if (event === 'issues') {
    const action = payload.action;
    if (!['opened', 'reopened', 'labeled', 'edited'].includes(action)) return undefined;

    const labels: string[] = (payload.issue?.labels ?? []).map((label: any) =>
      typeof label === 'string' ? label : label.name,
    );
    if (!labels.includes(LABEL)) return undefined;

    // Only trigger on the label transition, not on every unrelated edit.
    if (action === 'labeled' && payload.label?.name !== LABEL) return undefined;
    if (action === 'edited' && !labels.includes(LABEL)) return undefined;

    const repo = payload.repository?.full_name;
    const number = payload.issue?.number;
    if (!repo || !number) return undefined;
    return { repo, issueNumber: number, reason: `issues.${action} label=${LABEL}` };
  }

  // Projects v2: trigger when the status field is moved to "Ready for QA".
  if (event === 'projects_v2_item') {
    const item = payload.projects_v2_item;
    if (!item || item.content_type !== 'Issue') return undefined;
    if (!['edited', 'created'].includes(payload.action)) return undefined;

    const changes = payload.changes ?? {};
    const fieldName: string = changes.field_value?.field_name ?? item.field_values?.status?.name ?? '';
    if (fieldName && !/status/i.test(fieldName)) return undefined;

    const target = process.env.RFQA_PROJECT_STATUS ?? 'Ready for QA';
    const resolved = await resolveProjectItem(item.node_id);
    if (!resolved) return undefined;

    // GraphQL is authoritative for the current status; the webhook payload does
    // not include the new value for every field type.
    const status = await currentProjectStatus(item.node_id);
    if (status && status !== target) return undefined;

    return {
      repo: resolved.repo,
      issueNumber: resolved.issueNumber,
      reason: `projects_v2_item status="${status ?? target}"`,
    };
  }

  return undefined;
}

async function drainQueue(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const job = queue.shift()!;
      await runJob(job);
    }
  } finally {
    running = false;
  }
}

async function runJob(job: IssueJob): Promise<void> {
  log.phase(`Webhook run — ${job.repo}#${job.issueNumber}`);
  try {
    const config = await loadConfig({
      issueNumber: job.issueNumber,
      repo: job.repo,
      comment: true,
      heal: true,
    });

    const ticket = await fetchGithubIssue({
      repo: job.repo,
      number: job.issueNumber,
      token: config.github.token,
    });

    const withTarget = applyTicketTarget(ticket, config);
    const result = await runAgent({ ticket, config: withTarget });

    completed += 1;
    results.push({
      repo: job.repo,
      issue: job.issueNumber,
      status: result.verdict.status,
      at: new Date().toISOString(),
    });
    log.success(`#${job.issueNumber} → ${result.verdict.status} (${result.dir})`);

    if (config.github.token) {
      const summary = [
        `**Autonomous QA: ${result.verdict.status}**`,
        '',
        result.verdict.summary,
        '',
        ...result.verdict.acVerdicts.map(
          (ac) => `- ${ac.acId}: ${ac.status}${ac.evidenceQuote ? ` — \`${ac.evidenceQuote}\`` : ''}`,
        ),
        '',
        `Evidence: \`${result.dir}\``,
      ].join('\n');
      const posted = await postIssueComment({
        repo: job.repo,
        issueNumber: job.issueNumber,
        token: config.github.token,
        body: summary,
        labels: { status: result.verdict.status, pass: 'qa-passed', fail: 'qa-failed' },
      });
      if (!posted.commented) log.warn(`comment failed: ${posted.error}`);
    }
  } catch (error) {
    completed += 1;
    log.error(`#${job.issueNumber} failed to run: ${(error as Error).message}`);
  }
}

/** Ticket frontmatter (fixtures) may override the target; webhooks never do. */
function applyTicketTarget(ticket: Ticket, config: Awaited<ReturnType<typeof loadConfig>>) {
  if (ticket.targetUrl) config.target.baseUrl = ticket.targetUrl;
  if (ticket.demoMode) {
    config.demoMode = ticket.demoMode;
    config.target.baseUrl = withDemoMode(config.target.baseUrl, ticket.demoMode);
  }
  config.target.testData = { ...config.target.testData, ...ticket.testData };
  return config;
}

/* ------------------------------------------------------------- GitHub API */

async function graphql(query: string, variables: Record<string, unknown>): Promise<any> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return undefined;
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'vinyl-qa-agent',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    log.warn(`GraphQL ${response.status}: ${(await response.text()).slice(0, 200)}`);
    return undefined;
  }
  return response.json();
}

async function resolveProjectItem(nodeId: string): Promise<{ repo: string; issueNumber: number } | undefined> {
  const data = await graphql(
    `query($id: ID!) {
      node(id: $id) {
        ... on ProjectV2Item {
          content {
            ... on Issue { number repository { nameWithOwner } }
          }
        }
      }
    }`,
    { id: nodeId },
  );
  const content = data?.data?.node?.content;
  if (!content?.number || !content?.repository?.nameWithOwner) return undefined;
  return { repo: content.repository.nameWithOwner, issueNumber: content.number };
}

async function currentProjectStatus(nodeId: string): Promise<string | undefined> {
  const data = await graphql(
    `query($id: ID!) {
      node(id: $id) {
        ... on ProjectV2Item {
          fieldValues(first: 30) {
            nodes {
              ... on ProjectV2ItemFieldSingleSelectValue {
                name
                field { ... on ProjectV2SingleSelectField { name } }
              }
            }
          }
        }
      }
    }`,
    { id: nodeId },
  );
  const nodes = data?.data?.node?.fieldValues?.nodes ?? [];
  const status = nodes.find((node: any) => /status/i.test(node?.field?.name ?? ''));
  return status?.name;
}

/* ---------------------------------------------------------------- helpers */

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function verifySignature(body: string, header: string, secret: string): boolean {
  const expected = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}

function json(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

server.listen(PORT, () => {
  log.raw('');
  log.success(`GitHub webhook listening on http://localhost:${PORT}/webhook`);
  log.dim(`   health:   http://localhost:${PORT}/healthz`);
  log.dim(`   trigger:  issue label "${LABEL}" or Projects v2 status "${process.env.RFQA_PROJECT_STATUS ?? 'Ready for QA'}"`);
  log.dim(`   secret:   ${SECRET ? 'HMAC verification enabled' : 'NOT SET (demo mode)'}`);
  log.dim(`   target:   ${process.env.TARGET_URL ?? 'http://localhost:4321 (from qa.config.json)'}`);
  log.raw('');
});

process.on('SIGINT', () => {
  log.info('shutting down');
  server.close(() => process.exit(0));
});
