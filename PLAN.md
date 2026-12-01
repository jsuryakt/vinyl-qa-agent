# Build plan

This is the plan the implementation follows. It records the problem framing,
the architectural decisions, and the order the system was built in, so the
delivered code can be read against the intent rather than reverse-engineered.

## 1. What the assignment asks for

An autonomous UI testing agent that:

1. ingests a GitHub issue and its acceptance criteria;
2. dynamically generates test steps (no hand-written selectors);
3. launches a real browser through Playwright MCP;
4. executes the scenarios without a human in the loop;
5. decides PASS/FAIL from the acceptance criteria;
6. produces evidence: logs, screenshots/video, and a final report.

Plus a clean repo with `TEST_PLAN.md`, `SCENARIOS.md`, `README.md`, `/evidence`,
and a run that finishes in under five minutes on a laptop.

Bonus: a real GitHub webhook trigger, and a self-healing retry before a failure
is declared.

## 2. Target application

A zero-build "Vinyl Vault" record store lives in `apps/vinyl-vault`. It is
served by a tiny Node static server and rendered client-side.

Why build a target instead of pointing at a public site?

- The acceptance criteria need to be *checkable* and the failures need to be
  *real*, not flaky.
- Planted regressions let the demo show PASS, FAIL and self-healing
  deterministically.
- No test hooks: the app deliberately has no `data-testid` and no stable ids on
  interactive elements. The agent must use accessible roles and names, exactly
  as it would on a real product.

Seed modes (`?demo=…` or `DEMO_MODE`):

| Mode | Behaviour | Used by |
| --- | --- | --- |
| `baseline` | Correct storefront | Issue #102 (expected PASS) |
| `bug-oos` | Out-of-stock records can still be added to the cart | Issue #103 (expected FAIL) |
| `bug-quantity` | Cart line totals ignore quantity | Extra negative fixture |
| `relabel` | "Add to cart" is renamed "Add to basket" | Issue #104 (self-healing) |

A fourth fixture points at `https://www.saucedemo.com` to prove the same
pipeline works on a third-party app with only a URL and credentials changed.

## 3. Stack

| Concern | Choice | Why |
| --- | --- | --- |
| Language | TypeScript (Node 20+) | Types are the contract between pipeline stages |
| Browser control | `@playwright/mcp` over stdio via `@modelcontextprotocol/sdk` | The assignment's preferred tool; ARIA-first and model-friendly |
| LLM | Vercel AI SDK (`ai` v7) | One interface for OpenAI, Anthropic, Gemini and OpenAI-compatible endpoints |
| Default model | `openai/gpt-4.1` | Strong tool use, reliable structured output |
| Schema validation | `zod` | Runtime validation at every phase boundary |
| Tests | `node:test` + `tsx` | No extra runner; works on current Node |
| Video | `ffmpeg` frames → GIF | No second browser context or screen recorder needed |

Provider switching is a flag or env var: `--provider`, `--model`,
`--judge-model`, `--base-url`, or `LLM_PROVIDER` / `LLM_MODEL` /
`LLM_JUDGE_MODEL` / `LLM_BASE_URL`.

## 4. Architecture

```
GitHub issue / local fixture
        │
        ▼
┌──────────────────┐   provenance gate: every AC quote must be a
│  Spec agent      │   verbatim substring of the issue body
└────────┬─────────┘
         ▼
┌──────────────────┐   coverage gate: every AC mapped; selector ban
│  Planner         │
└────────┬─────────┘
         ▼
┌──────────────────┐   fresh isolated browser per scenario
│  Executor loop   │   one semantic action per step, bounded
│  (Playwright MCP)│   guardrails inject runtime notices
└────────┬─────────┘
         ▼
┌──────────────────┐   every claimed quote checked against the
│  Evidence linter │   recorded tool output — deterministic, no LLM
└────────┬─────────┘
         ▼
┌──────────────────┐   independent verifier; sees transcript, not
│  Judge           │   the executor's reasoning; may say UNVERIFIED
└────────┬─────────┘
         ▼
┌──────────────────┐   PASS survives only with verified evidence;
│  Reconcile       │   blocked scenarios can never pass
└────────┬─────────┘
         ▼
   report.md / report.json / junit.xml / transcript.md / run.gif
```

The important property is **separation of powers**: the component that acts
cannot also decide that it succeeded. The executor produces observations, the
linter verifies quotes in code, the judge re-derives status from evidence, and
the final verdict is computed by code.

## 5. Anti-hallucination strategy

1. **Provenance.** Each acceptance criterion carries a `sourceQuote` that must
   be a literal substring of the issue body. Invented requirements are rejected
   before any browser work, with targeted feedback and up to three attempts.
2. **Selector ban.** Planned steps are intentions ("activate the add-to-cart
   control"), never `#id`, `.class`, XPath, `data-testid`, or snapshot refs. A
   regex gate rejects plans that leak implementation details.
3. **No verdict from the actor.** The executor's only terminal tool is
   `finish_scenario`, which accepts observations, not a verdict. It is
   explicitly told it cannot assign severity or root cause.
4. **Quote verification.** Every PASS claim must include a quote copied from
   the screen. The linter normalises case/whitespace/quotes and searches the
   recorded snapshots and tool outputs. A quote that is not there invalidates
   the claim.
5. **Independent judge.** The judge does not see the executor's chain of
   thought, only the actions, raw observations and the linter's findings. Its
   own quotes are checked the same way.
6. **UNVERIFIED is a valid answer.** Missing evidence degrades to UNVERIFIED,
   never to PASS. A blocked scenario cannot contribute a pass.
7. **Code-computed verdict.** The final status is a pure function of verified
   evidence, not a sentence the model wrote.

## 6. Anti-loop strategy

The loop is bounded on four axes and corrected with graduated interventions.

| Guard | Default | Intervention |
| --- | --- | --- |
| Step budget | 36 / scenario | Nudge at 75%, abort at 100% |
| Wall clock | 300 s / scenario | Abort |
| Identical action | 3 repeats | Nudge; abort at 6 |
| Unchanged page | 4 identical snapshots | Nudge; abort at 8 |
| Consecutive tool errors | 3 | Nudge; abort at 6 |

Identical actions are detected with a stable JSON hash of `(tool, args)`, so key
order cannot fake novelty. Page stagnation uses a SHA-1 fingerprint of the full
ARIA snapshot. Notices are injected into the next step's instructions through
`prepareStep`, which is more reliable than hoping the model remembers a prior
message.

## 7. Evidence model

Every run writes a self-contained directory:

```
evidence/<timestamp>-issue-<n>/
  meta.json          provider, model, target, versions, commit
  issue.json         the ticket as ingested
  spec.json          acceptance criteria + provenance quotes
  plan.md / plan.json
  run.jsonl          append-only event log (crash-safe)
  transcript.md      every thought, action, raw observation
  report.md          human-readable verdict
  report.json        machine verdict
  junit.xml          CI-consumable
  screenshots/*.png  one per mutating step
  run.gif            animated evidence reel (ffmpeg)
```

Screenshots are captured after every state-changing action and are named by
scenario, step and action, so the GIF reads as a timeline.

## 8. Self-healing

After the first verdict, if a scenario did not pass and `--heal` is on, the
scenario is retried **once** in a fresh browser with:

- the previous summary,
- the last failed actions and their outputs,
- the verifier's reason for not passing.

The retry is told to re-verify everything against the live page and not to
repeat failed actions blindly. If the retry passes, the verdict records
`healedScenarios` and the report keeps the original failure in the transcript.
A retry is not allowed to run more than once, and it never rewrites evidence.

## 9. GitHub integration

Two ingestion paths share one loader:

- **REST**: `--issue <n> --repo owner/name` with `GITHUB_TOKEN`.
- **Webhook** (`npm run webhook`): HMAC-verified `issues` events on the
  `ready-for-qa` label, plus `projects_v2_item` events where the Projects v2
  status field moves to `Ready for QA` (resolved through GraphQL).

Runs are serialised in an in-process queue, deliveries are de-duplicated, and
the report is posted back as an issue comment with `qa-passed` / `qa-failed`
labels. Offline equivalents are provided: `scripts/seed-github.mjs` and
`scripts/simulate-webhook.mjs`.

## 10. Milestones

| # | Milestone | Output |
| --- | --- | --- |
| M0 | Contracts and config | `schemas.ts`, `config.ts`, util layer |
| M1 | Browser substrate | MCP driver, tool bridge, scope guard, auto-snapshots |
| M2 | Guardrails | repetition/state/error/budget guards + nudges |
| M3 | Agent pipeline | spec → planner → executor → linter → judge → reconcile |
| M4 | Evidence | recorder, screenshots, transcript, GIF, reports |
| M5 | Interfaces | CLI, demo runner, GitHub source, webhook |
| M6 | Target app + fixtures | Vinyl Vault and four issues |
| M7 | Docs + tests | this plan, test plan, scenarios, README, unit tests |

## 11. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Model invents an AC | Provenance gate rejects the spec |
| Model hardcodes selectors | Selector-ban gate rejects the plan |
| Model claims success it did not see | Quote linter verifies against transcript |
| Agent loops forever | Four independent budgets + abort reasons |
| Judge rubber-stamps | Judge independence + code-computed verdict + UNVERIFIED |
| Browser crashes mid-run | Fresh browser per scenario; crash recorded as BLOCKED |
| Provider outage | Structured-output retries; judge failure degrades to UNVERIFIED |
| Flaky third-party site | Separate opt-in fixture; failure category `FLAKY`/`ENV_ERROR` |

## 12. Explicitly out of scope

- Visual regression / pixel diffing (screenshots are evidence, not assertions).
- Mobile viewports and cross-browser matrices (the ticket specifies 1280×800).
- Load, performance and accessibility audits.
- Mutating real user data on third-party sites (the saucedemo fixture places at
  most one order and changes no settings).
