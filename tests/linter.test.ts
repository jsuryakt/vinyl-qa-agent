import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexFindings, lintObservations, verifyQuote } from '../src/agent/linter.js';

const corpus = [
  'Your cart\n2 × Kind of Blue — $55.98\nSubtotal $55.98',
  'Free shipping unlocked — you saved $6.99',
  'Out of stock',
];

test('verifies an exact quote, ignoring case and whitespace', () => {
  const result = verifyQuote('free   shipping UNLOCKED', corpus);
  assert.equal(result.verified, true);
  assert.equal(result.weak, false);
});

test('verifies quotes that cross normalisation boundaries', () => {
  const result = verifyQuote('Subtotal $55.98', corpus);
  assert.equal(result.verified, true);
});

test('rejects a hallucinated quote', () => {
  const result = verifyQuote('Your order has been placed successfully', corpus);
  assert.equal(result.verified, false);
  assert.match(result.reason, /does not appear/);
});

test('rejects empty and very short quotes', () => {
  assert.equal(verifyQuote('', corpus).verified, false);
  assert.equal(verifyQuote('ok', corpus).verified, false);
});

test('flags short-but-real quotes as weak', () => {
  const result = verifyQuote('Out of stock', corpus);
  assert.equal(result.verified, true);
  assert.equal(result.weak, false);

  const short = verifyQuote('cart', corpus);
  assert.equal(short.verified, true);
  assert.equal(short.weak, true);
});

test('lintObservations annotates each claim with a verification result', () => {
  const findings = lintObservations(
    [
      { acId: 'AC-1', status: 'PASS', evidenceQuote: 'Your cart', note: '' },
      { acId: 'AC-2', status: 'PASS', evidenceQuote: 'invented text', note: '' },
    ],
    corpus,
  );

  assert.equal(findings.length, 2);
  assert.equal(findings[0]?.verified, true);
  assert.equal(findings[1]?.verified, false);
});

test('indexFindings prefers a verified finding over an unverified one', () => {
  const map = indexFindings([
    { acId: 'AC-1', claimedStatus: 'PASS', quote: 'x', verified: false, weak: false, reason: '' },
    { acId: 'AC-1', claimedStatus: 'PASS', quote: 'Your cart', verified: true, weak: false, reason: '' },
  ]);

  assert.equal(map.get('AC-1')?.verified, true);
});
