# Vinyl QA Agent

An autonomous UI testing agent. It reads a GitHub issue, extracts its acceptance
criteria, designs browser scenarios, drives Chromium through **Playwright MCP**,
verifies what it saw, and writes an evidence-backed **PASS / FAIL / BLOCKED**
report — without a human in the loop and without hardcoded selectors.

The demo target is **Vinyl Vault**, a zero-build record store in
`apps/vinyl-vault` with planted regressions. The same pipeline also runs against
a third-party app (`saucedemo.com`) with only a URL and credentials changed.

```
issue ─► spec ─► plan ─► execute (Playwright MCP) ─► lint evidence ─► judge ─► verdict ─► report
```

- **Architecture and design:** [`PLAN.md`](./PLAN.md)
- **How it decides pass/fail, anti-loop and assertion strategy:** [`TEST_PLAN.md`](./TEST_PLAN.md)
- **Scenarios and AC mapping:** [`SCENARIOS.md`](./SCENARIOS.md)

---

## Quick start (< 5 minutes)

**Requirements:** Node 20+ (tested on 25), npm, an API key for one provider.
Chromium is downloaded automatically by Playwright. `ffmpeg` is optional and
only used for the animated GIF.

```bash
# 1. Install
npm install

# 2. Add a key (one provider is enough)
cp .env.example .env
#    edit .env → OPENAI_API_KEY=sk-...

# 3. Run the demo: boots the app and tests three issues
npm run demo
```

Expected output (abridged):

```
▶ run  Cart: quantity stepper, line totals and free-shipping progress
◆ S1 · Choose a quantity and add it to the cart
→ browser_navigate {"url":"http://localhost:4321"}
← ... snapshot ...
✔ finish_scenario → completed (2 observations)
...
────────────────────────────────────────────
● PASS  · 5 pass · 0 fail · 0 unverified
...
  PASS  Cart quantity + promo (baseline)
  FAIL  Out-of-stock guard (bug-oos)
  PASS  Relabelled add-to-cart (relabel, self-heal)
```

`#103` is a **planted bug**, so FAIL is the correct outcome there. Each run
writes a self-contained evidence pack under `evidence/`.

### Run one issue

```bash
# Local fixture (frontmatter supplies target + demo mode)
npm run qa -- --issue fixtures/issues/103-out-of-stock.md

# With self-healing retry and a visible browser
npm run qa -- --issue fixtures/issues/104-add-to-cart.md --heal --headed

# Plan only: no browser, no execution (cheap way to inspect the spec)
npm run qa -- --issue fixtures/issues/102-cart-quantity.md --dry-run

# Generality check against a third-party site
npm run qa -- --issue fixtures/issues/900-saucedemo-checkout.md
```

Exit codes: `0` PASS, `1` FAIL, `2` BLOCKED or configuration error.

---

## What happens on a run

1. **Spec.** The issue becomes acceptance criteria. Every criterion must carry a
   `sourceQuote` that is a **verbatim substring of the issue body**. Invented
   requirements are rejected and repaired before any browser work.
2. **Plan.** Criteria become the smallest set of scenarios. Every AC must be
   covered, and steps may not contain selectors (`#id`, `.class`, XPath,
   `data-testid`) or snapshot refs. Rejected plans are revised.
3. **Execute.** Each scenario gets a fresh, isolated browser. The agent takes
   one semantic action per step from the accessibility tree, with step, time,
   repetition, stagnation and error budgets. Guardrail notices are injected into
   the next step.
4. **Lint.** Every claimed PASS quote is checked **in code** against the recorded
   snapshots and tool outputs. No model is involved.
5. **Judge.** An independent verifier re-derives each status from the transcript
   only. It never sees the executor's reasoning and may answer UNVERIFIED.
6. **Reconcile.** The verdict is computed in code: a PASS survives only with
   verified evidence, and a blocked scenario can never produce a pass.
7. **Report.** Markdown, JSON, JUnit, transcript, screenshots and a GIF.

### Why the verdict is trustworthy

| Failure mode | Control |
| --- | --- |
| Model invents an AC | Provenance gate: quotes must appear in the issue |
| Model hardcodes selectors | Selector-ban gate on the plan |
| Model claims it saw something it did not | Quote linter against recorded tool output |
| Judge rubber-stamps the executor | Judge independence + code-computed verdict |
| Agent loops forever | Four independent budgets with explicit abort reasons |
| Missing evidence | Degrades to UNVERIFIED, never PASS |

---

## Providers and models

The default is **OpenAI `gpt-4.1`**. Everything downstream takes a
`LanguageModel`, so switching is configuration, not code.

```bash
# OpenAI (default)
npm run qa -- --issue 102.md

# Anthropic
LLM_PROVIDER=anthropic LLM_MODEL=claude-sonnet-4-5 npm run qa -- --issue 102.md

# Google Gemini
npm run qa -- --issue 102.md --provider google --model gemini-2.5-flash

# Any OpenAI-compatible endpoint (OpenRouter, Ollama, LM Studio, Azure)
LLM_PROVIDER=openai-compatible \
LLM_BASE_URL=http://localhost:11434/v1 \
LLM_MODEL=qwen3:8b \
npm run qa -- --issue 102.md
```

| Provider | Env key | Default model |
| --- | --- | --- |
| `openai` | `OPENAI_API_KEY` | `gpt-4.1` |
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-sonnet-4-5` |
| `google` | `GOOGLE_GENERATIVE_AI_API_KEY` | `gemini-2.5-flash` |
| `openai-compatible` | `OPENAI_COMPATIBLE_API_KEY` (optional) | `gpt-4.1` |

Use `--judge-model` to run verification on a different (usually cheaper) model.
`--vision` attaches screenshots to the verifier for multimodal models; the
default is text/ARIA judging.

---

## Evidence

Every run writes a self-contained directory:

```
evidence/2026-12-01T18-04-12Z-issue-103/
├── meta.json          provider, models, target, demo mode, versions
├── issue.json         ticket as ingested
├── spec.json          acceptance criteria + provenance quotes
├── plan.md            generated scenarios and expected observations
├── plan.json
├── run.jsonl          append-only event log (crash-safe)
├── transcript.md      every thought, action and raw observation
├── report.md          human-readable verdict and failure analysis
├── report.json        machine verdict
├── junit.xml          CI-consumable test results
├── screenshots/       001-..., 002-... (one per mutating step)
└── run.gif            animated evidence reel (if ffmpeg is present)
```

`report.md` includes the AC table, what the agent did, the failure analysis with
reproduction steps, and the exact commands and models used. `transcript.md` is
the full audit trail the verifier and the linter work from.

---

## Self-healing

```bash
npm run qa -- --issue fixtures/issues/104-add-to-cart.md --heal
```

If the first verdict is not PASS, each scenario covering a non-PASS criterion is
retried **once** in a fresh browser. The retry receives the previous summary,
the failed actions and the verifier's reason, and is told to re-verify against
the live page rather than replay the old transcript. The report records which
scenarios healed and keeps the original failure in the transcript. The retry
never runs more than once.

---

## GitHub integration

### Read an issue directly

```bash
GITHUB_TOKEN=... npm run qa -- --issue 102 --repo owner/name
GITHUB_TOKEN=... npm run qa -- --issue 102 --repo owner/name --comment
```

`--comment` posts the report back and applies `qa-passed` / `qa-failed` if those
labels exist.

### Webhook trigger (bonus)

```bash
# Terminal 1 — the app under test
npm run app

# Terminal 2 — the receiver
GITHUB_WEBHOOK_SECRET=dev-secret GITHUB_TOKEN=... GITHUB_REPO=owner/name npm run webhook

# Terminal 3 — a correctly signed delivery
GITHUB_WEBHOOK_SECRET=dev-secret npm run webhook:simulate -- --issue 103
```

The receiver:

- verifies `X-Hub-Signature-256` with HMAC-SHA256 and constant-time comparison;
- triggers on `issues` events where the label `ready-for-qa` is present;
- also supports `projects_v2_item` events when the Projects v2 status field
  moves to `Ready for QA` (resolved via GraphQL);
- acknowledges in < 10 s, then runs the agent in a serialised background queue;
- de-duplicates deliveries by `X-GitHub-Delivery`;
- posts the verdict back as an issue comment and applies labels.

Expose it with any tunnel (for example `ngrok http 8787` or `smee`) and point the
GitHub webhook at `https://<tunnel>/webhook` with content type `application/json`.

### Seed a real repository

```bash
GITHUB_TOKEN=... GITHUB_REPO=owner/name npm run seed:github
GITHUB_TOKEN=... GITHUB_REPO=owner/name npm run seed:github -- --dry-run
```

Creates the labels and the four fixture issues (idempotent by title). Then add
the `ready-for-qa` label to trigger the webhook.

---

## The target app

`apps/vinyl-vault` is a zero-build storefront served by a small static server.
It deliberately has **no `data-testid` and no stable ids** on interactive
elements: the agent must use accessible roles and names, like a screen-reader
user would.

```bash
npm run app          # http://localhost:4321
```

Seed modes via `?demo=`:

| Mode | Behaviour | Used by |
| --- | --- | --- |
| `baseline` | Correct storefront | #102 → PASS |
| `bug-oos` | Out-of-stock records can still be bought | #103 → FAIL |
| `bug-quantity` | Line totals ignore quantity | Extra negative run |
| `relabel` | "Add to cart" → "Add to basket" | #104 → copy drift |

```bash
# See the bug by hand
open "http://localhost:4321/?demo=bug-oos"
```

---

## CLI reference

```
npm run qa -- --issue <file|number> [options]

Ticket
  --issue <path>          Local markdown fixture (frontmatter supported)
  --issue <number>        GitHub issue number (requires --repo and GITHUB_TOKEN)
  --repo <owner/name>     Repository for GitHub issues
  --target <url>          Override the app under test
  --demo-mode <mode>      baseline | bug-oos | bug-quantity | relabel

Models
  --provider <name>       openai | anthropic | google | openai-compatible
  --model <id>            Executor model
  --judge-model <id>      Verifier model
  --base-url <url>        Base URL for OpenAI-compatible gateways
  --vision                Attach screenshots to the verifier

Execution
  --headed                Show the browser
  --heal                  Retry failed scenarios once
  --dry-run               Spec + plan only, no browser
  --max-steps <n>         Step budget per scenario (default 36)
  --max-scenarios <n>     Scenario cap (default 4)
  --timeout <seconds>     Wall-clock budget per scenario (default 300)
  --out <dir>             Evidence root (default ./evidence)
  --no-gif                Skip the animated GIF
  --comment               Post the report back to the issue
```

Configuration can also live in `qa.config.json` and be overridden by env vars
(`LLM_PROVIDER`, `LLM_MODEL`, `LLM_JUDGE_MODEL`, `LLM_BASE_URL`, `TARGET_URL`,
`DEMO_MODE`, `HEADLESS`, `MAX_STEPS`, `EVIDENCE_DIR`, `GITHUB_*`). Precedence:
CLI flags → environment → `qa.config.json` → defaults.

---

## Development

```bash
npm test            # 45 unit tests, no API key, no browser
npm run smoke       # real Playwright MCP + real app, no API key
npm run e2e:offline # full pipeline with a scripted executor, no API key
npm run typecheck
```

`npm run smoke` boots the app, starts the MCP server through the wrapper, checks
navigation and the scope guard, opens a product by semantic ref, adds it to the
cart, verifies the cart page and writes `evidence/smoke/cart.png`. It is the
fastest way to confirm the browser substrate is healthy.

`npm run e2e:offline` runs the real orchestrator, executor loop, evidence
recorder, quote linter, reconcile and reporter against the real app. Only the
spec, plan and judge are scripted, and the browser actions are scripted, so it
verifies plumbing rather than autonomous reasoning. It writes a complete run to
`evidence/offline/` — useful for inspecting the evidence pack without a key.

### Project layout

```
src/
  agent/        spec, planner, executor, linter, judge, reconcile, reporter,
                orchestrator, guardrails
  browser/      MCP driver + allowlisted tool bridge with auto-snapshots
  evidence/     run recorder, screenshots, GIF
  github/       issue source (local + REST), comment write-back
  llm/          provider factory + normalized LLM client
  prompts/      one prompt module per phase
  util/         logging, text, filesystem
  cli.ts        operator entry point
  webhook.ts    HMAC-verified GitHub webhook receiver
apps/vinyl-vault/   zero-build target app with seed modes
fixtures/issues/    the four tickets
scripts/            demo, browser smoke, GitHub seed, webhook simulator
tests/              node:test unit tests
```

---

## Design decisions

- **Playwright MCP, wrapped.** MCP gives a stable, model-friendly ARIA contract.
  The wrapper adds an allowlist, a navigation scope guard and automatic
  post-action snapshots, so the model always sees the consequence of an action.
- **Intentions, not selectors.** The planner writes what to do, the executor
  finds the element at runtime. This is what makes the saucedemo run possible
  without code changes.
- **The actor cannot judge itself.** The executor emits observations; the linter
  verifies quotes; the judge re-derives; code computes the verdict. Each step is
  independently auditable.
- **UNVERIFIED is a first-class outcome.** Missing evidence is not a pass, and a
  blocked scenario cannot contribute one.
- **Provider-agnostic.** One `LlmClient` interface; switching providers is a
  flag, and the pipeline can be tested with a scripted fake.
- **Fresh browser per scenario.** No cross-scenario state leakage, and a crash
  costs one scenario rather than the run.

## Known limitations

- Judging is text/ARIA-first; screenshots are evidence for humans, not parsed
  assertions (vision judging is opt-in).
- Chromium only.
- The saucedemo fixture depends on a public shared site and can fail for
  environmental reasons; the judge is told to prefer `ENV_ERROR`/`FLAKY` there.
- A run costs tokens. Defaults (36 steps, 4 scenarios) keep a demo in the low
  tens of cents on `gpt-4.1`.
- The judge's transcript is compacted to fit context; full detail stays in
  `transcript.md`.
