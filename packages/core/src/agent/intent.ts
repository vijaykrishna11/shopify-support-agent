export type Intent =
  | "order_status"
  | "return_request"
  | "refund_request"
  | "exchange_request"
  | "cancel_request"
  | "address_change"
  | "damaged_item"
  | "shipping_question"
  | "policy_question"
  | "human_request"
  | "product_question"
  | "greeting"
  | "other";

export interface IntentResult {
  intent: Intent;
  /** The shopper refers to their own order ("my order", "I bought"). */
  aboutOwnOrder: boolean;
  /** Legal threats, chargebacks, abuse: always a person. */
  escalation: boolean;
  issue?: "damaged" | "wrong_item" | "missing";
}

export function classifyIntent(message: string): IntentResult {
  const s = message.toLowerCase();
  const aboutOwnOrder = /\b(?:my|our) (?:order|package|parcel|purchase|item|items|delivery|refund|return|shipment|stuff)\b|\bi (?:bought|ordered|purchased|received|got|paid)\b|\border\s*(?:#|no\.?|number)?\s*\d{3,}|#\d{3,}\b|#?\b[a-z]{1,4}-\d{3,}\b|[\w.+-]+@[\w-]+\.[\w.]+|\bi(?:'d| would) like to (?:return|cancel|exchange)\b|\bi want to (?:return|cancel|exchange)\b|\bcan i (?:cancel|get a refund (?:for|on))\b|\bit (?:hasn't|has not|didn't|did not) (?:arrived|come|shipped)\b/.test(s);
  const escalation = /\b(?:chargeback|charge back|dispute (?:the|this) (?:charge|payment)|lawyer|attorney|sue\b|legal action|small claims|better business bureau|\bbbb\b|report (?:you|this store)|scam(?:mer|med)?|fraud)\b/.test(s);
  let issue: IntentResult["issue"];
  if (/\b(?:damaged|broken|cracked|defective|faulty|smashed|torn|leaking|doesn't work|does not work|stopped working)\b/.test(s)) issue = "damaged";
  else if (/\bwrong (?:item|size|color|colour|product|order)\b|\bnot what i ordered\b|\bsent me the wrong\b/.test(s)) issue = "wrong_item";
  else if (/\bmissing (?:item|items|piece|part)\b|\bonly (?:got|received) (?:one|part)\b/.test(s)) issue = "missing";

  const pick = (): Intent => {
    if (/\b(?:human|real person|live agent|representative|a person|someone real|speak (?:to|with)|talk (?:to|with)) ?(?:a |an |someone|somebody|human|person|agent|manager|the owner|staff|support)?/.test(s) && /\b(?:human|person|agent|manager|owner|staff|representative|someone|somebody)\b/.test(s) && /\b(?:speak|talk|connect|want|need|get me|transfer)\b/.test(s)) return "human_request";
    if (issue) return "damaged_item";
    if (/\bcancel/.test(s)) return "cancel_request";
    if (/\b(?:change|update|correct|fix|wrong|edit)\b[^.?!]{0,30}\b(?:address|shipping address|delivery address)\b|\baddress\b[^.?!]{0,20}\b(?:change|update|wrong|typo|mistake)\b/.test(s)) return "address_change";
    if (/\bexchange|\bswap\b|\bdifferent size\b/.test(s) && aboutOwnOrder) return "exchange_request";
    if (/\brefund|\bmoney back\b|\breimburs/.test(s)) return aboutOwnOrder || /\bi want|\bi'd like|\bcan i|\bplease\b/.test(s) ? "refund_request" : "policy_question";
    if (/\breturn|\bsend (?:it|them) back\b/.test(s)) return aboutOwnOrder ? "return_request" : "policy_question";
    if (/\bwhere(?:'s| is) (?:my|order|the order|it)\b|\bwhere are my\b|\btrack(?:ing)?\b|\bstatus\b|\bhas(?:n't| not)? (?:it |my order )?(?:shipped|arrived)\b|\bwhen will (?:it|my order|my package|they) (?:arrive|ship|come|get here|be delivered)\b|\bstill (?:waiting|not here)\b|\bnot (?:arrived|received)\b|\bhaven't (?:received|gotten|got)\b/.test(s)) return "order_status";
    if (/\bship(?:ping)?\b|\bdeliver(?:y)?\b|\bhow long\b|\barrive\b|\binternational\b|\bpostage\b/.test(s)) return aboutOwnOrder ? "order_status" : "shipping_question";
    if (/\bpolicy\b|\bwarranty\b|\bguarantee\b|\bexchange\b|\brestocking\b/.test(s)) return "policy_question";
    if (/^\s*(?:hi|hello|hey|good (?:morning|afternoon|evening)|thanks|thank you)\b[\s!.,]*$/.test(s)) return "greeting";
    if (/\b(?:size|sizing|fit|material|color|colour|in stock|restock|available|ingredients|dimensions|price|how much)\b/.test(s)) return "product_question";
    return "other";
  };
  return { intent: pick(), aboutOwnOrder, escalation, issue };
}

/** Intents where the agent must look at the shopper's own order. */
export function needsOrder(r: IntentResult): boolean {
  if (["order_status", "cancel_request", "address_change", "damaged_item"].includes(r.intent)) return true;
  if (["return_request", "refund_request", "exchange_request"].includes(r.intent)) return r.aboutOwnOrder;
  return false;
}

/** Intents where a person has to act, whatever the reply says. */
export function personMustAct(r: IntentResult): string | undefined {
  if (r.escalation) return "The shopper mentioned a dispute or legal action.";
  switch (r.intent) {
    case "human_request":
      return "The shopper asked for a person.";
    case "cancel_request":
      return "The shopper asked to cancel an order. Only the store can cancel it.";
    case "address_change":
      return "The shopper asked to change a shipping address. Only the store can change it.";
    case "damaged_item":
      return "The shopper reported a problem with an item. The store decides on a replacement or refund.";
    case "refund_request":
      return "The shopper asked for a refund. Only the store can issue one.";
    case "exchange_request":
      return "The shopper asked for an exchange. Only the store can arrange one.";
    case "return_request":
      return r.aboutOwnOrder ? "The shopper wants to start a return. The store approves returns." : undefined;
    default:
      return undefined;
  }
}
