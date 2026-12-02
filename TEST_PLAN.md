# Test plan

## Architecture

```text
RFQA issue → numbered acceptance criteria → LLM plan → Playwright MCP
     → browser observations → independent LLM judge → checked verdict
```

1. **Issue and trigger.** Applying `ready-for-qa` starts the GitHub Actions workflow. It selects the target from issue labels and passes the issue number to the CLI. The CLI fetches the issue and checks its current label. The local demo simulates the label transition in memory. The run log records the issue, target, and trigger.
2. **Plan.** TypeScript reads the numbered criteria under the issue’s Acceptance criteria heading. The planner proposes the shortest journeys that cover those IDs. Code rejects missing or unknown IDs, selectors, and snapshot references in planned actions. The model can revise a rejected plan up to twice.
3. **Execute.** Each scenario gets a fresh browser. It opens the configured URL, including any seed query, and uses the page’s accessible roles, names, and current Playwright MCP refs to choose what to do. Mutating actions capture an accessibility snapshot and a screenshot. The executor finishes with a summary or a blocker.
4. **Verify.** A separate model call reads the criteria and browser observations with numbered lines. It proposes a result per criterion, with one or more citations. TypeScript resolves each line from a successful browser observation at that step in a completed scenario covering the criterion. The report quotes the resolved browser text. Independent judgment assesses whether the cited observations establish the behavior.

## Loop limits and recovery

The executor prompt asks for the exact target URL first, one tool per turn, fresh refs after changes, and a different approach after a failed action. The runtime supplies a corrective notice when the model is close to a budget or repeats an ineffective action.

| Signal | Default behavior |
| --- | --- |
| Steps | 36 per scenario with a notice at 75% |
| Time | Abort model and tool calls after 180 seconds per scenario |
| Repeated actions without UI progress | Warn at 3 repetitions and stop at 6 |
| Unchanged observations | Warn at 4 consecutive repeats and stop at 8 |
| Consecutive tool errors | Warn at 3 and stop at 6 |

Explicit navigation is checked against the configured origin and path scope. The browser exposes semantic interaction tools. Screenshot capture is handled by the runner.

With `--heal`, an unverified scenario can run once more in a fresh browser with the prior blocker and verifier’s reason. Both attempts remain in the log. A confirmed product defect ends the run with FAIL.

## Assertions and reporting

- **PASS** requires the judge to confirm all parts of the criterion. Compound criteria can cite separate title, price, cart, and total observations.
- **FAIL** requires a cited contradiction after an actual attempt, such as an out-of-stock record reaching the cart.
- **UNVERIFIED** covers missing proof, invalid citations, and an interrupted journey. The overall verdict is BLOCKED if any criterion is unverified and no criterion has a confirmed failure.

The log captures tool calls, results, action intents when supplied, and screenshots. The report shows each criterion, its verdict, the cited browser steps, and reproduction steps for a confirmed defect. Resolving line references establishes provenance. Assessing the meaning and sufficiency of the evidence remains the judge’s job.

The checked-in fixtures cover a copy change, a planted regression, cart arithmetic, and checkout on a public demo app. See [scenario mapping](SCENARIOS.md) and [execution evidence](evidence/README.md).
