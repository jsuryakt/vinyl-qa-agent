# Model providers and client

| File | Responsibility |
| --- | --- |
| [`provider.ts`](provider.ts) | Builds a Vercel AI SDK model for the configured phase and records provider-reported token usage. It supports OpenAI, Anthropic, Google Gemini, and OpenAI-compatible endpoints. OpenAI GPT-6 models use the Responses API. |
| [`client.ts`](client.ts) | Defines `LlmClient` and its production implementation, `AiLlm`. The planner and judge request structured objects, and the executor requests a multi-step tool loop. |

The client normalizes model steps so the executor can record tool calls, results, and observations in a common format. The [offline check](../../scripts/offline-e2e.ts) implements `LlmClient` directly to drive the same pipeline with scripted model responses.

See [model selection](../../README.md#choose-models) and [configuration defaults](../config.ts) for provider and phase settings.
