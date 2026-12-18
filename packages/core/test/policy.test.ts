import { describe, expect, it } from "vitest";
import { extractPolicyFacts } from "../src/index.js";
import { DOCS, FACTS } from "./fixtures.js";

const val = (type: string) => FACTS.filter((f) => f.value.type === type).map((f) => f.value);

describe("policy extraction", () => {
  it("finds the return window anchored to delivery", () => {
    expect(val("return_window")).toEqual([{ type: "return_window", days: 30, business: false, anchor: "delivery" }]);
  });
  it("finds non-returnable categories one per fact", () => {
    expect(val("non_returnable").flatMap((v) => (v as { categories: string[] }).categories).sort()).toEqual(["gift cards", "sale items"]);
  });
  it("reads who pays return shipping, with the damage exception", () => {
    expect(val("return_shipping_payer")).toEqual([{ type: "return_shipping_payer", payer: "store_if_defective" }]);
  });
  it("separates processing and transit time", () => {
    expect(val("processing_time")[0]).toMatchObject({ range: { min: 1, max: 2, business: true } });
    expect(val("domestic_transit")[0]).toMatchObject({ range: { min: 3, max: 5, business: true } });
  });
  it("reads free shipping, domestic-only and cancellation windows", () => {
    expect(val("free_shipping")[0]).toMatchObject({ threshold: 75 });
    expect(val("ships_internationally")[0]).toMatchObject({ allowed: false });
    expect(val("cancellation")[0]).toMatchObject({ allowed: true, windowHours: 12 });
  });
  it("keeps a verbatim source span for every fact", () => {
    for (const f of FACTS) {
      const doc = DOCS.find((d) => d.id === f.source!.docId)!;
      expect(doc.body.slice(f.source!.start, f.source!.end)).toBe(f.source!.quote);
    }
  });
  it("reads 'all sales are final' as no returns", () => {
    const { facts } = extractPolicyFacts([{ id: "x", kind: "refund", title: "Refund policy", body: "All sales are final. We do not offer cash refunds." }]);
    expect(facts.find((f) => f.value.type === "returns_accepted")?.value).toEqual({ type: "returns_accepted", accepted: false });
  });
  it("does not read a negated refund method as allowed", () => {
    const { facts } = extractPolicyFacts([{ id: "x", kind: "refund", title: "Refund policy", body: "Items may be returned within 30 days of delivery for store credit. We don't offer refunds to your original payment method." }]);
    expect(facts.find((f) => f.value.type === "refund_method")?.value).toEqual({ type: "refund_method", methods: ["store_credit"] });
  });
  it("flags conflicting statements for merchant review", () => {
    const { conflicts, facts } = extractPolicyFacts([
      { id: "a", kind: "refund", title: "Refund policy", body: "You have 30 days after delivery to return an item." },
      { id: "b", kind: "faq", title: "FAQ", body: "You have 14 days after delivery to return an item." },
    ]);
    expect(conflicts.map((c) => c.type)).toContain("return_window");
    expect(facts.filter((f) => f.value.type === "return_window").every((f) => f.confidence <= 0.5)).toBe(true);
  });
});
