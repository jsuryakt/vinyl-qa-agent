# Test scenarios

Each fixture is a mock issue. Its numbered criteria are the source of truth. The model generates the test journeys at run time.

## #104 · Add a record to the basket

Expected **PASS** on Vinyl Vault in `relabel` mode. The renamed control is discovered by its current accessible name. A recovery retry is enabled in the demo.

| Criterion | Observation |
| --- | --- |
| AC-1 · Product details | Open a record from the catalog and see its title, artist, and price. |
| AC-2 · Add and confirm | Activate the add control. Observe confirmation and the selected record in the basket. |
| AC-3 · Basket contents | Open the basket. The record is listed and the total is above zero. |

[Issue #104](fixtures/issues/104-add-to-cart.md)

## #103 · Reject out-of-stock purchases

Expected **FAIL on AC-2** in `bug-oos` mode. Use Bitches Brew or What’s Going On to observe the planted regression, and an in-stock record such as Kind of Blue as the control.

| Criterion | Observation |
| --- | --- |
| AC-1 · Stock visibility | An out-of-stock record shows the badge on its catalog card and product page. |
| AC-2 · Disabled buy path | The add control should be disabled and the record should stay out of the cart. In the planted regression it remains operable and the record reaches the cart. |
| AC-3 · In-stock control | An in-stock record has the in-stock badge and can be added. |

[Issue #103](fixtures/issues/103-out-of-stock.md)

## #102 · Cart quantities, shipping and promo

Expected **PASS** on the baseline app. Run with `npm run demo -- --only 102`.

| Criterion | Observation |
| --- | --- |
| AC-1 · Quantity stepper | Increase and decrease the product quantity within 1–5 and confirm the display updates. |
| AC-2 · Add selected quantity | The confirmation names the record and selected quantity. |
| AC-3 · Cart arithmetic | Each line total equals unit price times quantity and the subtotal equals the line totals. |
| AC-4 · Shipping threshold | Below $75 after discount, the cart shows the amount remaining. At or above $75, shipping is unlocked. |
| AC-5 · Promo | Apply VINYL10 and verify the separate 10% discount line. |

[Issue #102](fixtures/issues/102-cart-quantity.md)

## #900 · Public demo checkout

Expected **PASS** for one simulated order on SauceDemo. Run with `npm run demo -- --only 900`.

| Criterion | Observation |
| --- | --- |
| AC-1 · Sign in | Sign in with the fixture’s demo account and see the products page. |
| AC-2 · Add a product | Add the first product and observe the cart count change to 1. |
| AC-3 · Checkout | Complete the checkout with fixture data and observe the confirmation heading. |

[Issue #900](fixtures/issues/900-saucedemo-checkout.md)
