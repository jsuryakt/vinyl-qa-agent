# Test plan — autonomous UI testing agent

This document explains how the agent works, how it decides pass/fail, and how
its own behaviour is validated. It is written to be reviewed independently of
the code; every section names the module that implements it.

## 1. Purpose and scope

**Goal.** Given a GitHub issue that describes user-visible behaviour, execute
the acceptance criteria in a real browser and produce a defensible, evidence-
backed verdict with no human in the loop.

**In scope**

- Reading acceptance criteria from an issue (local markdown or GitHub REST).
- Generating an executable plan from those criteria.
- Driving Chromium through Playwright MCP using accessible roles and names.
- Capturing structured evidence (snapshots, screenshots, event log, report).
- PASS / FAIL / BLOCKED with per-criterion reasoning and failure category.
- One self-healing retry per failed scenario.
- A real GitHub webhook trigger.

**Out of scope**

- Pixel-level visual regression, performance, accessibility scoring.
- Cross-browser or mobile matrices (the fixture ticket specifies 1280×800).
- Writing production data. The third-party fixture places at most one order.

## 2. System architecture

| Layer | Module | Responsibility |
| --- | --- | --- |
| Contracts | `src/schemas.ts` | Zod schemas for ticket, spec, plan, observations, judge output, verdict |
| Config | `src/config.ts` | Provider/model/target/budget resolution; env + `qa.config.json` + CLI |
| LLM | `src/llm/client.ts` | Structured output + bounded tool loop; provider-agnostic |
| Provider | `src/llm/provider.ts` | OpenAI / Anthropic / Google / OpenAI-compatible model factory |
| Browser | `src/browser/mcp-driver.ts` | Spawns `@playwright/mcp` over stdio; typed `call()` |
| Tool bridge | `src/browser/tools.ts` | Allowlist, scope guard, auto-snapshot, model-facing descriptions |
| Guards | `src/agent/guards.ts` | Repetition, stagnation, error and budget detection |
| Spec | `src/agent/spec.ts` | Ticket → criteria, with provenance validation |
| Planner | `src/agent/planner.ts` | Criteria → scenarios, with coverage and selector gates |
| Executor | `src/agent/executor.ts` | One scenario, fresh browser, bounded ReAct loop |
| Linter | `src/agent/linter.ts` | Deterministic quote verification against recorded output |
| Judge | `src/agent/judge.ts` | Independent verifier over a compact transcript |
| Reconcile | `src/agent/reconcile.ts` | Code-computed final verdict |
| Evidence | `src/evidence/*` | Run directory, screenshots, JSONL, GIF |
| Reporting | `src/agent/reporter.ts` | Markdown, JSON, JUnit, transcript |
| Orchestration | `src/agent/orchestrator.ts` | Pipeline, healing, exit status |
| Interfaces | `src/cli.ts`, `src/webhook.ts` | Operator entry points |
| Target | `apps/vinyl-vault/*` | Zero-build storefront with planted regressions |

### 2.1 Pipeline

```
issue ──► Spec ──► Planner ──► Executor(S1..Sn) ──► Linter ──► Judge ──► Reconcile ──► Report
           │         │              │                  │          │           │
           │         │              │                  │          │           └─ PASS requires verified quote
           │         │              │                  │          └─ independent; may return UNVERIFIED
           │         │              │                  └─ no LLM: substring search in recorded output
           │         │              └─ fresh browser, step/time/loop budgets
           │         └─ every AC covered, no selectors
           └─ every criterion cites the issue verbatim
```

### 2.2 Phase outputs are persisted before the next phase

`run.jsonl` is appended as events happen, and each phase writes its JSON
artifact (`spec.json`, `plan.json`, `report.json`). A crash mid-run still leaves
a debuggable record, and the judge works from the same transcript a human would
read.

## 3. Prompt strategy

Prompts are split by phase and each one has a single job. Full text lives in
`src/prompts/`.

### 3.1 Spec agent (`prompts/spec.ts`)

- Extracts acceptance criteria using the ids already in the issue.
- Rewrites vague prose into observable statements **without adding
  requirements**.
- Requires a `sourceQuote` per criterion: an exact contiguous substring of the
  issue body.
- Chooses a verification mode (`ui-observation`, `deterministic-probe`, `both`).
- May only put values that appear in the issue into `testData`.

**Gate.** `validateSpecProvenance()` normalises whitespace and checks every
quote against the body. Rejections are fed back verbatim ("AC-2 cites a quote
that does not appear in the issue") for up to three attempts. Fixture
frontmatter values override model-extracted test data.

### 3.2 Planner (`prompts/planner.ts`)

- Produces the smallest set of scenarios that covers every criterion.
- Steps are **intentions**, each with an `expectedObservation` oracle.
- Requires a negative scenario when a criterion is about something being
  blocked, disabled, rejected or absent.
- Uses supplied test data; invents none.

**Gates.**

- `validatePlanCoverage()` — every AC referenced, no unknown ids, scenario cap.
- `validatePlanQuality()` — rejects selectors (`#id`, `.class`, XPath,
  `[data-testid=…]`, `[aria-label=…]`), snapshot refs (`e12`), and
  `getByRole`/`querySelector`/`locator(` in step text.

Rejections are fed back with the specific problem and retried up to three times.

### 3.3 Executor (`prompts/executor.ts`)

The executor is told, explicitly:

- one action per turn;
- never guess a ref — take it from the newest snapshot;
- adapt to the live UI when copy differs from the plan ("basket" vs "cart");
- stay inside the app under test;
- never invent elements or behaviour;
- never enter real personal or payment data;
- it has a hard step budget;
- a "Runtime notice" comes from the guardrails and must be followed.

**Evidence rules in the prompt**

- PASS requires a quote copied character-for-character from something seen in a
  snapshot or tool result.
- FAIL means the product did what the criterion forbids (or failed to do what it
  requires) *after a genuine attempt*.
- If the criterion could not be judged, use `blocked` — do not guess.
- The executor may not emit a verdict, severity or root cause.

**Terminal tool.** `finish_scenario({ outcome, summary, observations, blockers })`.
It is the only way to end cleanly. Calling it twice is refused in code; the
tool result records the first payload.

### 3.4 Judge (`prompts/judge.ts`)

The judge never sees the executor's reasoning. It receives:

- the acceptance criteria,
- a compact transcript of actions and raw observations,
- the executor's claims, labelled **unverified assertions**,
- the linter's verdict per quote,
- which scenarios were blocked and why.

It is instructed to be sceptical, re-derive every status, prefer FAIL when the
transcript contradicts a criterion, and return UNVERIFIED when evidence is
insufficient. UNVERIFIED is framed as a normal, correct answer.

**Judge gate.** Its `evidenceQuote` is verified against the transcript by the
same linter used for the executor. If a judge returns PASS with a quote that is
not present, reconcile downgrades the criterion to UNVERIFIED.

## 4. Anti-loop and budget design

Implemented in `src/agent/guards.ts`; injected via `prepareStep` in
`src/llm/client.ts`.

| Signal | Detection | First response | Abort |
| --- | --- | --- | --- |
| Step budget | `stepsSeen >= maxSteps` | Nudge at 75% | `step-budget-exhausted` |
| Wall clock | `Date.now() > deadline` | — | `time-budget-exhausted` |
| Identical action | SHA-1 of `(tool, stableStringify(args))` | At 3 repeats, nudge to re-snapshot or finish blocked | At 6 |
| Page stagnation | SHA-1 of the full ARIA snapshot | At 4 identical snapshots, nudge to re-read and change approach | At 8 |
| Tool errors | Consecutive `isError` results | At 3, nudge to stop retrying and report the blocker | At 6 |

Nudges are **specific and actionable**, e.g.:

> You have now called `browser_click` with identical arguments 3 times and
> nothing new happened. Stop repeating it. Re-read the page with
> `browser_snapshot`, choose a different element or route, or call
> `finish_scenario` with outcome "blocked" and explain what is missing.

`stableStringify` sorts object keys so argument order cannot disguise a repeat.
The full page snapshot (not the truncated copy shown to the model) is used for
fingerprinting, so the guard sees state the model may not.

Aborts are recorded as `BLOCKED` with the abort reason, never as FAIL and never
as PASS.

## 5. Element identification

The agent is **selector-free by construction**.

1. **Accessibility tree first.** After every state-changing action the tool
   bridge calls `browser_snapshot` and appends the ARIA YAML to the tool
   result. The model reads roles, names and refs, not CSS.
2. **Refs are short-lived.** `browser_click` requires `target: "e12"` from the
   newest snapshot plus a human `element` description. Refs are invalidated by
   the next action, so the model must re-read state instead of replaying stale
   coordinates.
3. **Targeted lookup.** `browser_find` searches the current tree by text or
   regex and returns matching nodes with refs, which is cheaper than dumping a
   large tree.
4. **Semantic actions only.** The allowlist covers navigate, snapshot, find,
   click, type, fill form, press key, select option, hover, screenshot, back,
   console, network and wait. File upload, drag/drop, tab management and
   `browser_run_code_unsafe` are excluded.
5. **Deterministic probes are allowed for reading.** `browser_evaluate` may
   read values (counts, `aria-*`, stored state) but is not a way to fake
   interactions; the prompt says so explicitly.
6. **Scope guard.** `isNavigationAllowed()` restricts navigation to the target
   origin and to configured path prefixes. A foreign origin is refused with
   `BLOCKED_BY_SCOPE`, which the guard treats as a tool error and the model is
   told about.

The target app has no `data-testid` and no stable ids on interactive elements,
so a selector-based strategy cannot accidentally work. The same code drives
saucedemo.com without modification.

## 6. Assertions and verdict computation

### 6.1 What counts as evidence

- Full ARIA snapshots captured after every mutating action.
- Raw text from every MCP tool result.
- Screenshots (visual evidence for humans; not parsed).
- The executor's observations, which are **claims**, not evidence.

### 6.2 Evidence linter (`src/agent/linter.ts`)

For every claimed observation:

1. Strip surrounding quotes.
2. Normalise case, whitespace, curly quotes/dashes and ellipses.
3. Search the recorded corpus for the normalised quote.
4. Record `verified`, `weak` (< 10 normalised chars), the match context, and a
   reason.

No model is involved. A quote that is not in the transcript cannot influence
the verdict.

### 6.3 Reconcile (`src/agent/reconcile.ts`)

The judge proposes; code decides.

| Judge says | Evidence | Final |
| --- | --- | --- |
| PASS | Judge quote verified in transcript | PASS |
| PASS | Judge quote absent, but executor's quote verified | PASS (source: executor quote) |
| PASS | No verified quote | UNVERIFIED |
| FAIL | — | FAIL |
| UNVERIFIED | — | UNVERIFIED |
| (missing) | — | NOT_TESTED |
| PASS | Only covering scenario was blocked | UNVERIFIED |

Run-level status:

- **PASS** — every criterion is PASS.
- **FAIL** — at least one criterion is FAIL.
- **BLOCKED** — no FAIL, but at least one UNVERIFIED/NOT_TESTED, or a scenario
  was blocked.

`failureCategory` is derived from the judge plus the recorded abort reasons:
`PRODUCT_BUG`, `FLAKY`, `ENV_ERROR`, `AGENT_STUCK`, `AMBIGUOUS_AC`, `NONE`.
A verifier outage degrades every criterion to UNVERIFIED with `ENV_ERROR`; it
never becomes a pass.

### 6.4 Exit codes

| Code | Meaning |
| --- | --- |
| `0` | PASS (or dry run completed) |
| `1` | FAIL |
| `2` | BLOCKED or configuration/execution error |

## 7. Evidence capture

Per run, in `evidence/<timestamp>-issue-<n>/`:

- `meta.json` — provider, models, target, demo mode, Node/platform, commit.
- `issue.json` — ticket as ingested.
- `spec.json` / `plan.md` / `plan.json` — what the agent understood and planned.
- `run.jsonl` — append-only events: tool calls, results, snapshots, guard state,
  judge output, verdict.
- `transcript.md` — step-by-step thoughts, actions and raw observations.
- `report.md` — verdict, AC table, failure analysis, reproduction steps.
- `report.json` — the same data, machine-readable.
- `junit.xml` — one test case per acceptance criterion.
- `screenshots/NNN-<scenario>-stepN-<action>.png` — after each mutating step.
- `run.gif` — screenshots assembled with ffmpeg (skipped gracefully if ffmpeg
  is absent or fewer than two screenshots exist).

## 8. Self-healing

Enabled with `--heal` (or `HEAL=true`).

1. Run all scenarios once.
2. If the verdict is not PASS, select scenarios covering non-PASS criteria.
3. Retry each **once**, in a fresh browser, with:
   - previous summary or abort reason,
   - the last eight failed actions and their outputs,
   - the verifier's reason per criterion.
4. Re-run the linter and judge over the combined transcript.
5. Record `healedScenarios` if the retry passes.

The retry cannot loop: it is a single pass. The original attempt stays in the
transcript and report, so a reviewer can see what changed.

## 9. Provider abstraction

`LlmClient` (`src/llm/client.ts`) is the only surface the agent uses:

```ts
interface LlmClient {
  object<T>(request: StructuredRequest<T>): Promise<T>;
  toolLoop(request: ToolLoopRequest): Promise<ToolLoopResult>;
}
```

- Structured output uses AI SDK `Output.object` with Zod schemas.
- The tool loop normalises AI SDK steps into `NormalizedStep` (text, calls,
  results, tokens) so guards, reporters and the linter never depend on provider
  specifics.
- Transient failures (429/5xx/timeouts) retry with jittered backoff.
- Because `LlmClient` is injectable, the pipeline can be tested with a scripted
  fake and no API key.

Switching providers:

```bash
# OpenAI (default)
npm run qa -- --issue fixtures/issues/102-cart-quantity.md

# Anthropic
LLM_PROVIDER=anthropic LLM_MODEL=claude-sonnet-4-5 npm run qa -- --issue 102.md

# Gemini
npm run qa -- --issue 102.md --provider google --model gemini-2.5-flash

# Local / gateway
LLM_PROVIDER=openai-compatible LLM_BASE_URL=http://localhost:11434/v1 \
  LLM_MODEL=qwen3:8b npm run qa -- --issue 102.md
```

## 10. Fixtures and expected outcomes

| Issue | Target / mode | Covers | Expected |
| --- | --- | --- | --- |
| #102 | Vinyl Vault `baseline` | Quantity stepper, line totals, shipping meter, promo | PASS |
| #103 | Vinyl Vault `bug-oos` | Out-of-stock badge, disabled buy path, in-stock control | FAIL (AC-2) |
| #104 | Vinyl Vault `relabel` | Add-to-cart after copy rename | PASS after self-heal |
| #900 | saucedemo.com | Login, cart badge, checkout confirmation | PASS (network permitting) |

`SCENARIOS.md` contains the per-scenario step and AC mapping.

## 11. How the agent itself is tested

**Unit tests** (`npm test`, no API key, no browser):

- `tests/guards.test.ts` — repetition, stagnation, error and budget aborts;
  stable hashing.
- `tests/linter.test.ts` — quote verification, normalisation, weak quotes,
  finding precedence.
- `tests/reconcile.test.ts` — PASS requires verified evidence; judge FAIL is
  preserved; blocked never passes; missing results are NOT_TESTED.
- `tests/validators.test.ts` — provenance, plan coverage, selector ban,
  frontmatter parsing, navigation scope, demo-mode URLs.
- `tests/orchestrator.test.ts` — dry run end to end with a scripted LLM:
  spec/plan artifacts, provenance rejection, frontmatter precedence.
- `tests/reporter.test.ts` — report, transcript and JUnit rendering; judge
  output normalisation; executor claims are labelled unverified.

**Browser smoke test** (`npm run smoke`, no API key):

- Boots the target app.
- Starts the real Playwright MCP server through the wrapper.
- Navigates, verifies the auto-snapshot, confirms the scope guard blocks a
  foreign origin, opens a product by semantic ref, adds it to the cart, checks
  the cart page, and writes a screenshot.

**Offline end-to-end** (`npm run e2e:offline`, no API key):

- Runs the real orchestrator, executor loop, evidence recorder, quote linter,
  reconcile and reporter against the real app.
- Only the spec, plan, judge and browser actions are scripted, so it verifies
  plumbing rather than reasoning.
- Writes a complete run (report, transcript, JUnit, JSONL, screenshots, GIF) to
  `evidence/offline/`; the committed run is the artifact a reviewer can open
  without a key.

**End-to-end** (`npm run demo`, requires an API key):

- Runs #102, #103 and #104 with the expected PASS / FAIL / healed matrix.
- `npm run demo -- --external` adds saucedemo.com.

## 12. Failure taxonomy

| Category | Meaning | Typical cause |
| --- | --- | --- |
| `PRODUCT_BUG` | App reachable, behaviour contradicts an AC | Planted regression, real defect |
| `FLAKY` | Inconsistent observations in one run | Timing, animation, unstable data |
| `ENV_ERROR` | App/browser/model unavailable or misconfigured | Server down, bad key, MCP crash |
| `AGENT_STUCK` | Agent hit its own limits without judging the AC | Guardrail abort, navigation dead end |
| `AMBIGUOUS_AC` | Criterion cannot be decided as written | Vague ticket wording |
| `NONE` | Everything passed | — |

## 13. Known limitations

- **Judge context.** The transcript is compacted (`clipMiddle`, 1,400 chars per
  observation) to fit model context; extremely long runs may lose detail. The
  full text remains in `transcript.md` for humans.
- **Screenshots are not asserted.** They support human review; assertions are
  text/ARIA-based. Vision judging is opt-in (`--vision`) and not the default.
- **One browser engine.** Chromium via Playwright MCP. The abstraction would
  allow others but the assignment targets one.
- **Flaky public sites.** saucedemo is a shared demo app; a failure there may be
  environmental. The judge is instructed to use `ENV_ERROR`/`FLAKY` rather than
  inventing a product bug.
- **Cost.** Each scenario is a multi-step tool loop. Defaults (36 steps, 4
  scenarios) keep a demo run in the low tens of cents on `gpt-4.1`.

## 14. Security and safety

- HMAC-SHA256 verification of webhook bodies, constant-time comparison.
- Webhook runs are serialised and delivery-deduplicated.
- Navigation restricted to the target origin and path scope.
- No arbitrary code execution tool (`browser_run_code_unsafe` excluded).
- No file uploads or downloads.
- Credentials come from env/`.env`; the agent is told to use only supplied test
  data and never real personal or payment details.
- Reports redact nothing by design (they contain only public UI text), but the
  `.env` file is git-ignored.
