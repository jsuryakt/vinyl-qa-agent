# Execution evidence

The [checked-in examples](examples/README.md) used GPT-4o or GPT-4.1 and a live Chrome browser through Playwright MCP. Each started when the demo applied the simulated Ready for QA label to its issue fixture.

| Issue | Result | What the browser showed |
| --- | --- | --- |
| [#104 · Basket copy change](examples/104-basket-pass/report.md) | PASS | The agent found **Add to basket**, saw the confirmation, and verified the basket item and total. |
| [#103 · Out-of-stock regression](examples/103-stock-fail/report.md) | FAIL on AC-2 | The buy control remained enabled and the out-of-stock record reached the cart. The stock label and in-stock control passed. |
| [#900 · Public SauceDemo checkout](examples/900-public-checkout-pass/report.md) | PASS | The demo shopper signed in, added the first product, and reached the order confirmation. |

## Read a run

1. Open `report.md` for the overall verdict and the evidence for each criterion.
2. For a citation such as **S1 step 2, line 28**, find the matching `step` event in `run.jsonl`. If the scenario was retried, use the attempt shown in the report. The citation’s line number is the one-based position in the event’s `observations` array.
3. Open the relevant PNG under `screenshots/` to see the page at that point. Screenshot names include the scenario, attempt, and step.

For a dry run, open `plan.md` to see the planned journeys and which criteria they cover.

Run `npm run demo` to reproduce the two local cases, or add `--external` to include the public checkout. New runs go to the ignored `evidence/runs/` directory by default. Use `--out` to choose a different location. See the [recorder source guide](../src/evidence/README.md) for how the artifacts are written.
