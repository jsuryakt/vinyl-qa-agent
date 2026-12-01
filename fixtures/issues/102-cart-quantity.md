---
title: "Cart: quantity stepper, line totals and free-shipping progress"
number: 102
labels: ["ready-for-qa", "feature", "cart"]
target: http://localhost:4321
demoMode: baseline
testData:
  promoCode: VINYL10
---

## Context

Shoppers can only buy one copy of a record today, and there is no incentive to
reach the free-shipping threshold. We want a cart that behaves like a real
record shop: pick a quantity, see the line total, watch the shipping meter fill
up, and apply the newsletter promo code.

This is the first slice. Checkout, taxes, and inventory reservations are out of
scope for this ticket.

## User story

As a shopper, I want to choose how many copies of a record I buy and see exactly
what that does to my total, so that I can reach free shipping without doing
arithmetic in my head.

## Acceptance criteria

- **AC-1** — On a product page, the quantity stepper must let the shopper increase and decrease the quantity between 1 and 5, and the displayed quantity must update immediately.
- **AC-2** — Clicking "Add to cart" must add the selected quantity to the cart and show a confirmation message that names the record and the quantity.
- **AC-3** — The cart page must show one line per record, with a line total equal to unit price × quantity, and a subtotal equal to the sum of all line totals.
- **AC-4** — When the cart total after discount is below $75, the cart must tell the shopper how much more is needed for free shipping; at or above $75 it must say that free shipping is unlocked.
- **AC-5** — Applying promo code VINYL10 must reduce the subtotal by 10% and show the discount as its own line in the order summary.

## Notes

- Prices are in USD. Free shipping threshold is $75.
- The promo code is case-insensitive.
- Any quantity change must be reflected without a page reload.

## Definition of done

All five acceptance criteria verified in a browser at 1280×800, with the
quantity, line total, subtotal, shipping meter and discount all agreeing.
