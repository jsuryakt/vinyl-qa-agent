# Evidence

Each subdirectory is one complete QA run, named
`<timestamp>-issue-<number>/`. A run is self-contained: it can be read without
the rest of the repository.

```
<run>/
├── meta.json          provider, models, target, demo mode, Node/platform, commit
├── issue.json         the ticket as ingested
├── spec.json          acceptance criteria + the verbatim issue quotes they cite
├── plan.md            generated scenarios and expected observations
├── plan.json
├── run.jsonl          append-only event log (crash-safe)
├── transcript.md      every thought, action and raw browser observation
├── report.md          verdict, AC table, failure analysis, reproduction steps
├── report.json        machine-readable verdict
├── junit.xml          one test case per acceptance criterion
├── screenshots/       one screenshot per state-changing step, in order
└── run.gif            animated evidence reel (when ffmpeg is available)
```

## Reading a run

1. `report.md` — start here. Verdict, per-criterion evidence, what failed and how
   to reproduce it.
2. `transcript.md` — the audit trail: what the agent tried, what the browser
   returned, and where it got stuck (if it did).
3. `screenshots/` or `run.gif` — visual confirmation.
4. `run.jsonl` / `report.json` — machine-readable detail for CI or analysis.

## Reproducing

```bash
npm run demo                                   # all local fixtures
npm run qa -- --issue fixtures/issues/103-out-of-stock.md
npm run qa -- --issue fixtures/issues/104-add-to-cart.md --heal
```

`evidence/smoke/` is produced by `npm run smoke` and is not a QA run; it is the
browser-layer health check (MCP startup, ARIA refs, scope guard, screenshot).

`evidence/offline/` is produced by `npm run e2e:offline` and **is** a complete QA
run, but with a scripted executor, spec, plan and judge. It exercises the real
orchestrator, executor loop, evidence recorder, linter, reconcile and reporter
against the real app, so it is a working example of the evidence pack that does
not need an API key. Model token counts are zero and the executor steps are
predetermined; it validates plumbing, not autonomous reasoning. Real runs
(`npm run demo`) land in `evidence/<timestamp>-issue-<n>/`.
