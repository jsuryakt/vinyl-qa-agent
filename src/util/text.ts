/** Text helpers shared by the agent and reporter. */

/** Collapse all whitespace runs to single spaces and trim. */
export function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

export function truncate(input: string, maxChars: number, note = '\n… [truncated]'): string {
  if (input.length <= maxChars) return input;
  return input.slice(0, Math.max(0, maxChars - note.length)) + note;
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

/** Markdown-safe inline code span (handles backticks in the payload). */
export function codeSpan(input: string): string {
  const text = oneLine(input, 400);
  const fence = text.includes('`') ? '``' : '`';
  return `${fence}${text}${fence}`;
}

/** Escape a string for use inside a Markdown table cell. */
export function tableCell(input: string): string {
  return normalizeWhitespace(input).replace(/\|/g, '\\|');
}
