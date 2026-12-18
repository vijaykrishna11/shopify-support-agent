# From this repo to the Shopify App Store

The steps marked **(you)** need your own accounts, terms or money. Everything else is already in the repo.

## 1. Run it in a development store (free)

1. **(you)** Create a Shopify Partner account at partners.shopify.com. Sign-up is free and needs no card. You accept Shopify's Partner Program Agreement here.
2. **(you)** In the Partner Dashboard, open **Stores** and create a **development store**. Add a few products and fill in **Settings > Policies** (refund and shipping policy), since the app reads those.
3. Install the Shopify CLI: `npm install -g @shopify/cli@latest`.
4. In `apps/shopify`, copy `.env.example` to `.env` (leave the keys empty for now), then run `npm run config:link`. Sign in when it asks and choose **Create a new app**. This fills in `client_id` in `shopify.app.toml`.
5. Run `npm run dev` and pick your development store. The CLI opens a tunnel and updates the app URLs, including the app proxy at `/apps/support`.
6. In the admin, open the app. On **Policies**, review any facts marked for review. On **Check**, read the pre-launch report and try a few messages. On **Settings**, add a support email and turn the chat on.
7. In the theme editor, open **App embeds** and turn on **Support chat**.

## 2. Before the first real store

- **(you)** In the Partner Dashboard, request **protected customer data** access for the app (order, name and email fields). Order lookups won't return customer data in a live store without it. Describe the use as order-status answers for the shopper who owns the order.
- Shopify gives the `read_orders` scope the last 60 days of orders. Reading older ones needs the `read_all_orders` scope, which Shopify approves separately.
- **(you)** Decide prices. `app/lib/plans.ts` has placeholders: Free (50 conversations a month, no AI), Starter at $29 and Growth at $79, each with a 14-day trial.
- **(you, paid)** Claude drafting needs an Anthropic API key in `ANTHROPIC_API_KEY`. Without it the template drafter is used on every plan.
- **(you, may be paid)** Host the app (any Node 22 host) and move from SQLite to a hosted database: change the `provider` and `url` in `apps/shopify/prisma/schema.prisma` (for example PostgreSQL with `url = env("DATABASE_URL")`), make a fresh migration, then run `npx prisma migrate deploy`. Set `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL` and `SCOPES`, then `npm run deploy` to push the app config and theme extension.
- Billing runs in test mode until `NODE_ENV=production` and `SHOPIFY_BILLING_LIVE=true` are both set.

## 3. App Store review

- **(you)** Write a privacy policy and support contact, and fill in the listing: name, description, screenshots, pricing, and a test account for reviewers.
- **(you)** Submit the app in the Partner Dashboard. Shopify checks install and uninstall, billing, the compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`, all handled in `app/routes/webhooks.*`), performance and the listing.
