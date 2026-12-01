import { normalizeForMatch } from '../util/text.js';
import type { Observation } from '../schemas.js';
import type { ScenarioRun } from './executor.js';

/**
 * Deterministic evidence verification.
 *
 * The executor claims "I saw X". The linter asks the only question that
 * matters: does X actually appear in something the browser returned during
 * this run? It never consults the model, so a confident hallucination cannot
 * survive this step.
 */

export interface LintFinding {
  acId: string;
  claimedStatus: 'PASS' | 'FAIL';
  quote: string;
  /** True when the quote was found verbatim (normalised) in the transcript. */
  verified: boolean;
  /** Suspiciously short quotes are technically verified but weak evidence. */
  weak: boolean;
  context?: string;
  reason: string;
}

const MIN_QUOTE_CHARS = 4;
const WEAK_QUOTE_CHARS = 10;

export interface QuoteVerification {
  verified: boolean;
  weak: boolean;
  context?: string;
  reason: string;
}

/** Verify a single quote against the recorded corpus. Used for executor and judge quotes. */
export function verifyQuote(rawQuote: string, corpus: string[]): QuoteVerification {
  const quote = cleanQuote(rawQuote);
  const normalized = normalizeForMatch(quote);

  if (quote.length === 0) {
    return { verified: false, weak: true, reason: 'No evidence quote supplied.' };
  }
  if (normalized.length < MIN_QUOTE_CHARS) {
    return {
      verified: false,
      weak: true,
      reason: `Quote is too short to be meaningful (${normalized.length} chars).`,
    };
  }

  const match = findInCorpus(normalized, corpus);
  if (!match) {
    return {
      verified: false,
      weak: false,
      reason: 'Quote does not appear anywhere in the recorded browser output.',
    };
  }

  return {
    verified: true,
    weak: normalized.length < WEAK_QUOTE_CHARS,
    context: match,
    reason: 'Quote found verbatim in the recorded browser output.',
  };
}

export function lintObservations(observations: Observation[], corpus: string[]): LintFinding[] {
  return observations.map((observation) => {
    const verification = verifyQuote(observation.evidenceQuote, corpus);
    return {
      acId: observation.acId,
      claimedStatus: observation.status,
      quote: cleanQuote(observation.evidenceQuote),
      ...verification,
    };
  });
}

/** Full evidence corpus for a run: snapshots + tool outputs, never agent claims. */
export function corpusFromRuns(runs: ScenarioRun[]): string[] {
  return runs.flatMap((run) => run.evidenceCorpus);
}

function findInCorpus(normalizedQuote: string, corpus: string[]): string | undefined {
  for (const entry of corpus) {
    const normalizedEntry = normalizeForMatch(entry);
    const index = normalizedEntry.indexOf(normalizedQuote);
    if (index === -1) continue;
    const start = Math.max(0, index - 60);
    const end = Math.min(normalizedEntry.length, index + normalizedQuote.length + 60);
    return `…${normalizedEntry.slice(start, end)}…`;
  }
  return undefined;
}

function cleanQuote(input: string): string {
  return input
    .trim()
    .replace(/^[`"'“”‘’]+/, '')
    .replace(/[`"'“”‘’]+$/, '')
    .trim();
}

/** Best finding per AC: a verified one wins over an unverified one. */
export function indexFindings(findings: LintFinding[]): Map<string, LintFinding> {
  const map = new Map<string, LintFinding>();
  for (const finding of findings) {
    const existing = map.get(finding.acId);
    if (!existing) {
      map.set(finding.acId, finding);
      continue;
    }
    if (!existing.verified && finding.verified) map.set(finding.acId, finding);
  }
  return map;
}
