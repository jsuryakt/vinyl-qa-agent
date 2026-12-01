---
title: "Smoke: standard shopper can complete a checkout"
number: 900
labels: ["ready-for-qa", "smoke", "external"]
target: https://www.saucedemo.com
demoMode: baseline
testData:
  username: standard_user
  password: secret_sauce
  firstName: Ada
  lastName: Lovelace
  postalCode: "94107"
---

## Context

Generality check for the autonomous QA agent: the same pipeline must be able to
test a third-party public application with no code changes, only a target URL
and credentials.

This is a read-only smoke test. Do not create more than one order.

## User story

As a returning shopper, I want to sign in, add one item to my cart, and complete
checkout, so that I know the purchase path works.

## Acceptance criteria

- **AC-1** — Signing in with username `standard_user` and password `secret_sauce` lands the shopper on the products page.
- **AC-2** — Adding the first product to the cart updates the cart badge to 1.
- **AC-3** — Completing checkout with valid delivery details shows the confirmation message "Thank you for your order!".

## Notes

- The site is public and shared; do not change account settings or passwords.
- If a cookie banner or any unexpected dialog appears, dismiss it and continue.
