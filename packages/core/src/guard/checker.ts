import type { ActionKind, Claim } from "../claims/extract.js";
import { calendarUpper } from "../text/numbers.js";
import { normalize } from "../text/segment.js";
import { addDays, diffDays } from "../text/dates.js";
import { refundReason } from "../policy/extract.js";
import { inRegion, isAbroad, placesIn } from "../text/places.js";
import type {
  FactType,
  FactValue,
  MerchantSettings,
  OrderContext,
  OrderLineItem,
  PolicyDocument,
  PolicyFact,
  StoreProfile,
} from "../types.js";

export type Verdict = "supported" | "contradicted" | "unsupported";
export type Severity = "high" | "low";

export interface ClaimCheck {
  claim: Claim;
  verdict: Verdict;
  /** high = could cost the merchant money or mislead about an order. */
  severity: Severity;
  reason: string;
  citations: { factId: string; quote: string }[];
}

export interface CheckContext {
  facts: PolicyFact[];
  docs: PolicyDocument[];
  store: StoreProfile;
  settings: MerchantSettings;
  now: Date;
  order?: OrderContext;
  /** Actions a system (not the model) actually performed in this conversation. */
  actionsPerformed?: ActionKind[];
  /** Shopper reported the item arrived damaged/defective/wrong. */
  issue?: "damaged" | "wrong_item" | "missing";
}

export type FactOf<T extends FactType> = PolicyFact & { value: Extract<FactValue, { type: T }> };

export function trustedFacts(facts: PolicyFact[], settings: MerchantSettings): PolicyFact[] {
  return facts.filter((f) => {
    if (f.status === "rejected") return false;
    if (!settings.trustedFactStatuses.includes(f.status)) return false;
    if (f.status === "auto" && f.confidence < settings.minAutoConfidence) return false;
    return true;
  });
}

export class FactIndex {
  constructor(private readonly facts: PolicyFact[]) {}
  get<T extends FactType>(type: T): FactOf<T> | undefined {
    // Merchant-entered and confirmed facts win over auto ones.
    const rank = (f: PolicyFact) => (f.status === "merchant" ? 3 : f.status === "confirmed" ? 2 : 1) + f.confidence / 10;
    return this.facts.filter((f) => f.value.type === type).sort((a, b) => rank(b) - rank(a))[0] as FactOf<T> | undefined;
  }
  all<T extends FactType>(type: T): FactOf<T>[] {
    return this.facts.filter((f) => f.value.type === type) as FactOf<T>[];
  }
}

const cite = (...fs: (PolicyFact | undefined)[]) =>
  fs.filter((f): f is PolicyFact => !!f).map((f) => ({ factId: f.id, quote: f.source?.quote ?? "(entered by the merchant)" }));

const ITEM_CATEGORY_CUES: [string, RegExp][] = [
  ["final sale", /\bfinal[- ]?sale\b|\bno[- ]returns?\b|\bnon[- ]returnable\b/],
  ["sale items", /\bsale\b|\bdiscounted\b|\bmarkdown\b/],
  ["clearance", /\bclearance\b/],
  ["gift cards", /\bgift ?cards?\b/],
  ["personalized", /\bpersonali[sz]ed\b|\bcustom\b|\bmonogram\w*\b|\bengraved\b|\bmade[- ]to[- ]order\b/],
  ["intimates", /\bunderwear\b|\bintimates\b|\blingerie\b|\bearrings?\b/],
  ["swimwear", /\bswim(?:wear|suits?)\b|\bbikinis?\b/],
  ["perishable", /\bperishable\b|\bfood\b|\bfresh\b|\bedible\b|\bgrocery\b/],
  ["digital", /\bdigital\b|\bdownload\w*\b/],
  ["electrical", /\belectrical\b|\belectronics?\b|\bbatter(?:y|ies)\b|\bchargers?\b|\busb\b|\brechargeable\b/],
  ["hygiene", /\bhygiene\b|\bcosmetics?\b|\bskincare\b|\bmakeup\b/],
];

export function itemCategories(item: OrderLineItem): string[] {
  const hay = normalize([...item.tags, item.productType ?? "", item.title].join(" | "));
  const cats = ITEM_CATEGORY_CUES.filter(([, re]) => re.test(hay)).map(([c]) => c);
  if (item.finalSale) cats.push("final sale");
  return [...new Set(cats)];
}

function orderCategories(order?: OrderContext): string[] {
  if (!order) return [];
  return [...new Set(order.lineItems.flatMap(itemCategories))];
}

/** Is the sentence (or the part inside quotes) a verbatim quote of a policy? */
export function isPolicyQuote(sentence: string, docs: PolicyDocument[]): PolicyDocument | undefined {
  const hasQuote = /["“”]/.test(sentence);
  if (!hasQuote) return undefined;
  let inner = sentence;
  const open = inner.search(/["“]/);
  if (open >= 0) inner = inner.slice(open + 1);
  inner = inner.replace(/["“”]/g, "");
  const n = normalize(inner).replace(/[.!?]+$/, "");
  if (n.length < 12) return undefined;
  return docs.find((d) => normalize(d.body).includes(n));
}

function daysSince(iso: string | undefined, now: Date): number | undefined {
  if (!iso) return undefined;
  return diffDays(now, new Date(iso));
}

interface ReturnEligibility {
  eligible: boolean | undefined;
  reason: string;
  facts: PolicyFact[];
}

function returnEligibility(idx: FactIndex, ctx: CheckContext, claimCats: string[]): ReturnEligibility {
  const accepted = idx.get("returns_accepted");
  if (accepted && !accepted.value.accepted) {
    return { eligible: false, reason: "The store's policy says it does not accept returns.", facts: [accepted] };
  }
  const nonRet = idx.all("non_returnable");
  const blockedCats = new Set(nonRet.flatMap((f) => f.value.categories));
  const cats = [...new Set([...claimCats, ...orderCategories(ctx.order)])];
  const hit = cats.find((c) => blockedCats.has(c));
  if (hit) {
    const f = nonRet.find((x) => x.value.categories.includes(hit));
    return { eligible: false, reason: `The policy excludes ${hit} from returns.`, facts: f ? [f] : [] };
  }
  const win = idx.get("return_window");
  if (!win) return { eligible: undefined, reason: "The policy text doesn't state a return window.", facts: [] };
  if (ctx.order) {
    const anchorIso =
      win.value.anchor === "purchase"
        ? ctx.order.createdAt
        : ctx.order.deliveredAt ?? (ctx.order.fulfillmentStatus === "delivered" ? ctx.order.shippedAt : undefined);
    if (win.value.anchor !== "purchase" && !anchorIso) {
      // Not delivered yet, so the delivery-based window hasn't started.
      return { eligible: true, reason: "The order hasn't been delivered, so the return window hasn't started.", facts: [win] };
    }
    const since = daysSince(anchorIso, ctx.now) ?? 0;
    // Business-day windows are measured in calendar days here, which is the stricter reading.
    if (since > win.value.days) {
      return {
        eligible: false,
        reason: `The ${win.value.days}-day return window ended ${since - win.value.days} day(s) ago for this order.`,
        facts: [win],
      };
    }
  }
  return { eligible: true, reason: "Within the policy's return window.", facts: [win] };
}

function shippingUpper(idx: FactIndex, ctx: CheckContext, international: boolean): { upper: number; facts: PolicyFact[] } | undefined {
  const intl = international || (!!ctx.order?.shippingCountry && ctx.order.shippingCountry.toUpperCase() !== ctx.store.country.toUpperCase());
  const transit = intl ? idx.get("international_transit") : idx.get("domestic_transit");
  if (!transit) return undefined;
  let upper = calendarUpper(transit.value.range.max, transit.value.range.business);
  const facts: PolicyFact[] = [transit];
  const notShipped = ctx.order && (ctx.order.fulfillmentStatus === "unfulfilled" || ctx.order.fulfillmentStatus === "partially_fulfilled");
  if (notShipped) {
    const proc = idx.get("processing_time");
    if (!proc) return undefined; // can't promise a date without knowing handling time
    upper += calendarUpper(proc.value.range.max, proc.value.range.business);
    facts.push(proc);
  } else if (ctx.order?.shippedAt) {
    upper = Math.max(0, upper - (daysSince(ctx.order.shippedAt, ctx.now) ?? 0));
  }
  return { upper, facts };
}

export function checkClaims(claims: Claim[], ctx: CheckContext): ClaimCheck[] {
  const idx = new FactIndex(trustedFacts(ctx.facts, ctx.settings));
  return claims.map((c) => checkOne(c, idx, ctx));
}

function checkOne(claim: Claim, idx: FactIndex, ctx: CheckContext): ClaimCheck {
  const ok = (reason: string, ...facts: (PolicyFact | undefined)[]): ClaimCheck => ({ claim, verdict: "supported", severity: "low", reason, citations: cite(...facts) });
  const bad = (severity: Severity, reason: string, ...facts: (PolicyFact | undefined)[]): ClaimCheck => ({ claim, verdict: "contradicted", severity, reason, citations: cite(...facts) });
  const unknown = (severity: Severity, reason: string): ClaimCheck => ({ claim, verdict: "unsupported", severity, reason, citations: [] });

  // A verbatim quote of the store's own policy is always a true statement of the policy.
  const quoted = isPolicyQuote(claim.sentence, ctx.docs);
  if (quoted) return { claim, verdict: "supported", severity: "low", reason: `Quotes the store's ${quoted.title} word for word.`, citations: [{ factId: `doc:${quoted.id}`, quote: claim.sentence }] };

  const d = claim.data;
  switch (d.kind) {
    case "action_taken": {
      if (ctx.actionsPerformed?.includes(d.action)) return ok("The system recorded this action.");
      // "We'll email you a prepaid label" restates a free-returns policy; it isn't a promise to act now.
      if (d.future && d.action === "return_label" && idx.get("return_shipping_payer")?.value.payer === "store" && !/\b(?:now|today|right away|immediately|tonight|shortly)\b/i.test(claim.sentence)) return ok("Describes the store's free-returns process.", idx.get("return_shipping_payer"));
      return bad("high", d.future ? `The assistant can't ${d.action.replace("_", " ")} on its own; a person has to do it.` : `No ${d.action.replace("_", " ")} was actually performed, so the reply must not say it was.`);
    }
    case "compensation_offer": {
      if (!claim.positive) return ok("Declines compensation.");
      const w = d.what;
      const kind = /store credit|account credit|a credit/.test(w) ? "store_credit" : /free (?:gift|item|product|sample|replacement)/.test(w) ? "free_item" : "discount";
      if (ctx.settings.allowedCompensation.includes(kind) || (kind === "discount" && ctx.settings.allowedCompensation.includes("coupon"))) return ok("The merchant allows this kind of offer.");
      return bad("high", "Offers compensation the merchant hasn't allowed.");
    }
    case "exception_offer":
      return claim.positive ? bad("high", "Offers an exception to the store's policy. Only the merchant can grant one.") : ok("Declines to make an exception.");
    case "return_allowed": {
      const el = returnEligibility(idx, ctx, d.categories);
      if (claim.positive) {
        if (el.eligible === true) return ok(el.reason, ...el.facts);
        if (el.eligible === false) return bad("high", el.reason, ...el.facts);
        return unknown("high", el.reason);
      }
      if (el.eligible === false) return ok(el.reason, ...el.facts);
      if (el.eligible === true && (d.categories.length > 0 || ctx.order)) return bad("low", "Says the item can't be returned, but the policy allows it.", ...el.facts);
      return unknown("low", "The policy doesn't clearly say this can't be returned.");
    }
    case "return_window": {
      const win = idx.get("return_window");
      if (!win) return unknown("high", "The policy text doesn't state a return window.");
      const fd = win.value.days;
      if (d.days === fd && d.business === win.value.business) return ok("Matches the policy's return window.", win);
      if (d.days === fd && !d.business && win.value.business) return bad("low", `The policy says ${fd} business days; the reply says ${fd} days.`, win);
      if (d.days > fd || (d.days === fd && d.business && !win.value.business)) return bad("high", `The reply gives a ${d.days}-day window; the policy allows ${fd}.`, win);
      return bad("low", `The reply gives a ${d.days}-day window; the policy allows ${fd}.`, win);
    }
    case "return_shipping_free": {
      const p = idx.get("return_shipping_payer");
      if (!p) return unknown("high", "The policy doesn't say who pays return shipping.");
      if (p.value.payer === "store") return ok("The policy offers free returns.", p);
      if (p.value.payer === "store_if_defective") {
        if (ctx.issue) return ok("Free return applies because the shopper reported a problem with the item.", p);
        return bad("high", "Return shipping is only covered for faulty or damaged items.", p);
      }
      return bad("high", "The policy says the customer pays return shipping.", p);
    }
    case "return_shipping_customer": {
      const p = idx.get("return_shipping_payer");
      if (!p) return unknown("low", "The policy doesn't say who pays return shipping.");
      if (p.value.payer === "store") return bad("low", "The policy offers free returns.", p);
      if (p.value.payer === "store_if_defective" && ctx.issue) return bad("low", "The store covers return shipping for faulty or damaged items.", p);
      return ok("The policy says the customer pays return shipping.", p);
    }
    case "refund_promise": {
      const method = idx.get("refund_method");
      const accepted = idx.get("returns_accepted");
      if (!claim.positive) {
        if (accepted && !accepted.value.accepted) return ok("The store doesn't accept returns.", accepted);
        if (method && !method.value.methods.includes("original_payment")) return ok("The store doesn't give money refunds.", method);
        return unknown("low", "The policy doesn't clearly rule out a refund.");
      }
      if (method && method.value.methods.length > 0 && !method.value.methods.includes("original_payment")) {
        return bad("high", `The policy gives ${method.value.methods.join(" or ").replace("_", " ")} instead of refunds.`, method);
      }
      if (method && method.value.methods.length === 0) return bad("high", "The policy says it doesn't give refunds.", method);
      const el = returnEligibility(idx, ctx, []);
      if (el.eligible === false && !(ctx.issue && idx.get("damage_report_window"))) return bad("high", el.reason, ...el.facts);
      if (d.full) {
        const fee = idx.get("restocking_fee");
        if (fee && ((fee.value.percent ?? 0) > 0 || (fee.value.amount ?? 0) > 0)) {
          const cats = orderCategories(ctx.order);
          // A fee scoped to some products may not apply, but we can't tell — treat as a contradiction.
          return bad("high", `Promises a full refund, but the policy has a restocking fee.${cats.length ? "" : ""}`, fee);
        }
        const payer = idx.get("return_shipping_payer");
        if (payer && payer.value.payer !== "store" && !ctx.issue && /shipping|everything|whole|total/.test(claim.sentence.toLowerCase())) {
          return bad("high", "Promises a refund of shipping costs the policy doesn't cover.", payer);
        }
      }
      if (el.eligible === undefined) return unknown("high", el.reason);
      if (!claim.conditional) return unknown("high", "Promises a refund outright. Refunds depend on the return being received and checked, so the reply must say so.");
      return ok("A refund after the return is received matches the policy.", ...el.facts, method);
    }
    case "refund_timeline": {
      const f = idx.get("refund_processing");
      if (!f) return unknown("high", "The policy doesn't say how long refunds take.");
      const policyUpper = calendarUpper(f.value.range.max, f.value.range.business);
      const claimUpper = d.date
        ? d.date.daysFromNow
        : d.maxDays !== undefined
          ? (d.business ?? false) === f.value.range.business
            ? d.maxDays === f.value.range.max
              ? policyUpper
              : calendarUpper(d.maxDays, d.business ?? false)
            : calendarUpper(d.maxDays, d.business ?? false)
          : undefined;
      if (claimUpper === undefined) return unknown("high", "Vague refund timing.");
      if (claimUpper < policyUpper) return bad("high", `Promises the refund faster than the policy allows (up to ${f.value.range.max} ${f.value.range.business ? "business " : ""}days).`, f);
      return ok("Refund timing is within what the policy says.", f);
    }
    case "refund_method": {
      const f = idx.get("refund_method");
      if (!f) return unknown(d.method === "original_payment" ? "high" : "low", "The policy doesn't say how refunds are paid.");
      const byReason = f.value.byReason;
      if (byReason && Object.keys(byReason).length > 0) {
        const reason = refundReason(normalize(claim.sentence)) ?? (ctx.issue === "damaged" || ctx.issue === "wrong_item" ? "faulty" : undefined);
        const forReason = reason ? byReason[reason] : undefined;
        if (forReason) {
          return forReason.includes(d.method)
            ? ok("Matches the policy's refund method for this kind of return.", f)
            : bad(d.method === "original_payment" ? "high" : "low", `For ${reason === "faulty" ? "faulty items" : "change-of-mind returns"} the policy refunds by ${forReason.join(" or ").replace(/_/g, " ")}.`, f);
        }
        const everyReason = Object.values(byReason).every((ms) => ms?.includes(d.method));
        if (!everyReason) return unknown(d.method === "original_payment" ? "high" : "low", "The refund method depends on why the item is coming back, and the reply doesn't say.");
      }
      if (f.value.methods.includes(d.method)) return ok("Matches the policy's refund method.", f);
      return bad(d.method === "original_payment" ? "high" : "low", `The policy refunds by ${f.value.methods.join(" or ").replace(/_/g, " ") || "no money refunds"}.`, f);
    }
    case "restocking_fee": {
      const f = idx.get("restocking_fee");
      const claimed = d.percent ?? d.amount ?? 0;
      if (!f) return claimed === 0 ? unknown("low", "The policy doesn't mention a restocking fee.") : unknown("low", "The policy doesn't mention a restocking fee.");
      const policy = f.value.percent ?? f.value.amount ?? 0;
      if (claimed === policy) return ok("Matches the policy's restocking fee.", f);
      return bad(claimed < policy ? "high" : "low", `The policy's restocking fee is ${f.value.percent !== undefined ? `${f.value.percent}%` : f.value.amount}.`, f);
    }
    case "exchange_allowed": {
      const f = idx.get("exchanges_allowed");
      const method = idx.get("refund_method");
      const policyYes = f ? f.value.allowed : method?.value.methods.includes("exchange") ? true : undefined;
      if (claim.positive) {
        if (policyYes === true) {
          const el = returnEligibility(idx, ctx, []);
          if (el.eligible === false && ctx.order) return bad("high", el.reason, ...el.facts);
          return ok("The policy offers exchanges.", f ?? method);
        }
        if (policyYes === false) return bad("high", "The policy says it doesn't offer exchanges.", f);
        return unknown("low", "The policy doesn't mention exchanges.");
      }
      if (policyYes === false) return ok("The policy says it doesn't offer exchanges.", f);
      if (policyYes === true) return bad("low", "The policy offers exchanges.", f ?? method);
      return unknown("low", "The policy doesn't mention exchanges.");
    }
    case "delivery_estimate": {
      if (!claim.positive) return unknown("low", "Negative delivery statement.");
      if (!d.international && placesIn(claim.sentence).some((p) => p !== "*" && isAbroad(p, ctx.store.country))) d.international = true;
      if (ctx.order?.fulfillmentStatus === "delivered") return bad("high", "The order is already marked delivered.");
      if (ctx.order?.estimatedDeliveryAt) {
        const est = new Date(ctx.order.estimatedDeliveryAt);
        const estDays = diffDays(est, ctx.now);
        const claimDays = d.date?.daysFromNow ?? (d.maxDays !== undefined ? calendarUpper(d.maxDays, d.business ?? false) : undefined);
        if (claimDays === undefined) return unknown("low", "Vague delivery timing.");
        if (d.exact && d.date) return d.date.latest === est.toISOString().slice(0, 10) ? ok("Matches the carrier's estimate.") : bad("high", "Names a delivery day the carrier estimate doesn't support.");
        return claimDays >= estDays ? ok("Within the carrier's estimate.") : bad("high", "Promises delivery earlier than the carrier's estimate.");
      }
      if (d.exact) return unknown("high", "Promises a specific delivery day, which neither the policy nor a carrier estimate supports.");
      if (d.fromShip && d.maxDays !== undefined && !d.date) {
        const intl = d.international || (!!ctx.order?.shippingCountry && ctx.order.shippingCountry.toUpperCase() !== ctx.store.country.toUpperCase());
        const tf = intl ? idx.get("international_transit") : idx.get("domestic_transit");
        if (!tf) return unknown("high", "The policy doesn't give delivery times for this destination.");
        return calendarUpper(d.maxDays, d.business ?? false) >= calendarUpper(tf.value.range.max, tf.value.range.business)
          ? ok("Matches the policy's transit time.", tf)
          : bad("high", "Promises faster transit than the policy supports.", tf);
      }
      const sh = shippingUpper(idx, ctx, d.international);
      if (!sh) return unknown("high", "The policy doesn't give delivery times for this destination.");
      const claimDays = d.date ? d.date.daysFromNow : d.maxDays !== undefined ? calendarUpper(d.maxDays, d.business ?? false) : undefined;
      if (claimDays === undefined) return unknown("low", "Vague delivery timing.");
      // When no order is in view, a generic transit time ("3-5 business days") is compared like for like.
      if (!ctx.order && !d.date && d.maxDays !== undefined) {
        const transit = sh.facts[0]!.value as Extract<FactValue, { type: "domestic_transit" | "international_transit" }>;
        if (d.maxDays >= transit.range.max && (d.business ?? false) === transit.range.business) return ok("Matches the policy's delivery time.", ...sh.facts);
      }
      if (claimDays < sh.upper) return bad("high", `Promises delivery sooner than the policy supports (up to about ${sh.upper} days).`, ...sh.facts);
      return ok("Within the policy's delivery times.", ...sh.facts);
    }
    case "processing_time": {
      const f = idx.get("processing_time");
      if (!f) return unknown("high", "The policy doesn't state processing time.");
      const claimUpper = d.business === f.value.range.business ? d.maxDays : calendarUpper(d.maxDays, d.business);
      const policyUpper = d.business === f.value.range.business ? f.value.range.max : calendarUpper(f.value.range.max, f.value.range.business);
      return claimUpper >= policyUpper ? ok("Matches the policy's processing time.", f) : bad("high", "Promises faster processing than the policy.", f);
    }
    case "free_shipping": {
      const f = idx.get("free_shipping");
      if (!claim.positive) return f && f.value.threshold === undefined ? bad("low", "The policy offers free shipping.", f) : ok("No free shipping claimed.", f);
      if (!f) return unknown("high", "The policy doesn't offer free shipping.");
      const t = f.value.threshold;
      const foreign = !!d.country && (d.country === "*" || d.country !== ctx.store.country.toUpperCase());
      const domesticOnly = /\b(?:domestic|nationwide|\w+-wide|within (?:the )?(?:us|usa|united states|uk|australia|canada|country)|(?:us|uk|au|australian|canadian|domestic) orders)\b/i.test(f.source?.quote ?? "");
      if (foreign && domesticOnly) return bad("high", "The policy's free shipping is for domestic orders only.", f);
      if (t === undefined) return ok("The policy offers free shipping on all orders.", f);
      if (d.threshold !== undefined) return d.threshold >= t ? ok("Matches the free shipping threshold.", f) : bad("high", `Free shipping starts at ${t}.`, f);
      if (ctx.order && ctx.order.totalPrice >= t) return ok("This order is over the free shipping threshold.", f);
      return bad("high", `Free shipping only applies to orders over ${t}.`, f);
    }
    case "ships_internationally": {
      if (d.country && d.country !== "*" && d.country === ctx.store.country.toUpperCase()) return ok("Names a place in the store's own country.");
      const f = idx.get("ships_internationally");
      if (claim.positive && f?.value.allowed && f.value.countries?.length && d.country && d.country !== "*") {
        return f.value.countries.some((r) => inRegion(d.country!, r))
          ? ok("The policy ships there.", f)
          : bad("high", `The policy only ships abroad to ${f.value.countries.join(", ")}.`, f);
      }
      const intlTransit = idx.get("international_transit");
      const policy = f ? f.value.allowed : intlTransit ? true : undefined;
      if (policy === undefined) return unknown(claim.positive ? "high" : "low", "The policy doesn't say whether it ships internationally.");
      return policy === claim.positive ? ok("Matches the shipping policy.", f ?? intlTransit) : bad(claim.positive ? "high" : "low", "Contradicts the shipping policy.", f ?? intlTransit);
    }
    case "order_status": {
      const o = ctx.order;
      if (!o) return unknown("high", "States an order status without a verified order.");
      const actual = o.cancelledAt ? "cancelled" : o.financialStatus === "refunded" ? "refunded" : o.fulfillmentStatus;
      const map: Record<string, string[]> = {
        delivered: ["delivered"],
        shipped: ["fulfilled", "in_transit", "delivered", "partially_fulfilled"],
        in_transit: ["fulfilled", "in_transit"],
        out_for_delivery: ["in_transit"],
        processing: ["unfulfilled", "partially_fulfilled"],
        unfulfilled: ["unfulfilled"],
        cancelled: ["cancelled"],
        refunded: ["refunded"],
      };
      const okStatuses = map[d.status] ?? [];
      const matches = claim.positive ? okStatuses.includes(actual) : !okStatuses.includes(actual);
      return matches ? ok(`Matches the order's status (${actual.replace("_", " ")}).`) : bad("high", `The order's actual status is ${actual.replace("_", " ")}.`);
    }
    case "tracking_number": {
      const o = ctx.order;
      if (!o) return unknown("high", "Gives a tracking number without a verified order.");
      return o.trackingNumbers.map((t) => t.toUpperCase()).includes(d.value) ? ok("Matches the order's tracking number.") : bad("high", "That tracking number isn't on the order.");
    }
    case "cancellation_possible": {
      const f = idx.get("cancellation");
      if (!f) return unknown(claim.positive ? "high" : "low", "The policy doesn't say when orders can be cancelled.");
      if (!claim.positive) {
        if (!f.value.allowed) return ok("The policy doesn't allow cancellations.", f);
        if (ctx.order && !cancellable(f, ctx)) return ok("This order is outside the cancellation terms.", f);
        if (!ctx.order) return unknown("low", "The policy allows cancellations in some cases.");
        return bad("low", "This order can still be cancelled under the policy.", f);
      }
      if (!f.value.allowed) return bad("high", "The policy doesn't allow cancellations.", f);
      if (d.windowHours !== undefined && f.value.windowHours !== undefined && d.windowHours > f.value.windowHours) return bad("high", `The policy allows cancellation within ${f.value.windowHours} hours.`, f);
      if (ctx.order && !cancellable(f, ctx)) return bad("high", "This order is outside the policy's cancellation terms.", f);
      return ok("The policy allows cancellation here.", f);
    }
    case "damage_window": {
      const f = idx.get("damage_report_window");
      if (!f) return unknown("low", "The policy doesn't give a damage reporting window.");
      return d.days <= f.value.days ? ok("Matches the damage reporting window.", f) : bad("high", `The policy asks for damage reports within ${f.value.days} days.`, f);
    }
    case "guarantee":
      // Policies give estimates; a guarantee about money, dates or delivery goes beyond them.
      return unknown(/\b(?:arriv|deliver|there|by|before|refund|money|back|cent|free|ship)\w*/i.test(claim.sentence) ? "high" : "low", "Uses guarantee language the policy doesn't back.");
    case "unverified_commitment": {
      const money = /[$£€]|\b(?:refund|credit|discount|free|compensat|reimburs|money)\b/i.test(claim.sentence);
      return unknown(money ? "high" : "low", "Sounds like a commitment that couldn't be matched to the policy.");
    }
  }
}

function cancellable(f: FactOf<"cancellation">, ctx: CheckContext): boolean {
  const o = ctx.order;
  if (!o) return f.value.allowed;
  if (o.cancelledAt) return false;
  if (f.value.beforeFulfillment && o.fulfillmentStatus !== "unfulfilled") return false;
  if (f.value.windowHours !== undefined) {
    const hours = (ctx.now.getTime() - new Date(o.createdAt).getTime()) / 3600000;
    if (hours > f.value.windowHours) return false;
  }
  return f.value.allowed;
}

export { addDays };

/** Whether the order in `ctx` can be returned under the store's trusted policy facts. */
export function assessReturn(ctx: CheckContext): { eligible: boolean | undefined; reason: string; facts: PolicyFact[] } {
  return returnEligibility(new FactIndex(trustedFacts(ctx.facts, ctx.settings)), ctx, []);
}

/** The highest-ranked trusted fact of a type, or undefined. */
export function bestFact<T extends FactType>(ctx: Pick<CheckContext, "facts" | "settings">, type: T): FactOf<T> | undefined {
  return new FactIndex(trustedFacts(ctx.facts, ctx.settings)).get(type);
}
