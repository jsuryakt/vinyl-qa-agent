# Vinyl QA Agent

Vinyl QA Agent reads the acceptance criteria of a Ready for QA issue, generates test scenarios with an LLM, runs them through Playwright MCP, and writes a verdict backed by browser observations.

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
