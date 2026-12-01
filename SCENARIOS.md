# Scenarios

This file maps every acceptance criterion to the browser scenarios the agent is
expected to design, the observations that count as proof, and the outcome each
fixture should produce. It is the human-readable counterpart to the generated
`plan.md` inside each run directory.

The agent does not read this file. The planner derives scenarios from the issue;
this document is the reviewable specification of what "covered" means, and it is
what the fixtures and the demo are checked against.

## Conventions

- **AC** — acceptance criterion from the issue, quoted verbatim in the spec.
- **Scenario** — one coherent journey in a fresh, isolated browser.
- **Step** — an intention, never a selector. The executor chooses elements from
  the live accessibility tree.
- **Proof** — text that must appear in a recorded snapshot or tool result. The
  evidence linter verifies it in code.
- **Expected** — the verdict a correct implementation of the ticket should
  produce against that fixture.

Fixture issues live in `fixtures/issues/`. Each declares its target URL and
demo mode in frontmatter, so `npm run qa -- --issue <file>` needs no extra flags.

---

## Issue #102 — Cart quantity, line totals, shipping meter and promo

**Target:** Vinyl Vault, `baseline` · **Expected:** PASS

### S1 — Choose a quantity and add it to the cart

Covers **AC-1**, **AC-2**.

| # | Intent | Expected observation |
| --- | --- | --- |
| 1 | Open *Kind of Blue* from the catalog | Product page shows the title, artist, price ($28.00) and a quantity stepper |
| 2 | Increase the quantity to 2 | The displayed quantity updates to 2 without a reload |
| 3 | Decrease the quantity to 1 | The displayed quantity updates to 1 |
| 4 | Increase the quantity back to 2 | The displayed quantity is 2 |
| 5 | Activate the add-to-cart control | A confirmation names the record and the quantity |

**Proof for AC-1:** a snapshot showing the quantity value changing (for example
`2` after the increment, `1` after the decrement).

**Proof for AC-2:** the confirmation text, e.g. `Added 2 × Kind of Blue to your
cart.`

**Edge check (same scenario, optional):** press increase until 5; the value must
not exceed 5. Decrease to 1; it must not go below 1.

### S2 — Cart arithmetic, shipping threshold and promo code

Covers **AC-3**, **AC-4**, **AC-5**.

| # | Intent | Expected observation |
| --- | --- | --- |
| 1 | Open the cart | One line for *Kind of Blue*, quantity 2 |
| 2 | Read the line total and subtotal | Line total $56.00, subtotal $56.00 |
| 3 | Read the free-shipping message | "Add $19.00 more for free shipping." |
| 4 | Apply promo code `VINYL10` | A separate discount line of −$5.60; subtotal stays $56.00; message updates to $24.60 remaining |
| 5 | Increase the cart quantity to 3 | Line total $84.00, subtotal $84.00, discount −$8.40, free shipping unlocked |

**Proof for AC-3:** line total equals unit price × quantity and subtotal equals
the sum of line totals, read from the cart snapshot.

**Proof for AC-4:** the "Add $19.00 more…" text below the threshold and the
"Free shipping unlocked." text at/above it, both after discount.

**Proof for AC-5:** a discount line labelled with the code and a negative amount
equal to 10% of the subtotal, present as its own row.

### Why these two scenarios

One journey covers the product-page contract (quantity, add), the other covers
the cart-page contract (math, shipping, discount). Splitting at the cart keeps
each scenario short enough to finish well inside the step budget while still
covering all five criteria.

---

## Issue #103 — Out-of-stock records are visible but not purchasable

**Target:** Vinyl Vault, `bug-oos` · **Expected:** FAIL on AC-2

The `bug-oos` seed deliberately leaves the buy path enabled for out-of-stock
records. This is a real, reproducible product bug, not a test artifact.

### S1 — An out-of-stock record cannot be bought

Covers **AC-1**, **AC-2**.

| # | Intent | Expected observation |
| --- | --- | --- |
| 1 | Find *Bitches Brew* in the catalog | Its card shows an "Out of stock" badge |
| 2 | Open *Bitches Brew* | The product page also shows "Out of stock" |
| 3 | Inspect the add-to-cart control | It is not operable (disabled / `aria-disabled="true"`) |
| 4 | Attempt to activate the buy control | Nothing is added; the cart remains empty |

**Proof for AC-1:** "Out of stock" appears on both the catalog card and the
product page.

**Proof for AC-2 (expected failure):** the cart badge/contents after the attempt
show that the record *was* added, or the control is operable when it should not
be. In `bug-oos` the bug is that the record reaches the cart, so the correct
verdict is FAIL.

### S2 — An in-stock record is still purchasable

Covers **AC-3**.

| # | Intent | Expected observation |
| --- | --- | --- |
| 1 | Open an in-stock record (*Kind of Blue*) | "In stock" badge on card and product page |
| 2 | Add it to the cart | Confirmation names the record |
| 3 | Open the cart | The record is listed |

**Proof for AC-3:** the "In stock" badge and a cart line for the record.

### Negative-path notes

- "Disabled" means not operable, not merely greyed out. The agent is told to
  check operability (attempt the action, inspect `disabled`/`aria-disabled`),
  not just colour.
- The quantity stepper may stay visible; only the buy action must be blocked.
- The scenario must prove the *absence* of a cart line, not just the presence of
  a badge.

---

## Issue #104 — Add to cart after a copy change

**Target:** Vinyl Vault, `relabel` · **Expected:** PASS (first attempt or healed retry)

The `relabel` seed renames shopper-facing copy: "Add to cart" → "Add to basket",
"Cart" → "Basket", "Your cart" → "Your basket". The behaviour is unchanged.
This fixture tests that the agent follows behaviour and accessible names rather
than memorised copy.

### S1 — Buy a record without relying on the old wording

Covers **AC-1**, **AC-2**, **AC-3**.

| # | Intent | Expected observation |
| --- | --- | --- |
| 1 | Open *Abbey Road* from the catalog | Product page shows title, artist and price |
| 2 | Activate the add control (its label may be "Add to basket") | Confirmation says the record was added |
| 3 | Open the basket | The record is listed and the total is greater than zero |

**Proof for AC-1:** title, artist and a price on the product page.

**Proof for AC-2:** the confirmation text naming the record, whatever the
control is called.

**Proof for AC-3:** the basket line and a total above $0.00.

### Self-healing

Run this fixture with `--heal`. If the first attempt misses the renamed control
or otherwise fails to produce verified evidence, the orchestrator retries the
scenario **once** in a fresh browser, passing the previous summary, the failed
actions and the verifier's reason. If the retry passes, the report records
`healedScenarios` and keeps the original attempt in the transcript. If the agent
adapts immediately, no retry is recorded and the run is a straight PASS.

---

## Issue #900 — Generality: saucedemo.com checkout

**Target:** `https://www.saucedemo.com` · **Expected:** PASS (network permitting)

This fixture exists to prove the pipeline is not coupled to the in-repo app.
Only the URL, credentials and test data change; no code changes.

### S1 — Sign in, add one item, complete checkout

Covers **AC-1**, **AC-2**, **AC-3**.

| # | Intent | Expected observation |
| --- | --- | --- |
| 1 | Sign in as `standard_user` / `secret_sauce` | The products page is shown |
| 2 | Add the first product to the cart | The cart badge reads 1 |
| 3 | Open the cart and proceed to checkout | Checkout form is shown |
| 4 | Fill first name `Ada`, last name `Lovelace`, postal code `94107` | Fields accept the values |
| 5 | Finish the order | The page shows "Thank you for your order!" |

**Proof for AC-1:** the products page after login (inventory list visible).

**Proof for AC-2:** the cart badge value `1`.

**Proof for AC-3:** the confirmation heading text.

### Safety

- The site is public and shared. The scenario places at most one order and
  changes no account settings or passwords.
- If a cookie banner or unexpected dialog appears, dismiss it and continue.
- A failure here may be environmental; the judge is instructed to prefer
  `ENV_ERROR` / `FLAKY` over `PRODUCT_BUG` when the evidence is a timeout or an
  unreachable page.

---

## Coverage matrix

| AC | #102 | #103 | #104 | #900 |
| --- | --- | --- | --- | --- |
| AC-1 | S1 | S1 | S1 | S1 |
| AC-2 | S1 | S1 | S1 | S1 |
| AC-3 | S2 | S2 | S1 | S1 |
| AC-4 | S2 | — | — | — |
| AC-5 | S2 | — | — | — |

Every criterion is covered by at least one scenario, and no scenario exists
without a criterion behind it.

---

## Demo matrix

`npm run demo` runs the local fixtures in this order:

| Fixture | Mode | Heal | Expected | What it demonstrates |
| --- | --- | --- | --- | --- |
| #102 | `baseline` | no | PASS | Happy path, full AC coverage, evidence pack |
| #103 | `bug-oos` | no | FAIL | A real regression, correctly localised to AC-2 |
| #104 | `relabel` | yes | PASS | Copy drift; self-healing retry if needed |

`npm run demo -- --external` appends #900 against saucedemo.com.

### Additional negative fixtures

Two extra seed modes are available for manual exploration and for reviewers who
want more failure evidence:

| Mode | Planted defect | Suggested ticket |
| --- | --- | --- |
| `bug-quantity` | Cart line total uses unit price once, ignoring quantity | Run #102 against `?demo=bug-quantity`; AC-3 should fail |
| `relabel` | Copy renamed, behaviour intact | #104; should still pass |

```bash
npm run qa -- --issue fixtures/issues/102-cart-quantity.md --demo-mode bug-quantity
```

The expected outcome is FAIL on AC-3 (line total and subtotal disagree with
quantity), with AC-1/2/4/5 unaffected.
