import { createHash } from "node:crypto";
import { extractPolicyFacts, type FactStatus, type FactValue, type PolicyDocument, type PolicyFact, type PolicyKind, type SourceSpan } from "@grounded/core";
import prisma from "../db.server";
import { htmlToText } from "./html";

type GraphQL = (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response>;
export interface AdminLike {
  graphql: GraphQL;
}

const SHOP_QUERY = `#graphql
  query GroundedShopPolicies {
    shop {
      name
      currencyCode
      ianaTimezone
      billingAddress { countryCodeV2 }
      shopPolicies { type title body url }
    }
  }`;

const KIND: Record<string, PolicyKind | undefined> = {
  REFUND_POLICY: "refund",
  SHIPPING_POLICY: "shipping",
  TERMS_OF_SERVICE: "terms",
  TERMS_OF_SALE: "terms",
  SUBSCRIPTION_POLICY: "custom",
  LEGAL_NOTICE: "custom",
  // Privacy and contact pages don't state promises about orders.
  PRIVACY_POLICY: undefined,
  CONTACT_INFORMATION: undefined,
};

interface ShopPayload {
  name: string;
  currencyCode: string;
  ianaTimezone: string;
  billingAddress: { countryCodeV2: string | null } | null;
  shopPolicies: { type: string; title: string; body: string; url: string | null }[];
}

/** A key that stays the same across syncs while the fact and its quoted text stay the same. */
export function factKey(f: Pick<PolicyFact, "value" | "source">): string {
  return createHash("sha256").update(JSON.stringify([f.value, f.source?.quote ?? ""])).digest("hex").slice(0, 32);
}

export interface SyncSummary {
  docs: number;
  facts: number;
  conflicts: number;
  removed: number;
}

/** Pull the shop's policies from Shopify, re-read them, and keep the merchant's earlier review where the fact hasn't changed. */
export async function syncPolicies(shop: string, admin: AdminLike): Promise<SyncSummary> {
  const res = await admin.graphql(SHOP_QUERY);
  const json = (await res.json()) as { data?: { shop: ShopPayload }; errors?: unknown };
  if (!json.data) throw new Error("Shopify didn't return the shop's policies.");
  const s = json.data.shop;
  const country = s.billingAddress?.countryCodeV2 ?? "US";

  await prisma.shopSettings.upsert({
    where: { shop },
    create: { shop, shopName: s.name, country, currency: s.currencyCode, timezone: s.ianaTimezone },
    update: { shopName: s.name, country, currency: s.currencyCode, timezone: s.ianaTimezone },
  });

  const docs: PolicyDocument[] = [];
  for (const p of s.shopPolicies) {
    const kind = KIND[p.type];
    if (!kind) continue;
    const body = htmlToText(p.body);
    if (!body) continue;
    docs.push({ id: p.type, kind, title: p.title, body });
    await prisma.policyDoc.upsert({
      where: { shop_docKey: { shop, docKey: p.type } },
      create: { shop, docKey: p.type, kind, title: p.title, body, url: p.url },
      update: { kind, title: p.title, body, url: p.url, syncedAt: new Date() },
    });
  }
  await prisma.policyDoc.deleteMany({ where: { shop, docKey: { notIn: docs.map((d) => d.id) } } });

  const result = extractPolicyFacts(docs, { country });
  const conflictIds = new Set(result.conflicts.flatMap((c) => c.factIds));
  const existing = await prisma.policyFact.findMany({ where: { shop } });
  const byKey = new Map(existing.map((e) => [e.key, e]));
  const keep = new Set<string>();

  for (const f of result.facts) {
    const key = factKey(f);
    keep.add(key);
    const prev = byKey.get(key);
    const reviewed = prev && (prev.status === "confirmed" || prev.status === "rejected");
    const data = {
      valueJson: JSON.stringify(f.value),
      sourceJson: f.source ? JSON.stringify(f.source) : null,
      confidence: prev?.status === "confirmed" ? 1 : f.confidence,
      conflict: conflictIds.has(f.id),
    };
    if (prev) await prisma.policyFact.update({ where: { id: prev.id }, data: reviewed ? data : { ...data, status: "auto" } });
    else await prisma.policyFact.create({ data: { shop, key, status: "auto", ...data } });
  }
  // Facts the policy no longer says go away; facts the merchant typed in stay.
  const stale = existing.filter((e) => !keep.has(e.key) && e.status !== "merchant");
  await prisma.policyFact.deleteMany({ where: { id: { in: stale.map((e) => e.id) } } });
  await prisma.shopSettings.update({ where: { shop }, data: { policiesSyncedAt: new Date() } });

  return { docs: docs.length, facts: result.facts.length, conflicts: conflictIds.size, removed: stale.length };
}

export async function loadPolicy(shop: string): Promise<{ docs: PolicyDocument[]; facts: PolicyFact[] }> {
  const [docRows, factRows] = await Promise.all([prisma.policyDoc.findMany({ where: { shop } }), prisma.policyFact.findMany({ where: { shop } })]);
  const docs: PolicyDocument[] = docRows.map((d) => ({ id: d.docKey, kind: d.kind as PolicyKind, title: d.title, body: d.body }));
  const facts: PolicyFact[] = factRows.map((r) => ({
    id: r.id,
    value: JSON.parse(r.valueJson) as FactValue,
    source: r.sourceJson ? (JSON.parse(r.sourceJson) as SourceSpan) : null,
    confidence: r.confidence,
    status: r.status as FactStatus,
  }));
  return { docs, facts };
}

export async function reviewFact(shop: string, id: string, status: "confirmed" | "rejected" | "auto"): Promise<void> {
  const row = await prisma.policyFact.findFirst({ where: { id, shop } });
  if (!row) throw new Response("Not found", { status: 404 });
  await prisma.policyFact.update({ where: { id }, data: { status, confidence: status === "confirmed" ? 1 : row.confidence } });
}
