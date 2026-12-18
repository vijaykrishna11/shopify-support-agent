import type { DayRange, FactValue, PolicyFact, RefundMethod } from "./types.js";

/**
 * Plain-English labels for policy facts, for the merchant's review screen.
 * These are labels for a person to check against the quoted policy text; the
 * agent never sends them to shoppers.
 */

const days = (r: DayRange) => {
  const unit = r.business ? "business day" : "day";
  const n = r.min === r.max ? `${r.max}` : `${r.min}-${r.max}`;
  return `${n} ${unit}${r.max === 1 ? "" : "s"}`;
};

const METHOD: Record<RefundMethod, string> = {
  original_payment: "the original payment method",
  store_credit: "store credit",
  exchange: "an exchange",
};

const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export function describeFactValue(v: FactValue, currency = ""): string {
  const money = (n: number) => (currency ? `${n} ${currency}` : `${n}`);
  switch (v.type) {
    case "returns_accepted":
      return v.accepted ? "Returns are accepted" : "Returns are not accepted";
    case "return_window":
      return `Return window: ${v.days} ${v.business ? "business " : ""}days${v.anchor === "unspecified" ? "" : ` from ${v.anchor}`}`;
    case "non_returnable":
      return `Not returnable: ${list(v.categories)}`;
    case "return_shipping_payer":
      return v.payer === "store" ? "The store pays return shipping" : v.payer === "customer" ? "The customer pays return shipping" : "The store pays return shipping only for faulty items";
    case "refund_method": {
      const base = `Refunds go to ${list(v.methods.map((m) => METHOD[m]))}`;
      const reasons = Object.entries(v.byReason ?? {}).map(([r, ms]) => `${r === "faulty" ? "faulty items" : "change of mind"}: ${list((ms ?? []).map((m) => METHOD[m]))}`);
      return reasons.length ? `${base} (${reasons.join("; ")})` : base;
    }
    case "refund_processing":
      return `Refunds are processed within ${days(v.range)}`;
    case "restocking_fee":
      return `Restocking fee: ${v.percent !== undefined ? `${v.percent}%` : v.amount !== undefined ? money(v.amount) : "yes"}`;
    case "exchanges_allowed":
      return v.allowed ? "Exchanges are offered" : "Exchanges are not offered";
    case "cancellation":
      if (!v.allowed) return "Orders can't be cancelled";
      if (v.windowHours !== undefined) return `Orders can be cancelled within ${v.windowHours} hour${v.windowHours === 1 ? "" : "s"}`;
      return v.beforeFulfillment ? "Orders can be cancelled until they ship" : "Orders can be cancelled";
    case "processing_time":
      return `Orders ship within ${days(v.range)}`;
    case "domestic_transit":
      return `Domestic delivery takes ${days(v.range)}`;
    case "international_transit":
      return `International delivery takes ${days(v.range)}`;
    case "free_shipping":
      return v.threshold !== undefined ? `Free shipping on orders over ${money(v.threshold)}` : "Free shipping on all orders";
    case "ships_internationally":
      if (!v.allowed) return "Ships only within the home country";
      return v.countries?.length ? `Also ships to: ${list(v.countries.map((c) => (c === "*" ? "other countries" : c)))}` : "Ships internationally";
    case "damage_report_window":
      return `Damage must be reported within ${v.days} day${v.days === 1 ? "" : "s"}`;
  }
}

export function describeFact(f: PolicyFact, currency = ""): string {
  return describeFactValue(f.value, currency);
}
