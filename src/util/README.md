# Shared utilities

| File | What it provides |
| --- | --- |
| [`fs.ts`](fs.ts) | Directory creation, text writes, JSONL appends, timestamp IDs, and zero-padded numbering. |
| [`log.ts`](log.ts) | Console output for runs, phases, tool actions, and errors. |
| [`text.ts`](text.ts) | Whitespace normalization, truncation, slugs, and Markdown formatting helpers. |

Run logs and console output serve different readers. See the [evidence recorder](../evidence/README.md) for the structured artifacts saved with a run.
