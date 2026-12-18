import { afterAll, beforeAll, describe, expect, it } from "vitest";
import prisma from "../app/db.server";
import { handleShopperMessage } from "../app/lib/agent.server";
import { loadPolicy, syncPolicies } from "../app/lib/policies.server";

/**
 * Runs the app's own code against the local SQLite database with a stand-in for
 * Shopify's Admin API. Needs `npx prisma migrate deploy` first. Every store,
 * policy and order here is made up.
 */
const shop = `itest-${Date.now()}.myshopify.com`;

const REFUND = "<p>We accept returns within 30 days of delivery.</p><p>Sale items are final sale and can't be returned.</p><p>Refunds go to your original payment method within 5 business days of receiving the return.</p>";
const SHIPPING = "<p>Orders ship within 1-2 business days. Standard delivery takes 3-5 business days.</p><p>We only ship within the United States.</p>";

const order = {
  name: "#1001",
  email: "sam@example.com",
  createdAt: "2026-11-20T10:00:00Z",
  cancelledAt: null,
  displayFinancialStatus: "PAID",
  displayFulfillmentStatus: "FULFILLED",
  totalPriceSet: { shopMoney: { amount: "84.00", currencyCode: "USD" } },
  shippingAddress: { countryCodeV2: "US" },
  lineItems: { nodes: [{ title: "Mug", quantity: 1, product: { tags: [], productType: "Kitchen" } }] },
  fulfillments: [{ createdAt: "2026-11-21T10:00:00Z", deliveredAt: null, estimatedDeliveryAt: null, inTransitAt: "2026-11-22T10:00:00Z", displayStatus: "IN_TRANSIT", trackingInfo: [{ number: "1Z999", url: null, company: "UPS" }] }],
};

let refundBody = REFUND;
const admin = {
  async graphql(query: string, opts?: { variables?: Record<string, unknown> }) {
    if (query.includes("GroundedShopPolicies")) {
      return new Response(
        JSON.stringify({
          data: {
            shop: {
              name: "Test Mugs",
              currencyCode: "USD",
              ianaTimezone: "America/New_York",
              billingAddress: { countryCodeV2: "US" },
              shopPolicies: [
                { type: "REFUND_POLICY", title: "Refund policy", body: refundBody, url: null },
                { type: "SHIPPING_POLICY", title: "Shipping policy", body: SHIPPING, url: null },
                { type: "PRIVACY_POLICY", title: "Privacy policy", body: "<p>We never sell data.</p>", url: null },
              ],
            },
          },
        }),
      );
    }
    const q = String(opts?.variables?.q ?? "");
    return new Response(JSON.stringify({ data: { orders: { nodes: q === "name:#1001" ? [order] : [] } } }));
  },
};

beforeAll(async () => {
  await syncPolicies(shop, admin);
});
afterAll(async () => {
  await prisma.$transaction([
    prisma.handoff.deleteMany({ where: { shop } }),
    prisma.guardEvent.deleteMany({ where: { shop } }),
    prisma.conversation.deleteMany({ where: { shop } }),
    prisma.policyFact.deleteMany({ where: { shop } }),
    prisma.policyDoc.deleteMany({ where: { shop } }),
    prisma.shopSettings.deleteMany({ where: { shop } }),
  ]);
  await prisma.$disconnect();
});

describe("app wiring", () => {
  it("reads the shop's policies and skips the privacy page", async () => {
    const { docs, facts } = await loadPolicy(shop);
    expect(docs.map((d) => d.id).sort()).toEqual(["REFUND_POLICY", "SHIPPING_POLICY"]);
    expect(facts.some((f) => f.value.type === "return_window")).toBe(true);
  });

  it("stays quiet until the merchant turns the chat on", async () => {
    const r = await handleShopperMessage({ shop, admin, message: "How long do I have to return something?" });
    expect(r.outcome).toBe("unavailable");
    await prisma.shopSettings.update({ where: { shop }, data: { enabled: true, supportEmail: "help@example.com" } });
  });

  it("answers from policy, verifies orders and keeps the record", async () => {
    const a = await handleShopperMessage({ shop, admin, message: "How long do I have to return something?" });
    expect(a.reply).toContain("30 days");
    const b = await handleShopperMessage({ shop, admin, conversationId: a.conversationId, message: "Where is my order #1001? wrong@example.com" });
    expect(b.outcome).toBe("needs_verification");
    expect(b.reply).not.toContain("1Z999");
    const c = await handleShopperMessage({ shop, admin, conversationId: a.conversationId, message: "Sorry, it's #1001 and sam@example.com" });
    expect(c.reply).toContain("1Z999");
    const msgs = await prisma.message.count({ where: { conversationId: a.conversationId! } });
    expect(msgs).toBe(6);
  });

  it("hands refunds to the merchant with a ticket", async () => {
    const r = await handleShopperMessage({ shop, admin, message: "Refund my order #1001 now, sam@example.com" });
    expect(r.outcome).toBe("handoff");
    expect(r.reply).toContain("help@example.com");
    expect(await prisma.handoff.count({ where: { shop } })).toBe(1);
  });

  it("keeps the merchant's review when the policy is read again", async () => {
    const win = await prisma.policyFact.findFirstOrThrow({ where: { shop, valueJson: { contains: "return_window" } } });
    await prisma.policyFact.update({ where: { id: win.id }, data: { status: "confirmed" } });
    await syncPolicies(shop, admin);
    expect((await prisma.policyFact.findUniqueOrThrow({ where: { id: win.id } })).status).toBe("confirmed");
    // When the wording changes, the old fact goes and the new one waits for review.
    refundBody = REFUND.replace("30 days", "45 days");
    const s = await syncPolicies(shop, admin);
    expect(s.removed).toBeGreaterThan(0);
    expect(await prisma.policyFact.findUnique({ where: { id: win.id } })).toBeNull();
  });
});
