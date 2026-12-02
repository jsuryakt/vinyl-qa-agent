import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GuardState, fingerprintOf, stableStringify } from '../src/agent/guards.js';

function step(stepNumber: number, tool = 'browser_click', args: unknown = { target: 'e1' }) {
  return {
    stepNumber,
    toolCalls: [{ name: tool, args }],
    toolResults: [{ name: tool, text: 'ok', isError: false }],
  };
}

test('stableStringify ignores key order', () => {
  assert.equal(stableStringify({ b: 1, a: 2 }), stableStringify({ a: 2, b: 1 }));
  assert.notEqual(stableStringify({ a: 1 }), stableStringify({ a: 2 }));
});

test('fingerprintOf is stable and content-sensitive', () => {
  assert.equal(fingerprintOf('hello world'), fingerprintOf('hello world'));
  assert.notEqual(fingerprintOf('hello world'), fingerprintOf('hello worlds'));
});

test('repeated identical actions produce a nudge and eventually abort', () => {
  const guard = new GuardState({
    maxSteps: 50,
    maxRepeats: 3,
    maxToolErrors: 3,
    maxSameState: 99,
    deadline: Date.now() + 60_000,
  });

  guard.observe(step(0));
  guard.observe(step(1));
  assert.equal(guard.consumeNudge(), undefined);

  guard.observe(step(2));
  const nudge = guard.consumeNudge();
  assert.match(nudge ?? '', /identical arguments 3 times/);

  guard.observe(step(3));
  guard.observe(step(4));
  guard.observe(step(5));
  assert.equal(guard.abortReason, 'repeated-action-loop');
});

test('different arguments are not treated as repetition', () => {
  const guard = new GuardState({
    maxSteps: 50,
    maxRepeats: 2,
    maxToolErrors: 3,
    maxSameState: 99,
    deadline: Date.now() + 60_000,
  });

  guard.observe(step(0, 'browser_click', { target: 'e1' }));
  guard.observe(step(1, 'browser_click', { target: 'e2' }));
  guard.observe(step(2, 'browser_click', { target: 'e3' }));
  assert.equal(guard.consumeNudge(), undefined);
});

test('the same action can repeat while the browser shows progress', () => {
  const guard = new GuardState({
    maxSteps: 50, maxRepeats: 3, maxToolErrors: 3, maxSameState: 4, deadline: Date.now() + 60_000,
  });
  for (const [index, quantity] of [1, 2, 3, 4, 5, 4, 3, 2, 1].entries()) {
    guard.observe({ ...step(index), pageState: `Quantity: ${quantity}` });
  }
  assert.equal(guard.consumeNudge(), undefined);
  assert.equal(guard.abortReason, null);
});

test('unchanged page state triggers a stagnation nudge', () => {
  const guard = new GuardState({
    maxSteps: 50,
    maxRepeats: 99,
    maxToolErrors: 99,
    maxSameState: 2,
    deadline: Date.now() + 60_000,
  });

  const state = { ...step(0), pageState: 'same tree' };
  guard.observe(state);
  guard.observe({ ...step(1), pageState: 'same tree' });
  guard.observe({ ...step(2), pageState: 'same tree' });

  assert.match(guard.consumeNudge() ?? '', /has not changed/);
});

test('consecutive tool errors trigger a nudge', () => {
  const guard = new GuardState({
    maxSteps: 50,
    maxRepeats: 99,
    maxToolErrors: 2,
    maxSameState: 99,
    deadline: Date.now() + 60_000,
  });

  const failing = {
    stepNumber: 0,
    toolCalls: [{ name: 'browser_click', args: { target: 'e9' } }],
    toolResults: [{ name: 'browser_click', text: 'no such element', isError: true }],
  };
  guard.observe(failing);
  guard.observe({ ...failing, stepNumber: 1 });
  assert.match(guard.consumeNudge() ?? '', /tool calls failed/);
});

test('step budget aborts the loop', () => {
  const guard = new GuardState({
    maxSteps: 2,
    maxRepeats: 99,
    maxToolErrors: 99,
    maxSameState: 99,
    deadline: Date.now() + 60_000,
  });

  guard.observe(step(0));
  guard.observe(step(1));
  assert.equal(guard.abortReason, 'step-budget-exhausted');
});

test('expired deadline aborts the loop', () => {
  const guard = new GuardState({
    maxSteps: 50,
    maxRepeats: 99,
    maxToolErrors: 99,
    maxSameState: 99,
    deadline: Date.now() - 1,
  });

  guard.observe(step(0));
  assert.equal(guard.abortReason, 'time-budget-exhausted');
});
