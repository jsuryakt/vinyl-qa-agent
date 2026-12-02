# Vinyl Vault

Vinyl Vault is a fictional record shop with a catalog, product pages, a cart, and a simulated checkout. The storefront uses a fixed catalog and keeps the cart, promo, and order state in the current browser tab’s session storage. It runs with Node’s HTTP server and browser-native HTML, CSS, and JavaScript.

From the repository root, run `npm run app` and open `http://127.0.0.1:4321`. The `/healthz` endpoint reports readiness and the selected demo mode.

| File | What to look for |
| --- | --- |
| [`server.mjs`](server.mjs) | Serves static files, falls back to the HTML entry point for app routes, and injects the requested demo mode. |
| [`index.html`](index.html) | Defines the shared page shell and loads the storefront script. |
| [`app.js`](app.js) | Holds the catalog and renders each route. Also handles stock, pricing, cart state, and checkout. |
| [`styles.css`](styles.css) | Styles the storefront and its responsive layouts. |

Append `?demo=<mode>` to the local URL to inspect a behavior manually.

| Mode | Behavior |
| --- | --- |
| `baseline` | Normal storefront behavior. |
| `relabel` | Uses “basket” in the cart UI while keeping the same purchase flow. |
| `bug-oos` | Leaves the add control operable for out-of-stock records. |
| `bug-quantity` | Seeds a subtotal calculation that ignores item quantities. |

The [scenario map](../../SCENARIOS.md) connects app modes to issue criteria and expected verdicts.
