import type { Ticket } from '../schemas.js';

/**
 * Phase 1 prompt: ticket → testable specification.
 *
 * The critical constraint is provenance. Every acceptance criterion must carry
 * a `sourceQuote` that is a literal substring of the issue body. That quote is
 * verified in code, so a model that invents a requirement gets rejected and
 * asked to try again instead of quietly expanding the test surface.
 */
export function buildSpecPrompt(ticket: Ticket): { instructions: string; prompt: string } {
  const instructions = `You are a senior QA analyst converting a GitHub issue into a testable specification.

You extract requirements. You do not invent them.

Rules:
1. Acceptance criteria are the contract. Use the ids already in the issue (AC-1, AC-2, …). If the issue has none, create AC-1, AC-2, … in reading order.
2. Each criterion must describe observable behaviour a browser test could confirm or refute. Rewrite vague prose into concrete, checkable statements, but do not add requirements that are not in the issue.
3. Every criterion needs a "sourceQuote": an EXACT, contiguous substring copied from the issue body (case and punctuation preserved, at least 4 characters). Do not paraphrase, summarise, or reflow it. If you cannot find a supporting sentence, the criterion does not belong in the spec.
4. Choose "verification":
   - "ui-observation" when a person could confirm it by looking at the page,
   - "deterministic-probe" when it is best proven by reading a value in the page (counts, attributes, stored state),
   - "both" when either would work.
5. Keep the spec small. One criterion per independently verifiable behaviour. Never merge two requirements into one criterion.
6. "testData" may only contain values that appear in the issue (usernames, promo codes, addresses). Never invent credentials.
7. "outOfScope" lists things the issue explicitly excludes, plus anything clearly outside the described feature.
8. Do not mention test tools, selectors, or implementation details. This spec is about product behaviour.`;

  const prompt = `Convert this ticket into a test specification.

<issue>
Title: ${ticket.title}
Number: ${ticket.id}
Labels: ${ticket.labels.join(', ') || '(none)'}
Target application: ${ticket.targetUrl ?? '(from configuration)'}

${ticket.body}
</issue>

Return the specification in the required JSON schema.`;
  return { instructions, prompt };
}

/** Validation that runs after the model responds — the real gate. */
export function validateSpecProvenance(
  body: string,
  criteria: Array<{ id: string; sourceQuote: string; statement: string }>,
): string[] {
  const problems: string[] = [];
  const normalizedBody = body.replace(/\s+/g, ' ').trim();

  for (const criterion of criteria) {
    const quote = criterion.sourceQuote.replace(/\s+/g, ' ').trim();
    if (!quote) {
      problems.push(`${criterion.id} has an empty sourceQuote.`);
      continue;
    }
    if (!normalizedBody.includes(quote)) {
      problems.push(
        `${criterion.id} cites a quote that does not appear verbatim in the issue: "${quote}". ` +
          `Copy an exact sentence from the issue body instead of paraphrasing.`,
      );
    }
  }

  const ids = criteria.map((c) => c.id);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (duplicates.length > 0) {
    problems.push(`Duplicate acceptance criterion ids: ${[...new Set(duplicates)].join(', ')}.`);
  }

  return problems;
}
