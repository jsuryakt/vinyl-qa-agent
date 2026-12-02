# Browser integration

The executor uses Playwright MCP through two modules.

| File | Responsibility |
| --- | --- |
| [`mcp-driver.ts`](mcp-driver.ts) | Starts the installed Playwright MCP server as a child process and communicates over standard input and output. It discovers tools, runs calls, and closes the session. |
| [`tools.ts`](tools.ts) | Exposes an allowlist of browser tools, checks explicit navigation against the target origin and path scope, and captures snapshots after successful state-changing actions. |

An accessibility snapshot describes the visible UI as roles, names, and element references. A reference such as `e12` comes from the live snapshot. After an action changes the page, the executor uses the current snapshot to find the next control.

`observationLines()` supplies the evidence text used for line numbering during judging and citation verification. The [executor](../agent/executor.ts) requests screenshots and records them alongside the browser steps. See the [agent walkthrough](../agent/README.md).
