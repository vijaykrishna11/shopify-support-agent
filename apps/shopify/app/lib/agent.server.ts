import { runTurn, TemplateDrafter, type AgentState, type ChatMessage, type Drafter, type TurnResult } from "@grounded/core";
import prisma from "../db.server";
import { ShopifyOrderLookup } from "./orders.server";
import { PLANS } from "./plans";
import { loadPolicy, type AdminLike } from "./policies.server";
import { getShopSettings, planOf, toMerchantSettings, toStoreProfile } from "./settings.server";

export const MAX_MESSAGE_CHARS = 1000;
export const MAX_TURNS = 30;

export interface ShopperReply {
  conversationId: string | null;
  reply: string;
  outcome: TurnResult["outcome"] | "unavailable" | "limit";
}

async function pickDrafter(aiDrafting: boolean): Promise<Drafter> {
  if (aiDrafting && process.env.ANTHROPIC_API_KEY) {
    const { ClaudeDrafter } = await import("@grounded/core/claude");
    return new ClaudeDrafter();
  }
  return new TemplateDrafter();
}

function startOfMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Run one shopper turn for a shop: load the shop's checked policy, run the agent, and keep the record the merchant sees. */
export async function handleShopperMessage(opts: { shop: string; admin: AdminLike; conversationId?: string | null; message: string; now?: Date; dryRun?: boolean }): Promise<ShopperReply> {
  const now = opts.now ?? new Date();
  const settingsRow = await getShopSettings(opts.shop);
  const settings = toMerchantSettings(settingsRow);
  const contact = settings.supportEmail ? ` You can email ${settings.supportEmail}.` : "";
  if (!opts.dryRun && (!settingsRow.enabled || settingsRow.uninstalledAt)) {
    return { conversationId: null, reply: `Our support assistant isn't available right now.${contact}`, outcome: "unavailable" };
  }
  const message = opts.message.slice(0, MAX_MESSAGE_CHARS);
  const plan = PLANS[planOf(settingsRow)];

  let conv = opts.conversationId && !opts.dryRun ? await prisma.conversation.findFirst({ where: { id: opts.conversationId, shop: opts.shop }, include: { messages: { orderBy: { createdAt: "asc" } } } }) : null;
  if (conv && conv.turns >= MAX_TURNS) {
    return { conversationId: conv.id, reply: `This chat has reached its length limit.${contact || " Please start a new chat."}`, outcome: "limit" };
  }
  if (!conv && !opts.dryRun) {
    const used = await prisma.conversation.count({ where: { shop: opts.shop, createdAt: { gte: startOfMonth(now) } } });
    if (used >= plan.conversationsPerMonth) {
      return { conversationId: null, reply: `Our support assistant is busy right now.${contact}`, outcome: "limit" };
    }
    conv = await prisma.conversation.create({ data: { shop: opts.shop }, include: { messages: true } });
  }

  const history: ChatMessage[] = (conv?.messages ?? []).map((m) => ({ role: m.role === "agent" ? "agent" : "shopper", text: m.text }));
  let state: AgentState = { failedLookups: 0 };
  try {
    if (conv) state = { ...state, ...(JSON.parse(conv.stateJson) as AgentState) };
  } catch {
    // A broken state only loses verification; the shopper is asked again.
  }

  const { docs, facts } = await loadPolicy(opts.shop);
  const result = await runTurn(message, history, state, {
    store: toStoreProfile(settingsRow),
    docs,
    facts,
    settings,
    orders: new ShopifyOrderLookup(opts.admin),
    drafter: await pickDrafter(plan.aiDrafting),
    now,
  });

  if (conv && !opts.dryRun) {
    await prisma.$transaction([
      prisma.message.create({ data: { conversationId: conv.id, role: "shopper", text: message } }),
      prisma.message.create({ data: { conversationId: conv.id, role: "agent", text: result.reply, outcome: result.outcome } }),
      prisma.conversation.update({ where: { id: conv.id }, data: { stateJson: JSON.stringify(result.state), turns: { increment: 1 } } }),
      ...(result.guard && result.guard.decision !== "send"
        ? [prisma.guardEvent.create({ data: { shop: opts.shop, conversationId: conv.id, decision: result.guard.decision, blockedJson: JSON.stringify(result.guard.blocked.map((b) => ({ sentence: b.claim.sentence, reason: b.reason }))) } })]
        : []),
      ...(result.handoff
        ? [
            prisma.handoff.create({
              data: {
                shop: opts.shop,
                conversationId: conv.id,
                intent: result.handoff.intent,
                orderName: result.handoff.orderName ?? null,
                reasonsJson: JSON.stringify(result.handoff.reasons),
                blockedJson: JSON.stringify(result.handoff.blockedClaims),
                lastShopperMessage: result.handoff.lastShopperMessage,
              },
            }),
          ]
        : []),
    ]);
  }
  return { conversationId: conv?.id ?? null, reply: result.reply, outcome: result.outcome };
}

/** A small in-memory limit per shop and visitor. One app server only; use a shared store when running several. */
const buckets = new Map<string, { tokens: number; at: number }>();
export function allowRequest(key: string, perMinute = 12, now = Date.now()): boolean {
  const b = buckets.get(key) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60000) * perMinute);
  b.at = now;
  if (b.tokens < 1) {
    buckets.set(key, b);
    return false;
  }
  b.tokens -= 1;
  buckets.set(key, b);
  if (buckets.size > 50000) buckets.clear();
  return true;
}
