import { DEFAULT_SETTINGS, type CompensationKind, type MerchantSettings, type StoreProfile } from "@grounded/core";
import type { ShopSettings } from "@prisma/client";
import prisma from "../db.server";
import { PLANS, type PlanName } from "./plans";
export { COMPENSATION_KINDS } from "./compensation";

export async function getShopSettings(shop: string): Promise<ShopSettings> {
  return prisma.shopSettings.upsert({ where: { shop }, create: { shop }, update: {} });
}

export function toMerchantSettings(row: ShopSettings): MerchantSettings {
  let comp: CompensationKind[] = [];
  try {
    comp = JSON.parse(row.allowedCompensation) as CompensationKind[];
  } catch {
    comp = [];
  }
  return {
    ...DEFAULT_SETTINGS,
    mode: row.mode === "strict" ? "strict" : "rewrite",
    minAutoConfidence: row.minAutoConfidence,
    allowedCompensation: comp,
    handoffResponseTime: row.handoffResponseTime ?? undefined,
    supportEmail: row.supportEmail ?? undefined,
    agentName: row.agentName,
  };
}

export function toStoreProfile(row: ShopSettings): StoreProfile {
  return { shopName: row.shopName || row.shop, country: row.country, currency: row.currency, timezone: row.timezone };
}

export function planOf(row: ShopSettings): PlanName {
  return row.plan in PLANS ? (row.plan as PlanName) : "Free";
}
