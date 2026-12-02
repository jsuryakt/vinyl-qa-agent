# Apps under test

[`vinyl-vault/`](vinyl-vault/README.md) contains the local record shop bundled with the QA agent. Start it with `npm run app` from the repository root, or use `npm run demo` to start it and run sample issues automatically.

The public SauceDemo target is configured in [fixture #900](../fixtures/issues/900-saucedemo-checkout.md). Both targets go through the same [agent entry point](../src/agent/orchestrator.ts).
