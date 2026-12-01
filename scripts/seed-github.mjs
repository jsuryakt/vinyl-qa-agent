#!/usr/bin/env node
/**
 * Seed a real GitHub repository with the local fixture issues.
 *
 *   GITHUB_TOKEN=... GITHUB_REPO=owner/name npm run seed:github
 *   ... npm run seed:github -- --dry-run
 *
 * Uses the REST API directly (no `gh` CLI dependency). Idempotent by title:
 * an issue whose title already exists is updated instead of duplicated.
 */

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const API = 'https://api.github.com';
const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPO;
const dryRun = process.argv.includes('--dry-run');
const fixturesDir = path.resolve('fixtures/issues');

if (!token) {
  console.error('GITHUB_TOKEN is required (repo scope: issues:write).');
  process.exit(1);
}
if (!repo || !/^[^/]+\/[^/]+$/.test(repo)) {
  console.error('GITHUB_REPO is required, e.g. GITHUB_REPO=acme/vinyl-vault');
  process.exit(1);
}

const LABELS = [
  { name: 'ready-for-qa', color: '0e8a16', description: 'Queued for the autonomous QA agent' },
  { name: 'qa-passed', color: '1a7f37', description: 'Last autonomous QA run passed' },
  { name: 'qa-failed', color: 'cf222e', description: 'Last autonomous QA run failed' },
  { name: 'bug', color: 'd73a4a', description: 'Something is not working' },
  { name: 'feature', color: 'a2eeef', description: 'New capability' },
  { name: 'cart', color: 'fbca04', description: 'Cart and checkout' },
  { name: 'inventory', color: 'bfd4f2', description: 'Stock and availability' },
  { name: 'smoke', color: '5319e7', description: 'Smoke test' },
  { name: 'external', color: 'ededed', description: 'Third-party target' },
];

async function api(method, endpoint, body) {
  const response = await fetch(`${API}${endpoint}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'vinyl-qa-agent-seed',
      'x-github-api-version': '2022-11-28',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  if (!response.ok) {
    throw new Error(`${method} ${endpoint} → ${response.status}: ${text.slice(0, 400)}`);
  }
  return json;
}

function parseFrontmatter(raw) {
  if (!raw.startsWith('---')) return { data: {}, body: raw.trim() };
  const lines = raw.split(/\r?\n/);
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end === -1) return { data: {}, body: raw.trim() };

  const data = {};
  let currentKey;
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue;
    if (/^\s+/.test(line) && currentKey) {
      const nested = line.trim().match(/^([\w-]+):\s*(.*)$/);
      if (nested) {
        const container = typeof data[currentKey] === 'object' ? data[currentKey] : {};
        container[nested[1]] = unquote(nested[2]);
        data[currentKey] = container;
      }
      continue;
    }
    const match = line.match(/^([\w-]+):\s*(.*)$/);
    if (!match) continue;
    const [, key, rest] = match;
    currentKey = key;
    if (rest.trim() === '') {
      data[key] = {};
    } else if (rest.trim().startsWith('[')) {
      data[key] = rest
        .trim()
        .slice(1, -1)
        .split(',')
        .map((item) => unquote(item.trim()))
        .filter(Boolean);
    } else {
      data[key] = unquote(rest.trim());
    }
  }
  return { data, body: lines.slice(end + 1).join('\n').trim() };
}

function unquote(value) {
  const trimmed = String(value).trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

async function ensureLabels() {
  const existing = await api('GET', `/repos/${repo}/labels?per_page=100`);
  const names = new Set(existing.map((label) => label.name));
  for (const label of LABELS) {
    if (names.has(label.name)) continue;
    if (dryRun) {
      console.log(`[dry-run] would create label ${label.name}`);
      continue;
    }
    await api('POST', `/repos/${repo}/labels`, label);
    console.log(`created label ${label.name}`);
  }
}

async function main() {
  console.log(`Seeding ${repo}${dryRun ? ' (dry run)' : ''}`);
  await ensureLabels();

  const files = (await readdir(fixturesDir)).filter((file) => file.endsWith('.md')).sort();
  const existing = await api('GET', `/repos/${repo}/issues?state=all&per_page=100`);
  const byTitle = new Map(existing.filter((issue) => !issue.pull_request).map((issue) => [issue.title, issue]));

  for (const file of files) {
    const raw = await readFile(path.join(fixturesDir, file), 'utf8');
    const { data, body } = parseFrontmatter(raw);
    const title = data.title ?? file;
    const labels = Array.isArray(data.labels) ? data.labels : [];
    const number = data.number;

    const issueBody = [
      body,
      '',
      '---',
      '',
      `<!-- seeded by vinyl-qa-agent from ${file} -->`,
      data.target ? `Target: ${data.target}` : '',
      data.demoMode ? `Demo mode: \`${data.demoMode}\`` : '',
      number ? `Fixture issue #${number}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const match = byTitle.get(title);
    if (dryRun) {
      console.log(`[dry-run] would ${match ? `update #${match.number}` : 'create'} "${title}" labels=${labels.join(',')}`);
      continue;
    }

    if (match) {
      await api('PATCH', `/repos/${repo}/issues/${match.number}`, { body: issueBody, labels });
      console.log(`updated #${match.number} ${title}`);
    } else {
      const created = await api('POST', `/repos/${repo}/issues`, { title, body: issueBody, labels });
      console.log(`created #${created.number} ${title}`);
    }
  }

  console.log('\nDone. Trigger a run by adding the "ready-for-qa" label, or:');
  console.log(`  npm run qa -- --issue <number> --repo ${repo}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
