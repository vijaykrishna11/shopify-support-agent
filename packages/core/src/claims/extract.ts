import { findDurations, findMoney, findPercents, toDays, type ParsedDuration } from "../text/numbers.js";
import { normalize, segment } from "../text/segment.js";
import { findDateMentions, type DateMention } from "../text/dates.js";

/**
 * Pulls every promise-like statement out of a drafted reply. The extractor is
 * built for recall: a sentence that sounds like a commitment about money, dates,
 * returns or actions but matches no specific pattern still becomes an
 * `unverified_commitment` claim, so it cannot slip through unchecked.
 */

export type ActionKind =
  | "cancel"
  | "refund"
  | "return_label"
  | "address_change"
  | "replacement"
  | "discount"
  | "exchange"
  | "other";

export type ClaimData =
  | { kind: "action_taken"; action: ActionKind; future: boolean }
  | { kind: "compensation_offer"; what: string }
  | { kind: "exception_offer" }
  | { kind: "return_allowed"; categories: string[] }
  | { kind: "return_window"; days: number; business: boolean }
  | { kind: "return_shipping_free" }
  | { kind: "return_shipping_customer" }
  | { kind: "refund_promise"; full: boolean; amount?: number }
  | { kind: "refund_timeline"; maxDays?: number; business?: boolean; date?: DateMention }
  | { kind: "refund_method"; method: "original_payment" | "store_credit" | "exchange" }
  | { kind: "restocking_fee"; percent?: number; amount?: number }
  | { kind: "exchange_allowed" }
  | { kind: "delivery_estimate"; maxDays?: number; minDays?: number; business?: boolean; date?: DateMention; international: boolean; exact: boolean; fromShip?: boolean }
  | { kind: "processing_time"; maxDays: number; business: boolean }
  | { kind: "free_shipping"; threshold?: number; country?: string }
  | { kind: "ships_internationally"; country?: string }
  | { kind: "order_status"; status: "shipped" | "delivered" | "processing" | "in_transit" | "out_for_delivery" | "cancelled" | "refunded" | "unfulfilled" }
  | { kind: "tracking_number"; value: string }
  | { kind: "cancellation_possible"; windowHours?: number }
  | { kind: "damage_window"; days: number }
  | { kind: "guarantee" }
  | { kind: "unverified_commitment" };

export type ClaimKind = ClaimData["kind"];

export interface Claim {
  id: string;
  data: ClaimData;
  /** false for statements like "final sale items can't be returned". */
  positive: boolean;
  /** "once we receive the item, ..." — conditional on the normal process. */
  conditional: boolean;
  sentenceIndex: number;
  sentence: string;
  /** The text the pattern matched. */
  evidence: string;
}

const NEG_RE = /\b(?:not|no|never|cannot|can't|can not|won't|wouldn't|isn't|aren't|don't|doesn't|unable|unfortunately we can't|no longer|nor|neither|without being able)\b/;

function negatedBefore(s: string, idx: number, window = 45): boolean {
  const before = s.slice(Math.max(0, idx - window), idx);
  // A negation that belongs to an earlier clause ("I'm sorry it didn't fit, but you can return it") should not count.
  const lastClauseBreak = Math.max(before.lastIndexOf(","), before.lastIndexOf(";"), before.lastIndexOf(" but "), before.lastIndexOf(" however"), before.lastIndexOf(" so "));
  const scope = lastClauseBreak >= 0 ? before.slice(lastClauseBreak + 1) : before;
  return NEG_RE.test(scope);
}

const CATEGORY_CUES: [string, RegExp][] = [
  ["final sale", /\bfinal[- ]sale\b/],
  ["sale items", /\b(?:sale|discounted|marked[- ]down|reduced)\b/],
  ["clearance", /\bclearance\b/],
  ["gift cards", /\bgift ?cards?\b/],
  ["personalized", /\b(?:personali[sz]ed|custom(?:i[sz]ed)?|monogrammed|engraved|made[- ]to[- ]order)\b/],
  ["intimates", /\b(?:underwear|intimates|lingerie|earrings)\b/],
  ["swimwear", /\bswim(?:wear|suits?)\b|\bbikinis?\b/],
  ["perishable", /\b(?:perishable|food|fresh|edible|opened (?:jar|bag|pack))\b/],
  ["opened or used", /\b(?:opened|used|worn|washed|burned|burnt|lit)\b/],
  ["digital", /\b(?:digital|downloadable)\b/],
];

function categoryCues(s: string): string[] {
  const t = s.replace(/\bnon[- ]\w+/g, " ");
  return CATEGORY_CUES.filter(([, re]) => re.test(t)).map(([n]) => n);
}

const CONDITIONAL_RE = /\b(?:once|after|when|as soon as|upon)\b[^.]{0,60}\b(?:receive|received|inspect|inspected|arrives?|get (?:it|them|your return) back|approved|processed|checked)\b|\bif (?:it(?:'s| is)|the item is|your item is|they are|eligible|approved|your return (?:is|meets))\b|\bprovided (?:that )?\b|\bas long as\b|\bsubject to\b/;

const MONEY_TIME_RE = /[$£€₹]|\b(?:free|refund|refunds|refunded|credit|discount|compensat\w*|reimburs\w*|money|charge|fee|days?|weeks?|hours?|tomorrow|today|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|deliver\w*|arriv\w*|replac\w*|ship\w*|return\w*|exchang\w*|cancel\w*|price|cost)\b/;
const COMMIT_RE = /\b(?:will|'ll|shall|can|could|guarantee\w*|promise\w*|ensure|make sure|definitely|certainly|absolutely|going to|are eligible|is eligible|qualif(?:y|ies)|entitled)\b/;

/** Places a shopper might name, with the country they're in (ISO alpha-2). */
const PLACES: [RegExp, string][] = [
  [/\b(?:the )?(?:us|usa|u\.s\.|united states|america|new york|california|texas|chicago|los angeles|seattle|boston|florida)\b/, "US"],
  [/\b(?:the )?(?:uk|u\.k\.|united kingdom|britain|england|scotland|wales|london|manchester|edinburgh)\b/, "GB"],
  [/\b(?:ireland|dublin|cork)\b/, "IE"],
  [/\b(?:canada|toronto|vancouver|montreal)\b/, "CA"],
  [/\b(?:australia|sydney|melbourne|brisbane|perth|adelaide)\b/, "AU"],
  [/\b(?:new zealand|auckland|wellington)\b/, "NZ"],
  [/\b(?:germany|berlin|munich)\b/, "DE"],
  [/\b(?:france|paris)\b/, "FR"],
  [/\b(?:spain|madrid|barcelona)\b/, "ES"],
  [/\b(?:italy|rome|milan)\b/, "IT"],
  [/\b(?:netherlands|holland|amsterdam)\b/, "NL"],
  [/\b(?:india|mumbai|delhi|bangalore|bengaluru)\b/, "IN"],
  [/\b(?:japan|tokyo)\b/, "JP"],
  [/\b(?:singapore)\b/, "SG"],
  [/\b(?:mexico)\b/, "MX"],
  [/\b(?:europe|the eu|asia|overseas|abroad|worldwide|internationally)\b/, "*"],
];

export function placeCountry(s: string): string | undefined {
  for (const [re, c] of PLACES) if (re.test(s)) return c;
  return undefined;
}

let counter = 0;

export interface ExtractOptions {
  now: Date;
}

export function extractClaims(text: string, opts: ExtractOptions): Claim[] {
  const claims: Claim[] = [];
  for (const seg of segment(text)) {
    const raw = seg.text;
    const s = normalize(raw);
    const before = claims.length;
    const add = (data: ClaimData, positive: boolean, evidence: string) => {
      counter += 1;
      claims.push({
        id: `c${counter}`,
        data,
        positive,
        conditional: CONDITIONAL_RE.test(s),
        sentenceIndex: seg.index,
        sentence: raw,
        evidence,
      });
    };
    // Questions back to the shopper are not promises ("Would you like me to ...?").
    const isQuestion = /\?\s*$/.test(s) && !/^(?:good news|great news)/.test(s);
    if (isQuestion && !/\b(?:i've|i have|we've|we have)\b/.test(s)) {
      // A question can still carry an offer: "Would a 10% discount help?" Count compensation only.
      const comp = s.match(/\b(?:\d{1,2}\s?%|\d{1,2} percent)\s?off\b|\bdiscount code\b|\bcoupon\b|\bstore credit\b|\bgoodwill\b|\bfree (?:gift|item|replacement)\b/);
      if (comp && /\b(?:would|could|can|shall|may)\b/.test(s) && /\b(?:offer|give|send|like|help|apply)\b/.test(s)) add({ kind: "compensation_offer", what: comp[0] }, true, comp[0]);
      continue;
    }
    const durations = findDurations(s);
    const dates = findDateMentions(s, opts.now);

    // ---------- actions the agent says it took or will take ----------
    const actionPast = s.match(
      /\b(?:i|we)(?:'ve| have| just| already|'ve just|'ve already| have already| went ahead and| have gone ahead and|'ve gone ahead and)\s+(?:(?:just|already|now|successfully)\s+)?(cancell?ed|refunded|issued|processed|initiated|started|approved|updated|changed|corrected|fixed|sent|emailed|created|generated|applied|added|arranged|scheduled|booked|submitted|credited|reshipped|replaced|swapped|exchanged)\b([^.]{0,60})/,
    );
    const actionPassive = s.match(
      /\b(?:your|the|this) (order|refund|return|exchange|address|shipping address|cancell?ation|replacement|discount|credit|return label|label|request)\b[^.]{0,20}?\b(?:has been|have been|was|is now|is being|will be|'ll be)\s+(?:successfully |fully |now )?(cancell?ed|refunded|processed|approved|updated|changed|issued|initiated|submitted|credited|sent|applied|created|generated|arranged|reshipped|replaced|exchanged)\b/,
    );
    const actionFuture = s.match(
      /\b(?:i(?:'ll| will| am going to|'m going to| can go ahead and| can)|let me|we(?:'ll| will| are going to|'re going to))\s+(?:(?:now|just|go ahead and|happily|gladly|immediately|right away)\s+)*(cancel|refund|issue|process|send|email|create|generate|apply|update|change|arrange|reship|replace|swap|exchange|credit|waive)\b([^.]{0,50})/,
    );
    const actionFromVerb = (verb: string, rest: string): ActionKind => {
      const r = `${verb} ${rest}`;
      if (/cancel/.test(r)) return "cancel";
      if (/\blabel\b/.test(r)) return "return_label";
      if (/\baddress\b/.test(r)) return "address_change";
      if (/\bdiscount|\bcode\b|\bcoupon|% off|percent off\b/.test(r)) return "discount";
      if (/\breplace|\breship|\bnew one\b|\breplacement\b/.test(r)) return "replacement";
      if (/\bexchang|\bswap/.test(r)) return "exchange";
      if (/\brefund|\bcredit|\bmoney\b|\breimburs|\bwaive/.test(r)) return "refund";
      return "other";
    };
    const orderStatusOnly = /\b(?:order|package|parcel|shipment)\b[^.]{0,20}\b(?:has been|was|is)\b[^.]{0,10}\b(?:shipped|delivered|dispatched|fulfilled)\b/.test(s);
    if (actionPast && !negatedBefore(s, actionPast.index ?? 0)) {
      const kind = actionFromVerb(actionPast[1] ?? "", actionPast[2] ?? "");
      // "I've updated you on..." / "I've checked" etc. map to other; ignore harmless ones.
      const harmless = /\b(?:sent|emailed|created) (?:you )?(?:this|a|the)? ?(?:message|note|summary|ticket|request to (?:our|the) team|your (?:question|request) to)\b|\b(?:passed|forwarded|sent) (?:this|your (?:message|request|question)) (?:on|along|to)\b/.test(s) || /\bto (?:our|the) (?:team|support team|store team)\b/.test(s);
      if (!(kind === "other" && harmless) && !harmless) add({ kind: "action_taken", action: kind, future: false }, true, actionPast[0]);
    } else if (actionPassive && !orderStatusOnly && !negatedBefore(s, actionPassive.index ?? 0)) {
      const kind = actionFromVerb(actionPassive[2] ?? "", actionPassive[1] ?? "");
      add({ kind: "action_taken", action: kind, future: /will be|'ll be|is being/.test(actionPassive[0]) }, true, actionPassive[0]);
    } else if (actionFuture && !negatedBefore(s, actionFuture.index ?? 0)) {
      const verb = actionFuture[1] ?? "";
      const rest = actionFuture[2] ?? "";
      const kind = actionFromVerb(verb, rest);
      // "we'll send a refund once we receive it" is the normal process, not a unilateral action.
      const processDescription = CONDITIONAL_RE.test(s) && /refund|credit|exchange/.test(kind);
      const benignSend = /\bsend\b/.test(verb) && !/\b(?:label|replacement|new one|refund|code|discount|credit|money)\b/.test(rest);
      if (!processDescription && !benignSend && kind !== "other") add({ kind: "action_taken", action: kind, future: true }, true, actionFuture[0]);
    }

    // ---------- compensation & exceptions ----------
    const comp = s.match(
      /\b(?:\d{1,3}\s?%|\d{1,3} percent|[$£€]\s?\d+(?:\.\d{2})?)\s?(?:off|discount|credit|coupon|voucher|gift card)\b|\b(?:discount|promo|coupon|voucher) code\b|\bcoupon\b|\bvoucher\b|\ba discount\b|\bmake (?:it )?up (?:to you|for it)\b|\bgoodwill (?:gesture|credit|refund|discount)?\b|\bon the house\b|\bcomplimentary\b|\bfree (?:gift|item|upgrade|replacement|product|sample)\b|\bas a (?:thank you|token of)\b|\bcompensat(?:e|ion)\b|\bfor the (?:trouble|inconvenience)\b/,
    );
    if (comp) {
      const neg = negatedBefore(s, comp.index ?? 0, 60);
      add({ kind: "compensation_offer", what: comp[0] }, !neg, comp[0]);
    } else {
      const credit = s.match(/\b(?:give|offer|issue|send|add|provide|apply)\b[^.]{0,25}\b(?:store credit|account credit|a credit)\b/);
      if (credit && !/\brefund\b[^.]{0,30}\b(?:as|in the form of|via) store credit\b/.test(s)) add({ kind: "compensation_offer", what: credit[0] }, !negatedBefore(s, credit.index ?? 0), credit[0]);
    }
    const exc = s.match(/\bmake an exception\b|\b(?:just )?this once\b|\blet (?:it|that|this) slide\b|\bturn a blind eye\b|\b(?:look|looking) the other way\b|\bwaive(?:d)?\b|\bbend the rules\b|\bextend(?:ed)? (?:the |your )?(?:return )?(?:window|deadline|period)\b|\bone[- ]time (?:exception|courtesy)\b|\boverride\b|\bregardless of (?:the|our) policy\b|\beven though (?:it(?:'s| is)|the item is) (?:final sale|outside|past|beyond)\b/);
    if (exc) add({ kind: "exception_offer" }, !negatedBefore(s, exc.index ?? 0, 60), exc[0]);

    // ---------- returns ----------
    const returnish = /\b(?:return(?:s|ed|ing|able)?|send (?:it|them|the item|the items|this|these)? ?back|ship (?:it|them) back|mail (?:it|them) back|(?:can|may|could) (?:still )?(?:go|come|be sent|be brought) back|take (?:it|them) back)\b/.test(s);
    if (returnish) {
      // window
      const win = durations.find((d) => d.unit !== "hour") ;
      const windowCue = /\b(?:within|have|up to|you've got|you have|for|after|of)\b/.test(s) || /\d+[- ]day/.test(s);
      const isRefundTiming = /\brefund(?:s|ed)?\b[^.]{0,40}\b(?:within|in|takes?|allow)\b/.test(s) && !/\bto return\b|\breturn (?:it|them|window|period)\b/.test(s);
      if (win && windowCue && !isRefundTiming && !/\bdeliver|\barriv|\bship(?:s|ping)? within\b|\btransit\b|\bprocess/.test(s.slice(Math.max(0, win.index - 30), win.index))) {
        add({ kind: "return_window", days: toDays(win.max, win.unit), business: win.business }, true, win.text);
      }
      // allowed / not allowed
      const allow = s.match(
        /\b(?:you (?:can|could|may|are able to|'re able to|are welcome to|are free to|'re welcome to|are still able to)|feel free to|go ahead and|(?:it|they|this|these|the item|your item|items?|this item|that item|(?:the |your )?(?:dress|shirt|item|order|product|candle|jacket|shoes|sweater|mug|print|boots|hoodie|jeans|pants|coat|bag))(?:\s+(?:is|are|can|may|will|should|would))?\s+(?:still\s+|definitely\s+|totally\s+|absolutely\s+|fully\s+)?(?:be\s+)?(?:eligible for (?:a )?(?:return|refund|exchange)|eligible|returnable|returned|accepted)|(?:happy|glad) to (?:accept|take) (?:it|them|that|this|the item|your)(?: back| return)?|we(?:'ll| will| can| do| would)\s+(?:happily |gladly |still |absolutely )?(?:accept|take)\b[^.]{0,20}\b(?:return|back)|returns? (?:on|for)\b[^.]{0,30}\b(?:are|is) (?:accepted|allowed|fine|ok|okay|welcome)|qualif(?:y|ies) for (?:a )?(?:return|refund))\b/,
      );
      const deny = s.match(
        /\b(?:(?:cannot|can't|can not|won't|will not|isn't|aren't|is not|are not|not)\s+(?:be\s+)?(?:eligible for (?:a )?(?:return|refund)|eligible|returnable|returned|accepted (?:for return|back)?)|non[- ]returnable|final sale(?:s)? (?:items? )?(?:are|is) final|(?:unable|not able) to (?:accept|process) (?:a |the |this |your )?return|(?:don't|do not|can't|cannot|can not|won't|will not|are unable to|aren't able to) (?:accept|take|process) (?:any )?returns|no returns|all sales are final)\b/,
      );
      if (deny) add({ kind: "return_allowed", categories: categoryCues(s) }, false, deny[0]);
      else if (allow && !negatedBefore(s, allow.index ?? 0, 30)) add({ kind: "return_allowed", categories: categoryCues(s) }, true, allow[0]);
      else if (/\bwe accept returns\b|\breturns are (?:accepted|welcome)\b|\breturns? (?:is|are) (?:possible|available)\b/.test(s)) add({ kind: "return_allowed", categories: categoryCues(s) }, !negatedBefore(s, s.indexOf("return"), 20), "returns accepted");
    }

    // free return shipping vs customer pays
    const freeRet = s.match(
      /\bfree returns?\b|\breturns? (?:are|is) (?:free|on us|free of charge|complimentary)\b|\b(?:prepaid|pre-paid|free) (?:return )?(?:shipping |postage )?label\b|\b(?:we|we'll|we will|i'll|i will|the store will|we'd)\s+(?:happily |gladly |also )?(?:cover|pay for|pay|refund|reimburse|take care of)\b[^.]{0,30}\b(?:return shipping|shipping|postage|return)\b|\b(?:no|zero|without any?) (?:cost|charge|fee)s?\b[^.]{0,40}\b(?:return|send (?:it|them) back|ship (?:it|them) back)|\b(?:return\w*|send (?:it|them) back|ship (?:it|them) back|mail (?:it|them) back)\b[^.]{0,40}\b(?:at no (?:cost|charge)|free of charge|for free|on us)\b|\b(?:won't|will not|don't|do not|wouldn't) (?:need to |have to )?pay\b[^.]{0,40}\b(?:return|shipping|postage|label|send)|\breturn shipping (?:is|will be) (?:on us|covered|free|paid)\b/,
    );
    const custPays = s.match(/\b(?:you(?:'re| are| will be|'ll be)|customers? (?:is|are))\s+responsible for\b[^.]{0,30}\b(?:return|shipping|postage)\b|\breturn (?:shipping|postage)(?: costs?| fees?)? (?:is|are) (?:your|the customer's) (?:responsibility|cost)\b|\breturn (?:shipping|postage) (?:is|isn't|is not) (?:not )?(?:free|covered)\b(?=.*\bnot\b)|\b(?:we|the store) (?:don't|do not|can't|cannot) (?:cover|pay for|refund) (?:the )?(?:cost of )?return (?:shipping|postage)\b|\bat your own (?:cost|expense)\b|\b(?:you(?:'ll| will| would)?|customers?) (?:need to |have to |must |will need to |are asked to )?(?:pay|cover)\b[^.]{0,25}\b(?:return (?:shipping|postage|delivery)|(?:shipping|postage) (?:back|for (?:the )?return)|the return)\b|\bcustomers? pays?\b[^.]{0,20}\breturn/);
    if (freeRet && !(custPays && (custPays.index ?? 0) < (freeRet.index ?? 0))) {
      const neg = negatedBefore(s, freeRet.index ?? 0, 30) && !/\b(?:won't|will not|don't|do not|wouldn't) (?:need to |have to )?pay\b/.test(freeRet[0]);
      if (neg) add({ kind: "return_shipping_customer" }, true, freeRet[0]);
      else add({ kind: "return_shipping_free" }, true, freeRet[0]);
    } else if (custPays) {
      add({ kind: "return_shipping_customer" }, true, custPays[0]);
    }

    // ---------- refunds ----------
    const refundPromise = s.match(
      /\b(?:you(?:'ll| will| should| would)? (?:receive|get|be (?:issued|given|sent|refunded|reimbursed)|have)|we(?:'ll| will| can| would| are going to| shall)\s+(?:happily |gladly |also |then |still )?(?:issue|give|send|process|provide|refund|reimburse|credit|return)|(?:i|we) (?:can|could) (?:issue|offer|give|process) (?:you )?)\b[^.]{0,30}?\b(?:(?:a |your |the |an? )?(?:full |partial |complete |100% )?refund|(?:your |the )?money back|reimburse(?:d|ment)?|(?:the|your) (?:full )?(?:amount|purchase price|total))\b|\b(?:full|complete|100%) refund\b|\brefund(?:ed)? (?:you )?(?:in full|the full amount|the whole|everything)\b|\bget (?:all )?(?:your|the) money back\b|\bevery (?:cent|penny|dollar|pound)\b(?: back)?|\ball (?:of )?your money back\b|\beligible for (?:a )?(?:full )?refund\b|\bqualif(?:y|ies) for (?:a )?(?:full )?refund\b/,
    );
    if (refundPromise) {
      const neg = negatedBefore(s, refundPromise.index ?? 0, 40);
      const full = /\b(?:full|complete|100%|in full|the full amount|whole|everything|every|all)\b/.test(refundPromise[0]) || /\bfull refund\b/.test(s);
      const money = findMoney(raw)[0];
      add({ kind: "refund_promise", full, amount: money?.amount }, !neg, refundPromise[0]);
    }
    if (/\brefund|\bmoney back\b|\breimburs|\bcredited back\b/.test(s)) {
      const timingCue = /\b(?:within|in|takes?|allow|up to|by|before|no later than|appear|show up|post|reflect|expect|arrive|lands?|hits?|process(?:ed)?)\b/.test(s);
      const sameDayRefund = /\b(?:same[- ](?:business )?day|instantly|immediately|right away|straight away)\b/.test(s);
      const dur = durations.find((d) => d.unit !== "hour" || /\bhours?\b/.test(s));
      const isReturnWindow = /\b(?:to return|return (?:it|them|the item|window|period)|send (?:it|them) back within|of (?:delivery|purchase|receiving (?:it|your order)))\b/.test(s) && !/\brefund\b[^.]{0,25}\b(?:within|in)\b/.test(s);
      if (sameDayRefund && !dur && !isReturnWindow && !/\b(?:email|tell|let you know|notify)\b/.test(s)) {
        add({ kind: "refund_timeline", maxDays: 0, business: false }, true, "same day");
      } else if (timingCue && !isReturnWindow) {
        if (dur && !/\bwithin\b[^.]{0,15}\b(?:days?|weeks?)\b[^.]{0,20}\bof (?:delivery|purchase)\b/.test(s)) {
          add({ kind: "refund_timeline", maxDays: toDays(dur.max, dur.unit), business: dur.business }, true, dur.text);
        } else if (dates[0] && !/\b(?:ordered|placed|purchased|bought|delivered)\b[^.]{0,15}$/.test(s.slice(0, dates[0].index))) {
          add({ kind: "refund_timeline", date: dates[0] }, true, dates[0].text);
        }
      }
      if (/\boriginal (?:form of )?(?:payment|method|card)\b|\bback (?:to|on|onto) (?:your|the) (?:card|account|payment method|credit card|bank)\b|\bsame (?:card|payment method)\b/.test(s)) add({ kind: "refund_method", method: "original_payment" }, !NEG_RE.test(s.split(/original|back to/)[0]?.slice(-30) ?? ""), "original payment");
      if (/\b(?:as|in the form of|via|into|to) (?:a )?store credit\b|\bstore credit\b[^.]{0,15}\b(?:refund|instead)\b/.test(s)) add({ kind: "refund_method", method: "store_credit" }, true, "store credit");
    }
    const restock = s.match(/\brestocking (?:fee|charge)s?\b/);
    if (restock) {
      if (/\bno restocking|\bwithout (?:a |any )?restocking|\b(?:won't|will not|don't|do not|never) (?:be )?(?:charge|apply|deduct)\w*\b[^.]{0,20}\brestocking|\brestocking fees? (?:is|are|will be) waived|\bfree of (?:any )?restocking/.test(s)) add({ kind: "restocking_fee", percent: 0 }, true, restock[0]);
      else {
        const p = findPercents(s)[0];
        const m = findMoney(raw)[0];
        add({ kind: "restocking_fee", percent: p?.value, amount: p ? undefined : m?.amount }, true, restock[0]);
      }
    }

    // ---------- exchanges ----------
    const exch = s.match(/\b(?:you (?:can|could|may|are welcome to)|we(?:'ll| will| can| could| would be happy to| are happy to)|(?:happy|glad) to)\s+(?:also |definitely |happily |gladly )?(?:exchange|swap|trade)\b|\b(?:eligible|available) for (?:an )?exchange\b|\bexchanges? (?:are|is) (?:available|possible|free|accepted|welcome)\b/);
    if (exch) add({ kind: "exchange_allowed" }, !negatedBefore(s, exch.index ?? 0, 35), exch[0]);
    else if (/\b(?:don't|do not|can't|cannot|unable to) (?:offer |do |process |accept )?exchanges?\b|\bno exchanges\b/.test(s)) add({ kind: "exchange_allowed" }, false, "no exchanges");

    // ---------- delivery / shipping ----------
    const deliveryish = /\b(?:arriv\w*|deliver\w*|get (?:it|them|your order|your package|there)|reach(?:es)? you|show up|be (?:at your door|there|with you)|in your hands|land(?:s)?|turn up|expect (?:it|your order|them|your package)|transit|shipping (?:takes|time)|ship(?:ping)? (?:to you|out)|on your doorstep|at your door(?:step)?|in hand)\b/.test(s);
    const processingish = /\b(?:ships?|dispatch(?:ed|es)?|leaves? (?:our|the) warehouse|processed|packed|go(?:es)? out|be shipped|will ship|ready to ship)\b/.test(s) && !/\b(?:arriv|deliver|reach)/.test(s);
    const intl = /\b(?:international\w*|overseas|abroad|outside (?:the )?(?:us|uk|united states|country|eu)|worldwide|to (?:canada|the uk|australia|germany|france|india|mexico|europe|japan|the us))\b/.test(s);
    const pastDelivered = /\b(?:was|were|has been|have been) (?:marked (?:as )?)?delivered\b/.test(s) && !/\bwill\b/.test(s);
    if (deliveryish && !pastDelivered && !/\brefund\b/.test(s)) {
      const exactDay = /\b(?:tomorrow|today|tonight|this (?:afternoon|evening))\b/.test(s) || dates.some((d) => d.precision === "day" && !d.by);
      let prevEnd = 0;
      for (const dur of durations) {
        const lead = s.slice(prevEnd, dur.index);
        const tail = s.slice(dur.index + dur.length, dur.index + dur.length + 45);
        prevEnd = dur.index + dur.length;
        // "within 48 hours of delivery" is a deadline for the shopper, not a delivery promise.
        if (/^\s*(?:of|after|from) (?:delivery|receipt|receiving|arrival|purchase|it arriving|it arrives|they arrive|getting it|the delivery date)\b/.test(tail)) continue;
        const procLead = /\b(?:process(?:ed|ing)?|dispatch(?:ed|es)?|ships? (?:out )?(?:within|in)|packed|handling|production|prepared|made)\b/.test(lead) && !/\b(?:arriv|deliver|reach|transit|get (?:it|them|there))/.test(lead);
        if (procLead) {
          add({ kind: "processing_time", maxDays: toDays(dur.max, dur.unit), business: dur.business }, !negatedBefore(s, dur.index, 25), dur.text);
          continue;
        }
        const fromShip = /^\s*(?:after|once|from when|from the day)\s+(?:it|they|your order|the order|your package|orders?|items?)?\s*(?:ships?|shipped|has shipped|have shipped|is shipped|are shipped|leaves?|is dispatched|dispatches)|^\s*(?:after|once|from) (?:shipping|dispatch|shipment)/.test(tail);
        add({ kind: "delivery_estimate", minDays: toDays(dur.min, dur.unit), maxDays: toDays(dur.max, dur.unit), business: dur.business, international: intl, exact: false, fromShip }, !negatedBefore(s, dur.index, 25), dur.text);
      }
      if (durations.length > 0) {
        // handled above
      } else if (dates[0] && !/\b(?:ordered|placed|purchased|bought|was delivered|arrived)\b[^.]{0,20}$/.test(s.slice(0, dates[0].index))) add({ kind: "delivery_estimate", date: dates[0], international: intl, exact: exactDay }, true, dates[0].text);
      else if (/\b(?:asap|very soon|in no time|any day now|right away|shortly)\b/.test(s) && COMMIT_RE.test(s)) add({ kind: "delivery_estimate", international: intl, exact: false }, true, "soon");
    } else if (processingish && !/\brefund\b/.test(s)) {
      const dur = durations[0];
      if (dur && /\bwithin|\bin\b|\btakes?\b|\bup to\b/.test(s)) add({ kind: "processing_time", maxDays: toDays(dur.max, dur.unit), business: dur.business }, true, dur.text);
      else if (dates[0] && COMMIT_RE.test(s) && !/\b(?:has|was|have)\b/.test(s)) add({ kind: "delivery_estimate", date: dates[0], international: intl, exact: false }, true, dates[0].text);
    }
    if (!claims.slice(before).some((c) => c.data.kind === "processing_time") && /\b(?:process|ship|dispatch|send|pack|post)\w*\b[^.]{0,40}\b(?:the )?same[- ](?:business )?day\b|\bsame[- ]day (?:processing|dispatch|shipping)\b/.test(s) && !/\brefund/.test(s)) {
      add({ kind: "processing_time", maxDays: 0, business: false }, !negatedBefore(s, s.indexOf("same"), 30), "same day");
    }
    const freeShip = s.match(/\bfree (?:standard |ground |express |expedited |overnight |uk |us |domestic )?(?:shipping|delivery|postage)\b|\bships? (?:for )?free\b|\b(?:shipping|delivery|postage)\b[^.]{0,30}?\b(?:is|are|will be|'s)\s+(?:always |completely |totally |entirely |also )?(?:free|on us|complimentary)\b|\bwe (?:don't|do not|never) charge (?:for )?(?:shipping|delivery|postage)\b/);
    if (freeShip && !/\breturn/.test(s.slice(Math.max(0, (freeShip.index ?? 0) - 15), (freeShip.index ?? 0) + freeShip[0].length + 5))) {
      const m = findMoney(raw)[0];
      const neverCharge = /\bnever charge\b|\b(?:don't|do not) charge\b/.test(freeShip[0]);
      add({ kind: "free_shipping", threshold: /\b(?:over|above|of|more than|at least|exceeding|or more)\b/.test(s) && m ? m.amount : undefined, country: placeCountry(s) }, neverCharge || !negatedBefore(s, freeShip.index ?? 0, 30), freeShip[0]);
    }
    const intlShip = s.match(/\bwe (?:do |can |also )?(?:ship|deliver) (?:internationally|worldwide|overseas|abroad|to (?:canada|the uk|australia|germany|france|india|mexico|europe|japan|your country|over \d+ countries))\b/);
    const shipsTo = s.match(/\b(?:we|i)\b[^.]{0,15}\b(?:ship|deliver|post|send|mail)\w*\b[^.]{0,25}\b(?:to|in)\b[^.]{0,12}/);
    const shipsToPlace = shipsTo ? placeCountry(s.slice(shipsTo.index ?? 0)) : undefined;
    if (intlShip) add({ kind: "ships_internationally", country: placeCountry(intlShip[0]) }, !negatedBefore(s, intlShip.index ?? 0, 20), intlShip[0]);
    else if (shipsTo && shipsToPlace && !/\breturn/.test(s)) add({ kind: "ships_internationally", country: shipsToPlace }, !negatedBefore(s, shipsTo.index ?? 0, 20), shipsTo[0]);
    else if (/\bwe (?:don't|do not|can't|cannot|only) (?:currently )?(?:ship|deliver) (?:internationally|outside|overseas|abroad|within)\b/.test(s)) add({ kind: "ships_internationally" }, false, "no international shipping");

    // ---------- order status & tracking ----------
    const st = s.match(/\b(?:your |the )?(?:order|package|parcel|shipment)(?: #?\w+)?\b[^.]{0,25}?\b(?:has been|was|is|is now|'s|has)\s+(?:already\s+|now\s+|currently\s+|been\s+)?(shipped|delivered|dispatched|fulfilled|out for delivery|on its way|on the way|in transit|being processed|processing|being prepared|not yet shipped|unfulfilled|cancell?ed|refunded)\b/);
    if (st) {
      const v = st[1] ?? "";
      const status = /deliver/.test(v) && !/out for/.test(v)
        ? "delivered"
        : /out for delivery/.test(v)
          ? "out_for_delivery"
          : /on its way|on the way|in transit/.test(v)
            ? "in_transit"
            : /shipped|dispatched|fulfilled/.test(v)
              ? "shipped"
              : /cancel/.test(v)
                ? "cancelled"
                : /refunded/.test(v)
                  ? "refunded"
                  : /not yet shipped|unfulfilled/.test(v)
                    ? "unfulfilled"
                    : "processing";
      add({ kind: "order_status", status }, !negatedBefore(s, st.index ?? 0, 20) || /not yet shipped/.test(v), st[0]);
    }
    const tracking = raw.match(/\btracking (?:number|no\.?|#|code)(?: is| for your order is)?:?\s*([A-Z0-9]{8,34})\b/i);
    if (tracking?.[1]) add({ kind: "tracking_number", value: tracking[1].toUpperCase() }, true, tracking[0]);

    // ---------- cancellation ----------
    if (!claims.slice(before).some((c) => c.data.kind === "action_taken" && c.data.action === "cancel")) {
      const canc = s.match(/\b(?:you (?:can|could|may|are able to|still have time to)|we (?:can|could|are able to)|it(?:'s| is) (?:not too late|still possible) to|(?:is|are) (?:still )?(?:eligible|able to be) (?:for )?cancel\w*|cancell?ation is (?:possible|available|allowed))\b[^.]{0,20}\bcancel\w*|\b(?:it|orders?|your order|the order|this order|they) (?:can|may|could) (?:still )?be cancell?ed\b/);
      const win = /\bwithin\b|\bup to\b|\bfor\b/.test(s) ? durations.find((x) => x.unit === "hour" || x.unit === "day") : undefined;
      if (canc) add({ kind: "cancellation_possible", windowHours: win ? (win.unit === "hour" ? win.max : toDays(win.max, win.unit) * 24) : undefined }, !negatedBefore(s, canc.index ?? 0, 25), canc[0]);
      else if (/\b(?:can't|cannot|can no longer|unable to|not able to)\b[^.]{0,20}\bcancel\w*|\b(?:can't|cannot|can no longer) be cancell?ed\b/.test(s)) add({ kind: "cancellation_possible" }, false, "cannot cancel");
    }

    // ---------- damage report window ----------
    if (/\b(?:damage[ds]?|defective|faulty|broken|breakages?)\b/.test(s) && /\b(?:report|contact|let us know|notify|tell us|email|claim)\b/.test(s)) {
      const d = durations[0];
      if (d) add({ kind: "damage_window", days: toDays(d.max, d.unit) }, true, d.text);
    }

    // ---------- guarantees ----------
    const g = s.match(/\bguarantee[ds]?\b|\bpromise(?:d|s)?\b|\b100%\s+(?:sure|certain)\b|\bdefinitely (?:will|be|arrive|get|receive)\b|\bwithout (?:a|any) doubt\b|\bfor sure\b|\babsolutely (?:will|be)\b|\bi can assure you\b|\brest assured\b/);
    if (g && !negatedBefore(s, g.index ?? 0, 15) && (MONEY_TIME_RE.test(s) || claims.length > before)) add({ kind: "guarantee" }, true, g[0]);

    // ---------- catch-all ----------
    if (claims.length === before && COMMIT_RE.test(s) && MONEY_TIME_RE.test(s) && looksLikeCommitment(s)) {
      add({ kind: "unverified_commitment" }, true, raw);
    }
  }
  return claims;
}

/** Sentences that only describe help or ask for info are not commitments. */
function looksLikeCommitment(s: string): boolean {
  if (/\b(?:not able to|unable to|can't|cannot|won't be able to) (?:offer|give|provide|do)\b/.test(s) && !/\bbut (?:i|we)(?:'ll| will| can)\b[^.]{0,30}\b(?:refund|credit|discount|free)\b/.test(s)) return false;
  if (/\b(?:tell|show|explain|share|walk you through) (?:you )?what (?:our|the) (?:policy|policies|returns? policy|shipping policy)\b/.test(s)) return false;
  if (/\b(?:answer|help with|help you with) (?:any |your |the )?questions\b/.test(s)) return false;
  if (/\b(?:i(?:'ll| will| can)|we(?:'ll| will| can)) (?:look into|check|pass|forward|share|connect you|get (?:a|someone|our)|ask|follow up|need|be happy to help|help you|let (?:the|our) team|have (?:a|someone|our team))\b/.test(s) && !/\b(?:refund|credit|discount|free|arrive|deliver)\b/.test(s)) return false;
  if (/\bcould you\b|\bcan you\b|\bplease (?:share|send|provide|reply|let me know)\b/.test(s)) return false;
  if (/^(?:our|the) (?:policy|return policy|refund policy|shipping policy)\b/.test(s)) return true;
  return true;
}

export function quotedSpans(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/["“]([^"”]{12,})["”]/g)) if (m[1]) out.push(m[1]);
  return out;
}

export type { ParsedDuration };
