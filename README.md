# Vinyl QA Agent

Vinyl QA Agent turns the numbered acceptance criteria in a Ready for QA issue into browser tests. A large language model (LLM) plans and runs the scenarios, and a separate judging call evaluates what the browser observed. The agent checks the judge’s evidence references and writes a verdict you can audit.

Vinyl Vault is the fictional record shop bundled with the repo. It gives the agent a repeatable target with both working behavior and deliberately seeded bugs.

## Quick start

Install **Node.js 22+** and **Google Chrome**, then run:

```sh
npm ci
cp .env.example .env
# Set OPENAI_API_KEY in .env
npm run demo
```

The demo starts Vinyl Vault on a free local port and simulates applying the `ready-for-qa` label to two issue fixtures. **#104 should PASS** after finding the renamed basket control. **#103 should FAIL** because an out-of-stock record can be added. The demo succeeds when both results match those expectations.

Run the agent against the public SauceDemo sample app with `npm run demo -- --only 900`. Add `--external` to run it after the two local scenarios.

For a first run without a model API key, install the dependencies and run `npm run e2e:offline`. It starts Vinyl Vault, drives real Chrome with a scripted model, and prints the path to the report. You can also inspect [recorded runs](evidence/README.md) without installing anything.

## Where the code starts

| What you run | Entry point | What it does |
| --- | --- | --- |
| `npm run qa` | [`src/cli.ts`](src/cli.ts) | Parses flags, resolves settings in [`src/config.ts`](src/config.ts), and loads a Markdown fixture or a GitHub issue. |
| `npm run demo` | [`scripts/demo.ts`](scripts/demo.ts) | Starts Vinyl Vault when needed, runs the selected sample issues, and checks their expected verdicts. |
| Applying `ready-for-qa` on GitHub | [`ready-for-qa.yml`](.github/workflows/ready-for-qa.yml) | Chooses the target from issue labels, calls `npm run qa`, and publishes the evidence. |
| `npm run app` | [`apps/vinyl-vault/server.mjs`](apps/vinyl-vault/server.mjs) | Serves the demo storefront so you can inspect it in a browser. |

The CLI and demo both call [`runAgent()`](src/agent/orchestrator.ts). Follow the [agent walkthrough](src/agent/README.md) for the files behind each step.

1. **Read the issue.** The agent checks for `ready-for-qa` and extracts criteria such as `AC-1` from the issue body. Local fixtures get the label in memory.
2. **Plan the test.** The planner groups criteria into user journeys. Code checks that every criterion is covered and that steps describe what to do and observe. A dry run stops here and writes `plan.md`.
3. **Exercise the UI.** Each scenario starts with an isolated browser session. The executor uses accessibility snapshots to find current controls and records what happens after its actions.
4. **Judge and verify.** The judge proposes a result per criterion and cites specific observation lines. Code checks that each citation comes from a completed scenario covering that criterion. The run is **FAIL** if any criterion has a verified failure and **PASS** if every criterion has a verified pass. Otherwise, it is **BLOCKED**. With `--heal`, scenarios covering unresolved criteria can get one retry after a blocked verdict.
5. **Write evidence.** The agent produces a Markdown report, a JSONL event log, and screenshots. Open the report first and follow a criterion’s citations to the matching observations.

## Tech stack

| Area | What we use | Why we chose it |
| --- | --- | --- |
| Agent implementation | TypeScript on Node.js 22+, with npm and `tsx` | TypeScript checks the data passed between agent phases. `tsx` runs the CLI directly from source, and `npm ci` installs dependencies from the same lockfile locally and in CI. |
| AI and orchestration | OpenAI models through the Vercel AI SDK | The SDK provides one interface for structured outputs and tool calls. Separate model calls plan the tests, drive the browser, and evaluate the observations against the acceptance criteria. Provider adapters make it possible to change models while reusing the same pipeline. |
| Browser automation | Playwright MCP, the Model Context Protocol SDK, and Google Chrome in headless mode by default | The MCP SDK connects the agent to Playwright’s browser tools. Accessibility snapshots let the executor find controls by role and accessible name using the current page. The basket demo shows how this works when a control’s wording changes. |
| GitHub integration and CI | GitHub Issues, GitHub REST API, and GitHub Actions on Ubuntu 24.04 with Node.js 24 | The issue body holds the acceptance criteria, and the API fetches them along with the current labels. Applying `ready-for-qa` starts the workflow, which publishes the verdict and uploads the evidence as a downloadable artifact. |
| Validation and configuration | Zod and `dotenv` | Zod checks structured data at runtime, including plans and judge responses, and supplies the corresponding TypeScript types. `dotenv` lets local runs load credentials and configuration from `.env`. |
| Test applications | Vinyl Vault, built with HTML, CSS, vanilla JavaScript, and Node’s built-in HTTP server, plus SauceDemo for public checkout | Vinyl Vault runs in one process with a fixed catalog and selectable demo modes, so local scenarios are easy to reproduce. SauceDemo exercises the same agent on a second storefront. |
| Implementation tests and evidence | Node’s built-in test runner, a scripted-model Playwright MCP end-to-end check, and Markdown reports, JSONL logs, and PNG screenshots | Unit tests check deterministic logic. The end-to-end check exercises real Chrome with repeatable model responses. The report gives the verdict, the log lets reviewers trace cited observations, and screenshots show the UI at captured steps. |

The recorded out-of-stock and SauceDemo runs used **OpenAI GPT-4.1** for execution and judging. The recorded basket run used **GPT-4o** for those phases. [Recorded runs](evidence/README.md)

The current OpenAI default for planning, execution, and judging is `gpt-6.2-sol`. [Model selection and overrides](#choose-models)

## Repository map

| Folder | What you’ll find |
| --- | --- |
| [`src/`](src/README.md) | CLI, configuration, schemas, and the QA pipeline. Start with [`src/agent/`](src/agent/README.md) to follow the model and browser phases. |
| [`apps/`](apps/README.md) | Vinyl Vault, the local storefront under test. |
| [`scripts/`](scripts/README.md) | The bundled demo, local app launcher, and offline end-to-end check. |
| [`fixtures/`](fixtures/README.md) | Sample issues with acceptance criteria, target settings, and demo data. |
| [`tests/`](tests/README.md) | Unit tests for parsing, validation, orchestration, and reporting. |
| [`evidence/`](evidence/README.md) | Recorded examples and the default location for new run artifacts. |
| [`.github/`](.github/README.md) | GitHub Actions configuration for the Ready for QA flow. |
| [`.vscode/`](.vscode/README.md) | Optional editor settings. |

Start with [the scenario map](SCENARIOS.md) to see what each fixture checks, [the test plan](TEST_PLAN.md) for the verification rules, or [`AGENTS.md`](AGENTS.md) for guidance on changing the repo.

## Run automatically on GitHub

GitHub Actions runs the agent when someone applies the `ready-for-qa` label to an issue. It fetches the issue and its current labels from GitHub, opens the target in Chrome, and saves the verdict in the workflow summary. The summary links to the artifact containing the report, log, and screenshots. For Vinyl Vault, the runner starts the app for the duration of the job.

1. Merge [the workflow](.github/workflows/ready-for-qa.yml) and its code changes into your repository's default branch. [GitHub issue event documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#issues)
2. In the repository, open **Settings → Secrets and variables → Actions → New repository secret** and add `OPENAI_API_KEY`. The workflow uses GitHub's built-in token to read issues. [GitHub Actions secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)
3. Create an issue and paste the corresponding fixture into its description. Use the fixture's title as the issue title. GitHub assigns the actual issue number. Keep the numbered **Acceptance criteria** and any `testData` frontmatter, which should contain public or synthetic demo values.
4. Apply an optional target label from the table, then apply `ready-for-qa` last. Open **Actions → Ready for QA** to see the run. To rerun after an edit, remove and reapply `ready-for-qa`.

| Fixture | Target label | Expected verdict |
| --- | --- | --- |
| [#103 · Out of stock](fixtures/issues/103-out-of-stock.md) | `qa-bug-oos` | FAIL on AC-2 |
| [#104 · Basket copy change](fixtures/issues/104-add-to-cart.md) | `qa-relabel` | PASS |
| [#105 · Cart quantity subtotal](fixtures/issues/105-cart-quantity-subtotal.md) | `qa-bug-quantity` | FAIL on AC-2 |
| [#900 · SauceDemo checkout](fixtures/issues/900-saucedemo-checkout.md) | `qa-saucedemo` | PASS |
| [#102 · Cart quantities and promo](fixtures/issues/102-cart-quantity.md) | Default target | PASS |

The workflow uses the target labels to select the app and Vinyl Vault mode. It reads the acceptance criteria from the GitHub issue description. A confirmed FAIL or a blocked run marks the Actions job as failed and preserves the evidence.

## Run an issue locally

Copy a fixture into a GitHub issue and keep the numbered criteria format:

```md
## Acceptance criteria

- **AC-1** — Opening a record shows its title, artist, and price.
- **AC-2** — Adding the record shows an on-screen confirmation.
```

For manual debugging, give the CLI the repository, the number of a GitHub issue labeled `ready-for-qa`, and the test target. Set `GITHUB_TOKEN` in `.env` for private repositories with Issues read access.

```sh
npm run qa -- --repo owner/name --issue 42 --target https://www.saucedemo.com
```

For a local fixture, start `npm run app` in another terminal and run:

```sh
npm run qa -- --issue fixtures/issues/104-add-to-cart.md --heal --headed
```

A local fixture run simulates the RFQA label change. The fixture supplies its target, demo mode, and test data. For a manual GitHub issue run, set the target on the command line and select a Vinyl Vault mode with `--demo-mode bug-oos` when needed.

CLI exit codes are `0` for PASS or a completed dry run, `1` for FAIL, and `2` for BLOCKED or setup errors. Add `--dry-run` to write a plan without opening Chrome. Run `npm run qa -- --help` for options.

## Choose models

The OpenAI provider uses `gpt-6.2-sol` for all three phases by default. GPT-6 models use the Responses API for tool calls. [OpenAI model guide](https://developers.openai.com/api/docs/guides/latest-model)

Both `npm run qa` and `npm run demo` accept model flags. This example picks a model for each phase for one run without editing `.env`.

```sh
npm run demo -- --only 104 \
  --planner-model gpt-6-luna \
  --executor-model gpt-6.2-sol \
  --judge-model gpt-6.2-astra
```

For GitHub Actions, open **Settings → Secrets and variables → Actions → Variables** and add the repository variables you want to override. They take effect on the next triggered QA run. [GitHub Actions variables](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables)

| CLI flag | Environment or GitHub repository variable | Applies to |
| --- | --- | --- |
| `--model` | `LLM_MODEL` | Shared model for phases without an override |
| `--planner-model` | `LLM_PLANNER_MODEL` | Planning |
| `--executor-model` | `LLM_EXECUTOR_MODEL` | Browser execution |
| `--judge-model` | `LLM_JUDGE_MODEL` | Judging |

Each phase uses its CLI flag first, then its environment variable, then the shared model chosen by `--model` or `LLM_MODEL`, then the provider default. All phases use the selected provider. For Anthropic or Google Gemini, set `LLM_PROVIDER` and the corresponding key from `.env.example`.

## Evidence

Each run writes `report.md`, `run.jsonl`, and ordered PNGs to `evidence/runs/`. Start with the report and follow its scenario, step, and line citations into the log. The log records the issue, generated plan, action intents, tool calls and observations, and the final verdict. `--out` overrides the output directory. See [recorded runs](evidence/README.md) for examples.

The **LLM token usage** table appears in `report.md` and the GitHub Actions job summary. It shows input, output, and total tokens for planning, browser execution, and judging, including retries. The CLI prints the total, `run.jsonl` records the same breakdown in a `token_usage` event, and `--dry-run` puts planning usage in `plan.md`. Counts come from the model provider, and reports flag any requests with missing usage.

## Development

```sh
npm run typecheck
npm test
npm run e2e:offline
```

The offline check uses a scripted model with a real browser, live accessibility refs, and real screenshots. [Test strategy](TEST_PLAN.md) · [Acceptance-criteria mapping](SCENARIOS.md)
