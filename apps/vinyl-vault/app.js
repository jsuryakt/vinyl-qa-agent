/**
 * Vinyl Vault — a deliberately small storefront used as the target application
 * for the autonomous QA agent.
 *
 * Design notes for QA:
 *  - No data-testid / id-based test hooks. Everything is reachable through
 *    accessible roles and names, so a semantic agent can drive it the way a
 *    screen-reader user would.
 *  - `?demo=` (or the DEMO_MODE env var) seeds realistic regressions:
 *      bug-oos      → out-of-stock items can still be added to the cart
 *      bug-quantity → cart subtotal ignores quantity (uses unit price once)
 *      relabel      → "Add to cart" becomes "Add to basket" (self-healing demo)
 */

const MODE = window.__DEMO_MODE__ ?? 'baseline';
const DEMO_QUERY = MODE !== 'baseline' || new URLSearchParams(location.search).get('demo') === 'baseline'
  ? `?demo=${MODE}`
  : '';

const BUG_OOS = MODE === 'bug-oos';
const BUG_QTY = MODE === 'bug-quantity';
const RELABEL = MODE === 'relabel';

const LABELS = {
  addToCart: RELABEL ? 'Add to basket' : 'Add to cart',
  cart: RELABEL ? 'Basket' : 'Cart',
  cartTitle: RELABEL ? 'Your basket' : 'Your cart',
  emptyCart: RELABEL ? 'Your basket is empty' : 'Your cart is empty',
};

const FREE_SHIPPING_AT = 75;
const SHIPPING_FLAT = 6.99;
const MAX_QTY = 5;

/** @type {Array<{slug:string,title:string,artist:string,year:number,price:number,genre:string,inStock:boolean,stock:number,color:string,initials:string,blurb:string}>} */
const PRODUCTS = [
  {
    slug: 'blue-train',
    title: 'Blue Train',
    artist: 'John Coltrane',
    year: 1958,
    price: 32,
    genre: 'Hard bop',
    inStock: true,
    stock: 4,
    color: '#1f3b63',
    initials: 'BT',
    blurb: 'The one where the horn section sounds like a freight train leaving the station.',
  },
  {
    slug: 'kind-of-blue',
    title: 'Kind of Blue',
    artist: 'Miles Davis',
    year: 1959,
    price: 28,
    genre: 'Modal jazz',
    inStock: true,
    stock: 9,
    color: '#20465b',
    initials: 'KB',
    blurb: 'Recorded in two sessions, argued about for six decades. Still the best-selling jazz record.',
  },
  {
    slug: 'abbey-road',
    title: 'Abbey Road',
    artist: 'The Beatles',
    year: 1969,
    price: 30,
    genre: 'Rock',
    inStock: true,
    stock: 6,
    color: '#5a5f68',
    initials: 'AR',
    blurb: 'Side two is a medley and the cover is a traffic hazard. Both facts remain true.',
  },
  {
    slug: 'rumours',
    title: 'Rumours',
    artist: 'Fleetwood Mac',
    year: 1977,
    price: 26,
    genre: 'Soft rock',
    inStock: true,
    stock: 11,
    color: '#8a6a3f',
    initials: 'RM',
    blurb: 'A band breaking up in real time, with harmonies. Sold eleven million copies anyway.',
  },
  {
    slug: 'bitches-brew',
    title: 'Bitches Brew',
    artist: 'Miles Davis',
    year: 1970,
    price: 34,
    genre: 'Fusion',
    inStock: false,
    stock: 0,
    color: '#3d2f4a',
    initials: 'BB',
    blurb: 'Two records, two producers, no chords to speak of. The reissue is out of stock.',
  },
  {
    slug: 'the-wall',
    title: 'The Wall',
    artist: 'Pink Floyd',
    year: 1979,
    price: 31,
    genre: 'Progressive rock',
    inStock: true,
    stock: 3,
    color: '#7a3b34',
    initials: 'TW',
    blurb: 'A double album about a wall, which is somehow not the strangest thing about it.',
  },
  {
    slug: 'purple-rain',
    title: 'Purple Rain',
    artist: 'Prince',
    year: 1984,
    price: 29,
    genre: 'Pop',
    inStock: true,
    stock: 7,
    color: '#4b2a5e',
    initials: 'PR',
    blurb: 'Half soundtrack, half statement. The pressing is as purple as advertised.',
  },
  {
    slug: 'whats-going-on',
    title: "What's Going On",
    artist: 'Marvin Gaye',
    year: 1971,
    price: 27,
    genre: 'Soul',
    inStock: false,
    stock: 0,
    color: '#3f5a45',
    initials: 'WG',
    blurb: 'A Motown record that Motown did not want to release. Everyone was wrong but Marvin.',
  },
];

/* ---------------------------------------------------------------- state */

const cart = {
  read() {
    try {
      const raw = sessionStorage.getItem('vv.cart');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((i) => isPurchasable(productOf(i.slug))) : [];
    } catch {
      return [];
    }
  },
  write(items) {
    sessionStorage.setItem('vv.cart', JSON.stringify(items));
  },
  clear() {
    sessionStorage.removeItem('vv.cart');
  },
};

const promo = {
  get() {
    return sessionStorage.getItem('vv.promo') === 'VINYL10';
  },
  set(applied) {
    if (applied) sessionStorage.setItem('vv.promo', 'VINYL10');
    else sessionStorage.removeItem('vv.promo');
  },
};

const productOf = (slug) => PRODUCTS.find((p) => p.slug === slug);

function isPurchasable(product) {
  return product !== undefined && (product.inStock || BUG_OOS);
}

function cartItems() {
  return cart.read().map((item) => {
    const product = productOf(item.slug);
    const qty = Math.max(1, Math.min(MAX_QTY, Number(item.qty) || 1));
    return { product, qty, lineTotal: product.price * qty };
  });
}

function pricing() {
  const items = cartItems();
  const subtotal = BUG_QTY
    ? items.reduce((sum, item) => sum + item.product.price, 0) // seeded regression
    : items.reduce((sum, item) => sum + item.lineTotal, 0);
  const discount = promo.get() ? round(subtotal * 0.1) : 0;
  const shipping = items.length === 0 || subtotal - discount >= FREE_SHIPPING_AT ? 0 : SHIPPING_FLAT;
  const total = round(subtotal - discount + shipping);
  return { items, subtotal: round(subtotal), discount: round(discount), shipping: round(shipping), total };
}

const round = (n) => Math.round(n * 100) / 100;
const money = (n) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
const itemCount = () => cart.read().reduce((sum, item) => sum + (Number(item.qty) || 1), 0);

/* ------------------------------------------------------------- rendering */

const app = document.querySelector('#main');
const toastEl = document.querySelector('[data-toast]');

function updateChrome() {
  const count = itemCount();
  document.querySelectorAll('[data-cart-count]').forEach((el) => {
    el.textContent = String(count);
    el.setAttribute('aria-label', `${count} ${count === 1 ? 'item' : 'items'} in cart`);
  });
}

function setTitle(page) {
  document.title = page ? `${page} · Vinyl Vault` : 'Vinyl Vault — records worth keeping';
}

function cover(product, size = 'card') {
  return `
    <div class="cover cover-${size}" style="--cover:${product.color}" aria-hidden="true">
      <span class="cover-disc"></span>
      <span class="cover-initials">${product.initials}</span>
      <span class="cover-year">${product.year}</span>
    </div>`;
}

function stockBadge(product) {
  if (!product.inStock) {
    return `<span class="badge badge-out">Out of stock</span>`;
  }
  return `<span class="badge badge-in">In stock</span>`;
}

function priceTag(product) {
  return `<span class="price">${money(product.price)}</span>`;
}

function renderCatalog() {
  setTitle(null);
  app.innerHTML = `
    <section class="hero">
      <div class="hero-copy">
        <p class="eyebrow">Est. 2019 · 1,200 pressings · one listening room</p>
        <h1>Records worth<br /><em>keeping.</em></h1>
        <p class="lede">
          Jazz, soul, and the records your parents refused to throw away. Every sleeve
          is graded by hand, every pressing is played before it hits the shelf.
        </p>
        <div class="hero-actions">
          <a class="button button-solid" href="#catalog" data-scroll-to="catalog">Browse the crates</a>
          <a class="button button-quiet" href="${routeUrl('/cart')}" data-link>View ${LABELS.cart.toLowerCase()}</a>
        </div>
      </div>
      <aside class="hero-card" aria-label="Now spinning">
        <p class="eyebrow">Now spinning</p>
        ${cover(PRODUCTS[0], 'hero')}
        <p class="hero-card-title">${PRODUCTS[0].title}</p>
        <p class="muted">${PRODUCTS[0].artist} · ${PRODUCTS[0].year}</p>
        <a class="text-link" href="${routeUrl(`/product/${PRODUCTS[0].slug}`)}" data-link>Listen to the details →</a>
      </aside>
    </section>

    <section class="catalog" id="catalog" aria-labelledby="catalog-heading">
      <div class="section-head">
        <h2 id="catalog-heading">The crates</h2>
        <p class="muted" data-result-count>${PRODUCTS.length} records</p>
      </div>

      <div class="search-row">
        <label for="search">Search records</label>
        <div class="search-field">
          <svg class="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>
          <input id="search" name="search" type="search" autocomplete="off"
                 placeholder="Title, artist, or genre" aria-describedby="search-hint" />
          <button class="button button-quiet button-small" type="button" data-action="clear-search" hidden>Clear</button>
        </div>
        <p class="hint" id="search-hint">Try “Coltrane”, “soul”, or “1979”.</p>
      </div>

      <ul class="record-grid" data-results aria-label="Records"></ul>
      <p class="empty" data-no-results hidden>No records match that search. Try a different artist or genre.</p>
    </section>`;

  renderResults('');
  const search = app.querySelector('#search');
  search.addEventListener('input', () => {
    renderResults(search.value);
    const clear = app.querySelector('[data-action="clear-search"]');
    clear.hidden = search.value.length === 0;
  });
  app.querySelector('[data-action="clear-search"]').addEventListener('click', () => {
    search.value = '';
    renderResults('');
    app.querySelector('[data-action="clear-search"]').hidden = true;
    search.focus();
  });
  updateChrome();
}

function renderResults(query) {
  const needle = query.trim().toLowerCase();
  const matches = PRODUCTS.filter((p) =>
    [p.title, p.artist, p.genre, String(p.year)].join(' ').toLowerCase().includes(needle),
  );
  const list = app.querySelector('[data-results]');
  const empty = app.querySelector('[data-no-results]');
  const count = app.querySelector('[data-result-count]');

  count.textContent = `${matches.length} ${matches.length === 1 ? 'record' : 'records'}`;
  empty.hidden = matches.length !== 0;
  list.hidden = matches.length === 0;

  list.innerHTML = matches
    .map(
      (p) => `
      <li>
        <article class="record">
          <a class="record-link" href="${routeUrl(`/product/${p.slug}`)}" data-link aria-label="${p.title} by ${p.artist}">
            ${cover(p)}
            <div class="record-meta">
              <h3>${p.title}</h3>
              <p class="muted">${p.artist}</p>
              <p class="record-foot">
                ${priceTag(p)}
                ${stockBadge(p)}
              </p>
            </div>
          </a>
        </article>
      </li>`,
    )
    .join('');
}

function renderProduct(slug) {
  const product = productOf(slug);
  if (!product) return renderNotFound();
  setTitle(product.title);

  const available = isPurchasable(product);
  const maxQty = Math.min(MAX_QTY, product.stock || MAX_QTY);

  app.innerHTML = `
    <nav class="crumbs" aria-label="Breadcrumb">
      <a href="${routeUrl('/')}" data-link>Catalog</a><span aria-hidden="true">/</span>
      <span aria-current="page">${product.title}</span>
    </nav>

    <section class="product">
      <div class="product-art">${cover(product, 'large')}</div>
      <div class="product-info">
        <p class="eyebrow">${product.genre} · ${product.year}</p>
        <h1>${product.title}</h1>
        <p class="product-artist">${product.artist}</p>
        <p class="lede">${product.blurb}</p>

        <dl class="specs">
          <div><dt>Format</dt><dd>180g vinyl LP</dd></div>
          <div><dt>Condition</dt><dd>Near mint sleeve</dd></div>
          <div><dt>Availability</dt><dd>${stockBadge(product)}${
            product.inStock ? ` <span class="muted">${product.stock} left</span>` : ''
          }</dd></div>
        </dl>

        <div class="buy-box">
          <p class="buy-price">${priceTag(product)}</p>
          <div class="qty" role="group" aria-label="Quantity">
            <button type="button" class="qty-btn" data-action="qty-dec" aria-label="Decrease quantity">−</button>
            <output class="qty-value" data-qty aria-live="polite">1</output>
            <button type="button" class="qty-btn" data-action="qty-inc" aria-label="Increase quantity">+</button>
          </div>
          <button
            type="button"
            class="button button-solid button-wide"
            data-action="add-to-cart"
            data-slug="${product.slug}"
            ${available ? '' : 'disabled aria-disabled="true"'}
          >${LABELS.addToCart}</button>
          <p class="hint" data-buy-hint>
            ${available ? 'Ships in 1–2 days. Free shipping over $75.' : 'This pressing is out of stock. Check back soon.'}
          </p>
        </div>

        <p class="product-cart-link">
          <a class="text-link" href="${routeUrl('/cart')}" data-link>Go to ${LABELS.cart.toLowerCase()} →</a>
        </p>
      </div>
    </section>`;

  let qty = 1;
  const qtyOut = app.querySelector('[data-qty]');
  const clamp = (n) => Math.max(1, Math.min(maxQty, n));

  app.querySelector('[data-action="qty-dec"]').addEventListener('click', () => {
    qty = clamp(qty - 1);
    qtyOut.textContent = String(qty);
  });
  app.querySelector('[data-action="qty-inc"]').addEventListener('click', () => {
    qty = clamp(qty + 1);
    qtyOut.textContent = String(qty);
  });

  app.querySelector('[data-action="add-to-cart"]').addEventListener('click', () => {
    if (!available) return;
    addToCart(product.slug, qty);
    toast(`Added ${qty} × ${product.title} to your ${LABELS.cart.toLowerCase()}.`);
    updateChrome();
  });

  updateChrome();
}

function addToCart(slug, qty) {
  const items = cart.read();
  const existing = items.find((i) => i.slug === slug);
  if (existing) existing.qty = Math.min(MAX_QTY, (Number(existing.qty) || 1) + qty);
  else items.push({ slug, qty });
  cart.write(items);
}

function renderCart() {
  setTitle(LABELS.cartTitle);
  const { items, subtotal, discount, shipping, total } = pricing();

  if (items.length === 0) {
    app.innerHTML = `
      <section class="empty-cart">
        <p class="eyebrow">Nothing here yet</p>
        <h1>${LABELS.emptyCart}</h1>
        <p class="lede">The crates are full. Start with something on the shelf.</p>
        <a class="button button-solid" href="${routeUrl('/')}" data-link>Browse the catalog</a>
      </section>`;
    updateChrome();
    return;
  }

  const remaining = Math.max(0, round(FREE_SHIPPING_AT - (subtotal - discount)));
  const progress = Math.min(100, Math.round(((subtotal - discount) / FREE_SHIPPING_AT) * 100));

  app.innerHTML = `
    <nav class="crumbs" aria-label="Breadcrumb">
      <a href="${routeUrl('/')}" data-link>Catalog</a><span aria-hidden="true">/</span>
      <span aria-current="page">${LABELS.cartTitle}</span>
    </nav>

    <section class="cart">
      <div class="cart-main">
        <div class="section-head">
          <h1>${LABELS.cartTitle}</h1>
          <p class="muted">${items.length} ${items.length === 1 ? 'title' : 'titles'}</p>
        </div>

        <div class="ship-meter">
          <p class="ship-copy" role="status">
            ${
              remaining > 0
                ? `Add <strong>${money(remaining)}</strong> more for free shipping.`
                : `<strong>Free shipping unlocked.</strong>`
            }
          </p>
          <div class="meter" role="progressbar" aria-label="Progress towards free shipping"
               aria-valuemin="0" aria-valuemax="${FREE_SHIPPING_AT}" aria-valuenow="${Math.min(
                 FREE_SHIPPING_AT,
                 subtotal - discount,
               )}">
            <span style="width:${progress}%"></span>
          </div>
        </div>

        <ul class="cart-list" aria-label="Items in cart">
          ${items
            .map(
              ({ product, qty, lineTotal }) => `
            <li class="cart-row">
              <a href="${routeUrl(`/product/${product.slug}`)}" data-link aria-label="${product.title} by ${product.artist}">
                ${cover(product, 'thumb')}
              </a>
              <div class="cart-item-copy">
                <h2><a href="${routeUrl(`/product/${product.slug}`)}" data-link>${product.title}</a></h2>
                <p class="muted">${product.artist} · ${product.year}</p>
                <p class="muted">${money(product.price)} each</p>
                <div class="cart-item-actions">
                  <div class="qty" role="group" aria-label="Quantity for ${product.title}">
                    <button type="button" class="qty-btn" data-action="cart-qty-dec" data-slug="${product.slug}"
                            aria-label="Decrease quantity of ${product.title}">−</button>
                    <output class="qty-value" aria-live="polite">${qty}</output>
                    <button type="button" class="qty-btn" data-action="cart-qty-inc" data-slug="${product.slug}"
                            aria-label="Increase quantity of ${product.title}">+</button>
                  </div>
                  <button type="button" class="text-link danger" data-action="remove" data-slug="${product.slug}"
                          aria-label="Remove ${product.title} from cart">Remove</button>
                </div>
              </div>
              <p class="line-total">${money(lineTotal)}</p>
            </li>`,
            )
            .join('')}
        </ul>

        <a class="text-link" href="${routeUrl('/')}" data-link>← Continue shopping</a>
      </div>

      <aside class="summary" aria-labelledby="summary-heading">
        <h2 id="summary-heading">Order summary</h2>

        <div class="promo">
          <label for="promo">Promo code</label>
          <div class="promo-row">
            <input id="promo" name="promo" type="text" autocomplete="off"
                   value="${promo.get() ? 'VINYL10' : ''}"
                   ${promo.get() ? 'readonly' : ''} aria-describedby="promo-hint" />
            <button class="button button-quiet button-small" type="button" data-action="apply-promo">
              ${promo.get() ? 'Remove' : 'Apply'}
            </button>
          </div>
          <p class="hint" id="promo-hint">${
            promo.get() ? 'VINYL10 applied — 10% off.' : 'Have a code from the newsletter?'
          }</p>
          <p class="error" role="alert" data-promo-error hidden></p>
        </div>

        <dl class="totals">
          <div><dt>Subtotal</dt><dd data-subtotal>${money(subtotal)}</dd></div>
          ${
            discount > 0
              ? `<div class="discount"><dt>Discount (VINYL10)</dt><dd data-discount>−${money(discount)}</dd></div>`
              : ''
          }
          <div><dt>Shipping</dt><dd data-shipping>${shipping === 0 ? 'Free' : money(shipping)}</dd></div>
          <div class="grand"><dt>Total</dt><dd data-total>${money(total)}</dd></div>
        </dl>

        <a class="button button-solid button-wide" href="${routeUrl('/checkout')}" data-link>Checkout</a>
        <p class="hint">Taxes calculated at the counter. This is a demo shop.</p>
      </aside>
    </section>`;

  app.querySelectorAll('[data-action="cart-qty-inc"]').forEach((btn) =>
    btn.addEventListener('click', () => changeQty(btn.dataset.slug, 1)),
  );
  app.querySelectorAll('[data-action="cart-qty-dec"]').forEach((btn) =>
    btn.addEventListener('click', () => changeQty(btn.dataset.slug, -1)),
  );
  app.querySelectorAll('[data-action="remove"]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const product = productOf(btn.dataset.slug);
      cart.write(cart.read().filter((i) => i.slug !== btn.dataset.slug));
      renderCart();
      if (product) toast(`${product.title} removed from your ${LABELS.cart.toLowerCase()}.`);
    }),
  );

  const promoBtn = app.querySelector('[data-action="apply-promo"]');
  promoBtn.addEventListener('click', () => {
    if (promo.get()) {
      promo.set(false);
      toast('Promo code removed.');
      renderCart();
      return;
    }
    const input = app.querySelector('#promo');
    const code = input.value.trim().toUpperCase();
    if (code === 'VINYL10') {
      promo.set(true);
      toast('Promo code applied: 10% off.');
      renderCart();
    } else {
      const error = app.querySelector('[data-promo-error]');
      error.textContent = `“${input.value.trim() || 'That code'}” isn't a valid promo code.`;
      error.hidden = false;
      input.setAttribute('aria-invalid', 'true');
    }
  });

  updateChrome();
}

function changeQty(slug, delta) {
  const items = cart.read();
  const item = items.find((i) => i.slug === slug);
  if (!item) return;
  item.qty = Math.max(1, Math.min(MAX_QTY, (Number(item.qty) || 1) + delta));
  cart.write(items);
  renderCart();
}

function renderCheckout() {
  setTitle('Checkout');
  const { items, subtotal, discount, shipping, total } = pricing();
  if (items.length === 0) {
    location.replace(routeUrl('/cart'));
    return;
  }

  app.innerHTML = `
    <nav class="crumbs" aria-label="Breadcrumb">
      <a href="${routeUrl('/')}" data-link>Catalog</a><span aria-hidden="true">/</span>
      <a href="${routeUrl('/cart')}" data-link>${LABELS.cartTitle}</a><span aria-hidden="true">/</span>
      <span aria-current="page">Checkout</span>
    </nav>

    <section class="checkout">
      <form class="checkout-form" novalidate data-checkout-form>
        <h1>Checkout</h1>
        <p class="lede">Two minutes, four fields, one very good record.</p>

        <fieldset>
          <legend>Contact</legend>
          <div class="field">
            <label for="name">Full name</label>
            <input id="name" name="name" type="text" autocomplete="name" required />
            <p class="error" role="alert" data-error-for="name" hidden></p>
          </div>
          <div class="field">
            <label for="email">Email</label>
            <input id="email" name="email" type="email" autocomplete="email" required
                   placeholder="you@example.com" />
            <p class="error" role="alert" data-error-for="email" hidden></p>
          </div>
        </fieldset>

        <fieldset>
          <legend>Delivery</legend>
          <div class="field">
            <label for="address">Street address</label>
            <input id="address" name="address" type="text" autocomplete="street-address" required />
            <p class="error" role="alert" data-error-for="address" hidden></p>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="city">City</label>
              <input id="city" name="city" type="text" autocomplete="address-level2" required />
              <p class="error" role="alert" data-error-for="city" hidden></p>
            </div>
            <div class="field">
              <label for="postal">Postal code</label>
              <input id="postal" name="postal" type="text" autocomplete="postal-code" required />
              <p class="error" role="alert" data-error-for="postal" hidden></p>
            </div>
          </div>
        </fieldset>

        <fieldset>
          <legend>Payment</legend>
          <div class="field">
            <label for="card">Card number</label>
            <input id="card" name="card" type="text" inputmode="numeric" autocomplete="cc-number"
                   placeholder="4242 4242 4242 4242" required />
            <p class="error" role="alert" data-error-for="card" hidden></p>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="expiry">Expiry</label>
              <input id="expiry" name="expiry" type="text" autocomplete="cc-exp" placeholder="MM/YY" required />
              <p class="error" role="alert" data-error-for="expiry" hidden></p>
            </div>
            <div class="field">
              <label for="cvc">Security code</label>
              <input id="cvc" name="cvc" type="text" inputmode="numeric" autocomplete="cc-csc" required />
              <p class="error" role="alert" data-error-for="cvc" hidden></p>
            </div>
          </div>
        </fieldset>

        <button class="button button-solid button-wide" type="submit">Place order — ${money(total)}</button>
        <p class="hint">No card is charged. Use any 16-digit number.</p>
      </form>

      <aside class="summary" aria-labelledby="checkout-summary">
        <h2 id="checkout-summary">In this order</h2>
        <ul class="mini-list">
          ${items
            .map(
              ({ product, qty, lineTotal }) => `
            <li>
              ${cover(product, 'thumb')}
              <div>
                <p class="mini-title">${product.title}</p>
                <p class="muted">${qty} × ${money(product.price)}</p>
              </div>
              <p class="line-total">${money(lineTotal)}</p>
            </li>`,
            )
            .join('')}
        </ul>
        <dl class="totals">
          <div><dt>Subtotal</dt><dd>${money(subtotal)}</dd></div>
          ${discount > 0 ? `<div class="discount"><dt>Discount</dt><dd>−${money(discount)}</dd></div>` : ''}
          <div><dt>Shipping</dt><dd>${shipping === 0 ? 'Free' : money(shipping)}</dd></div>
          <div class="grand"><dt>Total</dt><dd>${money(total)}</dd></div>
        </dl>
      </aside>
    </section>`;

  const form = app.querySelector('[data-checkout-form]');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const errors = validate(values);
    form.querySelectorAll('[data-error-for]').forEach((el) => {
      el.hidden = true;
      el.textContent = '';
    });
    form.querySelectorAll('input').forEach((el) => el.removeAttribute('aria-invalid'));

    const entries = Object.entries(errors);
    if (entries.length > 0) {
      for (const [field, message] of entries) {
        const el = form.querySelector(`[data-error-for="${field}"]`);
        if (el) {
          el.textContent = message;
          el.hidden = false;
        }
        form.querySelector(`#${field}`)?.setAttribute('aria-invalid', 'true');
      }
      const first = form.querySelector(`#${entries[0][0]}`);
      first?.focus();
      toast('Please fix the highlighted fields.');
      return;
    }

    const order = {
      id: `VV-${Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('')}`,
      items: items.map(({ product, qty, lineTotal }) => ({
        title: product.title,
        artist: product.artist,
        qty,
        lineTotal,
      })),
      subtotal,
      discount,
      shipping,
      total,
      name: String(values.name ?? ''),
      email: String(values.email ?? ''),
      placedAt: new Date().toISOString(),
    };
    sessionStorage.setItem('vv.order', JSON.stringify(order));
    cart.clear();
    promo.set(false);
    navigate(routeUrl('/confirmation'));
  });
}

function validate(values) {
  const errors = {};
  const text = (key) => String(values[key] ?? '').trim();
  if (text('name').length < 2) errors.name = 'Enter the name for the delivery.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text('email')))
    errors.email = 'Enter a valid email address, for example you@example.com.';
  if (text('address').length < 4) errors.address = 'Enter a street address.';
  if (text('city').length < 2) errors.city = 'Enter a city.';
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]{2,9}$/.test(text('postal')))
    errors.postal = 'Enter a valid postal code.';
  if (!/^\d{16}$/.test(text('card').replace(/\s+/g, '')))
    errors.card = 'Enter a 16-digit card number.';
  if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(text('expiry'))) errors.expiry = 'Use MM/YY.';
  if (!/^\d{3,4}$/.test(text('cvc'))) errors.cvc = 'Enter the 3-digit security code.';
  return errors;
}

function renderConfirmation() {
  setTitle('Order confirmed');
  let order = null;
  try {
    order = JSON.parse(sessionStorage.getItem('vv.order') ?? 'null');
  } catch {
    order = null;
  }
  if (!order) {
    location.replace(routeUrl('/'));
    return;
  }

  app.innerHTML = `
    <section class="confirmation">
      <p class="eyebrow">Thank you${order.name ? `, ${order.name.split(' ')[0]}` : ''}</p>
      <h1>Order confirmed</h1>
      <p class="lede">A receipt is on its way to ${order.email}. We'll pack it with care.</p>
      <p class="order-id">Order <strong>${order.id}</strong></p>

      <div class="confirmation-grid">
        <div>
          <h2>What's coming</h2>
          <ul class="mini-list">
            ${order.items
              .map(
                (item) => `
              <li>
                <div>
                  <p class="mini-title">${item.title}</p>
                  <p class="muted">${item.artist} · ${item.qty} ×</p>
                </div>
                <p class="line-total">${money(item.lineTotal)}</p>
              </li>`,
              )
              .join('')}
          </ul>
        </div>
        <div>
          <h2>Total paid</h2>
          <dl class="totals">
            <div><dt>Subtotal</dt><dd>${money(order.subtotal)}</dd></div>
            ${order.discount > 0 ? `<div class="discount"><dt>Discount</dt><dd>−${money(order.discount)}</dd></div>` : ''}
            <div><dt>Shipping</dt><dd>${order.shipping === 0 ? 'Free' : money(order.shipping)}</dd></div>
            <div class="grand"><dt>Total</dt><dd>${money(order.total)}</dd></div>
          </dl>
          <a class="button button-quiet button-wide" href="${routeUrl('/')}" data-link>Keep digging</a>
        </div>
      </div>
    </section>`;
  updateChrome();
}

function renderNotFound() {
  setTitle('Not found');
  app.innerHTML = `
    <section class="empty-cart">
      <p class="eyebrow">404</p>
      <h1>That record isn't in the crates</h1>
      <p class="lede">The link may be out of date, or the pressing sold out and moved to the archive.</p>
      <a class="button button-solid" href="${routeUrl('/')}" data-link>Back to the catalog</a>
    </section>`;
  updateChrome();
}

/* ---------------------------------------------------------------- toast */

let toastTimer;
function toast(message) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.hidden = false;
  toastEl.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('is-visible');
    toastEl.hidden = true;
  }, 4000);
}

/* --------------------------------------------------------------- router */

function routeUrl(path) {
  return path + DEMO_QUERY;
}

function render(pathname) {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return renderCatalog();
  if (path === '/cart') return renderCart();
  if (path === '/checkout') return renderCheckout();
  if (path === '/confirmation') return renderConfirmation();
  if (path.startsWith('/product/')) return renderProduct(path.slice('/product/'.length));
  return renderNotFound();
}

function navigate(path) {
  if (path === location.pathname + location.search) return;
  history.pushState({}, '', path);
  render(location.pathname);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

document.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-link]');
  if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) {
    event.preventDefault();
    navigate(link.getAttribute('href'));
    return;
  }
  const scrollTo = event.target.closest('[data-scroll-to]');
  if (scrollTo) {
    event.preventDefault();
    document.getElementById(scrollTo.dataset.scrollTo)?.scrollIntoView({ behavior: 'smooth' });
  }
});

window.addEventListener('popstate', () => render(location.pathname));

for (const link of document.querySelectorAll('header a[data-link]')) {
  link.setAttribute('href', routeUrl(link.getAttribute('href')));
}
render(location.pathname);
