import { extractClaims, type ClaimKind } from "../claims/extract.js";
import { segment } from "../text/segment.js";
import type { FactType, PolicyFact } from "../types.js";
import { checkClaims, trustedFacts, type CheckContext, type ClaimCheck } from "./checker.js";

/**
 * The promise guard. Every drafted reply passes through here before a shopper
 * sees it. It never trusts the drafter: it re-reads the draft, checks every claim
 * against the store's policy and the verified order, and then
 *  - sends the draft when every claim is supported,
 *  - rewrites it (removing the unsupported sentences and quoting the policy
 *    instead) when the draft can be fixed, or
 *  - hands the conversation to a person when it can't.
 * The rewritten text is checked again, so what goes out always passes the checker.
 */

export type GuardDecision = "send" | "rewrite" | "handoff";

export interface GuardResult {
  decision: GuardDecision;
  /** The text that is safe to show the shopper. */
  text: string;
  original: string;
  checks: ClaimCheck[];
  /** Checks that failed in the original draft (the "blocked promises"). */
  blocked: ClaimCheck[];
  removedSentences: string[];
  addedQuotes: { factId: string; quote: string }[];
  handoffReasons: string[];
  /** Number of check passes; 1 when the draft passed as written. */
  passes: number;
}

export interface GuardOptions {
  /** The conversation needs a person regardless of the draft (e.g. a refund request). */
  forceHandoff?: string;
}

const CLAIM_TO_FACTS: Partial<Record<ClaimKind, FactType[]>> = {
  return_allowed: ["returns_accepted", "non_returnable", "return_window"],
  return_window: ["return_window"],
  return_shipping_free: ["return_shipping_payer"],
  return_shipping_customer: ["return_shipping_payer"],
  refund_promise: ["refund_method", "return_window", "refund_processing"],
  refund_timeline: ["refund_processing"],
  refund_method: ["refund_method"],
  restocking_fee: ["restocking_fee"],
  exchange_allowed: ["exchanges_allowed"],
  delivery_estimate: ["processing_time", "domestic_transit", "international_transit"],
  processing_time: ["processing_time"],
  free_shipping: ["free_shipping"],
  ships_internationally: ["ships_internationally"],
  cancellation_possible: ["cancellation"],
  damage_window: ["damage_report_window"],
};

/** Claim kinds that mean a person has to decide or act. */
const NEEDS_PERSON: ClaimKind[] = ["action_taken", "compensation_offer", "exception_offer"];

export function guardReply(draft: string, ctx: CheckContext, opts: GuardOptions = {}): GuardResult {
  const first = runChecks(draft, ctx);
  const blocked = first.filter((c) => c.verdict !== "supported");
  const handoffReasons: string[] = [];
  if (opts.forceHandoff) handoffReasons.push(opts.forceHandoff);

  if (blocked.length === 0) {
    return {
      decision: handoffReasons.length ? "handoff" : "send",
      text: draft.trim(),
      original: draft,
      checks: first,
      blocked,
      removedSentences: [],
      addedQuotes: [],
      handoffReasons,
      passes: 1,
    };
  }

  for (const b of blocked) {
    if (NEEDS_PERSON.includes(b.claim.data.kind) && b.claim.positive) handoffReasons.push(b.reason);
  }
  if (ctx.settings.mode === "strict") {
    handoffReasons.push("Strict mode: the draft made a claim the policy doesn't support.");
    return holdResult(draft, ctx, first, blocked, handoffReasons);
  }

  // Rewrite: drop failing sentences, add verbatim policy quotes for what they tried to say.
  const removed = new Set<number>();
  for (const b of blocked) removed.add(b.claim.sentenceIndex);
  const segs = segment(draft);
  const kept = segs.filter((s) => !removed.has(s.index)).map((s) => s.text);
  const removedSentences = segs.filter((s) => removed.has(s.index)).map((s) => s.text);

  const quotes = groundingQuotes(blocked, ctx);
  let text = composeRewrite(kept, quotes.map((q) => q.sentence));

  // Re-check until it passes (at most 3 passes), dropping anything that still fails.
  let passes = 1;
  for (; passes < 4; passes++) {
    const again = runChecks(text, ctx);
    const failing = again.filter((c) => c.verdict !== "supported");
    if (failing.length === 0) break;
    const drop = new Set(failing.map((f) => f.claim.sentenceIndex));
    const next = segment(text).filter((s) => !drop.has(s.index));
    removedSentences.push(...segment(text).filter((s) => drop.has(s.index)).map((s) => s.text));
    text = next.map((s) => s.text).join(" ");
  }
  const finalChecks = runChecks(text, ctx);
  if (finalChecks.some((c) => c.verdict !== "supported")) {
    handoffReasons.push("Could not produce a reply that passes the policy check.");
    return holdResult(draft, ctx, first, blocked, handoffReasons);
  }

  const substantive = segment(text).filter((s) => !isFiller(s.text));
  if (substantive.length === 0) {
    handoffReasons.push("Nothing in the draft could be said safely.");
    return holdResult(draft, ctx, first, blocked, handoffReasons);
  }

  return {
    decision: handoffReasons.length ? "handoff" : "rewrite",
    text: text.trim(),
    original: draft,
    checks: first,
    blocked,
    removedSentences,
    addedQuotes: quotes.map((q) => ({ factId: q.fact.id, quote: q.fact.source?.quote ?? "" })),
    handoffReasons,
    passes,
  };
}

function runChecks(text: string, ctx: CheckContext): ClaimCheck[] {
  return checkClaims(extractClaims(text, { now: ctx.now }), ctx);
}

function holdResult(draft: string, ctx: CheckContext, checks: ClaimCheck[], blocked: ClaimCheck[], reasons: string[]): GuardResult {
  const quotes = groundingQuotes(blocked, ctx).slice(0, 2);
  const text = composeRewrite([], quotes.map((q) => q.sentence));
  // Only keep the quotes if they pass on their own (they should: they are verbatim policy).
  const safe = runChecks(text, ctx).every((c) => c.verdict === "supported") ? text : "";
  return {
    decision: "handoff",
    text: safe,
    original: draft,
    checks,
    blocked,
    removedSentences: segment(draft).map((s) => s.text),
    addedQuotes: safe ? quotes.map((q) => ({ factId: q.fact.id, quote: q.fact.source?.quote ?? "" })) : [],
    handoffReasons: reasons,
    passes: 1,
  };
}

function isFiller(s: string): boolean {
  const t = s.toLowerCase();
  return /^(?:hi|hello|hey|thanks|thank you|sorry|i'm sorry|i am sorry|great question|happy to help|i understand|no problem|of course|sure)\b[^.]{0,60}[.!]?$/.test(t) && t.length < 80;
}

interface GroundingQuote {
  fact: PolicyFact;
  sentence: string;
}

/** For each failed claim, the policy sentence the shopper should see instead. */
export function groundingQuotes(blocked: ClaimCheck[], ctx: CheckContext): GroundingQuote[] {
  const trusted = trustedFacts(ctx.facts, ctx.settings);
  const out: GroundingQuote[] = [];
  const seenQuotes = new Set<string>();
  const add = (f: PolicyFact | undefined) => {
    if (!f?.source) return;
    const q = f.source.quote.trim();
    if (seenQuotes.has(q)) return;
    seenQuotes.add(q);
    const doc = ctx.docs.find((d) => d.id === f.source!.docId);
    const title = doc?.title ?? "policy";
    out.push({ fact: f, sentence: `Our ${title.toLowerCase().replace(/^our /, "")} says: “${q}”` });
  };
  for (const b of blocked) {
    // Prefer the facts the checker actually cited.
    for (const c of b.citations) add(trusted.find((f) => f.id === c.factId));
    if (b.citations.length === 0) {
      for (const t of CLAIM_TO_FACTS[b.claim.data.kind] ?? []) add(trusted.find((f) => f.value.type === t));
    }
  }
  return out.slice(0, 3);
}

function composeRewrite(kept: string[], quotes: string[]): string {
  const parts = [...kept];
  if (quotes.length) parts.push(...quotes);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}
