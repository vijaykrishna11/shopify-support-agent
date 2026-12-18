# Grounded Support

A Shopify app that answers shoppers from the store's own catalog, policies and order status, and checks every refund, return and delivery promise against the store's written policy before the reply is sent. When the policy doesn't cover a question, it says so and hands the conversation to the merchant.

## How a reply is made

1. **Policy facts.** The store's refund and shipping policies are read from Shopify and turned into facts (return window, who pays return shipping, non-returnable items, delivery times, countries served and so on). Every fact keeps the exact sentence it came from and a confidence score. Facts that conflict, or that score low, wait for the merchant to confirm them.
2. **Order check.** Order questions need the order number and the email on the order. A wrong pair gets the same answer as a missing order, and three failed tries hand off to the merchant.
3. **Draft.** A free template drafter is the default. Paid plans can use Claude (set `ANTHROPIC_API_KEY`).
4. **Promise guard.** Every sentence that promises something is pulled out and checked against the facts. Supported sentences go out as written. Unsupported ones are dropped and replaced with the policy's own words, or the whole conversation is handed off with a ticket.

## Repository

| path | what it is |
|---|---|
| `packages/core` | policy extraction, claim extraction, the guard, the agent pipeline, retrieval, drafters |
| `packages/evals` | eval cases (dev and held-out), the runner, CI thresholds and reports |
| `apps/shopify` | the Shopify app: admin screens, billing, app proxy chat endpoint, theme extension, compliance webhooks |

## Running it

```
npm install
npm run setup --workspace @grounded/shopify-app   # Prisma client and local SQLite
npm run typecheck
npm test
npm run eval            # writes packages/evals/reports/latest.md
npm run eval:ci         # fails if a gate in thresholds.json is missed
```

To run the app inside a development store, see [docs/LAUNCH.md](docs/LAUNCH.md).

## Evals

All stores, orders and cases are synthetic. Dev cases are tuned against. Each held-out set is committed before its first run and never tuned on; fixing against a held-out set's misses retires it into dev, and a fresh set replaces it. First-run reports for each held-out set are kept in `packages/evals/reports/`.
