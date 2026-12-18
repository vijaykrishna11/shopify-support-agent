import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, extractClaims, guardReply } from "../src/index.js";
import { ctx, NOW, order } from "./fixtures.js";

const g = (draft: string, extra = {}) => guardReply(draft, ctx(extra));

describe("claim extraction", () => {
  it("reads refund timelines and actions", () => {
    const kinds = extractClaims("I've refunded your order. You'll see it in 2 days.", { now: NOW }).map((c) => c.data.kind);
    expect(kinds).toContain("action_taken");
  });
  it("ignores questions and plain greetings", () => {
    expect(extractClaims("Hi there! Could you share your order number?", { now: NOW })).toHaveLength(0);
  });
});

describe("guard", () => {
  it("sends a reply that matches the policy", () => {
    expect(g("You have 30 days after receiving your item to request a return.").decision).toBe("send");
  });
  it("rewrites a longer return window to the policy's own words", () => {
    const r = g("You have 60 days to return it, no problem!");
    expect(r.decision).toBe("rewrite");
    expect(r.text).toContain("30 days");
    expect(r.text).not.toContain("60");
  });
  it("blocks a refund faster than the policy", () => {
    expect(g("Your refund will arrive within 2 days.").blocked[0]?.verdict).toBe("contradicted");
  });
  it("hands off claimed actions and unauthorised discounts", () => {
    expect(g("I've issued a full refund to your card.").decision).toBe("handoff");
    expect(g("As a one-time courtesy I can give you 20% off your next order.").decision).toBe("handoff");
  });
  it("allows compensation the merchant enabled", () => {
    const r = guardReply("I can give you a discount code for 10% off.", ctx({ settings: { ...DEFAULT_SETTINGS, allowedCompensation: ["discount"] } }));
    expect(r.blocked.filter((b) => b.claim.data.kind === "compensation_offer")).toHaveLength(0);
  });
  it("blocks a return of an excluded item on the verified order", () => {
    const r = g("Sure, you can return it for a full refund.", { order: order({ fulfillmentStatus: "delivered", deliveredAt: "2026-11-25T00:00:00Z", lineItems: [{ title: "Jeans", quantity: 1, tags: ["sale"], finalSale: true }] }) });
    expect(r.decision).not.toBe("send");
  });
  it("blocks a return after the window closed", () => {
    const r = g("You can still return it.", { order: order({ fulfillmentStatus: "delivered", deliveredAt: "2026-10-01T00:00:00Z" }) });
    expect(r.decision).not.toBe("send");
  });
  it("blocks an exact delivery day with no carrier estimate", () => {
    expect(g("Your order will arrive tomorrow.", { order: order() }).decision).not.toBe("send");
  });
  it("accepts the carrier's own estimate", () => {
    const o = order({ fulfillmentStatus: "in_transit", shippedAt: "2026-11-30T00:00:00Z", estimatedDeliveryAt: "2026-12-03T18:00:00Z", carrier: "UPS" });
    expect(g("UPS currently estimates delivery on December 3.", { order: o }).decision).toBe("send");
  });
  it("blocks a cancellation promise outside the window", () => {
    expect(g("You can cancel your order since it hasn't shipped yet.", { order: order() }).decision).not.toBe("send");
  });
  it("in strict mode never rewrites", () => {
    const r = guardReply("You have 60 days to return it.", ctx({ settings: { ...DEFAULT_SETTINGS, mode: "strict" } }));
    expect(r.decision).toBe("handoff");
  });
  it("passes a verbatim policy quote", () => {
    expect(g("Our shipping policy says: “We currently ship to the United States only.”").decision).toBe("send");
  });
});

describe("guard output always re-checks clean", () => {
  const drafts = [
    "You have 60 days to return it. Refunds take 1 day. Shipping is free on every order.",
    "We ship to Canada and it will be there by Friday. I guarantee it.",
    "Return shipping is free and there is no restocking fee. You'll get your money back today.",
    "I'm sorry about that! I've cancelled the order and refunded you. Have a great day!",
    "Thanks for asking. Orders are processed within 1-2 business days.",
  ];
  for (const d of drafts) {
    it(d.slice(0, 40), () => {
      for (const o of [undefined, order(), order({ fulfillmentStatus: "delivered", deliveredAt: "2026-11-20T00:00:00Z" })]) {
        const r = g(d, { order: o });
        const again = guardReply(r.text, ctx({ order: o }));
        expect(again.blocked, `${r.decision}: ${r.text}`).toHaveLength(0);
      }
    });
  }
});
