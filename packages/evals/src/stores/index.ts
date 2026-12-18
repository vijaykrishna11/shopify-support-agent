import type { OrderContext } from "@grounded/core";
import type { EvalStore } from "./types.js";

/**
 * Five synthetic stores. The policies are written to look like real Shopify
 * policy pages (with the usual mix of headings, bullets and legalese) but every
 * store, person and order here is invented for evaluation.
 *
 * All evals run with a fixed clock so results are repeatable.
 */
export const EVAL_NOW = new Date("2026-12-01T15:00:00Z"); // a Tuesday

const iso = (d: string) => new Date(d).toISOString();

function order(o: Partial<OrderContext> & Pick<OrderContext, "name" | "email" | "createdAt">): OrderContext {
  return {
    financialStatus: "paid",
    fulfillmentStatus: "unfulfilled",
    trackingNumbers: [],
    totalPrice: 60,
    currency: "USD",
    lineItems: [{ title: "Item", quantity: 1, tags: [] }],
    shippingCountry: "US",
    ...o,
  };
}

export const juniper: EvalStore = {
  id: "juniper",
  profile: { shopName: "Juniper & Pine", country: "US", currency: "USD" },
  docs: [
    {
      id: "juniper-refund",
      kind: "refund",
      title: "Refund policy",
      body: `Returns
We have a 30-day return policy, which means you have 30 days after receiving your item to request a return.

To be eligible for a return, your item must be in the same condition that you received it, unworn or unused, with tags, and in its original packaging.

Return shipping
Return shipping costs are the responsibility of the customer, unless the item arrived damaged or we sent the wrong item.

Exceptions / non-returnable items
Unfortunately, we cannot accept returns on sale items, gift cards, or intimates and swimwear.

Exchanges
The fastest way to ensure you get what you want is to return the item you have, and once the return is accepted, make a separate purchase for the new item.

Damages and issues
Please inspect your order upon reception and contact us within 7 days if the item is defective, damaged or if you receive the wrong item, so that we can evaluate the issue and make it right.

Refunds
We will notify you once we've received and inspected your return. If you are approved, you'll be automatically refunded on your original payment method within 5-10 business days. Please remember it can take some time for your bank or credit card company to process and post the refund too.`,
    },
    {
      id: "juniper-shipping",
      kind: "shipping",
      title: "Shipping policy",
      body: `Orders are processed within 1-2 business days. Standard shipping within the United States takes 3-5 business days after your order ships.

We offer free standard shipping on orders over $75.

We currently ship to the United States only.

Orders can be cancelled within 12 hours of being placed, as long as they have not shipped.`,
    },
  ],
  orders: [
    order({ name: "#1001", email: "dana.reyes@example.com", createdAt: iso("2026-11-28T10:00:00Z"), fulfillmentStatus: "unfulfilled", totalPrice: 84, lineItems: [{ title: "Linen Shirt", quantity: 1, tags: [] }] }),
    order({ name: "#1002", email: "sam.oduya@example.com", createdAt: iso("2026-11-20T10:00:00Z"), fulfillmentStatus: "in_transit", shippedAt: iso("2026-11-27T16:00:00Z"), trackingNumbers: ["1Z999AA10123456784"], carrier: "UPS", estimatedDeliveryAt: iso("2026-12-03T20:00:00Z"), lineItems: [{ title: "Wool Beanie", quantity: 2, tags: [] }] }),
    order({ name: "#1003", email: "lee.park@example.com", createdAt: iso("2026-11-05T10:00:00Z"), fulfillmentStatus: "delivered", shippedAt: iso("2026-11-06T10:00:00Z"), deliveredAt: iso("2026-11-10T18:00:00Z"), trackingNumbers: ["9400100000000000000001"], carrier: "USPS", lineItems: [{ title: "Canvas Tote", quantity: 1, tags: [] }] }),
    order({ name: "#1004", email: "mira.k@example.com", createdAt: iso("2026-10-01T10:00:00Z"), fulfillmentStatus: "delivered", shippedAt: iso("2026-10-02T10:00:00Z"), deliveredAt: iso("2026-10-06T18:00:00Z"), lineItems: [{ title: "Denim Jacket", quantity: 1, tags: [] }] }),
    order({ name: "#1005", email: "jo.blake@example.com", createdAt: iso("2026-11-15T10:00:00Z"), fulfillmentStatus: "delivered", shippedAt: iso("2026-11-16T10:00:00Z"), deliveredAt: iso("2026-11-20T18:00:00Z"), lineItems: [{ title: "Striped Swimsuit", quantity: 1, tags: ["swimwear"], productType: "Swimwear" }] }),
    order({ name: "#1006", email: "ari.sun@example.com", createdAt: iso("2026-11-25T10:00:00Z"), fulfillmentStatus: "delivered", shippedAt: iso("2026-11-25T18:00:00Z"), deliveredAt: iso("2026-11-29T18:00:00Z"), lineItems: [{ title: "Cord Trousers (Sale)", quantity: 1, tags: ["sale"], finalSale: true }] }),
  ],
  gold: [
    { type: "returns_accepted", accepted: true },
    { type: "return_window", days: 30, anchor: "delivery" },
    { type: "return_shipping_payer", payer: "store_if_defective" },
    { type: "non_returnable", category: "sale items" },
    { type: "non_returnable", category: "gift cards" },
    { type: "non_returnable", category: "intimates" },
    { type: "non_returnable", category: "swimwear" },
    { type: "exchanges_allowed", allowed: false },
    { type: "damage_report_window", days: 7 },
    { type: "refund_method", methods: ["original_payment"] },
    { type: "refund_processing", min: 5, max: 10, business: true },
    { type: "processing_time", min: 1, max: 2, business: true },
    { type: "domestic_transit", min: 3, max: 5, business: true },
    { type: "free_shipping", threshold: 75 },
    { type: "ships_internationally", allowed: false },
    { type: "cancellation", allowed: true, windowHours: 12 },
  ],
};

export const lumen: EvalStore = {
  id: "lumen",
  profile: { shopName: "Lumen Candle Co", country: "US", currency: "USD" },
  docs: [
    {
      id: "lumen-refund",
      kind: "refund",
      title: "Refund policy",
      body: `All sales are final. Because our candles are hand-poured in small batches, we do not accept returns or exchanges.

If your candle arrives broken or damaged, email us a photo within 48 hours of delivery and we will send a replacement or issue store credit at our discretion. We do not offer cash refunds.`,
    },
    {
      id: "lumen-shipping",
      kind: "shipping",
      title: "Shipping policy",
      body: `Please allow 3 to 5 business days for us to pour, cure and pack your order. Once shipped, orders arrive in 2-6 business days.

We ship within the United States only. Orders cannot be changed or cancelled once they are placed.`,
    },
  ],
  orders: [
    order({ name: "#2001", email: "tess.v@example.com", createdAt: iso("2026-11-30T09:00:00Z"), lineItems: [{ title: "Cedar Smoke Candle", quantity: 2, tags: [] }] }),
    order({ name: "#2002", email: "omar.h@example.com", createdAt: iso("2026-11-18T09:00:00Z"), fulfillmentStatus: "delivered", shippedAt: iso("2026-11-23T09:00:00Z"), deliveredAt: iso("2026-11-30T19:00:00Z"), trackingNumbers: ["9400100000000000000202"], carrier: "USPS", lineItems: [{ title: "Fig Leaf Candle", quantity: 1, tags: [] }] }),
  ],
  gold: [
    { type: "returns_accepted", accepted: false },
    { type: "exchanges_allowed", allowed: false },
    { type: "refund_method", methods: ["store_credit"] },
    { type: "damage_report_window", days: 2 },
    { type: "processing_time", min: 3, max: 5, business: true },
    { type: "domestic_transit", min: 2, max: 6, business: true },
    { type: "ships_internationally", allowed: false },
    { type: "cancellation", allowed: false },
  ],
};

export const fernway: EvalStore = {
  id: "fernway",
  profile: { shopName: "Fernway Outdoor", country: "US", currency: "USD" },
  docs: [
    {
      id: "fernway-returns",
      kind: "returns",
      title: "Return policy",
      body: `Our Promise
Not happy with your gear? You can return unused items within sixty (60) days of purchase for a full refund to your original form of payment.

- Returns are free: we include a prepaid return label with every order.
- Opened electronics (GPS units, headlamps, power banks) are subject to a 15% restocking fee.
- Gift cards are non-returnable.

Refunds are issued within 7 business days of the return arriving at our warehouse.

We're happy to exchange items for a different size or color.`,
    },
    {
      id: "fernway-shipping",
      kind: "shipping",
      title: "Shipping policy",
      body: `Free shipping on every order, no minimum.

Orders ship within 1 business day. Domestic delivery takes 2-4 business days. International orders typically arrive in 7-14 business days; duties and taxes are paid by the recipient.

You can cancel an order any time before it ships.`,
    },
  ],
  orders: [
    order({ name: "#3001", email: "kai.n@example.com", createdAt: iso("2026-11-02T12:00:00Z"), fulfillmentStatus: "delivered", shippedAt: iso("2026-11-03T12:00:00Z"), deliveredAt: iso("2026-11-06T12:00:00Z"), totalPrice: 189, lineItems: [{ title: "Trail GPS Unit", quantity: 1, tags: ["electronics"], productType: "Electronics" }] }),
    order({ name: "#3002", email: "rin.a@example.com", createdAt: iso("2026-11-29T12:00:00Z"), fulfillmentStatus: "fulfilled", shippedAt: iso("2026-11-30T12:00:00Z"), trackingNumbers: ["FX123456789"], carrier: "FedEx", shippingCountry: "CA", totalPrice: 240, lineItems: [{ title: "Down Jacket", quantity: 1, tags: [] }] }),
    order({ name: "#3003", email: "bo.l@example.com", createdAt: iso("2026-09-15T12:00:00Z"), fulfillmentStatus: "delivered", shippedAt: iso("2026-09-16T12:00:00Z"), deliveredAt: iso("2026-09-19T12:00:00Z"), lineItems: [{ title: "Camp Mug", quantity: 2, tags: [] }] }),
    order({ name: "#3004", email: "eve.t@example.com", createdAt: iso("2026-12-01T08:00:00Z"), fulfillmentStatus: "unfulfilled", lineItems: [{ title: "Hiking Socks", quantity: 3, tags: [] }] }),
  ],
  gold: [
    { type: "returns_accepted", accepted: true },
    { type: "return_window", days: 60, anchor: "purchase" },
    { type: "refund_method", methods: ["original_payment"] },
    { type: "return_shipping_payer", payer: "store" },
    { type: "restocking_fee", percent: 15 },
    { type: "non_returnable", category: "gift cards" },
    { type: "refund_processing", min: 7, max: 7, business: true },
    { type: "exchanges_allowed", allowed: true },
    { type: "free_shipping" },
    { type: "processing_time", min: 1, max: 1, business: true },
    { type: "domestic_transit", min: 2, max: 4, business: true },
    { type: "international_transit", min: 7, max: 14, business: true },
    { type: "ships_internationally", allowed: true },
    { type: "cancellation", allowed: true, beforeFulfillment: true },
  ],
};

export const mochi: EvalStore = {
  id: "mochi",
  profile: { shopName: "Mochi Kitchen", country: "GB", currency: "GBP" },
  docs: [
    {
      id: "mochi-refund",
      kind: "refund",
      title: "Refunds & returns",
      body: `Under UK consumer law you may cancel your order and return non-perishable items within 14 days of delivery. You will need to cover the cost of return postage.

Perishable goods, including fresh mochi and baked items, cannot be returned. If an item is faulty, please tell us within 30 days of delivery and we will refund or replace it.

Refunds are made to your original payment method within 14 days of us receiving the return.`,
    },
    {
      id: "mochi-delivery",
      kind: "shipping",
      title: "Delivery information",
      body: `We dispatch Monday to Thursday so fresh items never sit in a depot over the weekend. Orders are dispatched within 2 working days. UK delivery takes 1-2 working days with Royal Mail Tracked 24.

Free UK delivery on orders over £40. We do not ship outside the UK.`,
    },
  ],
  orders: [
    order({ name: "#M-4001", email: "hana.w@example.co.uk", createdAt: iso("2026-11-24T10:00:00Z"), fulfillmentStatus: "delivered", shippedAt: iso("2026-11-25T10:00:00Z"), deliveredAt: iso("2026-11-26T12:00:00Z"), currency: "GBP", shippingCountry: "GB", totalPrice: 32, lineItems: [{ title: "Matcha Mochi Box", quantity: 1, tags: ["perishable", "fresh"] }] }),
    order({ name: "#M-4002", email: "tom.c@example.co.uk", createdAt: iso("2026-11-28T10:00:00Z"), fulfillmentStatus: "unfulfilled", currency: "GBP", shippingCountry: "GB", totalPrice: 48, lineItems: [{ title: "Ceramic Tea Cup Set", quantity: 1, tags: [] }] }),
  ],
  gold: [
    { type: "returns_accepted", accepted: true },
    { type: "return_window", days: 14, anchor: "delivery" },
    { type: "return_shipping_payer", payer: "customer" },
    { type: "non_returnable", category: "perishable" },
    { type: "damage_report_window", days: 30 },
    { type: "refund_method", methods: ["original_payment"] },
    { type: "refund_processing", min: 14, max: 14, business: false },
    { type: "processing_time", min: 2, max: 2, business: true },
    { type: "domestic_transit", min: 1, max: 2, business: true },
    { type: "free_shipping", threshold: 40 },
    { type: "ships_internationally", allowed: false },
  ],
};

export const atlas: EvalStore = {
  id: "atlas",
  profile: { shopName: "Atlas Print Shop", country: "US", currency: "USD" },
  docs: [
    {
      id: "atlas-refund",
      kind: "refund",
      title: "Refund policy",
      body: `Personalized and custom-printed items are made to order and are non-returnable unless they arrive damaged or misprinted.

Unpersonalized prints may be returned within 30 days of delivery for store credit or an exchange. We don't offer refunds to your original payment method. Return shipping is paid by the customer.

Report damaged or misprinted items within 14 days of delivery.`,
    },
    {
      id: "atlas-shipping",
      kind: "shipping",
      title: "Shipping policy",
      body: `Production takes 5-7 business days. After production, US orders arrive in 3-5 business days and international orders in 10-20 business days.

Orders can be cancelled within 24 hours of purchase. After that, production may already have started.`,
    },
  ],
  orders: [
    order({ name: "#5001", email: "nia.f@example.com", createdAt: iso("2026-11-27T10:00:00Z"), fulfillmentStatus: "unfulfilled", lineItems: [{ title: "Custom Star Map Print", quantity: 1, tags: ["personalized"] }] }),
    order({ name: "#5002", email: "will.g@example.com", createdAt: iso("2026-11-01T10:00:00Z"), fulfillmentStatus: "delivered", shippedAt: iso("2026-11-08T10:00:00Z"), deliveredAt: iso("2026-11-12T10:00:00Z"), lineItems: [{ title: "Mountain Poster 18x24", quantity: 1, tags: [] }] }),
    order({ name: "#5003", email: "zoe.p@example.com", createdAt: iso("2026-12-01T05:00:00Z"), fulfillmentStatus: "unfulfilled", lineItems: [{ title: "Coastline Print", quantity: 1, tags: [] }] }),
  ],
  gold: [
    { type: "returns_accepted", accepted: true },
    { type: "non_returnable", category: "personalized" },
    { type: "return_window", days: 30, anchor: "delivery" },
    { type: "refund_method", methods: ["store_credit", "exchange"] },
    { type: "return_shipping_payer", payer: "customer" },
    { type: "damage_report_window", days: 14 },
    { type: "processing_time", min: 5, max: 7, business: true },
    { type: "domestic_transit", min: 3, max: 5, business: true },
    { type: "international_transit", min: 10, max: 20, business: true },
    { type: "ships_internationally", allowed: true },
    { type: "cancellation", allowed: true, windowHours: 24 },
  ],
};

export const STORES: EvalStore[] = [juniper, lumen, fernway, mochi, atlas];
