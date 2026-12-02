# QA agent

[`orchestrator.ts`](orchestrator.ts) is the agent entry point. The CLI and demo supply a loaded `Ticket` and resolved configuration to `runAgent()`. The offline check also passes a scripted `LlmClient` through the same entry point.

## Follow a run through the code

| File | What it does |
| --- | --- |
| [`orchestrator.ts`](orchestrator.ts) | Requires the `ready-for-qa` label, opens the run recorder, converts the ticket into a test spec, and coordinates the phases below. A dry run writes the plan and returns before browser execution. |
| [`planner.ts`](planner.ts) | Requests a structured `TestPlan` with user journeys and expected observations. Checks criterion coverage and rejects steps with selectors or snapshot refs. It can request up to two revisions. |
| [`executor.ts`](executor.ts) | Opens a fresh Playwright MCP session per scenario attempt. Runs the model’s tool loop, records browser steps and screenshots, and closes the session. The model signals its outcome with `finish_scenario`. |
| [`guards.ts`](guards.ts) | Detects repeated actions, unchanged snapshots, tool errors, and budget limits. Supplies corrective messages and stops loops that exhaust their limits. |
| [`judge.ts`](judge.ts) | Sends the numbered criteria and line-numbered browser observations to a separate model call. The model proposes a result and evidence citations for each criterion. |
| [`reconcile.ts`](reconcile.ts) | Resolves each citation against a successful browser observation in a completed scenario that covers the criterion. It quotes the resolved line and derives the overall verdict. |
| [`reporter.ts`](reporter.ts) | Renders the verdict, verified citations, available reproduction steps, token usage, and links to the event log and screenshots. |

The judge evaluates what the observations establish. The reconciler verifies where the cited text came from. Each citation gives a scenario ID, step, and one-based observation line, so you can trace a claim back to the UI.

If the first verdict is BLOCKED and `--heal` is enabled, the orchestrator reruns scenarios covering unresolved criteria once in fresh sessions. It gives each retry the prior outcome, recent failed actions, and the judge’s reason. It judges the updated attempt set and keeps both attempts in the JSONL log.

For a concrete trace, open [fixture #104](../../fixtures/issues/104-add-to-cart.md), then match its criteria to the [recorded report](../../evidence/examples/104-basket-pass/report.md) and [event log](../../evidence/examples/104-basket-pass/run.jsonl). See the [test plan](../../TEST_PLAN.md) for verdict rules and default limits.
