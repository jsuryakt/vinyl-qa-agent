# QA run — Out-of-stock records must be visible but not purchasable

**Verdict: FAIL**

AC-2: On the out-of-stock product page for 'Bitches Brew', the 'Add to cart' button is enabled (S1 Step 3 line 47, S1 Step 5 line 47), and after clicking it, the cart increases to 1 item (S1 Step 5 line 15, S1 Step 6 line 35), showing the product was added. This violates the requirement that the button must be disabled and must not add anything to the cart.

- Issue: #103
- Target: `http://127.0.0.1:51258/?demo=bug-oos`
- Executor: `openai/gpt-4.1` · Judge: `gpt-4.1`
- Evidence source: model-driven
- Started: 2026-12-02T02:53:29.352Z

## Acceptance criteria

| Criterion | Verdict | Browser evidence |
| --- | --- | --- |
| AC-1 · Out-of-stock records must show an "Out of stock" badge on the catalog card and on the product page. | **PASS** | S1 step 1, line 113 · `- generic [ref=e108]: Out of stock`<br>S1 step 1, line 152 · `- generic [ref=e147]: Out of stock`<br>S1 step 3, line 40 · `- definition [ref=e175]: Out of stock` |
| AC-2 · On an out-of-stock product page, the Add to cart button must be disabled and must not add anything to the cart. | **FAIL** | S1 step 3, line 47 · `- button "Add to cart" [ref=e182] [cursor=pointer]`<br>S1 step 5, line 47 · `- button "Add to cart" [active] [ref=e182] [cursor=pointer]`<br>S1 step 5, line 15 · `- generic "1 item in cart" [ref=e187]: "1"`<br>S1 step 6, line 35 · `- link "Bitches Brew by Miles Davis" [ref=e205] [cursor=pointer]:` |
| AC-3 · In-stock records must remain purchasable and must show an "In stock" badge. | **PASS** | S2 step 1, line 61 · `- generic [ref=e56]: In stock`<br>S2 step 1, line 74 · `- generic [ref=e69]: In stock`<br>S2 step 1, line 87 · `- generic [ref=e82]: In stock`<br>S2 step 1, line 100 · `- generic [ref=e95]: In stock`<br>S2 step 1, line 126 · `- generic [ref=e121]: In stock`<br>S2 step 1, line 139 · `- generic [ref=e134]: In stock`<br>S2 step 4, line 40 · `- definition [ref=e175]: In stock 9 left`<br>S2 step 6, line 47 · `- button "Add to cart" [active] [ref=e182] [cursor=pointer]` |

## Scenarios

- **S1** Out-of-stock records are visible, clearly marked, and not purchasable · completed in 7 steps (attempt 1) · Out-of-stock records ('Bitches Brew' and 'What's Going On') are visible in the catalog and clearly marked with an 'Out of stock' badge. However, on the 'Bitches Brew' product page, the Add to cart button is enabled and allows adding the out-of-stock item to the cart, which violates the acceptance criteria.
- **S2** In-stock records remain purchasable and clearly marked · completed in 8 steps (attempt 1) · Verified that in-stock records such as 'Kind of Blue' are clearly marked with an 'In stock' badge, the Add to cart button is enabled, and the record can be successfully added to the cart. All acceptance criteria for in-stock records are met.

## Findings

- Category: PRODUCT_BUG
- Suspected area: Out-of-stock add-to-cart logic
- AC-2: On the out-of-stock product page for 'Bitches Brew', the 'Add to cart' button is enabled (S1 Step 3 line 47, S1 Step 5 line 47), and after clicking it, the cart increases to 1 item (S1 Step 5 line 15, S1 Step 6 line 35), showing the product was added. This violates the requirement that the button must be disabled and must not add anything to the cart.

### Reproduction

1. Go to the catalog page and locate an out-of-stock record (e.g., 'Bitches Brew').
2. Click to view the product page for the out-of-stock record.
3. Observe that the 'Add to cart' button is enabled.
4. Click the 'Add to cart' button.
5. Observe that the item is added to the cart, violating the requirement that out-of-stock items cannot be added.

## Evidence

- [Actions and browser observations](./run.jsonl)
- [Sequential screenshots](./screenshots/)

- [S1-attempt1-step1-navigate](./screenshots/001-s1-attempt1-step1-navigate.png)
- [S1-attempt1-step3-click](./screenshots/002-s1-attempt1-step3-click.png)
- [S1-attempt1-step5-click](./screenshots/003-s1-attempt1-step5-click.png)
- [S1-attempt1-step6-click](./screenshots/004-s1-attempt1-step6-click.png)
- [S2-attempt1-step1-navigate](./screenshots/005-s2-attempt1-step1-navigate.png)
- [S2-attempt1-step4-click](./screenshots/006-s2-attempt1-step4-click.png)
- [S2-attempt1-step6-click](./screenshots/007-s2-attempt1-step6-click.png)
- [S2-attempt1-step7-click](./screenshots/008-s2-attempt1-step7-click.png)
