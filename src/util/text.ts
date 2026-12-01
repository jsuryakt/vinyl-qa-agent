/** Text helpers shared by the agent, the linter and the reporter. */

/** Collapse all whitespace runs to single spaces and trim. */
export function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

/**
 * Normalization used when matching an evidence quote against a tool output.
 * Deliberately conservative: we only fold case, unify quotes/dashes and
 * collapse whitespace, so a "match" still means the text really was on screen.
 */
export function normalizeForMatch(input: string): string {
  return normalizeWhitespace(
    input
      .replace(/[\u2018\u2019\u201B]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/\u00a0/g, ' ')
      .replace(/\u2026/g, '...'),
  ).toLowerCase();
}

export function truncate(input: string, maxChars: number, note = '\n… [truncated]'): string {
  if (input.length <= maxChars) return input;
  return input.slice(0, Math.max(0, maxChars - note.length)) + note;
}

/** Keep the head and the tail; useful for long tool outputs. */
export function clipMiddle(input: string, maxChars: number): string {
  if (input.length <= maxChars) return input;
  const head = Math.floor(maxChars * 0.6);
  const tail = Math.floor(maxChars * 0.3);
  return `${input.slice(0, head)}\n… [${input.length - head - tail} chars elided] …\n${input.slice(-tail)}`;
}

export function oneLine(input: string, maxChars = 240): string {
  return truncate(normalizeWhitespace(input), maxChars, '…');
}

export function slugify(input: string): string {
  return normalizeWhitespace(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'untitled';
}

export function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Markdown-safe inline code span (handles backticks in the payload). */
export function codeSpan(input: string): string {
  const text = oneLine(input, 400);
  const fence = text.includes('`') ? '``' : '`';
  return `${fence}${text}${fence}`;
}

/** Escape a string for use inside a Markdown table cell. */
export function tableCell(input: string): string {
  return oneLine(input, 400).replace(/\|/g, '\\|');
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s - m * 60)}s`;
}

export function formatUsd(amount: number): string {
  return `$${amount.toFixed(4)}`;
}
