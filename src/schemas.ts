import { z } from 'zod';

/* ------------------------------------------------------------------ *
 * Issue / ticket
 * ------------------------------------------------------------------ */

export const ticketSchema = z.object({
  /** Issue number when known, otherwise a slug from the fixture file. */
  id: z.string(),
  title: z.string(),
  body: z.string(),
  labels: z.array(z.string()).default([]),
  url: z.string().optional(),
  repo: z.string().optional(),
  /** Target app override declared in the ticket (fixtures only). */
  targetUrl: z.string().optional(),
  demoMode: z.string().optional(),
  testData: z.record(z.string(), z.string()).default({}),
});
export type Ticket = z.infer<typeof ticketSchema>;

/* ------------------------------------------------------------------ *
 * Phase 1 — what the agent understood from the ticket
 * ------------------------------------------------------------------ */

export const acceptanceCriterionSchema = z.object({
  id: z.string().regex(/^AC-\d+$/, 'AC ids must look like AC-1, AC-2, …'),
  statement: z.string().min(10),
  /**
   * A verbatim substring of the issue body. Validated in code: if the model
   * paraphrased or invented the requirement, the spec is rejected and repaired.
   */
  sourceQuote: z.string().min(4),
});
export type AcceptanceCriterion = z.infer<typeof acceptanceCriterionSchema>;

export const testSpecSchema = z.object({
  featureTitle: z.string().min(3),
  userStory: z.string().min(10),
  acceptanceCriteria: z.array(acceptanceCriterionSchema).min(1).max(8),
  /** Pages/flows that are explicitly out of scope for this ticket. */
  outOfScope: z.array(z.string()).describe('Pages or flows explicitly out of scope; use an empty array if none'),
  /** Credentials or fixture values the executor may need (values only, no secrets from env). */
  testData: z.record(z.string(), z.string()).optional().describe('Values the executor needs; defaults to empty object if omitted'),
});
export type TestSpec = z.infer<typeof testSpecSchema>;

/* ------------------------------------------------------------------ *
 * Phase 2 — executable plan
 * ------------------------------------------------------------------ */

export const planStepSchema = z.object({
  intent: z.string().min(5).describe('What the tester should try to do, in plain language'),
  expectedObservation: z.string().min(5).describe('What should be visible afterwards if the product behaves correctly'),
});
export type PlanStep = z.infer<typeof planStepSchema>;

export const scenarioSchema = z.object({
  id: z.string().regex(/^S\d+$/, 'Scenario ids must look like S1, S2, …'),
  title: z.string().min(5),
  acIds: z.array(z.string()).min(1),
  rationale: z.string().min(5),
  startPath: z.string().describe('Path to open first, relative to the app under test, e.g. "/" or "/cart"'),
  steps: z.array(planStepSchema).min(2).max(12),
});
export type Scenario = z.infer<typeof scenarioSchema>;

export const testPlanSchema = z.object({
  scenarios: z.array(scenarioSchema).min(1).max(6),
  coverageNotes: z.string().describe('How the scenarios cover the criteria; use an empty string if nothing to add'),
});
export type TestPlan = z.infer<typeof testPlanSchema>;

/* ------------------------------------------------------------------ *
 * Phase 3 — executor output
 * ------------------------------------------------------------------ */

export const observationSchema = z.object({
  acId: z.string(),
  status: z.enum(['PASS', 'FAIL']),
  /**
   * Verbatim text the agent saw on screen that proves the observation.
   * Required for PASS; use an empty string when there is no quote (for example
   * a FAIL where the absence of a value is the point).
   */
  evidenceQuote: z.string(),
  note: z.string().describe('One sentence of context; use an empty string if there is nothing to add'),
});
export type Observation = z.infer<typeof observationSchema>;

export const finishPayloadSchema = z.object({
  outcome: z.enum(['completed', 'blocked']),
  summary: z.string().min(5),
  observations: z.array(observationSchema).describe('One entry per criterion exercised; use an empty array if none'),
  /** Populated when outcome is 'blocked' (environment issue, missing element, ambiguity). */
  blockers: z.array(z.string()).describe('Why the scenario is blocked; use an empty array when completed'),
});
export type FinishPayload = z.infer<typeof finishPayloadSchema>;

/* ------------------------------------------------------------------ *
 * Phase 4 — independent judge
 * ------------------------------------------------------------------ */

export const judgeAcResultSchema = z.object({
  acId: z.string(),
  status: z.enum(['PASS', 'FAIL', 'UNVERIFIED']),
  /** Verbatim quote from the supplied evidence that justifies the status. */
  evidenceQuote: z.string().describe('Verbatim quote from the evidence; use an empty string if no quote applies'),
  reasoning: z.string().min(5),
});
export type JudgeAcResult = z.infer<typeof judgeAcResultSchema>;

export const failureCategorySchema = z.enum([
  'PRODUCT_BUG',
  'FLAKY',
  'ENV_ERROR',
  'AGENT_STUCK',
  'AMBIGUOUS_AC',
  'NONE',
]);
export type FailureCategory = z.infer<typeof failureCategorySchema>;

export const judgeOutputSchema = z.object({
  acResults: z.array(judgeAcResultSchema).min(1),
  failureCategory: failureCategorySchema.describe('PRODUCT_BUG, FLAKY, ENV_ERROR, AGENT_STUCK, AMBIGUOUS_AC or NONE'),
  suspectedArea: z.string().describe('Short description of the failing area; use an empty string if none'),
  reproSteps: z.array(z.string()).describe('Steps a human can follow to reproduce; use an empty array if none'),
  summary: z.string().min(5),
});
export type JudgeOutput = z.infer<typeof judgeOutputSchema>;

/* ------------------------------------------------------------------ *
 * Final, code-computed verdict
 * ------------------------------------------------------------------ */

export type AcStatus = 'PASS' | 'FAIL' | 'UNVERIFIED' | 'NOT_TESTED';
export type RunStatus = 'PASS' | 'FAIL' | 'BLOCKED';

export interface AcVerdict {
  acId: string;
  statement: string;
  status: AcStatus;
  judgeStatus?: AcStatus;
  evidenceQuote: string;
  evidenceVerified: boolean;
  evidenceSource?: string;
  reasoning: string;
}

export interface FinalVerdict {
  status: RunStatus;
  acVerdicts: AcVerdict[];
  failureCategory: FailureCategory;
  suspectedArea: string;
  reproSteps: string[];
  summary: string;
  /** Populated when a failed run passed after the self-healing retry. */
  healedScenarios: string[];
}
