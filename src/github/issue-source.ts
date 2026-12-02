import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { applyTicketTarget, withDemoMode, type ResolvedConfig } from '../config.js';
import { testSpecSchema, ticketSchema, type TestSpec, type Ticket } from '../schemas.js';

export const RFQA_LABEL = 'ready-for-qa';

/** Simulate applying the GitHub label to a local issue and return its new state. */
export function moveFixtureToReady(ticket: Ticket): Ticket {
  if (ticket.repo) throw new Error('Apply the ready-for-qa label on GitHub before running a remote issue.');
  return { ...ticket, labels: [...new Set([...ticket.labels, RFQA_LABEL])] };
}

export function configureFixture(config: ResolvedConfig, ticket: Ticket, targetOverride?: string): void {
  if (!targetOverride && ticket.targetUrl) applyTicketTarget(config, ticket.targetUrl);
  const mode = config.demoMode ?? ticket.demoMode;
  if (mode) {
    config.demoMode = mode;
    config.target.baseUrl = withDemoMode(config.target.baseUrl, mode);
  }
}

/** Read the numbered criteria verbatim from the issue, including continuation lines. */
export function ticketToSpec(ticket: Ticket): TestSpec {
  const lines = ticket.body.split(/\r?\n/);
  const heading = lines.findIndex((line) => /^#{1,6}\s+acceptance criteria\s*:?[ \t]*$/i.test(line.trim()));
  const criteria: TestSpec['acceptanceCriteria'] = [];
  const ids = new Set<string>();
  if (heading >= 0) {
    for (const line of lines.slice(heading + 1)) {
      if (/^#{1,6}\s+/.test(line.trim())) break;
      if (!line.trim()) continue;
      const match = line.match(/^\s*(?:[-*+]\s+)?(?:\*\*)?(AC-\d+)(?:\*\*)?\s*[:—–-]\s*(.+)$/);
      if (match) {
        const [, id, statement] = match;
        if (ids.has(id)) throw new Error(`Duplicate acceptance criterion ${id} in issue #${ticket.id}.`);
        ids.add(id);
        criteria.push({ id, statement: statement.trim() });
      } else if (/^\s+\S/.test(line) && criteria.length && !/^\s*[-*+]\s/.test(line)) {
        criteria[criteria.length - 1].statement += ` ${line.trim()}`;
      } else {
        throw new Error(`Use a numbered criterion such as "- **AC-1** — …" in issue #${ticket.id}: ${line.trim()}`);
      }
    }
  }
  if (!criteria.length) {
    throw new Error(`Issue #${ticket.id} needs an "Acceptance criteria" heading and numbered AC-1, AC-2, … entries.`);
  }
  return testSpecSchema.parse({
    featureTitle: ticket.title,
    acceptanceCriteria: criteria,
    ticketBody: ticket.body,
    testData: ticket.testData,
  });
}

/**
 * Ticket ingestion.
 *
 * Two sources, one shape:
 *  - local: a markdown file with YAML-ish frontmatter (works offline, used by
 *    the fixtures and by the demo script);
 *  - rest: the GitHub REST API for real issues and their current labels.
 *
 * Keeping this behind one loader means the agent has no idea (and no opinion)
 * about where the requirements came from.
 */

export interface LoadTicketArgs {
  config: ResolvedConfig;
  issuePath?: string;
}

export async function loadTicket(args: LoadTicketArgs): Promise<Ticket> {
  const { config, issuePath } = args;

  if (config.github.issueNumber) {
    if (!config.github.repo) {
      throw new Error(
        'Reading an issue by number requires a repository. Pass --repo owner/name or set GITHUB_REPO.',
      );
    }
    return fetchGithubIssue({
      repo: config.github.repo,
      number: config.github.issueNumber,
      token: config.github.token,
    });
  }

  if (!issuePath) {
    throw new Error(
      'No ticket provided. Pass --issue fixtures/issues/102-cart-quantity.md (offline) ' +
        'or --issue 102 --repo owner/name (GitHub API).',
    );
  }

  return loadLocalIssue(issuePath);
}

export async function loadLocalIssue(filePath: string): Promise<Ticket> {
  const absolute = path.resolve(filePath);
  const raw = await readFile(absolute, 'utf8');
  const { data, body } = parseFrontmatter(raw);

  const id =
    data.number !== undefined
      ? String(data.number)
      : path.basename(absolute).match(/^(\d+)/)?.[1] ?? path.basename(absolute, '.md');

  return ticketSchema.parse({
    id,
    title: typeof data.title === 'string' ? data.title : path.basename(absolute, '.md'),
    body,
    labels: Array.isArray(data.labels) ? data.labels.map(String) : [],
    url: typeof data.url === 'string' ? data.url : undefined,
    targetUrl: typeof data.target === 'string' ? data.target : undefined,
    demoMode: typeof data.demoMode === 'string' ? data.demoMode : undefined,
    testData: isRecord(data.testData) ? stringifyValues(data.testData) : {},
  });
}

export async function fetchGithubIssue(args: {
  repo: string;
  number: number;
  token?: string;
}): Promise<Ticket> {
  const { repo, number, token } = args;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Use owner/name for the GitHub repository.');
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'user-agent': 'vinyl-qa-agent',
    'x-github-api-version': '2022-11-28',
  };
  if (token) headers.authorization = `Bearer ${token}`;

  const response = await fetch(`https://api.github.com/repos/${repo}/issues/${number}`, {
    headers, signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(
      `GitHub API returned ${response.status} for ${repo}#${number}. ` +
        `${response.status === 401 ? 'Check GITHUB_TOKEN.' : response.status === 404 ? 'Check the repo/number and token scope.' : ''} ${text.slice(0, 300)}`,
    );
  }

  const json = (await response.json()) as {
    number: number;
    title: string;
    body?: string;
    html_url?: string;
    labels?: Array<string | { name?: string }>;
  };
  const body = json.body ?? '';
  const { data } = parseFrontmatter(body);

  return ticketSchema.parse({
    id: String(json.number),
    title: json.title,
    body,
    labels: (json.labels ?? []).map((label) => (typeof label === 'string' ? label : label.name ?? '')),
    url: json.html_url,
    repo,
    testData: isRecord(data.testData) ? stringifyValues(data.testData) : {},
  });
}

/* ------------------------------------------------------------- frontmatter */

export function parseFrontmatter(raw: string): {
  data: Record<string, unknown>;
  body: string;
} {
  if (!raw.startsWith('---')) return { data: {}, body: raw.trim() };

  const lines = raw.split(/\r?\n/);
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end === -1) return { data: {}, body: raw.trim() };

  const data: Record<string, unknown> = {};
  let currentKey: string | undefined;

  for (const line of lines.slice(1, end)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const indented = /^\s+/.test(line);
    if (indented && currentKey) {
      const nested = line.trim().match(/^([\w-]+):\s*(.*)$/);
      if (nested) {
        const value = data[currentKey];
        const container = isRecord(value) ? value : {};
        container[nested[1]] = coerceScalar(nested[2]);
        data[currentKey] = container;
      }
      continue;
    }

    const match = line.match(/^([\w-]+):\s*(.*)$/);
    if (!match) continue;
    const [, key, rest] = match;
    currentKey = key;
    data[key] = rest.trim() === '' ? {} : coerceScalar(rest);
  }

  return { data, body: lines.slice(end + 1).join('\n').trim() };
}

function coerceScalar(value: string): unknown {
  const trimmed = value.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed
      .slice(1, -1)
      .split(',')
      .map((item) => stripQuotes(item.trim()))
      .filter((item) => item.length > 0);
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (/^(true|false)$/i.test(trimmed)) return trimmed.toLowerCase() === 'true';
  return stripQuotes(trimmed);
}

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringifyValues(value: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, String(item)]));
}
