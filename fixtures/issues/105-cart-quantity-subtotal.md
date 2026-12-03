---
title: "Cart subtotal must reflect quantity changes"
number: 105
labels: ["bug", "cart"]
target: http://localhost:4321
demoMode: bug-quantity
---

## Context

Shoppers can change how many copies of a record they buy from the cart. The
order summary should reflect the price of every copy in the cart.

## Acceptance criteria

- **AC-1** — When a shopper increases the quantity of one record from one copy to two in the cart, that record’s line total must double and the other record’s quantity and line total must stay the same.
- **AC-2** — The merchandise subtotal in the order summary must equal the sum of the two line totals both before and after the quantity change.

## Notes

- Start with an empty cart and add one copy each of Kind of Blue ($28.00) and Blue Train ($32.00). The starting subtotal should be $60.00.
- In the cart, increase Kind of Blue to two copies. Its line total should become $56.00, Blue Train’s line total should stay at $32.00, and the subtotal should rise to $88.00.
- Compare the line totals with the Subtotal in the order summary before applying any promo code.
