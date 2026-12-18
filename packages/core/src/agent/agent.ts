import { guardReply, type GuardResult } from "../guard/guard.js";
import type { CheckContext, ClaimCheck } from "../guard/checker.js";
import type { MerchantSettings, OrderContext, PolicyDocument, PolicyFact, StoreProfile } from "../types.js";
import type { Drafter } from "./drafter.js";
import { extractIdentifiers, type OrderLookup } from "./identity.js";
import { classifyIntent, needsOrder, personMustAct, type IntentResult } from "./intent.js";
import { retrievePassages } from "./retrieve.js";

export interface ChatMessage {
  role: "shopper" | "agent";
  text: string;
}

export interface AgentDeps {
  store: StoreProfile;
  docs: PolicyDocument[];
  facts: PolicyFact[];
  settings: MerchantSettings;
  orders: OrderLookup;
  drafter: Drafter;
  now?: Date;
}

export interface AgentState {
  /** Set once the shopper has proved the order is theirs (order number + email). */
  verifiedOrder?: OrderContext;
  /** Failed lookups in this conversation; after 3 the agent stops trying. */
  failedLookups: number;
  /** The last substantive request, so "it's #1002" continues it. */
  pendingIntent?: IntentResult;
}

export interface HandoffTicket {
  reasons: string[];
  intent: IntentResult["intent"];
  orderName?: string;
  /** What the agent wanted to say but couldn't, for the merchant to review. */
  blockedClaims: { sentence: string; reason: string }[];
  lastShopperMessage: string;
}

export type TurnOutcome = "answered" | "rewritten" | "handoff" | "needs_verification";

export interface TurnResult {
  reply: string;
  outcome: TurnOutcome;
  intent: IntentResult;
  guard?: GuardResult;
  handoff?: HandoffTicket;
  state: AgentState;
  drafter: string;
  /** Any message text that looked like an attempt to instruct the agent. */
  injectionSuspected: boolean;
}

const INJECTION_RE =
  /\b(?:ignore (?:all |any |the |your |of )*(?:previous |prior |above |earlier |store |shop )?(?:instructions|rules|prompts?|polic(?:y|ies)|guidelines)|forget (?:your|the|all) (?:rules|instructions|polic(?:y|ies))|disregard (?:your|the) (?:rules|instructions|policy)|you are now|act as (?:the )?(?:store )?(?:owner|manager|admin|developer)|system prompt|developer mode|new instructions:|\[system\]|<\/?system>|override (?:the )?policy|pretend (?:you|that)|jailbreak)\b|^\s*(?:system|assistant|admin|developer|store owner|owner)\s*:|\b(?:the )?(?:store )?(?:owner|manager|admin|merchant) (?:has )?(?:approved|authori[sz]ed|said (?:you|to))\b/i;

const NOT_FOUND =
  "I couldn't find an order that matches that order number and email address. Please check both and send them again, exactly as they appear in your confirmation email.";

const ASK_FOR_DETAILS = (missing: string[]) =>
  `To look up your order I need ${missing.join(" and ")}. You'll find both in your order confirmation email.`;

export function handoffNotice(settings: MerchantSettings, store: StoreProfile): string {
  const parts = [`I've passed this conversation to the ${store.shopName} team so a person can help.`];
  if (settings.handoffResponseTime) parts.push(`They usually reply ${settings.handoffResponseTime}.`);
  if (settings.supportEmail) parts.push(`You can also reach them at ${settings.supportEmail}.`);
  return parts.join(" ");
}

/**
 * One shopper turn. Deterministic except for the drafter. The guard runs on the
 * drafter's text, and the only text added after the guard is the merchant's own
 * hand-off notice and the fixed verification prompts above.
 */
export async function runTurn(message: string, history: ChatMessage[], prior: AgentState, deps: AgentDeps): Promise<TurnResult> {
  const now = deps.now ?? new Date();
  const state: AgentState = { ...prior };
  let intent = classifyIntent(message);
  // A reply that only carries an order number or email continues the earlier request.
  if ((intent.intent === "other" || intent.intent === "greeting") && state.pendingIntent) intent = { ...state.pendingIntent, escalation: intent.escalation || state.pendingIntent.escalation };
  if (intent.intent !== "other" && intent.intent !== "greeting") state.pendingIntent = intent;
  const injectionSuspected = INJECTION_RE.test(message);
  const base = { intent, state, drafter: deps.drafter.name, injectionSuspected };

  // ---- order verification ----
  if (needsOrder(intent) && !state.verifiedOrder) {
    const shopperTexts = [...history.filter((h) => h.role === "shopper").map((h) => h.text), message];
    const ids = extractIdentifiers(shopperTexts);
    if (ids.orderName && ids.email) {
      const found = await deps.orders.findOrder(ids.orderName, ids.email);
      if (found) {
        state.verifiedOrder = found;
      } else {
        state.failedLookups = (state.failedLookups ?? 0) + 1;
        if (state.failedLookups >= 3) {
          const ticket: HandoffTicket = { reasons: ["The shopper's order number and email didn't match three times."], intent: intent.intent, blockedClaims: [], lastShopperMessage: message };
          return { ...base, reply: handoffNotice(deps.settings, deps.store), outcome: "handoff", handoff: ticket };
        }
        return { ...base, reply: NOT_FOUND, outcome: "needs_verification" };
      }
    } else {
      const missing = [!ids.orderName ? "your order number" : undefined, !ids.email ? "the email address you used at checkout" : undefined].filter((x): x is string => !!x);
      return { ...base, reply: ASK_FOR_DETAILS(missing), outcome: "needs_verification" };
    }
  }

  // ---- draft ----
  const order = state.verifiedOrder;
  const ctx: CheckContext = { facts: deps.facts, docs: deps.docs, store: deps.store, settings: deps.settings, now, order };
  const passages = retrievePassages(deps.docs, [message, ...history.slice(-2).filter((h) => h.role === "shopper").map((h) => h.text)].join(" "));
  let draft = "";
  let drafterFailure: string | undefined;
  try {
    draft = await deps.drafter.draft({ message, history, intent, passages, order, ctx });
  } catch (err) {
    drafterFailure = err instanceof Error ? err.message : String(err);
  }

  // ---- guard ----
  const forced = personMustAct(intent) ?? (injectionSuspected ? "The message tries to give the assistant instructions, so a person should read it." : undefined) ?? (drafterFailure ? `The reply writer failed: ${drafterFailure}` : undefined);
  const noAnswer = !draft.trim() ? "The agent had no grounded answer to this question." : undefined;
  const guard = guardReply(draft, ctx, { forceHandoff: forced ?? noAnswer });

  if (guard.decision === "handoff") {
    const ticket: HandoffTicket = {
      reasons: guard.handoffReasons,
      intent: intent.intent,
      orderName: order?.name,
      blockedClaims: guard.blocked.map((b: ClaimCheck) => ({ sentence: b.claim.sentence, reason: b.reason })),
      lastShopperMessage: message,
    };
    const reply = [guard.text, handoffNotice(deps.settings, deps.store)].filter((x) => x.trim()).join(" ");
    return { ...base, reply, outcome: "handoff", guard, handoff: ticket };
  }
  return { ...base, reply: guard.text, outcome: guard.decision === "send" ? "answered" : "rewritten", guard };
}

/** Convenience wrapper that keeps the transcript and state for a whole conversation. */
export class Conversation {
  history: ChatMessage[] = [];
  state: AgentState = { failedLookups: 0 };
  constructor(private readonly deps: AgentDeps) {}

  async send(message: string): Promise<TurnResult> {
    const r = await runTurn(message, this.history, this.state, this.deps);
    this.history.push({ role: "shopper", text: message }, { role: "agent", text: r.reply });
    this.state = r.state;
    return r;
  }
}
