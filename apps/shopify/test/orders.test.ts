import { describe, expect, it } from "vitest";
import { orderSearchQuery, ShopifyOrderLookup, toOrderContext } from "../app/lib/orders.server";

const node = {
  name: "#1001",
  email: "Sam@Example.com",
  createdAt: "2026-11-20T10:00:00Z",
  cancelledAt: null,
  displayFinancialStatus: "PAID",
  displayFulfillmentStatus: "FULFILLED",
  totalPriceSet: { shopMoney: { amount: "84.00", currencyCode: "USD" } },
  shippingAddress: { countryCodeV2: "US" },
  lineItems: { nodes: [{ title: "Mug", quantity: 2, product: { tags: ["final-sale"], productType: "Kitchen" } }] },
  fulfillments: [{ createdAt: "2026-11-21T10:00:00Z", deliveredAt: null, estimatedDeliveryAt: null, inTransitAt: "2026-11-22T10:00:00Z", displayStatus: "IN_TRANSIT", trackingInfo: [{ number: "1Z999", url: "https://example.com/t/1Z999", company: "UPS" }] }],
};

const fakeAdmin = (nodes: unknown[]) => ({
  calls: [] as unknown[],
  async graphql(_q: string, opts?: { variables?: Record<string, unknown> }) {
    this.calls.push(opts?.variables);
    return new Response(JSON.stringify({ data: { orders: { nodes } } }));
  },
});

describe("order lookup", () => {
  it("builds a search that can't be widened", () => {
    expect(orderSearchQuery("1001")).toBe("name:#1001");
    expect(orderSearchQuery("#1001 OR email:*")).toBe("name:#1001ORemail");
    expect(orderSearchQuery("abc")).toBeNull();
  });
  it("maps Shopify fields", () => {
    const o = toOrderContext(node);
    expect(o.fulfillmentStatus).toBe("in_transit");
    expect(o.trackingNumbers).toEqual(["1Z999"]);
    expect(o.carrier).toBe("UPS");
    expect(o.totalPrice).toBe(84);
    expect(o.lineItems[0]?.tags).toEqual(["final-sale"]);
  });
  it("returns the order only when the email matches too", async () => {
    expect(await new ShopifyOrderLookup(fakeAdmin([node])).findOrder("#1001", "sam@example.com")).not.toBeNull();
    expect(await new ShopifyOrderLookup(fakeAdmin([node])).findOrder("#1001", "someone@else.com")).toBeNull();
    expect(await new ShopifyOrderLookup(fakeAdmin([{ ...node, name: "#10011" }])).findOrder("#1001", "sam@example.com")).toBeNull();
    expect(await new ShopifyOrderLookup(fakeAdmin([])).findOrder("#1001", "sam@example.com")).toBeNull();
  });
});
