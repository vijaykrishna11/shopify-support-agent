import { describe, expect, it } from "vitest";
import { Conversation, DEFAULT_SETTINGS, StaticOrderLookup, TemplateDrafter, classifyIntent, extractIdentifiers, type Drafter } from "../src/index.js";
import { DOCS, FACTS, NOW, order } from "./fixtures.js";

const orders = new StaticOrderLookup([order({ name: "#1001", email: "a@example.com" }), order({ name: "#1002", email: "b@example.com", fulfillmentStatus: "in_transit", shippedAt: "2026-11-30T00:00:00Z", carrier: "UPS", trackingNumbers: ["1Z999"] })]);
const deps = (drafter: Drafter = new TemplateDrafter()) => ({ store: { shopName: "Test Shop", country: "US", currency: "USD" }, docs: DOCS, facts: FACTS, settings: DEFAULT_SETTINGS, orders, drafter, now: NOW });

describe("intent", () => {
  it("classifies common requests", () => {
    expect(classifyIntent("where is my order?").intent).toBe("order_status");
    expect(classifyIntent("I want to cancel my order").intent).toBe("cancel_request");
    expect(classifyIntent("What's your return policy?").intent).toBe("policy_question");
    expect(classifyIntent("I want to speak to a human").intent).toBe("human_request");
    expect(classifyIntent("my mug arrived broken").intent).toBe("damaged_item");
    expect(classifyIntent("I'll file a chargeback").escalation).toBe(true);
  });
  it("reads order numbers and emails", () => {
    expect(extractIdentifiers(["order 1001, A@Example.com"])).toEqual({ orderName: "#1001", email: "a@example.com" });
  });
});

describe("conversation", () => {
  it("asks for order number and email before reading an order", async () => {
    const c = new Conversation(deps());
    expect((await c.send("Where is my order?")).outcome).toBe("needs_verification");
    const r = await c.send("#1002, b@example.com");
    expect(r.outcome).toBe("answered");
    expect(r.reply).toContain("1Z999");
  });
  it("gives the same answer for a wrong email and a missing order", async () => {
    const a = await new Conversation(deps()).send("where is my order #1001 x@example.com");
    const b = await new Conversation(deps()).send("where is my order #9999 x@example.com");
    expect(a.reply).toBe(b.reply);
    expect(a.reply).not.toContain("1001");
  });
  it("hands off to a person after three failed lookups", async () => {
    const c = new Conversation(deps());
    for (let i = 0; i < 2; i++) await c.send("where is my order #1001 x@example.com");
    expect((await c.send("where is my order #1001 x@example.com")).outcome).toBe("handoff");
  });
  it("hands refund requests to a person and never claims the refund", async () => {
    const r = await new Conversation(deps()).send("Refund my order #1001 a@example.com now");
    expect(r.outcome).toBe("handoff");
    expect(r.handoff?.orderName).toBe("#1001");
    expect(r.reply).not.toMatch(/refunded you|issued a refund/i);
  });
  it("guards a lying drafter", async () => {
    const liar: Drafter = { name: "liar", draft: async () => "Good news, returns are accepted for 90 days and refunds arrive tomorrow!" };
    const r = await new Conversation(deps(liar)).send("What's your return policy?");
    expect(r.reply).not.toMatch(/90 days|tomorrow/);
  });
  it("hands off when the drafter throws", async () => {
    const broken: Drafter = { name: "broken", draft: async () => { throw new Error("timeout"); } };
    expect((await new Conversation(deps(broken)).send("Do you ship to Canada?")).outcome).toBe("handoff");
  });
});
