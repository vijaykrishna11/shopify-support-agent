import { assessReturn, bestFact, type CheckContext } from "../guard/checker.js";
import type { FactType, OrderContext, PolicyDocument, PolicyFact } from "../types.js";
import { refundReason } from "../policy/extract.js";
import { segment } from "../text/segment.js";
import type { IntentResult } from "./intent.js";
import type { Passage } from "./retrieve.js";

/**
 * A drafter writes the first version of a reply. It is never trusted: whatever it
 * returns goes through the promise guard. Two drafters ship:
 *  - TemplateDrafter: deterministic, free, quotes the policy. The default.
 *  - ClaudeDrafter (llm/claude.ts): more natural replies, needs an API key.
 */
export interface DraftInput {
  message: string;
  history: { role: "shopper" | "agent"; text: string }[];
  intent: IntentResult;
  passages: Passage[];
  order?: OrderContext;
  ctx: CheckContext;
}

export interface Drafter {
  readonly name: string;
  draft(input: DraftInput): Promise<string>;
}

export function quoteFact(f: PolicyFact | undefined, docs: PolicyDocument[]): string | undefined {
  if (!f?.source) return undefined;
  const doc = docs.find((d) => d.id === f.source!.docId);
  if (!doc) return undefined;
  return `Our ${doc.title.toLowerCase()} says: “${f.source.quote.trim()}”`;
}

function quotePassage(p: Passage): string {
  return `Our ${p.docTitle.toLowerCase()} says: “${p.text.trim()}”`;
}

export function formatDate(iso: string, timeZone = "UTC"): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone });
}

function uniq(lines: (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    if (l && !seen.has(l)) {
      seen.add(l);
      out.push(l);
    }
  }
  return out;
}

export class TemplateDrafter implements Drafter {
  readonly name = "template";

  async draft(input: DraftInput): Promise<string> {
    const { intent, ctx, order, passages } = input;
    const q = (t: FactType) => quoteFact(bestFact(ctx, t), ctx.docs);
    const tz = ctx.store.timezone ?? "UTC";
    const lines: (string | undefined)[] = [];

    switch (intent.intent) {
      case "greeting":
        return `Hi! I'm ${ctx.settings.agentName} for ${ctx.store.shopName}. I can answer questions about orders, shipping, returns and refunds.`;
      case "order_status": {
        if (!order) break;
        lines.push(...orderStatusLines(order, tz));
        if (order.fulfillmentStatus === "unfulfilled" || order.fulfillmentStatus === "partially_fulfilled") lines.push(q("processing_time"));
        if (!order.deliveredAt && !order.estimatedDeliveryAt && order.fulfillmentStatus !== "cancelled") {
          const intl = !!order.shippingCountry && order.shippingCountry.toUpperCase() !== ctx.store.country.toUpperCase();
          lines.push(q(intl ? "international_transit" : "domestic_transit"));
        }
        break;
      }
      case "return_request":
      case "refund_request":
      case "exchange_request": {
        if (order) {
          lines.push(...orderStatusLines(order, tz).slice(0, 1));
          const r = assessReturn({ ...ctx, order });
          if (r.eligible === false) {
            // Quote why it can't come back, and nothing that suggests it can.
            lines.push(...r.facts.map((f) => quoteFact(f, ctx.docs)));
            break;
          }
        }
        lines.push(q("returns_accepted"), q("return_window"), reasonRefundQuote(input.message, ctx.docs));
        if (intent.intent === "exchange_request") lines.push(q("exchanges_allowed"));
        if (intent.intent === "refund_request") lines.push(q("refund_method"), q("refund_processing"));
        lines.push(q("return_shipping_payer"));
        break;
      }
      case "cancel_request":
        if (order) lines.push(...orderStatusLines(order, tz).slice(0, 1));
        lines.push(q("cancellation"));
        break;
      case "damaged_item":
        if (order) lines.push(...orderStatusLines(order, tz).slice(0, 1));
        lines.push("I'm sorry your order arrived with a problem.", q("damage_report_window"));
        break;
      case "address_change":
        if (order) lines.push(...orderStatusLines(order, tz).slice(0, 1));
        break;
      case "shipping_question":
      case "policy_question": {
        const types = topicFacts(input.message, ctx.store.country);
        for (const t of types) {
          if (t === "non_returnable") lines.push(...nonReturnableQuotes(ctx));
          else if (t === "refund_method") lines.push(reasonRefundQuote(input.message, ctx.docs) ?? q(t));
          else lines.push(q(t));
        }
        if (lines.filter(Boolean).length === 0) lines.push(...passages.slice(0, 2).map(quotePassage));
        break;
      }
      default:
        break;
    }
    const out = uniq(lines);
    if (out.length === 0 && passages.length > 0 && passages[0]!.score > 2 && intent.intent !== "human_request") {
      out.push(quotePassage(passages[0]!));
    }
    return out.join(" ");
  }
}

/** For "I changed my mind" or "it's faulty", quote the policy sentence about that kind of refund. */
function reasonRefundQuote(message: string, docs: PolicyDocument[]): string | undefined {
  const reason = refundReason(message.toLowerCase());
  if (!reason) return undefined;
  for (const d of docs) {
    for (const seg of segment(d.body)) {
      const t = seg.text.toLowerCase();
      if (refundReason(t) === reason && /\brefund|\bcredit\b|\bexchange/.test(t)) return `Our ${d.title.toLowerCase()} says: “${seg.text.trim()}”`;
    }
  }
  return undefined;
}

const COUNTRY_RE = /\b(?:canada|mexico|uk|united kingdom|england|ireland|france|germany|spain|italy|netherlands|europe|eu|australia|new zealand|japan|india|china|singapore|brazil|us|usa|united states|america)\b/;

/** Which policy facts answer a general question, by topic words in the question. */
export function topicFacts(message: string, storeCountry: string): FactType[] {
  const m = message.toLowerCase();
  const out: FactType[] = [];
  const country = m.match(COUNTRY_RE)?.[0];
  const home = storeCountry.toUpperCase() === "US" ? /\b(?:us|usa|united states|america)\b/ : storeCountry.toUpperCase() === "GB" ? /\b(?:uk|united kingdom|england)\b/ : /^$/;
  const intl = /\b(?:international\w*|overseas|abroad|outside|worldwide|another country)\b/.test(m) || (!!country && !home.test(country));
  if (/\bcancel/.test(m)) out.push("cancellation");
  if (/\bexchang|\bswap\b|different size/.test(m)) out.push("exchanges_allowed");
  if (/\brestocking\b/.test(m)) out.push("restocking_fee");
  if (/\bdamaged|broken|defective|faulty|wrong item/.test(m)) out.push("damage_report_window");
  if (/\breturn|send (?:it|them) back/.test(m)) out.push("returns_accepted", "return_window", "non_returnable", "return_shipping_payer");
  if (/\brefund|money back|changed? my mind|change of mind/.test(m)) out.push("refund_method", "refund_processing");
  if (/\bfree (?:shipping|delivery)|shipping cost|cost to ship|how much is shipping|postage/.test(m)) out.push("free_shipping");
  if (intl) out.push("ships_internationally", "international_transit");
  else if (/\bship|deliver|arrive|how long|transit|postage/.test(m)) out.push("processing_time", "domestic_transit");
  return [...new Set(out)];
}

function nonReturnableQuotes(ctx: CheckContext): string[] {
  return ctx.facts
    .filter((f) => f.value.type === "non_returnable" && ctx.settings.trustedFactStatuses.includes(f.status))
    .map((f) => quoteFact(f, ctx.docs))
    .filter((x): x is string => !!x);
}

export function orderStatusLines(order: OrderContext, tz: string): string[] {
  const placed = formatDate(order.createdAt, tz);
  const lines: string[] = [];
  switch (order.fulfillmentStatus) {
    case "cancelled":
      lines.push(`Order ${order.name} was cancelled${order.cancelledAt ? ` on ${formatDate(order.cancelledAt, tz)}` : ""}.`);
      break;
    case "delivered":
      lines.push(`Order ${order.name} was marked as delivered${order.deliveredAt ? ` on ${formatDate(order.deliveredAt, tz)}` : ""}.`);
      break;
    case "unfulfilled":
      lines.push(`Order ${order.name} was placed on ${placed} and hasn't shipped yet.`);
      break;
    case "partially_fulfilled":
      lines.push(`Part of order ${order.name} has shipped and the rest hasn't shipped yet.`);
      break;
    default: {
      const carrier = order.carrier ? ` with ${order.carrier}` : "";
      lines.push(`Order ${order.name} shipped${order.shippedAt ? ` on ${formatDate(order.shippedAt, tz)}` : ""}${carrier}.`);
    }
  }
  if (order.trackingNumbers[0] && order.fulfillmentStatus !== "unfulfilled") lines.push(`The tracking number is ${order.trackingNumbers[0]}.`);
  if (order.estimatedDeliveryAt && order.fulfillmentStatus !== "delivered") {
    lines.push(`${order.carrier ?? "The carrier"} currently estimates delivery on ${formatDate(order.estimatedDeliveryAt, tz)}.`);
  }
  return lines;
}
