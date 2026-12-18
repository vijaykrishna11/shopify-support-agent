import type { CompensationKind } from "@grounded/core";

export const COMPENSATION_KINDS: { value: CompensationKind; label: string }[] = [
  { value: "discount", label: "Discounts" },
  { value: "coupon", label: "Coupon codes" },
  { value: "store_credit", label: "Store credit" },
  { value: "free_item", label: "Free items" },
  { value: "free_shipping", label: "Free shipping" },
];
