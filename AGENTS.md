# Repository guide for coding agents

## Start here

- Read the [root README](README.md) for setup and architecture. Use the nearest folder README to find the files relevant to your change.
- Run npm commands from the repository root. The demo and offline scripts look for app and fixture files relative to that directory.
- Start CLI changes in [`src/cli.ts`](src/cli.ts) and config changes in [`src/config.ts`](src/config.ts). The CLI and demo both call [`runAgent()`](src/agent/orchestrator.ts). See the [agent walkthrough](src/agent/README.md) for phase ownership.
- Follow the existing TypeScript ESM conventions. Internal imports in `src/`, `scripts/`, and `tests/` use `.js` specifiers for TypeScript modules. Put shared runtime schemas and their types in [`src/schemas.ts`](src/schemas.ts).

## Preserve the QA contracts

- Keep the issue’s numbered acceptance criteria as the source of truth. Real issues need the current `ready-for-qa` label from GitHub. The fixture path simulates the label in memory.
- Keep planned steps at the user-intent level. Resolve controls during execution through the current accessibility snapshot and the browser tool interface in [`src/browser/`](src/browser/README.md).
- Keep the judge’s assessment and citation validation in their existing phases. A decisive per-criterion verdict requires browser evidence from a completed scenario covering that criterion. Keep the numbered evidence used by the judge, recorder, and reconciler aligned when changing observation handling.
- Use the existing [`LlmClient`](src/llm/client.ts) injection point for deterministic model behavior in tests. Use public or synthetic data in fixtures and shared evidence. Store local secrets in `.env` and use `.env.example` to document configuration.
- If a change affects CLI flags, fixture behavior, or verdict and evidence formats, update the corresponding guide and check existing consumers, including the [demo](scripts/demo.ts) and [GitHub workflow](.github/workflows/ready-for-qa.yml).

## Verify changes

| Command | What it checks |
| --- | --- |
| `npm ci` | Installs the locked dependencies. |
| `npm run typecheck` | Checks TypeScript without emitting build output. |
| `npm test` | Runs deterministic tests without a browser or hosted model. |
| `npm run e2e:offline` | Exercises the real Chrome and Playwright MCP path with a scripted model. Use it for changes spanning execution, browser observations, or evidence. |
| `npm run demo` | Checks the default demo expectations with Chrome and a configured model provider. Fixture #104 should pass and #103 should record its expected failure. |

Generated QA runs go under the ignored `evidence/runs/` directory by default. The [checked-in examples](evidence/examples/README.md) are reference artifacts.
