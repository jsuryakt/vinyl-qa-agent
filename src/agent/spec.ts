import type { ResolvedConfig } from '../config.js';
import type { LlmClient } from '../llm/client.js';
import { createModel } from '../llm/provider.js';
import { buildSpecPrompt, validateSpecProvenance } from '../prompts/spec.js';
import { testSpecSchema, type TestSpec, type Ticket } from '../schemas.js';
import { log } from '../util/log.js';
import type { RunRecorder } from '../evidence/recorder.js';

export interface SpecResult {
  spec: TestSpec;
  attempts: number;
}

/**
 * Ticket → TestSpec, with a provenance gate.
 *
 * The model gets up to three tries. Each rejection feeds the specific problem
 * back ("AC-2 cites a quote that is not in the issue"), which is far more
 * effective than a generic "try again".
 */
export async function buildTestSpec(args: {
  ticket: Ticket;
  config: ResolvedConfig;
  llm: LlmClient;
  recorder: RunRecorder;
}): Promise<SpecResult> {
  const { ticket, config, llm, recorder } = args;
  const base = buildSpecPrompt(ticket);
  let feedback = '';
  let lastProblems: string[] = [];

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    log.info(`Extracting acceptance criteria from issue #${ticket.id} (attempt ${attempt})`);

    const spec = await llm.object({
      model: createModel(config, 'planner'),
      schema: testSpecSchema,
      schemaName: 'TestSpec',
      instructions: base.instructions,
      prompt: feedback ? `${base.prompt}\n\n${feedback}` : base.prompt,
      temperature: 0,
      maxOutputTokens: 2500,
    });

    const problems = validateSpecProvenance(ticket.body, spec.acceptanceCriteria);
    if (problems.length === 0) {
      const merged: TestSpec = {
        ...spec,
        // Fixture/frontmatter values are authoritative; the model may only add
        // values it found in the issue text.
        testData: { ...spec.testData, ...ticket.testData },
      };
      await recorder.event('spec', { attempt, spec: merged });
      log.success(
        `Spec: ${merged.acceptanceCriteria.length} acceptance criteria (${merged.acceptanceCriteria
          .map((ac) => ac.id)
          .join(', ')})`,
      );
      return { spec: merged, attempts: attempt };
    }

    lastProblems = problems;
    await recorder.event('spec_rejected', { attempt, problems, spec });
    log.warn(`Spec rejected: ${problems[0]}`);
    feedback = `Your previous answer was rejected by an automated provenance check:
${problems.map((problem) => `- ${problem}`).join('\n')}

Fix these problems. Quote the issue verbatim. Do not invent requirements.`;
  }

  throw new Error(
    `Could not extract a trustworthy specification after 3 attempts. Last problems:\n` +
      lastProblems.map((problem) => `- ${problem}`).join('\n'),
  );
}
