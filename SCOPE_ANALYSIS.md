# Shopify Scopes Analysis for CartGain

## Current Configuration (source of truth)
`shopify.app.toml`, `shopify.app.custom.toml`, and `src/lib/shopify-oauth.ts` all request exactly:

```
read_orders,read_customers,read_products,write_discounts
```

`optional_scopes = []`. Do not add more without a concrete feature that needs it.

## Why each scope is needed
| Scope | Why it is required |
|---|---|
| read_orders | Detect confirmed purchases to attribute recovery and bargain deals; abandoned-checkout sweep. |
| read_customers | Identify the buyer contact for consent-gated recovery reminders. |
| read_products | Render product context/prices for the bargain widget and recommendations. |
| write_discounts | Mint the single-use retention/bargain discount code the shopper redeems. |

## Scopes deliberately NOT requested (App Store review)
These were flagged in review and are **not** part of the app:

- `read_all_orders` — App Store requirement 3.2.1. The app only reads recent orders for
  purchase attribution; it never needs the full historical order database. `read_orders`
  is sufficient.
- `write_customer_payment_methods`, `write_own_subscription_contracts` — Requirement 5.4.2.
  The app does not manage customer payment methods or subscription contracts. Paid plans use
  Shopify Billing (`appSubscriptionCreate`), which does not require these scopes.
- `write_payment_mandate` — Requirement 3.2.2. The app uses standard discount codes, not
  deferred payment mandates.
- `write_checkout_extensions_apis` — Requirement 3.2.3. The checkout UI extension only
  renders a consent/reminder block; it does not call checkout extension APIs.
- `read_checkout_extensions_chat` — Requirement 3.2.5. The app does not run a checkout chat.

If any of these are ever needed for a real feature, add them only then and provide evidence
to Shopify.

## Webhooks
checkouts/create, checkouts/update, carts/update, orders/create, orders/paid,
orders/cancelled, refunds/create, customers/create, customers/update, app/uninstalled,
app_subscriptions/update + compliance webhooks. Declared in the TOML configs; the runtime
never creates webhooks.

## Themes/Script Tags
Theme App Extensions (`extensions/storefront-bargain/`) are used, so `write_script_tags`
and `read_themes`/`write_themes` are not needed.

## Note on already-granted scopes
When access scopes are reduced in the TOML, already-installed stores keep their previously
granted scopes until the merchant **reinstalls** the app. Release the reduced-scope version,
then reinstall on the dev/test store so the grant shrinks to the minimal set before review.
