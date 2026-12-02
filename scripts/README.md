# Local scripts

Run these npm commands from the repository root.

| Command | File | What it does |
| --- | --- | --- |
| `npm run demo` | [`demo.ts`](demo.ts) | Runs #104 and #103 with a configured model and real Chrome. Use `-- --only 102` for the cart case, `-- --only 900` for SauceDemo, or `-- --external` to include SauceDemo after the default cases. |
| `npm run e2e:offline` | [`offline-e2e.ts`](offline-e2e.ts) | Runs #104 with a scripted model, real browser tools, and live snapshots. Checks the verdict, verified citations, and artifacts, then prints the report path under a temporary directory. |
| Used by both scripts | [`local-app.ts`](local-app.ts) | Starts Vinyl Vault as a child process, waits for the bound port, and returns a shutdown function. |

The demo succeeds when all selected verdicts match expectations. A reported **FAIL** for #103 is part of the demonstration. See the [fixtures](../fixtures/issues/README.md) for the source criteria.
