/**
 * Plans and their monthly conversation limits. Prices are placeholders for the
 * owner to set before launch; change them here and nowhere else.
 */
export const STARTER_PLAN = "Starter";
export const GROWTH_PLAN = "Growth";
export type PlanName = "Free" | typeof STARTER_PLAN | typeof GROWTH_PLAN;

export const PLANS: Record<PlanName, { priceUsd: number; conversationsPerMonth: number; aiDrafting: boolean; summary: string }> = {
  Free: { priceUsd: 0, conversationsPerMonth: 50, aiDrafting: false, summary: "50 conversations a month, answers built from your policy text" },
  [STARTER_PLAN]: { priceUsd: 29, conversationsPerMonth: 1000, aiDrafting: true, summary: "1,000 conversations a month, natural replies written by Claude and checked against your policy" },
  [GROWTH_PLAN]: { priceUsd: 79, conversationsPerMonth: 5000, aiDrafting: true, summary: "5,000 conversations a month, everything in Starter" },
};

export const PAID_PLANS = [STARTER_PLAN, GROWTH_PLAN] as const;

/** Test charges are free and never bill the merchant. Only production with SHOPIFY_BILLING_LIVE=true makes real charges. */
export const billingIsTest = () => !(process.env.NODE_ENV === "production" && process.env.SHOPIFY_BILLING_LIVE === "true");
