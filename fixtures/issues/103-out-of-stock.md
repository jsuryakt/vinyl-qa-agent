---
title: "Out-of-stock records must be visible but not purchasable"
number: 103
labels: ["ready-for-qa", "bug", "inventory"]
target: http://localhost:4321
demoMode: bug-oos
---

## Context

Two pressings are currently unavailable: Bitches Brew and What's Going On. The
catalog still lists them, which is intentional — collectors want to know the
record exists and can be restocked. But the buy path must not accept an order
for something we cannot ship.

Support has had three complaints this week from shoppers who "bought" an
out-of-stock record and then received a cancellation email. This ticket covers
the storefront guard rails only; back-in-stock notifications are a separate
ticket.

## User story

As a shopper, I want out-of-stock records to be clearly marked and impossible to
add to my cart, so that I am not charged for something that will never arrive.

## Acceptance criteria

- **AC-1** — Out-of-stock records must show an "Out of stock" badge on the catalog card and on the product page.
- **AC-2** — On an out-of-stock product page, the Add to cart button must be disabled and must not add anything to the cart.
- **AC-3** — In-stock records must remain purchasable and must show an "In stock" badge.

## Notes

- Bitches Brew and What's Going On are the out-of-stock fixtures.
- "Disabled" means the control is not operable, not merely styled differently.
- The quantity stepper may remain visible, but the buy action must be blocked.

## Definition of done

Verified in a browser: an out-of-stock product cannot reach the cart by any
means available to a shopper, and an in-stock product still can.
