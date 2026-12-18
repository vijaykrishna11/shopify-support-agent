import { describe, expect, it } from "vitest";
import { describeFactValue } from "../src/describe.js";

describe("describeFactValue", () => {
  it("labels ranges and money", () => {
    expect(describeFactValue({ type: "processing_time", range: { min: 3, max: 5, business: true } })).toBe("Orders ship within 3-5 business days");
    expect(describeFactValue({ type: "free_shipping", threshold: 150 }, "EUR")).toBe("Free shipping on orders over 150 EUR");
    expect(describeFactValue({ type: "cancellation", allowed: true, windowHours: 2 })).toBe("Orders can be cancelled within 2 hours");
  });
  it("labels per-reason refund methods", () => {
    expect(describeFactValue({ type: "refund_method", methods: ["store_credit", "original_payment"], byReason: { change_of_mind: ["store_credit"], faulty: ["original_payment"] } })).toBe(
      "Refunds go to store credit and the original payment method (change of mind: store credit; faulty items: the original payment method)",
    );
  });
});
