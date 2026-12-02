# Execution evidence

These runs used GPT-4o or GPT-4.1 and a live Chrome browser through Playwright MCP. Each started when the demo applied the simulated RFQA label to its issue fixture.

| Issue | Result | What the browser showed |
| --- | --- | --- |
| [#104 · Basket copy change](examples/104-basket-pass/report.md) | PASS | The agent found **Add to basket**, saw the confirmation, and verified the basket item and total. |
| [#103 · Out-of-stock regression](examples/103-stock-fail/report.md) | FAIL on AC-2 | The buy control remained enabled and the out-of-stock record reached the cart. The stock label and in-stock control passed. |
| [#900 · Public SauceDemo checkout](examples/900-public-checkout-pass/report.md) | PASS | The demo shopper signed in, added the first product, and reached the order confirmation. |

Each example contains the Markdown report, the JSONL event log, and sequential screenshots. In the log, find the `step` event for the report’s scenario and step. The citation’s line number is the one-based position in that event’s `observations` array.

Run `npm run demo` to reproduce the two local cases, or add `--external` to include the public checkout. New runs go to the ignored `runs/` directory.
