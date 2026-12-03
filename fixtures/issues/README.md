# Issue fixtures

| Fixture | Target | Expected verdict |
| --- | --- | --- |
| [#102 · Cart quantities and promo](102-cart-quantity.md) | Vinyl Vault in `baseline` mode | PASS |
| [#103 · Out-of-stock records](103-out-of-stock.md) | Vinyl Vault in `bug-oos` mode | FAIL on AC-2 |
| [#104 · Basket copy change](104-add-to-cart.md) | Vinyl Vault in `relabel` mode | PASS |
| [#105 · Cart quantity subtotal](105-cart-quantity-subtotal.md) | Vinyl Vault in `bug-quantity` mode | FAIL on AC-2 |
| [#900 · Public demo checkout](900-saucedemo-checkout.md) | SauceDemo | PASS |

To write a fixture, start with one of these files. The optional frontmatter can supply `title`, `number`, `labels`, `target`, `demoMode`, and a `testData` map of public or synthetic values. Under `## Acceptance criteria`, write a separate entry for each observable requirement and give it a unique ID such as `AC-1`.

```md
## Acceptance criteria

- **AC-1** — Opening a record shows its title, artist, and price.
```

To run a local fixture, start Vinyl Vault with `npm run app`. In a second terminal at the repository root, run the following with your model provider configured in `.env`.

```sh
npm run qa -- --issue fixtures/issues/104-add-to-cart.md --headed
```

Use `npm run demo -- --only 104` to let the demo start and stop the storefront. For GitHub issues, see the [label and target setup](../../README.md#run-automatically-on-github).
