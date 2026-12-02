# Evidence recorder

[`recorder.ts`](recorder.ts) creates an output directory using the run ID and appends events to `run.jsonl` as the run progresses. It assigns sequential screenshot paths and tracks input and output token usage by phase. The executor captures the images, and the [reporter](../agent/reporter.ts) formats the verdict and usage in Markdown.

The default output directory is `evidence/runs/`. Pass `--out` to choose another location. See the [evidence guide](../../evidence/README.md) for how to read the files and follow citations in checked-in examples.
