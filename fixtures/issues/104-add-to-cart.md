---
title: "Add to cart from the product page"
number: 104
labels: ["ready-for-qa", "feature", "cart"]
target: http://localhost:4321
demoMode: relabel
---

## Context

We renamed some shopper-facing copy after usability testing. The cart flow
itself is unchanged, but the language moved from "cart" to "basket" in the
storefront. QA needs to confirm the buy path still works end to end without
relying on the old copy.

## User story

As a shopper, I want to open a record from the catalog and add it to my basket,
so that I can buy it.

## Acceptance criteria

- **AC-1** — Opening a record from the catalog must show that record's product page with its title, artist, and price.
- **AC-2** — Activating the add-to-cart control on the product page must add the record to the cart and confirm the addition to the shopper.
- **AC-3** — The cart page must list the added record and show a total greater than zero.

## Notes

- Copy may differ from older screenshots; test the behaviour, not the wording.
- No login is required.
