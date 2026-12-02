import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  validatePlanCoverage,
  validatePlanQuality,
} from '../src/prompts/planner.js';
import { loadTicket, moveFixtureToReady, parseFrontmatter, ticketToSpec } from '../src/github/issue-source.js';
import { isNavigationAllowed } from '../src/browser/tools.js';
import { applyTicketTarget, loadConfig, withDemoMode } from '../src/config.js';
import { createModel } from '../src/llm/provider.js';

/* ---------------------------------------------------------------- planner */

const goodPlan = {
  scenarios: [
    {
      id: 'S1',
      acIds: ['AC-1', 'AC-2'],
      steps: [
        { intent: 'open a record from the catalog', expectedObservation: 'the product page appears' },
        { intent: 'activate the add-to-cart control', expectedObservation: 'a confirmation appears' },
      ],
    },
  ],
};

test('plan coverage passes when every AC is referenced', () => {
  assert.deepEqual(validatePlanCoverage(goodPlan, ['AC-1', 'AC-2'], 4), []);
});

test('plan coverage rejects missing and unknown ACs', () => {
  const problems = validatePlanCoverage(
    { scenarios: [{ id: 'S1', acIds: ['AC-1', 'AC-9'] }] },
    ['AC-1', 'AC-2'],
    4,
  );
  assert.ok(problems.some((problem) => problem.includes('AC-2')));
  assert.ok(problems.some((problem) => problem.includes('AC-9')));
});

test('plan coverage enforces the scenario cap', () => {
  const problems = validatePlanCoverage(
    { scenarios: [{ id: 'S1', acIds: ['AC-1'] }, { id: 'S2', acIds: ['AC-2'] }] },
    ['AC-1', 'AC-2'],
    1,
  );
  assert.ok(problems.some((problem) => problem.includes('limit is 1')));
});

test('plan quality rejects selectors, refs and getBy calls', () => {
  const problems = validatePlanQuality({
    scenarios: [
      {
        id: 'S1',
        acIds: ['AC-1'],
        steps: [
          { intent: 'click #add-to-cart', expectedObservation: 'item is added to the cart' },
          { intent: 'click the button with ref e12', expectedObservation: 'item is added' },
          { intent: 'use getByRole to find the button', expectedObservation: 'item is added' },
        ],
      },
    ],
  });

  assert.equal(problems.filter((problem) => problem.includes('selector or ref')).length, 3);
});

test('plan quality accepts intention-level steps', () => {
  assert.deepEqual(validatePlanQuality(goodPlan), []);
});

/* ------------------------------------------------------------------- spec */

const mockIssue = {
  id: '7', title: 'Example issue', labels: ['feature'], testData: {},
  body: '## Acceptance Criteria\n- **AC-1** — Show the exact record title.\n- **AC-2** — Show a positive\n  basket total.\n\n## Notes\nKeep the checkout out of scope.',
};

test('criteria retain their wording, order and continuation lines', () => {
  assert.deepEqual(ticketToSpec(mockIssue).acceptanceCriteria, [
    { id: 'AC-1', statement: 'Show the exact record title.' },
    { id: 'AC-2', statement: 'Show a positive basket total.' },
  ]);
});

test('malformed and duplicate criteria fail explicitly', () => {
  for (const [body, error] of [
    ['Reference only', /needs an "Acceptance criteria"/],
    [mockIssue.body.replace('AC-2', 'AC-1'), /Duplicate acceptance criterion AC-1/],
    [mockIssue.body.replace('**AC-2** — ', ''), /Use a numbered criterion/],
  ] as const) {
    assert.throws(() => ticketToSpec({ ...mockIssue, body }), error);
  }
});

test('the fixture transition preserves other labels and never edits remote issue state', () => {
  assert.deepEqual(moveFixtureToReady(mockIssue).labels, ['feature', 'ready-for-qa']);
  assert.deepEqual(mockIssue.labels, ['feature']);
  assert.throws(() => moveFixtureToReady({ ...mockIssue, repo: 'example/repo' }), /on GitHub/);
});

test('GitHub ingestion keeps criteria, labels and fixture test data from an issue', async ({ mock }) => {
  mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, 'https://api.github.com/repos/example/repo/issues/7');
    return Response.json({
      number: 7, title: mockIssue.title,
      body: [
        '---',
        'target: https://fixture.example',
        'demoMode: bug-oos',
        'testData:',
        '  postalCode: "94107"',
        '---',
        '',
        mockIssue.body,
      ].join('\n'),
      labels: [{ name: 'ready-for-qa' }],
    });
  });
  const config = loadConfig({ repo: 'example/repo', issueNumber: 7 }, {});
  const ticket = await loadTicket({ config });
  assert.equal(ticket.repo, 'example/repo');
  assert.deepEqual(ticket.labels, ['ready-for-qa']);
  assert.deepEqual(ticketToSpec(ticket).acceptanceCriteria, ticketToSpec(mockIssue).acceptanceCriteria);
  assert.deepEqual(ticket.testData, { postalCode: '94107' });
  assert.equal(ticket.targetUrl, undefined);
  assert.equal(ticket.demoMode, undefined);
});

test('each phase inherits its provider default or the shared model', () => {
  const google = loadConfig({ provider: 'google' }, {});
  assert.deepEqual(Object.values(google.llm.models), Array(3).fill('gemini-2.5-flash'));
  const openai = loadConfig({}, { LLM_MODEL: '', LLM_PLANNER_MODEL: '', LLM_EXECUTOR_MODEL: '', LLM_JUDGE_MODEL: '' });
  assert.deepEqual(Object.values(openai.llm.models), Array(3).fill('gpt-6.2-sol'));
  const shared = loadConfig({ model: 'gpt-4o' }, { LLM_MODEL: 'gpt-4.1' });
  assert.deepEqual(Object.values(shared.llm.models), Array(3).fill('gpt-4o'));
});

test('phase overrides reach the provider with independent model IDs', () => {
  const config = loadConfig({ model: 'gpt-4o', plannerModel: 'gpt-6-luna' }, {
    LLM_MODEL: 'gpt-4.1', LLM_PLANNER_MODEL: 'gpt-4.1-mini', LLM_EXECUTOR_MODEL: 'gpt-6.2-sol',
  });
  const expected = { planner: 'gpt-6-luna', executor: 'gpt-6.2-sol', judge: 'gpt-4o' };
  assert.deepEqual(config.llm.models, expected);
  for (const role of ['planner', 'executor', 'judge'] as const) {
    const model = createModel(config, role, () => {});
    assert.ok(typeof model !== 'string');
    assert.equal(model.modelId, expected[role]);
    assert.equal(model.provider, role === 'judge' ? 'openai.chat' : 'openai.responses');
  }
});

test('run budgets reject non-positive or non-numeric values', () => {
  assert.throws(() => loadConfig({ maxSteps: NaN }, {}), /Step limit/);
  assert.throws(() => loadConfig({ timeoutSeconds: 0 }, {}), /Scenario timeout/);
});

/* ------------------------------------------------------------ frontmatter */

test('frontmatter parses scalars, arrays and nested test data', () => {
  const raw = `---
title: "A ticket"
number: 42
labels: ["ready-for-qa", "cart"]
demoMode: bug-oos
testData:
  promoCode: VINYL10
  username: standard_user
---

Body line one.

Body line two.`;

  const { data, body } = parseFrontmatter(raw);
  assert.equal(data.title, 'A ticket');
  assert.equal(data.number, 42);
  assert.deepEqual(data.labels, ['ready-for-qa', 'cart']);
  assert.equal(data.demoMode, 'bug-oos');
  assert.deepEqual(data.testData, { promoCode: 'VINYL10', username: 'standard_user' });
  assert.equal(body, 'Body line one.\n\nBody line two.');
});

test('files without frontmatter are treated as a plain body', () => {
  const { data, body } = parseFrontmatter('Just a body.');
  assert.deepEqual(data, {});
  assert.equal(body, 'Just a body.');
});

/* -------------------------------------------------------------- navigation */

test('navigation is restricted to the target origin and scope', () => {
  const base = 'http://localhost:4321';
  const scope = ['/', '/product/', '/cart', '/checkout', '/confirmation'];

  assert.equal(isNavigationAllowed('http://localhost:4321/product/abc', base, scope).ok, true);
  assert.equal(isNavigationAllowed('/cart', base, scope).ok, true);
  assert.equal(isNavigationAllowed('http://localhost:4321/admin', base, scope).ok, false);
  assert.equal(isNavigationAllowed('https://evil.example.com/', base, scope).ok, false);
  assert.equal(isNavigationAllowed('not a url at all', base, scope).ok, false);
});

test('an empty scope or wildcard allows any path on the same origin', () => {
  const base = 'http://localhost:4321';
  assert.equal(isNavigationAllowed('http://localhost:4321/anything', base, []).ok, true);
  assert.equal(isNavigationAllowed('http://localhost:4321/anything', base, ['*']).ok, true);
  assert.equal(isNavigationAllowed('http://other:4321/anything', base, ['*']).ok, false);
});

/* ------------------------------------------------------------- demo modes */

test('demo mode is added, replaced and removed without losing other params', () => {
  assert.equal(withDemoMode('http://localhost:4321', 'bug-oos'), 'http://localhost:4321/?demo=bug-oos');
  assert.equal(
    withDemoMode('http://localhost:4321/?demo=bug-oos', 'relabel'),
    'http://localhost:4321/?demo=relabel',
  );
  assert.equal(withDemoMode('http://localhost:4321/?demo=bug-oos', 'baseline'), 'http://localhost:4321/');
  assert.equal(
    withDemoMode('http://localhost:4321/?keep=1&demo=bug-oos', 'baseline'),
    'http://localhost:4321/?keep=1',
  );
  assert.equal(withDemoMode('http://localhost:4321/?keep=1', 'baseline'), 'http://localhost:4321/?keep=1');
});

test('a ticket target on another origin widens the scope; a same-origin target keeps it', () => {
  const config = loadConfig({}, {});

  applyTicketTarget(config, 'https://www.saucedemo.com');
  assert.equal(config.target.baseUrl, 'https://www.saucedemo.com');
  assert.deepEqual(config.target.scope, ['*']);

  const sameOrigin = loadConfig({}, {});
  const localScope = [...sameOrigin.target.scope];
  applyTicketTarget(sameOrigin, 'http://localhost:4321/?demo=relabel');
  assert.equal(sameOrigin.target.baseUrl, 'http://localhost:4321/?demo=relabel');
  assert.deepEqual(sameOrigin.target.scope, localScope);
});
