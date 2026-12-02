# Agent source

Start with [`cli.ts`](cli.ts) to see how a command becomes a QA run. It parses flags, loads configuration, and chooses the issue source before calling [`runAgent()`](agent/orchestrator.ts).

| File | Responsibility |
| --- | --- |
| [`cli.ts`](cli.ts) | Loads the issue, prepares a local fixture when applicable, and maps the outcome to the CLI exit code. |
| [`config.ts`](config.ts) | Loads `.env`, resolves CLI and environment settings, and sets defaults for the target, browser, models, budgets, and output. |
| [`schemas.ts`](schemas.ts) | Defines the validated shapes and TypeScript types for tickets, plans, finish payloads, judge responses, and verdicts. |

| Folder | Responsibility |
| --- | --- |
| [`agent/`](agent/README.md) | Runs the planning, execution, judgment, and evidence verification pipeline. |
| [`browser/`](browser/README.md) | Connects to Playwright MCP and exposes browser actions to the executor. |
| [`evidence/`](evidence/README.md) | Records run events, screenshot paths, and model usage. |
| [`github/`](github/README.md) | Loads issues and extracts numbered acceptance criteria. |
| [`llm/`](llm/README.md) | Adapts model providers to a shared client interface. |
| [`prompts/`](prompts/README.md) | Builds the model instructions for each phase. |
| [`util/`](util/README.md) | Shares filesystem, text formatting, and console helpers. |

Back to the [repository overview](../README.md).
