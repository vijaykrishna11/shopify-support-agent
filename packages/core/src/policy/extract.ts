import { findDurations, findMoney, findPercents, toDays, toHours, type ParsedDuration } from "../text/numbers.js";
import { segment, type Segment } from "../text/segment.js";
import { isAbroad, placesIn } from "../text/places.js";
import type { DayRange, FactValue, PolicyDocument, PolicyFact, RefundMethod, RefundReason, SourceSpan } from "../types.js";

/**
 * Rule-based policy fact extraction. Every fact carries the verbatim span it came
 * from, so the merchant can see why the agent believes it and the guard can cite it.
 *
 * Rules beat an LLM here on purpose: the extractor runs on every policy change,
 * must be deterministic, and its mistakes must be explainable. An LLM extractor
 * can be layered on (see llm/extractFacts.ts) but its output is accepted only when
 * the quote it cites is found verbatim in the policy.
 */

export interface ExtractionResult {
  facts: PolicyFact[];
  /** Fact types where the policy text seems to say two different things. */
  conflicts: { type: FactValue["type"]; factIds: string[] }[];
}

interface Clause {
  text: string; // lowercased clause text
  start: number; // offset in doc body
  end: number;
  sentence: Segment;
  docId: string;
  docKind: PolicyDocument["kind"];
}

const NEG = String.raw`(?:cannot|can't|can not|are not|aren't|is not|isn't|will not|won't|may not|do not|don't|does not|doesn't|are unable to|is unable to|unable to)`;

function clausesOf(doc: PolicyDocument): Clause[] {
  const out: Clause[] = [];
  for (const s of segment(doc.body)) {
    // Split a sentence into clauses at ";", ", and", ", but", " and " before a new verb phrase.
    const splitter = /;\s+|,\s+(?:and|but|while|whereas)\s+|\s+(?:and|but)\s+(?=(?:(?:orders?|refunds?|returns?|items?|international|domestic|delivery|shipping|standard|express)\b(?:\s+[\w-]+){0,3}?\s+(?:are|is|will|must|may|can|should|take|takes|ship|arrive|in)\b|(?:we|you|it|they)\b))/gi;
    let last = 0;
    const raw = s.text;
    const pieces: [number, number][] = [];
    for (const m of raw.matchAll(splitter)) {
      pieces.push([last, m.index ?? 0]);
      last = (m.index ?? 0) + m[0].length;
    }
    pieces.push([last, raw.length]);
    for (const [a, b] of pieces) {
      const t = raw.slice(a, b).trim();
      if (!t) continue;
      const lead = raw.slice(a, b).indexOf(t);
      out.push({
        text: t.toLowerCase(),
        start: s.start + a + lead,
        end: s.start + a + lead + t.length,
        sentence: s,
        docId: doc.id,
        docKind: doc.kind,
      });
    }
  }
  return out;
}

function span(doc: PolicyDocument, c: Clause, wholeSentence = true): SourceSpan {
  const start = wholeSentence ? c.sentence.start : c.start;
  const end = wholeSentence ? c.sentence.end : c.end;
  return { docId: doc.id, start, end, quote: doc.body.slice(start, end) };
}

function rangeOf(d: ParsedDuration): DayRange {
  return { min: toDays(d.min, d.unit), max: toDays(d.max, d.unit), business: d.business };
}

const RETURN_WORD = /\b(?:return(?:s|ed|ing)?|returnable|(?:send|sent|ship|shipped|mail|mailed|post|posted|bring|brought) (?:it |them |items? )?back|(?:can|may) (?:come|go) back|exchange(?:s|d)?)\b/;
const REFUND_WORD = /\brefund(?:s|ed|ing)?\b|\bmoney back\b/;
const DAMAGE_WORD = /\b(?:damage[ds]?|defective|faulty|broken|breakages?|wrong item|incorrect item|arrived damaged|missing)\b/;

const CATEGORY_PATTERNS: [string, RegExp][] = [
  ["final sale", /\bfinal[- ]sale\b/],
  ["sale items", /\b(?:sale|discounted|marked[- ]down|reduced) (?:items?|products?|merchandise)\b|\bitems? (?:on|purchased on|bought on) sale\b/],
  ["clearance", /\bclearance\b/],
  ["gift cards", /\bgift ?cards?\b/],
  ["personalized", /\b(?:personali[sz]ed|custom(?:i[sz]ed)?|made[- ]to[- ]order|monogrammed|engraved|bespoke)\b/],
  ["intimates", /\b(?:underwear|intimates|lingerie|earrings|pierced)\b/],
  ["swimwear", /\bswim(?:wear|suits?)\b/],
  ["perishable", /\b(?:perishable|food|fresh|consumable|edible)\b/],
  ["opened or used", /\b(?:opened|used|worn|washed|burned|burnt|lit|unsealed|assembled)\b/],
  ["digital", /\b(?:digital|downloadable|download)\b/],
  ["electrical", /\b(?:electrical|electronic|electronics|batter(?:y|ies)|chargers?)\b/],
  ["hygiene", /\b(?:hygiene|cosmetics?|beauty|skincare|makeup)\b/],
];

function categoriesIn(text: string): string[] {
  const t = text.replace(/\bnon[- ]\w+/g, " ");
  const cats = CATEGORY_PATTERNS.filter(([, re]) => re.test(t)).map(([name]) => name);
  // "Sale items are final sale": the category is "sale items"; "final sale" is what happens to them.
  if (cats.length > 1 && cats.includes("final sale") && /\b(?:are|is) (?:also )?final[- ]sale\b/.test(t) && !/\bfinal[- ]sale (?:items?|products?|merchandise)\b/.test(t)) return cats.filter((c) => c !== "final sale");
  return cats;
}

/** Which kind of return a sentence is about, when it says. */
export function refundReason(t: string): RefundReason | undefined {
  if (/\bchange of mind\b|\bchanged? (?:your|their|my|his|her) mind\b|\bunwanted\b|\bno longer (?:want|need)\b|\bdoesn't fit\b|\bdon't like\b/.test(t)) return "change_of_mind";
  if (/\b(?:faulty|defective|damaged|broken|our (?:error|mistake)|wrong items?|incorrect items?|not as described)\b/.test(t)) return "faulty";
  return undefined;
}

let factCounter = 0;
function mk(value: FactValue, source: SourceSpan, confidence: number): PolicyFact {
  factCounter += 1;
  return { id: `${value.type}:${source.docId}:${source.start}:${factCounter}`, value, source, confidence, status: "auto" };
}

const PROC_RE = /\b(?:process(?:ed|ing)?|dispatch(?:ed)?|handling|production|produc(?:e|ed)|made to order|prepare(?:d)?|pack(?:ed|ing)?|pour|fulfil(?:l)?(?:ed|ment)?|ships? (?:out )?within|leaves? (?:our|the) (?:warehouse|shop|store|studio|workshop|bakery|kitchen)|leave (?:our|the) (?:warehouse|shop|store|studio|workshop)|ready to ship|business days to (?:make|create|print))\b/g;
const TRANSIT_RE = /\b(?:deliver(?:y|ed|s)?|transit|arriv(?:e|es|al)|reach(?:es)?|shipping (?:time|takes)|standard (?:shipping|delivery)|express|royal mail|usps|ups|fedex|dhl|canada post|ground|(?:we )?(?:also )?ship(?:s|ping)? to|send (?:orders )?to)\b/g;
function lastMatch(t: string, re: RegExp): number {
  let idx = -1;
  for (const m of t.matchAll(re)) idx = m.index ?? idx;
  return idx;
}

function isProcessingClause(t: string): boolean {
  return /\b(?:process(?:ed|ing)?|dispatch(?:ed)?|handling|production|produc(?:e|ed)|made to order|prepare(?:d)?|pack(?:ed|ing)?|pour|fulfil(?:l)?(?:ed|ment)?|ships? (?:out )?within|leaves? our warehouse|ready to ship|business days to (?:make|create|print))\b/.test(t);
}
function isTransitClause(t: string): boolean {
  return /\b(?:deliver(?:y|ed|s)?|transit|arriv(?:e|es|al)|takes?|reach(?:es)?|shipping (?:time|takes)|standard (?:shipping|delivery)|express|royal mail|usps|ups|fedex|dhl|canada post|ground)\b/.test(t);
}
function isInternational(t: string): boolean {
  return /\b(?:international(?:ly)?|worldwide|overseas|outside (?:of )?(?:the )?(?:us|u\.s\.|usa|united states|uk|united kingdom|canada|eu|country)|rest of (?:the )?world|abroad|global)\b/.test(t);
}

export interface PolicyExtractOptions {
  /** The store's home country (ISO code). Lets "we also ship to the United States" read as international. */
  country?: string;
}

export function extractPolicyFacts(docs: PolicyDocument[], opts: PolicyExtractOptions = {}): ExtractionResult {
  const facts: PolicyFact[] = [];
  for (const doc of docs) {
    const clauses = clausesOf(doc);
    for (const c of clauses) {
      facts.push(...extractFromClause(doc, c, opts));
    }
  }
  return consolidate(facts);
}

/** A place in the text that is outside the store's country. */
function abroadPlace(text: string, home?: string): string | undefined {
  if (!home) return undefined;
  return placesIn(text).find((p) => p !== "*" && isAbroad(p, home));
}

function extractFromClause(doc: PolicyDocument, c: Clause, opts: PolicyExtractOptions = {}): PolicyFact[] {
  const t = c.text;
  const s = c.sentence.text.toLowerCase();
  const out: PolicyFact[] = [];
  const durations = findDurations(t);
  const hasReturn = RETURN_WORD.test(t) || /\breturn\b/.test(s);
  const hasRefund = REFUND_WORD.test(t);

  // ---- returns accepted / not accepted ----
  const noReturnsAtAll =
    /\ball (?:sales|purchases|orders) are final\b/.test(t) ||
    new RegExp(`\\bwe ${NEG} (?:accept|offer|take|process) (?:any )?returns\\b(?! (?:on|for|of) )`).test(t) ||
    /\breturns are not (?:accepted|offered|possible)\b(?! (?:on|for) )/.test(t) ||
    /^no returns(?: or (?:refunds|exchanges))?\.?$/.test(t.replace(/[^a-z .]/g, "").trim()) ||
    /\bwe (?:only|can only) accept returns (?:for|of|on) (?:damaged|defective|faulty)/.test(t) ||
    /\breturns are (?:only )?accepted only (?:for|if|when) (?:the )?(?:items?|products?|orders?) (?:is |are |arrives? )?(?:damaged|defective|faulty)/.test(t);
  if (noReturnsAtAll) {
    out.push(mk({ type: "returns_accepted", accepted: false }, span(doc, c), 0.9));
  } else if (
    /\b(?:we (?:happily |gladly )?(?:accept|offer|welcome) returns|returns are (?:accepted|welcome|free|easy)|you (?:can|may) return|(?:can|may) be (?:returned|sent back|sent|brought back|exchanged)\b(?=[^.]*\b(?:back|return|within)\b)|(?:can|may) (?:come|go) back|you (?:can|may)\b[^.]{0,40}\band return\b|eligible for (?:a )?(?:return|refund)|(?:\d+|thirty|fourteen|sixty)[- ]day return)/.test(t)
  ) {
    out.push(mk({ type: "returns_accepted", accepted: true }, span(doc, c), 0.75));
  }

  // ---- return window ----
  if (!noReturnsAtAll && (hasReturn || /\breturn (?:window|period|policy)\b/.test(s)) && durations.length > 0) {
    const isRefundTiming =
      /\brefunds?\b[^.]{0,80}\bwithin\b[^.]{0,30}\b(?:of|after|from|once)\b[^.]{0,25}\b(?:the return|your return|returns?|receiv\w*|arriv\w*|we get)/.test(t) ||
      /\b(?:refunds? (?:will be |are |is )?(?:processed|issued|credited|sent|completed)|(?:receive|see|get) (?:your |the )?refund|refund (?:to )?(?:appear|post|show)|allow .{0,20} for (?:your |the )?refund|refund (?:within|in))\b/.test(t);
    const isDamageReport = DAMAGE_WORD.test(t) && /\b(?:contact|report|notify|let us know|email|reach out|tell us|inform)\b/.test(t);
    const isWindow =
      /\b(?:within|up to|have|of|for)\b[^.]{0,25}\b(?:days?|weeks?|months?)\b[^.]{0,40}\b(?:of|from|after|following)\b[^.]{0,30}\b(?:deliver|receiv|receipt|purchase|order|ship|arriv|dispatch)/.test(t) ||
      /\b(?:\d+|[a-z]+(?:\s*\(\d+\))?)[- ]day (?:return|refund|exchange|money[- ]back)/.test(t) ||
      /\breturn (?:window|period)\b/.test(t) ||
      /\b(?:have|get|given)\b[^.]{0,20}\b(?:days?|weeks?)\b[^.]{0,10}\bto (?:return|request|start|initiate|send)/.test(t) ||
      /\b(?:return|exchange)[^.]{0,60}\bwithin\b[^.]{0,20}\b(?:days?|weeks?|months?)\b/.test(t);
    if (isWindow && !isRefundTiming && !isDamageReport) {
      const d = durations[0]!;
      const anchor = /\b(?:deliver(?:y|ed)|receiv(?:e|ed|ing)|receipt|arriv(?:al|es|ed)|get your)\b/.test(t)
        ? "delivery"
        : /\b(?:purchase|order(?:ed)?|bought|placed|buying|checkout|date of sale|invoice)\b/.test(t)
          ? "purchase"
          : "unspecified";
      out.push(
        mk(
          { type: "return_window", days: toDays(d.max, d.unit), business: d.business, anchor },
          span(doc, c),
          anchor === "unspecified" ? 0.7 : 0.9,
        ),
      );
    }
  }

  // ---- non-returnable categories ----
  const negReturn =
    new RegExp(`\\b${NEG} (?:be )?(?:eligible for )?(?:returned|refunded|exchanged|returns?|refunds?|exchanges?)\\b`).test(t) ||
    /\bnon[- ]?(?:returnable|refundable)\b/.test(t) ||
    /\b(?:is|are) not (?:returnable|refundable)\b/.test(t) ||
    /\bnot (?:eligible|accepted) for (?:return|refund|exchange)s?\b/.test(t) ||
    /\b(?:no|we do not accept|we don't accept) returns (?:on|for|of)\b/.test(t) ||
    /\bexcluded from (?:our )?(?:returns?|refunds?)\b/.test(t) ||
    /\b(?:are|is) final sale\b|\bsold as final\b|\bfinal sale (?:items?|products?)?\s*(?:are|is)?\s*(?:final|not)/.test(t) ||
    /\bexcept(?:ions?)?\b.{0,40}\b(?:final sale|gift cards?|personali[sz]ed|sale items)\b/.test(t) ||
    /\b(?:cannot|can't) accept returns (?:on|for|of)\b/.test(t);
  if (negReturn && !noReturnsAtAll) {
    const cats = categoriesIn(t);
    // "worn or washed" items are conditions, not product categories, unless the clause
    // is about the product itself ("opened candles"). Keep them but with lower confidence.
    if (cats.length > 0) {
      const onlyCondition = cats.every((x) => x === "opened or used");
      out.push(mk({ type: "non_returnable", categories: cats }, span(doc, c), onlyCondition ? 0.6 : 0.85));
    }
  } else if (/\bfinal[- ]sale\b/.test(t) && !/\bnot final sale\b/.test(t)) {
    // "Items marked Final Sale" in a returns policy usually means no returns.
    if (/\b(?:returns?|refunds?|exchanges?)\b/.test(s) || /\bmarked\b/.test(t)) {
      out.push(mk({ type: "non_returnable", categories: ["final sale"] }, span(doc, c), 0.65));
    }
  }

  // ---- who pays return shipping ----
  const payerCustomer =
    /\b(?:customers?|buyers?|you|the purchaser)\b[^.]{0,30}\b(?:is|are|will be)\s+responsible for\b[^.]{0,40}\b(?:return|shipping|postage|delivery)\b/.test(t) ||
    /\breturn (?:shipping|postage|delivery)(?: costs?| fees?| charges?)? (?:is|are) (?:the (?:customer|buyer)'s responsibility|non[- ]?refundable|at (?:your|the customer's|the buyer's) (?:own )?(?:cost|expense)|paid by (?:you|the customer|the buyer)|not (?:covered|refunded|included))\b/.test(t) ||
    new RegExp(`\\bwe ${NEG} (?:cover|pay for|refund|reimburse) (?:the cost of )?(?:return|original) (?:shipping|postage)`).test(t) ||
    /\b(?:pay|cover)\b[^.]{0,15}\b(?:for )?(?:the )?(?:cost of )?(?:return|returning)[^.]{0,10}\b(?:shipping|postage|delivery)\b/.test(t) && /\b(?:you|customer|buyer)\b/.test(t) && !/\bwe (?:will |'ll )?(?:pay|cover)\b/.test(t) ||
    /\b(?:return )?(?:shipping|postage) (?:costs?|fees?) (?:will be|are|is) deducted\b/.test(t) ||
    /\breturn (?:shipping|postage)[^.]{0,20}\b(?:is|are) the responsibility of (?:the )?(?:customer|buyer|purchaser|you)\b/.test(t) ||
    /\bat (?:your|the customer's|the buyer's) own (?:cost|expense)\b/.test(t) && hasReturn ||
    /\b(?:customers?|buyers?|you|shoppers?) (?:pay|pays|cover|covers)\b[^.]{0,20}\breturn (?:shipping|postage|delivery|freight)\b/.test(t);
  const payerStore =
    /\bfree returns?\b/.test(t) && !new RegExp(`${NEG}[^.]{0,10}free returns`).test(t) ||
    /\b(?:prepaid|pre-paid|free) (?:return )?(?:shipping |postage )?label\b/.test(t) ||
    /\breturn (?:shipping|postage) is (?:free|on us|covered|complimentary)\b/.test(t) ||
    /\bwe (?:will |'ll )?(?:cover|pay for|refund|reimburse) (?:the cost of )?(?:return|your return) (?:shipping|postage)\b/.test(t) ||
    /\breturns are (?:always )?free\b/.test(t);
  const defectiveException = /\bunless\b[^.]{0,40}\b(?:faulty|defective|damaged|our (?:error|mistake)|incorrect|wrong)\b|\bexcept (?:for|when|if)\b[^.]{0,40}\b(?:faulty|defective|damaged)\b/.test(t) ||
    /\bif (?:the item|an item|your item|it) (?:is|was|arrived|arrives) (?:faulty|defective|damaged)[^.]{0,60}\b(?:we|our)\b[^.]{0,20}\b(?:cover|pay|refund|send)/.test(t);
  if (payerCustomer) {
    out.push(mk({ type: "return_shipping_payer", payer: defectiveException ? "store_if_defective" : "customer" }, span(doc, c), 0.85));
  } else if (payerStore) {
    out.push(mk({ type: "return_shipping_payer", payer: "store" }, span(doc, c), 0.85));
  }

  // ---- refund method ----
  if (hasRefund || hasReturn || /\bstore credit\b/.test(t)) {
    const methods: RefundMethod[] = [];
    const negOriginal = new RegExp(`${NEG} (?:offer |issue |give |provide |make )?refunds? (?:to|on|back to) (?:your |the )?original`).test(t);
    if (!negOriginal && /\boriginal (?:form of )?(?:payment|method|card)\b|\bsame (?:payment )?method\b|\bback to (?:your|the) (?:card|account)\b/.test(t)) methods.push("original_payment");
    if (/\b(?:store|shop|account) credit\b|\bgift (?:card|voucher) (?:credit|for the value)\b|\bcredit (?:note|voucher)\b/.test(t)) methods.push("store_credit");
    if (/\bexchanges? only\b|\bonly (?:offer|accept) exchanges\b|\bfor an exchange\b(?=.*\bonly\b)/.test(t)) methods.push("exchange");
    if (/\bor (?:an? )?exchange\b/.test(t) && methods.includes("store_credit")) methods.push("exchange");
    const noCashRefund = negOriginal || new RegExp(`\\b(?:we ${NEG} (?:offer|issue|give|provide) (?:cash )?refunds|no (?:cash )?refunds|refunds are not (?:offered|available|issued))\\b`).test(t);
    const reason = refundReason(t);
    if (methods.length > 0) {
      const ms = [...new Set(methods)];
      out.push(mk(reason ? { type: "refund_method", methods: ms, byReason: { [reason]: ms } } : { type: "refund_method", methods: ms }, span(doc, c), 0.8));
    } else if (noCashRefund) {
      out.push(mk({ type: "refund_method", methods: [] }, span(doc, c), 0.6));
    }
  }

  // ---- refund processing time ----
  if (hasRefund && durations.length > 0) {
    const timing =
      /\b(?:refunds? (?:will be |are |is |may take |can take |takes? )?(?:processed|issued|credited|sent|completed|refunded|returned|applied|posted)?\s*(?:within|in|up to)|(?:receive|see|get) (?:your |the |a )?refund|refund (?:to )?(?:appear|post|show|reflect)|allow\b[^.]{0,30}\bfor (?:your |the |a )?refund|refund (?:within|in)|refunds? (?:may |can |will )?take)\b/.test(t) ||
      /\bprocess (?:your |the |a )?refund\b/.test(t) ||
      /\brefunded\b[^.]{0,60}\bwithin\b/.test(t) ||
      /\brefunds? (?:are|will be|is) (?:made|paid|sent)\b[^.]{0,60}\bwithin\b/.test(t) ||
      /\brefunds?\b[^.]{0,60}\bwithin\b[^.]{0,30}\b(?:of|after|from|once)\b[^.]{0,25}\b(?:the return|your return|returns?|receiv\w*|arriv\w*|we get)/.test(t);
    const windowCue = /\b(?:of|from|after) (?:the )?(?:date of )?(?:delivery|purchase)\b/.test(t) && !/\breceiv(?:e|ing) (?:your |the )?return\b/.test(t);
    if (timing && !windowCue) {
      const d = durations[durations.length - 1]!;
      out.push(mk({ type: "refund_processing", range: rangeOf(d) }, span(doc, c), 0.85));
    }
  }

  // ---- restocking fee ----
  if (/\brestocking\b/.test(t)) {
    if (/\bno restocking fee|\bwithout (?:a )?restocking fee|\bdo(?:es)? not charge (?:a )?restocking|\bnever charge (?:a )?restocking/.test(t)) {
      out.push(mk({ type: "restocking_fee", percent: 0 }, span(doc, c), 0.85));
    } else {
      const p = findPercents(t)[0];
      const money = findMoney(c.sentence.text)[0];
      if (p) out.push(mk({ type: "restocking_fee", percent: p.value }, span(doc, c), 0.9));
      else if (money) out.push(mk({ type: "restocking_fee", amount: money.amount }, span(doc, c), 0.85));
    }
  }

  // ---- exchanges ----
  if (/\bexchang/.test(t) || /\bseparate purchase\b/.test(t)) {
    const no =
      new RegExp(`\\b(?:we ${NEG} (?:offer|accept|do|process|provide) (?:direct )?exchanges|no exchanges|exchanges are not (?:offered|available|accepted|possible)|(?:cannot|can't) (?:be )?exchanged|we ${NEG} (?:accept|offer) returns or exchanges)\\b`).test(t) ||
      /\breturn the item\b[^.]{0,80}\b(?:separate|new) purchase\b/.test(s);
    const yes =
      /\b(?:we (?:offer|accept|provide|do|are happy to (?:offer|process)|gladly (?:offer|accept)) (?:free )?exchanges?|exchanges are (?:accepted|available|free|welcome|easy|always free)|you (?:can|may) (?:request an? |make an? )?exchange|(?:can|may) be exchanged|eligible for (?:an )?exchange|exchanges? only|for an exchange|or (?:an? )?exchange|(?:we're|we are) (?:happy|glad) to exchange)\b/.test(t);
    if (no) out.push(mk({ type: "exchanges_allowed", allowed: false }, span(doc, c), 0.85));
    else if (yes && !negReturn) out.push(mk({ type: "exchanges_allowed", allowed: true }, span(doc, c), 0.75));
  }

  // ---- cancellation ----
  if (/\bcancel/.test(t)) {
    const notAllowed =
      new RegExp(`\\b(?:orders? (?:${NEG}|can no longer) be (?:cancell?ed|changed|modified)|we ${NEG} (?:cancel|accept cancell?ations)|no cancell?ations|cancell?ations are not (?:accepted|possible|available))`).test(t) &&
      !/\b(?:once|after)\b[^.]{0,30}\b(?:ship|dispatch|fulfil|process)|\bhas shipped\b|\bhas been (?:shipped|fulfilled|dispatched)\b|\bif\b/.test(t);
    const afterShip = new RegExp(`\\b(?:${NEG}|can no longer) be cancell?ed\\b[^.]{0,40}\\b(?:once|after|if)\\b[^.]{0,30}\\b(?:ship|dispatch|fulfil|process|shipped)`).test(t) ||
      /\bonce (?:an |your |the )?orders? (?:has |have )?(?:shipped|been (?:shipped|fulfilled|dispatched|processed))[^.]{0,40}\bcancel/.test(t);
    const hoursDur = durations.find((d) => d.unit === "hour" || d.unit === "day");
    const withinWindow = /\b(?:within|up to)\b/.test(t) && hoursDur && /\b(?:of|after|from)\b[^.]{0,30}\b(?:placing|placed|purchase|order|checkout|ordering)/.test(t);
    const beforeShip = /\b(?:before|until|till) (?:it|your order|the order|orders?|an order|they|items?) (?:ships?|has shipped|is shipped|(?:is|has been) (?:fulfilled|dispatched|processed)|leaves?)\b/.test(t) || /\b(?:as long as|provided|if) (?:it|your order|the order) (?:has not|hasn't) (?:yet )?(?:shipped|been (?:shipped|fulfilled|dispatched|processed))\b/.test(t);
    if (withinWindow && hoursDur) {
      out.push(mk({ type: "cancellation", allowed: true, windowHours: toHours(hoursDur.max, hoursDur.unit), beforeFulfillment: beforeShip || afterShip || undefined }, span(doc, c), 0.85));
    } else if (beforeShip || afterShip) {
      out.push(mk({ type: "cancellation", allowed: true, beforeFulfillment: true }, span(doc, c), 0.75));
    } else if (notAllowed || /\ball orders are final once placed\b/.test(t)) {
      out.push(mk({ type: "cancellation", allowed: false }, span(doc, c), 0.85));
    }
  }
  if (/\ball orders are final once placed\b|\borders cannot be changed or cancell?ed once placed\b/.test(t) && !/\bcancel/.test(t.replace(/cancell?ed once placed/, ""))) {
    // handled above
  }

  // ---- shipping: processing / transit ----
  if (durations.length > 0 && !hasRefund && !hasReturn) {
    for (const d of durations) {
      // Look at the words before this duration inside the clause.
      const before = t.slice(Math.max(0, d.index - 70), d.index);
      const after = t.slice(d.index, Math.min(t.length, d.index + d.length + 40));
      const ctx = before + after;
      if (d.unit === "hour" && /\bcancel/.test(t)) continue;
      if (/\bcancel|\breport\b|\bcontact us\b|\btell us\b/.test(t) || DAMAGE_WORD.test(t)) continue;
      const pIdx = lastMatch(before, PROC_RE);
      const tIdx = lastMatch(before, TRANSIT_RE);
      let proc: boolean;
      let transit: boolean;
      if (pIdx >= 0 || tIdx >= 0) {
        proc = pIdx > tIdx;
        transit = !proc;
      } else {
        proc = isProcessingClause(after);
        transit = !proc && (isTransitClause(after) || isTransitClause(s.slice(0, Math.max(0, c.start - c.sentence.start))));
      }
      if (proc) {
        out.push(mk({ type: "processing_time", range: rangeOf(d) }, span(doc, c), 0.8));
      } else if (transit) {
        const intl = isInternational(ctx) || (isInternational(c.text) && !/\bdomestic\b/.test(ctx)) || !!abroadPlace(ctx, opts.country);
        out.push(mk({ type: intl ? "international_transit" : "domestic_transit", range: rangeOf(d) }, span(doc, c), intl || /\bdomestic|within the|uk|us\b/.test(ctx) ? 0.85 : 0.7));
      }
    }
  }

  // ---- free shipping ----
  if (/\bfree (?:standard |ground |uk |us |domestic )?(?:shipping|delivery|postage)\b|\bships? (?:for )?free\b|\b(?:shipping|delivery|postage) is (?:always )?free\b|\bdelivered free\b/.test(t) && !/\breturn/.test(t)) {
    const negFree = new RegExp(`${NEG}[^.]{0,15}free`).test(t);
    const money = findMoney(c.sentence.text).find((m) => m.index >= 0);
    const threshold = /\b(?:over|above|of|exceeding|more than|at least|from|or more)\b/.test(t) && money ? money : undefined;
    if (!negFree) {
      out.push(
        mk(
          threshold ? { type: "free_shipping", threshold: threshold.amount, currency: threshold.currency } : { type: "free_shipping" },
          span(doc, c),
          threshold ? 0.85 : /\ball orders\b|\balways\b|\bevery order\b/.test(t) ? 0.85 : 0.6,
        ),
      );
    }
  }

  // ---- international shipping ----
  const home = opts.country?.toUpperCase();
  const shipTo = home ? t.match(/\bwe (?:also |now |currently |happily )?(?:ship|deliver|send orders)(?: orders)? to (?:all |most |any )?([^.;]{2,60})/) : null;
  const notOutside = home ? t.match(new RegExp(`\\bwe ${NEG} (?:currently )?(?:ship|deliver)\\b[^.]{0,15}\\boutside (?:of )?(?:the )?([^.;]{2,40})`)) : null;
  const shipToPlaces = shipTo?.[1] ? placesIn(shipTo[1]).filter((p) => p !== "*" && isAbroad(p, home!)) : [];
  const outsidePlace = notOutside?.[1] ? placesIn(notOutside[1])[0] : undefined;
  if (home && outsidePlace && outsidePlace !== home && outsidePlace !== "*") {
    // "We do not ship outside the European Union" from a French store: abroad, but only to the EU.
    out.push(mk({ type: "ships_internationally", allowed: true, countries: [outsidePlace] }, span(doc, c), 0.8));
  } else if (home && outsidePlace === home) {
    out.push(mk({ type: "ships_internationally", allowed: false }, span(doc, c), 0.85));
  } else if (home && shipToPlaces.length > 0 && !new RegExp(`${NEG}`).test(t.slice(0, shipTo!.index ?? 0).slice(-20))) {
    out.push(mk({ type: "ships_internationally", allowed: true, countries: [...new Set(shipToPlaces)] }, span(doc, c), 0.8));
  } else if (/\bwe (?:ship|deliver) (?:internationally|worldwide|globally|to (?:over |more than )?\d+ countries|to most countries|around the world)\b|\binternational (?:shipping|orders|delivery) (?:is|are) available\b/.test(t)) {
    out.push(mk({ type: "ships_internationally", allowed: true }, span(doc, c), 0.85));
  } else if (
    new RegExp(`\\bwe (?:only|currently only|can only) (?:ship|deliver) (?:within|to)\\b|\\bwe ${NEG} (?:currently )?(?:ship|deliver|offer shipping) (?:internationally|outside|overseas|abroad|worldwide)\\b|\\bwe (?:currently )?(?:only )?(?:ship|deliver) (?:with)?(?:in|to) (?:the )?[a-z .]{2,30} only\\b|\\bno international (?:shipping|orders)\\b|\\binternational shipping is not (?:available|offered)\\b`).test(t)
  ) {
    out.push(mk({ type: "ships_internationally", allowed: false }, span(doc, c), 0.85));
  }

  // ---- damage report window ----
  if (DAMAGE_WORD.test(t) && /\b(?:contact|report|notify|let us know|email|reach out|tell us|inform|claim)/.test(t) && durations.length > 0) {
    const d = durations[0]!;
    out.push(mk({ type: "damage_report_window", days: toDays(d.max, d.unit) }, span(doc, c), 0.8));
  }

  return out;
}

const SINGLETON: FactValue["type"][] = [
  "returns_accepted",
  "return_window",
  "return_shipping_payer",
  "refund_processing",
  "restocking_fee",
  "exchanges_allowed",
  "cancellation",
  "processing_time",
  "domestic_transit",
  "international_transit",
  "free_shipping",
  "ships_internationally",
  "damage_report_window",
];

function sameValue(a: FactValue, b: FactValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Merges duplicates (the same rule stated in two documents), unions list-valued
 * facts, and flags genuine conflicts so the merchant is asked to pick one.
 */
function consolidate(facts: PolicyFact[]): ExtractionResult {
  const conflicts: ExtractionResult["conflicts"] = [];
  const out: PolicyFact[] = [];
  const byType = new Map<string, PolicyFact[]>();
  for (const f of facts) {
    const list = byType.get(f.value.type) ?? [];
    list.push(f);
    byType.set(f.value.type, list);
  }
  for (const [type, list] of byType) {
    if (type === "non_returnable") {
      // Union categories, keep the highest-confidence source per category.
      const seen = new Map<string, PolicyFact>();
      for (const f of list) {
        if (f.value.type !== "non_returnable") continue;
        for (const cat of f.value.categories) {
          const prev = seen.get(cat);
          if (!prev || prev.confidence < f.confidence) seen.set(cat, { ...f, value: { type: "non_returnable", categories: [cat] } });
        }
      }
      for (const f of seen.values()) out.push({ ...f, id: `${f.id}:${(f.value as { categories: string[] }).categories[0]}` });
      continue;
    }
    if (type === "refund_method") {
      const methods = new Set<RefundMethod>();
      let best = list[0]!;
      let anyNoCash = false;
      for (const f of list) {
        if (f.value.type !== "refund_method") continue;
        if (f.value.methods.length === 0) anyNoCash = true;
        f.value.methods.forEach((m) => methods.add(m));
        if (f.confidence > best.confidence) best = f;
      }
      if (anyNoCash) methods.delete("original_payment");
      const byReason: Partial<Record<RefundReason, RefundMethod[]>> = {};
      for (const f of list) {
        if (f.value.type !== "refund_method" || !f.value.byReason) continue;
        for (const [r, ms] of Object.entries(f.value.byReason) as [RefundReason, RefundMethod[]][]) byReason[r] = [...new Set([...(byReason[r] ?? []), ...ms])];
      }
      const hasReasons = Object.keys(byReason).length > 0;
      out.push({ ...best, value: hasReasons ? { type: "refund_method", methods: [...methods], byReason } : { type: "refund_method", methods: [...methods] } });
      continue;
    }
    if (type === "ships_internationally") {
      const vals = list.map((f) => f.value as Extract<FactValue, { type: "ships_internationally" }>);
      if (vals.every((v) => v.allowed)) {
        // Union the places; one unlimited statement ("we ship worldwide") lifts the limit.
        const limited = vals.every((v) => v.countries && v.countries.length > 0);
        const best = list.slice().sort((a, b) => b.confidence - a.confidence)[0]!;
        const countries = [...new Set(vals.flatMap((v) => v.countries ?? []))];
        out.push({ ...best, value: limited ? { type: "ships_internationally", allowed: true, countries } : { type: "ships_internationally", allowed: true } });
        continue;
      }
    }
    if (type === "returns_accepted") {
      // A clear "no returns" outranks a generic positive statement.
      const neg = list.find((f) => f.value.type === "returns_accepted" && !f.value.accepted);
      out.push(neg ?? list.sort((a, b) => b.confidence - a.confidence)[0]!);
      continue;
    }
    if (SINGLETON.includes(type as FactValue["type"])) {
      const distinct: PolicyFact[] = [];
      for (const f of list.sort((a, b) => b.confidence - a.confidence)) {
        if (!distinct.some((d) => sameValue(d.value, f.value))) distinct.push(f);
      }
      if (distinct.length > 1 && (type === "domestic_transit" || type === "international_transit") && distinct.every((d) => /\b(?:metro|metropolitan|regional|rural|remote|zones?|mainland|islands?|highlands|city|cities|urban|country areas|outer)\b/i.test(d.source?.quote ?? ""))) {
        // Different regions: promises must hold for the slowest one.
        const slowest = distinct.slice().sort((a, b) => ((b.value as { range: { max: number } }).range.max - (a.value as { range: { max: number } }).range.max))[0]!;
        out.push({ ...slowest, confidence: 0.7 });
        continue;
      }
      if (distinct.length > 1) {
        conflicts.push({ type: type as FactValue["type"], factIds: distinct.map((d) => d.id) });
        // Keep all but lower confidence so merchant review is required before they count.
        for (const d of distinct) out.push({ ...d, confidence: Math.min(d.confidence, 0.5) });
      } else {
        out.push(distinct[0]!);
      }
      continue;
    }
    out.push(...list);
  }
  // A policy that quotes international delivery times ships internationally.
  const intl = out.find((f) => f.value.type === "international_transit");
  if (intl && !out.some((f) => f.value.type === "ships_internationally")) {
    out.push({ ...intl, id: `ships_internationally:${intl.id}`, value: { type: "ships_internationally", allowed: true }, confidence: 0.7 });
  }
  return { facts: out, conflicts };
}
