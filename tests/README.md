# Unit tests

Run `npm test` from the repository root. The tests use Node’s built-in test runner through `tsx` and exercise the QA logic without Chrome or a hosted model.

| File | Coverage |
| --- | --- |
| [`validators.test.ts`](validators.test.ts) | Issue ingestion and parsing, plan validation, model configuration, limits, and navigation scope. |
| [`orchestrator.test.ts`](orchestrator.test.ts) | The label gate, plan coverage, and dry-run artifacts and token usage. |
| [`guards.test.ts`](guards.test.ts) | Loop notices and limits for repeated actions, tool errors, and scenario budgets. |
| [`reconcile.test.ts`](reconcile.test.ts) | Criterion verdicts and citation resolution against completed browser steps. |
| [`reporter.test.ts`](reporter.test.ts) | Report content, including citations, reproduction steps, and evidence source. |

Run `npm run e2e:offline` for the [browser integration check](../scripts/README.md). The [test plan](../TEST_PLAN.md) describes the cases and the verdict rules.
