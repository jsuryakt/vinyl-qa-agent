# Issue ingestion

[`issue-source.ts`](issue-source.ts) gives both supported issue sources the same `Ticket` shape.

- A file path loads a local Markdown fixture. Its frontmatter can supply a target URL, demo mode, and test data. The CLI and demo simulate applying `ready-for-qa` in memory.
- A numeric ID loads an issue through GitHub’s REST API. The repository and target come from runtime configuration. GitHub supplies the issue’s current title, body, and labels. The CLI needs `GITHUB_TOKEN` to read a private issue.

`ticketToSpec()` reads entries such as `- **AC-1** — A shopper can open a product.` under the **Acceptance criteria** heading. It preserves the criterion order and wording, accepts indented continuation lines, and rejects duplicate IDs or malformed entries.

See the [fixture format](../../fixtures/issues/README.md) and [workflow guide](../../.github/workflows/README.md).
