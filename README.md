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

## Run an issue

Copy a fixture into a GitHub issue and keep the numbered criteria format:

```md
## Acceptance criteria

- **AC-1** — Opening a record shows its title, artist, and price.
- **AC-2** — Adding the record shows an on-screen confirmation.
```

Apply the `ready-for-qa` label on GitHub, then give the agent the repository, issue number, and test target. The CLI reads the issue and checks the label before planning. Set `GITHUB_TOKEN` in `.env` for private repositories with Issues read access.

```sh
npm run qa -- --repo owner/name --issue 42 --target https://www.saucedemo.com
```

For a local fixture, start `npm run app` in another terminal and run:

```sh
npm run qa -- --issue fixtures/issues/104-add-to-cart.md --heal --headed
```

A local fixture run simulates the RFQA label change. The fixture supplies its target, demo mode, and test data. For a GitHub issue, the operator supplies the target and can choose a Vinyl Vault seed with `--demo-mode bug-oos`.

CLI exit codes are `0` for PASS or a completed dry run, `1` for FAIL, and `2` for BLOCKED or setup errors. Add `--dry-run` to write a plan without opening Chrome. Run `npm run qa -- --help` for options.

## Model and evidence

OpenAI with `gpt-4.1` is the default. Use `LLM_MODEL=gpt-4o npm run demo -- --only 104` to reproduce the GPT-4o evidence. For Anthropic or Google Gemini, set `LLM_PROVIDER` and the corresponding key from `.env.example`. The independent judge uses the selected model by default and can be changed with `--judge-model`.

Each run writes `report.md`, `run.jsonl`, and ordered PNGs to `evidence/runs/`. Start with the report and follow its scenario, step, and line citations into the log. The log records the issue, generated plan, action intents, tool calls and observations, and the final verdict. `--out` overrides the output directory. See [recorded runs](evidence/README.md) for examples.

## Development

```sh
npm run typecheck
npm test
npm run e2e:offline
```

The offline check uses a scripted model with a real browser, live accessibility refs, and real screenshots. [Test strategy](TEST_PLAN.md) · [Acceptance-criteria mapping](SCENARIOS.md)
