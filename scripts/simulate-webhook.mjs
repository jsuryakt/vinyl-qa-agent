#!/usr/bin/env node
/**
 * Send a correctly signed GitHub webhook to the local receiver.
 *
 *   GITHUB_WEBHOOK_SECRET=dev-secret npm run webhook:simulate -- --issue 103
 *
 * This is the offline equivalent of adding the "ready-for-qa" label in GitHub:
 * same headers, same HMAC signature, same payload shape.
 */

import { createHmac, randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index === -1 ? fallback : args[index + 1];
};

const url = valueOf('--url', process.env.WEBHOOK_URL ?? 'http://localhost:8787/webhook');
const secret = valueOf('--secret', process.env.GITHUB_WEBHOOK_SECRET ?? '');
const repo = valueOf('--repo', process.env.GITHUB_REPO ?? 'acme/vinyl-vault');
const issueNumber = Number(valueOf('--issue', '103'));
const label = valueOf('--label', process.env.WEBHOOK_LABEL ?? 'ready-for-qa');
const action = valueOf('--action', 'labeled');

const payload = {
  action,
  issue: {
    number: issueNumber,
    title: 'Simulated fixture issue',
    state: 'open',
    html_url: `https://github.com/${repo}/issues/${issueNumber}`,
    labels: [{ name: label }],
    body: 'Simulated webhook delivery for local testing.',
  },
  label: { name: label },
  repository: { full_name: repo, html_url: `https://github.com/${repo}` },
  sender: { login: 'local-simulator' },
};

const body = JSON.stringify(payload);
const headers = {
  'content-type': 'application/json',
  'user-agent': 'GitHub-Hookshot/simulated',
  'x-github-event': 'issues',
  'x-github-delivery': randomUUID(),
};

if (secret) {
  headers['x-hub-signature-256'] = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

console.log(`POST ${url}  event=issues action=${action} issue=#${issueNumber} repo=${repo}`);
if (!secret) console.log('(no secret configured — the receiver will warn but accept)');

const response = await fetch(url, { method: 'POST', headers, body });
const text = await response.text();
console.log(`${response.status} ${text}`);

if (!response.ok) process.exit(1);
