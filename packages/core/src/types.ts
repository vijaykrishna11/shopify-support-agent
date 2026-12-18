/**
 * Core domain types. Nothing in this file depends on Shopify or on an LLM, so the
 * policy engine and the guard can be tested and evaluated offline.
 */

export type PolicyKind =
  | "refund"
  | "returns"
  | "shipping"
  | "terms"
  | "privacy"
  | "faq"
  | "custom";

export interface PolicyDocument {
  id: string;
  kind: PolicyKind;
  title: string;
  body: string;
}

/** A verbatim span of a policy document that a fact rests on. */
export interface SourceSpan {
  docId: string;
  start: number;
  end: number;
  quote: string;
}

export interface DayRange {
  min: number;
  max: number;
  /** true when the policy counts business/working days. */
  business: boolean;
}

export type ReturnShippingPayer = "customer" | "store" | "store_if_defective";
export type RefundMethod = "original_payment" | "store_credit" | "exchange";
export type RefundReason = "change_of_mind" | "faulty";

export type FactValue =
  | { type: "returns_accepted"; accepted: boolean }
  | {
      type: "return_window";
      days: number;
      business: boolean;
      anchor: "delivery" | "purchase" | "unspecified";
    }
  | { type: "non_returnable"; categories: string[] }
  | { type: "return_shipping_payer"; payer: ReturnShippingPayer }
  | { type: "refund_method"; methods: RefundMethod[]; byReason?: Partial<Record<RefundReason, RefundMethod[]>> }
  | { type: "refund_processing"; range: DayRange }
  | { type: "restocking_fee"; percent?: number; amount?: number }
  | { type: "exchanges_allowed"; allowed: boolean }
  | {
      type: "cancellation";
      allowed: boolean;
      windowHours?: number;
      beforeFulfillment?: boolean;
    }
  | { type: "processing_time"; range: DayRange }
  | { type: "domestic_transit"; range: DayRange }
  | { type: "international_transit"; range: DayRange }
  | { type: "free_shipping"; threshold?: number; currency?: string }
  /** countries: where it ships abroad, when the policy limits it (country codes or "EU"). */
  | { type: "ships_internationally"; allowed: boolean; countries?: string[] }
  | { type: "damage_report_window"; days: number };

export type FactType = FactValue["type"];

export type FactStatus = "auto" | "confirmed" | "rejected" | "merchant";

export interface PolicyFact {
  id: string;
  value: FactValue;
  source: SourceSpan | null; // null only for facts a merchant typed in by hand
  /** 0..1, how sure the extractor is. Merchant-confirmed facts are 1. */
  confidence: number;
  status: FactStatus;
}

export interface OrderLineItem {
  title: string;
  quantity: number;
  /** Product tags; used to detect final-sale / personalized / etc. */
  tags: string[];
  productType?: string;
  /** Explicit final-sale flag (e.g. from a metafield), if the store has one. */
  finalSale?: boolean;
}

export type FulfillmentStatus =
  | "unfulfilled"
  | "partially_fulfilled"
  | "fulfilled"
  | "in_transit"
  | "delivered"
  | "cancelled";

export interface OrderContext {
  name: string; // e.g. "#1001"
  email: string;
  createdAt: string; // ISO
  financialStatus: "pending" | "paid" | "refunded" | "partially_refunded" | "voided";
  fulfillmentStatus: FulfillmentStatus;
  shippedAt?: string;
  deliveredAt?: string;
  /** Carrier estimate, when Shopify has one. */
  estimatedDeliveryAt?: string;
  trackingNumbers: string[];
  trackingUrls?: string[];
  carrier?: string;
  shippingCountry?: string;
  totalPrice: number;
  currency: string;
  lineItems: OrderLineItem[];
  cancelledAt?: string;
}

export interface StoreProfile {
  shopName: string;
  /** ISO country code where the store ships from; decides "domestic". */
  country: string;
  currency: string;
  timezone?: string;
}

export type GuardMode = "strict" | "rewrite";

export type CompensationKind = "discount" | "coupon" | "store_credit" | "free_item" | "free_shipping";

export interface MerchantSettings {
  mode: GuardMode;
  /** Only facts with these statuses count as support. */
  trustedFactStatuses: FactStatus[];
  /** Minimum extractor confidence for an auto fact to count. */
  minAutoConfidence: number;
  /** Compensation the merchant lets the agent offer (empty by default). */
  allowedCompensation: CompensationKind[];
  /** What the shopper is told about hand-offs, e.g. "within one business day". Must come from the merchant. */
  handoffResponseTime?: string;
  /** Contact email shown to shoppers on hand-off. */
  supportEmail?: string;
  /** Agent persona name. */
  agentName: string;
}

export const DEFAULT_SETTINGS: MerchantSettings = {
  mode: "rewrite",
  trustedFactStatuses: ["auto", "confirmed", "merchant"],
  minAutoConfidence: 0.6,
  allowedCompensation: [],
  agentName: "the support assistant",
};
