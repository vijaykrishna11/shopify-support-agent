import { DEFAULT_SETTINGS, extractPolicyFacts, type CheckContext, type OrderContext, type PolicyDocument } from "../src/index.js";

export const NOW = new Date("2026-12-01T15:00:00Z");

export const DOCS: PolicyDocument[] = [
  {
    id: "refund",
    kind: "refund",
    title: "Refund policy",
    body: `We have a 30-day return policy, which means you have 30 days after receiving your item to request a return.
Return shipping costs are the responsibility of the customer, unless the item arrived damaged.
Unfortunately, we cannot accept returns on sale items or gift cards.
If you are approved, you'll be automatically refunded on your original payment method within 5-10 business days.`,
  },
  {
    id: "shipping",
    kind: "shipping",
    title: "Shipping policy",
    body: `Orders are processed within 1-2 business days. Standard shipping within the United States takes 3-5 business days.
We offer free standard shipping on orders over $75.
We currently ship to the United States only.
Orders can be cancelled within 12 hours of being placed, as long as they have not shipped.`,
  },
];

export const FACTS = extractPolicyFacts(DOCS).facts;

export function order(o: Partial<OrderContext> = {}): OrderContext {
  return {
    name: "#1001",
    email: "a@example.com",
    createdAt: "2026-11-28T10:00:00Z",
    financialStatus: "paid",
    fulfillmentStatus: "unfulfilled",
    trackingNumbers: [],
    totalPrice: 50,
    currency: "USD",
    lineItems: [{ title: "Shirt", quantity: 1, tags: [] }],
    shippingCountry: "US",
    ...o,
  };
}

export function ctx(extra: Partial<CheckContext> = {}): CheckContext {
  return { facts: FACTS, docs: DOCS, store: { shopName: "Test Shop", country: "US", currency: "USD" }, settings: DEFAULT_SETTINGS, now: NOW, ...extra };
}
