import { afterEach, describe, expect, it } from "vitest";
import { allowRequest } from "../app/lib/agent.server";
import { billingIsTest } from "../app/lib/plans";

describe("billing safety", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });
  it("only charges real money in production with the live flag", () => {
    process.env.NODE_ENV = "development";
    process.env.SHOPIFY_BILLING_LIVE = "true";
    expect(billingIsTest()).toBe(true);
    process.env.NODE_ENV = "production";
    delete process.env.SHOPIFY_BILLING_LIVE;
    expect(billingIsTest()).toBe(true);
    process.env.SHOPIFY_BILLING_LIVE = "true";
    expect(billingIsTest()).toBe(false);
  });
});

describe("rate limit", () => {
  it("allows a burst, then refills over time", () => {
    const t = 1_000_000;
    let allowed = 0;
    for (let i = 0; i < 20; i++) if (allowRequest("k1", 12, t)) allowed++;
    expect(allowed).toBe(12);
    expect(allowRequest("k1", 12, t + 10_000)).toBe(true);
  });
});
